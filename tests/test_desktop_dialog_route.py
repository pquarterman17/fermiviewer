"""``POST /api/desktop/dialog`` and the ``fv_shell_<port>`` marker cookie.

The route is driven through the real app and a real ``ShellChannel``; the
shell on the far end is ``shell_fakes.FakeShell``.
"""

from __future__ import annotations

import asyncio
import io
import os
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

import fermiviewer.server as app_mod
from fermiviewer import auth
from fermiviewer.routes import desktop_dialog as route
from fermiviewer.security import is_own_origin
from fermiviewer.server import create_app
from fermiviewer.shell_channel import ShellDialogs
from fermiviewer.shell_server import BRIDGE_ENV, EXIT_GRACE_S, attach_shell, bridge_enabled
from shell_fakes import FakeShell

TOKEN = "t" * 43
URL = "/api/desktop/dialog"
ORIGIN = "http://testserver"  # TestClient's own origin (Host testserver, port 80)
OWN = {"Origin": ORIGIN}
SHELL_COOKIE = "fv_shell_80"


@pytest.fixture
def web_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<!doctype html><title>FermiViewer</title>")
    monkeypatch.setattr(app_mod, "_frontend_dist", lambda: web)
    return web


@pytest.fixture
def app(web_dir: Path) -> FastAPI:
    return create_app(api_token=TOKEN)


@pytest.fixture
def shell() -> Iterator[FakeShell]:
    fake = FakeShell(lambda _request: {"paths": None})
    yield fake
    fake.close()


@pytest.fixture
def attached(app: FastAPI, shell: FakeShell) -> FastAPI:
    app.state.desktop_dialogs = ShellDialogs(shell.channel)
    return app


def _post(client: TestClient, body: dict[str, Any], **headers: str) -> Any:
    return client.post(URL, json=body, headers=headers or OWN)


# -- the gate ----------------------------------------------------------------


@pytest.mark.parametrize("body", [{"kind": "pick-folder"}, {"kind": "nonsense"}, {}])
def test_404_without_a_shell_whatever_the_body(app: FastAPI, body: dict[str, Any]) -> None:
    response = _post(TestClient(app), body)
    assert response.status_code == 404
    assert "set-cookie" not in response.headers


def test_token_is_required_like_every_api_route(attached: FastAPI, shell: FakeShell) -> None:
    client = TestClient(attached)
    client.headers.pop(auth.TOKEN_HEADER, None)
    assert _post(client, {"kind": "pick-folder"}).status_code == 401
    assert shell.requests == []


@pytest.mark.parametrize(
    "origin",
    [
        None,  # curl, a same-origin GET, another local process
        "http://testserver:8000",  # another port on this host
        "http://localhost:5173",
        "https://testserver",
        "https://evil.example",
        "https://tauri.localhost",  # the splash page: allowed in general, not here
        "http://tauri.localhost",
        "tauri://localhost",
        "null",
    ],
)
def test_403_for_a_missing_or_foreign_origin(
    attached: FastAPI, shell: FakeShell, origin: str | None
) -> None:
    client = TestClient(attached)
    headers = {} if origin is None else {"Origin": origin}
    response = client.post(URL, json={"kind": "pick-folder"}, headers=headers)
    assert response.status_code == 403
    assert shell.requests == []  # no dialog was asked for


def test_get_is_refused(attached: FastAPI, shell: FakeShell) -> None:
    response = TestClient(attached).get(URL, headers=OWN)
    # no GET route: the request falls through to the SPA mount's 404
    assert response.status_code in (404, 405)
    assert shell.requests == []


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "nonsense"},
        {},
        {"kind": "pick-folder", "title": "Pick me"},  # the page never names the dialog
        {"kind": "pick-folder", "filters": []},
        {"kind": "open-files", "paths": ["/etc/passwd"]},  # nor supplies its result
    ],
)
def test_unknown_kinds_and_fields_are_422(
    attached: FastAPI, shell: FakeShell, body: dict[str, Any]
) -> None:
    assert _post(TestClient(attached), body).status_code == 422
    assert shell.requests == []


