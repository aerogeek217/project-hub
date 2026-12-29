import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { type On, refusedConnection } from "./fixtures/syncDesk";
import { adds, is, limit, pause, rounds, three } from "./fixtures/syncShared";

/*
 * Random changes on three of the owner's computers. Each can lose its connection or an answer, be
 * closed in between, or find the server put back to an earlier point. A plain list of who knew of
 * what says what has to count in the end: the last ones, and of those that didn't know of each other
 * the stricter limit, the copies of all, and every pause that nobody ended who knew of it.
 */
type Kind = "limit" | "copies" | "pause";
type Change = { kind: Kind; to: number | string[] | boolean; knew: ReadonlySet<Change> };
const steps = {
  ...{ limit: 4, copies: 1, pause: 3, adds: 1, looks: 12, connection: 4 },
  ...{ keeps: 2, goesBack: 2, answerLost: 1, notSent: 1, restarts: 1 },
};
const all = Object.entries(steps).flatMap(([step, often]) => Array(often).fill(step) as string[]);
const keys = ["a", "b", "c"].map((one) => `${one.repeat(42)}A`);
/** The same numbers for the same seed, from 0 to 1. */
function numbers(seed: number) {
  let now = seed * 7_919 + 1;
  return () => {
    now = (now * 48_271) % 2_147_483_647;
    return now / 2_147_483_647;
  };
}
const goesBy = (at: On) => {
  const { waits, settled } = JSON.parse(readFileSync(join(at.dir, "server.trust.json"), "utf8"));
  return (waits?.settled ?? settled)?.settings.signature as string | undefined;
};

test.each(Array.from({ length: 16 }, (_, seed) => seed + 1))(
  "what the owner did last counts everywhere, whatever happened in between (%i)",
  async (seed) => {
    const { server, desk, laptop, kitchen, id } = await three();
    const computers = [desk, laptop, kitchen].map((at) => ({ at, knows: new Set<Change>() }));
    const changes: Change[] = [];
    /** What was known where each of the settings was made that the server had. */
    const madeOf = new Map<string | undefined, ReadonlySet<Change>>();
    const there = () => server.about().settled()?.settings.signature;
    const kept: (() => void)[] = [];
    const next = numbers(seed);
    const one = <T>(of: readonly T[]) => of[Math.floor(next() * of.length)] as T;

    const looks = async (it: (typeof computers)[number]) => {
      const was = there();
      await it.at.desk.look();
      if (it.at.net.down && there() === was) return;
      const [mine, now] = [goesBy(it.at), there()];
      const both = new Set([...it.knows, ...(madeOf.get(was) ?? []), ...(madeOf.get(mine) ?? [])]);
      if (now !== was) madeOf.set(now, new Set([...both, ...(madeOf.get(now) ?? [])]));
      if (mine === now) it.knows = both;
    };
    const did = (it: (typeof computers)[number], kind: Kind, to: Change["to"]) => {
      const change = { kind, to, knew: new Set(it.knows) };
      changes.push(change);
      it.knows.add(change);
    };
    for (let i = 0; i < 35; i++) {
      const [step, it] = [one(all), one(computers)];
      const { at } = it;
      if (step === "limit") {
        const to = Math.floor(next() * 9) + 1;
        if (to === at.own.returns[id]) continue;
        limit(at, id, to);
        did(it, "limit", to);
      }
      if (step === "copies") {
        const to = keys.filter(() => next() < 0.5);
        at.desk.trust.wants({ copies: { [id]: to } });
        did(it, "copies", to);
      }
      if (step === "pause") {
        pause(at, !at.own.paused);
        did(it, "pause", at.own.paused);
      }
      if (step === "adds") await adds(at, `Waiting ${seed} ${i}`);
      if (step === "looks") await looks(it);
      if (step === "connection") at.net.down = !at.net.down;
      if (step === "restarts") at.restarts();
      if (step === "keeps") kept.push(server.keeps("access"));
      if (step === "goesBack" && kept.length) {
        one(kept)();
        server.restart();
      }
      if ((step === "answerLost" || step === "notSent") && !at.net.down) {
        const when = step === "answerLost" ? "after" : "before";
        at.net[when] = (request: Request) => {
          if (!is(request, "PUT", "/v1/settings")) return undefined;
          at.net.down = true;
          throw refusedConnection();
        };
        await looks(it);
        at.net[when] = undefined;
      }
    }
    for (const { at } of computers) at.net.down = false;
    for (let i = 0; i < 5; i++)
      for (const { at } of computers) {
        const its = await at.desk.server();
        if (its && at.desk.trust.difference()) await at.desk.trust.chooses(its, "ours");
        await rounds(1, at);
      }
    const last = there();
    await rounds(2, ...computers.map(({ at }) => at));
    expect(there()).toBe(last);

    const lasts = (kind: Kind) => {
      const its = changes.filter((change) => change.kind === kind);
      return its.filter((change) => !its.some(({ knew }) => knew.has(change)));
    };
    const limits = lasts("limit").map(({ to }) => Number(to));
    const copies = [...new Set(lasts("copies").flatMap(({ to }) => to as string[]))].sort();
    const isEnded = (it: Change) =>
      changes.some(({ kind, to, knew }) => kind === "pause" && !to && knew.has(it));
    const paused = changes.some((it) => it.kind === "pause" && it.to && !isEnded(it));
    for (const { at } of computers) {
      expect([goesBy(at), at.desk.trouble(), at.failures]).toEqual([last, undefined, []]);
      expect({
        ...{ limit: at.own.returns[id], paused: at.own.paused },
        copies: at.desk.trust.copiesOf(id) ?? [],
      }).toEqual({ limit: limits.length ? Math.min(...limits) : undefined, paused, copies });
    }
  },
);
