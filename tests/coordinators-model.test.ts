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
 * seeds, on synthetic projects in memory (B63). An area has a level of its own, and work moves in
 * and out of it. In every state finished work is where somebody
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
/**
 * Whether these are one agent: by session in Delegated, by connection at the other levels, and
 * by either of them there in a project that has a Delegated part.
 */
type Tell = "session" | "either" | "grant";
const one = (a: As, b: As, by: Tell) => {
  const [[grant, session], [other, second]] = [parts(a), parts(b)];
  if (by === "grant" || !session || !second) return grant === other;
  return session === second || (by === "either" && grant === other);
};

/** The writes with which an agent says that it did something, and those that answer a check. */
const saysDone = new Set(["review", "progress", "handoff"]);
const answers = new Set(["close", "return"]);

/** What the writes so far come to, kept here as they are accepted. */
type Told = {
  level: (typeof levels)[number];
  /** The area's own level, if it has one. */
  area: (typeof levels)[number] | null;
  /** Who claimed each item last and sent it to review last, who filed it, and all who worked on it. */
  claims: Map<string, As>;
  reviews: Map<string, As>;
  filed: Map<string, As>;
  /** Whom each was handed on to last. */
  named: Map<string, string>;
  worked: Map<string, As[]>;
  concerns: Map<string, boolean>;
  /** Who reported on it, sent it or handed it on since the owner put it To do or it was Done. */
  round: Map<string, As[]>;
  /** Who moved each item from To do to Review by hand last, and how many had worked on it then. */
  started: Map<string, { by: As; after: number }>;
  /** What an agent took out of Done last. It hides no last piece of what the owner wants. */
  out: Set<string>;
  /**
   * The owner's checks they haven't answered: why no agent closes the work while there are
   * any, if that is so. Empty once they have answered one, or moved the work. What a coordinator
   * `handed` to them stays theirs at every level (B138).
   */
  owed: Map<string, Owed[]>;
  /** Items an agent filed under other work: its own steps. */
  steps: Set<string>;
};
type Owed = "handed" | "left" | "concern" | "none";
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
  area: 0,
  beside: 0,
  near: 0,
  undone: 0,
  stays: 0,
  left: 0,
  away: 0,
  itself: 0,
};
let ran = 0;
/** What many steps in a row may take on a busy machine, which is more than a test has by itself. */
const long = 30_000;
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
  long,
);

