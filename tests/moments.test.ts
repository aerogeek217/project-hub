import { expect, test } from "vitest";
import { ownersNow } from "../packages/core/coordinatorPage";
import { nextMoment } from "../packages/core/moments";
import { workspace } from "../packages/core/work";
import { CoordinatorDesk } from "./fixtures/coordinator-desk";

/* What the clock alone ends, and what is kept of a project until then (B138, B141). */

const noon = new Date(2026, 11, 22, 12);
const at = (minutes: number) => +noon + minutes * 60_000;
const desk = () => {
  const d = new CoordinatorDesk(noon);
  d.who({ Planner: true });
  return { d, ...d.checkout() };
};

test("the next thing that ends is the work session or a claim, whichever comes first", () => {
  const { d, redesign, loose } = desk();
  expect(nextMoment([d.p], +noon)).toBeUndefined();
  d.leave([redesign], -60, 120);
  expect(nextMoment([d.p, d.other.p], +noon)).toBe(at(60));
  d.act({ type: "claim", id: loose, worker: { kind: "Agent", name: "Scout" } }, -10, "Scout");
  const until = Date.parse(workspace(d.p).items.get(loose)?.lease?.until ?? "");
  expect(nextMoment([d.other.p, d.p], +noon)).toBe(until);
  expect(nextMoment([d.p], until)).toBe(at(60));
  expect(nextMoment([d.p], at(60))).toBeUndefined();
});

test("whom finished work waits for is worked out again once something ends or somebody goes silent", () => {
  const { d, redesign, ids } = desk();
  d.leave([redesign], -60, 120);
  const [sent = ""] = ids;
  d.send(sent, "Builder", -5);
  const { p } = d;
  const heard = [{ name: "Planner", sessions: [] }];
  const theirs = (now: number, there = heard) =>
    ownersNow([p], { standard: undefined, there, now }).map(({ item, waits }) => [
      item.id,
      waits.kind,
    ]);
  expect(theirs(+noon)).toEqual([]);
  expect(theirs(at(59))).toEqual([]);
  // The same project, and nobody wrote anything.
  expect(theirs(at(60))).toEqual([[sent, "ended"]]);
  expect(theirs(at(59))).toEqual([]);
  expect(theirs(at(59), [])).toEqual([[sent, "silent"]]);
  expect(theirs(at(59))).toEqual([]);
  // While it is the same nothing is worked out again.
  const rows = () => ownersNow([p], { standard: undefined, there: heard, now: at(61) });
  expect(rows()[0]).toBe(rows()[0]);
});
