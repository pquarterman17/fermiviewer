// `fv_views` is keyed by a per-open image id and was pruned only when an image
// closed in-app, so ids from earlier sessions (closed by the backend going
// away, a crash, a cleared session) accumulated forever. At startup, once the
// backend says which images are open, drop the views of every other id.

import { trySetItem } from "../lib/safeStorage";
import { useViewer } from "./viewer";
import { VIEWS_KEY } from "./viewerSession";

/** `listedIds` is a snapshot from before the listing request returned, so
 *  images opened while it was in flight are missing from it. The live set is
 *  computed here, at prune time: the listing plus whatever the store holds now. */
export function pruneStoredViews(listedIds: readonly string[]): void {
  const { views, images } = useViewer.getState();
  const live = new Set([...listedIds, ...Object.keys(images)]);
  const kept = Object.fromEntries(Object.entries(views).filter(([id]) => live.has(id)));
  if (Object.keys(kept).length === Object.keys(views).length) return;
  trySetItem(VIEWS_KEY, JSON.stringify(kept));
  useViewer.setState({ views: kept });
}
