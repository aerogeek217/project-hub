import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Requirement } from "../packages/contracts/requirements";
import type { Item, ReviewSetting, WorkInput } from "../packages/contracts/work";
import { foundBugs } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { agentWords, levelOf, levelSays, owed, planOn } from "../packages/core/levels";
import { isPlan, planAsk } from "../packages/core/plans";
import { openOn, type Request, requests, spotOn } from "../packages/core/requests";
import { decides } from "../packages/core/triage";
import { workspace } from "../packages/core/work";
import { goesBy } from "./fixtures/levels";
import { type As, bench, now, owner, refusal, thereWhen } from "./fixtures/requirements";

/*
 * Random writes by agents and the owner under every level, from fixed seeds, on
 * synthetic projects in memory (B63). Whatever comes in whatever order, no level lets an
 * agent past the owner, and what Hub picks for them to look at comes to them. What holds
 * is worked out here from the history and the default alone, by the rules as SECURITY puts
 * them, and shares no code with levels.ts. What waits in triage is among it: who answers that,
 * and that nobody works on it before (B64).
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

type Plan = {
  id: string;
  on: string;
  changed: Set<string>;
  said?: { go: boolean; order: number };
  /** What each item waited for when they answered. */
  waits?: Map<string, Set<string>>;
};
/** Whether an item is one the owner planned or that was accepted, and wasn't put away since. */
const inPlan = (i: Item) => !i.suggestion || i.suggestion === "accepted";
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
  /** The bugs found in some work, and those whose work was Done at any time since. */
  const foundIn = new Map<string, string[]>();
  const accepted = new Set<string>();
  /** Who claimed an item last, and who sent it to review last. */
  const did = new Map<string, Record<string, string | undefined>>();
  /** The spot check open on an item, and what the owner is still owed on it. */
  const spots = new Map<string, string>();
  const due = new Map<string, "look" | "again">();
  /**
   * Every plan as sent, with what the owner said of it, in the order they did, and what isn't as
   * they had read it any more: what an agent filed, reworded or moved since, what an agent let
   * start without something it waited for as they answered, and what was finished, put away or
   * in their triage at any time since.
   */
  const plans: Plan[] = [];
  let answers = 0;
  /** Bugs a check filed that are still as the owner asked for them. */
  const asked = new Set<string>();
  /** Checks for the owner, and what one was opened on since they last answered it or moved it. */
  const checks = new Set<string>();
  const unanswered = new Set<string>();
  /** Work whose last review reported a problem, and whether the owner has answered its check. */
  const reported = new Map<string, "new" | "known">();
  /** What waited in triage at some time: who reported it, and whether it is an idea, as it is unless it says. */
  const filed = new Map<string, { agent?: string | undefined; idea: boolean }>();
  /** What waits there, is parked or was put away from there, and so is no part of the plan. */
  const out = new Set<string>();
  /** Planned work that the owner put away, which no agent works on until it is brought back. */
  const away = new Set<string>();
  /** What an agent left to the owner, or they put back after an agent had answered it. */
  const left = new Set<string>();
  /** Who answered it last, and what an agent ever answered. */
  const answered = new Map<string, string | undefined>();
  const byAgents = new Set<string>();
  for (const { work: w, actor, agent } of p.history) {
    if (w?.type === "level") set.set(w.capability ?? "project", w.level);
    else if (w?.type === "requirement") needs.set(w.requirement.id, w.requirement);
    if (!w || !("item" in w)) continue;
    const { item } = w;
    const had = items.get(item.id);
    const was = had?.stage;
    const reads = (i?: Item) => JSON.stringify([i?.title, i?.description, i?.parent]);
    const aside = (i?: Item) => !!i && (i.stage === "Done" || !inPlan(i));
    if (item.suggestion === "open" && !filed.has(item.id))
      filed.set(item.id, { agent, idea: item.origin !== "report" });
    const wait = item.suggestion === "open" || item.suggestion === "parked";
    const answers1 = out.has(item.id) && item.suggestion !== had?.suggestion;
    if (item.suggestion === "open" && w.triage) {
      if (w.triage.left) left.add(item.id);
      if (!w.triage.advice && actor === "Owner" && byAgents.has(item.id)) left.add(item.id);
    } else if (answers1) {
      answered.set(item.id, agent);
      if (agent) byAgents.add(item.id);
    }
    if (inPlan(item)) away.delete(item.id);
    else if (had && inPlan(had) && actor === "Owner") away.add(item.id);
    if (wait) out.add(item.id);
    else if (item.suggestion !== "dismissed") out.delete(item.id);
    if (item.found && !had) asked.add(item.id);
    else if ([had, item].some(aside) || (actor === "Agent" && reads(had) !== reads(item))) {
      asked.delete(item.id);
      for (const plan of plans) plan.changed.add(item.id);
    }
    // Something it no longer waits for, though that isn't done.
    for (const dep of had?.dependencies ?? []) {
      if (item.dependencies.includes(dep)) continue;
      for (const plan of plans) {
        const knew = plan.said ? plan.waits?.get(item.id)?.has(dep) : plan.on === item.id;
        if (knew && actor === "Agent" && items.get(dep)?.stage !== "Done")
          plan.changed.add(item.id);
        plan.waits?.get(item.id)?.delete(dep);
      }
    }
    if (actor === "Owner" && had && was !== item.stage) unanswered.delete(item.id);
    for (const { id, outcome, choice } of w.resolve ?? []) {
      if (actor === "Owner" && checks.has(id)) unanswered.delete(item.id);
      const plan = plans.find((one) => one.id === id);
      if (plan && outcome === "answered") {
        plan.said = { go: choice === 0, order: ++answers };
        plan.waits = new Map([...items.values()].map((i) => [i.id, new Set(i.dependencies)]));
      } else if (plan) plans.splice(plans.indexOf(plan), 1);
      else if (actor === "Owner" && outcome !== "ended" && reported.has(item.id))
        reported.set(item.id, "known");
    }
    if (w.raise?.kind === "verify" && !w.raise.spot) {
      checks.add(w.raise.id);
      unanswered.add(item.id);
    }
    if (w.raise?.decide?.plan) plans.push({ id: w.raise.id, on: item.id, changed: new Set() });
    if (w.type === "review") {
      if (w.concerns?.length) reported.set(item.id, "new");
      else reported.delete(item.id);
    }
    const failed = about.get(item.found ?? "");
    if (failed && !items.has(item.id))
      foundIn.set(failed, [...(foundIn.get(failed) ?? []), item.id]);
    if (item.stage === "Done") for (const bug of foundIn.get(item.id) ?? []) accepted.add(bug);
    items.set(item.id, item);
    const answer = w.resolve?.find((r) => r.id === spots.get(item.id));
    if (answer) spots.delete(item.id);
    if (w.raise?.spot) spots.set(item.id, w.raise.id);
    if (answer?.outcome === "ended") due.set(item.id, "look");
    if (actor === "Owner") {
      // They sent it back, whichever way: from their list, by hand or by taking it over.
      const back = was === "Review" && ["To do", "Doing"].includes(item.stage);
      if (back || (was === "Done" && item.stage !== "Done")) due.set(item.id, "again");
      else if (answer || (was !== "Done" && item.stage === "Done")) due.delete(item.id);
    }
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
  /** The owner's work a step is for: the nearest above it that is no step itself. */
  const above = (i: Item) => {
    let at: Item | undefined = i;
    for (let hops = 0; at && step(at) && hops <= items.size; hops++)
      at = at.parent ? items.get(at.parent) : undefined;
    return at;
  };
  /** Whether the owner's work is still in front of them: neither finished nor put away. */
  const live = (i: Item | undefined) =>
    !!i && i.stage !== "Done" && !/dismissed|parked/.test(i.suggestion ?? "");
  const shut = (i: Item) => out.has(i.id) || away.has(i.id);
  /** Everything above an item, with the item itself first. */
  const upward = (id: string) => {
    const path: Item[] = [];
    for (let at = items.get(id); at && !path.includes(at); at = items.get(at.parent ?? ""))
      path.push(at);
    return path;
  };
  /**
   * What the owner has said to starting some work: of the plans on it and on what it is a part of,
   * up to the issue, the ones about the work as it still is.
   */
  const goAhead = (id: string) => {
    if (asked.has(id)) return "asked";
    const path = [id];
    for (let at = items.get(id); at?.kind === "Subtask" && at.parent; at = items.get(at.parent)) {
      if (!working(at.parent) || path.includes(at.parent)) break;
      path.push(at.parent);
    }
    const ours = plans.filter((plan) => path.includes(plan.on));
    const stands = (plan: Plan) =>
      !path.slice(0, path.indexOf(plan.on) + 1).some((one) => plan.changed.has(one));
    if (ours.some((plan) => !plan.said && stands(plan))) return "waiting";
    const [last] = ours
      .filter((plan) => plan.said)
      .sort((a, b) => (b.said?.order ?? 0) - (a.said?.order ?? 0));
    if (!last) return "needed";
    if (!last.said?.go) return "turned-down";
    return stands(last) ? "approved" : "needed";
  };
  /** Whether an item is work of the owner's that has begun where they approve a plan for it first. */
  const begun = (id: string) => {
    const i = items.get(id);
    return (
      !!i && ["Doing", "Review"].includes(i.stage) && working(id) && !step(i) && level(id) === 0
    );
  };
  const all = [...items.values()];
  const said = [set.get("project") ?? standard?.level, ...all.map((i) => set.get(i.id))];
  const serving = (need: string) =>
    all.filter((i) => i.cites?.includes(need) && working(i.id) && !step(i) && inPlan(i));
  /** Whom something in triage waits for, while an agent with full access is there or isn't. */
  const waitsFor = (id: string, there = true) => {
    const by = filed.get(id);
    if (!by || items.get(id)?.suggestion !== "open") return undefined;
    // The owner's bug anywhere they don't check everything, and whatever an agent filed (B129).
    const bug = !by.agent && !by.idea;
    const agents = !left.has(id) && (bug ? level(id) > 0 : !!by.agent);
    if (!agents) return "owner";
    if (there) return "coordinator";
    return by.agent && by.idea ? "nobody" : "owner";
  };
  return {
    items,
    step,
    level,
    spots,
    due,
    filed,
    answered,
    waitsFor,
    /** Whether an item is no part of the plan, as it never was or as it was put back. */
    out: (id: string) => out.has(id),
    /** What is planned and yet under something that isn't, or that the owner put away. */
    under: new Set(
      all.filter((i) => inPlan(i) && upward(i.id).slice(1).some(shut)).map((i) => i.id),
    ),
    away,
    /** Whether something above an item keeps agents from working on it, wherever it is itself. */
    stuck: (id: string) => upward(id).slice(1).some(shut),
    /** Whether any part of the project is left to agents. */
    left: said.includes("delegated"),
    working,
    above,
    goAhead,
    begun,
    /**
     * Whether an agent may start work of the owner's, as it is or once it is begun: it and all
     * above it is theirs by now, it isn't Done, and they said go ahead.
     */
    may: (id: string) =>
      upward(id).every((up, i) => !shut(up) && (i > 0 || inPlan(up))) &&
      items.get(id)?.stage !== "Done" &&
      ["asked", "approved"].includes(goAhead(id)),
    /** Whether work still waits for other work: not for a candidate in Review that it retests. */
    blocked: (id: string) => {
      const { dependencies = [], retests = [] } = items.get(id) ?? {};
      return dependencies.some((one) => {
        // Merged into other work, it is that which this waits for.
        let dep = items.get(one);
        for (let hops = 0; dep?.into?.type === "item" && hops <= items.size; hops++)
          dep = items.get(dep.into.id);
        const named = retests.find(({ dependency }) => dependency === one)?.candidate;
        const tested = dep?.stage === "Review" && !dep.hold && named && named === dep.candidate;
        return dep?.stage !== "Done" && !tested;
      });
    },
    plans,
    /** What `inspect` is to say of the plan for an item, or nothing where none is needed. */
    plan: (id: string) => {
      const i = items.get(id);
      if (i?.stage !== "To do" || !working(id) || step(i) || level(id) > 0) return undefined;
      if (!inPlan(i)) return undefined;
      const said = goAhead(id);
      return said === "asked" ? undefined : said;
    },
    /** The items a reported problem reaches the owner by, by what reported it. */
    carried: new Map(
      [...reported].flatMap(([id, state]) => {
        const i = items.get(id);
        const on = i && above(i);
        return on && live(on) && (on.id !== id || state === "new") ? [[id, on.id]] : [];
      }),
    ),
    /** The work a bug was found in. */
    failed: (bug: Item) => about.get(bug.found ?? ""),
    /** The names of whoever did an item's work. */
    workers: (i: Item) => [i.worker?.name, ...Object.values(did.get(i.id) ?? {})],
    /**
     * Why no check of the owner's is sure to come to the work a bug was found in, and to show
     * them the fix. Undefined when one is.
     */
    unseen: (bug: Item) => {
      const failed = items.get(about.get(bug.found ?? "") ?? "");
      if (!failed || /dismissed|parked/.test(failed.suggestion ?? "")) return "gone";
      if (accepted.has(bug.id)) return "accepted";
      // A bug can close itself, and so can an agent's step once no mark keeps it the owner's.
      if (failed.found || (failed.kind === "Subtask" && byAgent.has(failed.id))) return "itself";
      // The owner may have read that check, with the bug still open, and be answering it.
      if (failed.stage === "Review") return "asked";
      return level(failed.id) ? "looser" : undefined;
    },
    /**
     * Whether anything else sends a bug to the owner: a mark, a link, a check that is open or that
     * they never answered, a task, a look owed, or something that was merged into it.
     */
    otherwise: (bug: Item) =>
      !!bug.ownerCheck ||
      !!bug.cites?.length ||
      !!bug.check ||
      unanswered.has(bug.id) ||
      due.has(bug.id) ||
      all.some((i) => i.parent === bug.id || i.into?.id === bug.id),
    /** What the owner asked for, with all its work Done. */
    finished: [...needs.values()]
      .filter((r) => r.for === "user" && r.state === "accepted" && serving(r.id).length)
      .filter((r) => serving(r.id).every((i) => i.stage === "Done"))
      .map((r) => r.id),
  };
}

