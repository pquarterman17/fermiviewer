# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities **privately** so they can be fixed
before public disclosure.

- **Preferred:** Use GitHub's
  [private vulnerability reporting](https://github.com/pquarterman17/fermiviewer/security/advisories/new) —
  open the **Security** tab and click **Report a vulnerability**. This keeps
  the report confidential and tracks it in a security advisory.

Please do **not** open a public issue for security problems.

### What to include

- A description of the vulnerability and its impact
- Steps to reproduce (a proof-of-concept if possible)
- The affected version or commit
- Any suggested remediation

### What to expect

- Acknowledgement within **5 business days**
- An initial assessment and severity rating
- Coordinated disclosure once a fix is available; credit given if you'd like it

## Scope

FermiViewer is local analysis software — a FastAPI backend bound to
`127.0.0.1` serving a local single-page app. The attack surface that matters
most:

- **File parsers** (`io/`) reading untrusted instrument/data files —
  memory safety, path traversal, zip/decompression bombs, malformed-header
  handling
- **The local API server** (`routes/`) — arbitrary file read/write, SSRF,
  command/path injection
- **Dependencies** not already surfaced by Dependabot alerts

Out of scope:

- Issues that require an already-compromised local machine
- Vulnerabilities in dependencies already tracked by open Dependabot alerts

## Hardening the local API

The server binds `127.0.0.1`, checks the `Host` header on every request (so a
DNS-rebinding attempt from a browser is refused) and the `Origin` header on
`/api/*` (the CSRF guard). Filesystem paths that arrive over that API are
canonicalised and policy-checked in one place — `io/user_paths.py` — before
anything opens them.

By default a request may name any path on the volume: FermiViewer is a
desktop app, and opening the file you just picked in an OS dialog is what it
is for. Paths inside FermiViewer's own config directory are the exception and
are always refused, since saved workspaces and the calibration DB have their
own endpoints.

On a **shared or unattended machine**, set `FV_DATA_ROOTS` to confine the API
to specific trees — `os.pathsep`-separated, like `PATH`:

```sh
# Linux/macOS
FV_DATA_ROOTS=/srv/instrument-data:/home/shared/corpus fv
```

```powershell
# Windows
$env:FV_DATA_ROOTS = "D:\instrument-data;E:\corpus"; fv
```

Any request naming a path outside those roots is a 422. Containment is
per path component, so a root of `/data` does not admit `/database`.

### Desktop shells and native file dialogs

In the installed app the page still has no access to the shell: the Tauri
configuration grants it no IPC (`tests/test_tauri_no_remote_ipc.py`). Native
file dialogs go through the local server instead. The page asks
`POST /api/desktop/dialog` for a dialog of a fixed kind; the server asks the
shell over the sidecar's private stdin/stdout pipes; a person answers. The
route needs the API token and an `Origin` equal to the server's own (a missing
Origin is refused), exists only while a shell is attached, and shows one
dialog at a time. Details: [docs/api_auth.md](docs/api_auth.md), section 4.

| Attacker | Result |
|---|---|
| Script injected into the page | Can open a dialog (a person must still pick). Gains no path access it did not have: the path-taking routes already accept paths from the page, under the policy above |
| Another web page, DNS rebinding | Refused by the Host and Origin checks; no token cookie |
| Another local port or app | Foreign Origin: 403 |
| A local process holding the token | Not stopped: it can send the Origin header itself and open a dialog (a person must still pick). It could already call the path-taking routes; the token is the boundary against local processes, and the Origin check only stops browsers |
| Another OS user | No token, and cannot reach the anonymous pipes |
| Same-user process injection | Out of scope, as above |

`FV_NATIVE_BRIDGE=0` turns the dialogs off; paths are then typed, as in a
browser tab.

The opt-in close guard ("Ask before closing with unsaved work", off by
default) uses the same path. The page arms it and answers over
`POST /api/desktop/window/*`, under the same token and own-Origin checks; the
shell asks the page by evaluating a script that is constant but for an integer
it formats itself. The page cannot close the window: the shell honours a
decision only while it is holding a close the user asked for, and only for the
newest request it sent. A page that hangs cannot keep it open either: one that
does not acknowledge within 3 s is overridden by a native "Close anyway?"
question. That protects against a frozen page, not a hostile one. A script
injected into the page, or a local process holding the token, can arm the
guard and then acknowledge or answer "stay" to every close request, so the
window does not close and the native question never comes; the way out is
then to end the process. It cannot close the app, and it already holds the
whole API.
Details: [docs/api_auth.md](docs/api_auth.md), section 5.

## Supported Versions

This project tracks the latest commit on `main`. Fixes land against the most
recent version; there is no long-term-support branch.
