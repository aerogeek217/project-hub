import { expect, test } from "vitest";
import type { Item, WorkInput } from "../packages/contracts/work";
import { fieldsOf, queueFor } from "../packages/core/control";
import { leftWaiting } from "../packages/core/coordinatorPage";
import { waitsSays } from "../packages/core/coordinators";
import { waiting } from "../packages/core/focus";
import { openOn, type Request, spotOn } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { type As, bench, now, owner, refusal } from "./fixtures/requirements";

/*
 * Random writes by sessions of three connections and the owner, mostly in Delegated, from fixed
 * seeds, on synthetic projects in memory (B63). In every state finished work is where somebody
 * finds it, what `queue` says to do about it works, and no agent closes what it did itself
 * without saying that a helper did it. Who did what, the levels and what is the owner's are
 * worked out here from the writes as they are sent, and share no code with the rules.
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

/**
 * Three connections. The first has two sessions, and calls that don't say which they are. The
 * session of the last one has two grants, as when the owner gives it more access on the way.
 */
const agents: As[] = [
  { client: "c/one", agent: "Coordinator" },
  { client: "c/two", agent: "Coordinator" },
  { client: "c", agent: "Coordinator" },
  { client: "d/third", agent: "Third" },
  { client: "g/build", agent: "Builder" },
  { client: "h/build", agent: "Full" },
];
const parts = ({ client }: As) => client.split("/") as [string, string?];
/** Whether these are one agent where sessions count, and where only the connection does. */
const one = (a: As, b: As, sessions: boolean) => {
  const [[grant, session], [other, second]] = [parts(a), parts(b)];
  return sessions && session && second ? session === second : grant === other;
};

/** The writes with which an agent says that it did something, and those that answer a check. */
const saysDone = new Set(["review", "progress", "handoff"]);
const answers = new Set(["close", "return"]);

/** What the writes so far come to, kept here as they are accepted. */
type Told = {
  level: (typeof levels)[number];
  /** Who claimed each item last and sent it to review last, who filed it, and all who worked on it. */
  claims: Map<string, As>;
  reviews: Map<string, As>;
  filed: Map<string, As>;
  /** Whom each was handed on to last. */
  named: Map<string, string>;
  worked: Map<string, As[]>;
  concerns: Map<string, boolean>;
  /** Who reported on it, sent it or handed it on since it was last To do or Done. */
  round: Map<string, As[]>;
  /** Who moved each item from To do to Review by hand last, and how many had worked on it then. */
  started: Map<string, { by: As; after: number }>;
  /** What an agent took out of Done last. It hides no last piece of what the owner wants. */
  out: Set<string>;
  /**
   * The owner's checks they haven't answered: why no agent closes the work while there are
   * any, if that is so. Empty once they have answered one, or moved the work.
   */
  owed: Map<string, ("left" | "concern" | "none")[]>;
  /** Items an agent filed under other work: its own steps. */
  steps: Set<string>;
};
const levels = ["delegated", "delegated", "delegated", "checkpoints", "hands-on"] as const;
const seen = {
  waits: 0,
  owners: 0,
  held: 0,
  named: 0,
  own: 0,
  closed: 0,
  helped: 0,
  handed: 0,
  returned: 0,
  handOver: 0,
  small: 0,
  first: 0,
  drawn: 0,
  sessions: 0,
  late: 0,
  joined: 0,
  byHand: 0,
  mover: 0,
  stays: 0,
  left: 0,
  away: 0,
  itself: 0,
};
let ran = 0;
const runs = 14;
const seeds = 5;
const steps = 90;

const each = Array.from({ length: runs }, (_, run) => [run * seeds + 1, (run + 1) * seeds]);
test.each(each)(
  "in every state finished work is where somebody finds it, and what they are told to do works: seeds %i to %i",
  (first = 0, last = 0) => {
    for (let seed = first; seed <= last; seed++) run(seed);
    ran++;
  },
);

