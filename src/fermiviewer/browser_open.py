"""Open the launch URL without putting its token in any process's argv.

``webbrowser.open("http://127.0.0.1:8000/?token=...")`` hands the URL to the
platform opener (``xdg-open``, ``open``, the browser binary) as a command-line
argument, which every local user can read in ``ps``. Instead the browser is
pointed at a throwaway HTML file whose meta refresh carries the URL: the argv
holds only a ``file://`` path, the file is 0600 inside a private (0700)
directory, and it is deleted a short while after the browser has had time to
read it.
"""

from __future__ import annotations

import atexit
import html
import os
import shutil
import tempfile
import threading
import webbrowser
from collections.abc import Callable
from pathlib import Path

__all__ = ["LAUNCH_FILE_TTL_S", "open_launch_url", "write_launch_url_file"]

# How long the file lives. The browser reads it within a second or two of
# starting; a cold browser start is the slow case this covers.
LAUNCH_FILE_TTL_S = 30.0


def _page(url: str) -> str:
    target = html.escape(url, quote=True)
    return (
        "<!doctype html><html lang=en><meta charset=utf-8>"
        "<meta name=referrer content=no-referrer>"
        "<title>Opening FermiViewer</title>"
        f'<meta http-equiv="refresh" content="0; url={target}">'
        "<p>Opening FermiViewer...</p></html>"
    )


def open_launch_url(
    url: str,
    *,
    opener: Callable[[str], object] | None = None,
    ttl: float | None = None,
) -> bool:
    """Open ``url`` in the default browser via a private temp file; True if a
    browser was asked to open. The token never reaches argv or stdout."""
    open_it = webbrowser.open if opener is None else opener
    try:
        folder = Path(tempfile.mkdtemp(prefix="fv-launch-"))  # mode 0700
    except OSError:
        return False
    page = folder / "launch.html"
    try:
        fd = os.open(page, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(_page(url))
    except OSError:
        shutil.rmtree(folder, ignore_errors=True)
        return False

    def cleanup() -> None:
        shutil.rmtree(folder, ignore_errors=True)

    atexit.register(cleanup)  # also when Ctrl+C beats the timer
    timer = threading.Timer(LAUNCH_FILE_TTL_S if ttl is None else ttl, cleanup)
    timer.daemon = True
    timer.start()
    open_it(page.as_uri())
    return True


def write_launch_url_file(url: str) -> Path | None:
    """Write ``url`` to a 0600 file in a private (0700) temp directory and
    return its path, or None on failure. ``--print-url`` prints this path,
    never the URL: stdout can end up in logs. Deleted when the server exits."""
    try:
        folder = Path(tempfile.mkdtemp(prefix="fv-launch-"))  # mode 0700
    except OSError:
        return None
    path = folder / "launch-url.txt"
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(url + "\n")
    except OSError:
        shutil.rmtree(folder, ignore_errors=True)
        return None
    atexit.register(shutil.rmtree, folder, ignore_errors=True)
    return path
