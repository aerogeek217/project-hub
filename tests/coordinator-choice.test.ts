import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import { type ReviewLevel, type ReviewSetting, reviewLevels } from "../packages/contracts/work";
import {
  type Chosen,
  changesIn,
  chosenIn,
  defaultLine,
  itemLine,
  leadChoices,
  leadCounts,
  leadIn,
  leadsAll,
  leadWords,
  levelRefusal,
  movedWords,
  ownSettings,
  rebased,
  sameChosen,
  sameLead,
  saveDefault,
  saveLevels,
  setIn,
  waitingLine,
  waitLine,
} from "../packages/core/levelPage";
import { levelOf, levelsIn } from "../packages/core/levels";
import { Sends } from "../packages/core/sends";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import { asBuilder, bench, issue, now } from "./fixtures/requirements";
import { RequirementDesk } from "./fixtures/requirements-desk";

/* The one agent the owner names under "Who approves finished work?" (B138, W25): words, and how it is saved. */
const none: Chosen = { own: null, areas: {} };
const planner = "Planner";
const apart = (title: string) => `\u2068${title}\u2069`;
const setting = (level: ReviewLevel, coordinator?: string): ReviewSetting => ({
  level,
  ...(coordinator ? { coordinator } : {}),
});

test("the choice names every agent with full access, and the chosen one also when it is gone", () => {
  expect(leadChoices(undefined, undefined)).toEqual([]);
  expect(leadChoices(["Scout", "Builder"], undefined)).toEqual(["Builder", "Scout"]);
  expect(leadChoices(["Scout"], planner)).toEqual(["Planner", "Scout"]);
  expect(leadChoices(["Scout", planner], planner)).toEqual(["Planner", "Scout"]);
  expect(sameLead(undefined)).toBe("Same as my other projects (any agent)");
  expect(sameLead(setting("delegated", planner))).toBe("Same as my other projects (Planner)");
  // Nobody is called gone before Hub knows who is there.
  const only = "Planner can also publish this project.";
  expect(leadWords(undefined, [])).toBeUndefined();
  expect(leadWords(planner, undefined, "this project")).toBe(only);
  expect(leadWords(planner, [{ name: planner, sessions: [] }], "this project")).toBe(only);
  // It only says that where it is so.
  expect(leadWords(planner, undefined)).toBeUndefined();
  // In Settings the choice is for all of them.
  expect(leadWords(planner, undefined, "your projects")).toBe(
    "Planner can also publish your projects.",
  );
  const gone = "Planner isn't connected, so finished work comes to you.";
  expect(leadWords(planner, [])).toBe(gone);
  expect(leadWords(planner, [{ name: "planner", sessions: [] }])).toBe(gone);
});

test("it only shows where agents may finish something", () => {
  const audio = crypto.randomUUID();
  expect(leadCounts(none, undefined)).toBe(true);
  expect(leadCounts(none, setting("hands-on"))).toBe(false);
  expect(leadCounts({ own: "hands-on", areas: {} }, setting("delegated"))).toBe(false);
  expect(leadCounts({ own: "hands-on", areas: { [audio]: "delegated" } }, undefined)).toBe(true);
});

test("one agent leads all of a project only where it approves all finished work", () => {
  const [audio, standard] = [crypto.randomUUID(), setting("delegated", planner)];
  expect(leadsAll(none, standard, undefined)).toBe(planner);
  expect(leadsAll(none, setting("delegated"), undefined)).toBeUndefined();
  for (const level of ["checkpoints", "hands-on"] as const) {
    expect(leadsAll(none, setting(level, planner), undefined)).toBeUndefined();
    expect(leadsAll({ own: level, areas: {} }, standard, undefined)).toBeUndefined();
    expect(leadsAll({ own: null, areas: { [audio]: level } }, standard, undefined)).toBeUndefined();
    expect(leadsAll(none, standard, { level, coordinator: planner })).toBeUndefined();
    // An epic that an agent approves doesn't make up for the rest.
    expect(
      leadsAll({ own: level, areas: { [audio]: "delegated" } }, standard, undefined),
    ).toBeUndefined();
  }
  expect(leadsAll({ own: null, areas: { [audio]: "delegated" } }, standard, undefined)).toBe(
    planner,
  );
  // Neither does the work session of another agent.
  const session = { level: "delegated", coordinator: "Scout" } as const;
  expect(leadsAll(none, standard, session)).toBeUndefined();
  expect(leadsAll(none, standard, { ...session, coordinator: planner })).toBe(planner);
});

