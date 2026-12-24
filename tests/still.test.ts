import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Awake, quietMs, stillOf } from "../apps/web/useStill";

/* A page that keeps still while the owner is in it (W21, B132). Its browser tests are in picture.spec.ts. */

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("the owner reads until they have touched nothing for a minute", () => {
  const quiet = vi.fn();
  const awake = new Awake(quiet);
  expect(awake.now).toBe(true);
  vi.advanceTimersByTime(quietMs - 1);
  awake.heard();
  // Each input puts it off, and many of them are still one timer.
  for (let n = 0; n < 50; n++) awake.heard();
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(quietMs - 1);
  expect([awake.now, quiet.mock.calls.length]).toEqual([true, 0]);
  vi.advanceTimersByTime(1);
  expect([awake.now, quiet.mock.calls.length]).toEqual([false, 1]);
  // Nothing goes on while they are away, and the next touch starts it again.
  expect(vi.getTimerCount()).toBe(0);
  awake.heard();
  expect(awake.now).toBe(true);
  vi.advanceTimersByTime(quietMs);
  expect(quiet).toHaveBeenCalledTimes(2);
  awake.heard();
  awake.stop();
  expect(vi.getTimerCount()).toBe(0);
});

test("what an agent did waits while the owner reads, and nothing else does", () => {
  type Page = { by: "Owner" | "Agent"; rows: string[] };
  const by = {
    own: (_had: Page, now: Page) => now.by === "Owner",
    same: (had: Page, now: Page) => had.rows.join() === now.rows.join(),
  };
  const had: Page = { by: "Agent", rows: ["A"] };
  const agents: Page = { by: "Agent", rows: ["B", "A"] };
  expect(stillOf(had, agents, true, by)).toBe(had);
  expect(stillOf(had, agents, false, by)).toBe(agents);
  const owners: Page = { ...agents, by: "Owner" };
  expect(stillOf(had, owners, true, by)).toBe(owners);
  // Where nothing would move there is nothing to wait for, and nothing to say.
  const alike: Page = { by: "Agent", rows: ["A"] };
  expect(stillOf(had, alike, true, by)).toBe(alike);
  expect(stillOf(had, had, true, by)).toBe(had);
});
