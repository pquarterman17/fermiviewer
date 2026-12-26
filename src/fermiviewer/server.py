"""FastAPI app assembly + uvicorn entry point (`uv run fv`).

One-command launch: when frontend/dist exists it is mounted at `/`, so
`uv run fv` serves both the API and the SPA on :8000 and opens the
browser. `uv run fv --dev` runs the Vite dev server (HMR, :5173) and a
reloading uvicorn side by side in a single terminal.

`uv run fv --script recipe.json inputs...` (Scripting #10) is a fourth,
fully headless mode: it never reaches any of the server/browser code
below at all, delegating straight to `cli_script.run_script` and exiting
with its return code — see that module for the recipe format and output
layout.

Desktop-style lifecycle: the SPA holds a WebSocket open and tells the server
when its page is really closing. When the last tab is closed (and stays gone
past a refresh-safe grace period) the server exits instead of lingering in the
terminal. A socket lost WITHOUT that goodbye -- a tab the browser froze or
discarded, a sleeping laptop, a crash, a lost network -- does not stop it:
open images live in this process, so it waits 24 h of awake time
(`presence.DEFAULT_IDLE_HOURS`; `FV_AUTO_SHUTDOWN_IDLE_HOURS` overrides) for
the page to come back. The policy is `fermiviewer.presence`. Armed only by
main()'s non-dev path -- never under tests, --dev, --desktop or
--no-auto-shutdown (which the Tauri shell passes).

An ACTIVE folder watch (routes/watch.py, Scripting #7) is a deliberate
exception to "last tab closed": watching a folder unattended means having
NO browser tab open by design, so that must not be treated as abandonment.
While `routes.watch.is_watch_active()` is true the server does not stop;
ordinary shutdown resumes one grace period after the watch is stopped.
"""

from __future__ import annotations

import sys
from collections.abc import AsyncIterator, Collection
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TYPE_CHECKING

from fastapi import FastAPI, Request, WebSocket
from fastapi.responses import JSONResponse

from fermiviewer import __version__
from fermiviewer.auth import launch_url, resolve_token
from fermiviewer.body_limit import BodyLimitMiddleware
from fermiviewer.netprobe import (  # noqa: F401 — re-exported (tests, launchers)
    _await_health,
    _bind,
    _find_free_port,
    _port_listening,
)
from fermiviewer.presence import SHORT_GRACE_S, Presence, idle_seconds_from_env
from fermiviewer.security import (  # noqa: F401 — ALLOWED_HOSTS re-exported for tests
    ALLOWED_HOSTS,
    dev_origins_from_env,
    host_allowed,
)
from fermiviewer.web_guard import SpaFiles, authorized, origin_ok, security_guard

if TYPE_CHECKING:
    import socket

    import uvicorn

_HOST = "127.0.0.1"
_PORT = 8000

# lifecycle state (single-process desktop deployment)
_server: uvicorn.Server | None = None


def _request_shutdown() -> None:
    if _server is not None:
        _server.should_exit = True  # graceful uvicorn exit
    else:  # pragma: no cover — fallback when run outside main()
        import os

        os._exit(0)


def _start_parent_watch(pid: int | None) -> None:
    """--parent-pid: shut down gracefully when the launching shell dies."""
    if pid is None:
        return
    from fermiviewer.parent_watch import watch_parent

    def parent_gone() -> None:
        print("parent process exited — shutting down")
        _request_shutdown()

    watch_parent(pid, parent_gone)