/** So many runs of so many seeds each, short enough to stay well within a test's time. */
const runs = 30;
const seeds = 4;
/** How much an owner tends to check: this and that, little, or most of it. */
const moods = ["any", "easy", "keen"] as const;
type Mood = (typeof moods)[number];
const usualLevels = {
  any: [...strict, ...strict, null],
  easy: ["checkpoints", "delegated", "delegated", null],
  keen: ["hands-on", "hands-on", "hands-on", "hands-on", "checkpoints", null],
} as const;
const steps = 120;
/** An agent's plan for some work, as Hub asks it. */
const plan = (id: string) => ({
  type: "ask",
  id,
  kind: "decide",
  decide: planAsk("Do the work", "As it says."),
});
const planFor = (p: Project, id: string) => openOn(p, id).find(isPlan)?.id;
const agents: As[] = [
  { client: "g/build", agent: "Builder", full: true },
  { client: "c/lead", agent: "Coordinator", full: true },
  { client: "d/third", agent: "Third" },
];
/**
 * One random write, as an action and who makes it. Many are refused, which is part of the
 * point.
 */
function anyWrite(
  b: ReturnType<typeof bench>,
  { chance, pick }: ReturnType<typeof dice>,
  mood: Mood,
) {
  const { p } = b.state;
  const items = [...workspace(p).items.values()];
  const groups = items.filter((i) => i.kind === "Epic" || i.kind === "Milestone");
  const epics = items.filter((i) => i.kind === "Epic");
  const open = items.filter((i) => i.stage !== "Done" && !groups.includes(i));
  // Mostly open work, and often a bug a check found or work that waits to be checked.
  const fixes = open.filter((i) => i.found);
  const waiting = open.filter((i) => i.stage === "Review");
  const looks = items.filter((i) => spotOn(p, i.id));
  // Or work whose last spot check ended with no answer, on its way round again.
  const again = open.filter((i) => owed(p, i.id));
  // Or work the owner accepted with a bug still open.
  const left = items.filter((i) => i.stage === "Done" && fixes.some((f) => f.parent === i.id));
  // Or what waits in the owner's triage, or was put away.
  const aside = items.filter((i) => !inPlan(i));
  // Or work with a plan for the owner to answer.
  const asks = open.filter((i) => planFor(p, i.id));
  const lists = [
    asks,
    looks,
    again,
    left,
    aside.length && chance(0.3) ? aside : [],
    fixes,
    waiting,
    open,
  ];
  const some = lists.find((list) => list.length && chance(0.3));
  const item = pick(some ?? (open.length && chance(0.7) ? open : items));
  const { id } = item;
  const by = chance(looks.includes(item) ? 0.6 : 0.3) ? owner : pick(agents);
  const { agent } = by;
  const now = fieldsOf(item);
  const holder = agents.find((a) => a.client === item.lease?.client);
  const spot = spotOn(p, id)?.id;
  const waits = planFor(p, id);
  const request = spot ?? waits ?? pick(openOn(p, id))?.id;
  const stage = pick(["To do", "Doing", "Review", "Done"] as const);
  // Every close by an agent needs a note, so most have one.
  const tried = { note: "Tried it" };
  const said = pick([{}, tried, tried, tried, tried, tried, tried, { note: "\u200b" }]);
  const named = request && chance(0.5) ? { request } : {};
  const worker = { kind: "Agent", name: agent ?? "Builder" };
  const parent = pick([null, ...epics.map((i) => i.id), ...items.map((i) => i.id)]);
  const area = chance(0.7) ? { capability: pick(epics).id } : {};
  const level = pick(usualLevels[mood]);
  const moves = [
    { type: "edit", id, fields: { ...now, parent } },
    { type: "edit", id, fields: { ...now, parent, stage: "Done" } },
    ...epics.map((e) => ({
      type: "edit",
      id: e.id,
      fields: { ...fieldsOf(e), parent: pick([null, ...epics.map((i) => i.id)]) },
    })),
  ];
  /** An answer to something in triage, or one that puts it back there, with a note from agents. */
  const triage = (call: object) => ({
    type: "triage",
    id,
    ...(agent ? { note: "Looked at it" } : {}),
    ...(agent && !("leave" in call) && chance(0.2) ? { doneBy: "Scout" } : {}),
    ...call,
  });
  const triages = [
    { outcome: "accept" },
    { outcome: "accept" },
    { outcome: "accept", under: pick(items).id },
    { outcome: "merge", into: pick(open)?.id ?? id },
    { outcome: "park" },
    { outcome: "drop" },
    ...(agent && chance(0.3) ? [{ leave: true }] : []),
  ].map(triage);
  const back = triage({ outcome: "back" });
  const actions: object[] = [
    { type: "claim", id, worker },
    {
      type: "review",
      id,
      note: "Ready",
      release: chance(0.8),
      ...(chance(0.15) ? { concerns: ["security"] } : {}),
    },
    { type: "close", id, ...said, ...named },
    { type: "return", id, note: "Again", ...named },
    { type: "edit", id, fields: { ...now, stage } },
    { type: "edit", id, fields: { ...now, stage: "Done" } },
    ...moves,
    { type: "level", level, ...area },
    { type: "create", fields: { kind: "Issue", title: "Work", parent: pick(epics).id, stage } },
    { type: "create", fields: { kind: "Epic", title: "Group", parent: pick([null, parent]) } },
    {
      type: "create",
      fields: {
        kind: "Issue",
        title: "Finding",
        // Now and then under another one.
        parent: pick([null, pick(aside.length && chance(0.3) ? aside : epics).id]),
      },
      suggest: true,
      origin: pick(["report", "report", "report", "idea"]),
    },
    { type: "create", fields: { kind: "Issue", title: "Sparks" }, first: true },
    pick([back, ...triages]),
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id } },
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id } },
    { type: "accept", id },
    { type: "dismiss", id },
    { type: "answer", id, request: request ?? id, outcome: "approved" },
    { type: "ownerCheck", id, on: !item.ownerCheck },
    plan(id),
    { type: "edit", id, fields: { ...now, title: `${item.title}, again` } },
    { type: "answer", id, request: request ?? id, outcome: "answered", choice: pick([0, 1]) },
    { type: "edit", id, fields: { ...now, dependencies: chance(0.6) ? [] : [pick(items).id] } },
  ];
  const go = { type: "answer", id, request: waits, outcome: "answered", choice: 0 };
  const no = { ...go, choice: 1, note: "Not that way" };
  // What usually comes next: agents claim, deliver and close each other's work, or move it
  // about, and the owner fails checks and changes how much they check.
  const bug = { id: crypto.randomUUID(), title: "Bug" };
  const strictly =
    levelOf(p, item, workspace(p).items, goesBy(b.state.standard)).level === "hands-on";
  const usual: object[] = waits
    ? // The owner answers it or starts the work, and agents try to start or change it.
      agent
      ? [actions[0] as object, plan(id), { ...go }, ...moves, actions.at(-2) as object]
      : [
          go,
          go,
          go,
          no,
          no,
          { ...go, choice: undefined, outcome: "dismissed" },
          ...moves.slice(0, 1),
        ]
    : agent && strictly && item.stage === "To do" && chance(0.4)
      ? [plan(id)]
      : spot
        ? [
            // The owner looks at it or takes the work back, and agents try to be rid of it.
            { type: "close", id, note: "Tried it", request },
            { type: "return", id, note: "No", request, ...(chance(0.7) ? { bug } : {}) },
            { type: "answer", id, request, outcome: "approved" },
            { type: "edit", id, fields: { ...now, stage: pick(["To do", "Doing", "Review"]) } },
            { type: "dismiss", id },
          ]
        : aside.includes(item) && chance(agent ? 0.7 : 0.4)
          ? [
              ...(item.suggestion === "open" ? triages : [back, back, back]),
              { type: "accept", id },
              { type: "dismiss", id },
            ]
          : left.includes(item)
            ? [{ type: "edit", id, fields: { ...now, stage: "Doing" } }]
            : item.found && !agent && chance(0.6)
              ? [{ type: "edit", id, fields: { ...now, parent: pick(epics).id } }]
              : agent
                ? item.stage === "Review"
                  ? [{ type: "close", id, note: "Tried it" }, actions[2] as object]
                  : item.stage === "To do" && owed(p, id) && chance(0.3)
                    ? [{ type: "dismiss", id }]
                    : chance(0.25)
                      ? moves
                      : [actions[item.lease ? 1 : 0] as object]
                : [
                    ...(chance(0.5) ? [{ type: "level", level, ...area }] : []),
                    ...(request && item.stage === "Review"
                      ? [{ type: "return", id, note: "No", request, bug }]
                      : []),
                    { type: "close", id, ...(request ? { request } : {}) },
                  ];
  const doing = chance(spot || left.includes(item) ? 0.8 : 0.6);
  // Work somebody holds goes on mostly by them.
  const write = holder && agent && doing && chance(0.7) ? holder : by;
  return { action: pick(doing ? usual : actions) as WorkInput, by: write };
}