def test_is_own_origin_needs_the_arrival_port() -> None:
    def check(origin: str | None, host: str, port: int | None) -> bool:
        return is_own_origin(origin, host_header=host, scheme="http", server_port=port)

    assert check("http://127.0.0.1:8000", "127.0.0.1:8000", 8000)
    assert check("http://localhost:8000", "127.0.0.1:8000", 8000)
    assert not check("http://127.0.0.1:8000", "127.0.0.1:8000", 8001)  # Host lies
    assert not check("http://127.0.0.1:8000", "127.0.0.1:8000", None)
    assert not check("http://127.0.0.1:8001", "127.0.0.1:8000", 8000)
    assert not check("http://127.0.0.1:8000", "evil.example:8000", 8000)
    assert not check(None, "127.0.0.1:8000", 8000)
    assert not check("", "127.0.0.1:8000", 8000)


# -- what a dialog returns ---------------------------------------------------


def test_cancel_returns_null_and_changes_nothing(
    attached: FastAPI, shell: FakeShell, tmp_path: Path
) -> None:
    before = sorted(p.name for p in tmp_path.iterdir())
    client = TestClient(attached)
    for kind in ("open-project", "save-project", "export-bundle", "pick-folder", "open-files"):
        response = _post(client, {"kind": kind, "directory": str(tmp_path)})
        assert response.status_code == 200
        assert response.json() == {"paths": None}
    assert len(shell.requests) == 5
    assert sorted(p.name for p in tmp_path.iterdir()) == before
    assert client.get("/api/session/launch-dir").status_code == 200  # still serving


def test_the_chosen_paths_come_back(attached: FastAPI, shell: FakeShell, tmp_path: Path) -> None:
    picked = [str(tmp_path / "a \u00b5.dm4"), str(tmp_path / "b.tif")]
    shell.answer = lambda r: {"paths": picked if r["multiple"] else picked[:1]}
    client = TestClient(attached)
    assert _post(client, {"kind": "open-files"}).json() == {"paths": picked}
    assert _post(client, {"kind": "pick-folder"}).json() == {"paths": picked[:1]}


def test_each_kind_fixes_its_title_and_filters(
    attached: FastAPI, shell: FakeShell, tmp_path: Path
) -> None:
    client = TestClient(attached)
    here = str(tmp_path)
    _post(client, {"kind": "open-project", "directory": here, "filename": "ignored.fvp"})
    _post(client, {"kind": "save-project", "filename": "C:\\secret\\..\\study.fvp"})
    _post(client, {"kind": "export-bundle"})
    _post(client, {"kind": "pick-folder", "directory": str(tmp_path / "gone")})
    _post(client, {"kind": "open-files"})
    opened, saved, bundle, folder, files = shell.requests
    project = {"name": "FermiViewer project", "extensions": ["fvp"]}
    assert (opened["kind"], opened["title"], opened["directory"]) == ("open", "Open Project", here)
    assert (opened["multiple"], opened["filename"]) == (False, "")
    assert opened["filters"][0] == project
    assert opened["filters"][-1] == {"name": "All files", "extensions": ["*"]}
    assert (saved["kind"], saved["title"], saved["filters"]) == ("save", "Save Project", [project])
    assert saved["filename"] == "study.fvp"  # only the last component of a suggestion
    assert (bundle["title"], bundle["filename"]) == ("Export Project Bundle", "project.fvp")
    assert folder == {
        "id": folder["id"],
        "op": "dialog",
        "kind": "folder",
        "title": "Choose Folder",
        "directory": "",
        "multiple": False,
        "filename": "",
        "filters": [],
    }
    assert (files["kind"], files["title"], files["multiple"]) == ("open", "Open Images", True)
    images = files["filters"][0]["extensions"]
    assert "dm4" in images and "tif" in images
    assert all(e.isalnum() for e in images)  # no dots, globs or separators
    assert files["filters"][-1]["extensions"] == ["*"]


