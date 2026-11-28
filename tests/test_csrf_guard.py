"""Cross-origin (CSRF) + Host-header (DNS-rebinding) guards on the API."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from fermiviewer.server import create_app

pytestmark = pytest.mark.api


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app())


def test_no_origin_allowed(client: TestClient) -> None:
    # same-origin navigations / desktop shell / curl / tests send no Origin
    assert client.get("/api/health").status_code == 200


@pytest.mark.parametrize(
    "origin",
    [
        "tauri://localhost",  # Tauri (macOS/Linux)
        "http://tauri.localhost",  # Tauri (Windows)
    ],
)
def test_shell_origins_allowed(client: TestClient, origin: str) -> None:
    assert client.get("/api/health", headers={"Origin": origin}).status_code == 200


def test_own_origin_allowed(client: TestClient) -> None:
    # the served SPA: Origin port matches the Host port (see test_origin_guard.py)
    h = {"Host": "127.0.0.1:8000", "Origin": "http://localhost:8000"}
    assert client.get("/api/health", headers=h).status_code == 200


@pytest.mark.parametrize("origin", ["https://evil.example", "http://attacker.test:8000", "null"])
def test_foreign_origin_blocked(client: TestClient, origin: str) -> None:
    # reads…
    assert client.get("/api/health", headers={"Origin": origin}).status_code == 403
    # …and mutations are both rejected before reaching the route
    r = client.post(
        "/api/session/open", json={"paths": []}, headers={"Origin": origin}
    )
    assert r.status_code == 403


def test_guard_only_covers_api(client: TestClient) -> None:
    # non-/api paths aren't origin-guarded (no 403 from the guard)
    assert (
        client.get("/", headers={"Origin": "https://evil.example"}).status_code != 403
    )


# ── Host header (DNS-rebinding) guard ────────────────────────────────


def test_spoofed_host_blocked(client: TestClient) -> None:
    # no Origin header at all — the same-origin request a DNS-rebinding
    # attack relies on — but the Host header names a foreign hostname
    r = client.get("/api/health", headers={"Host": "evil.example"})
    assert r.status_code == 403


@pytest.mark.parametrize(
    "host",
    [
        "127.0.0.1",
        "127.0.0.1:8000",
        "localhost",
        "localhost:5173",
        "[::1]",
        "[::1]:8000",
        "testserver",  # conftest.py extends ALLOWED_HOSTS for the suite
    ],
)
def test_allowed_hosts_pass(client: TestClient, host: str) -> None:
    assert client.get("/api/health", headers={"Host": host}).status_code == 200


def test_host_guard_covers_non_api_paths_too(client: TestClient) -> None:
    # unlike the Origin/CSRF guard, the Host guard applies everywhere —
    # DNS rebinding isn't limited to /api
    assert (
        client.get("/", headers={"Host": "evil.example"}).status_code == 403
    )
