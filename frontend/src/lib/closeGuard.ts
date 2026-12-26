// The desktop app's close guard, the page's half: the page decides, the shell
// enforces (src-tauri/src/close_guard.rs; docs/api_auth.md, "Close guard").
// Ported from quantized's lib/closeGuard.ts.
//
// Opt-in. While the preference "Ask before closing with unsaved work" is off
// (the default) the guard is never armed, nothing is sent, and the window
// closes exactly as it always has. While it is on, the page arms the shell's
// guard over `POST /api/desktop/window/close_guard`; the shell then holds a
// close and asks by dispatching the DOM event below; the page acknowledges
// (`close_ack`, or the shell calls it hung after 3 s and asks the user
// itself), asks Save Project… / Don't save / Cancel if there is unsaved work
// (lib/unsavedWork.ts says what that is), and answers with `close_decision`.
// The page has no Tauri IPC. In a browser tab, and in `fv --desktop` (whose
// shell cannot hold a close back), this is a no-op.
//
// Requests are numbered (`detail.seq`, strictly increasing), and the shell
// honours a decision only if it names the newest request it sent. So: a newer
// request that arrives before the decision is on its way is covered by the
// question in hand, and the decision names it; one that arrives while the
// decision is being delivered is remembered and answered next, once.
// Whichever of the two the shell saw first, it is then holding the request
// the next decision names. A second close while Cancel is on its way back is
// therefore always answered.
//
// "Don't save" is an answer about the work as it then was. If the shell
// ignored that decision because the user had closed again meanwhile, asking
// "Save?" again about the same work would be a second question for one
// answer. So that answer also answers every request that arrives while such a
// close is being delivered, and otherwise the first request that arrives
// within HELD_REQUEST_WINDOW_MS of the reply, once. Whether it does is
// settled when the request is taken up (the clock is read then and not
// again); the work is read at every check, so changed work is always asked
// about. Cancel takes the answer back.

import { useViewer } from "../store/viewer";
import { NoShellError, nativeDialog, nativeShell } from "./nativeShell";
import { loadPrefs } from "./prefs";
import { onPrefsWritten } from "./prefsEvents";
import { hasUnsavedWork, workFingerprint } from "./unsavedWork";

export const CLOSE_REQUESTED = "fv:close-requested";

// How long after the reply to a "Don't save" close a request that finds the
// page idle is still taken as the one the shell was already holding (it was
// sent before the shell had that close, so it arrives within moments). Later,
// the press is a new one and is asked about. Compared once, with the time the
// request arrives; never read again for that request.
export const HELD_REQUEST_WINDOW_MS = 5_000;

const WINDOW = "/api/desktop/window/";

type Reply = { ok?: boolean; error?: string; supported?: boolean };

/** Tell the shell one thing. Resolves false when there is no shell that can
 *  hold a close back (a browser tab's 404, `fv --desktop`): nothing to arm,
 *  nothing to report. Rejects when a shell should have taken it and did not. */
async function tell(name: string, body: Record<string, unknown>): Promise<boolean> {
  const res = await fetch(WINDOW + name, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`the desktop shell refused (${res.status})`);
  const reply = (await res.json()) as Reply;
  if (reply.ok) return true;
  if (reply.supported === false) return false;
  throw new Error(reply.error ?? "the desktop shell did not take the message");
}

// Arming follows the preference. One message at a time, in order (also across
// a remount: React's StrictMode installs, tears down and installs again), and
// only when what the shell was last told differs: with the preference off from
// the start, nothing is ever sent.
let told = false;
let queue: Promise<unknown> = Promise.resolve();

function arm(wanted: () => boolean): void {
  queue = queue.then(async () => {
    const want = wanted();
    if (want === told) return;
    told = want;
    await tell("close_guard", { armed: want }).catch((e: unknown) => {
      told = !want;
      if (want) say(`The question before closing is off: ${why(e)}`);
    });
  });
}

/** Everything sent so far has been answered (tests wait on this). */
export const armingSettled = (): Promise<unknown> => queue;

/** Forget what the shell was told (tests: each starts with a new shell). */
export function resetArming(): void {
  told = false;
  queue = Promise.resolve();
}

/** The request's number; null when the event carries none (not the shell's). */
function seqOf(event: Event): number | null {
  const seq = (event as CustomEvent<{ seq?: unknown } | null>).detail?.seq;
  return typeof seq === "number" && Number.isSafeInteger(seq) && seq > 0 ? seq : null;
}

const why = (e: unknown) => (e instanceof Error ? e.message : "request failed");
const say = (text: string) => useViewer.getState().setStatus(text);

/** Whether closing now should ask: the preference is on and the session holds
 *  unsaved work. */
export function needsCloseQuestion(): boolean {
  return loadPrefs().confirmUnsavedClose && hasUnsavedWork(useViewer.getState());
}

/** The work as "Don't save" answers it. */
const work = () => workFingerprint(useViewer.getState());

