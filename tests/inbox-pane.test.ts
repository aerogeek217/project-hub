import { describe, expect, it } from "vitest";
import type { InboxRow } from "../packages/core/inboxPage";
import { nearIn, stepsOf, stopWords, testsToTell } from "../packages/core/inboxPane";

const row = (pane: InboxRow["opens"]["pane"], stops: boolean, who: string | null = "Builder") =>
  ({ opens: { pane }, stops, who }) as InboxRow;

describe("what the end of the answer bar says (B126, W22)", () => {
  it("names who stands still, and never says so of an agent that goes on", () => {
    expect(stopWords(row("decide", true))).toEqual({
      text: "Builder is stopped until you answer",
      wait: true,
    });
    expect(stopWords(row("approve", true, null)).text).toBe("An agent is stopped until you answer");
    expect(stopWords(row("plan", true)).text).toBe("Builder can't start until you answer");
    expect(stopWords(row("session", true)).text).toBe(
      "This session is stopped until you answer it",
    );
    for (const pane of ["verify", "review", "entry", "handoff"] as const)
      expect(stopWords(row(pane, true)).text).toBe("Other work waits for this");
    for (const pane of ["decide", "plan", "verify", "entry", "discuss", "spot"] as const)
      expect(stopWords(row(pane, false))).toEqual({
        text: "Nobody is stopped by this",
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
});
