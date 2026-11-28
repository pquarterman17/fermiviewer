# Local API token, CSP and body limits

The FermiViewer server listens on loopback only. Loopback alone does not keep
other callers out: any local process, or any other user on a shared machine,
could call `/api/*` (for example `/api/session/open` on a file in the server
user's home). Host and Origin checks stop browsers only. Three protections
close the gap. They live in `src/fermiviewer/auth.py`, `web_guard.py` and
`body_limit.py` (ported from the sibling quantized app).

## 1. API token

Each launch has a random token (`secrets.token_urlsafe(32)`, 256 bits). Every
`/api` route needs it, and so does the `/api/ws` WebSocket. The only exempt
paths are:

- `/api/health`, which the launchers poll before the app is open. It reveals
  only the app name and version.
- The static SPA assets, which hold no secrets.

A request without the token gets `401 {"detail": "missing or invalid API
token"}`. A WebSocket without it is closed with code 1008. Every comparison
uses `hmac.compare_digest`. A WebSocket to any
other path (`/api/ws/`, a typo) is closed with 1008 by the SPA mount
(`web_guard.SpaFiles`) instead of crashing `StaticFiles`. There is no CORS
layer, so a cross-origin preflight is not answered (and not exempted).

### How the browser gets it

The launcher opens a **launch URL** that carries the token once:
`http://127.0.0.1:8000/?token=...`. The index sets this cookie:

```
fv_token_<port>=<token>; HttpOnly; SameSite=Strict; Path=/
```

and sends the page on to the same URL without the token, with a zero-delay
meta refresh rather than a `303` (Chromium withholds a `SameSite=Strict`
cookie from a redirect chain started by another site, such as the Tauri
splash). The SPA itself needs no token handling: its `fetch` calls and its
`/api/ws` socket are same-origin and relative, so the cookie rides along and
page scripts cannot read it. The port is part of the cookie name because
cookies are scoped by host, not port.

The index sets the cookie **only** for a request that already presents the
token. A request to `/` with neither the token nor the cookie gets a short
401 page asking for the launch link, so a local process cannot fetch the
cookie by asking for `/`. The gate looks at the *normalized* path, the way
`StaticFiles` resolves it, so `//`, `/index.html/`, `/./`, `/%2e/` and
`/x/../` are gated exactly like `/`.

FastAPI's `/docs`, `/redoc` and `/openapi.json` are disabled: they would list
every route to any local process without the token. Nothing in the repo reads
them (`docs/api-reference.md` is generated from `fermiviewer.api`).

| Run mode | What opens the launch URL |
|---|---|
| `fv` | The browser tab fv opens, via a private temp file (below). fv does not print the token. |
| `fv --no-browser` (headless sidecar) | Nothing. Use `--print-url` (prints a private file's path), or open `http://127.0.0.1:<port>/?token=$FV_API_TOKEN` yourself when you set the variable. |
| `fv --desktop` | The pywebview window loads the launch URL. |
| Tauri shell | The shell generates the token, passes it to the sidecar as `FV_API_TOKEN`, and navigates to the launch URL. It never adopts a server that is already running, because it cannot know that server's token. Before navigating it also checks (`try_wait()`) that its own sidecar is still alive: a healthy answer from a port whose child has exited comes from another process, so the shell shows an error instead of sending it the token. |
| `fv --dev` | See below. |

#### Opening the browser without leaking the token

`webbrowser.open("http://.../?token=...")` would put the token in the opener's
command line, where `ps` shows it to every local user. fv instead writes a
throwaway HTML file (`fermiviewer/browser_open.py`) in a private temp directory
(mode 0700), as a 0600 file holding only a meta refresh to the launch URL, and
opens that `file://` path. The file is deleted 30 seconds later (and at exit).
So the token never reaches argv or stdout. If the file cannot be written, fv
opens nothing and says so; it never falls back to a token-bearing argv.

For headless or SSH use, `fv --print-url` writes the full launch URL to a 0600
file in a private (0700) temp directory and prints only that file's path; the
file is deleted when the server exits. **The URL contains the API token: treat
it as a secret** (do not paste it into a bug report or a log). With `--dev` the
file holds the bootstrap URL.

The locked page (401 for `/` without a valid token) tells the user to relaunch
`fv`, or run `fv --print-url`. A `?token=` that does not match gets a variant
saying the link is probably left over from an earlier session; that reveals
nothing, since the caller supplied the value. It carries no inline `<style>`
block (CSP); styling is style attributes.

A second `fv` started while another FermiViewer holds port 8000 does not reuse
it (it cannot know its token): the browser CLI floats to the next free port;
the headless sidecar, `--desktop` and an explicit `--port` refuse readably.

### What the token does and does not stop

Cookies are scoped by host, not port. The browser sends the `fv_token_<port>`
cookie to **every** `localhost` / `127.0.0.1` port the user visits, not only
to FermiViewer's. (`SameSite=Strict` does not help: all localhost ports are
the same *site*.) So any other local web server the user browses to, such as
a dev server on :3000, receives that cookie in its request headers and can
read it server-side. The per-port cookie *name* only stops two FermiViewers
from overwriting each other's cookie; it is not isolation.

The token therefore stops **other processes** (a script, another user on a
shared machine) from calling the API. It does not stop **other local web
servers the user browses to** from learning it. `HttpOnly` keeps page scripts
from reading it, and a cross-origin page cannot use it (Origin guard, no CORS),
but a hostile local server can read the cookie it was sent and replay it from
a process. Do not browse untrusted localhost services in the same browser
profile while FermiViewer is open. No code change addresses this; it is a
property of cookies on loopback.

### `fv --dev` (Vite HMR)

Vite serves the index on `:5173` and proxies `/api` (HTTP and WebSocket) to
the backend, so the backend never serves the index. fv opens a dev-only
bootstrap route instead:

```
http://localhost:5173/api/auth/bootstrap?token=...
```

Vite proxies it to the backend, which checks the token, sets the cookie (it
lands on the Vite origin) and sends the browser on to `/`. The route exists
only when `FV_DEV_VITE_PORT` is set, which only `fv --dev` does; elsewhere it
is an ordinary 401. Vite runs with `server.strictPort: true`: if 5173 is busy
it exits with an error instead of moving to 5174, because the bootstrap URL
(and so the token) targets exactly 5173 and must never reach another process
there. `fv --dev` watches Vite, prints a clear message when it exits non-zero,
and does not open the browser. The token is exported as `FV_API_TOKEN` before uvicorn
starts, so the `--reload` subprocess keeps the token the browser holds.

### When the cookie is gone mid-session

If the server restarts with a new token (or the cookie is cleared) the open
page keeps running but every `/api` call answers 401. The SPA wraps `fetch`
(`frontend/src/lib/authWatch.ts`): a 401 from any same-origin `/api/` route
except `/api/health` and `/api/auth/*` marks the session expired. The status
bar then shows a persistent "Session expired — relaunch FermiViewer" alert, the
connection indicator reads "session expired" instead of "connected", and the
lifecycle socket stops reconnecting. When the WebSocket closes, the client sends
one authenticated probe (`/api/session/launch-dir`), since a refused upgrade
looks the same as a server that is down. Only a relaunch recovers.

### Logs never carry the token

uvicorn logs the request line, which for a launch URL is `GET /?token=...` (and
`WebSocket /api/ws?token=...`). `fermiviewer/logredact.py` supplies a uvicorn
`log_config` whose handlers redact `token=[^&\s"]+` to `token=<redacted>`. It
is passed in the normal launch, `--desktop` and `--dev` (as plain data, so the
reloader subprocess gets it too). `fv --dev` prints its bootstrap URL redacted.

### Scripts and other programmatic callers

Set `FV_API_TOKEN` before launching the server; fv then uses that value
instead of generating one. Give the same variable to your script:

```bash
export FV_API_TOKEN="$(python -c 'import secrets; print(secrets.token_urlsafe(32))')"
fv --no-browser &
curl -H "X-FermiViewer-Token: $FV_API_TOKEN" http://127.0.0.1:8000/api/session/launch-dir
```

A user-supplied token must be at least 32 characters from
`A-Z a-z 0-9 . _ ~ -`; fv refuses to start with a shorter or unsafe one, with
a one-line error and exit status 2. The token is read when the app is built
(first use of `fermiviewer.server.get_app()`, or `uvicorn fermiviewer.server:app`),
never at import, so a bad value does not affect `fv --help` or `fv --script`.
The environment variable is readable only by processes of the same user, needs
no file permissions, and leaves nothing on disk. (`fv --script` runs no server
and needs no token.)

In-repo callers: the FastAPI `TestClient`s in `tests/` are authenticated once,
in `tests/conftest.py`, by sending the app's token in the header;
`tests/test_api_auth.py` removes the header to test refusals.

## 2. Content-Security-Policy

Every non-API response, including the SPA index, carries this header, and
`src-tauri/tauri.conf.json` sets the same string for the bundled splash
(`tests/test_api_auth.py` keeps the two equal):

```
default-src 'self'; script-src 'self'; object-src 'none';
frame-ancestors 'none'; base-uri 'self';
style-src 'self'; style-src-attr 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self' data:
```

- `script-src 'self'` and `style-src 'self'`: no inline `<script>`/`<style>`
  blocks. `index.html`'s fatal-error trap lives in `public/fatal-trap.js`, and
  the splash's script and styles in `public/loading.js` / `loading.css`.
- `style-src-attr 'unsafe-inline'`: React `style` props and overlay
  positioning use inline style attributes.
- `img-src blob:`: the export dialog previews a fetched PNG as an object URL.
  `data:` covers the stage cursor (an inline SVG).
- `font-src`: JetBrains Mono is served from `/fonts/`; `data:` is slack.
- `connect-src` falls back to `'self'`, which covers `fetch` and the
  same-origin `ws:` of `/api/ws`.

- The results report preview is a `srcdoc` iframe, which inherits this policy,
  so a `<style>` block in the report would be blocked. The preview therefore
  links the report stylesheet (`frontend/src/lib/reportDocument.css`, served as
  a hashed static asset) with `<link rel="stylesheet">`. **Export HTML** builds
  the same document with that CSS inlined, so the downloaded file is
  self-contained. `style-src` never gets `'unsafe-inline'`.

API responses carry no CSP, so an exported PDF opened in a tab keeps the
browser's viewer. The live app inside the Tauri window comes from the server,
so the server's header governs it.

## 3. Request body limits

`BodyLimitMiddleware` enforces caps while the body streams in, not after
Starlette has buffered or spooled it:

| Content-Type | Cap | Why |
|---|---|---|
| `multipart/form-data` | 16 GiB per request | `/api/session/upload` carries every file the picker chose in one request, and 4D-STEM raw acquisitions run to several GiB. The cap refuses a runaway body, not real instrument data. |
| anything else (JSON) | 256 MiB | Far above any JSON the SPA sends; refuses a body that would exhaust memory when buffered. |

A declared `Content-Length` over the cap is refused before any body byte is
read; a chunked body is counted and refused once it passes the cap. Both
return `413 {"detail": "request body too large (limit N bytes)"}` with
`Connection: close`. Unauthenticated requests are refused first, by the token
check, so their size never matters.
