import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { checksOf, foundBugs } from "../packages/core/checks";
import { fieldsOf } from "../packages/core/control";
import { openOn, requests } from "../packages/core/requests";
import { requirements } from "../packages/core/requirements";
import { agentTasks } from "../packages/core/tiers";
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

/** The user requirements with work of the owner's, all of it Done, read from the history alone. */
function finished(p: Project) {
  const items = new Map<string, Item>();
  const records = new Map<string, { for: string; state: string }>();
  for (const { work: w } of p.history) {
    if (w?.type === "requirement") records.set(w.requirement.id, w.requirement);
    else if (w && "item" in w) items.set(w.item.id, w.item);
  }
  // Worked out anew each time, from another ID, so that nothing kept can answer for it.
  const tasks = agentTasks({ ...p, id: crypto.randomUUID() });
  const out = new Set<string>();
  for (const [id, record] of records) {
    if (record.for !== "user" || record.state !== "accepted") continue;
    const work = [...items.values()].filter(
      (i) =>
        i.cites?.includes(id) &&
        i.suggestion !== "open" &&
        i.suggestion !== "dismissed" &&
        !tasks.has(i.id),
    );
    if (work.length && work.every((i) => i.stage === "Done")) out.add(id);
  }
  return out;
}
/** Requirements whose latest check is the owner's, says met, and was of the text as it is now. */
function checkedByOwner(p: Project) {
  const text = new Map<string, string>();
  const checked = new Set<string>();
  for (const { work: w, actor } of p.history) {
    if (w?.type !== "requirement") continue;
    const { id, title, statement, criteria } = w.requirement;
    const now = JSON.stringify([title, statement, criteria]);
    if (text.has(id) && text.get(id) !== now && !w.same) checked.delete(id);
    text.set(id, now);
    if (w.act === "fail") checked.delete(id);
    if (w.act === "verify" && actor === "Owner") checked.add(id);
  }
  return checked;
}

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
  const open = openOn(p, id);
  const request = pick(open)?.id;
  const stage = pick(["To do", "Doing", "Review", "Done"] as const);
  const report = views
    .flatMap((v) => v.record.criteria.map((c) => [v.record.id, c.n] as const))
    .filter(() => chance(0.2))
    .map(([requirement, criterion]) => ({ requirement, criterion, met: pick(["yes", "no"]) }));
  const fresh = () => crypto.randomUUID();
  const bug = { id: fresh(), title: "Bug" };
  const wording = (v: typeof view) => v.wording;
  const answers = chance(0.3) ? some(views, 0.4).slice(0, 4) : [view];
  const asked = [...requests(p).values()].filter((r) => r.kind === "verify" && !r.resolution);
  const serves = asked.filter((r) => answers.some((v) => v.work.includes(r.on)));
  const met = chance(0.6);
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
    { type: "close", id, ...(request ? { request } : {}) },
    {
      type: "return",
      id,
      note: "Again",
      ...(request ? { request, ...(agent ? {} : { bug }) } : {}),
    },
    { type: "edit", id, fields: { ...fieldsOf(item), stage } },
    { type: "edit", id, fields: { ...fieldsOf(item), stage: "Done" } },
    {
      type: "edit",
      id,
      fields: { ...fieldsOf(item), parent: pick([null, ...items.map((i) => i.id)]) },
    },
    { type: "create", fields: { kind: "Issue", title: "Work", stage }, ...linked },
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
      fields: chance(0.5)
        ? { title: `Need ${items.length}` }
        : { criteria: [...view.record.criteria.map(({ n }) => ({ n })), { text: "New" }] },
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
    ...[1, 2].map(() => ({
      type: "verify",
      requests: (chance(0.8) ? serves : some(asked)).slice(0, 10).map((r) => r.id),
      requirements: (answers.length ? answers : [view]).map((v) => ({
        id: v.record.id,
        wording: wording(v),
        met,
        ...(met || !v.record.criteria.length ? {} : { unmet: [v.record.criteria[0]?.n] }),
      })),
      ...(met ? {} : { note: "No", ...(chance(0.5) ? { bug } : {}) }),
    })),
    { type: "ownerCheck", id, on: !item.ownerCheck },
    { type: "hold", id, reason: "Wait" },
    { type: "unhold", id },
    { type: "unhold", id },
  ];
  // What usually comes next: agents claim, deliver and close, and the owner checks.
  const next = !agent
    ? ["verify", "close"]
    : item.stage === "Review"
      ? ["close"]
      : [item.lease ? "review" : "claim"];
  const usual = actions.filter((a) => next.includes((a as { type: string }).type));
  return { action: pick(chance(0.5) ? usual : actions) as WorkInput, by };
}

