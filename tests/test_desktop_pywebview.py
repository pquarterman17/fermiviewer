"""``fv --desktop``: pywebview's own file dialogs behind /api/desktop/dialog.

No real window here: a fake stands where ``webview.Window`` does. What a real
pywebview window does with these calls is owner-verified, not CI-verified.
"""

from __future__ import annotations

import pathlib
import sys
import types
from typing import Any

import pytest
import uvicorn
from fastapi.testclient import TestClient

from fermiviewer import server, server_launch
from fermiviewer.desktop_pywebview import PywebviewDialogs, file_type
from fermiviewer.routes.desktop_dialog import DialogRequest, _spec
from fermiviewer.server import create_app
from fermiviewer.shell_channel import ShellChannelError
from fermiviewer.shell_server import BRIDGE_ENV

pytestmark = pytest.mark.api

OWN = {"Origin": "http://testserver"}


class FakeWindow:
    def __init__(self, result: Any = None) -> None:
        self.result = result
        self.calls: list[tuple[int, dict[str, Any]]] = []

    def create_file_dialog(self, dialog_type: int, **kwargs: Any) -> Any:
        self.calls.append((dialog_type, kwargs))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result


def test_kinds_map_to_pywebviews_dialog_types(tmp_path: pathlib.Path) -> None:
    webview = pytest.importorskip("webview")
    window = FakeWindow()
    dialogs = PywebviewDialogs(window)
    filters = [{"name": "FermiViewer project", "extensions": ["fvp"]}]
    dialogs.ask("open", title="t", directory=str(tmp_path), multiple=True, filters=filters)
    dialogs.ask("save", title="t", directory="/no/such/dir", multiple=True, filename="a.fvp")
    dialogs.ask("folder", title="t", filename="a.fvp", filters=filters)
    opened, saved, folder = window.calls
    assert opened[0] == webview.FileDialog.OPEN
    assert opened[1] == {
        "directory": str(tmp_path),
        "allow_multiple": True,
        "save_filename": "",
        "file_types": ("FermiViewer project (*.fvp)",),
    }
    assert saved[0] == webview.FileDialog.SAVE
    assert (saved[1]["directory"], saved[1]["allow_multiple"]) == ("", False)
    assert saved[1]["save_filename"] == "a.fvp"
    assert folder[0] == webview.FileDialog.FOLDER
    assert (folder[1]["save_filename"], folder[1]["file_types"]) == ("", ())


@pytest.mark.parametrize(
    "kind", ["open-project", "save-project", "export-bundle", "open-files"]
)
def test_every_filter_the_route_sends_is_one_pywebview_accepts(kind: str) -> None:
    util = pytest.importorskip("webview.util")
    filters = _spec(DialogRequest(kind=kind))["filters"]  # type: ignore[arg-type]
    assert filters
    for spec in filters:
        util.parse_file_type(file_type(spec))  # raises on a filter it would refuse
    assert file_type({"name": "All files", "extensions": ["*"]}) == "All files (*.*)"


@pytest.mark.parametrize("cancelled", [None, (), [], ""])
def test_cancel_is_none(cancelled: Any) -> None:
    assert PywebviewDialogs(FakeWindow(cancelled)).ask("open", title="t") is None


def test_chosen_paths_come_back_as_a_list(tmp_path: pathlib.Path) -> None:
    a, b = str(tmp_path / "a.tif"), str(tmp_path / "b.tif")
    assert PywebviewDialogs(FakeWindow((a, b))).ask("open", title="t", multiple=True) == [a, b]
    assert PywebviewDialogs(FakeWindow((a,))).ask("folder", title="t") == [a]
    # some backends hand a save dialog's answer back as a bare string
    assert PywebviewDialogs(FakeWindow(a)).ask("save", title="t") == [a]


@pytest.mark.parametrize("result", [("rel/a.tif",), (1,), RuntimeError("no display")])
def test_a_bad_answer_or_a_backend_failure_is_an_error_not_a_path(result: Any) -> None:
    with pytest.raises(ShellChannelError):
        PywebviewDialogs(FakeWindow(result)).ask("open", title="t")


def test_two_paths_for_a_single_selection_are_refused(tmp_path: pathlib.Path) -> None:
    both = (str(tmp_path / "a"), str(tmp_path / "b"))
    with pytest.raises(ShellChannelError, match="malformed"):
        PywebviewDialogs(FakeWindow(both)).ask("save", title="t")


def test_the_route_serves_it_and_the_page_is_told_which_shell(tmp_path: pathlib.Path) -> None:
    picked = str(tmp_path / "study.fvp")
    app = create_app(api_token="t" * 43)
    app.state.desktop_dialogs = PywebviewDialogs(FakeWindow((picked,)))
    client = TestClient(app)
    response = client.post("/api/desktop/dialog", json={"kind": "open-project"}, headers=OWN)
    assert response.json() == {"paths": [picked]}
    assert client.post("/api/desktop/dialog", json={"kind": "open-project"}).status_code == 403


class _ImmediateThread:
    def __init__(self, target: Any, daemon: bool = False) -> None:
        self._target = target

    def start(self) -> None:
        self._target()

    def join(self, timeout: float | None = None) -> None:
        pass


def _run_desktop_with(monkeypatch: pytest.MonkeyPatch, window: Any) -> dict[str, Any]:
    """``_run_desktop`` over fakes; returns what was attached while the window
    was open."""
    seen: dict[str, Any] = {}
    app = server.get_app()

    class FakeServer:
        should_exit = False

        def __init__(self, _config: Any) -> None:
            pass

        def run(self, *, sockets: Any) -> None:
            pass

    def start(**_kwargs: Any) -> None:
        seen["during"] = app.state.desktop_dialogs

    fake_webview = types.SimpleNamespace(create_window=lambda *a, **k: window, start=start)
    monkeypatch.setattr(server, "_frontend_dist", lambda: pathlib.Path("."))
    monkeypatch.setattr(server, "_server", None)
    monkeypatch.setitem(sys.modules, "webview", fake_webview)
    monkeypatch.setattr(server_launch, "_bind", lambda *_args: object())
    monkeypatch.setattr(server_launch, "_health_ok", lambda *_args: True)
    monkeypatch.setattr(server_launch.threading, "Thread", _ImmediateThread)
    monkeypatch.setattr(uvicorn, "Config", lambda *args, **kwargs: (args, kwargs))
    monkeypatch.setattr(uvicorn, "Server", FakeServer)
    server._run_desktop()
    seen["after"] = app.state.desktop_dialogs
    return seen


def test_run_desktop_attaches_the_windows_dialogs_while_it_is_open(
    monkeypatch: pytest.MonkeyPatch, tmp_path: pathlib.Path
) -> None:
    monkeypatch.delenv(BRIDGE_ENV, raising=False)
    monkeypatch.setenv("FV_CONFIG_DIR", str(tmp_path))
    window = FakeWindow()
    seen = _run_desktop_with(monkeypatch, window)
    assert isinstance(seen["during"], PywebviewDialogs)
    assert seen["during"]._window is window
    assert seen["after"] is None  # gone with the window


def test_the_off_switch_keeps_desktop_on_typed_paths(
    monkeypatch: pytest.MonkeyPatch, tmp_path: pathlib.Path
) -> None:
    monkeypatch.setenv(BRIDGE_ENV, "0")
    monkeypatch.setenv("FV_CONFIG_DIR", str(tmp_path))
    seen = _run_desktop_with(monkeypatch, FakeWindow())
    assert seen == {"during": None, "after": None}
