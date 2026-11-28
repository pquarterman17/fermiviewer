"""The launch URL reaches the browser without touching argv or stdout."""

from __future__ import annotations

import html
import os
import re
import stat
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import url2pathname

import pytest

from fermiviewer import browser_open, server_launch

TOKEN = "k" * 43
URL = f"http://127.0.0.1:8000/?view=calc&token={TOKEN}"


def _read_page(opened: list[str]) -> tuple[Path, str]:
    assert len(opened) == 1
    path = Path(url2pathname(urlparse(opened[0]).path))
    return path, path.read_text(encoding="utf-8")


def test_opener_gets_a_file_uri_and_never_the_token() -> None:
    opened: list[str] = []
    assert browser_open.open_launch_url(URL, opener=opened.append, ttl=60)
    assert opened[0].startswith("file://")
    assert TOKEN not in opened[0]  # what xdg-open / open / the browser sees in argv
    path, page = _read_page(opened)
    try:
        m = re.search(r'http-equiv="refresh" content="0; url=([^"]*)"', page)
        assert m and html.unescape(m.group(1)) == URL
    finally:
        path.unlink()


@pytest.mark.skipif(os.name == "nt", reason="POSIX modes")
def test_file_is_0600_in_a_private_dir() -> None:
    opened: list[str] = []
    browser_open.open_launch_url(URL, opener=opened.append, ttl=60)
    path, _ = _read_page(opened)
    try:
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    finally:
        path.unlink()


def test_file_is_deleted_after_the_delay(monkeypatch: pytest.MonkeyPatch) -> None:
    timers: list[object] = []

    class FakeTimer:
        def __init__(self, delay, fn) -> None:
            self.delay, self.fn, self.daemon = delay, fn, False
            timers.append(self)

        def start(self) -> None:
            pass

    monkeypatch.setattr(browser_open.threading, "Timer", FakeTimer)
    opened: list[str] = []
    browser_open.open_launch_url(URL, opener=opened.append)
    path, _ = _read_page(opened)
    (timer,) = timers
    assert timer.daemon is True and 0 < timer.delay <= 60  # type: ignore[attr-defined]
    assert path.exists()
    timer.fn()  # type: ignore[attr-defined]
    assert not path.exists() and not path.parent.exists()


def test_failure_to_write_opens_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(*_a, **_k):
        raise OSError("read-only")

    monkeypatch.setattr(browser_open.tempfile, "mkdtemp", boom)
    opened: list[str] = []
    assert browser_open.open_launch_url(URL, opener=opened.append) is False
    assert opened == []  # no fallback to a token-in-argv open


def test_launch_helper_explains_when_no_browser(monkeypatch, capsys) -> None:
    monkeypatch.setattr(server_launch, "open_launch_url", lambda url: False)
    server_launch._open_launch(URL)
    out = capsys.readouterr().out
    assert "--print-url" in out and TOKEN not in out


def test_banner_hides_the_token_unless_asked(capsys) -> None:
    server_launch._announce_launch("http://127.0.0.1:8000", URL, no_browser=True, print_url=False)
    quiet = capsys.readouterr().out
    assert TOKEN not in quiet and "--print-url" in quiet
    server_launch._announce_launch("http://127.0.0.1:8000", URL, no_browser=True, print_url=True)
    loud = capsys.readouterr().out
    assert TOKEN not in loud
    path = Path(loud.split("written to ")[1].split(" ")[0])
    assert path.read_text().strip() == URL
    if os.name == "posix":
        assert path.stat().st_mode & 0o777 == 0o600
        assert path.parent.stat().st_mode & 0o777 == 0o700


def test_dev_print_url_flag(monkeypatch, capsys) -> None:
    import subprocess

    import uvicorn

    monkeypatch.setenv("FV_API_TOKEN", TOKEN)
    monkeypatch.setenv("FV_DEV_VITE_PORT", "5173")

    class P:
        def terminate(self) -> None: ...
        def wait(self, timeout=None) -> None: ...

    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: P())
    monkeypatch.setattr(server_launch, "_open_browser_later", lambda url, delay, proceed=None: None)
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: None)
    server_launch._run_dev(print_url=True)
    out = capsys.readouterr().out
    assert TOKEN not in out
    path = Path(out.split("written to ")[1].split(" ")[0])
    assert f"token={TOKEN}" in path.read_text()
