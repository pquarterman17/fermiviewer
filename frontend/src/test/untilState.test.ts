import { describe, expect, it } from "vitest";

import { untilState } from "./untilState";

function makeStore<S>(initial: S) {
  let state = initial;
  const listeners = new Set<(s: S) => void>();
  return {
    getState: () => state,
    subscribe: (l: (s: S) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set(next: S) {
      state = next;
      listeners.forEach((l) => l(state));
    },
    listenerCount: () => listeners.size,
  };
}

describe("untilState", () => {
  it("resolves immediately when the state already satisfies the check", async () => {
    const store = makeStore({ n: 1 });
    await untilState(store, (s) => expect(s.n).toBe(1));
    expect(store.listenerCount()).toBe(0);
  });

  it("resolves on the write that satisfies the check, then unsubscribes", async () => {
    const store = makeStore({ n: 0 });
    let done = false;
    const p = untilState(store, (s) => expect(s.n).toBe(2)).then(() => {
      done = true;
    });
    store.set({ n: 1 });
    await Promise.resolve();
    expect(done).toBe(false);
    store.set({ n: 2 });
    await p;
    expect(done).toBe(true);
    expect(store.listenerCount()).toBe(0);
  });
});
