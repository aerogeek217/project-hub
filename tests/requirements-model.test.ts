import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Requirement } from "../packages/contracts/requirements";
import type { Item, WorkInput } from "../packages/contracts/work";
import { checksOf, foundBugs } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { openOn, type Request, requests } from "../packages/core/requests";
import { requirements } from "../packages/core/requirements";
import { workspace } from "../packages/core/work";
import { type As, bench, owner, refusal, texts } from "./fixtures/requirements";

/*
 * Random writes by agents and the owner, from fixed seeds, on synthetic projects in
 * memory (B62). Whatever comes in whatever order, no agent's write may finish a user
 * requirement, and nothing may read Verified that the owner hasn't checked as it reads
 * now. The rules are worked out here from the history alone, apart from the code they
 * hold, so a mistake there can't hide itself.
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
  const some = <T>(list: readonly T[], p = 0.5) => list.filter(() => chance(p));
  return { chance, pick, some };
}

/**
 * What the history alone says of the user requirements and their links, by the rules as
 * SECURITY and the plan put them. It reads every entry in order and keeps no revisions.
 */
function told(p: Project) {
  const items = new Map<string, Item>();
  const records = new Map<string, Requirement>();
  const agentMade = new Set<string>();
  /** Requirements the owner said are met, as they read now. */
  const checked = new Set<string>();
  /** The work of each that counted when the owner last said so. */
  const seen = new Map<string, Set<string>>();
  /** Links whose work has left Done since the owner last checked the requirement. */
  const reopened = new Map<string, Set<string>>();
  const kindOf = (id: string | null) => (id ? items.get(id)?.kind : undefined);
  /** The owner's issues and subtasks once they are planned, but no step of an agent's own. */
  const counts = (i: Item) => {
    const above = kindOf(i.parent);
    const step =
      i.kind === "Subtask" &&
      agentMade.has(i.id) &&
      !i.ownerCheck &&
      !i.suggestion &&
      (above === "Issue" || above === "Subtask");
    const planned = !i.suggestion || i.suggestion === "accepted";
    return (i.kind === "Issue" || i.kind === "Subtask") && planned && !step;
  };
  const text = ({ title, statement, criteria }: Requirement) =>
    JSON.stringify([title, statement, criteria]);
  for (const { work: w, actor } of p.history) {
    if (w?.type === "requirement") {
      const { requirement: record, act, same } = w;
      const { id } = record;
      const had = records.get(id);
      records.set(id, record);
      if ((had && text(had) !== text(record) && !same) || act === "fail") checked.delete(id);
      if (act !== "verify" || actor !== "Owner") continue;
      checked.add(id);
      reopened.delete(id);
      const work = [...items.values()].filter((i) => i.cites?.includes(id) && counts(i));
      seen.set(id, new Set(work.map((i) => i.id)));
    } else if (w && "item" in w) {
      const { item } = w;
      if (w.type === "create" && (actor === "Agent" || item.creator?.kind === "Agent"))
        agentMade.add(item.id);
      const was = items.get(item.id);
      const left = was?.stage === "Done" && item.stage !== "Done";
      const counting = was && counts(was);
      items.set(item.id, item);
      for (const id of records.keys()) {
        const links = reopened.get(id) ?? new Set();
        if (!item.cites?.includes(id)) links.delete(item.id);
        else if (left && (counting || seen.get(id)?.has(item.id))) links.add(item.id);
        if (links.size) reopened.set(id, links);
        else reopened.delete(id);
      }
    }
  }
  const linked = [...items.values()].flatMap((i) => (i.cites ?? []).map((id) => ({ id, i })));
  const accepted = [...records.values()].filter((r) => r.state === "accepted");
  return {
    /** User requirements with work of the owner's, all of it Done. */
    finished: accepted
      .filter((r) => r.for === "user")
      .filter((r) => {
        const work = linked.filter(({ id, i }) => id === r.id && counts(i));
        return work.length > 0 && work.every(({ i }) => i.stage === "Done");
      })
      .map((r) => r.id),
    /** Requirements the owner checked as they read now, with nothing reopened since. */
    verified: accepted.filter((r) => checked.has(r.id) && !reopened.has(r.id)).map((r) => r.id),
    /** Each link, and whether its work counts. */
    links: new Map(linked.map(({ id, i }) => [`${i.id} ${id}`, counts(i)])),
  };
}

