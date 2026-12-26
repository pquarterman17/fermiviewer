"""Native file dialogs for ``fv --desktop``: pywebview's own, behind the same
route the installed app uses (``POST /api/desktop/dialog``).

:class:`PywebviewDialogs` offers what ``shell_channel.ShellDialogs`` does, so
the route and the page do not know which shell is attached. The dialog is
``webview.Window.create_file_dialog``, called from the route's dialog thread
(a worker thread, as pywebview's own ``js_api`` calls are).

``FV_NATIVE_BRIDGE=0`` keeps it away, as for the installed app.
"""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from typing import Any

from fermiviewer.shell_channel import ShellChannelError, WireKind

__all__ = ["PywebviewDialogs", "file_type"]

# webview.FileDialog.{OPEN,FOLDER,SAVE}: the values pywebview has always used.
_DIALOG_TYPE: dict[str, int] = {"open": 10, "folder": 20, "save": 30}


def file_type(spec: Mapping[str, Any]) -> str:
    """``{"name": "Images", "extensions": ["tif", "*"]}`` as pywebview's
    ``"Images (*.tif;*.*)"``."""
    patterns = ";".join("*.*" if e == "*" else f"*.{e}" for e in spec["extensions"])
    return f"{spec['name']} ({patterns})"


class PywebviewDialogs:
    """``ask`` with the signature and returns of ``ShellDialogs.ask``."""

    shell = "pywebview"

    def __init__(self, window: Any) -> None:
        self._window = window

    def ask(
        self,
        kind: WireKind,
        *,
        title: str,  # noqa: ARG002 - pywebview titles its dialogs itself
        directory: str = "",
        multiple: bool = False,
        filename: str = "",
        filters: Sequence[Mapping[str, Any]] = (),
    ) -> list[str] | None:
        try:
            chosen = self._window.create_file_dialog(
                _DIALOG_TYPE[kind],
                directory=directory if directory and os.path.isdir(directory) else "",
                allow_multiple=bool(multiple) and kind == "open",
                save_filename=filename if kind == "save" else "",
                file_types=() if kind == "folder" else tuple(file_type(f) for f in filters),
            )
        except Exception as exc:  # noqa: BLE001 - any backend failure is one answer
            raise ShellChannelError(str(exc) or type(exc).__name__) from exc
        if not chosen:
            return None
        # some backends return a bare string for a save dialog
        paths = [chosen] if isinstance(chosen, str) else list(chosen)
        if not all(isinstance(p, str) and os.path.isabs(p) for p in paths):
            raise ShellChannelError("malformed dialog reply")
        if len(paths) > 1 and not (multiple and kind == "open"):
            raise ShellChannelError("malformed dialog reply")
        return paths