def _frontend_dist() -> Path | None:
    """frontend/dist — repo layout in dev, bundled data when frozen
    (PyInstaller sidecar packs the SPA under <bundle>/frontend/dist),
    or fermiviewer/_spa package data in a wheel install (hatch_build.py
    bakes frontend/dist in at build time — the offline-install path)."""
    import sys

    candidates = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:  # PyInstaller: one-dir puts datas under _internal
        candidates.append(Path(meipass) / "frontend" / "dist")
        candidates.append(
            Path(sys.executable).resolve().parent / "frontend" / "dist"
        )
    candidates.append(
        Path(__file__).resolve().parents[2] / "frontend" / "dist"
    )
    candidates.append(Path(__file__).resolve().parent / "_spa")
    for dist in candidates:
        if (dist / "index.html").is_file():
            return dist
    return None


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    """On server stop, cancel still-queued background jobs so exit never
    waits behind a queue backlog (running jobs finish on their thread), and
    stop any active folder watch so its poll thread is always joined
    cleanly (never left to an atexit hook — see jobs.py's shutdown
    docstring for why that ordering matters). Uploaded 4D files are
    deleted on stop, and ones a crashed run left behind on start."""
    from fermiviewer.session_fourd import fourd_store, sweep_stale_upload_dirs

    sweep_stale_upload_dirs()
    try:
        yield
    finally:
        from fermiviewer.jobs import jobs
        from fermiviewer.routes.watch import shutdown_watch

        try:
            shutdown_watch()
            jobs.shutdown()
        finally:                    # upload copies go even if a step fails
            fourd_store.close_uploads()


