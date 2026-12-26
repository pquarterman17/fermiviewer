"""A real ``python -m fermiviewer --shell-channel stdio`` process, with this
test as the shell on the other end of its pipes.

Exercised end to end: the stdio claim, the HTTP route asking for a dialog over
the pipe, the reply coming back, and the server ending with its shell. A
``sitecustomize`` on the child's path tries every ordinary way of writing to
stdout, the moment the pipes are claimed (so during the heavy imports) and
again once the server is up, to prove none of it reaches the protocol. (That
the entry points claim the pipes before importing the server is pinned by
tests/test_shell_channel.py; here the noise only starts once they have.)

Written to run on Windows too (binary pipes, no POSIX-only calls, no signals).
"""

from __future__ import annotations

import json
import os
import queue
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

TOKEN = "t" * 43
# Generous: a cold CI runner imports numpy, scipy and every router first.
START_S = 120.0
# The sidecar's own limit is EXIT_GRACE_S (5 s); this only catches a hang.
EXIT_S = 30.0

# Loaded inside the sidecar at interpreter start; its thread makes the noise.
NOISE = """
import os, subprocess, sys, threading, time

def _noise(when):
    try:
        print("noise from print " + when, flush=True)
        os.write(1, ("noise from os.write " + when + "\\n").encode())
        subprocess.run(
            [sys.executable, "-S", "-c", "print('noise from a child " + when + "')"],
            check=True,
        )
    except Exception as exc:  # the test reads this file
        with open(os.environ["FV_TEST_NOISE_LOG"], "a") as f:
            f.write(repr(exc) + "\\n")

def _later():
    while getattr(sys.modules.get("fermiviewer.shell_channel"), "_claimed", None) is None:
        time.sleep(0.001)
    _noise("during the imports")
    while "uvicorn" not in sys.modules or "fermiviewer.server" not in sys.modules:
        time.sleep(0.02)
    time.sleep(0.5)
    _noise("with the server up")
    with open(os.environ["FV_TEST_NOISE_LOG"], "a") as f:
        f.write("done\\n")

if os.environ.get("FV_TEST_NOISE_LOG") and "--shell-channel" in sys.argv:
    threading.Thread(target=_later, daemon=True).start()
"""


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class Sidecar:
    def __init__(self, tmp_path: Path, *, extra_env: dict[str, str] | None = None) -> None:
        site = tmp_path / "site"
        site.mkdir()
        (site / "sitecustomize.py").write_text(NOISE, encoding="utf-8")
        self.noise_log = tmp_path / "noise.log"
        self.port = _free_port()
        src = Path(__file__).resolve().parents[1] / "src"
        env = dict(
            os.environ,
            FV_API_TOKEN=TOKEN,
            FV_TEST_NOISE_LOG=str(self.noise_log),
            PYTHONPATH=os.pathsep.join([str(site), str(src)]),
            **(extra_env or {}),
        )
        if extra_env is None:
            env.pop("FV_NATIVE_BRIDGE", None)
        self.log = tmp_path / "stderr.log"
        args = ["--no-browser", "--no-auto-shutdown", "--shell-channel", "stdio"]
        with self.log.open("wb") as err:
            self.proc = subprocess.Popen(
                [sys.executable, "-m", "fermiviewer", *args, "--port", str(self.port)],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=err,
                cwd=tmp_path,
                env=env,
            )
        self.stdout: list[bytes] = []
        self._lines: queue.Queue[bytes] = queue.Queue()
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()

    def _read(self) -> None:
        assert self.proc.stdout is not None
        for line in self.proc.stdout:
            self.stdout.append(line)
            self._lines.put(line)

    def stderr(self) -> str:
        return self.log.read_text(errors="replace")

    def line(self, timeout: float = START_S) -> dict[str, Any]:
        """The next protocol line the sidecar wrote."""
        try:
            line = self._lines.get(timeout=timeout)
        except queue.Empty:
            pytest.fail(f"no line from the sidecar:\n{self.stderr()}")
        return json.loads(line)  # type: ignore[no-any-return]

    def request(self, timeout: float = START_S) -> dict[str, Any]:
        """The next protocol line the sidecar wrote (it must be a dialog)."""
        message = self.line(timeout)
        assert message["op"] == "dialog", message
        return message

    def post(self, path: str, body: dict[str, Any]) -> tuple[int, Any]:
        """POST a JSON body the way the page does."""
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=json.dumps(body).encode("utf-8"),
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Origin": f"http://127.0.0.1:{self.port}",
                "X-FermiViewer-Token": TOKEN,
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=START_S) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as exc:
            return exc.code, json.load(exc)

    def send(self, message: dict[str, Any]) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(message, ensure_ascii=False).encode("utf-8") + b"\n")
        self.proc.stdin.flush()

    def wait_healthy(self) -> None:
        deadline = time.monotonic() + START_S
        url = f"http://127.0.0.1:{self.port}/api/health"
        while time.monotonic() < deadline:
            assert self.proc.poll() is None, self.stderr()
            try:
                with urllib.request.urlopen(url, timeout=1) as response:
                    assert json.load(response)["app"] == "fermiviewer"
                    return
            except OSError:
                time.sleep(0.05)
        pytest.fail("the sidecar never answered /api/health")

    def wait_noise(self) -> None:
        """Until the in-process noise maker has written everything it writes."""
        deadline = time.monotonic() + START_S
        while time.monotonic() < deadline:
            if self.noise_log.exists() and "done" in self.noise_log.read_text():
                return
            time.sleep(0.05)
        pytest.fail("the noise maker never finished")

    def post_dialog(self, body: dict[str, Any], out: list[Any]) -> threading.Thread:
        """POST /api/desktop/dialog the way the page does, on a thread (it
        stays open until the shell answers)."""

        def run() -> None:
            request = urllib.request.Request(
                f"http://127.0.0.1:{self.port}/api/desktop/dialog",
                data=json.dumps(body).encode("utf-8"),
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "Origin": f"http://127.0.0.1:{self.port}",
                    "X-FermiViewer-Token": TOKEN,
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=START_S) as response:
                    out.append((response.status, json.load(response)))
            except urllib.error.HTTPError as exc:
                out.append((exc.code, json.load(exc)))
            except OSError as exc:  # the server went away mid-request
                out.append((None, repr(exc)))

        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        return thread

    def wait_exit(self) -> int:
        code = self.proc.wait(timeout=EXIT_S)
        self._reader.join(timeout=EXIT_S)
        return code

    def kill(self) -> None:
        if self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait(timeout=EXIT_S)
        self._reader.join(timeout=EXIT_S)
        for stream in (self.proc.stdin, self.proc.stdout):
            if stream is not None:
                stream.close()


