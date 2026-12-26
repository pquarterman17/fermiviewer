"""Native file dialogs for the installed app: ``POST /api/desktop/dialog``.

The page asks for a dialog of a fixed kind; the desktop shell at the far end
of the sidecar's private pipe (``fermiviewer.shell_channel``) shows it and a
person answers it. The route returns the chosen absolute path(s), which the
page then passes to the ordinary path-taking routes (``/api/project/save``,
``/api/session/open``, ...) exactly as it passes a typed path today. The
page cannot supply a dialog's result, and gets no Tauri IPC.

The route exists in every server but answers 404 unless a dialog provider is
at ``app.state.desktop_dialogs`` (``--shell-channel stdio`` puts one there;
``FV_NATIVE_BRIDGE=0`` keeps it away). On top of the general Host, Origin and
token guard (``web_guard``), a request must carry an ``Origin`` naming this
server itself (``security.is_own_origin``): a missing Origin, another local
port and the Tauri splash origin are all 403. One dialog at a time (409).
See docs/api_auth.md, "Native file dialogs".
"""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Callable, Coroutine
from typing import Any, Literal, Protocol, TypeVar

from fastapi import APIRouter, HTTPException, Request
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from starlette.responses import Response

from fermiviewer.io.registry import supported_extensions
from fermiviewer.security import is_own_origin
from fermiviewer.shell_channel import ShellChannelError, WireKind

__all__ = ["DialogProvider", "GatedRoute", "require_dialogs", "router"]

_T = TypeVar("_T")

DialogKind = Literal[
    "open-project", "save-project", "export-bundle", "pick-folder", "open-files"
]

_PROJECT_FILTER = {"name": "FermiViewer project", "extensions": ["fvp"]}
_ALL_FILES = {"name": "All files", "extensions": ["*"]}

# One native dialog at a time, for the whole process. Released only by the
# dialog's own thread, when the dialog really has closed.
_dialog_lock = threading.Lock()


class DialogProvider(Protocol):
    """What ``app.state.desktop_dialogs`` holds (``shell_channel.ShellDialogs``)."""

    shell: str

    def ask(
        self,
        kind: WireKind,
        *,
        title: str,
        directory: str = "",
        multiple: bool = False,
        filename: str = "",
        filters: Any = (),
    ) -> list[str] | None: ...


def require_dialogs(request: Request) -> DialogProvider:
    """The attached provider; 404 without one, 403 unless the request's
    ``Origin`` is present and is this server's own."""
    dialogs: DialogProvider | None = getattr(request.app.state, "desktop_dialogs", None)
    if dialogs is None:
        raise HTTPException(status_code=404, detail="Not Found")
    server = request.scope.get("server")
    if not is_own_origin(
        request.headers.get("origin"),
        host_header=request.headers.get("host"),
        scheme=request.url.scheme,
        server_port=server[1] if server else None,
    ):
        raise HTTPException(status_code=403, detail="native dialog: origin not allowed")
    return dialogs


async def _drain(request: Request) -> None:
    """Read and drop the body of a request that is about to be refused.

    Answering before the body is read makes the server close a connection
    that still has unread data, which Windows turns into a reset: the caller
    then sees a dropped connection (WinError 10053) instead of the 404/403.
    The body is never parsed, and ``BodyLimitMiddleware`` caps how much is read.
    """
    try:
        async for _ in request.stream():
            pass
    except Exception:  # noqa: BLE001 - the refusal is the answer, whatever the body does
        pass