const seeds = 110;
const steps = 60;
const agents: As[] = [
  { client: "g/one", agent: "Builder" },
  { client: "c/one", agent: "Coordinator" },
  { client: "d/one", agent: "Third" },
];
/** One random write, as an action and who makes it. Many are refused, which is part of the point. */
function anyWrite(b: ReturnType<typeof bench>, { chance, pick, some }: ReturnType<typeof dice>) {
  const { p } = b.state;
  const items = [...workspace(p).items.values()];
  const views = [...requirements(p).values()];
  // Mostly work for a requirement, and mostly by the agent that holds it, so writes get somewhere.
  const serving = items.filter((i) => i.cites && i.stage !== "Done");
  const item = pick(serving.length && chance(0.7) ? serving : items);
  const holder = agents.find((a) => a.client === item.lease?.client);
  const by = chance(0.3) ? owner : holder && chance(0.6) ? holder : pick(agents);
  const agent = by.agent;
  const view = pick(views);
  const cites = some(views, 0.3).map((v) => v.record.id);
  const linked = cites.length ? { cites: cites.slice(0, 3) } : {};
  const id = item.id;
  const now = fieldsOf(item);
  const open = openOn(p, id);
  const request = pick(open)?.id;
  const stage = pick(["To do", "Doing", "Review", "Done"] as const);
  const report = views
    .flatMap((v) => v.record.criteria.map((c) => [v.record.id, c.n] as const))
    .filter(() => chance(0.2))
    .map(([requirement, criterion]) => ({ requirement, criterion, met: pick(["yes", "no"]) }));
  const fresh = () => crypto.randomUUID();
  const bug = { id: fresh(), title: "Bug" };
  const followUps = [{ id: fresh(), title: "Next", ...linked }];
  /** Bugs under some work, now and then with something that is none. */
  const bugsUnder = (on: string[]) => {
    const found = items.filter((i) => i.found && i.parent && on.includes(i.parent));
    const some = [...found.filter((i) => i.stage !== "Done"), ...(chance(0.1) ? [item] : [])];
    return some.map((i) => i.id).slice(0, 10);
  };
  const extras = (on: string[]) => {
    const closes = chance(0.6) ? bugsUnder(on) : [];
    return { ...(closes.length ? { closes } : {}), ...(chance(0.3) ? { followUps } : {}) };
  };
  const wording = (v: typeof view) => v.wording;
  const picked = chance(0.3) ? some(views, 0.4).slice(0, 4) : [view];
  const answers = picked.length ? picked : [view];
  const asked = [...requests(p).values()].filter((r) => r.kind === "verify" && !r.resolution);
  const serves = asked.filter((r) => answers.some((v) => v.work.includes(r.on)));
  /** The owner's check of some whole requirements: each met or not, some pieces accepted, some not. */
  const whole = () => {
    const pieces = (chance(0.8) ? serves : some(asked)).slice(0, 10);
    const says = answers.map((v) => ({ v, met: chance(0.65) }));
    const back = pieces.filter(() => chance(0.5)).map((r) => r.id);
    const failed = says.some(({ met }) => !met);
    return {
      type: "verify",
      requests: pieces.map((r) => r.id),
      requirements: says.map(({ v, met }) => ({
        id: v.record.id,
        wording: wording(v),
        met,
        ...(met || !v.record.criteria.length ? {} : { unmet: [v.record.criteria[0]?.n] }),
      })),
      ...extras(pieces.map((r) => r.on)),
      ...(failed ? { note: "No", back, ...(chance(0.5) ? { bug } : {}) } : {}),
    };
  };
  /** Things anyone might send, whether or not they may. */
  const actions: object[] = [
    { type: "claim", id, worker: { kind: "Agent", name: agent ?? "Builder" } },
    { type: "claim", id, worker: { kind: "Agent", name: agent ?? "Builder" } },
    {
      type: "review",
      id,
      note: "Ready",
      release: chance(0.7),
      ...(chance(0.15) ? { concerns: ["security"] } : {}),
      ...(report.length && chance(0.4) ? { verify: { criteria: report } } : {}),
    },
    { type: "review", id, note: "Ready", release: true },
    { type: "close", id },
    { type: "close", id, ...(request ? { request } : {}) },
    { type: "close", id, ...(request ? { request, ...extras([id]) } : {}) },
    {
      type: "return",
      id,
      note: "Again",
      ...(request ? { request, ...(agent ? {} : { bug }) } : {}),
    },
    { type: "edit", id, fields: { ...now, stage } },
    { type: "edit", id, fields: { ...now, stage: "Done" } },
    {
      type: "edit",
      id,
      fields: { ...now, parent: pick([null, ...items.map((i) => i.id)]) },
    },
    {
      type: "edit",
      id,
      fields: {
        ...now,
        milestone: pick([null, ...items.filter((i) => i.kind === "Milestone").map((i) => i.id)]),
      },
    },
    { type: "create", fields: { kind: "Issue", title: "Work", stage }, ...linked },
    {
      type: "create",
      fields: { kind: pick(["Epic", "Milestone"]), title: "Group" },
      ...(chance(0.3) ? linked : {}),
    },
    { type: "create", fields: { kind: "Issue", title: "Finding" }, suggest: true, ...linked },
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: id, stage }, ...linked },
    { type: "accept", id },
    { type: "dismiss", id },
    { type: "cite", id, add: cites.length ? cites : [view.record.id] },
    { type: "cite", id, remove: item.cites?.slice(0, 1) ?? [view.record.id] },
    { type: "answer", id, request: request ?? fresh(), outcome: "approved" },
    { type: "ask", id, kind: "review", note: "Look", for: pick(agents).agent },
    { type: "propose", fields: { title: "Idea" }, why: "It came up" },
    { type: "propose", of: view.record.id, fields: { title: `Idea ${items.length}` }, why: "So" },
    { type: "requirement", id: view.record.id, state: pick(["accepted", "deferred", "dropped"]) },
    { type: "requirement", id: view.record.id, state: "accepted" },
    {
      type: "requirement",
      id: view.record.id,
      fields: pick<object>([
        { title: `Need ${items.length}` },
        { criteria: [...view.record.criteria.map(({ n }) => ({ n })), { text: "New" }] },
        { criteria: view.record.criteria.slice(1).map(({ n }) => ({ n })) },
        { capability: pick([null, ...items.filter((i) => i.kind === "Epic").map((i) => i.id)]) },
      ]),
      ...(chance(0.5) ? { same: true } : {}),
    },
    {
      type: "settle",
      id: view.record.id,
      proposal: view.proposal?.revision ?? 1,
      ...(chance(0.7)
        ? { outcome: "accept", read: view.record.revision, ...(chance(0.5) ? { same: true } : {}) }
        : { outcome: pick(["keep", "drop"]) }),
    },
    whole(),
    whole(),
    { type: "ownerCheck", id, on: !item.ownerCheck },
    { type: "hold", id, reason: "Wait" },
    { type: "unhold", id },
    { type: "unhold", id },
  ];
  // What usually comes next: agents claim, deliver and close, and the owner checks.
  const next = !agent
    ? ["verify", "verify", "close", "return"]
    : item.stage === "Review"
      ? ["close"]
      : [item.lease ? "review" : "claim"];
  const usual = actions.filter((a) => next.includes((a as { type: string }).type));
  return { action: pick(chance(0.5) ? usual : actions) as WorkInput, by };
}

