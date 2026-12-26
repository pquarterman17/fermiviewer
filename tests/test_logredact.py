"""The API token never reaches uvicorn's log output."""

from __future__ import annotations

import io
import logging
import logging.config

import pytest

from fermiviewer.logredact import redact, uvicorn_log_config

TOKEN = "s3cr3t" + "x" * 37


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (f"GET /?token={TOKEN} HTTP/1.1", "GET /?token=<redacted> HTTP/1.1"),
        (f"/?view=calc&token={TOKEN}&a=1", "/?view=calc&token=<redacted>&a=1"),
        (
            f'"WebSocket /api/ws?token={TOKEN}" [accepted]',
            '"WebSocket /api/ws?token=<redacted>" [accepted]',
        ),
        ("nothing to hide", "nothing to hide"),
    ],
)
def test_redact(text: str, expected: str) -> None:
    assert redact(text) == expected


@pytest.fixture(autouse=True)
def _restore_uvicorn_loggers():
    names = ("uvicorn", "uvicorn.error", "uvicorn.access")
    saved = [
        (n, list(logging.getLogger(n).handlers), logging.getLogger(n).propagate) for n in names
    ]
    yield
    for n, handlers, propagate in saved:
        logging.getLogger(n).handlers[:] = handlers
        logging.getLogger(n).propagate = propagate


def _capture(logger_name: str) -> io.StringIO:
    """Apply the config, then point the handler that serves the logger
    (``uvicorn.error`` propagates to ``uvicorn``'s) at a buffer."""
    logging.config.dictConfig(uvicorn_log_config())
    buf = io.StringIO()
    owner = "uvicorn.access" if logger_name == "uvicorn.access" else "uvicorn"
    handler = logging.getLogger(owner).handlers[0]
    handler.setStream(buf)  # type: ignore[attr-defined]
    return buf


def test_access_log_lines_are_redacted() -> None:
    buf = _capture("uvicorn.access")
    logging.getLogger("uvicorn.access").info(
        '%s - "%s %s HTTP/%s" %d', "127.0.0.1:5000", "GET", f"/?token={TOKEN}", "1.1", 200
    )
    out = buf.getvalue()
    assert TOKEN not in out
    assert "GET /?token=<redacted> HTTP/1.1" in out


def test_websocket_lines_are_redacted() -> None:
    buf = _capture("uvicorn.error")
    logging.getLogger("uvicorn.error").info(
        '%s - "WebSocket %s" [accepted]', "127.0.0.1:5000", f"/api/ws?token={TOKEN}"
    )
    assert TOKEN not in buf.getvalue()
    assert "token=<redacted>" in buf.getvalue()


def test_the_access_log_can_be_sent_to_stderr_and_stays_redacted() -> None:
    assert uvicorn_log_config()["handlers"]["access"]["stream"] == "ext://sys.stdout"
    config = uvicorn_log_config(access_to_stderr=True)
    assert config["handlers"]["access"]["stream"] == "ext://sys.stderr"
    assert config["handlers"]["access"]["filters"] == ["fv_redact_token"]
