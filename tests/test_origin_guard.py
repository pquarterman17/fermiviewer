"""The API's Origin guard admits only this server's OWN origin (quantized BUG-030).

Rule: the Origin's scheme and port must equal the request's scheme and Host
port (``localhost`` / ``127.0.0.1`` interchangeable), plus the exact Tauri
shell origins, plus the Vite dev origin under ``fv --dev`` only. The older
cases live in ``test_csrf_guard.py``.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from fermiviewer.security import DEV_VITE_PORT_ENV, dev_origins, origin_allowed
from fermiviewer.server import create_app

pytestmark = pytest.mark.api

BLOCKED = {"detail": "cross-origin API request blocked"}


@pytest.fixture
def prod(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.delenv(DEV_VITE_PORT_ENV, raising=False)
    return TestClient(create_app())


@pytest.fixture
def dev(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv(DEV_VITE_PORT_ENV, "5173")
    return TestClient(create_app())


@pytest.mark.parametrize("port", [8000, 51234])
@pytest.mark.parametrize("host_name", ["127.0.0.1", "localhost"])
@pytest.mark.parametrize("origin_name", ["127.0.0.1", "localhost"])
def test_same_origin_either_alias_allowed(
    prod: TestClient, port: int, host_name: str, origin_name: str
) -> None:
    h = {"Host": f"{host_name}:{port}", "Origin": f"http://{origin_name}:{port}"}
    assert prod.get("/api/health", headers=h).status_code == 200


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:9999",
        "http://127.0.0.1:8888",
        "http://localhost:5173",  # Vite dev server, outside --dev
        "http://localhost",  # port 80, not 8000
        "http://[::1]:8000",  # ::1 is not an alias of 127.0.0.1
        "https://127.0.0.1:8000",  # other scheme
    ],
)
def test_other_local_origin_refused(prod: TestClient, origin: str) -> None:
    h = {"Host": "127.0.0.1:8000", "Origin": origin}
    for r in (
        prod.get("/api/health", headers=h),
        prod.post("/api/session/open", json={"paths": []}, headers=h),
    ):
        assert r.status_code == 403
        assert r.json() == BLOCKED


def test_ipv6_origin_passes_only_on_ipv6_host(prod: TestClient) -> None:
    h = {"Host": "[::1]:8000", "Origin": "http://[::1]:8000"}
    assert prod.get("/api/health", headers=h).status_code == 200


def test_missing_and_null_origin(prod: TestClient) -> None:
    assert prod.get("/api/health", headers={"Host": "127.0.0.1:8000"}).status_code == 200
    h = {"Host": "127.0.0.1:8000", "Origin": "null"}
    assert prod.get("/api/health", headers=h).status_code == 403


@pytest.mark.parametrize("vite_host", ["localhost", "127.0.0.1"])
def test_dev_origin_allowed_in_dev(dev: TestClient, vite_host: str) -> None:
    h = {"Host": "127.0.0.1:8000", "Origin": f"http://{vite_host}:5173"}
    assert dev.get("/api/health", headers=h).status_code == 200
    # dev admits ONLY the Vite port, not any other local port
    h2 = {"Host": "127.0.0.1:8000", "Origin": "http://localhost:9999"}
    assert dev.get("/api/health", headers=h2).status_code == 403


@pytest.mark.parametrize("vite_host", ["localhost", "127.0.0.1"])
def test_dev_origin_refused_outside_dev(prod: TestClient, vite_host: str) -> None:
    h = {"Host": "127.0.0.1:8000", "Origin": f"http://{vite_host}:5173"}
    assert prod.get("/api/health", headers=h).status_code == 403


@pytest.mark.parametrize(
    "origin", ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]
)
def test_tauri_origins(prod: TestClient, origin: str) -> None:
    assert prod.get("/api/health", headers={"Origin": origin}).status_code == 200


def test_crafted_tauri_lookalike_refused(prod: TestClient) -> None:
    h = {"Origin": "http://evil.tauri.localhost"}
    assert prod.get("/api/health", headers=h).status_code == 403


def test_origin_allowed_unit() -> None:
    assert origin_allowed("http://localhost:8000", host_header="127.0.0.1:8000", scheme="http")
    assert not origin_allowed("http://localhost:8001", host_header="127.0.0.1:8000", scheme="http")
    assert origin_allowed(
        "http://localhost:5173",
        host_header="127.0.0.1:8000",
        scheme="http",
        extra_origins=dev_origins(5173),
    )
    # a ws upgrade carries an http page origin
    assert origin_allowed("http://localhost:8000", host_header="localhost:8000", scheme="ws")
