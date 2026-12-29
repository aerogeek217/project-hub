import { describe, expect, it } from "vitest";
import type { InboxRow } from "../packages/core/inboxPage";
import { nearIn, stepsOf, stopWords, testsToTell } from "../packages/core/inboxPane";

const row = (pane: InboxRow["opens"]["pane"], stops: boolean, who: string | null = "Builder") =>
  ({ opens: { pane }, stops, who }) as InboxRow;

describe("what the end of the answer bar says (B126, W22)", () => {
  it("names who stands still, and never says so of an agent that goes on", () => {
    expect(stopWords(row("decide", true))).toEqual({
      text: "Builder can't continue until you answer.",
      wait: true,
    });
    expect(stopWords(row("approve", true, null)).text).toBe(
      "An agent can't continue until you answer.",
    );
    // What approving a plan does says it already (B139).
    expect(stopWords(row("plan", true)).text).toBe("");
    expect(stopWords(row("session", true)).text).toBe(
      "This session can't continue until you answer.",
    );
    for (const pane of ["verify", "review", "entry", "handoff"] as const)
      expect(stopWords(row(pane, true)).text).toBe("Other work is waiting for this.");
    // What an agent answers says it too, but not as something for the owner.
    expect(stopWords({ ...row("agents", true), look: true })).toEqual({
      text: "Other work is waiting for this.",
      wait: false,
    });
    // Whoever wrote one of these may wait, and Hub doesn't know.
    for (const pane of ["discuss", "proposal"] as const)
      expect(stopWords(row(pane, false))).toEqual({ text: "", wait: false });
    for (const pane of ["decide", "plan", "verify", "entry", "spot"] as const)
      expect(stopWords(row(pane, false))).toEqual({
        text: "",
        wait: false,
      });
  });
});

describe("what to try, as steps to tick (B126, W22)", () => {
  it("takes each line as a step when nothing is marked", () => {
    expect(
      stepsOf("Drag the speed to the left.\n\n  Press the space bar.\r\nPress it again."),
    ).toEqual({
      intro: "",
      steps: ["Drag the speed to the left.", "Press the space bar.", "Press it again."],
    });
  });
  it("goes by the marks when there are any, and loses no words", () => {
    expect(
      stepsOf(
        "Start the demo first.\n1. Open Ideas.\n   Any project will do.\n2) Choose a start.\n",
      ),
    ).toEqual({
      intro: "Start the demo first.",
      steps: ["1. Open Ideas.\nAny project will do.", "2) Choose a start."],
    });
    expect(stepsOf("- One\n* Two\n\u2022 Three").steps).toEqual(["One", "Two", "Three"]);
  });
  it("takes no amount or minus sign for a mark", () => {
    expect(stepsOf("2.5 V at the pin\n-5 V at the other").steps).toEqual([
      "2.5 V at the pin",
      "-5 V at the other",
    ]);
  });
  it("has no step for a text that shows nothing", () => {
    expect(stepsOf(" \n\t\n").steps).toEqual([]);
  });
});

describe("tests that didn't pass stand in view (B126, W22)", () => {
  it("finds what failed, was skipped or didn't run, as it was written", () => {
    expect(
      testsToTell(
        "124 passed, 2 skipped on Linux.\nLint is clean.",
        undefined,
        "Not tested on Windows",
      ),
    ).toEqual(["124 passed, 2 skipped on Linux.", "Not tested on Windows"]);
    expect(testsToTell("- One test fails now and then")).toEqual(["One test fails now and then"]);
    expect(testsToTell("The smoke test was not run.")).toHaveLength(1);
  });
  it("knows the common ways to say it", () => {
    for (const line of [
      "Tests on Windows 11.0 failed",
      "Node 24.0 failed to start the suite",
      "The smoke test wasn't run",
      "Tests weren\u2019t run on a Mac",
      "I haven't run the tests",
      "The tests have not been run",
      "No tests were run",
      "No browser tests were run",
      "2 tests did not pass",
      "Not all tests passed",
      "None of the tests passed",
      "One case is untested",
      "Failed: 0.5 of them",
    ])
      expect(testsToTell(line), line).toEqual([line]);
  });
  it("takes a good result for one, however it is put", () => {
    for (const line of [
      "None of the tests failed",
      "The tests did not fail",
      "The tests didn't fail",
      "No checks were skipped",
      "0 of the tests failed",
      "All tests passed",
      "Everything was tested, and every check passed",
    ])
      expect(testsToTell(line), line).toEqual([]);
  });
  it("says nothing when none did", () => {
    expect(
      testsToTell(
        "124 passed, 0 failed",
        "No tests failed. None were skipped.",
        "Failed: 0, skipped: 0",
      ),
    ).toEqual([]);
    expect(testsToTell("124 passed, 0 failed, 1 skipped")).toHaveLength(1);
  });
  it("tells one line once, and cuts a long one", () => {
    expect(testsToTell("1 failed", "1 failed")).toEqual(["1 failed"]);
    expect(testsToTell(`failed ${"x".repeat(400)}`)[0]).toHaveLength(200);
  });
});

describe("which of a few comes next", () => {
  it("is the one after, else the one before, else none", () => {
    expect(nearIn(["a", "b", "c"], 1)).toBe("c");
    expect(nearIn(["a", "b", "c"], 2)).toBe("b");
    expect(nearIn(["a"], 0)).toBeUndefined();
    expect(nearIn(["a"], -1)).toBeUndefined();
  });
  it("passes over what was answered with it", () => {
    const but =
      (...gone: string[]) =>
      (one: string) =>
        !gone.includes(one);
    expect(nearIn(["a", "b", "c", "d"], 1, but("b", "c"))).toBe("d");
    expect(nearIn(["a", "b", "c", "d"], 2, but("b", "c", "d"))).toBe("a");
    expect(nearIn(["a", "b"], 0, but("a", "b"))).toBeUndefined();
  });
});
