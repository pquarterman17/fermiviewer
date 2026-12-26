// The test double of the Tauri shell's close guard (test/fakeShell.ts) against
// tests/fixtures/close_guard_sequences.jsonl, which the real machine in
// src-tauri/src/close_guard.rs is run through as well
// (close_guard_sequence_tests.rs). If the Rust rules change, the fixture has
// to change with them, and then this fails until the model follows.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { ShellGuard, type Intent } from "../test/fakeShell";

interface Step {
  do: string;
  want: string;
  at?: number;
  armed?: boolean;
  intent?: Intent;
  seq?: number | null;
  ok?: boolean;
  close?: boolean;
  state?: string;
  held?: number | null;
}

const cases = readFileSync("../tests/fixtures/close_guard_sequences.jsonl", "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line) => JSON.parse(line) as { name: string; steps: Step[] });

describe("the fake shell's guard follows the Rust guard's fixture", () => {
  it("has the whole fixture", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
  });

  it.each(cases)("$name", ({ steps }) => {
    const guard = new ShellGuard();
    let now = 0;
    steps.forEach((step, index) => {
      now = step.at ?? now;
      const flag = (value: boolean | undefined) => value === true;
      let action: string;
      switch (step.do) {
        case "guard":
          action = guard.feed({ do: "guard", armed: flag(step.armed) });
          break;
        case "gone":
          action = guard.feed({ do: "gone" });
          break;
        case "close":
          action = guard.request(step.intent ?? "exit", now);
          break;
        case "sent":
          action = guard.sent(step.seq ?? 0, flag(step.ok));
          break;
        case "ack":
          action = guard.feed({ do: "ack" });
          break;
        case "decision":
          action = guard.feed({ do: "decision", close: flag(step.close), seq: step.seq ?? null });
          break;
        case "tick":
          action = guard.feed({ do: "tick", now });
          break;
        case "override":
          action = guard.feed({ do: "override", close: flag(step.close) });
          break;
        default:
          throw new Error(`unknown step ${step.do}`);
      }
      const here = `step ${index}: ${JSON.stringify(step)}`;
      expect(action, here).toBe(step.want);
      if (step.state !== undefined) {
        expect(guard.phase, here).toBe(step.state);
        expect(guard.held, here).toBe(step.held ?? null);
      }
    });
  });
});
