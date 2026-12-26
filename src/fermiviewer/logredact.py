"""Keep the per-launch API token out of log output.

uvicorn's access log prints the request line, and a launch URL is
``GET /?token=<token>`` (or ``WebSocket /api/ws?token=...``). The launchers
and the ``--dev`` reloader subprocess hand :func:`uvicorn_log_config` to uvicorn
so every handler it installs redacts ``token=...`` before formatting.
"""

from __future__ import annotations

import copy
import logging
import re
from typing import Any

__all__ = ["TokenRedactFilter", "redact", "uvicorn_log_config"]

_TOKEN_PARAM = re.compile(r'token=[^&\s"]+')
_REDACTED = "token=<redacted>"


def redact(text: str) -> str:
    """``text`` with every ``token=<value>`` replaced by ``token=<redacted>``."""
    return _TOKEN_PARAM.sub(_REDACTED, text)


class TokenRedactFilter(logging.Filter):
    """Redacts the message and its string args in place. The args stay a
    tuple of the same shape: uvicorn's access formatter unpacks them."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact(record.msg)
        args = record.args
        if isinstance(args, tuple):
            record.args = tuple(redact(a) if isinstance(a, str) else a for a in args)
        elif isinstance(args, dict):
            record.args = {k: redact(v) if isinstance(v, str) else v for k, v in args.items()}
        return True


def uvicorn_log_config(*, access_to_stderr: bool = False) -> dict[str, Any]:
    """uvicorn's default ``log_config`` with the redaction filter on every
    handler (access lines and the ``uvicorn.error`` WebSocket lines alike).
    Plain data, so the ``--dev`` reloader can pickle it into its subprocess.

    ``access_to_stderr`` sends the access log to stderr instead of stdout:
    under ``--shell-channel stdio`` stdout is devnull (the real one is the
    shell's protocol pipe), and the lines would be lost."""
    from uvicorn.config import LOGGING_CONFIG

    config: dict[str, Any] = copy.deepcopy(LOGGING_CONFIG)
    config["filters"] = {"fv_redact_token": {"()": f"{__name__}.TokenRedactFilter"}}
    for handler in config["handlers"].values():
        handler["filters"] = ["fv_redact_token"]
    if access_to_stderr:
        config["handlers"]["access"]["stream"] = "ext://sys.stderr"
    return config
