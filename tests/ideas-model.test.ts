import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import type { Item, WorkInput } from "../packages/contracts/work";
import { details } from "../packages/core";
import { ownerRows } from "../packages/core/attention";
import { historySince } from "../packages/core/clients";
import { fieldsOf, queueFor, readyToDispatch } from "../packages/core/control";
import { feedEvents } from "../packages/core/feed";
import { ideaList, plainLater, sortLater } from "../packages/core/ideas";
import { needsYou } from "../packages/core/now";
import { preview } from "../packages/core/planning";
import { goAhead, planAsk } from "../packages/core/plans";
import { requests } from "../packages/core/requests";
import { standing } from "../packages/core/requirementPage";
import { requirements } from "../packages/core/requirements";
import { lastTouched } from "../packages/core/tiers";
import { trailOf } from "../packages/core/trail";
import { answered } from "../packages/core/triage";
import { blockedBy, revisit, WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  catalog,
  now,
  owner,
  temp,
} from "./fixtures/requirements";
import { allThere } from "./fixtures/saved";

/*
 * Random ideas and random projects from fixed seeds. First: whatever the owner and agents do with
 * ideas, in whatever order and from an old view, none is lost, ended twice or decided on by an
 * agent (B65). Then random projects, sorted as Hub does it once at the update (B65). Nothing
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
/** Parks what is plain, one entry at a time, to compare with what Hub writes at the update. */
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
    feed: feedEvents(p),
    changes: historySince(p, 0, allThere, 1000),
    "last touched": lastTouched(p),
    "to look at again": revisit([p], now).map((r) => r.date),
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
      const after = sortLater(p, new Set(), now);
      expect({ ...sorted(p, plain), id: p.id }).toEqual(after);
      const [was, is] = [seen(p), seen(after)];
      const others = was["everything else"].filter((i) => !ids.has(i.id));
      // An issue's own lane keeps it from nobody (B153), so until then they were offered as well.
      const offered = was.offered.filter((id) => !ids.has(id));
      expect({ seed, ...is }).toEqual({ seed, ...was, offered, "everything else": others });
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