test("no agent's write finishes a user requirement, and only the owner's review verifies one (B62)", () => {
  const seen = { agent: 0, owner: 0, last: 0, again: 0, verified: 0, reopened: 0 };
  const tried = { gathered: 0, closes: 0, ownCheck: 0, back: 0, refused: 0 };
  for (let seed = 1; seed <= seeds; seed++) {
    const b = bench();
    const roll = dice(seed);
    const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    b.act({ type: "create", fields: { kind: "Milestone", title: "Beta" } });
    b.need("Stay in tune", { criteria: texts("At 15 °C", "At 30 °C"), capability: epic });
    b.need("Quiet when idle");
    b.need("One build command", { for: "technical" });
    const [first = ""] = [...requirements(b.state.p).keys()].map((id, i) =>
      b.act({ type: "create", fields: { kind: "Issue", title: `Work ${i}` }, cites: [id] }),
    );
    // Each run starts with a bug from a failed check, on work the owner marked in every third.
    if (seed % 3 === 0) b.act({ type: "ownerCheck", id: first, on: true });
    const bug = { id: crypto.randomUUID(), title: "Drifts" };
    b.act({ type: "return", id: first, request: b.deliver(first), note: "No", bug });
    let was = told(b.state.p);
    for (let step = 0; step < steps; step++) {
      const before = b.state.p;
      const { action, by } = anyWrite(b, roll);
      const where = `seed ${seed}, step ${step}, ${by.agent ?? "Owner"}: ${JSON.stringify(action)}`;
      try {
        b.act(action, by);
      } catch {
        // Sent again from here, a refused write is refused in the same words and changes nothing.
        const { why, conflict } = refusal(() => b.act(action, by));
        expect(b.state.p, where).toBe(before);
        // Whoever checks a whole requirement is told why it couldn't be, whatever was wrong with it.
        if (action.type === "verify") {
          expect(why ?? conflict, where).toBeTruthy();
          if (!by.agent) tried.refused++;
        }
        if (!why?.startsWith("This may be the last piece")) continue;
        seen.last++;
        const { cites = [] } = b.item((action as { id: string }).id);
        if (cites.some((id) => was.verified.includes(id))) seen.again++;
        continue;
      }
      const after = b.state.p;
      const now = told(after);
      if (by.agent) {
        seen.agent++;
        // Whatever it wrote finishes no user requirement, also none the owner has verified.
        const more = now.finished.filter((id) => !was.finished.includes(id));
        expect(more, where).toEqual([]);
        // Nor does it bring linked work in among what counts, or take any out.
        for (const [link, counts] of was.links)
          expect(now.links.get(link), `${where}, ${link}`).toBe(counts);
      } else seen.owner++;
      seen.verified += now.verified.length;
      if (was.verified.some((id) => !now.verified.includes(id))) seen.reopened++;
      was = now;
      // What the projections say agrees, from what they keep and worked out anew.
      const views = requirements(after);
      const verified = [...views.values()].filter((v) => v.status === "verified");
      expect(
        verified.map((v) => v.record.id),
        where,
      ).toEqual(now.verified);
      if (step % 5) continue;
      expect(requirements({ ...after, id: crypto.randomUUID() }), where).toEqual(views);
      // Every open Verify is in one check, and the owner can pass any check that names requirements.
      const checks = checksOf(after);
      const open = [...requests(after).values()].filter(
        (r) => r.kind === "verify" && !r.resolution,
      );
      const listed = checks.flatMap((c) => c.requests.map((r) => r.id));
      expect([...listed].sort(), where).toEqual(open.map((r) => r.id).sort());
      for (const check of checks) {
        const { requirements: asked, requests: pieces, closes } = check;
        if (!asked.length) {
          expect(closes, where).toEqual([]);
          continue;
        }
        const ids = asked.map((v) => v.record.id);
        const on = pieces.map((r) => r.on);
        const all = pieces.map((r) => r.id);
        expect(
          closes.filter((id) => on.includes(id)),
          where,
        ).toEqual([]);
        /** Tried on a copy with its own ID: what is kept of a project goes by ID and revision. */
        const answered = (write: () => void) => {
          b.state.p = { ...after, id: crypto.randomUUID() };
          write();
          const left = told(b.state.p).verified;
          b.state.p = after;
          return left;
        };
        /** The bugs a Pass of one piece offers to close, each with the check it was offered on. */
        const offered = (accepted: Request[]) => {
          const bugs = accepted.flatMap((r) => foundBugs(after, r).open.map((i) => i.id));
          return [...new Set([...closes, ...bugs])].slice(0, 10);
        };
        for (const ticked of [closes, offered(pieces)])
          expect(
            answered(() => b.verify(ids, all, ticked.length ? { closes: ticked } : {})),
            where,
          ).toEqual(expect.arrayContaining(ids));
        // Said not to be met, any pieces of it may go back, and the ticks on the others stand.
        const back = pieces.filter(() => roll.chance(0.4));
        const ticks = offered(pieces.filter((r) => !back.includes(r))).filter((id) => {
          const { parent } = b.item(id);
          return !back.some((r) => r.on === id || r.on === parent);
        });
        const failed = asked.map(({ record: { id, criteria } }) => ({
          id,
          met: false,
          ...(criteria.length ? { unmet: criteria.map((c) => c.n) } : {}),
        }));
        const more = {
          note: "No",
          back: back.map((r) => r.id),
          ...(ticks.length ? { closes: ticks } : {}),
          followUps: [{ id: crypto.randomUUID(), title: "Next" }],
          bug: { id: crypto.randomUUID(), title: "Bug" },
        };
        const left = answered(() => b.verify(failed, all, more));
        expect(
          left.filter((id) => ids.includes(id)),
          where,
        ).toEqual([]);
        tried.gathered++;
        if (closes.length) tried.closes++;
        if (offered(pieces).some((id) => on.includes(id))) tried.ownCheck++;
        if (back.length) tried.back++;
      }
    }
  }
  // The writes above came to what they are here to try, and not only to refusals.
  const least = { agent: 1500, owner: 500, last: 150, again: 1, verified: 300, reopened: 5 };
  for (const [what, times] of Object.entries(least))
    expect(seen[what as keyof typeof seen], what).toBeGreaterThanOrEqual(times);
  const enough = { gathered: 150, closes: 15, ownCheck: 5, back: 50, refused: 150 };
  for (const [what, times] of Object.entries(enough))
    expect(tried[what as keyof typeof tried], what).toBeGreaterThanOrEqual(times);
}, 30_000);
