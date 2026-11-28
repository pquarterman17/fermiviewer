// Download filename hygiene, shared by every browser-side save helper.
//
// An image name is untrusted text read from an imported file, and the export
// helpers build the download filename from it. A name such as `+cmd|x µ"q,z`
// made Chromium discard the whole filename and save the profile CSV as
// `download` with no extension: it will not honour characters Windows (and
// the Content-Disposition grammar) forbid. Every `a.download = …` therefore
// goes through safeDownloadName / saveBlobAs, so the extension survives and
// the name is something a file system will take.

const MAX_NAME = 150;
const FALLBACK_STEM = "download";

// Characters no mainstream file system accepts, plus C0/C1 controls and DEL.
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/g;
// Invisible / bidi-control characters: a right-to-left override flips the
// visible order of the extension (`gpj.exe` shown as `exe.jpg`).
const INVISIBLE = /[\u00ad\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]/g;
const EXTENSION = /\.([A-Za-z0-9]{1,10})$/;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/** `name` made safe to hand to `a.download`: forbidden characters become `_`,
 *  control / bidi characters are dropped, leading dots and spaces and trailing
 *  dots and spaces are stripped, Windows device names are prefixed, the stem is
 *  capped (150 chars in all) and the extension is kept. Never returns "". */
export function safeDownloadName(name: string | null | undefined): string {
  let s = String(name ?? "").replace(INVISIBLE, "").replace(FORBIDDEN, "_");
  const lone = /^\s*(\.[A-Za-z0-9]{1,10})\s*$/.exec(s); // ".csv" alone
  if (lone) return FALLBACK_STEM + lone[1];
  s = s.replace(/^[.\s]+/, "");
  let ext = "";
  const m = EXTENSION.exec(s.replace(/[.\s]+$/, ""));
  if (m) ext = `.${m[1]}`;
  let stem = ext ? s.replace(/[.\s]+$/, "").slice(0, -ext.length) : s;
  stem = stem.replace(/[.\s]+$/, "");
  if (!stem) stem = FALLBACK_STEM;
  if (RESERVED.test(stem.split(".")[0])) stem = `_${stem}`;
  const room = Math.max(1, MAX_NAME - ext.length);
  const chars = Array.from(stem);
  if (chars.length > room) stem = chars.slice(0, room).join("").replace(/[.\s]+$/, "") || FALLBACK_STEM;
  return stem + ext;
}

/** Save `blob` as `filename` through a throwaway anchor click. The one place
 *  the anchor dance lives; the name always goes through safeDownloadName. */
export function saveBlobAs(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeDownloadName(filename);
  a.click();
  URL.revokeObjectURL(url);
}