@pytest.fixture
def sidecar(tmp_path: Path) -> Iterator[Sidecar]:
    process = Sidecar(tmp_path)
    yield process
    process.kill()


@pytest.mark.parametrize("how", ["eof", "shutdown"])
def test_sidecar_speaks_only_protocol_and_exits_with_its_shell(
    sidecar: Sidecar, tmp_path: Path, how: str
) -> None:
    project = tmp_path / "proj\u00e9t \u00b5.fvp"
    sidecar.wait_healthy()
    sidecar.wait_noise()

    # a dialog the person answers
    saved: list[Any] = []
    asking = sidecar.post_dialog({"kind": "save-project", "filename": "study.fvp"}, saved)
    first = sidecar.request()
    assert (first["kind"], first["title"]) == ("save", "Save Project")
    assert first["filename"] == "study.fvp"
    sidecar.send({"id": first["id"], "paths": [str(project)]})
    asking.join(timeout=EXIT_S)
    assert saved == [(200, {"paths": [str(project)]})]

    # one they cancel
    cancelled: list[Any] = []
    asking = sidecar.post_dialog({"kind": "pick-folder"}, cancelled)
    second = sidecar.request()
    assert second["kind"] == "folder"
    sidecar.send({"id": second["id"], "paths": None})
    asking.join(timeout=EXIT_S)
    assert cancelled == [(200, {"paths": None})]
    assert not project.exists()  # a dialog alone writes nothing

    # and one still on screen when the shell goes away
    pending: list[Any] = []
    asking = sidecar.post_dialog({"kind": "open-files"}, pending)
    third = sidecar.request()
    assert (third["kind"], third["multiple"]) == ("open", True)

    assert sidecar.proc.poll() is None
    if how == "eof":
        assert sidecar.proc.stdin is not None
        sidecar.proc.stdin.close()
    else:
        sidecar.send({"op": "shutdown"})
    assert sidecar.wait_exit() == 0, sidecar.stderr()
    asking.join(timeout=EXIT_S)
    assert pending and pending[0][0] in (502, None)  # failed, never a made-up path

    everything = b"".join(sidecar.stdout)
    assert len(sidecar.stdout) == 3, everything  # the three requests, nothing else
    assert TOKEN.encode() not in everything
    assert b"token=" not in everything and b"noise" not in everything
    assert b"FermiViewer ->" not in everything  # the startup banner went to devnull
    # the noise maker ran both times and nothing it tried raised
    assert sidecar.noise_log.read_text().strip() == "done"
    # the access log is not lost with stdout: it is on stderr, token-free
    log = sidecar.stderr()
    assert '"POST /api/desktop/dialog HTTP/1.1" 200' in log
    assert TOKEN not in log


def test_sidecar_exits_when_the_shell_dies_during_startup(sidecar: Sidecar) -> None:
    assert sidecar.proc.stdin is not None
    sidecar.proc.stdin.close()
    assert sidecar.wait_exit() == 0, sidecar.stderr()
    assert b"".join(sidecar.stdout) == b""


