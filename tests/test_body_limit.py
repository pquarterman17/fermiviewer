"""Request-body caps: refused while streaming, before a route reads the body."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from fermiviewer import body_limit
from fermiviewer.server import create_app

pytestmark = pytest.mark.api

JSON = {"content-type": "application/json"}


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app())


def test_limits_are_generous_enough_for_instrument_uploads() -> None:
    # 4D-STEM raw acquisitions are several GiB; the multipart cap must clear them
    assert body_limit.limit_for("multipart/form-data; boundary=x") >= 8 * 1024**3
    assert body_limit.limit_for("application/json") == body_limit.MAX_JSON_BODY_BYTES
    assert body_limit.limit_for("Multipart/Form-Data") == body_limit.MAX_UPLOAD_BYTES


def test_declared_oversize_json_is_413(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(body_limit, "MAX_JSON_BODY_BYTES", 100)
    r = client.post("/api/session/open", content=b"x" * 101, headers=JSON)
    assert r.status_code == 413
    assert r.json() == {"detail": "request body too large (limit 100 bytes)"}


def test_chunked_oversize_json_is_413(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(body_limit, "MAX_JSON_BODY_BYTES", 100)

    def chunks():
        for _ in range(5):
            yield b"y" * 50

    r = client.post("/api/session/open", content=chunks(), headers=JSON)
    assert r.status_code == 413


def test_oversize_prefs_body_is_413(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(body_limit, "MAX_JSON_BODY_BYTES", 64)
    body = b'{"slots":{"a":"' + b"z" * 200 + b'"}}'
    assert client.put("/api/prefs", content=body, headers=JSON).status_code == 413


def test_oversize_multipart_upload_is_413(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(body_limit, "MAX_UPLOAD_BYTES", 1000)
    r = client.post("/api/session/upload", files=[("files", ("a.bin", b"q" * 2000))])
    assert r.status_code == 413


def test_multipart_under_cap_reaches_the_route(client: TestClient) -> None:
    # not a readable image: the route answers its own error, not 413
    r = client.post("/api/session/upload", files=[("files", ("a.bin", b"q" * 2000))])
    assert r.status_code != 413


def test_json_under_cap_is_untouched(client: TestClient) -> None:
    assert client.post("/api/session/open", json={"paths": []}).status_code != 413


def test_unauthenticated_oversize_is_refused_by_the_token_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(body_limit, "MAX_JSON_BODY_BYTES", 100)
    c = TestClient(create_app())
    c.headers.pop("x-fermiviewer-token", None)
    assert c.post("/api/session/open", content=b"x" * 500, headers=JSON).status_code == 401