def test_a_failed_dialog_is_a_502_not_a_cancel(attached: FastAPI, shell: FakeShell) -> None:
    shell.answer = lambda _r: {"error": "no display"}
    response = _post(TestClient(attached), {"kind": "pick-folder"})
    assert response.status_code == 502
    assert "no display" in response.json()["detail"]


def test_a_shell_that_went_away_is_a_502(attached: FastAPI, shell: FakeShell) -> None:
    shell.channel.close()
    assert _post(TestClient(attached), {"kind": "pick-folder"}).status_code == 502


def test_a_second_dialog_while_one_is_open_is_409(
    attached: FastAPI, shell: FakeShell, tmp_path: Path
) -> None:
    # absolute on this platform: "/abs/..." is not, on Windows with Python 3.13
    chosen = str(tmp_path / "study.fvp")
    shell.answer = None  # the first dialog stays on screen
    client = TestClient(attached)
    first: list[Any] = []
    thread = threading.Thread(
        target=lambda: first.append(_post(client, {"kind": "open-project"})), daemon=True
    )
    thread.start()
    shell.wait_request()

    second = _post(TestClient(attached), {"kind": "pick-folder"})
    assert second.status_code == 409
    assert "already open" in second.json()["detail"]
    assert len(shell.requests) == 1  # the shell was not asked again

    # the server is not blocked while the dialog is up
    assert TestClient(attached).get("/api/health").status_code == 200

    shell.send({"id": shell.requests[0]["id"], "paths": [chosen]})
    thread.join(timeout=10)
    assert not thread.is_alive()
    assert first[0].json() == {"paths": [chosen]}
    # released: the next dialog opens
    shell.answer = lambda _r: {"paths": None}
    assert _post(TestClient(attached), {"kind": "pick-folder"}).status_code == 200


def test_the_dialog_lock_is_not_left_held_by_a_failure(
    attached: FastAPI, shell: FakeShell
) -> None:
    shell.answer = lambda _r: {"error": "boom"}
    client = TestClient(attached)
    assert _post(client, {"kind": "pick-folder"}).status_code == 502
    assert _post(client, {"kind": "pick-folder"}).status_code == 502  # not 409
    assert not route._dialog_lock.locked()


def test_the_lock_outlives_a_request_that_went_away() -> None:
    """The request is gone but the dialog is still on screen: a second one
    must stay a 409 until the first really closes."""
    on_screen = threading.Event()
    closed = threading.Event()

    def dialog() -> list[str]:
        on_screen.set()
        assert closed.wait(10)
        return ["dropped"]

    async def scenario() -> None:
        request = asyncio.ensure_future(route._run_dialog(dialog))
        assert await asyncio.to_thread(on_screen.wait, 10)
        request.cancel()
        with pytest.raises(asyncio.CancelledError):
            await request
        assert route._dialog_lock.locked()
        with pytest.raises(HTTPException) as refused:
            await route._run_dialog(lambda: None)
        assert refused.value.status_code == 409

    try:
        asyncio.run(scenario())
        assert route._dialog_lock.locked()
    finally:
        closed.set()
        for thread in threading.enumerate():
            if thread.name == "fv-dialog":
                thread.join(timeout=10)
    assert not route._dialog_lock.locked()


# -- the marker cookie -------------------------------------------------------


def _cookies(response: Any) -> list[str]:
    return [v for k, v in response.headers.multi_items() if k == "set-cookie"]


def test_launch_url_marks_the_page_only_when_a_shell_is_attached(
    app: FastAPI, shell: FakeShell
) -> None:
    client = TestClient(app, follow_redirects=False)
    plain = client.get(f"/?token={TOKEN}")
    assert not any(c.startswith(SHELL_COOKIE) for c in _cookies(plain))

    app.state.desktop_dialogs = ShellDialogs(shell.channel)
    marked = client.get(f"/?token={TOKEN}")
    [marker] = [c for c in _cookies(marked) if c.startswith(SHELL_COOKIE)]
    assert marker == f"{SHELL_COOKIE}=tauri; SameSite=Strict; Path=/"
    assert "HttpOnly" not in marker  # the page must be able to read it
    assert TOKEN not in marker
    # the token cookie is still set, and still HttpOnly
    assert any(c.startswith("fv_token_80=") and "HttpOnly" in c for c in _cookies(marked))


