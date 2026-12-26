"""The page's half of the close guard: ``POST /api/desktop/window/*``.

The installed app can ask before its window closes with unsaved work (the
opt-in preference "Ask before closing with unsaved work"). The page decides,
the shell enforces: the page arms the guard here, the shell holds a close the
user asked for and tells the page with an ``fv:close-requested`` DOM event,
and the page acknowledges and answers here. Each route forwards one notice to
the shell over the sidecar's private pipe (``shell_channel.ShellWindow``);
the page gets no Tauri IPC.

Nothing here can close the window by itself: the shell honours a decision
only while it is holding a close the user asked for, and only one that names
the newest request it sent (src-tauri/src/close_guard.rs). A decision without
a number is refused here (422) and tells the shell nothing.

Gated exactly like ``/api/desktop/dialog``: 404 unless a desktop shell is
attached, 403 unless the request's ``Origin`` is this server's own. A shell
that shows dialogs but cannot hold a close back (``fv --desktop``) answers
``{"ok": false, "error": "no shell window", "supported": false}`` and does
nothing: there is no guard to arm, which is not a failure to report.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any, Protocol

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt

from fermiviewer.routes.desktop_dialog import GatedRoute
from fermiviewer.shell_channel import ShellChannelError

__all__ = ["PREFIX", "CloseControl", "router"]

PREFIX = "/api/desktop/window"

_log = logging.getLogger(__name__)
_CHANNEL_CLOSED = "the desktop shell channel is closed"


class CloseControl(Protocol):
    """What ``app.state.desktop_window`` holds (``shell_channel.ShellWindow``)."""

    def close_guard(self, armed: bool) -> None: ...

    def close_ack(self) -> None: ...

    def close_decision(self, close: bool, seq: int) -> None: ...


router = APIRouter(prefix=PREFIX, tags=["desktop"], route_class=GatedRoute)


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CloseGuardBody(_Body):
    armed: StrictBool


class CloseDecisionBody(_Body):
    close: StrictBool
    # The ``detail.seq`` of the ``fv:close-requested`` event being answered.
    seq: StrictInt = Field(ge=1)


def _tell(request: Request, send: Callable[[CloseControl], None]) -> dict[str, Any]:
    window: CloseControl | None = getattr(request.app.state, "desktop_window", None)
    if window is None:
        return {"ok": False, "error": "no shell window", "supported": False}
    try:
        send(window)
    except ShellChannelError:
        # a fixed text: the page needs only "not taken"; the cause is logged
        _log.warning("the desktop shell did not take a close message", exc_info=True)
        return {"ok": False, "error": _CHANNEL_CLOSED}
    return {"ok": True}


# Sync: the pipe write runs on a worker thread, never on the event loop.


@router.post("/close_guard")
def close_guard(body: CloseGuardBody, request: Request) -> dict[str, Any]:
    return _tell(request, lambda window: window.close_guard(body.armed))


@router.post("/close_ack")
def close_ack(request: Request) -> dict[str, Any]:
    return _tell(request, lambda window: window.close_ack())


@router.post("/close_decision")
def close_decision(body: CloseDecisionBody, request: Request) -> dict[str, Any]:
    return _tell(request, lambda window: window.close_decision(body.close, body.seq))
