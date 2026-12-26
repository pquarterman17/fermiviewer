"""The desktop shell channel: the line protocol, ``ShellDialogs`` and the
stdio claim (``fermiviewer.shell_channel``)."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from fermiviewer import shell_channel as sc
from shell_fakes import FakeShell


@pytest.fixture
def make_shell() -> Iterator[Any]:
    shells: list[FakeShell] = []

    def _make(answer: Any = None) -> FakeShell:
        shells.append(FakeShell(answer))
        return shells[-1]

    yield _make
    for shell in shells:
        shell.close()


def _in_thread(fn: Any) -> tuple[threading.Thread, list[Any]]:
    out: list[Any] = []

    def _run() -> None:
        try:
            out.append(fn())
        except Exception as exc:  # noqa: BLE001 - handed to the test
            out.append(exc)

    thread = threading.Thread(target=_run, daemon=True)
    thread.start()
    return thread, out


def _join(thread: threading.Thread) -> None:
    thread.join(timeout=10)
    assert not thread.is_alive()


# -- channel ----------------------------------------------------------------


def test_request_is_one_utf8_line_with_id_and_op() -> None:
    writer = io.BytesIO()
    channel = sc.ShellChannel(io.BytesIO(), writer)
    with pytest.raises(sc.ShellChannelError, match="did not answer"):
        channel.request("dialog", {"directory": "d\u00e9\nx", "id": 99, "op": "no"}, 0)
    raw = writer.getvalue()
    assert raw.endswith(b"\n") and raw.count(b"\n") == 1
    assert "d\u00e9".encode() in raw
    assert json.loads(raw) == {"directory": "d\u00e9\nx", "id": 1, "op": "dialog"}


def test_out_of_order_replies_reach_their_own_requests(make_shell: Any) -> None:
    shell = make_shell()
    first, a = _in_thread(lambda: shell.channel.request("x", {"tag": "a"}))
    shell.wait_request()
    second, b = _in_thread(lambda: shell.channel.request("x", {"tag": "b"}))
    shell.wait_request()
    ids = {r["tag"]: r["id"] for r in shell.requests}
    assert ids["a"] != ids["b"]
    shell.send({"id": ids["b"], "paths": ["b"]})
    _join(second)
    assert b[0]["paths"] == ["b"] and first.is_alive()
    shell.send({"id": ids["a"], "paths": ["a"]})
    _join(first)
    assert a[0]["paths"] == ["a"]


def test_junk_and_unknown_lines_are_ignored(make_shell: Any) -> None:
    shell = make_shell()
    thread, out = _in_thread(lambda: shell.channel.request("x", {}))
    shell.wait_request()
    for junk in (
        b"\n",
        b"not json\n",
        b"\xff\xfe\n",
        b"[1,2]\n",
        b"[" * 100_000 + b"\n",
        b'{"op":"dance"}\n',
        b'{"id":999,"paths":null}\n',
        b'{"id":"1","paths":null}\n',
        b'{"id":true,"paths":null}\n',
        b'{"id":1}\n',
    ):
        shell.send(junk)
    shell.send({"id": shell.requests[0]["id"], "paths": None})
    _join(thread)
    assert out[0] == {"id": 1, "paths": None}
    assert type(out[0]["id"]) is int  # not the `true` line: True == 1 in Python
    assert shell.closes == []


def test_an_oversized_line_is_dropped_and_the_next_one_read(
    make_shell: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(sc, "MAX_LINE_BYTES", 100)
    shell = make_shell()
    thread, out = _in_thread(lambda: shell.channel.request("x", {}))
    shell.wait_request()
    shell.send(b"a" * 200_000 + b"\n")
    shell.send({"id": 1, "paths": None})
    _join(thread)
    assert out[0]["paths"] is None


@pytest.mark.parametrize("size", [150, 200_000], ids=["one read", "many reads"])
def test_an_oversized_line_is_dropped_even_when_it_is_a_valid_reply(
    make_shell: Any, monkeypatch: pytest.MonkeyPatch, size: int
) -> None:
    """The limit is on the line, however it arrives: in one read (shorter
    than the read chunk) or across many. Dropping it must be observable, so
    the over-long line is a reply the channel would otherwise accept."""
    monkeypatch.setattr(sc, "MAX_LINE_BYTES", 100)
    shell = make_shell()
    thread, out = _in_thread(lambda: shell.channel.request("x", {}))
    shell.wait_request()
    shell.send(b'{"id":1,"paths":null,"pad":"' + b"a" * size + b'"}\n')
    shell.send({"id": 1, "paths": ["/the/real/reply"]})
    _join(thread)
    assert out[0]["paths"] == ["/the/real/reply"]


def test_a_line_of_exactly_the_limit_is_read(
    make_shell: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    line = b'{"id":1,"paths":null,"pad":"' + b"a" * 40 + b'"}'
    monkeypatch.setattr(sc, "MAX_LINE_BYTES", len(line))
    shell = make_shell()
    thread, out = _in_thread(lambda: shell.channel.request("x", {}))
    shell.wait_request()
    shell.send(line + b"\n")
    _join(thread)
    assert out[0]["paths"] is None and "pad" in out[0]


def test_error_reply_raises(make_shell: Any) -> None:
    shell = make_shell(lambda r: {"error": "no display"})
    with pytest.raises(sc.ShellChannelError, match="no display"):
        shell.channel.request("x", {})


@pytest.mark.parametrize("how", ["eof", "shutdown"])
def test_end_of_session_fails_pending_and_later_requests(make_shell: Any, how: str) -> None:
    shell = make_shell()
    thread, out = _in_thread(lambda: shell.channel.request("x", {}))
    shell.wait_request()
    if how == "eof":
        shell.hang_up()
    else:
        shell.send({"op": "shutdown"})
    _join(thread)
    assert isinstance(out[0], sc.ShellChannelError)
    assert shell.ended.wait(10) and shell.closes == [how]
    assert shell.channel.closed.is_set()
    with pytest.raises(sc.ShellChannelError, match="closed"):
        shell.channel.request("x", {})


def test_a_broken_write_pipe_ends_the_session() -> None:
    class Broken(io.BytesIO):
        def write(self, data: Any) -> int:
            raise BrokenPipeError

    closes: list[str] = []
    channel = sc.ShellChannel(io.BytesIO(), Broken(), on_close=closes.append)
    with pytest.raises(sc.ShellChannelError):
        channel.request("x", {})
    assert closes == ["error"] and channel.closed.is_set()


def test_local_close_does_not_report_a_peer_loss(make_shell: Any) -> None:
    shell = make_shell()
    shell.channel.close()
    assert shell.closes == []


# -- ShellDialogs -----------------------------------------------------------


def test_dialog_request_shape(make_shell: Any, tmp_path: Path) -> None:
    shell = make_shell(lambda r: {"paths": None})
    dialogs = sc.ShellDialogs(shell.channel)
    filters = [{"name": "FermiViewer project", "extensions": ["fvp"]}]
    dialogs.ask("open", title="Open Images", directory=str(tmp_path), multiple=True)
    dialogs.ask(
        "save",
        title="Save Project",
        directory=str(tmp_path / "gone"),
        multiple=True,
        filename="w\u00f6rk.fvp",
        filters=filters,
    )
    dialogs.ask(
        "folder", title="Choose Folder", directory="bad\udcff", filename="x", filters=filters
    )
    opened, saved, folder = shell.requests
    assert opened == {
        "id": 1,
        "op": "dialog",
        "kind": "open",
        "title": "Open Images",
        "directory": str(tmp_path),
        "multiple": True,
        "filename": "",
        "filters": [],
    }
    # a start folder that does not exist is dropped; only "open" is ever multiple
    assert (saved["directory"], saved["multiple"]) == ("", False)
    assert (saved["filename"], saved["filters"]) == ("w\u00f6rk.fvp", filters)
    assert (folder["directory"], folder["filename"], folder["filters"]) == ("", "", [])


@pytest.mark.parametrize("cancel", [None, []])
def test_cancel_returns_none(make_shell: Any, cancel: Any) -> None:
    shell = make_shell(lambda r: {"paths": cancel})
    assert sc.ShellDialogs(shell.channel).ask("open", title="t") is None


@pytest.mark.parametrize("kind", ["open", "save", "folder"])
def test_the_chosen_path_comes_back(make_shell: Any, tmp_path: Path, kind: Any) -> None:
    path = str(tmp_path / "donn\u00e9es \u00b5.fvp")
    shell = make_shell(lambda r: {"paths": [path]})
    assert sc.ShellDialogs(shell.channel).ask(kind, title="t") == [path]


@pytest.mark.parametrize("paths", ["/a/b", ["rel/a.fvp"], [""], [1], [None], ["bad\udcff"]])
def test_a_malformed_reply_is_refused(make_shell: Any, paths: Any) -> None:
    shell = make_shell()
    thread, out = _in_thread(lambda: sc.ShellDialogs(shell.channel).ask("open", title="t"))
    shell.wait_request()
    # ASCII-escaped by hand: the lone surrogate cannot be sent as UTF-8
    shell.send(json.dumps({"id": 1, "paths": paths}).encode("ascii") + b"\n")
    _join(thread)
    assert isinstance(out[0], sc.ShellChannelError) and "malformed" in str(out[0])


def test_two_paths_for_a_single_selection_are_refused(make_shell: Any, tmp_path: Path) -> None:
    both = [str(tmp_path / "a.fvp"), str(tmp_path / "b.fvp")]
    shell = make_shell(lambda r: {"paths": both})
    dialogs = sc.ShellDialogs(shell.channel)
    for kind in ("open", "save", "folder"):
        with pytest.raises(sc.ShellChannelError, match="malformed"):
            dialogs.ask(kind, title="t")  # type: ignore[arg-type]
    assert dialogs.ask("open", title="t", multiple=True) == both


# -- claiming stdio ----------------------------------------------------------

_CLAIM_PROBE = """
import os, subprocess, sys
from fermiviewer import shell_channel as sc

