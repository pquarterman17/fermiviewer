// Reactive read of the persisted preferences (fv_prefs). Re-renders when
// savePrefs / writePref notify, including a server-sync hydration write.

import { useRef, useSyncExternalStore } from "react";

import { loadPrefs, type Prefs } from "../lib/prefs";
import { onPrefsWritten } from "../lib/prefsEvents";

export function usePrefs(): Prefs {
  const cache = useRef<{ raw: string; value: Prefs } | null>(null);
  const getSnapshot = (): Prefs => {
    const value = loadPrefs();
    const raw = JSON.stringify(value);
    if (cache.current?.raw === raw) return cache.current.value;
    cache.current = { raw, value };
    return value;
  };
  return useSyncExternalStore(onPrefsWritten, getSnapshot, getSnapshot);
}
