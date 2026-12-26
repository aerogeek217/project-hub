import { expect, test } from "vitest";
import { packageMost } from "../packages/contracts/levels";
import type { ReviewSetting, WorkInput } from "../packages/contracts/work";
import { packageWrong } from "../packages/core/levels";
import {
  beforeStart,
  checksIn,
  findWork,
  goalsFrom,
  openWords,
  pickableShown,
  pickables,
  usualLead,
  workName,
} from "../packages/core/sessionStart";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import { asBuilder, bench, issue } from "./fixtures/requirements";

/* What the owner picks and reads before a work session starts (B138). */
const epic = (title: string, more: object = {}) => issue(title, { kind: "Epic", ...more });
type Bench = ReturnType<typeof bench>;
const keys = (b: Bench, query: string, picked: string[] = []) =>
  findWork(pickables(b.state.p), query, picked).rows.map(({ item }) => item.title);

test("only work with something of the owner's still to do is there to pick", () => {
  const b = bench();
  const full = b.act(epic("Checkout redesign"));
  const inner = b.act(epic("Payment", { parent: full }));
  b.act(epic("Empty"));
  const [done = "", open = "", deep = ""] = [full, full, inner].map((parent, i) =>
    b.act(issue(`Piece ${i}`, { parent })),
  );
  b.move(done, { stage: "Done" });
  // What nobody has taken in yet isn't planned work.
  b.act({ ...issue("An idea"), suggest: true } as WorkInput, asBuilder);
  b.move(open, { stage: "Doing", worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  const step = { kind: "Subtask", parent: open };
  b.act(issue("A step of its own", step), asBuilder);
  const all = pickables(b.state.p);
  expect(all.map(({ item, open }) => [item.title, open])).toEqual([
    ["Checkout redesign", 2],
    ["Payment", 1],
    ["Piece 1", 1],
    ["Piece 2", 1],
  ]);
  // Hub takes each of them, and nothing else.
  const { items } = workspace(b.state.p);
  for (const item of items.values()) {
    const ok = !packageWrong(b.state.p, { level: "delegated", items: [item.id] }, items);
    expect([item.title, ok]).toEqual([item.title, all.some((one) => one.item.id === item.id)]);
  }
  expect(deep).toBeTruthy();
  expect([openWords(1), openWords(2)]).toEqual(["1 open issue", "2 open issues"]);
});

test("part of a name or a number finds work, epics first", () => {
  const b = bench();
  const [first = ""] = [b.act(issue("Checkout button is slow"))];
  const redesign = b.act(epic("Checkout redesign"));
  b.act(issue("Shorten the form", { parent: redesign }));
  for (let n = 4; n <= 13; n++) b.act(issue(`Step ${n}`));
  expect(keys(b, "")).toEqual(["Checkout redesign"]);
  expect(keys(b, "check")).toEqual(["Checkout redesign", "Checkout button is slow"]);
  expect(keys(b, "  SLOW check ")).toEqual(["Checkout button is slow"]);
  // A number is that one first, then those it is a part of.
  expect(keys(b, "1")).toEqual([
    "Checkout button is slow",
    "Step 10",
    "Step 11",
    "Step 12",
    "Step 13",
  ]);
  for (const typed of ["ps-2", "PS-2", "#2", "2"])
    expect(keys(b, typed)[0]).toBe("Checkout redesign");
  expect(keys(b, "nothing")).toEqual([]);
  // What is picked isn't offered twice, and the list says how many more there are.
  expect(keys(b, "check", [first])).toEqual(["Checkout redesign"]);
  const { rows, more } = findWork(pickables(b.state.p), "step", []);
  expect([rows.length, more]).toEqual([pickableShown, 10 - pickableShown]);
  const plain = bench();
  plain.act(issue("Alone"));
  expect(keys(plain, "")).toEqual(["Alone"]);
});

test("the work goes by its name, or by how many issues there are, and gives the goals", () => {
  const b = bench();
  const ids = Array.from({ length: packageMost }, (_, i) => b.act(issue(`Piece ${i}`)));
  const { p } = b.state;
  expect(workName(p, ids.slice(0, 1))).toBe("Piece 0");
  expect(workName(p, ids.slice(0, 3))).toBe("3 issues");
  expect(goalsFrom(p, ids.slice(0, 2))).toEqual(["Piece 0", "Piece 1"]);
  expect(goalsFrom(p, ids)).toEqual(["Finish these 20 issues"]);
  expect(checksIn({ level: "delegated", coordinator: "Planner" })).toBe(
    "Delegated: Planner reviews finished work.",
  );
  expect(checksIn({ level: "checkpoints", coordinator: "Planner" })).toBe(
    "Checkpoints: Planner looks at finished work first and closes small things. You review the rest.",
  );
  expect(checksIn({ level: "hands-on", coordinator: "Planner" })).toBe(
    "Hands-on: you review everything.",
  );
});

test("the usual coordinator is the one chosen before, or the only one there can be", () => {
  const b = bench();
  const [work = ""] = [b.act(issue("Piece"))];
  const all = ["Builder", "Planner", "Scout"];
  const usual = (standard?: ReviewSetting, leads = all, there?: string[]) =>
    usualLead(
      b.state.p,
      standard,
      leads,
      there?.map((name) => ({ name, sessions: [] })),
    );
  expect(usual()).toBeUndefined();
  expect(usual(undefined, ["Scout"])).toBe("Scout");
  expect(usual(undefined, all, ["Scout"])).toBe("Scout");
  expect(usual(undefined, all, ["Scout", "Builder"])).toBeUndefined();
  const start = {
    ...{ type: "start", objectives: ["Ship it"], timeZone: "Europe/Berlin" },
    ...{ coordinator: { kind: "Agent", name: "Builder" }, length: { type: "minutes", minutes: 9 } },
    package: { level: "delegated", items: [work] },
  } as const;
  const id = b.act({ type: "session", action: start } as never);
  b.act({ type: "session", action: { type: "finish", id } } as never);
  expect(usual()).toBe("Builder");
  // What holds for every project comes before the last session, and one that is gone is passed over.
  expect(usual({ level: "delegated", coordinator: "Scout" })).toBe("Scout");
  expect(usual({ level: "delegated", coordinator: "Gone" })).toBe("Builder");
  b.act({ type: "level", level: null, coordinator: "Planner" });
  expect(usual({ level: "delegated", coordinator: "Scout" })).toBe("Planner");
});

test("the start says what still comes to the owner, and what it changes for work they check", () => {
  const b = bench();
  const area = b.act(epic("Checkout redesign"));
  const ids = Array.from({ length: 6 }, (_, i) => b.act(issue(`Piece ${i}`, { parent: area })));
  const [one = "", two = "", ...more] = ids;
  const says = (level: "hands-on" | "checkpoints" | "delegated", lead?: string, picked = [area]) =>
    beforeStart(b.state.p, picked, { level, lead }, goesBy());
  const asks = "Questions from agents, and anything that needs your permission";
  const rest = "Work with a problem somebody reported, new ideas and new requirements";
  expect(says("delegated", "Planner")).toEqual({
    yours: [
      asks,
      "What Planner did itself or leaves to you",
      "Finished work, if Hub hasn't heard from Planner for 4 hours",
      rest,
    ],
  });
  expect(says("delegated").yours).toContain("What your coordinator did itself or leaves to you");
  expect(says("checkpoints", "Planner").yours[0]).toBe(
    "Finished work once Planner has looked at it, except small things it closes",
  );
  // The owner's own marks, by number: all of a few, and how many more.
  for (const id of [one, two]) b.act({ type: "ownerCheck", id, on: true });
  expect(says("delegated", "Planner").yours.at(-1)).toBe(
    "PS-2 and PS-3, marked “Require my review”",
  );
  for (const id of more) b.act({ type: "ownerCheck", id, on: true });
  expect(says("delegated", "Planner").yours.at(-1)).toBe(
    "PS-2, PS-3, PS-4 and 3 more, marked “Require my review”",
  );
  expect(says("delegated", "Planner", [one]).yours.at(-1)).toContain("PS-2, marked");
  b.deliver(two);
  expect(says("delegated", "Planner").yours.at(-1)).toBe("1 issue already waiting for your review");
  // An epic they check all of: the session wins for as long as it runs.
  b.act({ type: "level", level: "hands-on", capability: area });
  expect(says("delegated", "Planner").changes).toBe(
    "You review everything in Checkout redesign now. Until this session ends, Planner reviews finished work, and agents start without a plan.",
  );
  expect(says("checkpoints", "Planner", [one]).changes).toContain(
    "Planner looks at finished work first, and agents start without a plan.",
  );
  expect(says("hands-on", "Planner")).toEqual({
    yours: ["A plan before an agent starts on an issue", "Everything they finish", asks],
  });
  b.act({ type: "level", level: null, capability: area });
  b.act({ type: "level", level: "hands-on" });
  expect(says("delegated", "Planner").changes).toContain(
    "You review everything in this project now.",
  );
});
