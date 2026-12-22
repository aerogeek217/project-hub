import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Requirement } from "../packages/contracts/requirements";
import type { Item, ReviewSetting, WorkInput } from "../packages/contracts/work";
import { foundBugs } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { agentWords, levelOf, levelSays, owed } from "../packages/core/levels";
import { openOn, type Request, requests, spotOn } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { type As, bench, owner, refusal } from "./fixtures/requirements";

/*
 * Random writes by agents and the owner under every level, from fixed seeds, on
 * synthetic projects in memory (B63). Whatever comes in whatever order, no level lets an
 * agent past the owner, and what Hub picks for them to look at comes to them. What holds
 * is worked out here from the history and the default alone, by the rules as SECURITY puts
 * them, and shares no code with levels.ts.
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
  /** The bugs found in some work, and those whose work was Done at any time since. */
  const foundIn = new Map<string, string[]>();
  const accepted = new Set<string>();
  /** Who claimed an item last, and who sent it to review last. */
  const did = new Map<string, Record<string, string | undefined>>();
  /** The spot check open on an item, and what the owner is still owed on it. */
  const spots = new Map<string, string>();
  const due = new Map<string, "look" | "again">();
  for (const { work: w, actor, agent } of p.history) {
    if (w?.type === "level") set.set(w.capability ?? "project", w.level);
    else if (w?.type === "requirement") needs.set(w.requirement.id, w.requirement);
    if (!w || !("item" in w)) continue;
    const { item } = w;
    const was = items.get(item.id)?.stage;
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
  const all = [...items.values()];
  const said = [set.get("project") ?? standard?.level, ...all.map((i) => set.get(i.id))];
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
    spots,
    due,
    /** Whether any part of the project is left to agents. */
    left: said.includes("delegated"),
    working,
    /** The owner's work a step is for: the nearest above it that is no step itself. */
    above: (i: Item) => {
      let at: Item | undefined = i;
      for (let hops = 0; at && step(at) && hops <= items.size; hops++)
        at = at.parent ? items.get(at.parent) : undefined;
      return at;
    },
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
      if (!failed || failed.suggestion === "dismissed") return "gone";
      if (accepted.has(bug.id)) return "accepted";
      // A bug can close itself, and so can an agent's step once no mark keeps it the owner's.
      if (failed.found || (failed.kind === "Subtask" && byAgent.has(failed.id))) return "itself";
      // The owner may have read that check, with the bug still open, and be answering it.
      if (failed.stage === "Review") return "asked";
      return level(failed.id) ? "looser" : undefined;
    },
    /** Whether anything else sends a bug to the owner: a mark, a link, an open check, a task or a look owed. */
    otherwise: (bug: Item) =>
      !!bug.ownerCheck ||
      !!bug.cites?.length ||
      !!bug.check ||
      due.has(bug.id) ||
      all.some((i) => i.parent === bug.id),
    /** What the owner asked for, with all its work Done. */
    finished: [...needs.values()]
      .filter((r) => r.for === "user" && r.state === "accepted" && serving(r.id).length)
      .filter((r) => serving(r.id).every((i) => i.stage === "Done"))
      .map((r) => r.id),
  };
}

