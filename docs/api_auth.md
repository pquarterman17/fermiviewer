# Local API token, CSP, body limits and native file dialogs

The FermiViewer server listens on loopback only. Loopback alone does not keep
other callers out: any local process, or any other user on a shared machine,
could call `/api/*` (for example `/api/session/open` on a file in the server
user's home). Host and Origin checks stop browsers only. Three protections
close the gap (sections 1 to 3). Section 4 describes the one route that asks
the desktop shell for something: a native file dialog. They live in `src/fermiviewer/auth.py`, `web_guard.py` and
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

## 4. Native file dialogs (desktop shells)

In a browser tab the page cannot learn a filesystem path from a file picker,
so Save Project, Export Project Bundle, Open Project, Locate Data Folder,
folder import and the watch folder ask for a typed path. Inside a desktop
shell the same commands show the operating system's own file dialog. The
design is ported from the sibling quantized app's native bridge, cut down to
what FermiViewer needs.

```
page --POST /api/desktop/dialog {kind} (token cookie + own Origin)--> sidecar
                                                                        | stdout pipe
                                      {"id":7,"op":"dialog","kind":...} v
                                                Tauri shell (Rust): native dialog,
                                                a person picks or cancels
                                                                        | stdin pipe
page <-- {"paths": [...]} or {"paths": null} <-- {"id":7,"paths":...} <-+
```

**The page gets no Tauri IPC.** `src-tauri/tauri.conf.json` has no
capabilities, no `remote` URLs and no `withGlobalTauri`
(`tests/test_tauri_no_remote_ipc.py` fails if that changes). The page only
talks to its own server; the server talks to the shell over the sidecar's
anonymous stdin/stdout pipes, which no other process holds.

### The shell channel

The shell starts the sidecar with the hidden flag `--shell-channel stdio`
(`src-tauri/src/main.rs`, `server_args`). The wire protocol is one JSON object
per line; it is written out in the docstring of
`src/fermiviewer/shell_channel.py`, and both sides are tested against
`tests/fixtures/shell_channel_protocol.jsonl`.

- **stdout is the protocol, and nothing else.** Before the server is imported,
  the entry points (`python -m fermiviewer`, the frozen `fv-server`) duplicate
  fds 0 and 1 to private, non-inheritable descriptors and point 0 and 1 at the
  null device (`shell_channel.claim_stdio`; on Windows the Win32 standard
  handles are moved too). The startup banner, a stray `print`, a C extension
  and any child process therefore write to nowhere. The launch URL and the
  token are never printed in this mode. stderr is untouched, and uvicorn's
  access log, which normally goes to stdout, is sent there too in this mode
  (redacted as always). The installed Windows app has no console, so there
  its stderr is the null device.
- **The shell can stop the server.** `{"op":"shutdown"}` or end of file on the
  pipe requests the ordinary graceful shutdown; if that has not finished in
  5 s the process exits anyway (`shell_server.EXIT_GRACE_S`). A shell that
  crashes closes its pipes, so this also ends an orphaned sidecar at once;
  `--parent-pid` stays as the backstop. On every way out (the window's close
  button, the macOS menu's Quit, and the Windows updater, which exits the
  process from inside the plugin) the shell hides the window, sends
  `shutdown`, waits up to 3 s, then kills the process (`shell_channel.rs`,
  `Sidecar::stop`; `server_proc.rs`; `updater.rs`). The server leaves through
  its ordinary lifespan exit, which stops the watch folder and the job queue
  and deletes its copies of uploaded 4D files (`tests/test_shell_sidecar.py`
  checks this in a real subprocess).
- **The shell never logs a line it reads**: they carry file paths.

### The route

`POST /api/desktop/dialog` (`routes/desktop_dialog.py`) takes
`{"kind": ..., "directory"?: ..., "filename"?: ...}` and answers
`{"paths": [...]}`, or `{"paths": null}` when the person cancelled.

| `kind` | Dialog | Fixed server-side |
|---|---|---|
| `open-project` | open one file | title, filters `.fvp`, legacy `.json`, all files |
| `save-project` | save | title, filter `.fvp` |
| `export-bundle` | save | title, filter `.fvp` |
| `pick-folder` | choose a folder | title |
| `open-files` | open several files | title, filters from the parser registry |

The page may only suggest a start folder (dropped unless it exists) and, for
the save kinds, a file name (reduced to its last component). It cannot set a
title or a filter, and unknown fields are a 422.

| Request | Answer |
|---|---|
| no shell attached (a browser launch, or `FV_NATIVE_BRIDGE=0`) | 404, whatever the body |
| no API token | 401 (the general guard) |
| `Origin` missing, another local port, the Tauri splash origin, any other site | 403 |
| `GET` | refused (there is no GET route) |
| a second dialog while one is open | 409 |
| the dialog failed, or the shell went away | 502 (never a made-up path, never a cancel) |

The Origin rule is stricter than the general guard, which lets a request with
no Origin through: here the header must be present and name the server's own
origin on the port the request arrived on (`security.is_own_origin`). That
stops browsers: a page on any other origin cannot forge the header. It does
not stop a local process that holds the token, which can send whatever Origin
it likes (the test suite and `tools/bundle/smoke_shell_channel.py` do exactly
that). Such a process could already call every path-taking route; the token
is the boundary against local processes, here as everywhere else.

A dialog has no timeout: it stays open as long as the person leaves it. It
runs on its own thread, so the event loop and the worker pool stay free. If
the HTTP request goes away first, the dialog is still on screen; the
one-at-a-time lock is released only when it really closes, and the result is
dropped.

**What the route does not change.** The chosen path is handed back to the
page, and the page passes it to the routes that already take a path
(`/api/project/save`, `/api/project/load`, `/api/project/relocate`,
`/api/session/open`, `/api/session/open-folder`, `/api/watch/start`). Those
keep their own checks (`io/user_paths.py`, `FV_DATA_ROOTS`). FermiViewer has
no consent-grant system: a page that can call the API could already name any
path the policy allows, so the dialog is a convenience, not a permission. A
dialog by itself reads and writes nothing.

### How the page knows

The index response sets a readable, non-secret cookie when dialogs are
attached, and clears a stale one when they are not:

```
fv_shell_<port>=tauri; SameSite=Strict; Path=/
```

It is not `HttpOnly` on purpose: `frontend/src/lib/nativeShell.ts` reads it
synchronously to choose between the native dialog and the typed path. It
grants nothing; the route is still token- and Origin-checked. With the cookie
present, a cancelled dialog does nothing and no typed-path prompt follows; a
dialog that cannot be shown is reported in the status bar, again with no
fallback prompt. The cookie is only a hint: cookies are not scoped by port,
so a page on another local port can plant one. The route then answers 404,
and the page forgets the marker and asks the browser-tab way (the typed
path, or the browser's file picker for File ▸ Open…). File ▸ Open… and "Browse elsewhere…" also use the native
dialog there and open the chosen files by path (read in place, so a light
project can reference them) instead of uploading them.

### `fv --desktop` (pywebview)

The pywebview window serves the same route with its own
`create_file_dialog` (`desktop_pywebview.py`); the cookie value is
`pywebview`. There is no pipe in this mode.

### Off switch

`FV_NATIVE_BRIDGE=0` in the environment of the app (installed or
`fv --desktop`) attaches no dialogs: the route is 404, the cookie is not set
(a stale one is cleared), and every command asks for a typed path as in a
browser tab. The shell channel still stops the sidecar.

### Not verified on real hardware

Automated tests cover the protocol, the route, the stdio claim in a real
subprocess, the Rust parse/encode and filter code, and the Rust channel
against the real Python server with the dialog function faked. No real Tauri
window and no real pywebview window was driven. Open questions for a packaged
build: dialog parenting and filters per OS, the frozen sidecar's pipes on
Windows (also smoke-tested in `release.yml`), and how long WebView2 / WKWebView
/ WebKitGTK let the dialog request stay open (quantized measured 330 s in
headless Chromium; WebKit may cut it at 60 s, which would surface as a status
message while the dialog is still on screen).

---

## 5. Close guard (installed app, opt-in)

By default closing the installed app never asks anything, as before. With
**Preferences ▸ Tools & Layout ▸ "Ask before closing with unsaved work"**
turned on (off by default), closing the window, quitting from the macOS menu
or installing an update first asks **Save Project… / Don't save / Cancel**
when the session holds unsaved work. The design is ported from quantized
("page decides, shell enforces", with numbered close requests).

```
page --POST /api/desktop/window/close_guard {armed}--> sidecar --pipe--> shell: armed
                     user presses close; the shell holds it and numbers the request
page <-- DOM event fv:close-requested {detail: {seq: 3}} <-- shell (evaluated script)
page --POST .../close_ack--------------------------------> shell: the page is alive
page asks the user, saves if asked to
page --POST .../close_decision {close, seq: 3}-----------> shell: closes, or stays
```

- **Still no Tauri IPC for the page.** The shell reaches the page by
  evaluating one script that dispatches a DOM event. The script is constant
  but for the request's number, an integer the shell formats itself
  (`close_flow.rs`, `ask_script`). The page answers over three routes, which
  forward one line each over the sidecar's private pipe.
- **The routes** (`routes/desktop_window.py`) are gated exactly like
  `/api/desktop/dialog`: 404 with no shell, 401 with no token, 403 unless
  `Origin` is the server's own. A decision must carry `seq`, a strict integer
  of at least 1; anything else is 422 and the shell is told nothing.
- **Nothing here can close the window by itself.** The shell honours a
  decision only while it is holding a close the user asked for, and only if
  the decision names the newest request it sent. An answer to an older
  request (the user pressed close again meanwhile), to a number never sent,
  or with no number, is ignored. Unarmed or unasked, every message from the
  page is ignored.
- **A page that hangs cannot trap the user.** If it does not acknowledge a
  request within 3 s, the shell asks natively: "FermiViewer is not responding. Close
  anyway?" (Close anyway / Keep open). Closing again does not postpone that
  question, and "Close anyway" closes whatever became of the request while
  the question was up (the server's pipe ended, or the page woke up and
  cancelled); an update that was waiting on it is then not installed and is
  offered again at the next launch. A page that froze after acknowledging
  must acknowledge the next request again. A request that could not be delivered gives its number back,
  so the question the page does have can still be answered. A page that is
  replaced (reload, navigation) and a server whose pipe ends both disarm the
  guard. This is about a frozen page, not a hostile one: a script in the
  page (or a token holder) that acknowledges or answers "stay" every time
  keeps the window open with no native question, until the process is ended.
  The rules are a pure state machine, `src-tauri/src/close_guard.rs`;
  `tests/fixtures/close_guard_sequences.jsonl` runs whole sequences through
  it and through the model shell the page's tests use.
- **A second close while Cancel is on its way back is answered.** The page
  remembers a request that arrives while its decision is being delivered and
  asks again once that delivery has ended (`frontend/src/lib/closeGuard.ts`,
  `closeGuard.sequence.test.tsx`).

### What counts as unsaved work

FermiViewer keeps the session on the local server and does not autosave
projects, so there was no "dirty" flag to reuse. The page keeps a minimal one
(`frontend/src/lib/unsavedWork.ts`):

> There is unsaved work when at least one image is in the session (open, or
> an unavailable placeholder of a project) **and** the work has changed since
> the last successful Save Project, Export Project Bundle, Open Project, or
> named-workspace save or load in this page.

So images that were opened and never saved as a project count, also when
nothing was measured. "The work" is: which images are in the session, their
names, shapes and calibration, the measurements, saved ROIs, image groups,
named regions, the ids of recorded results, and an image's display settings
once the user has changed them. Looking around is not work: the active image,
pan and zoom, the compare grid, selection, and the display the app seeds when
an image is first shown do not count.

Limits, stated plainly: the page cannot see changes that only the server
holds (pixels edited in place under the same image id). A page reload forgets
the baseline, so a reloaded page with images open asks. The rule errs toward
asking.

"Save Project…" in the question opens the native save dialog (section 4),
started beside the open project when there is one, and then runs the ordinary
Save Project. If the dialog is cancelled or the save fails, the window stays
open and the status bar says why.

### Where it does not apply

- A browser tab, and `fv --desktop`: there is no shell that can hold a close
  back. The routes answer 404, or `{"ok": false, "supported": false}` under
  pywebview, and the page stays silent. The preference does nothing there.
- `FV_NATIVE_BRIDGE=0`: the routes are 404 and the guard is never armed.
- An update install that fails after the close was approved: the app starts
  over (the window is already hidden and the server stopped by then, and the
  guard has let go), and the next launch offers the update again.

### Not verified on real hardware

Tested: the Rust state machine (every transition, the numbered and lost-request
cases, the sequence fixture), the routes, the notices through a real sidecar
subprocess, a whole close sequence through the real server and the real guard
with the test as the page (`cargo test -- --ignored real_sidecar`), and the
page against the model shell. The Windows-only code (the updater) is checked
by compiling for `x86_64-pc-windows-gnu`. **Not tested:** a real window.
`close_flow.rs` (showing the window, evaluating the script, the native
question) is compiled, not run; so are the macOS Quit menu item and the
updater's install step.
