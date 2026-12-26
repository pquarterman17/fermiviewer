"""Local API token: every /api route and /api/ws need it; /api/health does not.

The token reaches the SPA as an HttpOnly cookie that the index sets only for
a request presenting the token in its launch URL (``/?token=...``) -- an
index that handed the cookie to any GET would hand it to any local process.
Programmatic callers send it in the ``X-FermiViewer-Token`` header.
"""

from __future__ import annotations

import hmac
import html
import re
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import fermiviewer.server as app_mod
from fermiviewer import auth
from fermiviewer.security import DEV_VITE_PORT_ENV
from fermiviewer.server import create_app

TOKEN = "t" * 43
HOST = "127.0.0.1:8000"
COOKIE = "fv_token_8000"
PROTECTED = "/api/session/launch-dir"


@pytest.fixture
def web_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    (tmp_path / "index.html").write_text("<!doctype html><title>FermiViewer</title>")
    (tmp_path / "app.js").write_text("console.log(1)")
    monkeypatch.setattr(app_mod, "_frontend_dist", lambda: tmp_path)
    return tmp_path


@pytest.fixture
def app(web_dir: Path, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    monkeypatch.delenv(DEV_VITE_PORT_ENV, raising=False)
    return create_app(api_token=TOKEN)


def _anon(app: FastAPI, cookies: dict[str, str] | None = None) -> TestClient:
    """A client with NO token (conftest authenticates every TestClient), plus
    ``cookies`` in its jar."""
    c = TestClient(app, headers={"Host": HOST}, cookies=cookies)
    c.headers.pop(auth.TOKEN_HEADER, None)
    return c


def _refresh_target(page: str) -> str:
    m = re.search(r'http-equiv="refresh" content="0; url=([^"]*)"', page)
    assert m, page
    return html.unescape(m.group(1))


def test_refresh_target_is_escaped(app: FastAPI) -> None:
    r = _anon(app).get(f'/?a=%22%3E&b="x<y&token={TOKEN}')
    assert "<y" not in r.text.split("url=", 1)[1]
    assert _refresh_target(r.text).startswith("/?a=")


# ── /api/* ───────────────────────────────────────────────────────────


def test_api_401_without_token(app: FastAPI) -> None:
    c = _anon(app)
    r = c.get(PROTECTED)
    assert r.status_code == 401
    assert r.json() == {"detail": "missing or invalid API token"}
    assert c.post("/api/session/open", json={"paths": ["x"]}).status_code == 401


def test_api_401_with_wrong_token(app: FastAPI) -> None:
    c = _anon(app)
    assert c.get(PROTECTED, headers={auth.TOKEN_HEADER: "u" * 43}).status_code == 401
    assert _anon(app, {COOKIE: "u" * 43}).get(PROTECTED).status_code == 401
    # a right token under another port's cookie name is not this server's cookie
    assert _anon(app, {"fv_token_9000": TOKEN}).get(PROTECTED).status_code == 401


def test_api_ok_with_cookie(app: FastAPI) -> None:
    assert _anon(app, {COOKIE: TOKEN}).get(PROTECTED).status_code == 200


def test_api_ok_with_header(app: FastAPI) -> None:
    c = _anon(app)
    assert c.get(PROTECTED, headers={auth.TOKEN_HEADER: TOKEN}).status_code == 200


def test_health_is_exempt(app: FastAPI) -> None:
    r = _anon(app).get("/api/health")
    assert r.status_code == 200
    assert r.json()["app"] == "fermiviewer"


def test_preflight_is_not_exempt(web_dir: Path) -> None:
    # there is no CORS layer, so nothing answers a preflight on purpose: it
    # gets the same 401 as any other tokenless /api request
    app = create_app(api_token=TOKEN, dev_origins={"http://localhost:5173"})
    r = _anon(app).options(
        PROTECTED,
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert r.status_code == 401


def test_compare_is_constant_time(app: FastAPI, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[tuple[bytes, bytes]] = []
    real = hmac.compare_digest

    def spy(a: bytes, b: bytes) -> bool:
        calls.append((a, b))
        return real(a, b)

    monkeypatch.setattr(auth.hmac, "compare_digest", spy)
    _anon(app).get(PROTECTED, headers={auth.TOKEN_HEADER: TOKEN})
    assert (TOKEN.encode(), TOKEN.encode()) in calls


# ── /api/ws ──────────────────────────────────────────────────────────


def test_ws_rejected_without_token(app: FastAPI) -> None:
    with pytest.raises(WebSocketDisconnect) as exc:
        with _anon(app).websocket_connect("/api/ws"):
            pass
    assert exc.value.code == 1008


def test_ws_rejected_with_wrong_token(app: FastAPI) -> None:
    with pytest.raises(WebSocketDisconnect):
        with _anon(app, {COOKIE: "u" * 43}).websocket_connect("/api/ws"):
            pass


def test_ws_accepted_with_cookie(app: FastAPI) -> None:
    before = app_mod.presence.clients
    with _anon(app, {COOKIE: TOKEN}).websocket_connect("/api/ws"):
        assert app_mod.presence.clients == before + 1


def test_ws_refused_client_cannot_stop_or_hold_the_server(app: FastAPI) -> None:
    before = app_mod.presence.connections
    with pytest.raises(WebSocketDisconnect):
        with _anon(app).websocket_connect("/api/ws") as ws:
            ws.send_text("closing")
    assert app_mod.presence.connections == before


def test_only_an_authorised_page_request_holds_the_server(
    app: FastAPI, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[bool] = []
    monkeypatch.setattr(app.state, "page_requested", lambda: asked.append(True))
    _anon(app).get("/")
    _anon(app, {COOKIE: "u" * 43}).get("/")
    assert asked == []
    _anon(app, {COOKIE: TOKEN}).get("/", headers={"sec-fetch-dest": "image"})
    assert asked == []
    _anon(app, {COOKIE: TOKEN}).get("/")
    assert asked == [True]


@pytest.mark.parametrize("path", ["/api/ws/", "/api/ws2", "/nope", "/"])
def test_ws_to_unknown_path_closes_cleanly(app: FastAPI, path: str) -> None:
    """Not a StaticFiles assertion / 500: the upgrade is simply refused."""
    with pytest.raises(WebSocketDisconnect) as exc:
        with _anon(app).websocket_connect(path):
            pass
    assert exc.value.code in (1008, 1000)


# ── SPA index: the cookie bootstrap ──────────────────────────────────


def test_index_without_token_is_401_page(app: FastAPI) -> None:
    r = _anon(app).get("/")
    assert r.status_code == 401
    assert "text/html" in r.headers["content-type"]
    assert "set-cookie" not in r.headers


@pytest.mark.parametrize(
    "path", ["//", "/index.html/", "/./", "/%2e/", "/x/../", "/index.html/.", "//index.html"]
)
def test_index_gate_covers_every_spelling(app: FastAPI, path: str) -> None:
    r = _anon(app).get(path, follow_redirects=False)
    assert r.status_code == 401, path
    assert "FermiViewer is locked" in r.text and "console.log" not in r.text
    assert "set-cookie" not in r.headers


def test_index_spelling_with_cookie_still_serves(app: FastAPI) -> None:
    assert _anon(app, {COOKIE: TOKEN}).get("//").status_code == 200


def test_launch_url_on_odd_spelling_refreshes_to_a_canonical_path(app: FastAPI) -> None:
    r = _anon(app).get(f"//?token={TOKEN}", follow_redirects=False)
    assert r.status_code == 200
    assert _refresh_target(r.text) == "/"  # never "//": that is protocol-relative


def test_openapi_and_docs_are_not_served(app: FastAPI) -> None:
    c = _anon(app)
    for path in ("/openapi.json", "/docs", "/redoc", "/api/openapi.json"):
        assert c.get(path).status_code in (401, 404), path
    assert app.openapi_url is None and app.docs_url is None and app.redoc_url is None


def test_locked_page_says_how_to_get_in(app: FastAPI) -> None:
    missing = _anon(app).get("/")
    stale = _anon(app).get("/?token=" + "u" * 43)
    for r in (missing, stale):
        assert r.status_code == 401
        assert "fv --print-url" in r.text and "Relaunch" in r.text
        assert "link fv printed" not in r.text
        assert "<style" not in r.text.lower() and "<script" not in r.text.lower()
        assert TOKEN not in r.text and "u" * 43 not in r.text  # never echoes a token
    assert "earlier FermiViewer session" in stale.text
    assert "earlier FermiViewer session" not in missing.text


def test_index_with_wrong_token_sets_no_cookie(app: FastAPI) -> None:
    r = _anon(app).get("/?token=" + "u" * 43, follow_redirects=False)
    assert r.status_code == 401
    assert "set-cookie" not in r.headers


def test_index_launch_url_sets_cookie_and_strips_token(app: FastAPI) -> None:
    r = _anon(app).get(f"/?view=calc&token={TOKEN}", follow_redirects=False)
    # a meta refresh, not a 303: Chromium withholds a Strict cookie from a
    # redirect chain that another site started (web_guard._bootstrap)
    assert r.status_code == 200
    assert _refresh_target(r.text) == "/?view=calc"
    cookie = r.headers["set-cookie"]
    assert cookie.startswith(f"{COOKIE}={TOKEN};")
    attrs = {a.strip().lower() for a in cookie.split(";")[1:]}
    assert {"httponly", "samesite=strict", "path=/"} <= attrs
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["referrer-policy"] == "no-referrer"


def test_index_with_cookie_serves_spa(app: FastAPI) -> None:
    c = _anon(app)
    boot = c.get(f"/?token={TOKEN}")
    r = c.get(_refresh_target(boot.text))  # what the refresh loads, cookie in the jar
    assert r.status_code == 200
    assert "<title>FermiViewer</title>" in r.text
    assert c.get(PROTECTED).status_code == 200  # the jar now authenticates /api


def test_static_assets_are_exempt(app: FastAPI) -> None:
    assert _anon(app).get("/app.js").status_code == 200


def test_dev_bootstrap_only_in_dev(web_dir: Path) -> None:
    prod = create_app(api_token=TOKEN, dev_origins=())
    r = _anon(prod).get(f"/api/auth/bootstrap?token={TOKEN}", follow_redirects=False)
    assert r.status_code == 401
    dev = create_app(api_token=TOKEN, dev_origins={"http://localhost:5173"})
    c = TestClient(dev, headers={"Host": "localhost:5173"})
    c.headers.pop(auth.TOKEN_HEADER, None)
    r = c.get(f"/api/auth/bootstrap?token={TOKEN}&view=calc", follow_redirects=False)
    assert r.status_code == 200
    assert _refresh_target(r.text) == "/?view=calc"
    assert r.headers["set-cookie"].startswith(f"fv_token_5173={TOKEN};")
    bad = c.get("/api/auth/bootstrap?token=nope", follow_redirects=False)
    assert bad.status_code == 401


# ── token source ─────────────────────────────────────────────────────


def test_token_comes_from_env(monkeypatch: pytest.MonkeyPatch, web_dir: Path) -> None:
    monkeypatch.setenv(auth.TOKEN_ENV, "e" * 40)
    assert create_app().state.api_token == "e" * 40


def test_token_random_per_app_without_env(monkeypatch: pytest.MonkeyPatch, web_dir: Path) -> None:
    monkeypatch.delenv(auth.TOKEN_ENV, raising=False)
    a, b = create_app().state.api_token, create_app().state.api_token
    assert a != b
    assert len(a) >= 43


@pytest.mark.parametrize("bad", ["short", "x" * 40 + ";", "x" * 40 + " y"])
def test_weak_or_unsafe_env_token_refused(monkeypatch: pytest.MonkeyPatch, bad: str) -> None:
    monkeypatch.setenv(auth.TOKEN_ENV, bad)
    with pytest.raises(ValueError, match=auth.TOKEN_ENV):
        auth.resolve_token()


@pytest.mark.parametrize(
    ("query", "kept"),
    [
        ("token=x", ""),
        ("harness&token=x", "harness"),
        ("view=calc&token=x&a=1", "view=calc&a=1"),
        ("%74oken=x&b=%20", "b=%20"),
    ],
)
def test_strip_token_query_keeps_the_rest_verbatim(query: str, kept: str) -> None:
    assert auth.strip_token_query(query) == kept


# ── Content-Security-Policy ──────────────────────────────────────────


def test_index_and_assets_carry_the_csp(app: FastAPI) -> None:
    c = _anon(app, {COOKIE: TOKEN})
    for path in ("/", "/app.js"):
        csp = c.get(path).headers["content-security-policy"]
        for directive in (
            "default-src 'self'",
            "script-src 'self'",
            "object-src 'none'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
        ):
            assert directive in csp
        assert "unsafe-eval" not in csp
        assert "'unsafe-inline'" not in csp.split("style-src-attr")[0]  # scripts/sheets never
    assert "content-security-policy" in _anon(app).get("/").headers  # the locked page too


def test_csp_allows_what_the_spa_loads(app: FastAPI) -> None:
    csp = _anon(app, {COOKIE: TOKEN}).get("/").headers["content-security-policy"]
    # the export preview is a blob: <img>; the stage cursor is a data: SVG
    assert "img-src 'self' data: blob:" in csp
    assert "style-src 'self'" in csp
    assert "style-src-attr 'unsafe-inline'" in csp


def test_api_responses_carry_no_csp(app: FastAPI) -> None:
    # an exported PDF opened in a tab must keep the browser's PDF viewer
    assert "content-security-policy" not in _anon(app).get("/api/health").headers


def test_tauri_csp_matches_the_servers() -> None:
    import json

    from fermiviewer.web_guard import CSP

    conf = Path(__file__).resolve().parents[1] / "src-tauri" / "tauri.conf.json"
    assert json.loads(conf.read_text())["app"]["security"]["csp"] == CSP


@pytest.mark.parametrize("page", ["index.html", "public/loading.html"])
def test_shipped_pages_have_no_inline_script_or_style(page: str) -> None:
    # script-src / style-src are 'self'-only: an inline <script> or <style>
    # block would be refused (the pages' code lives in public/*.js, *.css)
    text = (Path(__file__).resolve().parents[1] / "frontend" / page).read_text()
    for tag in re.findall(r"<(script|style)\b([^>]*)>", text, flags=re.IGNORECASE):
        if tag[0].lower() == "style":
            raise AssertionError("inline <style> block")
        assert "src=" in tag[1].lower(), f"inline <script> in {page}"
