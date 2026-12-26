"""Desktop (--desktop, pywebview) and dev (--dev, Vite HMR) launch paths.

Split out of server.py to respect the 500-line god-module ceiling —
``main()`` and the FastAPI app assembly stay in server.py (the `fv` /
`fermiviewer` console-script entry point is ``fermiviewer.server:main``);
these two subprocess/window launch paths are self-contained and only
reached from ``main()``'s ``--dev`` / ``--desktop`` branches. Re-exported
from server.py so existing imports (and tests that monkeypatch
``server._frontend_dist``) are unaffected.

Distinct from ``fermiviewer/launch.py``, which tracks the app's *launch
directory* (the in-app Open dialog default) — unrelated to these
process-launch code paths, despite the similar name.

``_frontend_dist``, the lifecycle ``_server`` global, ``app``, ``_HOST``
and ``_PORT`` stay owned by server.py; this module reaches them through a
deferred (function-body) ``import fermiviewer.server`` rather than a
module-level one, so the two modules can be imported in either order
without a circular-import error, and so tests that monkeypatch
``server._frontend_dist`` are observed correctly.
"""

from __future__ import annotations

import argparse
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from fermiviewer.auth import DEV_BOOTSTRAP_PATH, ensure_launch_token, launch_url
from fermiviewer.browser_open import open_launch_url, write_launch_url_file
from fermiviewer.netprobe import _bind, _health_ok

if TYPE_CHECKING:
    pass

__all__ = [
    "_build_parser",
    "_announce_launch",
    "_exit_on_bad_token",
    "_open_browser_later",
    "_open_when_healthy",
    "_run_desktop",
    "_run_dev",
]


def _open_launch(url: str) -> None:
    """Open the launch URL via a private temp file (never argv: ``ps`` shows
    it) and, if no browser could be asked, say how to get in instead."""
    if not open_launch_url(url):
        print(
            "Could not open a browser; run `fv --print-url` and open the URL "
            "in the file it names."
        )


def _announce_url_file(url: str) -> None:
    """``--print-url``: the token-bearing URL goes to a private file; only its
    path is printed, so logs that capture stdout never hold the token."""
    path = write_launch_url_file(url)
    if path is None:
        print("  could not write the launch URL file")
    else:
        print(f"  launch URL (contains the API token) written to {path} (0600, deleted on exit)")


def _announce_launch(base: str, url: str, *, no_browser: bool, print_url: bool) -> None:
    """The startup banner. The token-bearing ``url`` is printed only on request."""
    print(f"FermiViewer -> {base}   (press Ctrl+C to stop)")
    if print_url:
        _announce_url_file(url)
    elif no_browser:
        print(
            "  no browser opened: run with --print-url to print the launch URL, "
            "or set FV_API_TOKEN before launch to choose the token"
        )


VITE_PORT = 5173


def _watch_vite(vite: Any, dead: threading.Event) -> None:
    """Say so, once, if Vite exits on its own -- most often because
    ``strictPort`` refused a busy 5173. The bootstrap URL is only ever opened
    while Vite is up, so the token cannot be handed to another process."""

    def watch() -> None:
        code = vite.wait()
        if isinstance(code, int) and code != 0:
            dead.set()
            print(
                f"Vite exited with status {code} -- the dev UI is not running. "
                f"If port {VITE_PORT} is busy, close the program using it and "
                "relaunch `fv --dev`; the browser was not opened.",
                file=sys.stderr,
            )

    threading.Thread(target=watch, daemon=True).start()


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="fermiviewer", description="FermiViewer — EM image analysis"
    )
    parser.add_argument(
        "dir",
        nargs="?",
        default=None,
        help="folder to default the in-app Open dialog to "
        "(default: the directory you launched from)",
    )
    parser.add_argument(
        "--dev",
        action="store_true",
        help="run Vite dev server (HMR) alongside a reloading backend",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        help="do not open the browser automatically",
    )
    parser.add_argument(
        "--print-url",
        action="store_true",
        help="for headless/SSH use: write the launch URL, which CONTAINS THE "
        "API TOKEN, to a private 0600 file and print that file's path (the "
        "token itself never reaches argv or stdout)",
    )
    parser.add_argument(
        "--no-auto-shutdown",
        action="store_true",
        help="keep the server running after the last tab closes (without this, "
        "a tab that sleeps or is discarded is still waited for 24 h)",
    )
    parser.add_argument(
        "--parent-pid",
        type=int,
        default=None,
        metavar="PID",
        help="exit gracefully when process PID dies (the Tauri shell passes "
        "its own pid so a crashed shell cannot orphan the sidecar)",
    )
    parser.add_argument(
        "--desktop",
        action="store_true",
        help="run as a desktop app in a native window (pywebview)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help="bind port (default 8000). Given explicitly, the port is "
        "pinned — it is never floated to a fallback, even if busy (the "
        "Tauri/Start-Menu shell relies on this to spawn the headless "
        "sidecar on a port it already chose and knows to poll).",
    )
    parser.add_argument(
        "--script",
        metavar="RECIPE",
        help="run RECIPE (.fvbatch.json preset export, or a bare "
        "{'steps': [...]} recipe) headlessly over the given inputs, "
        "then exit — no server, no browser. The 'dir' positional above "
        "and 'inputs' below are both taken as inputs in this mode "
        "(files, directories, or glob patterns); see --out",
    )
    parser.add_argument(
        "inputs",
        nargs="*",
        default=[],
        help="with --script: additional files/directories/glob patterns "
        "to process (ignored otherwise)",
    )
    parser.add_argument(
        "--out",
        default="fv-script-out",
        metavar="DIR",
        help="with --script: output directory for derived images (TIFF), "
        "value tables (CSV/JSON), and provenance (default: ./fv-script-out)",
    )
    from fermiviewer.shell_server import add_shell_channel_argument

    add_shell_channel_argument(parser)
    return parser


