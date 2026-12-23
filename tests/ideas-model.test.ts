import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { details } from "../packages/core";
import { ownerRows } from "../packages/core/attention";
import { fieldsOf, queueFor, readyToDispatch } from "../packages/core/control";
import { plainLater } from "../packages/core/ideas";
import { needsYou } from "../packages/core/now";
import { goAhead, planAsk } from "../packages/core/plans";
import { requests } from "../packages/core/requests";
import { standing } from "../packages/core/requirementPage";
import { requirements } from "../packages/core/requirements";
import { trailOf } from "../packages/core/trail";
import { answered } from "../packages/core/triage";
import { blockedBy, WorkError, workspace } from "../packages/core/work";
import { type As, asBuilder, asCoordinator, bench, now, owner } from "./fixtures/requirements";

/*
 * Random projects from fixed seeds, sorted as Hub will do it once at the update (B65). Nothing
 * else in a project may change because of it: no requirement, nothing that waits for the owner
 * or blocks other work, and nothing an agent is offered. Synthetic projects in memory only.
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
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)] as T;
  return { pick, chance: (part: number) => next() < part };
}
/** What is worked out of a project is kept by its ID, so each state gets one of its own. */
const fresh = (p: Project): Project => ({ ...p, id: crypto.randomUUID() });
const itemsOf = (p: Project) => workspace(p).items;
const worker = { kind: "Agent", name: "Builder" } as const;

/** A project after some fifty writes by the owner and two agents, most of them on work in Later. */
function made(seed: number) {
  const { pick, chance } = dice(seed);
  const b = bench();
  /** Whether a write went through. What the rules refuse changes nothing. */
  const go = (action: object, as: As = owner) => {
    b.state.p = fresh(b.state.p);
    try {
      b.act(action as WorkInput, as);
      return true;
    } catch (e) {
      if (e instanceof WorkError) return false;
      throw e;
    }
  };
  const file = (kind: string, title: string, more: object = {}) =>
    ({ type: "create", fields: { kind, title, ...more } }) as const;
  go(file("Epic", "Sound"));
  go(file("Epic", "Case", chance(0.5) ? { due: "2027-01-01" } : {}));
  go({ type: "level", level: pick(["hands-on", "checkpoints", "delegated"]) });
  const edit = (item: Item, fields: object, as?: As) =>
    go({ type: "edit", id: item.id, fields: { ...fieldsOf(item), ...fields } }, as);
  const plan = { kind: "decide", decide: planAsk("Glue foam in", "It is cheap") };
  const acts: ((item: Item, as: As, all: Item[]) => unknown)[] = [
    (item, as) => edit(item, { lane: pick(["Later", "Later", "Now"]) }, as),
    (item, as) => edit(item, { stage: pick(["To do", "Doing", "Done"]) }, as),
    (item) => edit(item, { title: `${item.title}!` }),
    (item, _as, all) => edit(item, { dependencies: chance(0.5) ? [pick(all).id] : [] }),
    (item, _as, all) => edit(item, { parent: pick([null, ...all.map((i) => i.id)]) }),
    (item) => {
      go({ type: "ask", id: item.id, ...plan }, asBuilder);
      const open = [...requests(b.state.p).values()].find((r) => !r.resolution && r.raise.decide);
      const answer = { type: "answer", outcome: "answered", choice: pick([0, 1]), note: "Soon" };
      if (open && chance(0.7)) go({ ...answer, id: open.on, request: open.id });
    },
    (item, _as, all) => {
      const area = all.find((i) => i.kind === "Epic")?.id;
      go({ type: "requirement", fields: { title: "Quiet", capability: pick([null, area]) } });
      const need = [...requirements(b.state.p).keys()].at(-1);
      if (need) go({ type: "cite", id: item.id, add: [need] });
    },
    (item) => {
      if (go({ type: "claim", id: item.id, worker }, asBuilder))
        go({ type: "review", id: item.id, note: "Ready", release: true }, asBuilder);
    },
    (_item, as) =>
      go({ ...file("Issue", "Hum"), suggest: true, origin: pick(["report", "idea"]) }, as),
    (item) => go({ type: "hold", id: item.id, reason: "No parts yet" }),
    (item) => go({ type: "unhold", id: item.id }),
    (item, as) => go({ type: "comment", id: item.id, note: "It hums" }, as),
  ];
  for (let n = 0; n < 50; n++) {
    const all = [...itemsOf(b.state.p).values()];
    const as = pick([owner, asBuilder, asCoordinator]);
    if (chance(0.4)) {
      const parent = pick([null, ...all.filter((i) => i.kind === "Epic").map((i) => i.id)]);
      const lane = pick(["Now", "Later", "Later", "Later"]);
      go(file("Issue", `Part ${n}`, { lane, parent }), chance(0.8) ? owner : as);
    } else pick(acts)(pick(all), as, all);
  }
  return fresh(b.state.p);
}
/** Parks what is plain, as Hub will at the update: in the project's history, and by Hub. */
function sorted(p: Project, plain: Item[]) {
  let out = p;
  for (const { id } of plain) {
    const revision = out.revision + 1;
    const item = answered(out, itemsOf(out).get(id) as Item, { outcome: "park" });
    const entry = {
      revision,
      at: now.toISOString(),
      actor: "Migration",
      before: details(out),
      after: details(out),
      work: { type: "triage", item: { ...item, revision }, triage: { outcome: "park" } },
    };
    out = fresh(project.parse({ ...out, revision, history: [...out.history, entry] }));
  }
  return out;
}
/** What people and agents see of a project beside the ideas in it. */
function seen(p: Project) {
  const items = itemsOf(p);
  const queue = (as: As) => queueFor([p], as.agent ?? "", as.client, undefined, now.getTime());
  return {
    requirements: [...requirements(p).values()].map((v) => {
      const stands = JSON.stringify(standing(p, v)).replaceAll(p.id, "");
      return [v.record.id, v.status, v.work, stands];
    }),
    "needs you": needsYou({ projects: [p], now: now.getTime() } as Parameters<
      typeof needsYou
    >[0]).map((row) => [row.kind, row.title]),
    "the owner's rows": ownerRows([p], now).map((row) => [row.kind, row.item?.id]),
    blocked: [...items.values()].map((i) => [i.id, blockedBy(i, items)]),
    questions: [...requests(p).values()].map((r) => [r.id, r.resolution?.outcome]),
    "go-aheads": [...items.values()].map((i) => [i.id, goAhead(p, i, items).state]),
    queues: [asBuilder, asCoordinator].map((as) => queue(as).map((i) => i.id)),
    offered: readyToDispatch([p], () => 0, now.getTime()).map((r) => r.item.id),
    "everything else": [...items.values()].filter((i) => i.suggestion !== "parked"),
  };
}

