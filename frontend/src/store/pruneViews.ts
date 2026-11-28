// `fv_views` is keyed by a per-open image id and was pruned only when an image
// closed in-app, so ids from earlier sessions (closed by the backend going
// away, a crash, a cleared session) accumulated forever. At startup, once the
// backend says which images are open, drop the views of every other id.

import { trySetItem } from "../lib/safeStorage";
import { useViewer } from "./viewer";
import { VIEWS_KEY } from "./viewerSession";

export function pruneStoredViews(liveIds: readonly string[]): void {
  const live = new Set(liveIds);
  const views = useViewer.getState().views;
  const kept = Object.fromEntries(Object.entries(views).filter(([id]) => live.has(id)));
  if (Object.keys(kept).length === Object.keys(views).length) return;
  trySetItem(VIEWS_KEY, JSON.stringify(kept));
  useViewer.setState({ views: kept });
}
