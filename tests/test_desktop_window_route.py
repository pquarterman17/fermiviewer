"""``POST /api/desktop/window/*``: the page's half of the close guard.

Driven through the real app and a real ``ShellChannel``; the shell on the far
end is ``shell_fakes.FakeShell``, which records the notices it is sent.
"""

from __future__ import annotations

import io
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import fermiviewer.server as app_mod
from fermiviewer import auth
from fermiviewer.routes import desktop_window as route
from fermiviewer.server import create_app
from fermiviewer.shell_channel import ShellDialogs, ShellWindow
from fermiviewer.shell_server import BRIDGE_ENV, attach_shell
from shell_fakes import FakeShell

TOKEN = "t" * 43
OWN = {"Origin": "http://testserver"}
GUARD = f"{route.PREFIX}/close_guard"
ACK = f"{route.PREFIX}/close_ack"
DECISION = f"{route.PREFIX}/close_decision"
CALLS: list[tuple[str, dict[str, Any]]] = [
    (GUARD, {"armed": True}),
    (ACK, {}),
    (DECISION, {"close": True, "seq": 1}),
]


@pytest.fixture
def app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    web = tmp_path / "web"
    web.mkdir()
    (web / "index.html").write_text("<!doctype html><title>FermiViewer</title>")
    monkeypatch.setattr(app_mod, "_frontend_dist", lambda: web)
    return create_app(api_token=TOKEN)


@pytest.fixture
def shell() -> Iterator[FakeShell]:
    fake = FakeShell()
    yield fake
    fake.close()


@pytest.fixture
def attached(app: FastAPI, shell: FakeShell) -> FastAPI:
    app.state.desktop_dialogs = ShellDialogs(shell.channel)
    app.state.desktop_window = ShellWindow(shell.channel)
    return app


def _settled(shell: FakeShell) -> list[dict[str, Any]]:
    """Every notice the shell has been sent: a marker notice is written after
    the ones under test, and the pipe keeps their order."""
    shell.channel.notify("marker")
    seen = []
    while (notice := shell.wait_notice()) != {"op": "marker"}:
        seen.append(notice)
    return seen


# -- the gate ----------------------------------------------------------------


@pytest.mark.parametrize(("url", "body"), [*CALLS, (DECISION, {"nonsense": 1})])
def test_404_without_a_shell_whatever_the_body(
    app: FastAPI, url: str, body: dict[str, Any]
) -> None:
    assert TestClient(app).post(url, json=body, headers=OWN).status_code == 404


@pytest.mark.parametrize(("url", "body"), CALLS)
def test_token_is_required_like_every_api_route(
    attached: FastAPI, shell: FakeShell, url: str, body: dict[str, Any]
) -> None:
    client = TestClient(attached)
    client.headers.pop(auth.TOKEN_HEADER, None)
    assert client.post(url, json=body, headers=OWN).status_code == 401
    assert _settled(shell) == []


@pytest.mark.parametrize(("url", "body"), CALLS)
@pytest.mark.parametrize(
    "origin",
    [None, "http://testserver:8000", "https://evil.example", "https://tauri.localhost", "null"],
)
def test_403_for_a_missing_or_foreign_origin(
    attached: FastAPI, shell: FakeShell, url: str, body: dict[str, Any], origin: str | None
) -> None:
    headers = {} if origin is None else {"Origin": origin}
    assert TestClient(attached).post(url, json=body, headers=headers).status_code == 403
    assert _settled(shell) == []


@pytest.mark.parametrize(("url", "body"), CALLS)
def test_get_is_refused(
    attached: FastAPI, shell: FakeShell, url: str, body: dict[str, Any]
) -> None:
    assert TestClient(attached).get(url, headers=OWN).status_code in (404, 405)
    assert _settled(shell) == []


# -- what reaches the shell --------------------------------------------------


def test_each_route_sends_its_notice_in_order(attached: FastAPI, shell: FakeShell) -> None:
    client = TestClient(attached)
    for url, body in [
        (GUARD, {"armed": True}),
        (ACK, {}),
        (DECISION, {"close": False, "seq": 1}),
        (ACK, {}),
        (DECISION, {"close": True, "seq": 2}),
        (GUARD, {"armed": False}),
    ]:
        response = client.post(url, json=body, headers=OWN)
        assert (response.status_code, response.json()) == (200, {"ok": True})
    assert _settled(shell) == [
        {"op": "close_guard", "armed": True},
        {"op": "close_ack"},
        {"op": "close_decision", "close": False, "seq": 1},
        {"op": "close_ack"},
        {"op": "close_decision", "close": True, "seq": 2},
        {"op": "close_guard", "armed": False},
    ]


@pytest.mark.parametrize(
    "body",
    [
        {"close": True},  # no number: never an answer to anything
        {"close": True, "seq": None},
        {"close": True, "seq": "1"},
        {"close": True, "seq": 1.0},
        {"close": True, "seq": True},
        {"close": True, "seq": 0},
        {"close": True, "seq": -1},
        {"close": "yes", "seq": 1},
        {"close": 1, "seq": 1},
        {"seq": 1},
        {"close": True, "seq": 1, "force": True},
    ],
)
def test_a_decision_that_names_no_request_is_refused(
    attached: FastAPI, shell: FakeShell, body: dict[str, Any]
) -> None:
    assert TestClient(attached).post(DECISION, json=body, headers=OWN).status_code == 422
    assert _settled(shell) == []


@pytest.mark.parametrize("body", [{}, {"armed": "true"}, {"armed": 1}, {"armed": True, "seq": 1}])
def test_a_malformed_arm_is_refused(
    attached: FastAPI, shell: FakeShell, body: dict[str, Any]
) -> None:
    assert TestClient(attached).post(GUARD, json=body, headers=OWN).status_code == 422
    assert _settled(shell) == []


@pytest.mark.parametrize(("url", "body"), CALLS)
def test_a_shell_that_cannot_hold_a_close_says_so(
    app: FastAPI, shell: FakeShell, url: str, body: dict[str, Any]
) -> None:
    # dialogs but no window control: `fv --desktop`
    app.state.desktop_dialogs = ShellDialogs(shell.channel)
    response = TestClient(app).post(url, json=body, headers=OWN)
    assert response.status_code == 200
    assert response.json() == {"ok": False, "error": "no shell window", "supported": False}
    assert _settled(shell) == []


@pytest.mark.parametrize(("url", "body"), CALLS)
def test_a_shell_that_has_gone_is_reported_not_raised(
    attached: FastAPI, shell: FakeShell, url: str, body: dict[str, Any]
) -> None:
    shell.channel.close()
    response = TestClient(attached).post(url, json=body, headers=OWN)
    assert response.status_code == 200
    reply = response.json()
    assert reply["ok"] is False and "closed" in reply["error"] and "supported" not in reply


# -- attaching ---------------------------------------------------------------


def test_attach_shell_gives_the_window_control_and_the_off_switch_takes_it(
    app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert app.state.desktop_window is None
    monkeypatch.delenv(BRIDGE_ENV, raising=False)
    channel = attach_shell(app, io.BytesIO(), io.BytesIO(), lambda: None)
    assert isinstance(app.state.desktop_window, ShellWindow)
    channel.close()
    monkeypatch.setenv(BRIDGE_ENV, "0")
    attach_shell(app, io.BytesIO(), io.BytesIO(), lambda: None).close()
    assert app.state.desktop_window is None
    assert TestClient(app).post(GUARD, json={"armed": True}, headers=OWN).status_code == 404
