import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Requirement } from "../packages/contracts/requirements";
import type { Item, ReviewSetting, WorkInput } from "../packages/contracts/work";
import { fieldsOf } from "../packages/core/control";
import { levelOf } from "../packages/core/levels";
import { openOn } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { type As, bench, owner, refusal } from "./fixtures/requirements";

/*
 * Random writes by agents and the owner under every level, from fixed seeds, on
 * synthetic projects in memory (B63). Whatever comes in whatever order, no level lets an
 * agent past the owner. What holds is worked out here from the history and the default
 * alone, by the rules as SECURITY puts them, and shares no code with levels.ts.
 */

/** mulberry32: small, and the same on every system. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  return { chance, pick };
}

/** Strictest first, so that a higher place is a looser one. */
const strict = ["hands-on", "checkpoints", "delegated"] as const;
/** What the history says, read from the start: each item, whose it is and how much the owner checks it. */
function told(p: Project, standard: ReviewSetting | undefined) {
  const items = new Map<string, Item>();
  const byAgent = new Set<string>();
  const set = new Map<string, string | null>();
  const needs = new Map<string, Requirement>();
  /** The work each request was about. */
  const about = new Map<string, string>();
  /** Who claimed an item last, and who sent it to review last. */
  const did = new Map<string, Record<string, string | undefined>>();
  for (const { work: w, actor, agent } of p.history) {
    if (w?.type === "level") set.set(w.capability ?? "project", w.level);
    else if (w?.type === "requirement") needs.set(w.requirement.id, w.requirement);
    if (!w || !("item" in w)) continue;
    const { item } = w;
    items.set(item.id, item);
    if (w.type === "create" && (actor === "Agent" || item.creator?.kind === "Agent"))
      byAgent.add(item.id);
    if (w.raise) about.set(w.raise.id, item.id);
    if (w.type === "claim" || w.type === "review")
      did.set(item.id, { ...did.get(item.id), [w.type]: agent });
  }
  const working = (id: string | null) => {
    const kind = id ? items.get(id)?.kind : undefined;
    return kind === "Issue" || kind === "Subtask";
  };
  /** A step an agent made for work, which no level is about. */
  const step = (i: Item) =>
    i.kind === "Subtask" &&
    byAgent.has(i.id) &&
    !i.ownerCheck &&
    !i.suggestion &&
    working(i.parent);
  /** Up from the item, the first level somebody set. */
  const level = (id: string | null, hops = 0): number => {
    const item = id && hops <= items.size ? items.get(id) : undefined;
    const said = set.get(item ? item.id : "project");
    if (said) return strict.indexOf(said as (typeof strict)[number]);
    return item ? level(item.parent, hops + 1) : strict.indexOf(standard?.level ?? "checkpoints");
  };
  const all = [...items.values()];
  const serving = (need: string) =>
    all.filter(
      (i) =>
        i.cites?.includes(need) &&
        working(i.id) &&
        !step(i) &&
        (!i.suggestion || i.suggestion === "accepted"),
    );
  return {
    items,
    step,
    level,
    /** The names of whoever did an item's work. */
    workers: (i: Item) => [i.worker?.name, ...Object.values(did.get(i.id) ?? {})],
    /** The work a bug was found in. */
    failed: (bug: Item) => items.get(about.get(bug.found ?? "") ?? ""),
    /** What the owner asked for, with all its work Done. */
    finished: [...needs.values()]
      .filter((r) => r.for === "user" && r.state === "accepted" && serving(r.id).length)
      .filter((r) => serving(r.id).every((i) => i.stage === "Done"))
      .map((r) => r.id),
  };
}

