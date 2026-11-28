// Capture tools are one-shot by default: a completed capture drops back to
// the cursor. The "Keep tool armed after use" preference (prefs.keepToolArmed,
// off by default) leaves the tool armed instead. Only SUCCESSFUL captures go
// through here; cancel / failure paths still call setCaptureMode("none").

import type { CaptureMode } from "../store/viewer";
import { loadPrefs } from "./prefs";

export function disarmAfterUse(setCaptureMode: (m: CaptureMode) => void): void {
  if (loadPrefs().keepToolArmed) return;
  setCaptureMode("none");
}