function run(seed: number) {
  const roll = dice(seed);
  const aside = dice(seed + 1000);
  const b = bench();
  const need = b.need("Stay in tune", { criteria: [{ text: "Within a cent" }] });
  const told: Told = {
    level: "delegated",
    area: "checkpoints",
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
  const area = b.act({ type: "create", fields: { kind: "Epic", title: "Panel" } } as WorkInput);
  b.act({ type: "level", level: "checkpoints", capability: area });
  const items = () => [...workspace(b.state.p).items.values()].filter((i) => i.id !== area);
  // What an agent links with its review keeps nothing open: only what the owner linked does.
  const asked = items().filter((i) => i.cites?.includes(need));
  const linked = new Set(asked.map((i) => i.id));
  // A step that was put away is no step any more: what is done on it is checked by itself.
  const mine = (i: Item) => told.steps.has(i.id) && i.suggestion !== "dismissed";
  /** How much the owner checks some work, and whether any part of the project is Delegated. */
  const levelOf = (i: Item) => {
    const known = workspace(b.state.p).items;
    let top: Item | undefined = i;
    while (top?.parent) top = known.get(top.parent);
    return (top?.id === area && told.area) || told.level;
  };
  const shared = () => told.level === "delegated" || told.area === "delegated";
  const tell = (i: Item): Tell =>
    levelOf(i) === "delegated" ? "session" : shared() ? "either" : "grant";
  /** Whether an agent may have done some work, or filed it with nobody else on it since. */
  const did = (i: Item, who: As) => {
    const { id } = i;
    const mine = (a: As | undefined) => !!a && one(a, who, tell(i));
    const worked = told.worked.get(id) ?? [];
    const first = told.started.get(id);
    const alone =
      (mine(told.filed.get(id)) && worked.every(mine)) ||
      (mine(first?.by) && worked.slice(first?.after).every(mine));
    // Where any part is left to agents, whoever had a hand in it this round did it.
    const joined = shared() && (told.round.get(id) ?? []).some(mine);
    // Handed on to a name, and of that agent nothing more is known.
    const [last, name] = [[told.claims.get(id), told.reviews.get(id)], told.named.get(id)];
    const given = name === who.agent && !last.some((a) => a?.agent === name);
    return alone || joined || given || last.some(mine);
  };
  /** Whether this session sent what is in Review now, its own work or a helper's. */
  const sent = (i: Item, who: As) => {
    const by = told.reviews.get(i.id);
    return !!by && levelOf(i) === "delegated" && one(by, who, "session");
  };
  /** What a coordinator left to the owner, and where any part is Delegated all that is with them. */
  const kept = (i: Item) => {
    const owed = told.owed.get(i.id) ?? [];
    const all = i.reviewer?.kind === "Human" || owed.some((why) => why !== "none");
    return owed.includes("handed") || (shared() && all);
  };
  /** Whether the agent it names to review it had a hand in it, so that nobody comes first. */
  const itself = (i: Item, by: As) => {
    const name = i.reviewer?.name;
    const some = shared() ? (told.round.get(i.id) ?? []) : [];
    const last = shared() ? [told.reviews.get(i.id), told.claims.get(i.id)] : [];
    return [by, ...some, ...last].some((a) => a?.agent === name) || i.worker?.name === name;
  };
  /** What only the owner closes, whoever asks: their mark, a concern, and the last of what they want. */
  const theirs = (i: Item) => kept(i) || always(i);
  const always = (i: Item) => {
    const under = items().filter((s) => s.parent === i.id && mine(s));
    const others = items().filter((o) => o.id !== i.id && linked.has(o.id));
    return (
      levelOf(i) === "hands-on" ||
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
    const [own, only] = [had ? did(had, by) : false, had ? theirs(had) : false];
    const helped = had ? sent(had, by) : false;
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
        if (b.state.pick && shared()) expect(!!spotOn(b.state.p, id), where).toBe(true);
        seen.drawn += Number(!!spotOn(b.state.p, id));
      }
      if (entry.type === "review") {
        keep(id, by, action);
        // It waits for a coordinator exactly where one is connected and could close it, and
        // never while the owner still has to answer their own check of it.
        const named = item.reviewer?.kind === "Agent" && !nobody;
        const open = levelOf(item) === "delegated" && b.state.coordinator && !named;
        const goes = open && !theirs(item) && !owes;
        const wanted = named ? "Agent" : goes ? "Coordinator" : "owner";
        const [asked] = openOn(b.state.p, id);
        expect(asked?.for?.kind ?? "owner", where).toBe(wanted);
        const problem = action.type === "review" && !!action.concerns?.length;
        if (wanted === "owner") owe(id, problem ? "concern" : "none");
        seen.stays += Number(open && owes && !always(item) && item.reviewer?.kind !== "Human");
        seen.itself += Number(nobody);
      }
      if (entry.type === "answer" && own) {
        // From whoever did it this is no verdict.
        const r = b.request((action as { request: string }).request);
        expect(r.resolution?.outcome, where).toBe("ended");
        seen.handed++;
      }
      if (entry.type === "answer" && check(id)?.kind === "verify") {
        const r = b.request((action as { request: string }).request);
        owe(id, r.for?.kind === "Coordinator" ? "handed" : "left");
      }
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
    // Done ends a round, whoever closes it. To do does only when the owner puts it there.
    for (const one of items()) if (one.stage === "Done") told.round.delete(one.id);
    if (had && had.stage !== "To do" && item?.stage === "To do") {
      if (!by.agent) told.round.delete(id);
      else if (told.round.get(id)?.length) seen.undone++;
    }
    if (had && item && had.parent !== item.parent) seen.area++;
    found(where);
  }

  /** The check open on an item: the owner's, or an agent's Review. */
  function check(id: string) {
    return openOn(b.state.p, id).find((r) => r.kind !== "decide");
  }
  function owe(id: string, why: Owed) {
    told.owed.set(id, [...(told.owed.get(id) ?? []), why]);
  }

  /** Takes an accepted write into account. */
  function keep(id: string, by: As, action: WorkInput) {
    const agent = !!by.agent;
    if (action.type === "level" && action.capability) told.area = action.level ?? null;
    else if (action.type === "level") told.level = action.level as Told["level"];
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
          else if (levelOf(item) === "delegated") refused(item, as, at);
          else byHand(item, as, at);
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
  /** Tries to close work that no row tells an agent about. */
  function byHand(item: Item, as: As, at: string) {
    const held = !!item.lease && item.lease.client !== as.client;
    const own = did(item, as);
    const apart = levelOf(item) !== "delegated";
    if (own || theirs(item) || held) {
      // What it couldn't have been refused for if the rules held only in Delegated itself.
      const last = [told.claims.get(item.id), told.reviews.get(item.id), told.filed.get(item.id)];
      const before = last.some((a) => a && one(a, as, "grant")) || always(item) || held;
      seen.beside += Number(apart && !before);
      return refused(item, as, at, own);
    }
    const { p } = b.state;
    b.state.p = { ...p, id: crypto.randomUUID() };
    b.act({ type: "close", id: item.id, note: "Tried it" } as WorkInput, as);
    expect(b.item(item.id).stage, `${at}, ${as.client}`).toBe("Done");
    b.state.p = p;
    seen[item.check ? "near" : "byHand"]++;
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
    // Where neither the last claim nor the last review is its own.
    const last = [told.claims.get(item.id), told.reviews.get(item.id), told.filed.get(item.id)];
    if (moved && !last.some((a) => a && one(a, as, "session"))) seen.mover++;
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
    const own = did(item, as);
    const only = theirs(item);
    expect(row.own ?? false, at).toBe(own);
    const level = levelOf(item);
    const wanted = !r
      ? "first"
      : own
        ? only
          ? "ownHandOver"
          : sent(item, as)
            ? "own"
            : "ownElsewhere"
        : only
          ? "handOver"
          : level === "checkpoints"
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
      if (own && level === "delegated") {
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
      { type: "level", level: roll.pick([...levels, "checkpoints", null]), capability: area },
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
    // In or out of the area, and back to where nobody has started: whoever had a hand in it.
    if (item.kind === "Issue" && roll.chance(0.05)) {
      const parent = item.parent ? undefined : area;
      return { action: { type: "edit", id, fields: { ...now, parent } } as WorkInput, by };
    }
    if (by.agent && item.stage !== "To do" && item.stage !== "Done" && roll.chance(0.05))
      return { action: { type: "edit", id, fields: { ...now, stage: "To do" } } as WorkInput, by };
    const usual = item.stage === "Review" ? settle : item.stage === "Done" ? others : [claim];
    const action = by.agent ? roll.pick(roll.chance(0.75) ? usual : others) : roll.pick(theirs);
    return { action: action as WorkInput, by };
  }
}

/* A bug a failed check filed closes with its own review, which no other work of the owner's does. */

const bugs = { fixed: 0, delegated: 0, checkpoints: 0, "hands-on": 0 };
test(
  "a bug that is with the owner never closes before they answer, whatever the level",
  () => {
    for (let seed = 1; seed <= 30; seed++) {
      const roll = dice(seed);
      const b = bench();
      const make = (kind: string, title: string) =>
        b.act({ type: "create", fields: { kind, title } } as WorkInput);
      const [area, failed] = [make("Epic", "Panel"), make("Issue", "Work")];
      b.move(failed, { stage: "Doing" });
      b.deliver(failed);
      const request = openOn(b.state.p, failed)[0]?.id;
      const bug = crypto.randomUUID();
      b.act({
        type: "return",
        id: failed,
        request,
        note: "It hums",
        bug: { id: bug, title: "Hum" },
      });
      // The levels as set, and whether the owner has had a check of the bug they didn't answer.
      const set: Record<string, string | null> = { project: null, area: null };
      let theirs = false;
      for (let step = 0; step < 60; step++) {
        const had = b.item(bug);
        const by = roll.chance(0.25) ? owner : roll.pick(agents);
        const holder = agents.find((a) => a.client === had.lease?.client);
        const open = openOn(b.state.p, bug)[0];
        const send = {
          type: "review",
          id: bug,
          note: "Ready",
          release: true,
          ...(roll.chance(0.25) ? { concerns: ["security"] } : {}),
        };
        const settle = { id: bug, request: open?.id, note: "Tried it" };
        const stage = roll.pick(["To do", "Doing", "Review"]);
        const where = roll.pick(["project", "area"]);
        const level = roll.pick([...levels, "checkpoints", "hands-on"]);
        const claim = { type: "claim", id: bug, worker: { kind: "Agent", name: by.agent ?? "" } };
        const both = [
          { type: "edit", id: bug, fields: { ...fieldsOf(had), stage } },
          { type: "answer", ...settle, outcome: "approved" },
          { type: "return", ...settle },
        ];
        const [action, as] = by.agent
          ? holder
            ? [send, holder]
            : [roll.pick([claim, claim, claim, claim, { type: "close", ...settle }, ...both]), by]
          : [
              roll.pick([
                { type: "level", level, ...(where === "area" ? { capability: area } : {}) },
                { type: "edit", id: failed, fields: { ...fieldsOf(b.item(failed)), parent: area } },
                ...both,
              ]),
              by,
            ];
        b.state.coordinator = roll.chance(0.7);
        try {
          b.act(action as WorkInput, as);
        } catch {
          continue;
        }
        if (action.type === "level") set[where] = level;
        const [now, check] = [b.item(bug), openOn(b.state.p, bug)[0]];
        const at = `seed ${seed}, step ${step}, ${as.client}: ${JSON.stringify(action)}`;
        if (as.agent && now.stage === "Done" && had.stage !== "Done") {
          // Another agent may close one that waits for the owner only since no agent was there.
          if (action.type === "review") expect(theirs, at).toBe(false);
          bugs.fixed += Number(action.type === "review");
        }
        if (action.type === "review" && theirs) {
          expect([now.stage, check?.kind], at).toEqual(["Review", "verify"]);
          const above = b.item(failed).parent === area ? set.area : null;
          bugs[(above ?? set.project ?? "checkpoints") as Exclude<keyof typeof bugs, "fixed">]++;
        }
        if (!as.agent && (action.type === "return" || now.stage !== had.stage)) theirs = false;
        if (check?.kind === "verify") theirs = true;
      }
    }
    const least = { fixed: 60, delegated: 30, checkpoints: 30, "hands-on": 8 };
    for (const [what, times] of Object.entries(least))
      expect(bugs[what as keyof typeof bugs], what).toBeGreaterThanOrEqual(times);
  },
  long,
);

/*
 * No session settles what it reported itself (B64). Who sorts goes by name and session at every
 * level (B129), and accepting and putting back as who did some work does.
 */

/** Whether one agent reported it: the same name, and the same session where both are known. */
const author = (a: As, b: As) => {
  const [[, session], [, second]] = [parts(a), parts(b)];
  return a.agent === b.agent && (!session || !second || session === second);
};
const triaged = {
  ...{ others: 0, sessions: 0, outside: 0, helper: 0, withdrawn: 0, back: 0, own: 0, advised: 0 },
};
test(
  "no session settles what it reported itself, unless it says that a helper did",
  () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { chance, pick } = dice(seed);
      const b = bench();
      const area = b.act({ type: "create", fields: { kind: "Epic", title: "Panel" } } as WorkInput);
      b.act({ type: "level", level: "delegated" });
      const set: Record<string, string | null> = { project: "delegated", area: null };
      /** Who reported each, who answered it last, and whether it is with the owner. */
      const entries = new Map<string, { by: As; answered?: As; left?: true }>();
      for (let step = 0; step < 80; step++) {
        if (chance(0.1)) {
          const where = pick(["project", "area"]);
          const others = levels.filter((one) => one !== set[where]);
          set[where] = pick(others);
          const on = where === "area" ? { capability: area } : {};
          b.act({ type: "level", level: set[where], ...on } as WorkInput);
        }
        const waits = [...entries.keys()].filter((id) => b.item(id).suggestion === "open");
        const id = pick(waits.length && chance(0.8) ? waits : [...entries.keys()]);
        // The sessions of one connection more often than the others here too.
        const by = chance(0.1) ? owner : pick([...agents.slice(0, 3), ...agents]);
        if (!id || (by.agent && waits.length < 4 && chance(0.4))) {
          if (!by.agent) continue;
          const fields = { kind: "Issue", title: "Hum", parent: pick([null, area]) };
          const report = { type: "create", fields, suggest: true, origin: "report" };
          entries.set(b.act(report as WorkInput, by), { by });
          continue;
        }
        const entry = entries.get(id) as { by: As; answered?: As; left?: true };
        const had = b.item(id);
        const open = had.suggestion === "open";
        const outcome = open ? pick(["accept", "accept", "park", "drop"]) : "back";
        const helper = !!by.agent && chance(0.3);
        const full = chance(0.9);
        const level = (had.parent && set.area) || set.project;
        const shared = Object.values(set).includes("delegated");
        const tell = level === "delegated" ? "session" : shared ? "either" : "grant";
        const strict = one(entry.by, by, tell);
        const own = outcome === "back" ? strict : author(entry.by, by);
        // What the owner put back after an agent had answered it stays with them, and so does what
        // they decided.
        const theirs = !!entry.left || (!open && !entry.answered?.agent);
        const withdraws = outcome === "drop" && (own || strict) && !helper;
        // In Checkpoints a coordinator puts away, and what it would accept it leaves to the owner (B129).
        const sorts = level !== "hands-on" && full && !theirs && own === helper;
        const puts = outcome === "park" || outcome === "drop";
        const accepts = level === "delegated" && (helper || !strict);
        const may =
          withdraws && !(sorts && !own)
            ? level !== "hands-on" && !theirs
            : sorts && (puts || accepts);
        const action = {
          ...{ type: "triage", id, outcome },
          ...(by.agent ? { note: "Looked at it" } : {}),
          ...(helper ? { doneBy: "Scout" } : {}),
        } as WorkInput;
        const where = `seed ${seed}, step ${step}, ${by.client} of ${entry.by.client}'s at ${level}: ${JSON.stringify(action)}`;
        try {
          b.act(action, { ...by, full });
        } catch (e) {
          const why = (e as { why?: string }).why ?? "";
          expect(may && !!by.agent, `${where}: ${why}`).toBe(false);
          if (strict && !helper && /^This was reported (from|under) your/.test(why)) triaged.own++;
          continue;
        }
        if (!by.agent) {
          if (outcome !== "back") entry.answered = by;
          else if (entry.answered?.agent) entry.left = true;
          continue;
        }
        const changed = b.item(id).suggestion !== had.suggestion;
        expect(changed, where).toBe(may);
        if (!changed && sorts && outcome === "accept") entry.left = true;
        if (!changed) triaged.advised++;
        else if (withdraws && !(sorts && !own)) triaged.withdrawn++;
        else if (outcome === "back") triaged.back++;
        else triaged[own ? "helper" : "others"]++;
        const [[grant, session], [mine, other]] = [parts(entry.by), parts(by)];
        const second = changed && !own && grant === mine && session !== other;
        triaged.sessions += Number(second && level === "delegated");
        // At the other levels a second session of one name sorts as well.
        triaged.outside += Number(second && level !== "delegated");
        if (changed && outcome !== "back") entry.answered = by;
      }
    }
    const least = { others: 50, sessions: 10, helper: 12, withdrawn: 12, back: 8, own: 30 };
    for (const [what, times] of Object.entries({ ...least, outside: 5, advised: 40 }))
      expect(triaged[what as keyof typeof triaged], what).toBeGreaterThanOrEqual(times);
  },
  long,
);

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
    byHand: 100,
    mover: 50,
    area: 80,
    beside: 100,
    near: 150,
    undone: 40,
    stays: 15,
    left: 200,
    away: 20,
    itself: 2,
  };
  for (const [what, times] of Object.entries(least))
    expect(seen[what as keyof typeof seen], what).toBeGreaterThanOrEqual(times);
});