def test_the_off_switch_serves_no_dialog_but_still_follows_the_shell(tmp_path: Path) -> None:
    process = Sidecar(tmp_path, extra_env={"FV_NATIVE_BRIDGE": "0"})
    try:
        process.wait_healthy()
        out: list[Any] = []
        process.post_dialog({"kind": "pick-folder"}, out).join(timeout=EXIT_S)
        assert out and out[0][0] == 404
        process.send({"op": "shutdown"})
        assert process.wait_exit() == 0, process.stderr()
        assert b"".join(process.stdout) == b""
    finally:
        process.kill()


@pytest.mark.parametrize("other", ["--dev", "--desktop"])
def test_the_flag_is_refused_with_the_other_launch_modes(tmp_path: Path, other: str) -> None:
    done = subprocess.run(
        [sys.executable, "-m", "fermiviewer", "--shell-channel", "stdio", other],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=START_S,
        cwd=tmp_path,
        env={**os.environ, "FV_API_TOKEN": TOKEN},
        check=False,
    )
    assert done.returncode == 2
    assert done.stdout == b""
    assert b"cannot be combined" in done.stderr


def _minimal_mib() -> bytes:
    """A 1-chip, 2x8 R64 .mib with one frame: the smallest file the 4D reader
    accepts (as in tests/test_api_fourd.py)."""
    fields = ["MQ1", "000001", "00128", "01", "0008", "0002", "R64", "   1x1", "0F"]
    header = (",".join(fields) + ",").encode("ascii")
    return header + b" " * (128 - len(header)) + bytes(16)


@pytest.mark.parametrize("how", ["eof", "shutdown"])
def test_stopping_with_the_shell_runs_the_servers_own_exit(tmp_path: Path, how: str) -> None:
    """Asked to stop by the shell (or left by it), the server goes through its
    normal lifespan exit: the copy of an uploaded 4D file, which it keeps
    locked for the session, is deleted. An exit code of 0 alone would not
    show that, because the 5 s watchdog also exits 0."""
    temp = tmp_path / "temp"
    temp.mkdir()
    process = Sidecar(tmp_path, extra_env=dict.fromkeys(("TMPDIR", "TEMP", "TMP"), str(temp)))
    try:
        process.wait_healthy()
        boundary = "fvtestboundary"
        body = (
            f"--{boundary}\r\n"
            'Content-Disposition: form-data; name="files"; filename="up.mib"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n"
        ).encode() + _minimal_mib() + f"\r\n--{boundary}--\r\n".encode()
        request = urllib.request.Request(
            f"http://127.0.0.1:{process.port}/api/session/upload",
            data=body,
            method="POST",
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Origin": f"http://127.0.0.1:{process.port}",
                "X-FermiViewer-Token": TOKEN,
            },
        )
        with urllib.request.urlopen(request, timeout=START_S) as response:
            assert json.load(response)[0]["is_fourd"] is True
        copies = list(temp.glob("fv_upload4d_*"))
        assert len(copies) == 1 and any(copies[0].iterdir())

        if how == "eof":
            assert process.proc.stdin is not None
            process.proc.stdin.close()
        else:
            process.send({"op": "shutdown"})
        assert process.wait_exit() == 0, process.stderr()
        assert not copies[0].exists()
        assert "Application shutdown complete" in process.stderr()
    finally:
        process.kill()


def test_the_close_guard_notices_cross_the_pipe_in_order(sidecar: Sidecar) -> None:
    """The page's half of the close guard, through the real server: each
    ``/api/desktop/window/*`` call is one line on the shell's pipe, in the
    order the page made them, and a decision that names no request is not."""
    sidecar.wait_healthy()
    window = "/api/desktop/window/"
    assert sidecar.post(window + "close_guard", {"armed": True}) == (200, {"ok": True})
    assert sidecar.post(window + "close_ack", {}) == (200, {"ok": True})
    assert sidecar.post(window + "close_decision", {"close": True})[0] == 422
    ok = (200, {"ok": True})
    assert sidecar.post(window + "close_decision", {"close": False, "seq": 1}) == ok
    assert sidecar.post(window + "close_decision", {"close": True, "seq": 2}) == ok
    assert [sidecar.line() for _ in range(4)] == [
        {"op": "close_guard", "armed": True},
        {"op": "close_ack"},
        {"op": "close_decision", "close": False, "seq": 1},
        {"op": "close_decision", "close": True, "seq": 2},
    ]
    # Saying "close" does not stop the server: only the shell does that.
    assert sidecar.proc.poll() is None
    sidecar.send({"op": "shutdown"})
    assert sidecar.wait_exit() == 0, sidecar.stderr()
    assert len(sidecar.stdout) == 4, b"".join(sidecar.stdout)