def create_app(
    *, dev_origins: Collection[str] | None = None, api_token: str | None = None
) -> FastAPI:
    """Build the FastAPI app. Router registration lives in
    server_routers.py — split out to respect the 500-line ceiling.

    ``dev_origins`` are the only cross-origin pages (besides the Tauri shell)
    allowed to call /api; None reads them from the environment, where
    ``fv --dev`` exports the Vite port. ``api_token`` is the secret every
    /api route but /api/health needs (``fermiviewer.auth``); None takes
    ``FV_API_TOKEN`` (which the launchers and the Tauri shell export), else a
    fresh random token."""
    from fermiviewer.server_routers import include_all_routers
    from fermiviewer.storelock import StoreLockTimeoutError

    # No /docs, /redoc or /openapi.json: they would list every route to any
    # local process without the token (nothing in the repo reads them).
    app = FastAPI(
        title="fermiviewer",
        version=__version__,
        lifespan=_lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.dev_origins = frozenset(
        dev_origins_from_env() if dev_origins is None else dev_origins
    )
    app.state.api_token = resolve_token() if api_token is None else api_token
    # Native file dialogs (routes/desktop_dialog.py): None unless a desktop
    # shell attaches them (shell_server.attach_shell).
    app.state.desktop_dialogs = None
    # The close guard (routes/desktop_window.py): None unless the shell that
    # owns the window can hold a close back (the installed app's).
    app.state.desktop_window = None
    # Body caps while the body streams (413) — inside the guard, so an
    # unauthenticated request is refused before its size matters.
    app.add_middleware(BodyLimitMiddleware)
    # Host, Origin and API-token checks, the SPA index cookie bootstrap and
    # the CSP header — see `fermiviewer.web_guard`. Registered last, so it is
    # the outermost layer and refuses before anything reads a body.
    app.middleware("http")(security_guard)

    include_all_routers(app)

    @app.exception_handler(StoreLockTimeoutError)
    async def _store_lock_busy(
        request: Request, exc: StoreLockTimeoutError
    ) -> JSONResponse:
        """A sibling FermiViewer held a JSON store past the lock timeout.

        Registered once here rather than per route because every store
        write reaches this through `with _LOCK:`. 503 + Retry-After is the
        honest answer: the request did not happen and retrying shortly is
        expected to work. The alternative -- writing anyway -- is the lost
        update `storelock` exists to prevent.
        """
        return JSONResponse(
            {"detail": str(exc)}, status_code=503, headers={"Retry-After": "1"}
        )


    @app.get("/api/health")
    def health() -> dict[str, str]:
        # "app" is the identity field the launchers key on: the sibling
        # quantized serves the same {"status": "ok"} shape on the same
        # default port (8000), and a probe that checks status alone adopts
        # it — rendering the wrong app's UI in a FermiViewer window.
        return {"status": "ok", "app": "fermiviewer", "version": __version__}

    # logging ring buffer + bug-report payload (checklist O)
    from fermiviewer import logbuf
    from fermiviewer.session import store as _store

    logbuf.install()

    @app.get("/api/debug/report")
    def debug_report() -> dict[str, object]:
        import platform
        import sys

        return {
            "version": __version__,
            "python": sys.version,
            "platform": platform.platform(),
            "open_images": [
                {"id": i, "name": _store.name(i)} for i in _store.ids()
            ],
            "server_log": logbuf.entries(),
        }

    app.websocket("/api/ws")(_lifecycle_ws)
    # A reload asks for the page before the old one's socket closes.
    app.state.page_requested = lambda: presence.page_requested()

    # serve the built SPA at / — routes are matched before mounts, so
    # /api/* keeps working; html=True gives index.html fallback
    dist = _frontend_dist()
    if dist is not None:
        app.mount("/", SpaFiles(directory=dist, html=True), name="spa")

    return app


async def _lifecycle_ws(ws: WebSocket) -> None:
    """Client-presence socket: the SPA connects on load and says when its page
    is closing (`fermiviewer.presence`). Module-level so its branches don't
    inflate create_app's complexity."""
    # the HTTP middleware doesn't run on the WS upgrade — enforce the same
    # Host + Origin + API-token checks here (closing before accept() → HTTP 403).
    if not host_allowed(ws.headers.get("host")) or not origin_ok(ws) or not authorized(ws):
        await ws.close(code=1008)  # policy violation
        return
    await ws.accept()
    await presence.serve(ws)


def _watch_active() -> bool:
    from fermiviewer.routes.watch import is_watch_active

    return is_watch_active()


def _new_presence(*, armed: bool, short_grace_s: float = SHORT_GRACE_S) -> Presence:
    """The shutdown policy wired to this module. ``_request_shutdown`` and
    ``_watch_active`` are looked up when called, so tests can replace them."""
    return Presence(
        armed=armed,
        stop=lambda: _request_shutdown(),
        hold=lambda: _watch_active(),
        idle_s=idle_seconds_from_env(),
        short_grace_s=short_grace_s,
    )


# Unarmed until main()'s browser path arms it: never under tests or --dev.
presence = _new_presence(armed=False)


_app: FastAPI | None = None


def get_app() -> FastAPI:
    """The process-wide app, built on first use. Not at import: building it
    reads ``FV_API_TOKEN``, and an invalid one must not break ``--help`` or
    ``--script`` (which never serve). ``uvicorn "fermiviewer.server:app"``
    reaches this through the module ``__getattr__`` below."""
    global _app
    if _app is None:
        _app = create_app()
    return _app


def __getattr__(name: str) -> FastAPI:
    if name == "app":
        return get_app()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


# --desktop (pywebview) and --dev (Vite HMR) launch paths live in
# server_launch.py — split out to respect the 500-line ceiling — and are
# re-exported here so main() below and existing tests/monkeypatches keep
# working unchanged.
from fermiviewer.server_launch import (  # noqa: E402 — re-export
    _announce_launch,
    _build_parser,
    _exit_on_bad_token,
    _open_browser_later,  # noqa: F401
    _open_when_healthy,
    _run_desktop,
    _run_dev,
)


def main() -> None:
    import os

    import uvicorn

    from fermiviewer import launch
    from fermiviewer.shell_server import claim_shell_channel, shell_session

    parser = _build_parser()
    args = parser.parse_args()
    # --shell-channel stdio: from here stdout is the shell's protocol pipe and
    # every print below goes to devnull (fermiviewer.shell_channel).
    shell_streams = claim_shell_channel(parser, args)

    if args.script:
        import sys

        from fermiviewer.cli_script import run_script

        script_inputs = ([args.dir] if args.dir else []) + args.inputs
        sys.exit(run_script(args.script, script_inputs, args.out))

    _exit_on_bad_token()  # only a serving mode needs a usable FV_API_TOKEN

    # the Open dialog defaults here; an explicit dir always wins, otherwise
    # the launch cwd (but not for the headless sidecar, which runs
    # --no-browser from an install dir that holds no images)
    if args.dir:
        launch.set_launch_dir(args.dir)
    elif not args.no_browser:
        launch.set_launch_dir(os.getcwd())

    if args.dev:
        _run_dev(print_url=args.print_url)
        return
    if args.desktop:
        _run_desktop()
        return

    # The browser CLI may float to a free port; the headless sidecar
    # (--no-browser, spawned by the Tauri/Start-Menu shell) must stay on the
    # FIXED port the shell navigates to, so it never floats. An explicit
    # --port (the shell's ephemeral-port fallback when the sibling quantized
    # holds 8000 — the shell picks the port and must be able to trust it)
    # is pinned the same way regardless of --no-browser: floating would move
    # the server to a port the shell never learns and can't navigate to.
    host = _HOST
    explicit_port = args.port is not None
    port = args.port if explicit_port else _PORT

    # A FermiViewer already holding the port is NEVER adopted: every /api call
    # needs that server's per-launch token (fermiviewer.auth), which this
    # process cannot know. It is treated like any other busy port below —
    # the browser CLI floats to a free one, the sidecar/explicit --port fails
    # readably (the Tauri shell picks a free port and spawns its own).

    # Bind ourselves so a taken port floats (browser, default port only) or
    # fails readably (sidecar, or any explicit --port) here — not as an
    # OSError traceback inside uvicorn.run().
    sock = _bind(host, port)
    if sock is None and not args.no_browser and not explicit_port:
        port = _find_free_port(host, _PORT + 1)
        sock = _bind(host, port)
        print(f"port {_PORT} is in use by another app — using {port}")
    if sock is None:
        print(
            f"Cannot start FermiViewer: port {port} is in use by another "
            "program (or another FermiViewer — its API token is private to "
            "it, so it cannot be reused). Close it and relaunch."
        )
        raise SystemExit(1)

    dist = _frontend_dist()
    if dist is None:
        print(
            "frontend/dist not found — API only on "
            f"http://{host}:{port}. Build the UI once with:\n"
            "    cd frontend && npm run build\n"
            "or run `fermiviewer --dev` for the hot-reloading dev setup."
        )
    # The launch URL carries the per-launch token once; the index trades it
    # for an HttpOnly cookie and redirects it out of the address bar. The
    # token is never printed unless --print-url asks (stdout can end up in
    # logs) and the browser is opened through a private temp file, not argv.
    base = f"http://{host}:{port}"
    if dist is not None:
        url = launch_url(base, get_app().state.api_token)
        if not args.no_browser:
            _open_when_healthy(url, host, port)
        _announce_launch(base, url, no_browser=args.no_browser, print_url=args.print_url)

    # hold the Server object so the lifecycle watchdog can stop it
    global _server
    presence.armed = dist is not None and not args.no_auto_shutdown
    from fermiviewer.logredact import uvicorn_log_config

    # with the shell channel on, stdout is devnull: keep the access log
    log_config = uvicorn_log_config(access_to_stderr=shell_streams is not None)
    # ... and plain: uvicorn colours by isatty(), which is true for the devnull
    # stdout on Windows (NUL is a character device), so the shell's log would
    # fill with escape codes. None keeps uvicorn's own choice everywhere else.
    use_colors = False if shell_streams is not None else None
    server = uvicorn.Server(
        uvicorn.Config(
            get_app(), host=host, port=port, log_config=log_config, use_colors=use_colors
        )
    )
    _server = server
    _start_parent_watch(args.parent_pid)
    # The shell's shutdown line, or its end of the pipe closing, stops the
    # server; its reader starts only now, after get_app()'s heavy imports.
    with shell_session(get_app(), shell_streams, _request_shutdown):
        _serve_until_interrupted(server, sock)


def _serve_until_interrupted(server: uvicorn.Server, sock: socket.socket) -> None:
    """Run ``server`` and treat Ctrl+C as an orderly stop, not a crash.

    uvicorn catches SIGINT itself, shuts down gracefully (lifespan exit,
    jobs cancelled, watch joined) and only then re-raises the captured
    signal, which asyncio surfaces as a CancelledError/KeyboardInterrupt
    traceback. ``uvicorn.run()`` swallows that re-raise; ``Server.run()``
    (needed here to hand over the pre-bound socket) does not, so do it
    here: one Ctrl+C exits 0 with a one-line note. A second Ctrl+C during
    shutdown sets ``force_exit`` (skipping the graceful steps), so that
    case keeps the conventional interrupted status, 130."""
    try:
        server.run(sockets=[sock])
    except KeyboardInterrupt:
        if server.force_exit:
            print("FermiViewer stopped (forced).", file=sys.stderr)
            raise SystemExit(130) from None
        print("FermiViewer stopped.", file=sys.stderr)


if __name__ == "__main__":
    main()
