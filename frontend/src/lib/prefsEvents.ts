// A tiny pub/sub so the server sync (prefsServerSync.ts) hears every write to
// the fv_prefs blob without prefs.ts or the store importing it. Two places
// write the blob: savePrefs (Preferences window) and writePref (live-apply
// store actions); both call notifyPrefsWritten().

const listeners = new Set<() => void>();

export function notifyPrefsWritten(): void {
  for (const cb of [...listeners]) cb();
}

/** Subscribe to fv_prefs writes; returns the unsubscribe function. */
export function onPrefsWritten(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