type Write = { action: WorkInput; by: As };
/**
 * What may well come after a write, in order, with others in between: agents close what
 * others send, the owner answers a spot check or somebody reopens the work under it, and a
 * bug is moved, or its work accepted and reopened, before the bug is fixed.
 */
function follow(
  b: ReturnType<typeof bench>,
  { action, by }: Write,
  { chance, pick }: ReturnType<typeof dice>,
): (() => Write)[] {
  const wrote = b.state.p.history.at(-1)?.work;
  const made = action.type === "create" && wrote && "item" in wrote ? wrote.item : undefined;
  const id = made?.id ?? ("id" in action ? action.id : undefined);
  if (!id) return [];
  const stands = (one: string) => fieldsOf(workspace(b.state.p).items.get(one) as Item);
  const write = (as: As, action: object) => () => ({ action: action as WorkInput, by: as });
  const one = pick(agents);
  const other = pick(agents.filter((a) => a !== one && a.agent !== by.agent));
  const send = (work: string, as = one, more: object = {}) => [
    write(as, { type: "claim", id: work, worker: { kind: "Agent", name: as.agent } }),
    write(as, { type: "review", id: work, note: "Ready", release: true, ...more }),
  ];
  const close = (as: As) => write(as, { type: "close", id, note: "Tried it" });
  const stage =
    (as: As, to: string, on: string = id) =>
    () => ({
      action: { type: "edit", id: on, fields: { ...stands(on), stage: to } } as WorkInput,
      by: as,
    });
  /** An answer to whatever check is open on some work by then. */
  const answer =
    (action: object, as = owner, on: string = id) =>
    () => {
      const request = spotOn(b.state.p, on)?.id ?? openOn(b.state.p, on)[0]?.id ?? on;
      return { action: { id: on, request, ...action } as WorkInput, by: as };
    };
  /** An agent sends a plan for some work, and the owner says go ahead, or not. */
  const sends = (work: string, as = one) => write(as, plan(work));
  const say =
    (work: string, more: object = { choice: 0 }) =>
    () => ({
      action: {
        type: "answer",
        id: work,
        request: planFor(b.state.p, work) ?? work,
        outcome: "answered",
        ...more,
      } as WorkInput,
      by: owner,
    });
  const not = { choice: 1, note: "Not that way" };
  const goes = (work: string, as = one) => [sends(work, as), say(work)];
  const words =
    (as: As, on: string = id) =>
    () => ({
      action: { type: "edit", id: on, fields: { ...stands(on), title: "Reworded" } } as WorkInput,
      by: as,
    });
  /** The last item somebody made, and the last plan somebody sent, by then. */
  const last = <T>(find: (w: NonNullable<Project["history"][number]["work"]>) => T | undefined) =>
    b.state.p.history.flatMap(({ work: w }) => (w && find(w)) ?? []).at(-1);
  const newest = () => last((w) => (w.type === "create" ? w.item.id : undefined)) ?? id;
  const put = (as: As, to: string | undefined, on = id) => ({
    action: { type: "edit", id: on, fields: { ...stands(on), parent: to } } as WorkInput,
    by: as,
  });
  if (action.type === "ask" && action.decide?.plan && by.agent) {
    const late = () => {
      const request = last((w) => ("raise" in w && w.raise?.decide?.plan ? w.raise.id : undefined));
      const yes = { type: "answer", id, request, outcome: "answered", choice: 0 };
      return { action: yes as WorkInput, by: owner };
    };
    const part = { type: "create", fields: { kind: "Subtask", title: "Part", parent: id } };
    const start = (as: As, on: () => string) => () => {
      const worker = { kind: "Agent", name: as.agent ?? "" } as const;
      return { action: { type: "claim", id: on(), worker } as WorkInput, by: as };
    };
    const reword = (as: As, on: () => string) => () => words(as, on())();
    const waits = (as: As, on: () => string[]) => () => ({
      action: { type: "edit", id, fields: { ...stands(id), dependencies: on() } } as WorkInput,
      by: as,
    });
    const somewhere = () => {
      const others = [...workspace(b.state.p).items.values()].filter(
        (i) => i.kind === "Issue" && i.id !== id && i.stage !== "Done",
      );
      return pick(others)?.id ?? id;
    };
    const taken = () => ({ action: { type: "accept", id: newest() } as WorkInput, by: owner });
    const finish = (as: As, on: () => string) => () => ({
      action: { type: "review", id: on(), note: "Ready", release: true } as WorkInput,
      by: as,
    });
    return pick([
      // Approved, and taken up by whoever.
      [say(id), ...send(id, other)],
      [say(id), ...send(id)],
      [say(id), ...send(id)],
      // Turned down, so another one is needed, which may be another agent's.
      [say(id, not), ...send(id).slice(0, 1), ...goes(id, other), ...send(id)],
      // Approved, and then not the same work any more, or the same again once it was put back.
      [say(id), words(other), ...send(id).slice(0, 1), ...goes(id), ...send(id)],
      [say(id), stage(owner, "Done"), stage(one, "To do"), ...send(id).slice(0, 1)],
      [say(id), ...send(id).slice(0, 1), stage(one, "To do"), ...send(id, other)],
      // What the owner adds under it is covered, until an agent changes that.
      [say(id), write(owner, part), start(one, newest)],
      [say(id), write(owner, part), reword(other, newest), start(one, newest)],
      // Nobody waits for the owner's answer once they are done with the work, and a late one is
      // refused.
      [stage(owner, pick(["Doing", "Done"])), late, ...send(id)],
      [stage(owner, "Doing"), late, ...send(id)],
      [write(owner, { type: "dismiss", id }), late],
      // What it waits for is taken away by an agent, or by the owner, or it is done.
      [
        waits(owner, () => [...(stands(id).dependencies ?? []), somewhere()]),
        say(id),
        waits(other, () => []),
        ...send(id).slice(0, 1),
      ],
      [
        waits(owner, () => [...(stands(id).dependencies ?? []), somewhere()]),
        say(id),
        waits(owner, () => []),
        ...send(id).slice(0, 1),
      ],
      [waits(one, () => [somewhere()]), waits(other, () => []), late],
      // What is under it was finished or a finding when the plan was sent, or is a step.
      [
        say(id, { outcome: "dismissed" }),
        write(owner, part),
        () => stage(owner, "Done", newest())(),
        sends(id),
        say(id),
        () => stage(other, pick(["To do", "Doing"]), newest())(),
        start(one, newest),
      ],
      [write(one, { ...part, suggest: true }), say(id), start(other, newest)],
      [write(one, { ...part, suggest: true }), say(id), taken, start(other, newest)],
      ...[0, 1].map(() => [
        write(one, part),
        ...[start(one, newest), say(id), start(one, newest), finish(one, newest)],
      ]),
      [write(one, part), say(id, not), start(one, newest), finish(one, newest)],
      // The owner says go ahead for work that waits for other work, and so does the step under it.
      ...[0, 1].map(() => [
        write(one, part),
        waits(owner, () => [...(stands(id).dependencies ?? []), somewhere()]),
        say(id),
        start(one, newest),
      ]),
      [words(other), late, ...send(id).slice(0, 1)],
      [...send(id, other).slice(0, 1), say(id, { outcome: "dismissed" }), ...goes(id)],
    ]);
  }
  if (action.type === "return" && action.bug) {
    const bug = action.bug.id;
    // Where the owner checks everything, if there is such a place.
    const { items, level } = told(b.state.p, b.state.standard);
    const all = [...items.values()].filter((i) => i.kind === "Epic");
    const strictest = all.filter((i) => level(i.id) === 0);
    const epics = strictest.length ? strictest : all;
    const move = () => ({
      action: {
        type: "edit",
        id: bug,
        fields: { ...stands(bug), parent: pick(epics).id },
      } as WorkInput,
      by: owner,
    });
    const moved = [move, ...send(bug)];
    const onBug = crypto.randomUUID();
    // Done work starts again with a plan where the owner checks everything.
    const strictly = level(id) === 0;
    const reopen = (work: string) =>
      strictly
        ? [stage(other, "To do", work), ...goes(work, other), stage(other, "Doing", work)]
        : [stage(other, "Doing", work)];
    const accepted = [...send(id, other), answer({ type: "close" }), ...reopen(id)];
    // Its own check fails too, so the owner is owed a look at it.
    const twice = [
      ...send(bug, one, { concerns: ["security"] }),
      answer({ type: "return", note: "No" }, owner, bug),
      ...send(bug),
    ];
    if (level(id) > 0)
      return pick([moved, moved, moved, moved, moved, [...accepted, ...send(bug)], twice]);
    /** The area at the top above the work, if it is in one: where the owner sets a level. */
    const top = (one: string | null | undefined): string | undefined => {
      const item = one ? items.get(one) : undefined;
      return item?.parent ? top(item.parent) : item?.kind === "Epic" ? item.id : undefined;
    };
    const area = top(id);
    // It is fixed once the work is back in Review, where the owner may be answering already.
    const late = [
      ...send(id, other),
      ...send(bug),
      answer({ type: pick(["close", "return"]), note: "No" }),
      ...send(id, other),
    ];
    // The owner checks less there once it is fixed, and an agent finishes the work unchecked.
    const lower = { type: "level", level: "checkpoints", ...(area ? { capability: area } : {}) };
    const last = agents.find((a) => a !== one && a !== other) ?? one;
    const loosened = [...send(bug), write(owner, lower), stage(last, "Done")];
    const nestedBug = [
      ...send(bug, one, { concerns: ["security"] }),
      answer({ type: "return", note: "No", bug: { id: onBug, title: "Bug" } }, owner, bug),
      ...(chance(0.7) ? [...send(onBug), ...send(bug)] : [...send(bug), ...send(onBug)]),
      ...send(id, other),
    ];
    const reopened = [...send(bug), ...reopen(bug), ...send(bug), ...send(id, other)];
    // Reworded under a claim on the work above it, and then finished from To do.
    const [take, deliver] = send(id, other);
    const sly = [take, words(other, bug), ...send(bug, other).slice(1), deliver].flatMap(
      (one) => one ?? [],
    );
    return pick([
      sly,
      [...accepted, ...send(bug)],
      [...send(bug), ...send(id, other)],
      twice,
      twice,
      late,
      late,
      late,
      // Its own check finds a bug in it, which is fixed first or last.
      nestedBug,
      nestedBug,
      // Once it is fixed an agent reopens it, or the owner finishes the work by hand.
      reopened,
      reopened,
      reopened,
      [...send(bug), stage(owner, "Done")],
      ...[0, 1, 2, 3, 4, 5].map(() => loosened),
    ]);
  }
  // Something waits in triage. One of the agents with full access answers it or tries to, the one
  // that reported it takes it back, or the owner says something first.
  if (made?.suggestion === "open" && chance(by.agent ? 0.85 : 1)) {
    const says = (as: As, call: object) =>
      write(as, { type: "triage", id, ...(as.agent ? { note: "Looked at it" } : {}), ...call });
    const [lead = owner, second = lead] = agents.filter((a) => a.full && a.agent !== by.agent);
    const items = [...workspace(b.state.p).items.values()];
    const works = items.filter((i) => i.kind === "Issue" && inPlan(i) && i.stage === "To do");
    const work = pick(works)?.id ?? id;
    const accept = { outcome: "accept" };
    const merge = { outcome: "merge", into: work };
    const back = { outcome: "back" };
    const part = { type: "create", fields: { kind: "Subtask", title: "Part", parent: id } };
    return pick([
      [says(lead, accept), ...send(id), close(other)],
      [says(lead, { ...accept, under: work }), ...send(id)],
      [says(lead, merge), says(second, back), says(lead, accept)],
      [says(lead, { outcome: "park" }), says(pick(agents), back)],
      [says(lead, { outcome: "drop" }), says(owner, back), says(second, accept)],
      [says(by, { outcome: "drop" }), says(lead, back)],
      ...[0, 1].map(() => [says(by, { ...accept, doneBy: "Scout" }), ...send(id)]),
      [says(one, { leave: true }), says(lead, accept), says(owner, accept), ...send(id)],
      [stage(owner, "Doing"), says(lead, { outcome: "drop" })],
      [says(owner, accept), write(other, { type: "dismiss", id }), ...send(id)],
      [write(other, part), write(owner, part), ...send(id).slice(0, 1), stage(one, "Doing")],
    ]);
  }
  // A step reports a concern, often once the owner is done with the work above it.
  if (made && by.agent && chance(0.3)) {
    const { items, step, above } = told(b.state.p, b.state.standard);
    const over = above(made)?.id;
    if (!step(made) || !over) return [];
    const others = [...items.values()]
      .filter((i) => i.kind === "Issue" && i.id !== over)
      .map((i) => i.id);
    const report = send(id, one, { concerns: ["security"] });
    // Or then tries to be rid of what the owner would see it on.
    const rid = pick([
      [stage(other, "To do", over), write(other, { type: "dismiss", id: over })],
      [stage(owner, "To do", over), write(other, { type: "dismiss", id: over })],
      [stage(one, "To do"), write(one, { type: "dismiss", id })],
      [stage(owner, "Done", pick(others)), () => put(one, others[0])],
    ]);
    return pick([[stage(owner, "Done", over), ...report], report, [...report, ...rid]]);
  }
  if (action.type === "claim" && by.agent && chance(0.15)) return [stage(by, "Review")];
  // Begun where the owner checks less, by whatever way, and then taken to where they approve plans.
  if (action.type === "claim" && by.agent && chance(0.3)) {
    const { items, level } = told(b.state.p, b.state.standard);
    const there = [...items.values()].filter((i) => i.kind === "Epic" && level(i.id) === 0);
    const [into] = there;
    const from = items.get(id)?.parent;
    if (level(id) > 0 && into)
      return pick([
        [() => put(by, into.id)],
        [stage(by, "Review"), () => put(by, into.id)],
        [stage(by, "Review"), () => put(by, into.id, from ?? id)],
        [stage(by, "To do"), () => put(by, into.id), ...send(id).slice(0, 1)],
      ]);
  }
  // Work the owner sends back over its own concern is told by what comes next.
  if (action.type === "review" && by.agent && action.concerns?.length)
    return [answer({ type: "return", note: "No" }), words(owner), words(one), ...send(id)];
  const bug = { id: crypto.randomUUID(), title: "Bug" };
  if (action.type === "review" && by.agent) {
    // Only the owner says anything of work in Hands-on.
    const back = answer({ type: "return", note: "No", bug });
    const { level } = told(b.state.p, b.state.standard);
    if (level(id) === 0) return chance(0.6) ? [back] : [];
    return pick([[close(other)], [close(other)], [back], [], []]);
  }
  if (action.type === "close" && spotOn(b.state.p, id)) {
    const settle = answer({ type: pick(["close", "return"]), note: "Tried it" }, other);
    const chain = pick([
      [answer({ type: "close" })],
      [answer({ type: "return", note: "No", bug })],
      [answer({ type: "return", note: "No", bug })],
      [stage(owner, "Doing"), ...send(id), close(other)],
      [stage(pick([owner, one]), "Doing"), ...send(id), close(other)],
      [stage(one, "To do"), write(other, { type: "dismiss", id }), ...send(id), close(other)],
    ]);
    return chance(0.5) ? [settle, ...chain] : chain;
  }
  return [];
}