for (let from = 1; from <= 121; from += 20)
  test(`sorting Later changes nothing but the ideas in it: seeds ${from} to ${from + 19}`, () => {
    let ideas = 0;
    for (let seed = from; seed < from + 20; seed++) {
      const p = made(seed);
      const plain = plainLater(p, new Set());
      const ids = new Set(plain.map((i) => i.id));
      ideas += ids.size;
      // None was ever anything but an idea of the owner's, by the project's own history.
      for (const { actor, work } of p.history)
        if (work && "item" in work && ids.has(work.item.id))
          expect([seed, actor, work.type, work.item.lane, work.item.stage]).toEqual([
            ...[seed, "Owner", expect.stringMatching(/^(create|edit)$/)],
            ...["Later", "To do"],
          ]);
      const after = sorted(p, plain);
      const [was, is] = [seen(p), seen(after)];
      const others = was["everything else"].filter((i) => !ids.has(i.id));
      expect({ seed, ...is }).toEqual({ seed, ...was, "everything else": others });
      // Hub parked them from the plan, so they never go to triage, where an agent could decide.
      for (const id of ids) {
        expect(itemsOf(after).get(id)?.suggestion).toBe("parked");
        expect(trailOf(after, id)).toMatchObject({ wasPlanned: true, begun: false });
      }
      // And it is done once: there is nothing left to sort.
      expect(plainLater(after, new Set())).toEqual([]);
    }
    expect(ideas).toBeGreaterThan(5);
  }, 60_000);