def test_a_wrong_launch_token_gets_no_marker(attached: FastAPI) -> None:
    response = TestClient(attached, follow_redirects=False).get("/?token=" + "x" * 43)
    assert response.status_code == 401
    assert _cookies(response) == []


def test_a_reload_keeps_the_marker_and_a_stale_one_is_cleared(
    app: FastAPI, shell: FakeShell
) -> None:
    client = TestClient(app, cookies={"fv_token_80": TOKEN, SHELL_COOKIE: "tauri"})
    client.headers.pop(auth.TOKEN_HEADER, None)
    stale = client.get("/")
    assert stale.status_code == 200
    assert _cookies(stale) == [f"{SHELL_COOKIE}=; Max-Age=0; SameSite=Strict; Path=/"]

    app.state.desktop_dialogs = ShellDialogs(shell.channel)
    kept = client.get("/")
    assert _cookies(kept) == [f"{SHELL_COOKIE}=tauri; SameSite=Strict; Path=/"]


def test_a_plain_browser_session_never_sees_the_marker(app: FastAPI) -> None:
    client = TestClient(app, cookies={"fv_token_80": TOKEN})
    assert _cookies(client.get("/")) == []


# -- attaching ---------------------------------------------------------------


@pytest.fixture
def no_watchdog(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Record the exit watchdog instead of arming it: the delay of each one
    that was started (a timer that is built but never started ends nothing)."""
    armed: list[float] = []

    class Recorded:
        daemon = False

        def __init__(self, interval: float, function: Any, args: Any = ()) -> None:
            assert (function, tuple(args)) == (os._exit, (0,))
            self.interval = interval

        def start(self) -> None:
            assert self.daemon  # must not keep the process alive itself
            armed.append(self.interval)

    monkeypatch.setattr("fermiviewer.shell_server.threading.Timer", Recorded)
    return armed


@pytest.mark.parametrize("reason", ["eof", "shutdown", "error"])
def test_attach_shell_opens_the_route_and_stops_the_server_with_the_shell(
    app: FastAPI, monkeypatch: pytest.MonkeyPatch, no_watchdog: list[float], reason: str
) -> None:
    monkeypatch.delenv(BRIDGE_ENV, raising=False)
    stopped: list[bool] = []
    channel = attach_shell(app, io.BytesIO(), io.BytesIO(), lambda: stopped.append(True))
    assert isinstance(app.state.desktop_dialogs, ShellDialogs)
    assert app.state.desktop_dialogs.shell == "tauri"
    assert channel.on_close is not None
    channel.on_close(reason)
    assert stopped == [True]
    assert no_watchdog == [EXIT_GRACE_S]  # a stuck shutdown is ended anyway


def test_the_off_switch_attaches_no_dialogs_but_keeps_the_shutdown(
    app: FastAPI, monkeypatch: pytest.MonkeyPatch, no_watchdog: list[float]
) -> None:
    monkeypatch.setenv(BRIDGE_ENV, "0")
    stopped: list[bool] = []
    channel = attach_shell(app, io.BytesIO(), io.BytesIO(), lambda: stopped.append(True))
    assert app.state.desktop_dialogs is None
    assert _post(TestClient(app), {"kind": "pick-folder"}).status_code == 404
    assert channel.on_close is not None
    channel.on_close("shutdown")
    assert stopped == [True]


@pytest.mark.parametrize(("value", "on"), [("", True), ("1", True), (" 0 ", False), ("0", False)])
def test_only_zero_turns_the_bridge_off(value: str, on: bool) -> None:
    assert bridge_enabled({BRIDGE_ENV: value}) is on
    assert bridge_enabled({}) is True