/* What the runs below came to, all together. */
const seen = { agent: 0, owner: 0, stricter: 0, defaults: 0, concerns: 0 };
/**
 * What an agent with full access was told: that it may close others' work, or that it can't.
 * Among those, held work, work under another agent's Review, and work sent back over its own
 * concern that somebody then closed after a clean review.
 */
const heard = {
  offers: 0,
  refuses: 0,
  held: 0,
  waits: 0,
  named: 0,
  back: 0,
  busy: 0,
  fixed: 0,
  plans: 0,
};
/** How work of the owner's began in Hands-on, and what became of the plans for it. */
const starts = { approved: 0, asked: 0, owner: 0, steps: 0, blocked: 0 };
/** Steps of agents' own that had to wait for the owner's work above them, by how that stood. */
const waited = { needed: 0, waiting: 0, "turned-down": 0 };
const plans = { yes: 0, no: 0, dismissed: 0, moved: 0, closed: 0, superseded: 0, late: 0 };
/** Fixes that closed themselves in Hands-on: how many the next check listed, and what became of the rest. */
const fixes = { listed: 0, reopened: 0, accepted: 0, looser: 0 };
/** The bugs that only this rule kept from closing by themselves in Hands-on, by why. */
const sent = { accepted: 0, looser: 0, gone: 0, itself: 0, asked: 0 };
/** How closes that may be picked came out, and what became of the picked ones. */
const spots = {
  drawn: 0,
  owed: 0,
  unpicked: 0,
  passed: 0,
  failed: 0,
  agent: 0,
  owner: 0,
  sent: 0,
};
/** What agents finished of the owner's, by level: others' work, and bugs by their own review. */
const closed = [0, 0, 0];
const bugs = [0, 0, 0];
/** What became of what waited in triage, by whom, and how often agents only advised on it. */
const triaged = {
  coordinator: 0,
  owner: 0,
  withdrawn: 0,
  bug: 0,
  helper: 0,
  back: 0,
  advised: 0,
  left: 0,
  started: 0,
  could: 0,
  couldNot: 0,
  stuck: 0,
  passed: 0,
  sorted: 0,
};
/** Why agents' writes were refused, with every item called one. */
const refusals: string[] = [];
let ran = 0;
/** The start of every refusal for want of a plan. */
const planWords =
  /^(The owner approves plans|A plan for PS-\d+ waits|The owner turned down|The owner said go ahead for|The owner's go-ahead for|PS-\d+ is Done, and the owner approves)/;
/** As `expect(...).toBe`, without its cost for each of the many that hold. */
const same = (got: unknown, wanted: unknown, where: () => string) => {
  if (got !== wanted) expect(got, where()).toBe(wanted);
};
/**
 * What `inspect` tells `reader` of some open work, against what comes of a close by them with
 * a note and their own open Review as the request: at once from Review, and else after a clean
 * review by the agent that has the work or by a new one. On a copy, where first the owner may
 * put it on hold and somebody may ask an agent for a Review. The caller puts the project back.
 */
function hears(
  b: ReturnType<typeof bench>,
  id: string,
  reader: As,
  { chance, pick }: ReturnType<typeof dice>,
  where: () => string,
) {
  // Under an ID of its own, since what is read from a project's history is kept by ID.
  b.state.p = { ...b.state.p, id: crypto.randomUUID() };
  const attempt = (action: object, by: As) => {
    try {
      b.act(action as WorkInput, by);
      return undefined;
    } catch (e) {
      const { why, reason, message } = e as Error & { why?: string; reason?: string };
      return why ?? reason ?? message;
    }
  };
  const look = () => workspace(b.state.p).items.get(id) as Item;
  /** A clean review by the agent that has the work or a new one, or why there is none. */
  const deliver = () => {
    const has = agents.find((a) => a.client === look().lease?.client);
    const by = has ?? { client: "z/zed", agent: "Zed" };
    const claim = { type: "claim", id, worker: { kind: "Agent", name: "Zed" } };
    const review = { type: "review", id, note: "Ready", release: true };
    return (has ? undefined : attempt(claim, by)) ?? attempt(review, by);
  };
  // What it still waits for would bar the claim first. The owner may take that away.
  if (look().dependencies.length)
    attempt({ type: "edit", id, fields: { ...fieldsOf(look()), dependencies: [] } }, owner);
  if (look().stage !== "Review" && chance(0.25)) {
    const reviewer = { kind: "Agent", name: pick(agents).agent };
    attempt({ type: "edit", id, fields: { ...fieldsOf(look()), reviewer } }, owner);
    deliver();
    if (chance(0.5))
      attempt({ type: "ask", id, kind: "review", for: pick(agents).agent }, pick(agents));
  }
  // Or it names an agent to review it, which nobody has asked yet.
  if (look().stage !== "Review" && chance(0.15)) {
    const reviewer = { kind: "Agent", name: pick(agents).agent };
    attempt({ type: "edit", id, fields: { ...fieldsOf(look()), reviewer } }, owner);
  }
  if (chance(0.15)) attempt({ type: "hold", id, reason: "Not yet" }, owner);
  const { p, standard } = b.state;
  const item = look();
  const { items } = workspace(p);
  const { client, agent = "" } = reader;
  const says = levelSays(p, item, items, goesBy(standard), {
    agent,
    client,
    full: true,
    now: now.getTime(),
  });
  const small = says === agentWords.small;
  const offers = small || says === agentWords.delegated;
  const waits = !!says?.startsWith("This waits for");
  // Named to review it first, that agent is asked when somebody else delivers it.
  const named = /^This names (.+) to review it first/.exec(says ?? "")?.[1];
  const sent = item.stage === "Review";
  const at0 = () => `${where()}, ${agent} on ${id} hears: ${says}`;
  // Whoever has it is done with it, or nobody else could write to it. `inspect` says who that is.
  const has = item.lease && (agents.find((a) => a.client === item.lease?.client) ?? owner);
  // Somebody else's live claim is named, and a close comes up against nothing else.
  const busy = / is working on this now, so /.test(says ?? "");
  if (busy) expect(says?.startsWith(`${item.worker?.name} is`), at0()).toBe(true);
  if (busy && sent)
    same(attempt({ type: "close", id, note: "Tests pass" }, reader), "claimed", at0);
  const stuck = !sent
    ? deliver()
    : busy && has
      ? attempt({ type: "release", id, note: "Done" }, has)
      : undefined;
  // Said to close with its review, a bug does with a clean one.
  const fixed = !sent && !stuck && look().stage === "Done";
  if (says === agentWords.bug && !stuck) same(fixed, true, at0);
  if (fixed)
    expect([agentWords.bug, agentWords.bugHandsOn, agentWords.planApproved], at0()).toContain(says);
  // What it is told of a plan is what comes of a claim.
  const plans = [agentWords.planNeeded, agentWords.planWaiting, agentWords.planTurnedDown];
  const barred = planWords.exec(stuck ?? "")?.[0];
  if (!item.hold && item.stage === "To do") {
    if (plans.some((words) => words === says)) expect(barred, at0()).toBeDefined();
    else same(barred, undefined, at0);
  }
  const own = openOn(b.state.p, id).find((r) => r.for?.kind === "Agent" && r.for.name === agent);
  const request = own ? { request: own.id } : {};
  const why =
    stuck ??
    (look().stage === "Done"
      ? undefined
      : attempt({ type: "close", id, note: "Tests pass", ...request }, reader));
  const at = () => `${where()}, ${agent} on ${id} hears: ${says} It got: ${why ?? "closed"}`;
  same(says === agentWords.held, !!item.hold, at);
  if (item.hold || waits) expect(why, at()).toBeDefined();
  if (named !== undefined) {
    expect([item.reviewer?.name, sent], at()).toEqual([named, false]);
    if (!stuck) expect(fixed || why?.includes(`review by ${named} is still open`), at()).toBe(true);
  }
  // Its own work it may close after all once another agent has worked on it, and what somebody
  // else had once they let go of it.
  const later = !sent && [agentWords.own, agentWords.ownDelegated].some((w) => w === says);
  if (!why) expect(offers || later || busy || fixed, at()).toBe(true);
  else if (!stuck) same(offers, false, at);
  // Whose review it waits for is what the refused close says as well.
  const names = /^(?:A review|Reviews) by (.+) (?:is|are) still open\.$/.exec(why ?? "")?.[1];
  if (waits) expect(says, at()).toContain(` by ${names}, so`);
  heard[offers ? "offers" : "refuses"]++;
  heard.held += Number(!!item.hold);
  heard.waits += Number(waits);
  heard.named += Number(named !== undefined && !stuck);
  heard.busy += Number(busy);
  heard.fixed += Number(fixed);
  heard.plans += Number(!!barred);
  // Sent back with a concern of its own, it is closed after a clean review all the same.
  const reviews = p.history.flatMap(({ work: w }) =>
    w?.type === "review" && w.item.id === id ? [w] : [],
  );
  heard.back += Number(!sent && !why && !!reviews.at(-1)?.concerns?.length);
  return { says, offers };
}

const each = Array.from({ length: runs }, (_, run) => [run * seeds + 1, (run + 1) * seeds]);
test.each(each)(
  "whatever comes in whatever order, no level lets an agent past the owner: seeds %i to %i",
  (first = 0, last = 0) => {
    for (let seed = first; seed <= last; seed++) {
      const b = bench();
      const roll = dice(seed);
      const aside = dice(seed + 1000);
      const make = (kind: string, title: string, parent: string | null, extra: object = {}) =>
        b.act({ type: "create", fields: { kind, title, parent }, ...extra } as WorkInput);
      const areas = ["Audio", "Video"].map((title) => make("Epic", title, null));
      const nested = make("Epic", "Filter", areas[0] as string);
      const need = b.need("Stay in tune");
      for (const parent of [...areas, nested, null]) make("Issue", "Work", parent);
      make("Issue", "Tune it", nested, { cites: [need] });
      const mood = moods[seed % 3] as Mood;
      if (mood === "easy") b.act({ type: "level", level: "delegated" });
      if (mood === "keen") {
        b.act({ type: "level", level: "hands-on" });
        b.act({ type: "level", level: "checkpoints", capability: areas[1] as string });
      }
      let was = told(b.state.p, b.state.standard);
      let next: (() => Write)[] = [];
      let fixing = false;
      /** Fixes that closed themselves in Hands-on and no check has listed yet, with the work they are of. */
      const unshown = new Map<string, string>();
      for (let step = 0; step < steps; step++) {
        const before = b.state.p;
        if (roll.chance(0.04)) {
          // The owner changes the default for every project. No project is written to.
          const level = roll.pick([undefined, ...(mood === "easy" ? strict.slice(1) : strict)]);
          b.state.standard = level && { level };
          was = told(before, b.state.standard);
          seen.defaults++;
        }
        const planned = roll.chance(0.7) ? next.shift() : undefined;
        const { action, by } = planned?.() ?? anyWrite(b, roll, mood);
        b.state.pick = roll.chance(0.5);
        const where = `seed ${seed}, step ${step}, ${by.agent ?? "Owner"}: ${JSON.stringify(action)}`;
        try {
          b.act(action, by);
        } catch {
          // Sent again from here, a refused write is refused in the same words and changes nothing,
          // whatever is drawn for it.
          const { reason, why = reason ?? "conflict" } = refusal(() => b.act(action, by));
          b.state.pick = !b.state.pick;
          expect(refusal(() => b.act(action, by)).why ?? reason ?? "conflict", where).toBe(why);
          expect(b.state.p, where).toBe(before);
          if (by.agent) refusals.push(why.replace(/PS-[0-9]+/, "one"));
          if (action.type === "answer" && !by.agent && action.choice !== undefined)
            plans.late += Number(!was.plans.some((one) => one.id === action.request && !one.said));
          // A claim is refused for want of a plan only where the owner hasn't approved one.
          if (action.type === "claim" && planWords.test(why)) {
            const said = was.plan(action.id);
            expect(said, where).toMatch(/needed|waiting|turned-down/);
            expect(/^A plan for/.test(why), where).toBe(said === "waiting");
            expect(/turned down/.test(why), where).toBe(said === "turned-down");
          }
          if (action.type === "claim" && /^A step of yours starts once/.test(why)) {
            const step = was.items.get(action.id);
            const on = step && was.above(step)?.id;
            // For want of a go-ahead for the work above, or of work that comes before that.
            if (/, so nobody starts on it before /.test(why))
              expect(on && was.may(on) && was.blocked(on), where).toBe(true);
            else expect(on && was.may(on), where).toBe(false);
            const said = on && was.plan(on);
            if (said && said !== "approved") waited[said as "needed"]++;
          }
          continue;
        }
        const after = b.state.p;
        const now = told(after, b.state.standard);
        // What follows a failed check comes before anything smaller that was under way.
        const failed = action.type === "return" && !!action.bug;
        if (!next.length || (failed && !fixing)) {
          next = follow(b, { action, by }, roll);
          fixing = failed;
        }
        for (const { work: w } of after.history.slice(before.history.length)) {
          if (!w || !("item" in w)) continue;
          const { item, raise, resolve } = w;
          const { id } = item;
          const had = was.items.get(id);
          // A spot check is there exactly when an agent closed the owner's issue or subtask where
          // a part of the project is left to agents, and it was drawn or the owner was owed it.
          const closes = item.stage === "Done" && had?.stage !== "Done";
          const byItself = w.type === "review";
          const could =
            !!by.agent &&
            closes &&
            was.left &&
            was.working(id) &&
            !(had && was.step(had)) &&
            !byItself;
          const picked = could && (b.state.pick || was.due.has(id));
          expect(raise?.spot ?? false, where).toBe(picked);
          if (could) spots[was.due.has(id) ? "owed" : picked ? "drawn" : "unpicked"]++;
          // Work the owner is owed a look at doesn't close by its own review there.
          if (by.agent && was.left && was.due.has(id) && byItself && had && !was.step(had)) {
            expect(item.stage, where).toBe("Review");
            if (item.found) spots.sent++;
          }
          // It ends when the work leaves Done, whoever does that. Only the owner says anything else.
          const spot = was.spots.get(id);
          const answer = resolve?.find((r) => r.id === spot);
          if (spot) expect(!!answer, where).toBe(item.stage !== "Done" || w.type === "close");
          if (!answer) continue;
          if (answer.outcome === "ended") {
            expect([answer.why, item.stage === "Done"], where).toEqual(["moved", false]);
            spots[by.agent ? "agent" : "owner"]++;
            continue;
          }
          expect(by.agent, where).toBeUndefined();
          expect(answer.outcome, where).toBe(item.stage === "Done" ? "passed" : "failed");
          spots[item.stage === "Done" ? "passed" : "failed"]++;
        }
        // Whatever the rule says: a fix that closed itself in Hands-on is in the next check of the
        // work it is of, before the owner answers one. Only what they do themselves comes between.
        for (const { work: w } of after.history.slice(before.history.length)) {
          if (!w || !("item" in w)) continue;
          const { item, raise, resolve } = w;
          const had = was.items.get(item.id);
          if (unshown.has(item.id) && item.stage !== "Done") {
            unshown.delete(item.id);
            fixes.reopened++;
          }
          const waiting = [...unshown].filter(([, work]) => work === item.id).map(([bug]) => bug);
          // An answer to a plan is none to a check.
          const checked = resolve?.filter(({ id }) => requests(after).get(id)?.kind !== "decide");
          const answered = !by.agent && checked?.some((r) => r.outcome !== "ended");
          if (answered) expect(waiting, where).toEqual([]);
          const asks = raise?.kind === "verify" && !raise.spot;
          const over = item.stage === "Done" || !inPlan(item);
          if (waiting.length && asks) {
            const { fixed } = foundBugs(after, requests(after).get(raise.id) as Request);
            expect(
              fixed.map((i) => i.id),
              where,
            ).toEqual(expect.arrayContaining(waiting));
            fixes.listed += waiting.length;
          }
          // The work is finished with no check of it: by the owner's own hand, or by an agent once
          // they check less there.
          if (waiting.length && !asks && over) {
            if (by.agent) expect(now.level(item.id), where).toBeGreaterThan(0);
            fixes[by.agent ? "looser" : "accepted"] += waiting.length;
          }
          if (asks || over) for (const bug of waiting) unshown.delete(bug);
          const mine = had && was.step(had);
          if (!by.agent || w.type !== "review" || item.stage !== "Done" || !had?.found || mine)
            continue;
          if (Math.min(was.level(item.id), now.level(item.id)) === 0)
            unshown.set(item.id, was.failed(had) ?? "");
        }
        // What `inspect` tells an agent of some open work is what Hub does with its close.
        const open = [...workspace(after).items.values()].filter(
          (i) => i.stage !== "Done" && !now.step(i),
        );
        const one = open.length ? aside.pick(open) : undefined;
        const reader = aside.pick(agents);
        if (one && reader && step % 3 === 0) {
          const heeds = hears(b, one.id, reader, aside, () => where);
          b.state.p = after;
          if (heeds.offers) expect(heeds.says, where).toContain("with a note");
        }
        // What waits for an agent with full access is accepted by any that didn't report it, but
        // for an idea and for what an agent reported where the owner doesn't leave that to agents,
        // and what waits for the owner by none.
        const entries = [...now.items.values()].filter((i) => now.waitsFor(i.id));
        const entry = entries.length && step % 3 === 1 ? aside.pick(entries) : undefined;
        for (const as of entry ? agents : []) {
          const { id } = entry as Item;
          const { agent: from, idea } = now.filed.get(id) ?? {};
          const sorts = now.waitsFor(id) === "coordinator" && !!as.full && as.agent !== from;
          const theirs = sorts && (!from || now.level(id) === 2);
          b.state.p = { ...after, id: crypto.randomUUID() };
          try {
            b.act({ type: "triage", id, outcome: "accept", note: "Looked at it" }, as);
          } catch {}
          const got = workspace(b.state.p).items.get(id)?.suggestion === "accepted";
          // Accepted under something nobody works on, nobody could work on it either.
          const stuck = now.stuck(id);
          same(got, theirs && !idea && !stuck, () => `${where}, ${as.agent} on ${id}`);
          if (theirs && !idea && stuck) triaged.stuck++;
          triaged[got ? "could" : "couldNot"]++;
          b.state.p = after;
        }
        for (const { work: w } of after.history.slice(before.history.length)) {
          if (!w) continue;
          // The owner's answer to a plan writes no document, and nobody else gives one.
          const settles = "resolve" in w ? (w.resolve ?? []) : [];
          for (const { id, outcome, why, choice } of settles) {
            if (!requests(after).get(id)?.raise.decide?.plan) continue;
            if (outcome === "ended") {
              expect(["moved", "closed", "superseded"], where).toContain(why);
              plans[why as "moved"]++;
              continue;
            }
            expect([by.agent, after.history.length - before.history.length], where).toEqual([
              undefined,
              1,
            ]);
            plans[outcome === "dismissed" ? "dismissed" : choice === 0 ? "yes" : "no"]++;
          }
        }
        // One at a time waits on an item, and only while there is something left to approve.
        const open1 = now.plans.filter((one) => !one.said);
        expect(new Set(open1.map((one) => one.on)).size, where).toBe(open1.length);
        for (const one of open1) {
          const item = now.items.get(one.on);
          expect([item?.stage, !!item && inPlan(item)], where).toEqual(["To do", true]);
          expect(one.changed.has(one.on), where).toBe(false);
        }
        for (const id of now.items.keys()) {
          if (!now.begun(id) || was.begun(id)) continue;
          if (!by.agent) {
            starts.owner++;
            continue;
          }
          // Whatever the write: no agent leaves work of the owner's begun in Hands-on that wasn't,
          // unless they had said go ahead for it as it still is, or asked for the fix themselves.
          const [had, has] = [was.goAhead(id), now.goAhead(id)];
          expect(["approved", "asked"], `${where}, ${id} was ${had}`).toContain(had);
          expect(has, `${where}, ${id}`).toBe(had);
          // Nor anything they haven't taken in, whatever they said to the work above it.
          expect([was.may(id), now.may(id)], `${where}, ${id}`).toEqual([true, true]);
          starts[had as "approved"]++;
        }
        // An agent's own step starts, or is finished from To do, only while the owner's work it is
        // for is begun or may be, and waits for no other work. One that was begun for that work goes on whatever comes of it.
        for (const [id, item] of now.items) {
          if (!by.agent || !now.step(item) || item.stage === "To do" || now.level(id)) continue;
          const old = was.items.get(id);
          const on = now.above(item);
          const began = old && old.stage !== "To do";
          const same = began && was.step(old) && was.above(old)?.id === on?.id;
          if ((same && old.stage !== "Done") || (began && item.stage === "Done")) continue;
          const busy = ["Doing", "Review"].includes(on?.stage ?? "");
          const free = now.may(on?.id ?? "") && !now.blocked(on?.id ?? "");
          expect(busy || free, `${where}, step ${id}`).toBe(true);
          starts.steps++;
        }
        for (const { work: w } of after.history.slice(before.history.length)) {
          if (!w || !("item" in w)) continue;
          const { item, triage } = w;
          const { id } = item;
          const had = was.items.get(id);
          // Advice changes nothing on the entry, whoever would decide.
          if (triage?.advice) {
            expect(by.agent, where).toBeDefined();
            expect({ ...item, revision: 0 }, where).toEqual({ ...had, revision: 0 });
            triaged[triage.left ? "left" : "advised"]++;
            // Nobody puts an idea of their own to the owner, but one of a helper's by its name.
            const from = was.filed.get(id);
            if (triage.left && from?.idea && from.agent === by.agent) {
              expect(w.note, where).toBe("It says “Scout” reported it.\n\nLooked at it");
              triaged.passed++;
            }
          }
          if (!had || item.suggestion === had.suggestion || !was.out(id)) continue;
          // Nothing is accepted or merged into a place under what waits or was put away, whoever
          // does it, but for work the owner themselves goes on with.
          if (/accept|triage/.test(w.type) && inPlan(item))
            expect(now.stuck(id), where).toBe(false);
          const target = item.into?.type === "item" ? was.items.get(item.into.id) : undefined;
          if (target && target.suggestion !== "open")
            expect(was.stuck(target.id), where).toBe(false);
          if (!by.agent) {
            triaged[w.type === "triage" || /accept|dismiss/.test(w.type) ? "owner" : "started"]++;
            continue;
          }
          expect(w.type, where).toBe("triage");
          expect(w.note, where).toBe("Looked at it");
          const [own, helper] = [was.filed.get(id)?.agent === by.agent, w.doneBy !== undefined];
          const waits = was.waitsFor(id);
          if (item.suggestion === "open") {
            // It undoes what an agent decided, where agents decide on what others report.
            expect([was.level(id), now.level(id), !!by.full], where).toEqual([2, 2, true]);
            expect(was.answered.get(id), where).toBeDefined();
            expect(own && !helper, where).toBe(false);
            triaged.back++;
            continue;
          }
          expect(had.suggestion, where).toBe("open");
          if (triage?.outcome === "drop" && own && !helper) {
            // Withdrawn by who reported it, but for where the owner checks everything.
            expect(was.level(id), where).toBeGreaterThan(0);
            triaged.withdrawn++;
            continue;
          }
          // Everything else is for an agent with full access that didn't report it.
          expect([waits, !!by.full, own && !helper], where).toEqual(["coordinator", true, false]);
          const { idea, agent: from } = was.filed.get(id) ?? {};
          if (idea) expect(item.suggestion, where).not.toBe("accepted");
          if (!from) expect(triage?.outcome, where).toMatch(/^(accept|merge)$/);
          const { into } = item;
          const at = into?.type === "item" ? was.level(into.id) : now.level(id);
          expect(at, where).toBeLessThanOrEqual(was.level(id));
          expect(at, where).toBeGreaterThan(from && item.suggestion === "accepted" ? 1 : 0);
          if (from && was.level(id) === 1) triaged.sorted++;
          triaged[from ? "coordinator" : "bug"]++;
          if (helper) triaged.helper++;
        }
        // Whatever isn't planned has nobody at work on it, whoever wrote what, and what waits in
        // triage waits for the owner or for one of the agents with full access. Only an agent's
        // idea waits for nobody, and only while no such agent is there.
        for (const item of now.items.values()) {
          if (now.out(item.id)) {
            expect(["To do", "Done"], where).toContain(item.stage);
            expect(item.lease, where).toBeNull();
          }
          for (const there of [true, false]) {
            const got = decides(
              after,
              item,
              workspace(after).items,
              goesBy(b.state.standard),
              thereWhen(there),
            );
            same(got, now.waitsFor(item.id, there), () => `${where}, ${item.id}`);
          }
          // Its author alone is nobody that could sort it, and another session of it is (B129).
          const from = agents.find((one) => one.agent === now.filed.get(item.id)?.agent);
          const name = from?.agent ?? "Builder";
          const session = from?.client.split("/")[1] ?? "build";
          for (const sessions of [[session], [session, "another"]]) {
            const there = [{ name, sessions }];
            const got = decides(
              after,
              item,
              workspace(after).items,
              goesBy(b.state.standard),
              there,
            );
            const sorts = !from || sessions.length > 1;
            same(got, now.waitsFor(item.id, sorts), () => `${where}, ${item.id} by ${sessions}`);
          }
        }
        if (by.agent) {
          seen.agent++;
          for (const [id, item] of now.items) {
            const had = was.items.get(id);
            // Whatever the write, it begins nothing that is under what nobody accepted, and leaves
            // no more planned work under that than there was.
            // Nor on what the owner put away. Only what had begun there goes on, with its steps.
            if (!now.under.has(id) && !now.away.has(id)) continue;
            const on = was.items.get(item.parent ?? "")?.stage ?? "To do";
            if (["Doing", "Review"].includes(on)) continue;
            const known = was.under.has(id) || was.away.has(id);
            expect(known, `${where}, ${id}`).toBe(true);
            const rests = ["To do", "Done"].includes(had?.stage ?? "To do");
            if (rests && had?.stage !== item.stage) expect(item.stage, where).toBe("To do");
          }
          // Nor does it lose a problem somebody reported: that still reaches the owner by some
          // open work of theirs, unless the write is what reports on it anew.
          for (const [id, on] of was.carried) {
            const again = action.type === "review" && action.id === id;
            if (!again) expect(now.carried.has(id), `${where}, ${id} on ${on}`).toBe(true);
          }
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
            // In Hands-on the owner's work gets to Review with a review, and so with a check.
            if (level === 0 && !mine && item.stage === "Review" && had?.stage !== "Review") {
              expect(w.type, where).toBe("review");
              expect(openOn(after, id).length, where).toBe(1);
            }
            // A step's concern reaches the owner: the work it is for is one they still have to check.
            if (mine && w.type === "review" && w.concerns?.length) {
              const above = was.above(had ?? item);
              expect(above?.stage, where).not.toBe("Done");
              expect(above && !inPlan(above), where).toBe(false);
              seen.concerns++;
            }
            // In Hands-on no agent adds to the owner's work, takes any in or puts any away.
            const adds =
              !had || (was.step(had) && !now.step(item) && item.suggestion !== "dismissed");
            if (now.level(id) === 0 && adds && !now.step(item))
              expect(item.suggestion, where).toBe("open");
            if (level === 0 && had && !mine) expect(item.suggestion, where).toBe(had.suggestion);
            const fix = !!had?.found && w.type === "review" && !mine;
            // In Hands-on a fix closes by its own review only when a check that is sure to come
            // shows it to the owner. Where nothing else sends it to them, it does exactly then.
            if (level === 0 && fix) {
              const unseen = was.unseen(had);
              if (unseen) expect(item.stage, where).toBe("Review");
              if (!w.concerns?.length && !was.otherwise(had)) {
                expect(item.stage, where).toBe(unseen ? "Review" : "Done");
                if (unseen) sent[unseen]++;
              }
            }
            if (item.stage !== "Done" || had?.stage === "Done" || mine) continue;
            // An agent finished the owner's work: never what the owner marked.
            expect(item.ownerCheck ?? had?.ownerCheck, where).toBeUndefined();
            if (fix) {
              bugs[level] = (bugs[level] ?? 0) + 1;
              continue;
            }
            // Never in Hands-on, and never by whoever did it.
            expect(level, where).toBeGreaterThan(0);
            expect(had ? was.workers(had) : [], where).not.toContain(by.agent);
            expect(w.unchecked, where).toBe(true);
            // It says what was checked where any part of the project is Delegated.
            if (was.left && was.working(id))
              expect([w.type, w.note], where).toEqual(["close", "Tried it"]);
            closed[level] = (closed[level] ?? 0) + 1;
          }
          // Whatever it wrote finishes nothing the owner asked for, and leaves none of the owner's
          // work where they check less.
          const more = now.finished.filter((id) => !was.finished.includes(id));
          expect(more, where).toEqual([]);
          for (const [id, item] of was.items) {
            if (was.step(item)) continue;
            // Nor does it put away what the owner was to look at.
            if (item.suggestion !== "dismissed" && was.due.get(id) === "look")
              expect(now.items.get(id)?.suggestion, `${where}, ${id}`).not.toBe("dismissed");
            const [level, had] = [now.level(id), was.level(id)];
            same(level > had, false, () => `${where}, ${id} is looser`);
            if (level < had) seen.stricter++;
          }
        } else seen.owner++;
        was = now;
        // Read from the start again, the history gives the same levels and spot checks, which are
        // the ones above. One is open only on work that is Done.
        const items = workspace(after).items;
        const again = { ...after, id: crypto.randomUUID() };
        for (const [id, item] of items)
          for (const p of step % 5 ? [after] : [after, again]) {
            const at = () => `${where}, ${id}`;
            same(
              levelOf(p, item, items, goesBy(b.state.standard)).level,
              strict[now.level(id)],
              at,
            );
            same(spotOn(p, id)?.id, now.spots.get(id), at);
            same(owed(p, id), now.due.get(id), at);
            same(planOn(p, item, items, goesBy(b.state.standard))?.state, now.plan(id), at);
            // An agent reads what its own step waits for exactly when it can't be claimed for that.
            if (now.step(item) && item.stage === "To do") {
              const on = now.above(item) as Item;
              const free = now.level(id) || ["Doing", "Review"].includes(on.stage);
              const reader = { agent: "Builder", client: "g/build", full: true, now: 0 };
              const says = levelSays(p, item, items, goesBy(b.state.standard), reader);
              const could = now.may(on.id) && !now.blocked(on.id);
              same(says === undefined, !!free || could, at);
              if (!free && now.may(on.id) && !could) starts.blocked++;
            }
            if (now.spots.has(id)) same(item.stage, "Done", at);
          }
      }
    }
    ran++;
  },
  30_000,
);