def _exit_on_bad_token() -> None:
    """A set but invalid ``FV_API_TOKEN`` is a clean one-line error and exit
    status 2 when about to serve, not a ValueError traceback."""
    import sys

    from fermiviewer.auth import resolve_token

    try:
        resolve_token()
    except ValueError as e:
        print(f"Cannot start FermiViewer: {e}", file=sys.stderr)
        raise SystemExit(2) from None


def _open_browser_later(
    url: str, delay: float = 0.8, proceed: Callable[[], bool] | None = None
) -> None:
    """Fixed-delay browser open — used only for the dev path, where the
    target is the Vite server (no /api/health to poll). ``proceed`` is asked
    when the timer fires; False (Vite died) opens nothing."""

    def fire(target: str) -> None:
        if proceed is None or proceed():
            _open_launch(target)

    timer = threading.Timer(delay, fire, [url])
    timer.daemon = True  # don't keep the process alive on Ctrl+C in --dev
    timer.start()


def _open_when_healthy(url: str, host: str, port: int, timeout: float = 30.0) -> None:
    """Open the browser only once the server answers — replaces the old
    fixed-delay timer, which raced a cold numpy/scipy import and showed
    'can't reach this page'. Polls /api/health in a daemon thread."""
    def _wait_then_open() -> None:
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if _health_ok(host, port):
                _open_launch(url)
                return
            time.sleep(0.25)
        _open_launch(url)  # last resort: open anyway after the timeout

    threading.Thread(target=_wait_then_open, daemon=True).start()


_WEBVIEW_BACKEND_HINT = (
    "pywebview needs a native GUI backend. On Linux, install PyGObject + "
    "WebKitGTK (e.g. `sudo apt install python3-gi gir1.2-webkit2-4.1`) or "
    "PyQt5/PySide2, then retry."
)


def _webview_start_kwargs(
    start: Callable[..., object], storage_dir: Path
) -> dict[str, Any]:
    """Keyword arguments that make pywebview keep the window's browser storage.

    pywebview 4+ starts in ``private_mode=True`` with no ``storage_path``, so
    the window's ``localStorage`` (prefs, recents, presets, macros) is thrown
    away at every exit. Pass a per-user ``storage_path`` and
    ``private_mode=False``, but only the ones this pywebview's ``start``
    accepts: an older one without them starts exactly as before.
    """
    import inspect

    try:
        params = inspect.signature(start).parameters
    except (TypeError, ValueError):
        return {}
    takes_any = any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values())
    kwargs: dict[str, Any] = {}
    if takes_any or "private_mode" in params:
        kwargs["private_mode"] = False
    if takes_any or "storage_path" in params:
        kwargs["storage_path"] = str(storage_dir)
    return kwargs


def _attach_webview_dialogs(app: Any, window: Any) -> None:
    """Back ``POST /api/desktop/dialog`` with this window's own file dialogs
    (before the page loads: the index tells it so with the ``fv_shell_<port>``
    marker). ``FV_NATIVE_BRIDGE=0`` leaves the page on typed paths."""
    from fermiviewer.desktop_pywebview import PywebviewDialogs
    from fermiviewer.shell_server import bridge_enabled

    if window is not None and bridge_enabled():
        app.state.desktop_dialogs = PywebviewDialogs(window)