sc.claim_from_argv(["--port", "1"])          # no flag: nothing is claimed
assert sc._claimed is None
sc.claim_from_argv(["--shell-channel", "stdio"])
reader, writer = sc.claimed_stdio()
assert sc.claimed_stdio() == (reader, writer)  # idempotent
print("noise from print", flush=True)
os.write(1, b"noise from os.write\\n")
subprocess.run([sys.executable, "-c", "print('noise from a child')"], check=True)
assert sys.stdin.read() == ""                  # fd 0 is devnull now
assert not os.get_inheritable(reader.fileno())
assert not os.get_inheritable(writer.fileno())
assert reader.fileno() > 2 and writer.fileno() > 2
line = reader.readline()
writer.write(b"got " + line)
"""


def test_claimed_stdio_carries_only_what_the_channel_writes() -> None:
    """Runs on every OS: the Windows branch (binary mode, SetStdHandle) is
    only ever executed there."""
    done = subprocess.run(
        [sys.executable, "-c", _CLAIM_PROBE],
        input=b"h\xc3\xa9llo\r\n",
        capture_output=True,
        timeout=120,
        env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)},
        check=False,
    )
    assert done.returncode == 0, done.stderr.decode(errors="replace")
    # byte-exact: no newline translation, and none of the noise
    assert done.stdout == b"got h\xc3\xa9llo\r\n"


# With stderr closed, the lowest free descriptor is 2: a plain dup would make
# the protocol pipe the process's stderr. Exit codes only (stderr is gone).
_LOW_FD_PROBE = """
import os, sys
from fermiviewer import shell_channel as sc