const seeds = 60;
const steps = 120;
const agents: As[] = [
  { client: "g/one", agent: "Builder" },
  { client: "c/one", agent: "Coordinator" },
  { client: "d/one", agent: "Third" },
];
/** One random write, as an action and who makes it. Many are refused, which is part of the point. */
function anyWrite(b: ReturnType<typeof bench>, { chance, pick }: ReturnType<typeof dice>) {
  const { p } = b.state;
  const items = [...workspace(p).items.values()];
  const groups = items.filter((i) => i.kind === "Epic" || i.kind === "Milestone");
  const epics = items.filter((i) => i.kind === "Epic");
  const open = items.filter((i) => i.stage !== "Done" && !groups.includes(i));
  // Mostly open work, and often a bug a check found or work that waits to be checked.
  const fixes = open.filter((i) => i.found);
  const waiting = open.filter((i) => i.stage === "Review");
  const some = [fixes, waiting, open].find((list) => list.length && chance(0.4));
  const item = pick(some ?? (open.length && chance(0.7) ? open : items));
  const { id } = item;
  const by = chance(0.3) ? owner : pick(agents);
  const { agent } = by;
  const now = fieldsOf(item);
  const holder = agents.find((a) => a.client === item.lease?.client);
  const request = pick(openOn(p, id))?.id;
  const stage = pick(["To do", "Doing", "Review", "Done"] as const);
  const said = pick([{}, { note: "Tried it" }, { note: "Tried it" }, { note: "\u200b" }]);
  const named = request && chance(0.5) ? { request } : {};
  const worker = { kind: "Agent", name: agent ?? "Builder" };
  const parent = pick([null, ...epics.map((i) => i.id), ...items.map((i) => i.id)]);
  const area = chance(0.7) ? { capability: pick(epics).id } : {};
  const level = pick([...strict, ...strict, null]);
  const moves = [
    { type: "edit", id, fields: { ...now, parent } },
    { type: "edit", id, fields: { ...now, parent, stage: "Done" } },
    ...epics.map((e) => ({
      type: "edit",
      id: e.id,
      fields: { ...fieldsOf(e), parent: pick([null, ...epics.map((i) => i.id)]) },
    })),
  ];
  const actions: object[] = [
    { type: "claim", id, worker },
    {
      type: "review",
      id,
      note: "Ready",
      release: chance(0.8),
      ...(chance(0.1) ? { concerns: ["security"] } : {}),
    },
    { type: "close", id, ...said, ...named },
    { type: "return", id, note: "Again", ...named },
    { type: "edit", id, fields: { ...now, stage } },
    { type: "edit", id, fields: { ...now, stage: "Done" } },
    ...moves,
    { type: "level", level, ...area },
    { type: "create", fields: { kind: "Issue", title: "Work", parent: pick(epics).id, stage } },
    { type: "create", fields: { kind: "Epic", title: "Group", parent: pick([null, parent]) } },
    { type: "create", fields: { kind: "Issue", title: "Finding" }, suggest: true },
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id } },
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id } },
    { type: "accept", id },
    { type: "dismiss", id },
    { type: "answer", id, request: request ?? id, outcome: "approved" },
    { type: "ownerCheck", id, on: !item.ownerCheck },
  ];
  // What usually comes next: agents claim, deliver and close each other's work, or move it
  // about, and the owner fails checks and changes how much they check.
  const bug = { id: crypto.randomUUID(), title: "Bug" };
  const usual: object[] = agent
    ? item.stage === "Review"
      ? [{ type: "close", id, note: "Tried it" }, actions[2] as object]
      : chance(0.25)
        ? moves
        : [actions[item.lease ? 1 : 0] as object]
    : [
        { type: "level", level, ...area },
        ...(request && item.stage === "Review"
          ? [{ type: "return", id, note: "No", request, bug }]
          : []),
        { type: "close", id, ...(request ? { request } : {}) },
      ];
  const doing = chance(0.55);
  // Work somebody holds goes on mostly by them.
  const write = holder && agent && doing && chance(0.7) ? holder : by;
  return { action: pick(doing ? usual : actions) as WorkInput, by: write };
}