/** What this test knows of an idea, worked out here from what went through. */
type Known = {
  texts: string[];
  /** Who wrote each, as the entry should say. */
  by: (string | undefined)[];
  /** How it ended, and the item it became in a project. */
  how?: "drop" | "promote" | "move";
  item?: string;
};
for (let from = 1; from <= 17; from += 4)
  test(`no idea is lost, ended twice or decided on by an agent: seeds ${from} to ${from + 3}`, async () => {
    let [moves, refusals] = [0, 0];
    for (let seed = from; seed < from + 4; seed++) {
      const { pick, chance } = dice(seed);
      const dir = temp();
      const path = join(dir, "catalog.sqlite");
      const c = await catalog(path);
      const second = await openCatalog(path);
      try {
        const windows = [c.store, second];
        const save = { version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 };
        c.store.save({ ...save, fields: { title: "Desk lamp", key: "DL" } });
        const ideas = new Map<string, Known>();
        /** Items that came from an idea, and whether the owner has decided on them since. */
        const parked = new Map<string, boolean>();
        let skills = 0;
        const projects = () => c.store.all() as Project[];
        for (let n = 0; n < 45; n++) {
          const had = c.store.planning();
          const before = JSON.stringify([projects(), had]);
          const agent = pick([undefined, undefined, "Builder", "Coordinator"]);
          const open = [...ideas.keys()];
          const ideaId = open.length && chance(0.95) ? pick(open) : crypto.randomUUID();
          const known = ideas.get(ideaId);
          const text = `Text ${seed}-${n}\n# ${pick(["Loud", "**Quiet**", "> You said so"])}`;
          const source = chance(0.5) ? `Source ${seed}-${n}` : "";
          const type = pick([
            ...(["idea", "idea", "turn", "turn", "turn", "turn", "move", "move"] as const),
            ...(["drop", "back", "back", "promote", "publish", "answer"] as const),
          ]);
          if (type === "answer") {
            // What is in a project now is answered there: by the owner, and by no agent.
            const [item] = parked.size ? [pick([...parked.keys()])] : [];
            const p = projects().find((q) => item && itemsOf(q).has(item));
            if (!p || !item) continue;
            const outcome = pick(["accept", "drop"] as const);
            const cmd = {
              ...{
                projectId: p.id,
                requestId: crypto.randomUUID(),
                expectedRevision: p.revision,
              },
              action: { type: "triage", id: item, outcome, note: "It fits" },
            };
            const write = (as: As) =>
              c.store.work(cmd, as.client, as.agent, undefined, undefined, !!as.full);
            for (const as of [asBuilder, asCoordinator]) expect(() => write(as)).toThrow(WorkError);
            expect(JSON.stringify([projects(), had])).toBe(before);
            if (parked.get(item)) continue;
            write(owner);
            parked.set(item, true);
            continue;
          }
          const step = { instruction: "Read", gate: true, evidence: "Notes" };
          const promotable = known && !known.how ? ideaId : undefined;
          if (type === "promote" && !promotable) continue;
          const projectId = chance(0.9) ? pick(projects()).id : "nowhere";
          const action = {
            idea: { type, title: `Idea ${n}`, category: "Software", prompt: source, text },
            turn: { type, ideaId, kind: "Note", text, source },
            drop: { type, ideaId },
            back: { type, ideaId },
            move: { type, ideaId, projectId },
            promote: { type, ideaId, draft: promotable && preview(had, promotable) },
            publish: {
              ...{ type, kind: "Skill" },
              content: { title: `Skill ${n}`, purpose: "Check it", steps: [step] },
            },
          }[type];
          // Sometimes from a window that hasn't seen the last entry.
          const old = had.length > 0 && chance(0.15);
          const requestId = crypto.randomUUID();
          const cmd = { requestId, expected: had.length - (old ? 1 : 0), action };
          const may =
            type === "idea" || type === "publish"
              ? true
              : type === "turn"
                ? !!known && !known.how
                : !agent && !!known && (type === "back" ? known.how === "drop" : !known.how);
          const allowed = may && !old && !(type === "move" && projectId === "nowhere");
          const store = pick(windows);
          const done = await store.plan(cmd, agent).then(
            () => true,
            () => false,
          );
          expect([seed, n, type, agent, done]).toEqual([seed, n, type, agent, allowed]);
          if (!done) {
            refusals++;
            expect(JSON.stringify([projects(), c.store.planning()])).toBe(before);
          } else {
            // Sent again it is the same write, from either window.
            const once = JSON.stringify([projects(), c.store.planning()]);
            await pick(windows).plan(cmd, agent);
            expect(JSON.stringify([projects(), c.store.planning()])).toBe(once);
            const entry = c.store.planning().at(-1);
            const wrote = [text, ...(source ? [source] : [])];
            if (type === "idea") ideas.set(requestId, { texts: wrote, by: [agent] });
            else if (type === "publish") skills++;
            else if (known && type === "turn") {
              known.texts.push(...wrote);
              known.by.push(agent);
            } else if (known && type === "back") delete known.how;
            else if (known && (type === "drop" || type === "promote" || type === "move"))
              known.how = type;
            if (known && type === "move") {
              moves++;
              known.item = entry?.into?.item as string;
              parked.set(known.item, false);
            }
          }
          // Only added to, and everything anybody wrote is still there, with who wrote it.
          const journal = c.store.planning();
          expect(journal.slice(0, had.length)).toEqual(had);
          for (const [id, { texts, by, item }] of ideas) {
            const own = journal.filter(
              ({ requestId: r, action: a }) => r === id || (a.type === "turn" && a.ideaId === id),
            );
            const kept = own.flatMap(({ action: a }) =>
              a.type === "idea" ? [a.text, a.prompt] : a.type === "turn" ? [a.text, a.source] : [],
            );
            expect(kept.filter(Boolean)).toEqual(texts);
            expect(own.map((e) => e.by?.actor === "Agent" && e.by.agent)).toEqual(
              by.map((name) => name ?? false),
            );
            if (!item) continue;
            const p = projects().filter((q) => itemsOf(q).has(item));
            expect(p).toHaveLength(1);
            const said = (p[0]?.history ?? []).flatMap(({ work: w }) =>
              w && "item" in w && w.item.id === item
                ? [w.type === "create" ? w.item.description : (w.note ?? "")]
                : [],
            );
            for (const one of texts) expect(said.join("\n")).toContain(one.replace(/^/gm, "> "));
          }
          // Each is in the list once: as itself, as what it became, or with those that ended.
          const list = ideaList(projects(), journal);
          const waits = [...ideas].filter(([, i]) => !i.how).map(([id]) => id);
          const inside = [...parked].filter(([, answered]) => !answered).map(([id]) => id);
          expect(list.ideas.map((r) => r.id).sort()).toEqual([...waits, ...inside].sort());
          const over = [...ideas].filter(([, i]) => i.how).map(([id]) => id);
          expect(list.ended.map((r) => r.id).sort()).toEqual(over.sort());
        }
        expect(c.store.planning().filter((e) => e.action.type === "publish")).toHaveLength(skills);
      } finally {
        second.close();
        c.store.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
    expect(moves).toBeGreaterThan(0);
    expect(refusals).toBeGreaterThan(20);
  }, 60_000);