def _run_desktop() -> None:
    """Desktop standalone (handoff §11 option B): uvicorn in a thread,
    pywebview native window on top — pure Python, no Rust toolchain.
    Closing the window stops the server."""
    import uvicorn

    from fermiviewer import server as _srv

    if _srv._frontend_dist() is None:
        print(
            "frontend/dist not found — build it once with:\n"
            "    cd frontend && npm run build"
        )
        return

    try:
        import webview
    except ImportError as e:
        print(f"--desktop: {_WEBVIEW_BACKEND_HINT}\n(import error: {e})")
        return

    # Bind up front so a taken port is a clean branch, not a crashed server
    # thread. Whatever holds it — a foreign app, or another FermiViewer whose
    # per-launch API token this process cannot know — is refused, never
    # adopted (docs/api_auth.md).
    sock = _bind(_srv._HOST, _srv._PORT)
    if sock is None:
        print(f"port {_srv._PORT} is in use by another app — close it and retry")
        return
    from fermiviewer.logredact import uvicorn_log_config

    server = uvicorn.Server(
        uvicorn.Config(
            _srv.get_app(),
            host=_srv._HOST,
            port=_srv._PORT,
            log_level="warning",
            log_config=uvicorn_log_config(),
        )
    )
    _srv._server = server
    t = threading.Thread(target=lambda: server.run(sockets=[sock]), daemon=True)
    t.start()

    # wait for the server to bind before pointing the window at it, else
    # the webview shows a connection-refused page and never retries
    deadline = time.monotonic() + 30.0
    while time.monotonic() < deadline and not _health_ok(_srv._HOST, _srv._PORT):
        time.sleep(0.25)

    app = _srv.get_app()
    try:
        window = webview.create_window(
            "FermiViewer",
            # the launch URL: the index trades its token for the HttpOnly cookie
            launch_url(f"http://{_srv._HOST}:{_srv._PORT}", _srv.get_app().state.api_token),
            width=1440,
            height=920,
            min_size=(1024, 700),
            background_color="#16141d",
        )
        _attach_webview_dialogs(app, window)
        from fermiviewer.usermeta import config_dir

        storage = config_dir() / "webview"
        storage.mkdir(parents=True, exist_ok=True)
        webview.start(**_webview_start_kwargs(webview.start, storage))
    except Exception as e:
        print(f"--desktop: {_WEBVIEW_BACKEND_HINT}\n(error: {e})")
    finally:
        app.state.desktop_dialogs = None
        server.should_exit = True
        t.join(timeout=5)


def _run_dev(*, print_url: bool = False) -> None:
    """Vite dev server (HMR) + reloading uvicorn in one terminal."""
    import os
    import subprocess

    import uvicorn

    from fermiviewer.logredact import redact, uvicorn_log_config
    from fermiviewer.server import _HOST, _PORT

    frontend = Path(__file__).resolve().parents[2] / "frontend"
    if not frontend.is_dir():
        print(f"--dev requires a source checkout; frontend/ not found at {frontend}")
        raise SystemExit(2)
    npm = "npm.cmd" if os.name == "nt" else "npm"
    # Admit the Vite origin in the API's Origin guard -- dev mode only. Via
    # os.environ because reload=True builds the app in a reloader subprocess
    # that inherits the environment, not our arguments.
    from fermiviewer.security import DEV_VITE_PORT_ENV

    os.environ[DEV_VITE_PORT_ENV] = str(VITE_PORT)
    # Per-launch API token, exported (not just held) so the reloader
    # subprocess builds its app with the SAME token the browser's cookie holds.
    # Vite serves the index here, so the browser opens the dev-only bootstrap
    # route instead: Vite proxies it to the API, which sets the cookie on the
    # Vite origin and sends the page on to "/".
    token = ensure_launch_token()
    vite = subprocess.Popen([npm, "run", "dev"], cwd=frontend)
    vite_dead = threading.Event()
    _watch_vite(vite, vite_dead)
    bootstrap = launch_url(f"http://localhost:{VITE_PORT}", token, DEV_BOOTSTRAP_PATH)
    print(f"FermiViewer dev UI -> {redact(bootstrap)}")
    if print_url:
        _announce_url_file(bootstrap)
    _open_browser_later(bootstrap, delay=2.0, proceed=lambda: not vite_dead.is_set())
    try:
        uvicorn.run(
            "fermiviewer.server:app",
            host=_HOST,
            port=_PORT,
            reload=True,
            log_config=uvicorn_log_config(),
        )
    finally:
        vite.terminate()
        vite.wait(timeout=10)