test("whatever comes in whatever order, no level lets an agent past the owner", () => {
  const seen = { agent: 0, owner: 0, stricter: 0, defaults: 0, sent: 0 };
  /** What agents finished of the owner's, by level: others' work, and bugs by their own review. */
  const closed = [0, 0, 0];
  const bugs = [0, 0, 0];
  /** Why agents' writes were refused, with every item called one. */
  const refusals: string[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const b = bench();
    const roll = dice(seed);
    const make = (kind: string, title: string, parent: string | null, extra: object = {}) =>
      b.act({ type: "create", fields: { kind, title, parent }, ...extra } as WorkInput);
    const areas = ["Audio", "Video"].map((title) => make("Epic", title, null));
    const nested = make("Epic", "Filter", areas[0] as string);
    const need = b.need("Stay in tune");
    for (const parent of [...areas, nested, null]) make("Issue", "Work", parent);
    make("Issue", "Tune it", nested, { cites: [need] });
    let was = told(b.state.p, b.state.standard);
    for (let step = 0; step < steps; step++) {
      const before = b.state.p;
      if (roll.chance(0.04)) {
        // The owner changes the default for every project. No project is written to.
        const level = roll.pick([undefined, ...strict]);
        b.state.standard = level && { level };
        was = told(before, b.state.standard);
        seen.defaults++;
      }
      const { action, by } = anyWrite(b, roll);
      const where = `seed ${seed}, step ${step}, ${by.agent ?? "Owner"}: ${JSON.stringify(action)}`;
      try {
        b.act(action, by);
      } catch {
        // Sent again from here, a refused write is refused in the same words and changes nothing.
        const { reason, why = reason ?? "conflict" } = refusal(() => b.act(action, by));
        expect(b.state.p, where).toBe(before);
        if (by.agent) refusals.push(why.replace(/PS-[0-9]+/, "one"));
        continue;
      }
      const after = b.state.p;
      const now = told(after, b.state.standard);
      if (by.agent) {
        seen.agent++;
        for (const { work: w } of after.history.slice(before.history.length)) {
          // Only the owner sets a level.
          expect(w?.type, where).not.toBe("level");
          if (!w || !("item" in w)) continue;
          const { item } = w;
          const { id } = item;
          const had = was.items.get(id);
          const mine = had ? was.step(had) : now.step(item);
          /** The strictest it was judged at: where it was, and where the write put it. */
          const level = Math.min(had ? was.level(id) : now.level(id), now.level(id));
          // In Hands-on no agent adds to the owner's work, takes any in or puts any away.
          const adds =
            !had || (was.step(had) && !now.step(item) && item.suggestion !== "dismissed");
          if (now.level(id) === 0 && adds && !now.step(item))
            expect(item.suggestion, where).toBe("open");
          if (level === 0 && had && !mine) expect(item.suggestion, where).toBe(had.suggestion);
          const failed = item.found ? now.failed(item) : undefined;
          const waits = !!failed && failed.stage !== "Done" && failed.suggestion !== "dismissed";
          // In Hands-on a fix nobody else would show the owner comes to them by itself.
          if (level === 0 && failed && !waits && w.type === "review" && !mine) {
            expect(item.stage, where).toBe("Review");
            seen.sent++;
          }
          if (item.stage !== "Done" || had?.stage === "Done" || mine) continue;
          // An agent finished the owner's work: never what the owner marked.
          expect(item.ownerCheck ?? had?.ownerCheck, where).toBeUndefined();
          if (failed && w.type === "review") {
            // A bug a check found, by its own review: in Hands-on only before that check comes again.
            if (level === 0) expect(waits, where).toBe(true);
            bugs[level] = (bugs[level] ?? 0) + 1;
            continue;
          }
          // Never in Hands-on, and never by whoever did it.
          expect(level, where).toBeGreaterThan(0);
          expect(had ? was.workers(had) : [], where).not.toContain(by.agent);
          expect(w.unchecked, where).toBe(true);
          // In Delegated it says what was checked.
          if (was.level(id) === 2 && item.kind !== "Epic" && item.kind !== "Milestone")
            expect([w.type, w.note], where).toEqual(["close", "Tried it"]);
          closed[level] = (closed[level] ?? 0) + 1;
        }
        // Whatever it wrote finishes nothing the owner asked for, and leaves none of the owner's
        // work where they check less.
        const more = now.finished.filter((id) => !was.finished.includes(id));
        expect(more, where).toEqual([]);
        for (const [id, item] of was.items) {
          if (was.step(item)) continue;
          expect(now.level(id), `${where}, ${id}`).toBeLessThanOrEqual(was.level(id));
          if (now.level(id) < was.level(id)) seen.stricter++;
        }
      } else seen.owner++;
      was = now;
      // Read from the start again, the history gives the same levels, which are the ones above.
      const items = workspace(after).items;
      const again = { ...after, id: crypto.randomUUID() };
      for (const [id, item] of items)
        for (const p of step % 5 ? [after] : [after, again])
          expect(levelOf(p, item, items, b.state.standard).level, `${where}, ${id}`).toBe(
            strict[now.level(id)],
          );
    }
  }
  // The writes above came to what they are here to try, and not only to refusals.
  const least = { agent: 1500, owner: 600, stricter: 30, defaults: 150, sent: 1 };
  for (const [what, times] of Object.entries(least))
    expect(seen[what as keyof typeof seen], what).toBeGreaterThanOrEqual(times);
  expect(closed[0]).toBe(0);
  for (const [i, times] of [0, 30, 20].entries())
    expect(closed[i], `closed ${strict[i]}`).toBeGreaterThanOrEqual(times);
  for (const [i, times] of [8, 6, 5].entries())
    expect(bugs[i], `bugs ${strict[i]}`).toBeGreaterThanOrEqual(times);
  const words = {
    "This would put one where the owner checks less.": 20,
    "Only the owner sets how much they check.": 50,
    "The owner checks everything here themselves": 100,
    "Only the owner takes in or puts away work here.": 15,
    "Only the owner adds work here.": 30,
    "Say in note what you checked": 3,
    "Close this with close and a note": 2,
    "The owner wants to check this item themselves.": 40,
    "This may be the last piece of PS-R1": 40,
    "Work can't be closed by the agent that did it.": 60,
  };
  for (const [start, times] of Object.entries(words))
    expect(refusals.filter((why) => why.startsWith(start)).length, start).toBeGreaterThanOrEqual(
      times,
    );
}, 60_000);
