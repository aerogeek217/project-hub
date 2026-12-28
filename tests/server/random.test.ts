import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { Meter } from "../../apps/server/meter";
import { Talk } from "../../apps/server/talk";
import type { Project } from "../../packages/contracts";
import { tools, toolsLevel } from "../../packages/contracts/clients";
import { format } from "../../packages/contracts/format";
import type { Standing } from "../../packages/contracts/server";
import type { Item } from "../../packages/contracts/work";
import { dispatch } from "../../packages/core/clients";
import { readDiscussion } from "../../packages/core/discussions";
import type { HeardBack } from "../../packages/core/hearsBack";
import { openOn } from "../../packages/core/requests";
import { takenIn } from "../../packages/core/tiers";
import { workspace } from "../../packages/core/work";
import { dice } from "../fixtures/long-log";
import { allNewer, computer, hub, idOf, limitOf, shared } from "./fixtures/computer";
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
/** The server has its own copy of all code, as in a program of its own, so nothing in memory is shared. */
let ProjectStore: typeof import("../../apps/server/project").ProjectStore;
beforeAll(async () => {
  vi.resetModules();
  ({ ProjectStore } = await import("../../apps/server/project"));
});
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

const desk = computer();
const seeds = [3, 11, 29];
/** Nobody else has access, on a computer or here. */
const nobody = () => false;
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
    there.finish(desk.ends(id, texts), desk.key, hub);
    const desks = shared({ returns: { [id]: limitOf(2) } });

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
    const revision = () => from.store.get(id)?.revision ?? 0;
    let who = { name: "Builder", session: "s1" };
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
      () => {
        const open = items().filter((item) => !takenIn(item));
        const { id: item } = open.length && next() < 0.9 ? pick(open) : { id: one() };
        return ["triage", { id: item, outcome: pick(["accept", "drop", "park"]), note: say() }];
      },
      () => ["inspect", { id: one() }],
      () => ["list", {}],
      () => ["next", {}],
      () => ["queue", {}],
      () => ["search", { words: pick(words) }],
      () => ["requests", {}],
      () => ["feed", next() < 0.5 ? {} : { waiting: true, progress: next() < 0.5 }],
      () => ["acknowledge", { id: one(), event: Math.max(1, revision() - upTo(6)) }],
    ];
    /** What is said about the work, by the ID of the message that began each topic. */
    const topics: string[] = [];
    const said: string[] = [];
    const topic = () => (topics.length && next() < 0.95 ? pick(topics) : crypto.randomUUID());
    const message = () => (said.length ? pick(said.slice(-6)) : crypto.randomUUID());
    /** One that whoever asks began themselves, with how far it is. Only they can move and settle it. */
    const mine = () => {
      const all = (from.store.discussions?.(id) ?? [])
        .map(readDiscussion)
        .filter(
          ({ by, to, kind }) =>
            by.kind === "Agent" && by.name === who.name && !to && kind !== "update",
        );
      const { id: one, revision: seen } = all.length ? pick(all) : { id: topic(), revision: 1 };
      return { discussion: one, seen: next() < 0.9 ? seen : seen + 1 };
    };
    const about = { audience: "project", to: null };
    const to = () => pick([null, { kind: "Owner" }, { kind: "Agent", name: "Checker" }]);
    const fresh = () => ({ type: "start", body: `${say()} @Checker?`, item: one() });
    /** A question to nobody by name, which whoever asked it settles, or moves to an issue. */
    const open = () => {
      const action = { type: "start", kind: "question", ...about, subject: say(), body: say() };
      return ["discuss", { action }] satisfies [string, object];
    };
    const talk: (() => [string, object])[] = [
      ...[open, open],
      () => ["discuss", { action: fresh() }],
      () => [
        "discuss",
        {
          action: {
            ...{ type: "start", kind: pick(["update", "question", "decision"]) },
            ...{ ...about, subject: say(), body: say(), to: to() },
          },
        },
      ],
      () => [
        "discuss",
        { discussion: topic(), action: { type: "reply", to: message(), body: say() } },
      ],
      () => [
        "discuss",
        {
          discussion: topic(),
          action: { type: "reply", to: message(), body: `@Owner ${say()}`, answer: true },
        },
      ],
      () => {
        const { discussion, seen } = mine();
        const action = { type: "resolve", seen, text: say(), rationale: say() };
        return ["discuss", { discussion, action }];
      },
      () => ["discuss", { discussion: topic(), action: { type: "link", item: one() } }],
      () => ["discuss", { discussion: mine().discussion, action: { type: "move", item: one() } }],
      () => [
        "discuss",
        { discussion: topic(), action: { type: "watch", how: pick(["follow", "mute", null]) } },
      ],
      () => [
        "discuss",
        { discussion: topic(), action: { type: "acknowledge", message: message() } },
      ],
      () => ["discussions", {}],
      () => ["discussions", { id: topic(), ...(next() < 0.3 ? { from: 1 + upTo(4) } : {}) }],
      () => ["discussions", { after: next() < 0.5 ? "start" : message() }],
      () => ["discussions", { text: pick(words), show: pick(["open", "resolved"]) }],
      () => ["discussions", { item: one() }],
      () => ["discussions", { waiting: true }],
      () => [
        "acknowledge",
        { id: topic(), event: `${pick(["mention", "message", "question"])}@${message()}` },
      ],
      () => ["acknowledge", { mentionsUntil: new Date(Date.now() - upTo(9e5)).toISOString() }],
    ];
    const client = () => `${idOf(who.name)}/${who.session}`;
    const inHand = ({ lease }: Item) => !!lease && Date.parse(lease.until) > Date.now();
    const held = () =>
      items().find((item) => inHand(item) && item.lease?.client === client())?.id ?? one();
    /** The whole of it. Only the server asks each session once who it is. */
    const reply = (text: string) => {
      const { me: _me, ...rest } = JSON.parse(text);
      return rest;
    };
    const heard = new Map<string, ReturnType<HeardBack["said"]>>();
    /** What the desktop adds to its catalog for a call, for somebody who is nowhere else. */
    const here = (name: string) => ({
      ...from.store,
      there: () => [],
      heardBack: {
        since: 0,
        said: () => heard.get(name) ?? [],
        keep: (all) => void heard.set(name, all),
      } satisfies HeardBack,
    });

    for (let step = 0; step < 320; step++) {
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
        const at = there.look() as Standing;
        try {
          from.store.work(cmd as never, "desktop-owner");
        } catch {
          here = false;
        }
        // What came of it goes up as it is. What was refused here never gets there.
        const change = here && desk.adds(id, at, from.texts().slice(at.revision));
        for (let i = 0; change && i < twice; i++)
          expect([step, cmd.action, there.add(change, desk.key)]).toMatchObject([
            ...[step, cmd.action, { ok: true, at: { revision: revision() } }],
          ]);
        count(`owner ${(cmd.action as { type: string }).type}`, here);
      } else {
        who = { name: pick(["Builder", "Checker"]), session: pick(["s1", "s2"]) };
        // Mostly somebody who has work in hand, and when nobody has, somebody takes some.
        const busy = items().find(inHand);
        const [key, session] = (busy?.lease?.client ?? "").split("/");
        const name = ["Builder", "Checker"].find((one) => idOf(one) === key);
        if (name && session && next() < 0.8) who = { name, session };
        const some = next() < 0.3 ? talk : agents;
        const [operation, more] = pick(!busy && next() < 0.6 ? agents.slice(0, 2) : some)();
        const revised = "expectedRevision" in tools[operation as "claim"].shape;
        const payload = revised ? { ...more, expectedRevision } : more;
        const call = { schemaVersion: 1, requestId, operation, payload };
        const grant = {
          ...{ projectId: id, client: client(), name: who.name, tools: toolsLevel },
          ...{ write: true, full: false, reads: true as const },
        };
        const agent = {
          ...{ key: idOf(who.name), name: who.name, level: "work" as const, shared: desks },
        };
        let last: { ok?: boolean } = {};
        // Twice on both, since what was given once is another answer the second time.
        for (let i = 0; i < twice; i++) {
          const got = reply(there.ask(agent, { session: who.session, call }));
          // The same call with another ID counts once within minutes, on the server alone (ADR 0096).
          if (got.already) {
            expect([step, call, there.look()?.revision]).toEqual([step, call, revision()]);
            last = got;
            break;
          }
          const answer = dispatch(here(who.name), grant, call, undefined, nobody);
          last = reply(JSON.stringify(answer));
          expect([step, call, got]).toEqual([step, call, last]);
        }
        const { type } = Object((payload as { action?: object }).action) as { type?: string };
        count(type ? `${operation} ${type}` : operation, !!last.ok);
        if (operation === "discuss" && last.ok && !("already" in last) && type !== "watch") {
          if (type === "start") topics.push(requestId);
          said.push(requestId);
        }
      }
      // Whoever was given a message has it on both, by what is stored and not by what is in memory.
      const stored = new Talk(new Meter(storage), id).shelf(() => {});
      const given = ({ receipts }: Pick<typeof stored, "receipts">) =>
        (receipts?.(id) ?? [])
          .map(({ entry, reader, revision }) => JSON.stringify([entry, reader, revision]))
          .sort();
      expect([step, given(stored)]).toEqual([step, given(from.store)]);
      const { chain } = there.look() as Standing;
      if (chain !== chainOf(from.texts())) expect(allNewer(there).entries).toEqual(from.texts());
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
