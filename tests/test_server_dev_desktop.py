"""server.py --dev / --desktop CLI-path guards.

Both paths used to leak raw tracebacks when the environment wasn't a
source checkout (--dev, from a wheel install) or lacked a pywebview GUI
backend (--desktop, common on headless/minimal Linux) — this covers the
clear-message-instead-of-crash behavior.
"""

from __future__ import annotations

import pathlib
import subprocess
import sys
import types

import pytest
import uvicorn

from fermiviewer import server, server_launch

pytestmark = pytest.mark.api


def test_run_dev_exits_cleanly_without_frontend_checkout(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A wheel install has no frontend/ dir; --dev must print a one-liner
    and exit(2), not crash Popen with a raw FileNotFoundError."""
    real_is_dir = pathlib.Path.is_dir

    def fake_is_dir(self: pathlib.Path) -> bool:
        if self.name == "frontend":
            return False
        return real_is_dir(self)

    monkeypatch.setattr(pathlib.Path, "is_dir", fake_is_dir)
    with pytest.raises(SystemExit) as exc:
        server._run_dev()
    assert exc.value.code == 2
    assert "--dev requires a source checkout" in capsys.readouterr().out


def test_run_desktop_reports_missing_webview_backend(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """pywebview missing its native GUI backend must print install
    guidance, not raise ImportError up through main()."""
    monkeypatch.setattr(server, "_frontend_dist", lambda: pathlib.Path("."))
    # None in sys.modules forces the next `import webview` to raise
    # ImportError, regardless of whether the real package is installed.
    monkeypatch.setitem(sys.modules, "webview", None)
    server._run_desktop()  # must not raise
    assert "pywebview" in capsys.readouterr().out


class _ImmediateThread:
    """Synchronous stand-in that makes daemon-thread behavior deterministic."""

    def __init__(self, target, daemon=False) -> None:
        self.target = target
        self.daemon = daemon
        self.joined_with: float | None = None

    def start(self) -> None:
        self.target()

    def join(self, timeout: float | None = None) -> None:
        self.joined_with = timeout


def test_open_browser_later_uses_daemon_timer(monkeypatch) -> None:
    made = []

    class FakeTimer:
        def __init__(self, delay, callback, args) -> None:
            self.delay, self.callback, self.args = delay, callback, args
            self.daemon = False
            self.started = False
            made.append(self)

        def start(self) -> None:
            self.started = True

    monkeypatch.setattr(server_launch.threading, "Timer", FakeTimer)
    server_launch._open_browser_later("http://example.test", delay=1.25)

    assert len(made) == 1
    assert made[0].delay == 1.25
    assert made[0].args == ["http://example.test"]
    assert made[0].daemon is True
    assert made[0].started is True


@pytest.mark.parametrize("healthy", [True, False])
def test_open_when_healthy_success_and_timeout(monkeypatch, healthy: bool) -> None:
    opened: list[str] = []
    clock = iter([0.0, 0.1] if healthy else [0.0, 2.0])
    monkeypatch.setattr(server_launch.threading, "Thread", _ImmediateThread)
    monkeypatch.setattr(server_launch.time, "monotonic", lambda: next(clock))
    monkeypatch.setattr(server_launch.time, "sleep", lambda _delay: None)
    monkeypatch.setattr(server_launch, "_health_ok", lambda *_args: healthy)
    monkeypatch.setattr(server_launch, "open_launch_url", lambda url: opened.append(url) or True)

    server_launch._open_when_healthy(
        "http://127.0.0.1:8000", "127.0.0.1", 8000, timeout=1.0
    )
    assert opened == ["http://127.0.0.1:8000"]


def test_run_desktop_reports_missing_frontend(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(server, "_frontend_dist", lambda: None)
    server._run_desktop()
    assert "frontend/dist not found" in capsys.readouterr().out


def test_run_desktop_rejects_foreign_port_owner(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(server, "_frontend_dist", lambda: pathlib.Path("."))
    monkeypatch.setitem(sys.modules, "webview", types.SimpleNamespace())
    monkeypatch.setattr(server_launch, "_bind", lambda *_args: None)
    monkeypatch.setattr(server_launch, "_health_ok", lambda *_args: False)

    server._run_desktop()
    assert (
        f"port {server._PORT} is in use by another app" in capsys.readouterr().out
    )


def test_run_desktop_starts_and_stops_owned_server(monkeypatch) -> None:
    calls: dict[str, object] = {}
    sock = object()

    class FakeServer:
        def __init__(self, config) -> None:
            self.config = config
            self.should_exit = False
            calls["server"] = self

        def run(self, *, sockets) -> None:
            calls["sockets"] = sockets

    class TrackingThread(_ImmediateThread):
        def join(self, timeout=None) -> None:
            super().join(timeout)
            calls["joined"] = timeout

    fake_webview = types.SimpleNamespace(
        create_window=lambda *args, **kwargs: calls.update(
            window_args=args, window_kwargs=kwargs
        ),
        start=lambda: calls.update(webview_started=True),
    )
    monkeypatch.setattr(server, "_frontend_dist", lambda: pathlib.Path("."))
    monkeypatch.setattr(server, "_server", None)
    monkeypatch.setitem(sys.modules, "webview", fake_webview)
    monkeypatch.setattr(server_launch, "_bind", lambda *_args: sock)
    monkeypatch.setattr(server_launch, "_health_ok", lambda *_args: True)
    monkeypatch.setattr(server_launch.threading, "Thread", TrackingThread)
    monkeypatch.setattr(uvicorn, "Config", lambda *args, **kwargs: (args, kwargs))
    monkeypatch.setattr(uvicorn, "Server", FakeServer)

    server._run_desktop()

    instance = calls["server"]
    assert isinstance(instance, FakeServer)
    assert calls["sockets"] == [sock]
    assert calls["webview_started"] is True
    assert calls["joined"] == 5
    assert instance.should_exit is True
    assert calls["window_kwargs"]["min_size"] == (1024, 700)


def test_run_dev_terminates_vite_when_backend_stops(monkeypatch, capsys) -> None:
    calls: dict[str, object] = {}
    # _run_dev exports the launch token / Vite port; keep them out of the suite
    monkeypatch.setenv("FV_API_TOKEN", "d" * 40)
    monkeypatch.setenv("FV_DEV_VITE_PORT", "5173")

    class FakeProcess:
        def terminate(self) -> None:
            calls["terminated"] = True

        def wait(self, timeout=None) -> None:
            calls["wait_timeout"] = timeout

    def fake_popen(command, cwd):
        calls["command"] = command
        calls["cwd"] = cwd
        return FakeProcess()

    monkeypatch.setattr(subprocess, "Popen", fake_popen)
    monkeypatch.setattr(
        server_launch,
        "_open_browser_later",
        lambda url, delay, proceed=None: calls.update(browser=(url, delay)),
    )
    monkeypatch.setattr(
        uvicorn, "run", lambda *args, **kwargs: calls.update(uvicorn=(args, kwargs))
    )

    server._run_dev()

    # stdout is logged by wrappers: the bootstrap URL prints without the token
    out = capsys.readouterr().out
    assert "d" * 40 not in out
    assert "token=<redacted>" in out
    assert calls["command"][1:] == ["run", "dev"]
    assert pathlib.Path(calls["cwd"]).name == "frontend"
    # Vite serves the index, so the browser opens the dev-only cookie bootstrap
    # carrying the launch token (the same one the reloader subprocess inherits)
    assert calls["browser"] == (
        "http://localhost:5173/api/auth/bootstrap?token=" + "d" * 40,
        2.0,
    )
    assert calls["terminated"] is True
    assert calls["wait_timeout"] == 10


def test_run_dev_reloader_gets_the_redacting_log_config(monkeypatch) -> None:
    """reload=True builds the app in a subprocess: the log config must travel
    with uvicorn.run (as picklable data) so the reloader redacts too."""
    import pickle

    seen: dict[str, object] = {}
    monkeypatch.setenv("FV_API_TOKEN", "d" * 40)
    monkeypatch.setenv("FV_DEV_VITE_PORT", "5173")

    class FakeProcess:
        def terminate(self) -> None: ...
        def wait(self, timeout=None) -> None: ...

    monkeypatch.setattr(subprocess, "Popen", lambda *a, **k: FakeProcess())
    monkeypatch.setattr(server_launch, "_open_browser_later", lambda url, delay, proceed=None: None)
    monkeypatch.setattr(uvicorn, "run", lambda *a, **k: seen.update(k))
    server._run_dev()
    config = seen["log_config"]
    assert isinstance(config, dict)
    assert "filters" in config
    assert pickle.loads(pickle.dumps(config)) == config


def test_vite_config_refuses_to_move_ports() -> None:
    """Vite silently hopping 5173 -> 5174 would send the bootstrap token to
    whatever program holds 5173."""
    import re

    text = (pathlib.Path(__file__).resolve().parents[1] / "frontend" / "vite.config.ts").read_text()
    assert re.search(r"^\s*strictPort:\s*true,", text, flags=re.MULTILINE)


def test_watch_vite_reports_a_failed_start(capsys) -> None:
    import threading

    class Dead:
        def wait(self) -> int:
            return 1

    dead = threading.Event()
    server_launch._watch_vite(Dead(), dead)
    assert dead.wait(timeout=5)
    err = capsys.readouterr().err
    assert "5173" in err and "not opened" in err


def test_watch_vite_ignores_a_clean_stop() -> None:
    import threading

    class Stopped:
        def wait(self) -> int:
            return 0

    dead = threading.Event()
    server_launch._watch_vite(Stopped(), dead)
    assert not dead.wait(timeout=0.2)


def test_browser_is_not_opened_once_vite_died(monkeypatch) -> None:
    opened: list[str] = []
    monkeypatch.setattr(server_launch, "_open_launch", opened.append)
    made = []

    class ImmediateTimer:
        def __init__(self, delay, fn, args) -> None:
            made.append((fn, args))
            self.daemon = False

        def start(self) -> None:
            fn, args = made[-1]
            fn(*args)

    monkeypatch.setattr(server_launch.threading, "Timer", ImmediateTimer)
    server_launch._open_browser_later("http://x/?token=t", delay=0, proceed=lambda: False)
    assert opened == []
    server_launch._open_browser_later("http://x/?token=t", delay=0, proceed=lambda: True)
    assert opened == ["http://x/?token=t"]
