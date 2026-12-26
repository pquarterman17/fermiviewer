"""The local server's request guard: Host, Origin, API token, SPA index, CSP.

``server.py`` installs :func:`security_guard` as its HTTP middleware and calls
:func:`origin_ok` / :func:`authorized` on the ``/api/ws`` upgrade, which no
HTTP middleware sees. The pure checks live in ``fermiviewer.security`` (Host,
Origin) and ``fermiviewer.auth`` (token); this module applies them to Starlette
requests.

Order per request:

1. Host (every path) -- the DNS-rebinding guard; 403.
2. ``/api/*``: Origin (the CSRF guard; 403), then the API token (401), except
   ``/api/health`` (launch and readiness probes). There is no CORS layer, so
   no preflight is answered. Under ``fv --dev`` only,
   ``/api/auth/bootstrap?token=...`` sets the cookie on the Vite origin.
3. The SPA index (``/``, ``/index.html``, and every spelling StaticFiles
   normalizes to them: ``//``, ``/./``, ``/x/../``): ``?token=`` matching the server's
   token sets the cookie and redirects to strip it; a request with neither a
   valid token nor the cookie gets a short 401 page instead of an app that
   cannot reach its API. Static assets are served to anyone (no secrets).
   An index response also sets or clears the readable ``fv_shell_<port>``
   marker of attached native file dialogs (:func:`_mark_shell`).
4. Every non-API response carries the Content-Security-Policy.
"""

from __future__ import annotations

import html
from collections.abc import Awaitable, Callable
from contextlib import aclosing

from starlette.requests import ClientDisconnect, HTTPConnection, Request
from starlette.responses import HTMLResponse, JSONResponse, Response
from starlette.staticfiles import StaticFiles
from starlette.types import Receive, Scope, Send
from starlette.websockets import WebSocket

from fermiviewer.auth import (
    DEV_BOOTSTRAP_PATH,
    TOKEN_HEADER,
    TOKEN_QUERY,
    cookie_name,
    set_cookie_value,
    set_shell_cookie_value,
    shell_cookie_name,
    strip_token_query,
    tokens_equal,
)
from fermiviewer.security import host_allowed, host_port, origin_allowed

__all__ = [
    "CSP",
    "DEV_BOOTSTRAP_PATH",
    "SpaFiles",
    "authorized",
    "origin_ok",
    "security_guard",
]

# The baseline policy plus only what a full Chromium e2e run reported as a
# securitypolicyviolation without it (docs/api_auth.md):
# - style-src-attr 'unsafe-inline': many components use inline style
#   attributes (React ``style`` props, the overlay positioning). Style
#   sheets and <style> elements stay 'self'-only.
# - img-src blob: -- the export dialog previews a fetched PNG as an object URL.
# - img-src data: -- the stage cursor is an inline data: SVG.
# - font-src data: -- harmless slack for inlined fonts; JetBrains Mono is 'self'.
# connect-src falls back to 'self', which also covers the same-origin ws: of
# /api/ws. index.html carries no inline script (its fatal-error trap is
# /fatal-trap.js) so script-src stays 'self'-only.
CSP = (
    "default-src 'self'; script-src 'self'; object-src 'none'; "
    "frame-ancestors 'none'; base-uri 'self'; "
    "style-src 'self'; style-src-attr 'unsafe-inline'; "
    "img-src 'self' data: blob:; font-src 'self' data:"
)

_INDEX_PATHS = frozenset({"/", "/index.html"})


def _normalized_path(path: str) -> str:
    """``path`` as StaticFiles will resolve it: empty and ``.`` segments
    dropped, ``..`` applied, backslashes read as separators. ``//``,
    ``/index.html/``, ``/./`` and ``/x/../`` all name the SPA shell, so the
    index gate must look at this and not at the raw string."""
    parts: list[str] = []
    for seg in path.replace("\\", "/").split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if parts:
                parts.pop()
        else:
            parts.append(seg)
    return "/" + "/".join(parts)

