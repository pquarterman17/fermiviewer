import { beforeEach, describe, expect, it } from "vitest";

import { pruneStoredViews } from "./pruneViews";
import { VIEWS_KEY } from "./viewerSession";
import { useViewer } from "./viewer";

const view = { zoom: 2, cx: 0.5, cy: 0.5 } as never;

describe("pruneStoredViews", () => {
  beforeEach(() => {
    localStorage.clear();
    const views = { a: view, b: view, gone: view };
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
    useViewer.setState({ views, images: {} });
  });

  it("drops views of images the session no longer has, in store and storage", () => {
    pruneStoredViews(["a", "b"]);
    expect(Object.keys(useViewer.getState().views).sort()).toEqual(["a", "b"]);
    expect(Object.keys(JSON.parse(localStorage.getItem(VIEWS_KEY)!) as object).sort()).toEqual([
      "a",
      "b",
    ]);
  });

  it("empties the store for an empty session", () => {
    pruneStoredViews([]);
    expect(useViewer.getState().views).toEqual({});
    expect(localStorage.getItem(VIEWS_KEY)).toBe("{}");
  });

  it("writes nothing when nothing is stale", () => {
    pruneStoredViews(["a", "b", "gone"]);
    expect(Object.keys(useViewer.getState().views)).toHaveLength(3);
  });

  it("keeps the view of an image opened while the listing was in flight", () => {
    // `fresh` is not in the (older) listing snapshot, but is open in the store now
    useViewer.setState({
      views: { a: view, fresh: view, gone: view },
      images: { fresh: { id: "fresh" } as never },
    });
    pruneStoredViews(["a"]);
    expect(Object.keys(useViewer.getState().views).sort()).toEqual(["a", "fresh"]);
  });
});