function run(seed: number) {
  const roll = dice(seed);
  const aside = dice(seed + 1000);
  const b = bench();
  const need = b.need("Stay in tune", { criteria: [{ text: "Within a cent" }] });
  const told: Told = {
    level: "delegated",
    claims: new Map(),
    reviews: new Map(),
    filed: new Map(),
    named: new Map(),
    worked: new Map(),
    concerns: new Map(),
    round: new Map(),
    started: new Map(),
    out: new Set(),
    owed: new Map(),
    steps: new Set(),
  };
  b.act({ type: "level", level: "delegated" });
  b.state.coordinator = true;
  for (const more of [{ cites: [need] }, { cites: [need] }, {}, {}])
    b.act({ type: "create", fields: { kind: "Issue", title: "Work" }, ...more } as WorkInput);
  const items = () => [...workspace(b.state.p).items.values()];
  // What an agent links with its review keeps nothing open: only what the owner linked does.
  const asked = items().filter((i) => i.cites?.includes(need));
  const linked = new Set(asked.map((i) => i.id));
  // A step that was put away is no step any more: what is done on it is checked by itself.
  const mine = (i: Item) => told.steps.has(i.id) && i.suggestion !== "dismissed";
  /** Whether an agent may have done some work, or filed it with nobody else on it since. */
  const did = (id: string, who: As) => {
    const mine = (a: As | undefined) => !!a && one(a, who, told.level === "delegated");
    const worked = told.worked.get(id) ?? [];
    const first = told.started.get(id);
    const alone =
      (mine(told.filed.get(id)) && worked.every(mine)) ||
      (mine(first?.by) && worked.slice(first?.after).every(mine));
    // Where agents check each other, whoever had a hand in it this round did it.
    const joined = told.level === "delegated" && (told.round.get(id) ?? []).some(mine);
    // Handed on to a name, and of that agent nothing more is known.
    const [last, name] = [[told.claims.get(id), told.reviews.get(id)], told.named.get(id)];
    const given = name === who.agent && !last.some((a) => a?.agent === name);
    return alone || joined || given || last.some(mine);
  };
  /** Whether this session sent what is in Review now, its own work or a helper's. */
  const sent = (id: string, who: As) => {
    const by = told.reviews.get(id);
    return !!by && told.level === "delegated" && one(by, who, true);
  };
  /** What somebody left to the owner in Delegated, or a person has to check. */
  const kept = (i: Item) =>
    told.level === "delegated" &&
    (i.reviewer?.kind === "Human" || (told.owed.get(i.id) ?? []).some((why) => why !== "none"));
  /** Whether the agent it names to review it had a hand in it, so that nobody comes first. */
  const itself = (i: Item, by: As) => {
    const name = i.reviewer?.name;
    const some = told.level === "delegated" ? (told.round.get(i.id) ?? []) : [];
    const last = told.level === "delegated" ? [told.reviews.get(i.id), told.claims.get(i.id)] : [];
    return [by, ...some, ...last].some((a) => a?.agent === name) || i.worker?.name === name;
  };
  /** What only the owner closes, whoever asks: their mark, a concern, and the last of what they want. */
  const theirs = (i: Item) => kept(i) || always(i);
  const always = (i: Item) => {
    const under = items().filter((s) => s.parent === i.id && mine(s));
    const others = items().filter((o) => o.id !== i.id && linked.has(o.id));
    return (
      told.level === "hands-on" ||
      !!i.ownerCheck ||
      [i, ...under].some((s) => told.concerns.get(s.id)) ||
      (!!i.cites?.includes(need) && others.every((o) => o.stage === "Done" || told.out.has(o.id)))
    );
  };

  for (let step = 0; step < steps; step++) {
    const before = b.state.p;
    const was = new Map(items().map((i) => [i.id, i]));
    if (roll.chance(0.05)) b.state.coordinator = roll.chance(0.85);
    b.state.pick = roll.chance(0.3);
    const { action, by } = anyWrite();
    const where = `seed ${seed}, step ${step}, ${by.client}: ${JSON.stringify(action)}`;
    const id = "id" in action ? (action.id as string) : "";
    const had = was.get(id);
    const [own, only] = [had ? did(id, by) : false, had ? theirs(had) : false];
    const helped = had ? sent(id, by) : false;
    const nobody = had?.reviewer?.kind === "Agent" && itself(had, by);
    const owes = (told.owed.get(id) ?? []).length > 0;
    try {
      b.act(action, by);
    } catch (e) {
      expect(b.state.p, where).toBe(before);
      const why = (e as { why?: string }).why ?? "";
      if (/so there is nothing left to check\.$/.test(why)) seen.late++;
      continue;
    }
    const entry = b.state.p.history.at(-1)?.work;
    const item = workspace(b.state.p).items.get(id);
    if (had?.stage === "Done" && item?.stage !== "Done") {
      if (by.agent) told.out.add(id);
      else told.out.delete(id);
    }
    if (by.agent && entry && had && item && !mine(had)) {
      if (item.stage === "Done" && had.stage !== "Done") {
        // Nothing of the owner's is closed by an agent, and nothing of its own by itself, unless
        // it says in Delegated that a helper did it. Hub keeps what it said, and nothing it didn't.
        expect(only, where).toBe(false);
        const said = "doneBy" in action ? action.doneBy : undefined;
        expect(!!said, where).toBe(own);
        // Its word counts for what its own session sent, and never for what another did.
        if (own) expect(helped, where).toBe(true);
        const { doneBy, unchecked } = entry as { doneBy?: string; unchecked?: true };
        expect([doneBy, unchecked], where).toEqual([said, true]);
        seen[own ? "helped" : "closed"]++;
        const [grant, session] = parts(told.reviews.get(id) ?? by);
        const [mine, other] = parts(by);
        seen.sessions += Number(!own && grant === mine && session !== other);
        if (b.state.pick && told.level === "delegated")
          expect(!!spotOn(b.state.p, id), where).toBe(true);
        seen.drawn += Number(!!spotOn(b.state.p, id));
      }
      if (entry.type === "review") {
        keep(id, by, action);
        // It waits for a coordinator exactly where one is connected and could close it, and
        // never while the owner still has to answer their own check of it.
        const named = item.reviewer?.kind === "Agent" && !nobody;
        const goes =
          told.level === "delegated" && b.state.coordinator && !named && !theirs(item) && !owes;
        const wanted = named ? "Agent" : goes ? "Coordinator" : "owner";
        const [asked] = openOn(b.state.p, id);
        expect(asked?.for?.kind ?? "owner", where).toBe(wanted);
        const problem = action.type === "review" && !!action.concerns?.length;
        if (wanted === "owner") owe(id, problem ? "concern" : "none");
        const others = told.level === "delegated" && b.state.coordinator && !named;
        seen.stays += Number(others && owes && !always(item) && item.reviewer?.kind !== "Human");
        seen.itself += Number(nobody);
      }
      if (entry.type === "answer" && own) {
        // From whoever did it this is no verdict.
        const r = b.request((action as { request: string }).request);
        expect(r.resolution?.outcome, where).toBe("ended");
        seen.handed++;
      }
      if (entry.type === "answer" && check(id)?.kind === "verify") owe(id, "left");
      if (entry.type === "return") seen.returned++;
    }
    keep(id, by, action);
    // Moved to Review by hand it is as good as sent, but for the owner, whose move is nobody's.
    if (by.agent && action.type === "edit" && had?.stage !== "Review" && item?.stage === "Review") {
      told.round.set(id, [...(told.round.get(id) ?? []), by]);
      const after = (told.worked.get(id) ?? []).length;
      if (had?.stage === "To do") told.started.set(id, { by, after });
    }
    // Handed to themselves, the owner has taken it over. Any other answer of theirs is one.
    const over = !by.agent && action.type === "answer" && check(id)?.kind === "verify";
    if (over) owe(id, "left");
    else if (!by.agent && had && (answers.has(action.type) || had.stage !== item?.stage))
      told.owed.delete(id);
    for (const one of items())
      if (one.stage === "To do" || one.stage === "Done") told.round.delete(one.id);
    found(where);
  }

  /** The check open on an item: the owner's, or an agent's Review. */
  function check(id: string) {
    return openOn(b.state.p, id).find((r) => r.kind !== "decide");
  }
  function owe(id: string, why: "left" | "concern" | "none") {
    told.owed.set(id, [...(told.owed.get(id) ?? []), why]);
  }

  /** Takes an accepted write into account. */
  function keep(id: string, by: As, action: WorkInput) {
    const agent = !!by.agent;
    if (action.type === "level") told.level = action.level as Told["level"];
    if (action.type === "claim" || action.type === "review")
      told.worked.set(id, [...(told.worked.get(id) ?? []), by]);
    if (saysDone.has(action.type) && agent) told.round.set(id, [...(told.round.get(id) ?? []), by]);
    if (action.type === "handoff") told.named.set(id, action.worker.name);
    if (action.type === "claim") {
      told.claims.set(id, by);
      told.named.delete(id);
    }
    if (action.type === "review") {
      told.reviews.set(id, by);
      told.concerns.set(id, !!action.concerns?.length);
    }
    if (action.type === "create" && agent) {
      const made = items().at(-1)?.id as string;
      told.filed.set(made, by);
      if (action.fields.parent) told.steps.add(made);
    }
  }

  /** Where every piece of finished work is, and that whoever finds it can do what they are told. */
  function found(where: string) {
    const { p, standard } = b.state;
    const later = now.getTime() + 2 * 86_400_000;
    const quiet = leftWaiting([p], { standard, coordinator: b.state.coordinator, now: later });
    const rows = (as: As) =>
      queueFor([p], as.agent ?? "", as.client, standard, now.getTime(), { full: true });
    const queues = agents.map((as) => ({ as, rows: rows(as) }));
    for (const item of items()) {
      if (item.stage !== "Review" || mine(item)) continue;
      const at = `${where}, ${item.id}`;
      const open = openOn(p, item).filter((r) => r.kind !== "decide");
      const r = open.find((one) => one.for?.kind === "Coordinator");
      const names = open.flatMap((one) => (one.for?.kind === "Agent" ? [one.for.name] : []));
      const review = (as: As) =>
        queues.find((q) => q.as === as)?.rows.find((row) => row.id === item.id)?.review;
      // After two days what waits for a coordinator is in the quiet row, whatever keeps it there.
      expect(
        quiet.some((one) => one.item.id === item.id),
        at,
      ).toBe(!!r);
      if (item.hold) {
        seen.held++;
        // Only an agent that is asked by name still sees it, as before.
        for (const as of agents)
          if (!names.includes(as.agent ?? "")) expect(review(as), at).toBeUndefined();
        continue;
      }
      if (names.length) {
        seen.named++;
        continue;
      }
      if (!item.check) {
        // Moved there by hand. No row says so, and the agents that had no hand in it may close it.
        for (const as of agents) byHand(item, as, at);
        continue;
      }
      if (!r) {
        // With no coordinator to wait for it is the owner's, and in Needs you.
        expect(waiting(item), at).toBe(true);
        seen.owners++;
        for (const as of agents) {
          const row = review(as);
          if (row) act(item, as, row as Row, undefined, at);
          // Whoever isn't told that it may close this can't.
          else if (told.level === "delegated") refused(item, as, at);
        }
        if (kept(item)) seen.left++;
        continue;
      }
      // It is in the queue of every agent with full access, and one of them does as it is told.
      expect(waiting(item), at).toBe(false);
      seen.waits++;
      for (const as of agents) expect(review(as), at).toMatchObject({ request: r.id });
      const as = aside.pick(agents);
      act(item, as, review(as) as Row, r, at);
    }
  }
  function byHand(item: Item, as: As, at: string) {
    if (told.level !== "delegated") return;
    const held = !!item.lease && item.lease.client !== as.client;
    const own = did(item.id, as);
    if (own || theirs(item) || held) return refused(item, as, at, own);
    const { p } = b.state;
    b.state.p = { ...p, id: crypto.randomUUID() };
    b.act({ type: "close", id: item.id, note: "Tried it" } as WorkInput, as);
    expect(b.item(item.id).stage, `${at}, ${as.client}`).toBe("Done");
    b.state.p = p;
    seen.byHand++;
  }
  type Row = { own?: true; says: string };
  function refused(item: Item, as: As, at: string, moved = false) {
    const { p } = b.state;
    b.state.p = { ...p, id: crypto.randomUUID() };
    const close = { type: "close", id: item.id, note: "Tried it" } as WorkInput;
    expect(["forbidden", "claimed"], `${at}, ${as.client}`).toContain(
      refusal(() => b.act(close, as)).reason,
    );
    b.state.p = p;
    // Where all it did was to move it there.
    const last = [told.claims.get(item.id), told.reviews.get(item.id), told.filed.get(item.id)];
    if (moved && !last.some((a) => a && one(a, as, true))) seen.mover++;
  }

  /** Does what a row says, on a copy, and what it says not to. */
  function act(item: Item, as: As, row: Row, r: Request | undefined, where: string) {
    const { state } = b;
    const { p } = state;
    const at = `${where}, ${as.client} reads: ${row.says}`;
    // Under an ID of its own, since what is read from a project's history is kept by ID.
    const on = (write: () => unknown) => {
      state.p = { ...p, id: crypto.randomUUID() };
      write();
      const after = workspace(state.p).items.get(item.id);
      state.p = p;
      return after as Item;
    };
    const request = r ? { request: r.id } : {};
    const close = (more: object = {}) =>
      b.act({ type: "close", id: item.id, note: "Tried it", ...request, ...more } as WorkInput, as);
    const hand = () =>
      b.act({ type: "answer", id: item.id, outcome: "approved", ...request } as WorkInput, as);
    const own = did(item.id, as);
    const only = theirs(item);
    expect(row.own ?? false, at).toBe(own);
    const checkpoints = told.level === "checkpoints";
    const wanted = !r
      ? "first"
      : own
        ? only
          ? "ownHandOver"
          : sent(item.id, as)
            ? "own"
            : "ownElsewhere"
        : only
          ? "handOver"
          : checkpoints
            ? "small"
            : "close";
    // Which check to pass is part of it, so that nobody leaves it out.
    expect(row.says, at).toBe(`${waitsSays[wanted]}${r ? ` Pass request: ${r.id}.` : ""}`);
    if (wanted === "first" || wanted === "small" || wanted === "close")
      expect(on(close).stage, at).toBe("Done");
    else if (wanted === "own") {
      expect(on(() => close({ doneBy: "Helper" })).stage, at).toBe("Done");
      expect(refusal(() => on(close)).why, at).toMatch(
        /^Work can't be closed by the agent that did/,
      );
      state.p = p;
    } else {
      expect(refusal(() => on(close)).reason, at).toBe("forbidden");
      state.p = p;
      if (own && told.level === "delegated") {
        // Nor on its word that a helper did it, when another session sent it.
        expect(["invalid", "forbidden"], at).toContain(
          refusal(() => on(() => close({ doneBy: "Helper" }))).reason,
        );
        state.p = p;
        if (wanted === "ownElsewhere") seen.joined++;
      }
    }
    if (item.suggestion === "dismissed") seen.away++;
    if (r) {
      // Handed over, it is in Needs you at once. Sent back, it is nobody's to check.
      expect(waiting(on(hand)), at).toBe(true);
      const sent = { type: "return", id: item.id, note: "It hums", ...request } as WorkInput;
      expect(on(() => b.act(sent, as)).stage, at).toBe("Doing");
    }
    if (own) seen.own++;
    if (wanted === "handOver" || wanted === "small" || wanted === "first") seen[wanted]++;
  }

  /** One random write. Many are refused, which is part of the point. */
  function anyWrite(): { action: WorkInput; by: As } {
    const all = items();
    const open = all.filter((i) => i.stage !== "Done");
    const review = open.filter((i) => i.stage === "Review");
    const item = roll.pick(
      review.length && roll.chance(0.5) ? review : open.length && roll.chance(0.9) ? open : all,
    );
    const { id } = item;
    // The sessions of one connection more often than the others, since they check each other.
    const by = roll.chance(0.25) ? owner : roll.pick([...agents.slice(0, 2), ...agents]);
    const holder = agents.find((a) => a.client === item.lease?.client);
    const known = openOn(b.state.p, id);
    // Now and then one that is settled already.
    const old = b.state.p.history
      .flatMap(({ work: w }) => (w && "resolve" in w && w.resolve ? w.resolve : []))
      .map((r) => r.id)
      .filter((one) => b.request(one).on === id);
    const request = roll.chance(0.2) && old.length ? roll.pick(old) : roll.pick(known)?.id;
    const now = fieldsOf(item);
    const worker = { kind: "Agent", name: by.agent ?? "Builder" };
    const met = { requirement: need, criterion: 1, met: "yes", evidence: "Measured it" };
    const send = {
      type: "review",
      id,
      note: "Ready",
      release: roll.chance(0.7),
      ...(roll.chance(0.08) ? { concerns: ["security"] } : {}),
      ...(roll.chance(0.08) ? { verify: { criteria: [met] } } : {}),
    };
    if (holder && by.agent && roll.chance(0.7)) return { action: send as WorkInput, by: holder };
    const claim = { type: "claim", id, worker };
    const settle: object[] = [
      { type: "close", id, note: "Tried it", request },
      { type: "close", id, note: "Tried it", request },
      { type: "close", id, note: "Tried it", request, doneBy: "Helper" },
      { type: "close", id, note: "Tried it" },
      { type: "return", id, note: "It hums", request },
      { type: "answer", id, request, outcome: "approved" },
    ];
    const reviewer = roll.pick([
      null,
      null,
      { kind: "Agent", name: "Fourth" },
      { kind: "Agent", name: "Third" },
      { kind: "Agent", name: "Coordinator" },
      { kind: "Human", name: "Alex" },
    ]);
    const theirs: object[] = [
      { type: "level", level: roll.pick(levels) },
      { type: "level", level: "delegated" },
      item.hold || roll.chance(0.6)
        ? { type: "unhold", id }
        : { type: "hold", id, reason: "Not yet" },
      { type: "unhold", id },
      { type: "level", level: roll.pick(levels) },
      { type: "ownerCheck", id, on: !item.ownerCheck && roll.chance(0.5) },
      {
        type: "edit",
        id,
        fields: { ...now, stage: roll.pick(["To do", "Doing", "Review", "Done"]) },
      },
      { type: "edit", id, fields: { ...now, reviewer } },
      { type: "close", id, request },
      { type: "return", id, note: "It hums", request },
      { type: "answer", id, request, outcome: "approved" },
      { type: "create", fields: { kind: "Issue", title: "Work" } },
    ];
    // The owner answers what waits for them, or nothing would come back to a coordinator.
    const verify = known.find((r) => r.kind === "verify");
    if (!by.agent && verify && roll.chance(0.7)) {
      const answer = { type: roll.pick(["close", "return", "return"]), id, note: "It hums" };
      return { action: { ...answer, request: verify.id } as WorkInput, by };
    }
    const step = { kind: "Subtask", title: "Step", parent: id };
    const next = roll.pick(agents).agent;
    const working: object[] = [
      { type: "progress", id, note: "Half way" },
      { type: "handoff", id, worker: { kind: "Agent", name: next }, note: "Yours now" },
      { type: "release", id },
    ];
    if (holder && by.agent && roll.chance(0.3))
      return { action: roll.pick(working) as WorkInput, by: holder };
    const others: object[] = [
      claim,
      send,
      // Put away, and then somebody does it all the same. Linked work only the owner puts away.
      ...(item.cites ? [] : [{ type: "dismiss", id }]),
      { type: "ask", id, kind: "review", for: "Fourth" },
      { type: "create", fields: step },
      { type: "create", fields: { kind: "Issue", title: "Work" } },
      { type: "edit", id, fields: { ...now, stage: "Done" } },
      { type: "edit", id, fields: { ...now, stage: "Review" } },
    ];
    const usual = item.stage === "Review" ? settle : item.stage === "Done" ? others : [claim];
    const action = by.agent ? roll.pick(roll.chance(0.75) ? usual : others) : roll.pick(theirs);
    return { action: action as WorkInput, by };
  }
}

test("the runs come to every case often enough to mean something", ({ skip }) => {
  // One run by itself comes to less.
  if (ran < runs) skip();
  const least = {
    waits: 600,
    owners: 200,
    held: 60,
    named: 30,
    own: 150,
    closed: 60,
    helped: 15,
    handed: 10,
    returned: 20,
    handOver: 20,
    small: 15,
    first: 40,
    drawn: 15,
    sessions: 10,
    late: 15,
    joined: 40,
    stays: 15,
    left: 200,
    away: 20,
    itself: 2,
  };
  for (const [what, times] of Object.entries(least))
    expect(seen[what as keyof typeof seen], what).toBeGreaterThanOrEqual(times);
});
