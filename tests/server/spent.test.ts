import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { serveWords } from "../../apps/server/serve";
import { isSpent, nextDay } from "../../apps/server/spent";
import type { Storage } from "../../apps/server/storage";
import { type Cloud, cloud, good } from "./fixtures/cloud";
import { type Original, original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** What everybody hears when the host has nothing left for today (B106, S09). */
const noon = Date.UTC(2027, 0, 5, 12);
const midnight = Date.UTC(2027, 0, 6);
const isWrite = (sql: string) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);

describe.each(parts)("a day of the host that is used up, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  let id = "";
  /** What the host says to a write, and to everything else. */
  let says: { write?: string | undefined; read?: string | undefined } = {};
  beforeEach(async () => {
    vi.useFakeTimers({ now: noon, toFake: ["Date"] });
    says = {};
    from = await original();
    id = from.issue("Door", { stage: "To do" });
    server = await cloud(() => {
      const is = make();
      const runs: Storage["run"] = (sql, ...values) => {
        const no = isWrite(sql) ? says.write : says.read;
        if (no) throw Error(no);
        return is.run(sql, ...values);
      };
      return new Proxy(is, {
        get: (of, name) => {
          const part = name === "run" ? runs : Reflect.get(of, name, of);
          return typeof part === "function" ? part.bind(of) : part;
        },
      });
    });
    await server.copies(from);
    server.goes.spent = (error) =>
      isSpent(error, {
        writes: () => server.about().tries(Date.now()),
        reads: () => server.about().projects(),
      });
  });
  afterEach(() => {
    vi.useRealTimers();
    from.close();
  });
  const path = () => `/v1/projects/${from.id}`;

  test.each([
    ["the host's words say so", "Exceeded allowed rows written in Durable Objects free tier."],
    ["it only stops writing", "Something nobody has read before"],
  ])(
    "a computer and an agent hear when it goes on, and what they sent counts once: %s",
    async (_, write) => {
      const agent = await server.agent({ projects: [from.id] });
      good(await agent("list"));
      const { change } = server.owner(from.id, { type: "comment", id, note: "Use oak." });
      const requestId = crypto.randomUUID();
      says = { write };
      expect(await server.does(from.id, change)).toMatchObject({
        ...{ status: 503, ok: false, reason: "today", why: serveWords.today, until: midnight },
      });
      expect(await agent.writes("claim", { id }, requestId)).toMatchObject({
        ...{ ok: false, reason: "limited", why: serveWords.today },
      });
      const call = { call: { operation: "list", requestId: crypto.randomUUID() }, session: "one" };
      const body = JSON.stringify({ ...call, name: "Builder" });
      const headers = { authorization: `Bearer ${agent.key}` };
      const asked = new Request(`${server.address}${path()}/calls`, {
        ...{ method: "POST", headers, body },
      });
      const reply = await server.ask(asked);
      expect([reply.status, reply.headers.get("retry-after")]).toEqual([429, String(12 * 60 * 60)]);
      expect(await reply.json()).toMatchObject({ reason: "limited", why: serveWords.today });
      says = {};
      good(await server.does(from.id, change));
      good(await server.does(from.id, change));
      good(await agent.writes("claim", { id }, requestId));
      const { entries } = await server.reads(from.id);
      expect(entries.filter((one: string) => one.includes("Use oak."))).toHaveLength(1);
    },
  );

  test("anything else that goes wrong is no day that is used up", async () => {
    const { change } = server.owner(from.id, { type: "comment", id, note: "Use oak." });
    for (const no of [
      { write: "database or disk is full: SQLITE_FULL" },
      { write: "Internal error", read: "Internal error" },
    ]) {
      says = no;
      expect(await server.does(from.id, change)).toMatchObject({ status: 500, reason: "internal" });
    }
    says = {};
    good(await server.does(from.id, change));
  });
});

test("one write that failed as a connection broke is no day that is used up", async () => {
  let left = 1;
  const writes = () => {
    if (left-- > 0) throw Error("Network connection lost.");
  };
  expect(await isSpent(Error("What?"), { writes, reads: () => {} })).toBe(false);
  left = 2;
  expect(await isSpent(Error("What?"), { writes, reads: () => {} })).toBe(true);
  // A size that is too large says nothing of the day, and stays too large tomorrow.
  const tooLarge = Error("Statement exceeded the maximum size");
  expect(await isSpent(tooLarge, { writes: () => {}, reads: () => {} })).toBe(false);
});

test("the next day begins at midnight in UTC", () => {
  expect(nextDay(noon)).toBe(midnight);
  expect(nextDay(midnight)).toBe(midnight + 24 * 60 * 60_000);
});