_PUBLIC_API = frozenset({"/api/health"})
_UNAUTHORIZED = "missing or invalid API token"
_LOCKED_STYLE = (
    "font:16px/1.5 system-ui,sans-serif;max-width:34em;margin:4em auto;padding:0 1em"
)
# Served under the CSP: no <style> block, only style attributes. Says how to
# get in, never what the token is. Whether a ``token=`` was supplied is the
# caller's own input, so telling a stale link from no link leaks nothing.
_LOCKED_HEAD = (
    "<!doctype html><html lang=en><meta charset=utf-8><title>FermiViewer is locked</title>"
    f'<body style="{_LOCKED_STYLE}"><h1 style="font-size:1.25em">FermiViewer is locked</h1>'
)
_LOCKED_TAIL = (
    "<p>Relaunch it with <code>fv</code> and it opens a fresh window. On a "
    "machine with no browser (SSH, headless), run <code>fv --print-url</code> "
    "and open the URL in the file it names; that URL contains a secret, so "
    "do not share it.</p></body></html>"
)
_LOCKED_MISSING = (
    _LOCKED_HEAD + "<p>This page needs the launch link FermiViewer made.</p>" + _LOCKED_TAIL
)
_LOCKED_STALE = (
    _LOCKED_HEAD
    + "<p>That launch link is not valid for this server. It is probably left over "
    "from an earlier FermiViewer session.</p>"
    + _LOCKED_TAIL
)
_NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}

# A refused request's body is read and discarded (never kept) up to this many
# bytes before the refusal goes out; see ``refuse``.
REFUSED_BODY_DRAIN_CAP = 64 * 1024

CallNext = Callable[[Request], Awaitable[Response]]


def origin_ok(conn: HTTPConnection) -> bool:
    """The CSRF check shared by the HTTP guard and the WS upgrade.

    No Origin header passes (same-origin navigations, curl, the desktop
    shells -- ``host_allowed`` covers those). A present Origin must be this
    server's own origin for the request's scheme + Host port (BUG-030), the
    Tauri shell, or -- under ``fv --dev`` only -- the Vite dev origin."""
    origin = conn.headers.get("origin")
    if not origin:
        return True
    return origin_allowed(
        origin,
        host_header=conn.headers.get("host"),
        scheme=conn.url.scheme,
        extra_origins=getattr(conn.app.state, "dev_origins", frozenset()),
    )


def _cookie_name(conn: HTTPConnection) -> str:
    return cookie_name(host_port(conn.headers.get("host"), conn.url.scheme))


def _mark_shell(request: Request, response: Response) -> None:
    """Tell the page whether native file dialogs are attached: set this port's
    readable ``fv_shell_<port>`` marker from the server's own state (never from
    the request), or clear one that outlived its shell (a kept ``FV_API_TOKEN``
    keeps the token cookie valid across launches)."""
    name = shell_cookie_name(host_port(request.headers.get("host"), request.url.scheme))
    dialogs = getattr(request.app.state, "desktop_dialogs", None)
    if dialogs is not None:
        cookie = set_shell_cookie_value(name, str(dialogs.shell))
    elif name in request.cookies:
        cookie = set_shell_cookie_value(name, None)
    else:
        return
    response.headers.append("Set-Cookie", cookie)


def authorized(conn: HTTPConnection) -> bool:
    """The token arrived in the ``X-FermiViewer-Token`` header or this port's
    cookie (constant-time compares)."""
    expected: str = conn.app.state.api_token
    return tokens_equal(conn.headers.get(TOKEN_HEADER), expected) or tokens_equal(
        conn.cookies.get(_cookie_name(conn)), expected
    )


async def refuse(request: Request, detail: str, status: int = 403) -> JSONResponse:
    """The guard's refusal, sent only once the request body has been drained.

    Answering from the headers alone left the body unread (or still in
    flight) when uvicorn closed the connection -- which it does straight after
    the response when the client sent ``Connection: close``, as urllib does.
    The kernel answers such a close with a TCP RST instead of a FIN, and on
    Windows an RST discards data the client has received but not yet read, so
    the refusal could surface as ``ConnectionResetError`` [WinError 10054]
    instead of the 403 already sent.

    Bounded: reading stops once more than ``REFUSED_BODY_DRAIN_CAP`` bytes
    have arrived, and nothing is read for ``Expect: 100-continue`` (reading
    would make the server invite the very body being refused). When the body
    was not fully read, the refusal carries ``Connection: close`` so the
    server closes rather than keep reading it -- an attacker's body is never
    read without limit. (A client that stalls mid-body stalls this wait
    exactly as it would stall any route that reads a body; uvicorn times
    neither out.)"""
    drained = await _drain_body(request)
    headers = None if drained else {"Connection": "close"}
    return JSONResponse({"detail": detail}, status_code=status, headers=headers)