/** Where the save dialog starts: beside the open project, under its name. */
function suggestion(path: string | undefined): { directory?: string; filename?: string } {
  if (!path) return {};
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut < 0 ? { filename: path } : { directory: path.slice(0, cut), filename: path.slice(cut + 1) };
}

/** The normal Save Project…: the native save dialog, then the store's save.
 *  True only when the project was written; a cancelled dialog, a dialog that
 *  could not be shown and a failed save have said so and return false. */
async function save(): Promise<boolean> {
  const s = useViewer.getState();
  try {
    const paths = await nativeDialog("save-project", suggestion(s.currentProject?.path));
    if (!paths) return false;
    await s.saveProject(paths[0], "light");
    return true;
  } catch (e) {
    say(
      e instanceof NoShellError
        ? "Not saved: no desktop shell to choose the file with. Use File ▸ Save Project…"
        : `Not saved: ${why(e)}`,
    );
    return false;
  }
}

/** Follow the preference and answer the shell's close requests; returns the
 *  teardown (which disarms). */
export function installCloseGuard(): () => void {
  if (!nativeShell()) return () => {};
  let live = true;
  let newest = 0; // the newest request seen
  let current: number | null = null; // the request being answered; null: idle
  let delivering = false; // its decision is on the way: it covers no newer request
  let next: number | null = null; // a newer request, seen while delivering
  let refocus: (() => void) | null = null;
  // The work "Don't save" has answered for the request in hand (by the user at
  // its own question, or carried in when the request was taken up).
  let answered: string | null = null;
  // The same, kept for one request taken up from idle. `since`: when the
  // reply to its close came back; null until then.
  let discarded: { work: string; since: number | null } | null = null;

  const asks = () => needsCloseQuestion() && answered !== work();

  /** Let the shell close. Nothing else to do first: the server releases what
   *  it holds when the shell stops it. */
  async function leave(): Promise<void> {
    delivering = true;
    await tell("close_decision", { close: true, seq: current ?? newest }).catch((e: unknown) =>
      say(`Could not close the window: ${why(e)}`),
    );
    if (discarded) discarded.since = performance.now();
  }

  async function stay(): Promise<void> {
    answered = discarded = null;
    delivering = true;
    await tell("close_decision", { close: false, seq: current ?? newest }).catch((e: unknown) =>
      say(`Could not reach the desktop shell: ${why(e)}`),
    );
  }

  async function answer(): Promise<void> {
    if (!asks()) return leave();
    const { openUnsavedCloseDialog } = await import("../components/overlays/UnsavedCloseDialog");
    const s = useViewer.getState();
    const dialog = openUnsavedCloseDialog({ name: s.currentProject?.name ?? s.currentProject?.path ?? null });
    refocus = dialog.focus;
    const choice = await dialog.choice;
    refocus = null;
    if (choice === "discard") discarded = { work: (answered = work()), since: null };
    if (choice === "discard" || (choice === "save" && (await save()))) return leave();
    await stay();
  }

  /** Take up request `seq`. `carried`: the work an earlier "Don't save" already answered for it. */
  function start(seq: number, carried: string | null): void {
    current = seq;
    delivering = false;
    answered = carried;
    void answer()
      .catch(async (e: unknown) => {
        // E.g. the dialog's code would not load: stay open and say so.
        say(`Could not ask about unsaved work: ${why(e)}`);
        await stay();
      })
      .finally(() => {
        const remembered = next;
        current = next = null;
        // The shell holds it whether or not it took the decision. It arrived
        // during the delivery, so a "Don't save" just sent answers it too
        // (`answered`; a keep-open has cleared that).
        if (remembered !== null && live) start(remembered, answered);
      });
  }

  const onRequest = (event: Event) => {
    const seq = seqOf(event);
    // Not acknowledged: the shell's own question then lets the user close.
    if (seq === null) return;
    // Acknowledged first and every time, or the shell calls the page hung.
    void tell("close_ack", {}).catch(() => undefined);
    if (seq <= newest) return refocus?.();
    newest = seq;
    if (current === null) {
      // Decided here, as the request arrives, and carried with it: nothing
      // the page then waits for can run the clock.
      const kept = discarded;
      discarded = null;
      const inTime = kept !== null && kept.since !== null && performance.now() - kept.since <= HELD_REQUEST_WINDOW_MS;
      return start(seq, inTime ? kept.work : null);
    }
    if (delivering) return void (next = seq);
    current = seq; // the question in hand answers this one too
    refocus?.();
  };

  const follow = () => arm(() => live && loadPrefs().confirmUnsavedClose);

  window.addEventListener(CLOSE_REQUESTED, onRequest);
  const unsubscribe = onPrefsWritten(follow);
  follow();
  return () => {
    live = false;
    next = null;
    unsubscribe();
    window.removeEventListener(CLOSE_REQUESTED, onRequest);
    follow();
  };
}
