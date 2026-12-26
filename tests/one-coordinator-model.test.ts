import { expect, test } from "vitest";
import type { Item, ReviewLevel, WorkInput } from "../packages/contracts/work";
import { fieldsOf, queueFor } from "../packages/core/control";
import { leadSays, waitsOn, waitsSays } from "../packages/core/coordinators";
import { levelOf } from "../packages/core/levels";
import { openOn } from "../packages/core/requests";
import { onOwner } from "../packages/core/waits";
import { workspace } from "../packages/core/work";
import { type As, bench, now, owner } from "./fixtures/requirements";

/*
 * Random writes by agents and the owner, from fixed seeds, on synthetic projects in memory (B138,
 * W25). The owner chooses who coordinates for all projects, for the project and for a session's
 * package, changes it on the way, and time goes by, now and then backwards. Whatever comes in
 * whatever order, where they chose somebody no other agent closes their work, what that agent did
 * itself it doesn't close either, and no agent's write changes who may close anything. Nor is any
 * finished work lost: an agent Hub hears from has it in its queue, or it is the owner's. Who that
 * is is worked out here from the writes as they are sent, and shares no code with the rules: Hub has
 * to come to the same for every item, after every write.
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

/** Two that are chosen, one in two sessions and under two grants, and others that never are. */
const agents: As[] = [
  { client: "p/plan", agent: "Planner", full: true },
  { client: "p/more", agent: "Planner", full: true },
  { client: "q/twin", agent: "Planner", full: true },
  { client: "f/fix", agent: "Fixer", full: true },
  { client: "f/again", agent: "Fixer", full: true },
  { client: "d/third", agent: "Third", full: true },
  { client: "e/other", agent: "Other", full: true },
  { client: "x/like", agent: "planner", full: true },
  { client: "g/build", agent: "Builder" },
];
const others = agents.filter(({ agent }) => agent !== "Planner" && agent !== "Fixer");
const levels = ["delegated", "delegated", "checkpoints", "hands-on"] as const;
const names = ["Planner", "Planner", "Fixer", null] as const;
const minute = 60_000;

const seen = {
  ...{ closed: 0, packaged: 0, refused: 0, helped: 0, steps: 0, bugs: 0, taken: 0, returned: 0 },
  ...{ moved: 0, over: 0, back: 0, waits: 0, does: 0, unchosen: 0, owners: 0 },
  ...{
    joined: 0,
    kept: 0,
    epics: 0,
    asked: 0,
    passed: 0,
    problems: 0,
    whole: 0,
    silent: 0,
    names: 0,
    theirs: 0,
    free: 0,
    byHand: 0,
    named: 0,
    first: 0,
  },
};
let ran = 0;
const runs = 10;
const seeds = 16;
const steps = 110;

/** What a row says that its agent may close, at Checkpoints only what is small (B155). */
const closes = ["close", "small", "first", "firstSmall", "unasked", "unaskedSmall"] as const;
/** Whether a row says one of these. */
const told = (says: string, ...whats: (keyof typeof waitsSays)[]) =>
  whats.some((what) => says.startsWith(waitsSays[what]));

const each = Array.from({ length: runs }, (_, run) => [run * seeds + 1, (run + 1) * seeds]);
test.each(each)(
  "no agent but the coordinator closes the owner's work, whatever anybody writes: seeds %i to %i",
  (first = 0, last = 0) => {
    for (let seed = first; seed <= last; seed++) run(seed);
    ran++;
  },
  30_000,
);