/** So many runs of so many seeds each, short enough to stay well within a test's time. */
const runs = 20;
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
const agents: As[] = [
  { client: "g/one", agent: "Builder" },
  { client: "c/one", agent: "Coordinator" },
  { client: "d/one", agent: "Third" },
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
  const aside = items.filter((i) => i.suggestion === "open" || i.suggestion === "dismissed");
  const lists = [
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
  const request = spot ?? pick(openOn(p, id))?.id;
  const stage = pick(["To do", "Doing", "Review", "Done"] as const);
  const said = pick([{}, { note: "Tried it" }, { note: "Tried it" }, { note: "\u200b" }]);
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
  const usual: object[] = spot
    ? [
        // The owner looks at it or takes the work back, and agents try to be rid of it.
        { type: "close", id, note: "Tried it", request },
        { type: "return", id, note: "No", request, ...(chance(0.7) ? { bug } : {}) },
        { type: "answer", id, request, outcome: "approved" },
        { type: "edit", id, fields: { ...now, stage: pick(["To do", "Doing", "Review"]) } },
        { type: "dismiss", id },
      ]
    : agent && aside.includes(item) && chance(0.5)
      ? [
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
    const accepted = [...send(id, other), answer({ type: "close" }), stage(other, "Doing")];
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
    const reopened = [...send(bug), stage(other, "Doing", bug), ...send(bug), ...send(id, other)];
    return pick([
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
      loosened,
      loosened,
      loosened,
      loosened,
    ]);
  }
  // A step reports a concern, often once the owner is done with the work above it.
  if (made && by.agent && chance(0.3)) {
    const { step, above } = told(b.state.p, b.state.standard);
    const over = above(made)?.id;
    if (!step(made) || !over) return [];
    const report = send(id, one, { concerns: ["security"] });
    return chance(0.5) ? [stage(owner, "Done", over), ...report] : report;
  }
  if (action.type === "claim" && by.agent && chance(0.1)) return [stage(by, "Review")];
  // Work the owner sends back over its own concern is told by what comes next.
  if (action.type === "review" && by.agent && action.concerns?.length)
    return [answer({ type: "return", note: "No" })];
  if (action.type === "review" && by.agent) return chance(0.5) ? [close(other)] : [];
  if (action.type === "close" && spotOn(b.state.p, id)) {
    const settle = answer({ type: pick(["close", "return"]), note: "Tried it" }, other);
    const chain = pick([
      [answer({ type: "close" })],
      [answer({ type: "return", note: "No", bug: { id: crypto.randomUUID(), title: "Bug" } })],
      [stage(pick([owner, owner, one]), "Doing"), ...send(id), close(other)],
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
const heard = { offers: 0, refuses: 0, held: 0, waits: 0, back: 0 };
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
/** Why agents' writes were refused, with every item called one. */
const refusals: string[] = [];
let ran = 0;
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
    const by = has ?? { client: "z/one", agent: "Zed" };
    const claim = { type: "claim", id, worker: { kind: "Agent", name: "Zed" } };
    const review = { type: "review", id, note: "Ready", release: true };
    return (has ? undefined : attempt(claim, by)) ?? attempt(review, by);
  };
  if (look().stage !== "Review" && chance(0.25)) {
    const reviewer = { kind: "Agent", name: pick(agents).agent };
    attempt({ type: "edit", id, fields: { ...fieldsOf(look()), reviewer } }, owner);
    deliver();
    if (chance(0.5))
      attempt({ type: "ask", id, kind: "review", for: pick(agents).agent }, pick(agents));
  }
  if (chance(0.15)) attempt({ type: "hold", id, reason: "Not yet" }, owner);
  const { p, standard } = b.state;
  const item = look();
  const { items } = workspace(p);
  const { client, agent = "" } = reader;
  const says = levelSays(p, item, items, standard, { agent, client, full: true });
  const small = [agentWords.small, agentWords.smallNote].some((w) => w === says);
  const offers = small || says === agentWords.delegated;
  const waits = !!says?.startsWith("This waits for");
  const sent = item.stage === "Review";
  // Whoever has it is done with it, or nobody else could write to it. `inspect` says who that is.
  const has = item.lease && (agents.find((a) => a.client === item.lease?.client) ?? owner);
  const stuck = !sent ? deliver() : has && attempt({ type: "release", id, note: "Done" }, has);
  const own = openOn(b.state.p, id).find((r) => r.kind === "review" && r.for?.name === agent);
  const request = own ? { request: own.id } : {};
  const why =
    stuck ??
    (look().stage === "Done"
      ? undefined
      : attempt({ type: "close", id, note: "Tests pass", ...request }, reader));
  const at = () => `${where()}, ${agent} on ${id} hears: ${says} It got: ${why ?? "closed"}`;
  same(says === agentWords.held, !!item.hold, at);
  if (item.hold || waits) expect(why, at()).toBeDefined();
  // Its own work it may close after all once another agent has worked on it, and a bug is
  // closed by its fix's own review, unless that is for the owner.
  const later = !sent && says === agentWords.own;
  const fixed = item.found && says !== agentWords.owners;
  if (!why) expect(offers || later || fixed, at()).toBe(true);
  else if (!stuck) same(offers, false, at);
  // Whose review it waits for is what the refused close says as well.
  const names = /^(?:A review|Reviews) by (.+) (?:is|are) still open\.$/.exec(why ?? "")?.[1];
  if (waits) expect(says, at()).toContain(` by ${names}, so`);
  heard[offers ? "offers" : "refuses"]++;
  heard.held += Number(!!item.hold);
  heard.waits += Number(waits);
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
        b.state.pick = roll.chance(0.4);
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
          const answered = !by.agent && resolve?.some((r) => r.outcome !== "ended");
          if (answered) expect(waiting, where).toEqual([]);
          const asks = raise?.kind === "verify" && !raise.spot;
          const over = item.stage === "Done" || item.suggestion === "dismissed";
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
          if (heeds.offers) expect(heeds.says !== agentWords.small, where).toBe(now.left);
        }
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
            // In Hands-on the owner's work gets to Review with a review, and so with a check.
            if (level === 0 && !mine && item.stage === "Review" && had?.stage !== "Review") {
              expect(w.type, where).toBe("review");
              expect(openOn(after, id).length, where).toBe(1);
            }
            // A step's concern reaches the owner: the work it is for is one they still have to check.
            if (mine && w.type === "review" && w.concerns?.length) {
              const above = was.above(had ?? item);
              expect(above?.stage, where).not.toBe("Done");
              expect(above?.suggestion, where).not.toBe("dismissed");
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
            same(levelOf(p, item, items, b.state.standard).level, strict[now.level(id)], at);
            same(spotOn(p, id)?.id, now.spots.get(id), at);
            same(owed(p, id), now.due.get(id), at);
            if (now.spots.has(id)) same(item.stage, "Done", at);
          }
      }
    }
    ran++;
  },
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
  for (const [what, times] of Object.entries({ held: 100, waits: 40, back: 4 }))
    expect(heard[what as keyof typeof heard], what).toBeGreaterThanOrEqual(times);
  for (const [why, times] of Object.entries({ accepted: 3, looser: 3, itself: 3, asked: 3 }))
    expect(sent[why as keyof typeof sent], why).toBeGreaterThanOrEqual(times);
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
    "Only the owner answers a spot check.": 30,
    "Hub picked this work for the owner to look at": 3,
    "Moved to Review by hand, this would wait for the owner": 10,
    "one above this": 3,
  };
  for (const [start, times] of Object.entries(words))
    expect(refusals.filter((why) => why.startsWith(start)).length, start).toBeGreaterThanOrEqual(
      times,
    );
  for (const [what, times] of Object.entries({ listed: 8, reopened: 2, accepted: 2, looser: 2 }))
    expect(fixes[what as keyof typeof fixes], what).toBeGreaterThanOrEqual(times);
});
