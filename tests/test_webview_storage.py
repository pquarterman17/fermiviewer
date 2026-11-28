"""--desktop keeps the pywebview window's localStorage across launches.

pywebview 4+ defaults to ``private_mode=True`` with no ``storage_path``, which
discards localStorage (prefs, recents, presets, macros) at every exit.
"""

from __future__ import annotations

import pathlib
import sys
import types
from typing import Any

import pytest
import uvicorn

from fermiviewer import server, server_launch

pytestmark = pytest.mark.api


def _start_new(func=None, *, private_mode=True, storage_path=None, debug=False):  # type: ignore[no-untyped-def]
    return None


def _start_old(func=None, *, debug=False):  # type: ignore[no-untyped-def]
    return None


def _start_kwargs(func=None, **kwargs):  # type: ignore[no-untyped-def]
    return None


def test_new_pywebview_gets_persistent_storage(tmp_path: pathlib.Path) -> None:
    kw = server_launch._webview_start_kwargs(_start_new, tmp_path / "wv")
    assert kw == {"private_mode": False, "storage_path": str(tmp_path / "wv")}


def test_old_pywebview_gets_no_unknown_keywords(tmp_path: pathlib.Path) -> None:
    assert server_launch._webview_start_kwargs(_start_old, tmp_path) == {}


def test_var_keyword_start_gets_both(tmp_path: pathlib.Path) -> None:
    kw = server_launch._webview_start_kwargs(_start_kwargs, tmp_path)
    assert kw["private_mode"] is False
    assert kw["storage_path"] == str(tmp_path)


def test_run_desktop_passes_storage_under_config_dir(
    monkeypatch: pytest.MonkeyPatch, tmp_path: pathlib.Path
) -> None:
    cfg = tmp_path / "cfg"
    monkeypatch.setenv("FV_CONFIG_DIR", str(cfg))
    calls: list[dict[str, Any]] = []

    def start(func=None, *, private_mode=True, storage_path=None, debug=False):  # type: ignore[no-untyped-def]
        calls.append({"private_mode": private_mode, "storage_path": storage_path})

    fake = types.SimpleNamespace(create_window=lambda *a, **k: None, start=start)
    monkeypatch.setitem(sys.modules, "webview", fake)
    monkeypatch.setattr(server, "_frontend_dist", lambda: pathlib.Path("."))
    monkeypatch.setattr(server, "_server", None)
    monkeypatch.setattr(server_launch, "_bind", lambda *_a: object())
    monkeypatch.setattr(server_launch, "_health_ok", lambda *_a: True)

    class _FakeServer:
        should_exit = False

        def __init__(self, *_a: Any, **_k: Any) -> None:
            pass

        def run(self, *, sockets: Any) -> None:
            pass

    monkeypatch.setattr(uvicorn, "Server", _FakeServer)

    server._run_desktop()

    assert calls == [{"private_mode": False, "storage_path": str(cfg / "webview")}]
    assert (cfg / "webview").is_dir()