async def _drain_body(request: Request) -> bool:
    """Read and discard the body up to the cap; True only if all of it was read."""
    if request.headers.get("expect", "").lower() == "100-continue":
        return False
    seen = 0
    try:
        async with aclosing(request.stream()) as chunks:
            async for chunk in chunks:
                seen += len(chunk)
                if seen > REFUSED_BODY_DRAIN_CAP:
                    return False
    except ClientDisconnect:
        return False
    return True


def _bootstrap(request: Request, target: str) -> Response:
    """Set the cookie, then send the page on to ``target`` (the request's
    query minus ``token``).

    A meta refresh, not a 303: when the launch URL is opened FROM another
    site (the Tauri splash on tauri.localhost, a link on some other page),
    Chromium withholds a SameSite=Strict cookie from every request in that
    redirect chain, so a 303 lands on the locked page (measured). The
    refresh is a fresh navigation started by this origin's own page, so the
    cookie goes with it. No script involved, so the CSP is untouched."""
    query = strip_token_query(request.url.query)
    location = html.escape(f"{target}?{query}" if query else target, quote=True)
    cookie = set_cookie_value(_cookie_name(request), request.app.state.api_token)
    page = (
        "<!doctype html><html lang=en><meta charset=utf-8><title>FermiViewer</title>"
        f'<meta http-equiv="refresh" content="0; url={location}"></html>'
    )
    response = HTMLResponse(page, headers={"Set-Cookie": cookie, **_NO_STORE})
    _mark_shell(request, response)
    return response


def _locked(*, stale: bool = False) -> HTMLResponse:
    page = _LOCKED_STALE if stale else _LOCKED_MISSING
    return HTMLResponse(page, status_code=401, headers=_NO_STORE)


def _launch_token_ok(request: Request) -> bool:
    return tokens_equal(request.query_params.get(TOKEN_QUERY), request.app.state.api_token)


async def _index(request: Request, call_next: CallNext) -> Response:
    """The SPA index: bootstrap the cookie from a launch URL, else need it."""
    if TOKEN_QUERY in request.query_params:
        target = _normalized_path(request.url.path)
        return _bootstrap(request, target) if _launch_token_ok(request) else _locked(stale=True)
    if not authorized(request):
        return _locked()
    # Only a navigation: another local page can make a browser send this cookie
    # with a subresource request, which must not hold the server.
    navigation = request.headers.get("sec-fetch-dest", "document") == "document"
    if navigation and (page_requested := getattr(request.app.state, "page_requested", None)):
        page_requested()  # a reload keeps the server until the new page connects
    response = await call_next(request)
    _mark_shell(request, response)  # a reload keeps (or drops) the marker
    return response


async def _api(request: Request, call_next: CallNext) -> Response:
    if not origin_ok(request):
        return await refuse(request, "cross-origin API request blocked")
    path = request.url.path
    if path == DEV_BOOTSTRAP_PATH and request.app.state.dev_origins:
        if _launch_token_ok(request):
            return _bootstrap(request, "/")
        return await refuse(request, _UNAUTHORIZED, 401)
    if path not in _PUBLIC_API and not authorized(request):
        return await refuse(request, _UNAUTHORIZED, 401)
    return await call_next(request)


async def security_guard(request: Request, call_next: CallNext) -> Response:
    """Host check (all paths, defeats DNS rebinding), then the /api or index
    rules above. CORSMiddleware alone is NOT this: it never inspects Host and
    doesn't block simple cross-site POSTs."""
    if not host_allowed(request.headers.get("host")):
        return await refuse(request, "unrecognized Host header")
    path = request.url.path
    if path.startswith("/api"):
        return await _api(request, call_next)
    is_index = _normalized_path(path) in _INDEX_PATHS
    response = await (_index(request, call_next) if is_index else call_next(request))
    response.headers["Content-Security-Policy"] = CSP
    return response


class SpaFiles(StaticFiles):
    """The SPA mount. ``StaticFiles`` asserts ``scope["type"] == "http"``, so a
    WebSocket upgrade to any path ``/api/ws`` does not claim (``/api/ws/``, a
    typo) fell through to it as a 500 and a traceback. Refuse those cleanly:
    nothing but ``/api/ws`` speaks WebSocket here."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "websocket":
            await WebSocket(scope, receive, send).close(code=1008)
            return
        await super().__call__(scope, receive, send)
