import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProjectStore } from "../../apps/server/project";
import type { Project } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { defaults } from "../../packages/contracts/preferences";
import type { Standing } from "../../packages/contracts/server";
import type { Item } from "../../packages/contracts/work";
import { dispatch } from "../../packages/core/clients";
import { openOn } from "../../packages/core/requests";
import { workspace } from "../../packages/core/work";
import { dice } from "../fixtures/long-log";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/*
 * Random work on a made-up project, the same each time, done once on a computer and once on the
 * server (B102). After every step both have the same history to the letter, and gave the same
 * answer. The server lets go of all it has in memory now and then, and gets some requests twice.
 */
let roll = 1;
vi.mock("node:crypto", async (real) => ({
  ...(await real<typeof import("node:crypto")>()),
  // Whether an agent's close is picked for a spot check, the same for both.
  randomInt: () => roll,
}));
let from: Original;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T09:00:00Z") });
  from = await original();
});
afterEach(() => {
  from.close();
  vi.useRealTimers();
});
const words = ["hinge", "roof", "paint", "window", "latch", "gutter", "floor", "beam"];

const seeds = [3, 11, 29];
/** With how many of them a kind of step was only ever refused. */
const missed = new Map<string, number>();

test.each(parts.flatMap(([name, make]) => seeds.map((seed) => ({ name, seed, make }))))(
  "the same work gives the same history over $name (seed $seed)",
  ({ make, seed }) => {
    const next = dice(seed);
    const upTo = (n: number) => Math.floor(next() * n);
    const pick = <T>(list: readonly T[]) => list[upTo(list.length)] as T;
    const say = () => `The ${pick(words)} and the ${pick(words)} ${pick(["fit", "don't fit"])}.`;
    const id = from.id;
    for (const title of ["Hang the door", "Fix the roof", "Paint the walls"]) from.issue(title);
    const storage = make();
    let there = new ProjectStore(storage, id);
    const texts = from.texts();
    there.copy(1, packed(texts), format);
    const settings = { lists: defaults(), returns: 2 };
    there.finish({ revision: texts.length, chain: chainOf(texts), settings });

    /** What went through, by the kind of step, so that the test says when it tries nothing. */
    const done = new Map<string, number>();
    const count = (kind: string, ok: boolean) =>
      done.set(kind, (done.get(kind) ?? 0) + (ok ? 1 : 0));
    const items = () => [...workspace(from.store.get(id) as Project).items.values()];
    const one = () => pick(items()).id;
    /** One of those in that state if there is any, since most steps only make sense there. */
    const of = (stage: string) => {
      const all = items().filter((item) => item.stage === stage && !item.hold);
      return all.length && next() < 0.9 ? pick(all).id : one();
    };
    /** With the check that is open on it, which the owner's answer names. */
    const asked = (item: string) => {
      const [open] = openOn(from.store.get(id) as Project, item);
      return { id: item, ...(open ? { request: open.id } : {}) };
    };
    const fields = () => ({
      ...{ kind: "Issue", title: `${say()} ${upTo(1e6)}` },
      ...(next() < 0.3 ? { dependencies: [one()] } : {}),
      ...(next() < 0.3 ? { lane: pick(["Now", "Next", "Later"]) } : {}),
      ...(next() < 0.3 ? { reviewer: { kind: "Agent", name: "Checker" } } : {}),
      ...(next() < 0.3 ? { resources: [`src/${pick(words)}`] } : {}),
    });
    const answers: (() => object)[] = [
      () => ({ type: "close", ...asked(of("Review")), ...(next() < 0.5 ? { note: say() } : {}) }),
      () => ({ type: "return", ...asked(of("Review")), note: say() }),
    ];
    const owners: (() => object)[] = [
      () => ({ type: "create", fields: fields() }),
      () => ({ type: "comment", id: one(), note: say() }),
      () => {
        const { id: item, title, stage, kind } = pick(items());
        return { type: "edit", id: item, fields: { title: `${title} now`, stage, kind } };
      },
      ...answers,
      () => ({ type: "hold", id: of("Backlog"), reason: say() }),
      () => ({ type: "unhold", id: items().find(({ hold }) => hold)?.id ?? one() }),
      () => ({ type: "accept", id: one() }),
      () => ({ type: "dismiss", id: one() }),
      () => ({ type: "ownerCheck", id: one(), on: next() < 0.5 }),
      () => ({ type: "scope", required: next() < 0.05 }),
      () => ({ type: "undo", event: Math.max(1, revision() - upTo(4)) }),
      () => {
        const asks = (from.store.get(id)?.history ?? []).flatMap((entry) => {
          const work = entry.work as { type?: string; item?: { id: string } } | undefined;
          return work?.type === "ask" ? [{ item: work.item?.id, at: entry.revision }] : [];
        });
        return { type: "comment", id: asks.at(-1)?.item ?? one(), note: say() };
      },
    ];
    /** Finished work is mostly answered soon. */
    const owned = () => {
      const waits = items().some(({ stage }) => stage === "Review");
      return pick(waits && next() < 0.5 ? answers : owners)();
    };
    const agents: (() => [string, object])[] = [
      () => ["claim", { id: of("To do"), ...(next() < 0.5 ? { note: say() } : {}) }],
      () => ["claim", { id: of("To do") }],
      () => ["progress", { id: held(), note: say().repeat(1 + upTo(12)) }],
      () => ["progress", { id: held(), note: say() }],
      () => [
        "review",
        {
          ...{ id: held(), note: say(), evidence: say(), verification: say(), remaining: "None." },
          release: next() < 0.7,
        },
      ],
      () => ["release", { id: held(), ...(next() < 0.5 ? { note: say() } : {}) }],
      () => ["handoff", { id: held(), note: say(), recipient: "Checker", kind: "Agent" }],
      () => ["issue", { title: say(), scope: say(), acceptance: say(), dependencies: [] }],
      () => ["idea", { title: say(), note: say() }],
      () => ["task", { parent: held(), title: say() }],
      () => ["decide", { id: held(), question: say(), default: say(), blocks: next() < 0.3 }],
      () => ["triage", { id: one(), outcome: pick(["accept", "drop", "park"]), note: say() }],
      () => ["inspect", { id: one() }],
      () => ["list", {}],
      () => ["next", {}],
      () => ["queue", {}],
      () => ["search", { words: pick(words) }],
      () => ["requests", {}],
    ];
    const revision = () => from.store.get(id)?.revision ?? 0;
    let who = { name: "Builder", session: "s1" };
    const client = () => `key-${who.name}/${who.session}`;
    const inHand = ({ lease }: Item) => !!lease && Date.parse(lease.until) > Date.now();
    const held = () =>
      items().find((item) => inHand(item) && item.lease?.client === client())?.id ?? one();
    /** What says the same on both. Messages and what else a server hasn't got yet is only here. */
    const reply = (text: string) => {
      const { ok, reason, why, revision, id, key, stage, claimedUntil, items } = JSON.parse(text);
      return { ok, reason, why, revision, id, key, stage, claimedUntil, items };
    };

    for (let step = 0; step < 220; step++) {
      vi.setSystemTime(Date.now() + upTo(next() < 0.1 ? 60 : 4) * 60_000 + upTo(1_000));
      roll = next() < 0.3 ? 0 : 1;
      if (next() < 0.1) there = new ProjectStore(storage, id);
      const requestId = crypto.randomUUID();
      // Now and then somebody knows an older state.
      const expectedRevision = Math.max(1, revision() - (next() < 0.05 ? 1 : 0));
      const twice = next() < 0.1 ? 2 : 1;
      if (next() < 0.4) {
        const cmd = { projectId: id, requestId, expectedRevision, action: owned() };
        let here = true;
        try {
          from.store.work(cmd as never, "desktop-owner");
        } catch {
          here = false;
        }
        for (let i = 0; i < twice; i++) {
          const got = there.change(cmd);
          expect([step, cmd.action, got.ok, got.at?.revision]).toEqual([
            ...[step, cmd.action, here, revision()],
          ]);
        }
        count(`owner ${(cmd.action as { type: string }).type}`, here);
      } else {
        who = { name: pick(["Builder", "Checker"]), session: pick(["s1", "s2"]) };
        // Mostly somebody who has work in hand, and when nobody has, somebody takes some.
        const busy = items().find(inHand);
        const [, name, session] = /^key-(\w+)\/(\w+)$/.exec(busy?.lease?.client ?? "") ?? [];
        if (name && session && next() < 0.8) who = { name, session };
        const [operation, more] = pick(!busy && next() < 0.6 ? agents.slice(0, 2) : agents)();
        const reads = ["inspect", "list", "next", "queue", "search", "requests"];
        const payload = reads.includes(operation) ? more : { ...more, expectedRevision };
        const call = { schemaVersion: 1, requestId, operation, payload };
        const grant = { projectId: id, client: client(), name: who.name, write: true };
        const here = reply(JSON.stringify(dispatch(from.store, grant, call)));
        const agent = { key: `key-${who.name}`, name: who.name, level: "work" as const };
        for (let i = 0; i < twice; i++)
          expect([step, call, reply(there.ask(agent, { session: who.session, call }))]).toEqual([
            ...[step, call, here],
          ]);
        count(operation, here.ok);
      }
      const { chain } = there.look() as Standing;
      if (chain !== chainOf(from.texts())) {
        const { page } = there.after(0, format) as unknown as { page: unknown };
        expect([step, page], "The histories differ").toBeUndefined();
      }
    }
    expect(there.look()?.revision).toBeGreaterThan(60);
    // Every kind of step was tried, and most of them went through.
    const never = [...done].filter(([, times]) => !times).map(([kind]) => kind);
    expect(done.size).toBeGreaterThan(25);
    for (const kind of never) missed.set(kind, (missed.get(kind) ?? 0) + 1);
  },
  30_000,
);
test("each kind of step went through with one seed or another", () => {
  const all = seeds.length * parts.length;
  expect([...missed].filter(([, times]) => times === all).map(([kind]) => kind)).toEqual([]);
});
