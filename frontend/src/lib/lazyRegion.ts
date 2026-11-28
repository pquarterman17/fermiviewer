// A drop-in for React's `lazy()` that can recover from a failed chunk fetch.
//
// React memoizes a rejected `lazy()` promise on the object `lazy()` returned,
// so a module-level `const X = lazy(...)` re-throws the same rejection for
// the rest of the session: after one failed fetch, reopening the dialog
// shows the same error until a full reload. `lazyRegion(load)` is used like
// `lazy(load)` but a rejection is forgotten: the next mount (close and
// reopen, or ChunkBoundary's Retry, which remounts its children) builds a new
// `lazy()` and so makes a real new attempt. (The shared cell cannot live in
// per-instance state: a Region that suspends on its first mount never
// commits, so React discards its hooks and every re-render would restart.)
//
// Only the loader's own failure is wrapped as a `ChunkLoadFailure`, which
// lets ChunkBoundary tell "the chunk would not download" from a genuine
// render bug in an already-loaded component. A success is cached at module
// scope so later mounts render synchronously, like plain `lazy()`; a
// rejection is never cached.

import { createElement, lazy, useState } from "react";
import type { ComponentType, LazyExoticComponent } from "react";

/** The loader's own rejection, tagged by wrapping (a frozen error object
 *  cannot be mutated). The original value survives on `.cause`. */
export class ChunkLoadFailure extends Error {
  /** Drops the rejected lazy so the next mount re-fetches. The boundary that
   *  catches this failure calls it: clearing earlier (in the rejection
   *  handler) lets React's own retry of the suspended render start a second
   *  fetch and swallow the failure before any boundary sees it. */
  forget: () => void = () => {};
  constructor(cause: unknown) {
    super(
      cause instanceof Error && cause.message
        ? cause.message
        : "the code for this panel could not be downloaded",
      { cause },
    );
    this.name = "ChunkLoadFailure";
  }
}

export function isChunkLoadFailure(error: unknown): error is ChunkLoadFailure {
  return error instanceof ChunkLoadFailure;
}

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;

export function lazyRegion<P extends object>(load: Loader<P>): ComponentType<P> {
  let resolved: ComponentType<P> | null = null;
  // The in-flight (or last good) lazy that new mounts share; dropped on failure.
  let current: LazyExoticComponent<ComponentType<P>> | null = null;
  const freshLazy = (): LazyExoticComponent<ComponentType<P>> => {
    const made: LazyExoticComponent<ComponentType<P>> = lazy(() =>
      // `new Promise` also turns a synchronous throw from `load` into a rejection.
      new Promise<{ default: ComponentType<P> }>((resolve) => resolve(load())).then(
        (mod) => {
          resolved = mod.default;
          return mod;
        },
        (err: unknown) => {
          const failure = new ChunkLoadFailure(err);
          failure.forget = () => {
            if (current === made) current = null; // never memoize a rejection
          };
          throw failure;
        },
      ),
    );
    return made;
  };

  function Region(props: P) {
    // Initializer form: a mounted instance keeps the lazy it started with.
    const [Comp] = useState<ComponentType<P>>(() => resolved ?? (current ??= freshLazy()));
    return createElement(Comp, props);
  }
  return Region;
}
