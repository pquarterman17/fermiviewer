// Native file dialogs for the desktop shells (docs/api_auth.md, "Native file
// dialogs"). When the page runs inside a shell that can show one (the
// installed app, or `fv --desktop`), the server says so with a readable,
// non-secret cookie, `fv_shell_<port>`, and serves POST /api/desktop/dialog:
// the shell shows the dialog, a person answers it, and the chosen path(s)
// come back. In a plain browser tab there is no cookie and callers keep what
// they did before (a typed path).
//
// The page has no Tauri IPC and never talks to the shell directly.

import { formatApiDetail } from "./api/transport";

export type NativeDialogKind =
  | "open-project"
  | "save-project"
  | "export-bundle"
  | "pick-folder"
  | "open-files";

export interface NativeDialogOptions {
  /** Folder the dialog starts in (ignored unless it exists). */
  directory?: string;
  /** Suggested file name, save kinds only. */
  filename?: string;
}

/** What the typed-path fallback asks for "Locate Data Folder" (the File menu
 *  and the library's unavailable block share it). */
export const LOCATE_PROMPT =
  "Folder the missing images are in now (every image under it is " +
  "re-linked; repeat for samples that moved elsewhere):";

const COOKIE_PREFIX = "fv_shell_";

/** The cookie the server keyed by the port this page was loaded from. */
function shellCookieName(): string {
  const { port, protocol } = window.location;
  return COOKIE_PREFIX + (port || (protocol === "https:" ? "443" : "80"));
}

/** The attached shell's name ("tauri", "pywebview"), or null in a browser
 *  tab. Synchronous on purpose: a menu action must decide between the native
 *  dialog and `window.prompt` inside the click. */
export function nativeShell(): string | null {
  const name = shellCookieName();
  for (const part of document.cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

/** Show one native dialog. Resolves to the chosen absolute path(s), or null
 *  when the person cancelled. Rejects when the dialog could not be shown
 *  (another one is already open, the shell went away): the caller reports
 *  that and does NOT fall back to asking some other way. */
export async function nativeDialog(
  kind: NativeDialogKind,
  options: NativeDialogOptions = {},
): Promise<string[] | null> {
  const res = await fetch("/api/desktop/dialog", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, ...options }),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: unknown };
      detail = formatApiDetail(body.detail, detail);
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail || `file dialog failed (${res.status})`);
  }
  const body = (await res.json()) as { paths: string[] | null };
  return body.paths && body.paths.length > 0 ? body.paths : null;
}

/** Ask for ONE path and hand it to `onPath`: the native dialog when a shell is
 *  attached, else `window.prompt(promptText)` exactly as before (and
 *  synchronously, inside the click). A cancelled dialog or an empty prompt
 *  does nothing. A dialog that fails goes to `onError`; no prompt follows. */
export function withChosenPath(
  kind: NativeDialogKind,
  promptText: string,
  onPath: (path: string) => void,
  onError: (error: Error) => void,
  options?: NativeDialogOptions,
): void {
  if (!nativeShell()) {
    const typed = window.prompt(promptText);
    if (typed) onPath(typed);
    return;
  }
  nativeDialog(kind, options)
    .then((paths) => {
      if (paths) onPath(paths[0]);
    })
    .catch(onError);
}

/** Pick image files with the native dialog and hand their paths to `open`
 *  (so they are read in place, not uploaded). Only call with a shell
 *  attached. Cancel does nothing; a failure goes to `onError`. */
export function pickNativeFiles(
  open: (paths: string[]) => Promise<void>,
  onError: (error: Error) => void,
): void {
  nativeDialog("open-files")
    .then((paths) => (paths ? open(paths) : undefined))
    .catch(onError);
}