test("no agent's write finishes a user requirement, and only the owner's check verifies one (B62)", () => {
  const seen = { agent: 0, owner: 0, last: 0, verified: 0, gathered: 0 };
  for (let seed = 1; seed <= 40; seed++) {
    const b = bench();
    const roll = dice(seed);
    b.need("Stay in tune", { criteria: texts("At 15 °C", "At 30 °C") });
    b.need("Quiet when idle");
    b.need("One build command", { for: "technical" });
    for (const [i, view] of [...requirements(b.state.p).keys()].entries())
      b.act({ type: "create", fields: { kind: "Issue", title: `Work ${i}` }, cites: [view] });
    for (let step = 0; step < 120; step++) {
      const before = b.state.p;
      const { action, by } = anyWrite(b, roll);
      const where = `seed ${seed}, step ${step}, ${by.agent ?? "Owner"}: ${JSON.stringify(action)}`;
      try {
        b.act(action, by);
      } catch {
        // Sent again from here, a refused write is refused in the same words and changes nothing.
        const { why } = refusal(() => b.act(action, by));
        expect(b.state.p, where).toBe(before);
        if (why?.startsWith("This may be the last piece")) seen.last++;
        continue;
      }
      const after = b.state.p;
      if (by.agent) {
        seen.agent++;
        const was = finished(before);
        const verified = checkedByOwner(before);
        const now = [...finished(after)].filter((id) => !was.has(id) && !verified.has(id));
        expect(now, where).toEqual([]);
      } else seen.owner++;
      // What the projections say agrees, from what they keep and worked out anew.
      const checked = checkedByOwner(after);
      const views = requirements(after);
      for (const [id, view] of views)
        if (view.status === "verified") {
          expect(checked.has(id), where).toBe(true);
          seen.verified++;
        }
      expect(requirements({ ...after, id: crypto.randomUUID() }), where).toEqual(views);
      // Every open Verify is in one check, and the owner can pass any check that names requirements.
      if (step % 5) continue;
      const checks = checksOf(after);
      const open = [...requests(after).values()].filter(
        (r) => r.kind === "verify" && !r.resolution,
      );
      const listed = checks.flatMap((c) => c.requests.map((r) => r.id));
      expect([...listed].sort(), where).toEqual(open.map((r) => r.id).sort());
      for (const check of checks) {
        if (!check.requirements.length) continue;
        const ids = check.requirements.map((v) => v.record.id);
        const closes = check.requests.flatMap((r) =>
          foundBugs(after, r)
            .open.filter((i) => i.cites?.some((id) => ids.includes(id)))
            .map((i) => i.id),
        );
        const pieces = check.requests.map((r) => r.id);
        // Tried on a copy with its own ID: what is kept of a project goes by ID and revision.
        b.state.p = { ...after, id: crypto.randomUUID() };
        b.verify(ids, pieces, closes.length ? { closes } : {});
        for (const id of ids) expect(b.status(id), where).toBe("verified");
        b.state.p = after;
        seen.gathered++;
      }
    }
  }
  // The writes above came to what they are here to try, and not only to refusals.
  expect(seen.agent).toBeGreaterThan(500);
  expect(seen.owner).toBeGreaterThan(300);
  expect(seen.last).toBeGreaterThan(100);
  expect(seen.verified).toBeGreaterThan(300);
  expect(seen.gathered).toBeGreaterThan(50);
}, 30_000);