class GatedRoute(APIRoute):
    """Runs :func:`require_dialogs` BEFORE the body is read, so a refused (or
    dormant) route answers 404/403 whatever the body holds."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def gated(request: Request) -> Response:
            try:
                require_dialogs(request)
            except HTTPException:
                await _drain(request)
                raise
            return await handler(request)

        return gated


router = APIRouter(prefix="/api/desktop", tags=["desktop"], route_class=GatedRoute)


class DialogRequest(BaseModel):
    """What the page may say about a dialog. The kind fixes the title and the
    file filters server-side; the page only suggests where it opens."""

    model_config = ConfigDict(extra="forbid")

    kind: DialogKind
    # start folder; dropped unless it is an existing directory
    directory: str | None = Field(default=None, max_length=4096)
    # suggested file name (save kinds only); reduced to its last component
    filename: str | None = Field(default=None, max_length=255)


class DialogResponse(BaseModel):
    """``paths`` is null when the dialog was cancelled."""

    paths: list[str] | None


def _image_filters() -> list[dict[str, Any]]:
    exts = sorted(
        {e.lstrip(".").lower() for e in supported_extensions() if e.lstrip(".").isalnum()}
    )
    return [{"name": "Supported images", "extensions": exts}, _ALL_FILES] if exts else []


def _base_name(name: str | None) -> str:
    """The last path component of a suggested file name, or empty."""
    return (name or "").replace("\\", "/").rsplit("/", 1)[-1].strip()


def _spec(body: DialogRequest) -> dict[str, Any]:
    """The shell request for ``body``: every field but the start directory and
    the suggested name is fixed by the kind."""
    directory = body.directory or ""
    if body.kind == "open-project":
        return {
            "kind": "open",
            "title": "Open Project",
            "directory": directory,
            "filters": [
                _PROJECT_FILTER,
                {"name": "Legacy session", "extensions": ["json"]},
                _ALL_FILES,
            ],
        }
    if body.kind in ("save-project", "export-bundle"):
        return {
            "kind": "save",
            "title": "Save Project" if body.kind == "save-project" else "Export Project Bundle",
            "directory": directory,
            "filename": _base_name(body.filename) or "project.fvp",
            "filters": [_PROJECT_FILTER],
        }
    if body.kind == "pick-folder":
        return {"kind": "folder", "title": "Choose Folder", "directory": directory}
    return {
        "kind": "open",
        "title": "Open Images",
        "directory": directory,
        "multiple": True,
        "filters": _image_filters(),
    }


async def _run_dialog(fn: Callable[[], _T]) -> _T:
    """Run a dialog on its own thread and await it.

    A dialog stays up for as long as the person likes (there is no timeout),
    so it must not sit on the event loop or on one of the shared worker
    threads. A second dialog while one is open is a 409. If the request goes
    away first, the dialog is still on screen: the lock stays held until it
    closes, and the result is dropped."""
    if not _dialog_lock.acquire(blocking=False):
        raise HTTPException(
            status_code=409,
            detail="another file dialog is already open - finish or cancel it first",
        )
    loop = asyncio.get_running_loop()
    future: asyncio.Future[_T] = loop.create_future()

    def settle(result: _T | None, error: Exception | None) -> None:
        if future.done():  # the request was cancelled
            return
        if error is not None:
            future.set_exception(error)
        else:
            future.set_result(result)  # type: ignore[arg-type]

    def work() -> None:
        result: _T | None = None
        error: Exception | None = None
        try:
            result = fn()
        except Exception as exc:  # noqa: BLE001 - re-raised in the request
            error = exc
        finally:
            _dialog_lock.release()
        try:
            loop.call_soon_threadsafe(settle, result, error)
        except RuntimeError:  # the event loop has already closed
            pass

    try:
        threading.Thread(target=work, name="fv-dialog", daemon=True).start()
    except RuntimeError:
        _dialog_lock.release()
        raise
    return await future


@router.post("/dialog")
async def desktop_dialog(body: DialogRequest, request: Request) -> DialogResponse:
    """Show one native file dialog and return what was chosen."""
    dialogs = require_dialogs(request)
    spec = _spec(body)
    kind: WireKind = spec.pop("kind")
    try:
        paths = await _run_dialog(lambda: dialogs.ask(kind, **spec))
    except ShellChannelError as exc:
        raise HTTPException(
            status_code=502, detail=f"the file dialog could not be shown: {exc}"
        ) from None
    return DialogResponse(paths=paths)
