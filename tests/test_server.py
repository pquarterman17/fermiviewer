"""API smoke tests."""

import os
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from fermiviewer.server import create_app

pytestmark = pytest.mark.api


def test_health() -> None:
    client = TestClient(create_app())
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["version"]
    # The launchers key on this to tell a fermiviewer server apart from the
    # sibling quantized on the shared default port — see netprobe._health_ok.
    assert body["app"] == "fermiviewer"


def test_debug_report() -> None:
    from fastapi.testclient import TestClient

    from fermiviewer.server import create_app

    client = TestClient(create_app())
    r = client.get("/api/debug/report")
    assert r.status_code == 200
    body = r.json()
    assert "version" in body and "platform" in body
    assert isinstance(body["server_log"], list)
    assert isinstance(body["open_images"], list)


def _run_fv(*args: str, token: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "fermiviewer.server", *args],
        # Inherit the environment: Windows needs SYSTEMROOT and friends to
        # load asyncio's _overlapped; only the token is overridden.
        env={**os.environ, "FV_API_TOKEN": token},
        capture_output=True,
        text=True,
        timeout=120,
    )


def test_bad_token_env_does_not_break_help() -> None:
    r = _run_fv("--help", token="short")
    assert r.returncode == 0
    assert "Traceback" not in r.stderr


def test_bad_token_env_does_not_break_script_mode(tmp_path) -> None:
    r = _run_fv("--script", str(tmp_path / "missing.json"), token="short")
    assert "FV_API_TOKEN" not in r.stderr and "Traceback" not in r.stderr


def test_bad_token_env_is_a_clean_error_when_serving() -> None:
    r = _run_fv("--no-browser", "--port", "0", token="short")
    assert r.returncode == 2
    assert "Cannot start FermiViewer" in r.stderr and "FV_API_TOKEN" in r.stderr
    assert "Traceback" not in r.stderr