function run(seed: number) {
  const roll = dice(seed);
  const b = bench();
  /** What the owner chose, kept as they choose it. */
  type Chosen = { level?: ReviewLevel | null; name?: string | null };
  const project: Chosen = {};
  let every: { level: ReviewLevel; coordinator?: string } | undefined;
  const areas = new Map<string, ReviewLevel | null>();
  type Open = { id: string; level: ReviewLevel; name: string; items: string[]; end: number };
  let session: Open | undefined;
  /** The latest time anything was written: an ended session never opens again, whatever the clock. */
  let latest = 0;
  /** When the last session that was over by the clock would have ended. */
  let gone = 0;
  /** Subtasks an agent made, and bugs the owner filed by sending work back. */
  const made = new Set<string>();
  const bugs = new Set<string>();
  /**
   * What agents did to each since the owner put it To do or it was Done, by name: who sent it, who
   * sent it last, and who claimed it, wrote on it or handed it over, ever or since then.
   */
  type Round = {
    sent: Set<string>;
    last?: string;
    since: Set<string>;
    ever: Set<string>;
    from: number;
  };
  const rounds = new Map<string, Round>();
  const round = (id: string) => {
    const one = rounds.get(id) ?? { sent: new Set(), since: new Set(), ever: new Set(), from: 0 };
    rounds.set(id, one);
    return one;
  };
  /** The steps agents finished: who, when, and the work above each then. */
  const ends: { step: string; on: string | undefined; name: string; at: number }[] = [];
  /** Who sent what led to each piece that is Done. */
  const delivered = new Map<string, string | undefined>();
  const claimed = new Map<string, string>();
  /** Which agent said who checks each, or nobody where the owner did (B155). */
  const namers = new Map<string, string | undefined>();
  const sent = new Map<string, As>();
  /** What waited for the owner when a session ended, until they answer. */
  const kept = new Set<string>();
  /** When each agent last wrote something. */
  const wrote = new Map<string, number>();
  const items = () => workspace(b.state.p).items;
  const all = () => [...items().values()];

  /** Whether the session's package still holds. */
  const holds = () => {
    const time = Math.max(+b.state.now, latest);
    return session && time < session.end ? session : undefined;
  };
  /** How much the owner checks some work and whom they chose for it, by the plan's one rule. */
  const rule = (item: Item, from: ReadonlyMap<string, Item>) => {
    const path: string[] = [];
    let at: Item | undefined = item;
    while (at && !path.includes(at.id)) {
      path.push(at.id);
      at = at.parent ? from.get(at.parent) : undefined;
    }
    const open = holds();
    const inside = !!open && path.some((id) => open.items.includes(id));
    const area = path.map((id) => areas.get(id)).find((set) => !!set);
    const level = inside ? open.level : (area ?? project.level ?? every?.level ?? "checkpoints");
    const name = inside ? open.name : (project.name ?? every?.coordinator);
    return { level, name: level === "hands-on" ? undefined : name, inside };
  };
  /** An agent's own step: its closing is nobody's concern. */
  const step = (i: Item, from: ReadonlyMap<string, Item>) => {
    const above = i.parent ? from.get(i.parent) : undefined;
    return (
      made.has(i.id) &&
      i.kind === "Subtask" &&
      !i.suggestion &&
      !i.ownerCheck &&
      (above?.kind === "Issue" || above?.kind === "Subtask")
    );
  };
  const inPlan = (i: Item) => !i.suggestion || i.suggestion === "accepted";
  /** The owner's work a step is for. */
  const workOf = (i: Item, from: ReadonlyMap<string, Item>) => {
    let at: Item | undefined = i;
    while (at && step(at, from)) at = at.parent ? from.get(at.parent) : undefined;
    return at?.id;
  };
  /** Everything of the owner's in an epic, but for what was put away with all that is in it. */
  const inside = (id: string, from: ReadonlyMap<string, Item>): Item[] =>
    [...from.values()]
      .filter((i) => i.parent === id && !step(i, from) && (inPlan(i) || i.suggestion === "open"))
      .flatMap((i) => [i, ...inside(i.id, from)]);
  /** Whether the coordinator may close none of it, since it did it or a part of it itself. */
  const its = (i: Item, name: string, from: ReadonlyMap<string, Item>) => {
    const { sent: all, last, since, ever, from: began } = round(i.id);
    if (all.has(name)) return true;
    const steps = ends.filter((one) => one.name === name && one.at > began);
    const under = (one: (typeof ends)[number]) => {
      const now = from.get(one.step);
      return one.on === i.id || (!!now && step(now, from) && workOf(now, from) === i.id);
    };
    if (steps.some(under)) return true;
    const pieces = i.kind === "Epic" ? inside(i.id, from) : [];
    if (pieces.some((one) => finished(one) && other(one.id, name))) return false;
    return last ? since.has(name) : ever.has(name) || claimed.get(i.id) === name;
  };
  const other = (id: string, name: string) => {
    const by = delivered.get(id);
    return by !== undefined && by !== name;
  };
  const finished = (i: Item | undefined) => !!i && i.stage === "Done" && inPlan(i);

  const epic = (title: string) =>
    b.act({ type: "create", fields: { kind: "Epic", title } } as WorkInput);
  const [audio, video] = [epic("Audio"), epic("Video")];
  const work = (parent?: string, more: object = {}) =>
    b.act({
      type: "create",
      fields: { kind: "Issue", title: "Work", ...(parent ? { parent } : {}) },
      ...more,
    } as WorkInput);
  for (const parent of [audio, audio, video, undefined, undefined]) work(parent);
  // One from before Hub stopped it (B64): finished while it waited in triage.
  const legacy = b.act(
    {
      type: "create",
      fields: { kind: "Issue", title: "It hums" },
      suggest: true,
      origin: "report",
    } as WorkInput,
    others[0],
  );
  b.early(legacy, () => {
    b.move(legacy, { stage: "Doing" });
    b.act({ type: "close", id: legacy, request: b.deliver(legacy) && check(legacy) } as WorkInput);
  });
  delivered.set(legacy, "Builder");
  latest = +now;

  for (let n = 0; n < steps; n++) {
    // Time goes by, and sometimes somebody sets the clock back.
    if (roll.chance(0.3)) b.state.now = new Date(+b.state.now + roll.pick([5, 20, 90]) * minute);
    if (roll.chance(0.03)) b.state.now = new Date(+b.state.now - 60 * minute);
    if (roll.chance(0.1)) {
      const who = roll.chance(0.7)
        ? ["Planner", "Fixer", "Third"]
        : [roll.pick(["Planner", "Third", "Other"])];
      b.state.there = who.map((name) => ({ name, sessions: [] }));
    }
    b.state.coordinator = roll.chance(0.9);
    b.state.pick = roll.chance(0.3);
    if (roll.chance(0.03)) {
      const name = roll.pick(names);
      every = { level: roll.pick(levels), ...(name ? { coordinator: name } : {}) };
      b.state.standard = every;
    }
    const before = b.state.p;
    const was = new Map(items());
    const ending = session;
    // As it is before this write. If that turns out to be the end of the session, this stays so.
    const owners = ending ? waiting(ending) : [];
    if (ending && !holds()) for (const key of owners) kept.add(key);
    const { action, by } = anyWrite();
    const id = "id" in action ? (action.id as string) : "";
    const at = `seed ${seed}, step ${n}, ${by.client}: ${JSON.stringify(action)}`;
    const ruled = new Map([...was].map(([key, i]) => [key, rule(i, was)]));
    try {
      b.act(action, by);
    } catch (e) {
      expect(b.state.p, at).toBe(before);
      // Refused by a rule or by the shape of the write, and never by a slip in Hub.
      expect(e, at).not.toBeInstanceOf(TypeError);
      seen.refused += Number(
        /^Only (Planner|Fixer) or the owner/.test((e as { why?: string }).why ?? ""),
      );
      continue;
    }
    const added = b.state.p.history.slice(before.history.length).flatMap(({ work: w }) => w ?? []);
    if (by.agent) {
      // Nothing an agent writes is a setting of the owner's, or a session.
      expect(added.filter(({ type }) => type === "level" || type === "session")).toEqual([]);
      for (const [key, i] of items()) {
        const had = was.get(key);
        if (!had) {
          made.add(key);
          expect(i.stage === "Done" && !step(i, items()), `${at}, new`).toBe(false);
          continue;
        }
        if (step(had, was)) {
          seen.steps += Number(finished(i) && !finished(had));
          continue;
        }
        const here = ruled.get(key) as ReturnType<typeof rule>;
        const there = rule(i, items());
        // Nobody's work goes to another coordinator, unless no agent closes it there at all. Only a
        // report joins a package, and never an idea, at the word of the agent that closes it there.
        const answers = action.type === "triage" && action.outcome === "accept" && !!action.under;
        const report = key === id && had.suggestion === "open" && had.origin !== "idea";
        const closes = there.inside && there.level === "delegated" && by.agent === there.name;
        if (there.name !== here.name && answers && report && closes) seen.joined++;
        else if (there.level !== "hands-on") expect(there.name, `${at}, ${key}`).toBe(here.name);
        seen.moved += Number(had.parent !== i.parent);
        const [then, says] = [had.reviewer, i.reviewer];
        if (then?.name !== says?.name || then?.kind !== says?.kind) {
          // Who checks it only the coordinator says, or where there is none an agent that didn't do
          // it. Anyone else only takes a name off: its own, or one it gave its own work.
          if (says) {
            expect(here.name ?? by.agent, `${at}, ${key}`).toBe(by.agent);
            // Where agents check each other, another session under the same name is another agent.
            const each = here.level === "delegated" && !here.name;
            const own = each ? sent.get(key)?.client === by.client : did(had, by.agent);
            expect(own, `${at}, ${key}`).toBe(false);
            const live = !!had.lease && Date.parse(had.lease.until) > +b.state.now;
            expect(live, `${at}, ${key}`).toBe(false);
          } else if (then?.name !== by.agent && by.agent !== here.name && here.name)
            expect(namers.get(key), `${at}, ${key}`).toBe(by.agent);
          expect(then?.kind, `${at}, ${key}`).not.toBe("Human");
          seen.names++;
        }
        const asks = action.type === "review" && key === id && openOn(b.state.p, key).at(-1);
        if (asks && asks.for?.kind === "Agent")
          expect(namers.get(key), `${at}, ${key}`).not.toBe(by.agent);
        if (!finished(i) || finished(had)) continue;
        expect(kept.has(key), `${at}, ${key}, which waited for the owner`).toBe(false);
        if (bugs.has(key) && action.type === "review") {
          seen.bugs++;
          continue;
        }
        expect(here.level, `${at}, ${key}`).not.toBe("hands-on");
        expect(had.ownerCheck, `${at}, ${key}`).toBeFalsy();
        const last = added.filter((w) => "item" in w && w.item.id === key).at(-1);
        expect((last as { unchecked?: true }).unchecked, `${at}, ${key}`).toBe(true);
        if (here.name === undefined) {
          seen.unchosen++;
          continue;
        }
        // The limit itself: that agent and nobody else, by its exact name.
        expect(by.agent, `${at}, ${key}`).toBe(here.name);
        const own = its(had, here.name, was);
        const pieces = had.kind === "Epic" ? inside(key, was) : [];
        if (pieces.length) {
          // An epic only once nothing in it is open, and not where the coordinator did all of it.
          expect(
            pieces.filter((one) => !finished(one)),
            `${at}, ${key}`,
          ).toEqual([]);
          expect(
            pieces.some((one) => other(one.id, here.name ?? "")),
            `${at}, ${key}`,
          ).toBe(true);
          seen.epics++;
        }
        const helper = "doneBy" in action ? action.doneBy : undefined;
        if (own) {
          expect([here.level, !!helper], `${at}, ${key}`).toEqual(["delegated", true]);
          expect(sent.get(key)?.agent, `${at}, ${key}`).toBe(here.name);
          seen.helped++;
        }
        if (had.stage === "Done") seen.taken++;
        seen[here.inside ? "packaged" : "closed"]++;
      }
    } else
      seen.owners += Number(items().get(id)?.stage === "Done" && was.get(id)?.stage !== "Done");
    for (const [key, i] of items())
      if (was.get(key)?.reviewer?.name !== i.reviewer?.name) namers.set(key, by.agent);
    keep(action, by, id, was);
    if (ending && session !== ending) for (const key of owners) kept.add(key);
    for (const [key, i] of items())
      if (i.stage === "Done" || (!by.agent && was.get(key)?.stage !== i.stage)) kept.delete(key);
    if (by.agent) wrote.set(by.agent, Math.max(wrote.get(by.agent) ?? 0, +b.state.now));
    for (const key of kept) {
      const item = items().get(key);
      if (item?.stage !== "Review") continue;
      // It is on their screens, or another agent looks at it once more before they do.
      const verify = openOn(b.state.p, key).some((r) => r.kind === "verify");
      const goes = { review: every, now: +b.state.now };
      const on = waitsOn(b.state.p, item, items(), goes, b.state.there ?? []);
      const shows = verify || (!!on && (onOwner(on) || on.kind === "reviewer"));
      expect(shows, `${at}, ${key}, which waited for the owner`).toBe(true);
      seen.kept++;
    }
    if (session && !holds()) {
      seen.over++;
      gone = session.end;
      session = undefined;
    }
    // Set back to before that, the clock opens nothing again: `rule` has forgotten it.
    seen.back += Number(+b.state.now < gone);
    // Hub answers the same for every item, at this moment and before anybody writes again.
    const standard = { review: every, now: +b.state.now };
    for (const item of all()) {
      const { level, name } = rule(item, items());
      const says = levelOf(b.state.p, item, items(), standard);
      expect([says.level, says.coordinator], `${at}, ${item.id}`).toEqual([level, name]);
    }
    if (roll.chance(0.4)) found(at);
  }

  /** What waits for the owner in a session's work now, as far as its checks say. */
  function waiting({ items: picked, name, level, end }: Open) {
    const since = (holds() ? Math.max(+b.state.now, latest) : end) - 4 * 60 * minute;
    const silent = (one: string) => (wrote.get(one) ?? 0) < since;
    const inside = (item: Item | undefined): boolean =>
      !!item && (picked.includes(item.id) || inside(items().get(item.parent ?? "")));
    return all().flatMap((item) => {
      if (item.stage === "Done" || step(item, items()) || !inside(item)) return [];
      if (!inPlan(item) && item.suggestion !== "open") return [];
      const open = openOn(b.state.p, item.id).filter((r) => r.kind !== "decide");
      if (open.some((r) => r.kind === "verify")) return [item.id];
      const asked = open.flatMap((r) => (r.for?.kind === "Agent" ? [r.for.name] : []));
      if (!open.length || item.kind === "Epic") return [];
      if (asked.some((one) => one !== name && !silent(one) && !did(item, one))) return [];
      return did(item, name) || level === "hands-on" || silent(name) ? [item.id] : [];
    });
  }
  function check(id: string) {
    return openOn(b.state.p, id).find((r) => r.kind !== "decide")?.id;
  }
  /** Takes an accepted write into account. */
  function keep(action: WorkInput, by: As, id: string, was: ReadonlyMap<string, Item>) {
    latest = Math.max(latest, +b.state.now);
    const revision = b.state.p.history.at(-1)?.work;
    if (action.type === "level" && action.capability) areas.set(action.capability, action.level);
    else if (action.type === "level") {
      project.level = action.level;
      if (action.coordinator !== undefined) project.name = action.coordinator;
    }
    if (action.type === "session" && revision?.type === "session") {
      const { action: a } = action;
      const { session: s } = revision;
      if (a.type === "start") {
        const { package: set, coordinator } = a;
        session = set && {
          ...{ id: s.id, level: set.level, name: coordinator?.name ?? "", items: set.items },
          end: Date.parse(s.end),
        };
        latest = +b.state.now;
      } else if (session && a.type === "finish") session = undefined;
      else if (session && a.type === "extend") session.end = Date.parse(a.end);
    }
    if (!by.agent && action.type === "return" && action.bug) bugs.add(action.bug.id as string);
    const had = was.get(id);
    const now = items().get(id);
    const name = by.agent;
    if (name && action.type === "claim") claimed.set(id, name);
    if (name && ["claim", "progress", "handoff"].includes(action.type)) {
      round(id).since.add(name);
      if (action.type !== "claim") round(id).ever.add(name);
    }
    /** Whoever this write says did it. */
    let did: string[] = [];
    if (name && action.type === "review") {
      sent.set(id, by);
      Object.assign(round(id), { last: name, since: new Set() });
      did = [name];
    } else if (name && now && had && had.stage !== now.stage) {
      const last = round(id);
      if (now.stage === "Review") did = [name];
      else if (now.stage === "Done" && step(now, items()) && !last.sent.size)
        did = last.since.size ? [...last.since] : [name];
    }
    for (const one of did) round(id).sent.add(one);
    if (now && step(now, items()))
      for (const one of did)
        ends.push({ step: id, on: workOf(now, items()), name: one, at: b.state.p.revision });
    seen.returned += Number(!!by.agent && action.type === "return");
    for (const [key, i] of items()) {
      const before = was.get(key);
      const undone = !by.agent && i.stage === "To do" && !!before && before.stage !== "To do";
      if (i.stage === "Done" && before?.stage !== "Done") delivered.set(key, round(key).last);
      if (i.stage !== "Done" && !undone) continue;
      rounds.delete(key);
      round(key).from = b.state.p.revision;
    }
  }

  /**
   * What waits for the coordinator is in its queue, what waits for an agent it names is in that
   * one's as well, and in no other. What each is told works. Nothing is in nobody's.
   */
  function found(at: string) {
    const now = b.state.now.getTime();
    const there = new Set(b.state.there?.map((one) => one.name));
    const shown = agents.map((as) => ({
      as,
      rows: queueFor([b.state.p], as.agent ?? "", as.client, every, now, {
        full: !!as.full,
        there: b.state.there,
      }),
    }));
    for (const item of all()) {
      const { name } = rule(item, items());
      if (!name || step(item, items()) || item.stage === "Done") continue;
      const open = openOn(b.state.p, item.id).filter((r) => r.kind !== "decide");
      const waits = open.find((r) => r.for?.kind === "Coordinator");
      const named = open.flatMap((r) =>
        r.for?.kind === "Agent" ? [{ id: r.id, name: r.for.name }] : [],
      );
      const own = its(item, name, items());
      const whole = item.kind === "Epic" && inside(item.id, items()).length > 0;
      const free = item.stage === "Review" && !item.hold;
      const leased = !!item.lease && Date.parse(item.lease.until) > now;
      // Somebody moved it to Review for an agent, and nobody asked that one for a check. What was
      // put away from triage nobody has to go on with.
      const put = item.suggestion && item.suggestion !== "accepted";
      const byHand =
        free && !put && !open.length && item.reviewer?.kind === "Agent" && item.reviewer.name;
      const heard = new Set<string | undefined>();
      for (const { as, rows } of shown) {
        const review = rows.find((row) => row.id === item.id)?.review;
        const where = `${at}, ${item.id}, ${as.client}`;
        const mine = named.find((r) => r.name === as.agent && as.agent !== name);
        if (as.agent !== name) {
          const can = !!as.full && free && !did(item, as.agent ?? "");
          const may = can && !!mine;
          if (can && byHand === as.agent && !leased)
            // The one they chose has it instead where it may close it, which is counted below.
            expect(
              !review ||
                ("says" in review && told(review.says, "unasked", "unaskedSmall", "named")),
              where,
            ).toBe(true);
          else if (!may) expect(review, where).toBeUndefined();
          else expect(review, where).toMatchObject({ request: mine.id });
          seen.asked += Number(may);
        } else if (free && !whole && (waits || (named.length && !own))) {
          expect(review, where).toMatchObject(waits ? { request: waits.id } : {});
          seen.waits++;
        }
        if (!review || !("says" in review)) continue;
        if (review.wait) {
          // Only the one they chose waits, and only for an agent that is there and can go on (B156).
          expect(as.agent, where).toBe(name);
          const [who = ""] = review.says.split(/ (?:was|were) asked to review this first/);
          const first = who.split(/, | and /);
          const can = shown.filter(({ as, rows }) => {
            const theirs = rows.find((row) => row.id === item.id)?.review;
            return first.includes(as.agent ?? "") && theirs && !("wait" in theirs);
          });
          expect(new Set(can.map(({ as }) => as.agent)), where).toEqual(new Set(first));
          for (const one of first) expect(there.has(one), where).toBe(true);
          seen.first++;
          // Hub leaves an earlier close to it.
          if (roll.chance(0.4)) obey(item, as, review, where);
          continue;
        }
        // What it can only hand on is the owner's already, and so is what it may be first with.
        const { handOver, ownHandOver, ownLead } = waitsSays;
        const hands = [handOver, ownHandOver, ownLead];
        if (!hands.some((one) => review.says.startsWith(one))) heard.add(as.agent);
        if (roll.chance(0.4)) obey(item, as, review, where);
      }
      // The owner has a check of their own on it, or an agent that is there has it, or it counts
      // as theirs because nobody who is there can go on with it.
      const on = waitsOn(b.state.p, item, items(), { review: every, now }, b.state.there ?? []);
      if (
        open.some((r) => r.kind === "verify") ||
        (!open.length && item.stage === "Review" && !whole && !(byHand && !leased))
      )
        continue;
      const acts = [...heard].some((one) => there.has(one ?? ""));
      if (free && !whole) expect(!!on && onOwner(on), `${at}, ${item.id}`).toBe(!acts);
      if (byHand && !whole) {
        // Of those that are there no more than one has it, so nobody checks it twice.
        const has = [...heard].filter((one) => there.has(one ?? ""));
        expect(has.length, `${at}, ${item.id}`).toBeLessThan(2);
        seen.byHand++;
      }
      if (on) seen[onOwner(on) ? (on.kind === "silent" ? "silent" : "theirs") : "free"]++;
    }
  }
  /** Whether an agent sent some work itself in this round, or did a step of it. */
  function did(item: Item, name: string) {
    const { sent: all, from } = round(item.id);
    return (
      all.has(name) ||
      ends.some((one) => {
        const now = items().get(one.step);
        const on = now && step(now, items()) ? workOf(now, items()) : undefined;
        return one.name === name && one.at > from && (one.on === item.id || on === item.id);
      })
    );
  }
  /** Does what a row says, on a copy with an ID of its own, since what is read of one is kept by ID. */
  function obey(item: Item, as: As, row: { request?: string; says: string }, where: string) {
    const { p } = b.state;
    b.state.p = { ...p, id: crypto.randomUUID() };
    const { id } = item;
    const request = row.request ? { request: row.request } : {};
    const act = (action: object) => {
      try {
        b.act({ id, note: "Tried it", ...action } as WorkInput, as);
      } catch (e) {
        throw Error(`${at}: ${JSON.stringify(e)}`);
      }
      return b.item(id).stage;
    };
    const starts = (...words: string[]) => words.some((one) => row.says.startsWith(one));
    const at = `${where}, ${row.says}`;
    if (
      row.says === leadSays.wait(row.says.split(/ (?:was|were) asked/)[0]?.split(/, | and /) ?? [])
    ) {
      // Anybody can still send it back while they wait.
      expect(act({ type: "return", ...request }), at).toBe("Doing");
    } else if (starts(waitsSays.named)) {
      expect(act({ type: "return" }), at).toBe("Doing");
      seen.named++;
    } else if (starts(...closes.map((one) => waitsSays[one]))) {
      expect(act({ type: "close", ...request }), at).toBe("Done");
      seen.does++;
    } else if (starts("Everything under")) {
      expect(row.says).toBe(leadSays.whole(row.says.slice(17, row.says.indexOf(" is done"))));
      expect(act({ type: "close", ...request }), at).toBe("Done");
      seen.whole++;
    } else if (starts("An agent reported")) {
      expect(act({ type: "return" }), at).toBe("Doing");
      seen.problems++;
    } else if (starts(waitsSays.asked)) {
      // It passes the work on, and closes nothing.
      expect(act({ type: "answer", ...request, outcome: "approved" }), at).toBe("Review");
      seen.passed++;
    } else if (starts(waitsSays.handOver, waitsSays.ownHandOver, waitsSays.ownLead)) {
      expect(act({ type: "answer", ...request, outcome: "approved" }), at).toBe("Review");
      expect(openOn(b.state.p, id).at(-1), at).toMatchObject({ kind: "verify" });
    } else expect(starts(waitsSays.ownWithOwner), at).toBe(true);
    b.state.p = p;
  }

  /** One random write. Many are refused, which is part of the point. */
  function anyWrite(): { action: WorkInput; by: As } {
    const list = all();
    const open = list.filter((i) => i.stage !== "Done");
    const review = open.filter((i) => i.stage === "Review");
    const waiting = list.filter((i) => i.suggestion === "open");
    // What the runs would seldom come to: an epic that is ready, and a report beside a package.
    const ready = open.find((i) => {
      const pieces = i.kind === "Epic" ? inside(i.id, items()) : [];
      return pieces.length > 0 && pieces.every(finished);
    });
    const checks = agents.filter(({ agent }) => ready && agent === rule(ready, items()).name);
    if (ready && checks.length && roll.chance(0.2)) {
      const action = { type: "close", id: ready.id, note: "Tried it all" } as WorkInput;
      return { action, by: roll.pick(checks) };
    }
    const beside = waiting.find((i) => !rule(i, items()).inside);
    const leads = agents.filter(({ agent }) => agent === holds()?.name);
    if (beside && leads.length && roll.chance(0.2)) {
      const into = { id: beside.id, under: roll.pick(holds()?.items ?? []) };
      const joins = { type: "triage", outcome: "accept", note: "It belongs there", ...into };
      return { action: joins as WorkInput, by: roll.pick(leads) };
    }
    const item =
      roll.chance(0.08) && waiting.length
        ? roll.pick(waiting)
        : review.length && roll.chance(0.55)
          ? roll.pick(review)
          : roll.pick(roll.chance(0.9) && open.length ? open : list);
    const { id } = item;
    const { name } = rule(item, items());
    const chosen = agents.filter(({ agent }) => agent === name);
    // The one that may close it more often than the others, or little would ever get done.
    const close = item.stage === "Review" && chosen.length > 0 && roll.chance(0.5);
    const by = roll.chance(0.25) ? owner : roll.pick(close ? chosen : agents);
    const holder = agents.find((a) => a.client === item.lease?.client);
    const known = openOn(b.state.p, id);
    const request = roll.pick(known)?.id;
    const fields = fieldsOf(item);
    const place = roll.pick([audio, video, null, null]);
    const under = place ?? roll.pick(list).id;
    const reviewer = roll.pick([
      null,
      { kind: "Agent", name: "Third" },
      { kind: "Agent", name: "Third" },
      { kind: "Agent", name: "Other" },
      { kind: "Agent", name: "Planner" },
      { kind: "Agent", name: "Fixer" },
      { kind: "Human", name: "Ann" },
    ]);
    const edit = (more: object) => ({ type: "edit", id, fields: { ...fields, ...more } });
    const send = {
      type: "review",
      id,
      note: "Ready",
      release: roll.chance(0.7),
      ...(roll.chance(0.06) ? { concerns: ["security"] } : {}),
    };
    const say = (action: object, as = by) => ({ action: action as WorkInput, by: as });
    // Nor to work that somebody moves to Review for an agent that isn't told.
    if (item.stage !== "Done" && item.reviewer?.kind === "Agent" && roll.chance(0.2))
      return say(edit({ stage: "Review" }));
    const act = (action: object) => ({ type: "session", action });
    const move = edit({ parent: place });
    if (!by.agent) {
      const verify = known.find((r) => r.kind === "verify");
      const bug = { id: crypto.randomUUID(), title: "Hum" };
      if (verify && roll.chance(0.4)) {
        const more = roll.chance(0.4) ? { bug } : {};
        const [close, back] = [{ type: "close" }, { type: "return", ...more }];
        const how = { id, note: "It hums", request: verify.id };
        return say({ ...roll.pick([close, back, back]), ...how });
      }
      const inside = list.filter((i) => i.kind === "Issue" && !i.parent).slice(0, 2);
      const start = {
        type: "start",
        objectives: ["Finish it"],
        coordinator: { kind: "Agent", name: roll.pick(["Fixer", "Fixer", "Planner"]) },
        timeZone: "America/New_York",
        length: { type: "minutes", minutes: roll.pick([60, 240, 480]) },
        package: {
          level: roll.pick(levels),
          items: roll.chance(0.6) ? [audio] : inside.map((i) => i.id),
        },
      };
      if (roll.chance(0.25)) {
        const s = holds();
        if (!s) return say(act(start));
        const until = new Date(s.end + 60 * minute).toISOString();
        const extend = { type: "extend", id: s.id, was: new Date(s.end).toISOString(), end: until };
        const [pause, resume] = [
          { type: "pause", id: s.id },
          { type: "resume", id: s.id },
        ];
        return say(act(roll.pick([extend, pause, resume, { type: "finish", id: s.id }])));
      }
      return say(
        roll.pick([
          { type: "level", level: roll.pick(levels), coordinator: roll.pick(names) },
          { type: "level", level: roll.pick([...levels, null]) },
          { type: "level", level: roll.pick([...levels, null]), capability: video },
          { type: "ownerCheck", id, on: !item.ownerCheck && roll.chance(0.4) },
          { type: "answer", id, request, outcome: "approved" },
          { type: "return", id, note: "It hums", request },
          { type: "triage", id, outcome: roll.pick(["accept", "back", "park"]) },
          { type: "create", fields: { kind: "Issue", title: "Work", parent: place } },
          { type: "unhold", id },
          edit({ stage: roll.pick(["To do", "Doing", "Done", "Done"]) }),
          item.kind === "Epic" ? move : edit({ reviewer }),
          move,
          move,
        ]),
      );
    }
    if (holder && roll.chance(0.4)) {
      const next = roll.pick(agents).agent;
      const working = [
        { type: "progress", id, note: "Half way" },
        { type: "handoff", id, worker: { kind: "Agent", name: next }, note: "Yours now" },
        { type: "release", id },
      ];
      return say(roll.chance(0.75) ? send : roll.pick(working), holder);
    }
    const claim = { type: "claim", id, worker: { kind: "Agent", name: by.agent } };
    const note = "Tried it";
    const done = edit({ stage: "Done" });
    const settle: object[] = [
      { type: "close", id, note, request },
      { type: "close", id, note, request },
      { type: "close", id, note },
      { type: "close", id, note, request, doneBy: "Scout" },
      { type: "return", id, note: "It hums", request },
      { type: "return", id, note: "It hums" },
      { type: "answer", id, request, outcome: "approved" },
      { type: "ask", id, kind: "review", for: roll.pick(["Third", "Other", "Planner"]), note },
      done,
    ];
    if (item.stage === "Review" && name === by.agent && sent.get(id)?.agent === name)
      settle.push(...settle.filter((one) => "doneBy" in one));
    const triage = (outcome: string, more: object = {}) => {
      const helper = roll.chance(0.4) ? { doneBy: "Scout" } : {};
      return { type: "triage", id, outcome, note: "Looked at it", ...more, ...helper };
    };
    if (item.suggestion && roll.chance(0.8))
      return say(
        roll.pick([
          triage("accept"),
          triage("accept"),
          triage("accept", { under }),
          triage("merge", { into: roll.pick(list).id }),
          triage(item.suggestion === "open" ? "drop" : "back"),
        ]),
      );
    const change = { field: "parent", from: item.parent ?? null, to: place };
    const filed = { kind: roll.pick(["Issue", "Subtask"]), title: "Step", parent: id };
    const tries: object[] = [
      move,
      move,
      edit({ parent: under }),
      edit({ parent: place, stage: "Done" }),
      { type: "groom", id, change, note: "It belongs there" },
      edit({ reviewer }),
      edit({ reviewer }),
      edit({ reviewer }),
      edit({ reviewer, stage: "Done" }),
      edit({ stage: roll.pick(["To do", "Doing", "Review"]) }),
      done,
      { type: "create", fields: filed },
      { type: "create", fields: filed, creator: { kind: "Agent", name: by.agent } },
      { type: "create", fields: { ...filed, stage: "Done" } },
      {
        ...{ type: "create", suggest: true, origin: roll.pick(["report", "report", "idea"]) },
        fields: { kind: "Issue", title: "Found", parent: roll.pick([place, null]) },
      },
      { type: "dismiss", id },
      { type: "accept", id },
      { type: "ownerCheck", id, on: false },
      { type: "level", level: "delegated", coordinator: by.agent },
      act({ type: "finish", id: session?.id ?? id }),
      { type: "hold", id, reason: "Not yet" },
      { type: "unhold", id },
    ];
    const usual = item.stage === "Review" ? settle : item.stage === "Done" ? tries : [claim];
    return say(roll.pick(roll.chance(0.7) ? usual : tries));
  }
}

test("the runs come to every case often enough to mean something", ({ skip }) => {
  // One run by itself comes to less.
  if (ran < runs) skip();
  const least = {
    ...{ closed: 20, packaged: 5, refused: 80, helped: 2, steps: 4, bugs: 2, taken: 2 },
    ...{ returned: 30, moved: 60, over: 50, back: 8, waits: 50, does: 30, unchosen: 12 },
    ...{ owners: 30, joined: 12, kept: 50, epics: 5, asked: 12, passed: 4, problems: 1, whole: 6 },
    ...{ silent: 3, names: 20, theirs: 2, free: 25, byHand: 10, named: 2, first: 5 },
  };
  if (process.env.SEEN) console.error(seen);
  for (const [what, times] of Object.entries(least))
    expect(seen[what as keyof typeof seen], what).toBeGreaterThanOrEqual(times);
});