/** A page that saves how much the owner checks, with a store that answers by the rules of every write. */
function page() {
  const d = new RequirementDesk(now);
  const [audio = "", power = ""] = ["Audio", "Power"].map((t) => d.issue(t, { kind: "Epic" }));
  const sends = new Sends(d.p, {
    submit: async (p, action, requestId) =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => d.p,
    show: () => {},
    words: levelRefusal,
  });
  const save = (was: Chosen, next: Chosen, standard?: ReviewSetting) =>
    saveLevels(d.p, was, next, standard, (writing, still) => sends.send(writing, still));
  return { d, audio, power, save };
}

test("a project's coordinator is saved with its level, and taken away again", async () => {
  const { d, save } = page();
  const led: Chosen = { own: "delegated", areas: {}, coordinator: planner };
  expect(await save(none, led)).toEqual({ ok: true, base: led });
  expect(d.sent).toEqual([{ type: "level", level: "delegated", coordinator: planner }]);
  expect(chosenIn(d.p)).toEqual(led);
  // The level alone leaves the coordinator as it is, and the other way round.
  expect(await save(led, { ...led, own: "checkpoints" })).toMatchObject({ ok: true });
  expect(d.sent.at(-1)).toEqual({ type: "level", level: "checkpoints" });
  const [is] = [chosenIn(d.p)];
  expect(is).toEqual({ own: "checkpoints", areas: {}, coordinator: planner });
  expect(await save(is, leadIn(is, undefined))).toMatchObject({ ok: true });
  expect(d.sent.at(-1)).toEqual({ type: "level", level: "checkpoints", coordinator: null });
  expect(levelsIn(d.p).coordinator).toBeUndefined();
  // One of its own without a level of its own.
  const only: Chosen = { own: null, areas: {}, coordinator: "Scout" };
  expect(await save(chosenIn(d.p), only)).toMatchObject({ ok: true });
  expect(chosenIn(d.p)).toEqual(only);
  expect(ownSettings([d.p])).toMatchObject([{ text: `the agent is ${apart("Scout")}` }]);
});

test("what another window named meanwhile is said, and never overwritten unseen", async () => {
  const { d, audio, save } = page();
  const led: Chosen = { own: "delegated", areas: {}, coordinator: planner };
  d.act({ type: "level", level: null, coordinator: "Scout" }, 1);
  const saved = await save(none, led);
  expect(saved).toMatchObject({ ok: false, base: none });
  expect(levelsIn(d.p).coordinator).toBe("Scout");
  const is = chosenIn(d.p);
  expect(movedWords(d.p, none, is)).toBe(
    `This changed while you had it open. ${apart("Scout")} is the agent for it now.`,
  );
  expect(movedWords(d.p, is, none)).toContain(
    "The agent is the same as in your other projects now.",
  );
  // What the owner chose goes on top of it, and what they left alone stays as it is there.
  expect(rebased(none, led, is)).toEqual(led);
  expect(rebased(none, setIn(none, audio, "hands-on"), is)).toEqual({
    ...{ own: null, areas: { [audio]: "hands-on" } },
    coordinator: "Scout",
  });
  expect(sameChosen(none, is)).toBe(false);
});

test("no step of a save lets an agent close what it may close neither before nor after", () => {
  const b = bench();
  const [audio = "", power = ""] = ["Audio", "Power"].map((t) => b.act(issue(t, { kind: "Epic" })));
  const parents = [audio, power, undefined];
  const ids = parents.map((parent, i) => b.act(issue(`Piece ${i}`, parent ? { parent } : {})));
  const { p } = b.state;
  const last = p.history.at(-1);
  if (!last) throw Error("No history");
  const names = [undefined, planner, "Scout"];
  const agents = [planner, "Scout", "Builder"];
  /** How far each agent may go with each piece, by the rule every write follows. */
  const known = new Map<string, number[]>();
  const reach = (c: Chosen, s: ReviewSetting) => {
    const key = JSON.stringify([c.own, c.areas[audio], c.areas[power], c.coordinator, s]);
    const had = known.get(key);
    if (had) return had;
    const sets = [
      { level: c.own, ...(c.coordinator ? { coordinator: c.coordinator } : {}) },
      ...Object.entries(c.areas).map(([capability, level]) => ({ level, capability })),
    ].map((set) => ({
      ...last,
      actor: "Owner" as const,
      work: { type: "level" as const, ...set },
    }));
    const as: Project = { ...p, id: crypto.randomUUID(), history: [...p.history, ...sets] };
    const { items } = workspace(as);
    const all = ids.flatMap((id) => {
      const item = items.get(id);
      if (!item) throw Error("No work");
      const { level, coordinator } = levelOf(as, item, items, goesBy(s));
      return agents.map((name) =>
        coordinator === undefined || coordinator === name ? reviewLevels.indexOf(level) : 0,
      );
    });
    known.set(key, all);
    return all;
  };
  const options = [null, ...reviewLevels];
  const states: Chosen[] = names.flatMap((name) =>
    options.flatMap((own) =>
      options.flatMap((a) =>
        [null, "hands-on" as const, "delegated" as const].map((e) =>
          leadIn(setIn(setIn({ own, areas: {} }, audio, a), power, e), name),
        ),
      ),
    ),
  );
  let steps = 0;
  for (const s of [setting("checkpoints"), setting("delegated", "Scout")])
    for (const was of states)
      for (const next of states) {
        const lead = [was, next].map((c) => c.coordinator ?? s.coordinator);
        let at = was;
        for (const change of changesIn(p, was, next, s)) {
          at = setIn(at, change.area, change.level);
          if (change.coordinator !== undefined) at = leadIn(at, change.coordinator ?? undefined);
          steps++;
          // From one name to another there's no order that keeps to this in every part: see below.
          if (lead[0] && lead[1] && lead[0] !== lead[1]) continue;
          const [before, after] = [reach(was, s), reach(next, s)];
          reach(at, s).forEach((far, i) => {
            if (far > Math.max(before[i] ?? 0, after[i] ?? 0))
              throw Error(JSON.stringify({ i, s, was, next, at }));
          });
        }
        expect(sameChosen(at, next)).toBe(true);
      }
  expect(steps).toBeGreaterThan(20_000);
});