os.close(2)
fd = sc._private_fd(1)
if fd < 3:
    os._exit(3)
if os.get_inheritable(fd):
    os._exit(4)
try:
    os.fstat(2)
except OSError:
    os._exit(0)  # the spare low duplicate was closed again
os._exit(5)
"""


def test_a_private_fd_never_lands_on_a_closed_standard_stream() -> None:
    done = subprocess.run(
        [sys.executable, "-c", _LOW_FD_PROBE],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        timeout=120,
        env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)},
        check=False,
    )
    assert done.returncode == 0


# The entry points claim the pipes BEFORE importing the server, so nothing the
# heavy imports print can reach the protocol. The probe replaces the claim
# with a spy that reports whether the server is loaded yet, and stops there.
_EARLY_CLAIM_PROBE = """
import runpy, sys
from fermiviewer import shell_channel as sc

def spy(argv=None):
    early = "fermiviewer.server" not in sys.modules and "uvicorn" not in sys.modules
    raise SystemExit(7 if early and argv is None else 8)

sc.claim_from_argv = spy
entry = sys.argv[1]
sys.argv = ["fv", "--shell-channel", "stdio"]
# not run as __main__: only the import-time part, never main()
if entry.endswith(".py"):
    runpy.run_path(entry, run_name="fv_probe")
else:
    __import__(entry)
raise SystemExit(9)  # the entry point never claimed
"""


@pytest.mark.parametrize(
    "entry",
    ["fermiviewer.__main__", str(Path(__file__).parents[1] / "tools/bundle/fv_entry.py")],
    ids=["python -m fermiviewer", "the frozen sidecar's entry"],
)
def test_the_entry_points_claim_the_pipes_before_importing_the_server(entry: str) -> None:
    done = subprocess.run(
        [sys.executable, "-c", _EARLY_CLAIM_PROBE, entry],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=300,
        env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)},
        check=False,
    )
    assert done.returncode == 7, done.stderr.decode(errors="replace")