test("the writes above came to what they are here to try, and not only to refusals", ({ skip }) => {
  // One run by itself comes to less.
  if (ran < runs) skip();
  const least = { agent: 1500, owner: 600, stricter: 30, defaults: 150, concerns: 10 };
  for (const [what, times] of Object.entries(least))
    expect(seen[what as keyof typeof seen], what).toBeGreaterThanOrEqual(times);
  const looks = { drawn: 20, owed: 20, unpicked: 20, passed: 10, failed: 10, agent: 10, owner: 10 };
  for (const [what, times] of Object.entries({ ...looks, sent: 1 }))
    expect(spots[what as keyof typeof spots], what).toBeGreaterThanOrEqual(times);
  expect(Math.min(heard.offers, heard.refuses)).toBeGreaterThanOrEqual(400);
  const told = { held: 100, waits: 40, named: 15, back: 4, busy: 60, fixed: 8, plans: 50 };
  for (const [what, times] of Object.entries(told))
    expect(heard[what as keyof typeof heard], what).toBeGreaterThanOrEqual(times);
  for (const [why, times] of Object.entries({ accepted: 3, looser: 3, itself: 3, asked: 3 }))
    expect(sent[why as keyof typeof sent], why).toBeGreaterThanOrEqual(times);
  const begins = { approved: 40, asked: 40, owner: 30, steps: 8, blocked: 15 };
  for (const [how, times] of Object.entries(begins))
    expect(starts[how as keyof typeof starts], how).toBeGreaterThanOrEqual(times);
  for (const [how, times] of Object.entries({ needed: 3, waiting: 3, "turned-down": 1 }))
    expect(waited[how as keyof typeof waited], how).toBeGreaterThanOrEqual(times);
  const answers = {
    ...{ coordinator: 20, owner: 20, withdrawn: 5, bug: 5, helper: 3, back: 3 },
    ...{ advised: 20, left: 10, started: 10, could: 50, couldNot: 200, stuck: 5 },
    ...{ passed: 1, sorted: 8 },
  };
  for (const [how, times] of Object.entries(answers))
    expect(triaged[how as keyof typeof triaged], how).toBeGreaterThanOrEqual(times);
  const ends = { yes: 40, no: 3, dismissed: 3, moved: 4, closed: 6, superseded: 6, late: 30 };
  for (const [how, times] of Object.entries(ends))
    expect(plans[how as keyof typeof plans], how).toBeGreaterThanOrEqual(times);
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
    "Use triage for this": 10,
    "This was put away from triage, so it only goes back there.": 5,
    "This is still in triage, so nobody works on it yet.": 10,
    "one above this is still in triage": 5,
    "This was reported from your session or under your name.": 2,
    "Only the owner puts a bug first": 5,
    "Only the owner adds work here.": 30,
    "Say in note what you checked": 3,
    "Close this with close and a note": 2,
    "The owner wants to check this item themselves.": 40,
    "This may be the last piece of PS-R1": 40,
    "Work can't be closed by the agent that did it.": 60,
    "Only the owner answers a spot check.": 30,
    "Hub picked this work for the owner to look at": 3,
    "Moved to Review by hand, this would wait for the owner": 10,
    "one above this": 3,
    "The owner approves plans here first.": 60,
    "The owner approves plans there": 5,
    "The owner said go ahead for one, but": 10,
    "The owner's go-ahead for one doesn't cover": 2,
    "A plan for one waits for the owner.": 5,
    "The owner turned down the last plan for one.": 4,
    "one is Done, and the owner approves plans here": 5,
    "A step under one reported": 1,
    "one reported": 1,
  };
  for (const [start, times] of Object.entries(words))
    expect(refusals.filter((why) => why.startsWith(start)).length, start).toBeGreaterThanOrEqual(
      times,
    );
  for (const [what, times] of Object.entries({ listed: 8, reopened: 2, accepted: 2, looser: 1 }))
    expect(fixes[what as keyof typeof fixes], what).toBeGreaterThanOrEqual(times);
});