test("what a choice means for work that waits names the agent, and not what it did itself", () => {
  const b = bench();
  b.state.coordinator = true;
  b.act({ type: "level", level: "delegated" });
  const [mine = "", other = ""] = ["Tune the filter", "Fit the jack"].map((t) => b.act(issue(t)));
  for (const [id, as] of [
    [mine, { client: "p/one", agent: planner, full: true }],
    [other, asBuilder],
  ] as const)
    b.deliver(id, as);
  const line = (own: ReviewLevel) =>
    waitingLine(b.state.p, { own, areas: {}, coordinator: planner }, undefined, now);
  expect(line("checkpoints")).toBe("1 finished issue is in your Inbox too now.");
  expect(line("hands-on")).toContain("2 finished issues are in your Inbox too now.");
  const was = setting("checkpoints");
  expect(defaultLine([b.state.p], setting("delegated"), "checkpoints", 0, planner)).toBeUndefined();
  b.act({ type: "level", level: null });
  expect(defaultLine([b.state.p], setting("delegated"), was.level, 0, planner)).toBe(
    "1 finished issue is in your Inbox too now.",
  );
});

test("an issue, its row and its page name the agent that checks it", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated", coordinator: planner });
  const id = b.act(issue("Tune the filter"));
  const says = () => {
    const { p } = b.state;
    const { items } = workspace(p);
    return itemLine(p, b.item(id), items, goesBy());
  };
  expect(says()).toBe("Planner may finish this.");
  b.act({ type: "level", level: "checkpoints" });
  expect(says()).toBe("Planner may finish this if it's small.");
  b.act({ type: "level", level: "delegated" });
  b.state.there = [{ name: planner, sessions: [] }];
  b.deliver(id, asBuilder);
  const { p } = b.state;
  expect(waitLine(p, b.item(id), undefined, goesBy())).toBe("Waiting for Planner to review it");
});

test("the default names one for every project, and another window's is shown first", async () => {
  let stored: Preferences = defaults();
  const desk = {
    read: async () => stored,
    write: async (p: Preferences) => {
      stored = p;
      return p;
    },
  };
  expect(await saveDefault(desk, undefined, "delegated", planner)).toMatchObject({ ok: true });
  expect(stored.review).toEqual({ level: "delegated", coordinator: planner });
  // A level alone leaves the coordinator as it was, and another window's is never overwritten.
  expect(await saveDefault(desk, stored.review, "checkpoints")).toMatchObject({ ok: true });
  expect(stored.review).toEqual({ level: "checkpoints", coordinator: planner });
  const refused = await saveDefault(desk, { level: "checkpoints" }, "checkpoints", "Scout");
  expect(refused).toMatchObject({
    ok: false,
    text: "Nothing was saved. This changed to “Planner” in another window while you had it open. Save again to change it to “Scout”.",
  });
  expect(stored.review).toEqual({ level: "checkpoints", coordinator: planner });
  expect(await saveDefault(desk, stored.review, "checkpoints", null)).toMatchObject({ ok: true });
  expect(stored.review).toEqual({ level: "checkpoints" });
});
