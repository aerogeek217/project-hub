import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { doorOf } from "../../apps/server/door";
import { limits } from "../../apps/server/limits";
import { listen, storageOf, storesIn } from "../../apps/server/node";
import { PictureStore } from "../../apps/server/pictures";
import { ProjectStore } from "../../apps/server/project";
import { type Host, serve, serveWords } from "../../apps/server/serve";
import type { NewKey } from "../../packages/contracts/keys";
import { codeFor, digestOf, newComputerKey, signedHeaders } from "../../packages/platform/signing";
import { good, type Reply, talking } from "../server/fixtures/cloud";
import { allNewer, computer, shared } from "../server/fixtures/computer";
import { keyWith } from "../server/fixtures/keys";
import { original } from "../server/fixtures/original";
import { ownerDoes } from "../server/fixtures/owner";

/*
 * What this review found and the server stops since then (B108, PH-25): calls of a key that was
 * revoked meanwhile, changes of a computer that was removed meanwhile, large calls that are sent side
 * by side, and the text of a project that is off the server. Each is tried again in other ways than
 * it was found in, and so is whether what stops it gets in the way of anybody honest.
 */
const make = () => storageOf(new DatabaseSync(":memory:"));
const says = { type: "start", kind: "update", audience: "project", to: null, body: "x" };
const address = "https://hub.example";
const soon = (ms = 5) => new Promise((go) => setTimeout(go, ms));
const mostOfKey = limits.atOnce.key;

/** A server whose stores answer a moment later, as objects of their own on Cloudflare do. */
async function apart() {
  const from = await original();
  const door = from.issue("Door", { stage: "To do" });
  const [desk, laptop] = [computer(newComputerKey()), computer(newComputerKey())];
  const access = new AccessStore(make(), codeFor(desk.key));
  const [project, pictures] = [new ProjectStore(make(), from.id), new PictureStore(make())];
  const { keys, computers } = access;
  let before = async (_: string) => {};
  const later = <T extends object>(of: T, what: string) =>
    new Proxy(of, {
      get: (one, name) => {
        const run = Reflect.get(one, name, one);
        if (typeof run !== "function") return run;
        return async (...given: unknown[]) => {
          await before(`${what}.${String(name)}`);
          return run.apply(one, given);
        };
      },
    });
  const way = doorOf(project, {
    isIn: (one) => computers.isIn(one),
    spend: (...said) => keys.spend(...said),
  });
  const host = {
    ...{ access, keys: later(keys, "keys"), computers: later(computers, "computers") },
    ...{ desk: later(access.desk, "desk"), project: () => later(way, "project") },
    ...{ pictures: () => later(pictures, "pictures"), news: access.news.bind(access) },
    failed: () => {},
  } as unknown as Host;
  const asks = (path: string, init: object) =>
    serve(new Request(address + path, init as RequestInit), host, Date.now());
  const hub = talking({
    ...{ address, desk, ask: (request) => serve(request, host, Date.now()) },
    revision: () => project.look()?.revision,
  });
  good(await hub.joins(desk, "Desk"));
  await hub.joins(laptop, "Laptop");
  good(await hub.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
  await hub.copies(from);
  const path = `/v1/projects/${from.id}`;
  /** One call of an agent, by either way in, whose text may come later. */
  async function calls(
    key: string,
    over: "/mcp" | "/calls",
    name: string,
    input: object,
    end?: Promise<void>,
  ) {
    const requestId = crypto.randomUUID();
    const call = { schemaVersion: 1, operation: name, requestId, payload: input };
    const tool = { name, arguments: { session: "s", requestId, ...input } };
    const said =
      over === "/mcp"
        ? { jsonrpc: "2.0", id: 1, method: "tools/call", params: tool }
        : { session: "s", call };
    const text = JSON.stringify(said);
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(to) {
          to.enqueue(Buffer.from(text.slice(0, 1)));
          await end;
          to.enqueue(Buffer.from(text.slice(1)));
          to.close();
        },
      },
      { highWaterMark: 0 },
    );
    const sent = { method: "POST", headers: { authorization: `Bearer ${key}` }, duplex: "half" };
    const reply = await asks(over === "/mcp" ? over : path + over, { ...sent, body });
    const answer = (await reply.json()) as Reply;
    const inner = answer.result?.content?.[0]?.text;
    return { status: reply.status, ...(inner ? JSON.parse(inner) : answer) } as Reply;
  }
  return {
    ...{ from, door, desk, laptop, access, project, hub, asks, calls, path },
    before: (next: typeof before) => {
      before = next;
    },
  };
}
let t: Awaited<ReturnType<typeof apart>>;
const agent = (more: Partial<NewKey> = {}) =>
  t.hub.agent({ projects: [t.from.id], level: "work", ...more });
const said = () => t.project.look()?.said ?? 0;

describe("on a server whose stores are apart", () => {
  beforeEach(async () => {
    t = await apart();
  });
  afterEach(() => {
    vi.useRealTimers();
    t.from.close();
  });

  const ends: Record<string, (one: { id: string; sent: NewKey }) => void> = {
    "was revoked": ({ id }) => void t.access.keys.end(id, t.desk.key, Date.now()),
    "was replaced": ({ id, sent }) => {
      const more = { projects: sent.projects, name: "Next", replaces: id };
      const next = keyWith(Date.now(), more).sent;
      expect(t.access.keys.make(next, t.desk.key, Date.now()).ok).toBe(true);
    },
    "is over": ({ sent }) => void vi.setSystemTime(sent.ends + 1),
  };
  for (const [what, end] of Object.entries(ends))
    for (const over of ["/mcp", "/calls"] as const)
      test(`a key that ${what} does nothing with the calls that wait, by ${over}`, async () => {
        vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
        const one = await agent();
        const run = t.project.ask.bind(t.project) as (...of: unknown[]) => string;
        let runs = 0;
        // The first of them takes a while, and by then the owner heard that the key is over.
        t.project.ask = ((...of: unknown[]) => {
          const done = run(...of);
          if (!runs++) {
            vi.setSystemTime(Date.now() + limits.seen + 1);
            end(one);
          }
          return done;
        }) as typeof t.project.ask;
        const all = await Promise.all(
          Array.from({ length: mostOfKey }, (_, i) =>
            t.calls(one.key, over, "discuss", { action: { ...says, subject: `Planted ${i}` } }),
          ),
        );
        expect(all.map(({ status }) => status)).toEqual([200, ...Array(mostOfKey - 1).fill(401)]);
        // None of the others even got to the rules of the project.
        expect([said(), runs]).toEqual([1, 1]);
      });

  test("what still lands after revoking is at most what a key can have under way, for 0.2 seconds", async () => {
    const one = await agent();
    const all = Array.from({ length: 80 }, (_, i) =>
      t.calls(one.key, "/calls", "discuss", { action: { ...says, subject: `Planted ${i}` } }),
    );
    while (!said()) await soon(0);
    good(await t.hub.signed("POST", "/v1/keys/end", { id: one.id }));
    const at = said();
    const replies = await Promise.all(all);
    expect(said() - at).toBeLessThan(mostOfKey);
    expect(said()).toBe(replies.filter(({ ok }) => ok).length);
    // Nothing that comes later does anything.
    expect((await t.calls(one.key, "/calls", "list", {})).status).toBe(401);
  });

  /** Every request of a computer that changes something, and is good while that one is joined. */
  const changing: Record<string, () => [method: string, path: string, body?: object | string]> = {
    "a change": () => {
      const action = { type: "comment", id: t.door, note: "Mine" };
      const { change } = ownerDoes(t.laptop, allNewer(t.project), t.from.id, action);
      return ["POST", `${t.path}/changes`, change];
    },
    "taking the project to itself": () => {
      const { revision, chain, said, saidChain } = t.project.look() as Reply;
      return [
        "POST",
        `${t.path}/moves`,
        { type: "away", at: { revision, chain, said, saidChain } },
      ];
    },
    "taking it off the server": () => ["DELETE", t.path],
    "a new key": () => {
      const { sent } = keyWith(Date.now(), { name: "Hidden", projects: [t.from.id] });
      return ["POST", "/v1/keys", sent];
    },
    "the owner's lists": () => {
      const next = shared({ n: 2, paused: true });
      return ["PUT", "/v1/settings", t.laptop.shares(address, next, t.access.desk.settled())];
    },
    "the owner's rules": () => ["PUT", "/v1/rules", { digest: "A".repeat(43), texts: [] }],
    "what it says of the others": () => {
      const about = { kind: "removes", about: t.desk.key, counts: {} } as const;
      return ["POST", "/v1/says", t.laptop.says(address, 1, about)];
    },
    "removing the other one": () => ["POST", "/v1/computers/remove", { key: t.desk.key }],
  };
  /** Everything that a computer could have changed here. */
  const state = () => {
    const { desk, keys, computers } = t.access;
    const all = [t.project.look(), desk.settled(), desk.said(), desk.reads(undefined)];
    return JSON.stringify([...all, keys.list(Date.now()), computers.isIn(t.desk.key)]);
  };
  for (const [what, makes] of Object.entries(changing))
    test(`a computer that is removed meanwhile gets this in no more: ${what}`, async () => {
      for (const how of ["it waits in front of the store", "it holds back the end"]) {
        const [method, path, body = ""] = makes();
        const bytes = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
        const headers = signedHeaders(t.laptop, { method, address, path }, bytes, Date.now());
        let gone = false;
        const removes = async (name = "") => {
          // Its signature was good, so whatever is asked next comes after that.
          if (gone || name.startsWith("computers.signed")) return;
          gone = true;
          const { computers } = t.access;
          expect(computers.remove(t.laptop.key, t.desk.key, Date.now()).ok).toBe(true);
        };
        const stream = new ReadableStream<Uint8Array>({
          async pull(to) {
            if (how.includes("holds")) await removes();
            if (bytes.length) to.enqueue(bytes);
            to.close();
          },
        });
        if (how.includes("waits")) t.before(removes);
        const before = state();
        const reply = await t.asks(path, { method, headers, body: stream, duplex: "half" });
        t.before(async () => {});
        expect([how, gone, reply.status], what).toEqual([how, true, 401]);
        expect(await reply.json(), what).toMatchObject({ ok: false, reason: "removed" });
        expect(state(), what).toBe(before);
        // The same goes through for one that is in, so nothing else was wrong with it.
        const laptop = computer(newComputerKey());
        t.laptop = laptop;
        await t.hub.joins(laptop, "Laptop");
        const letIn = { key: laptop.key, name: "Laptop" };
        good(await t.hub.signed("POST", "/v1/computers/approve", letIn));
      }
      const [method, path, body = ""] = makes();
      if (what === "taking it off the server") {
        const [, moves, away] = changing["taking the project to itself"]?.() ?? [];
        good(await t.hub.signed("POST", moves ?? "", away as object, t.laptop));
      }
      const sent = body === "" ? undefined : (body as object);
      expect(await t.hub.signed(method, path, sent, t.laptop), what).toMatchObject({ ok: true });
    });

  test("one key's calls that never end are in nobody else's way, and never in the owner's", async () => {
    const [slow, other] = [await agent({ name: "Slow" }), await agent({ name: "Other" })];
    let end = () => {};
    const over = new Promise<void>((go) => {
      end = go;
    });
    const all = Array.from({ length: 3 * mostOfKey }, (_, i) =>
      t.calls(slow.key, i % 2 ? "/mcp" : "/calls", "list", {}, over),
    );
    await soon(20);
    // Another key gets its answer, also for a write, and so does a computer.
    expect((await t.calls(other.key, "/mcp", "list", {})).ok).toBe(true);
    const action = { ...says, subject: "Hinges" };
    expect((await t.calls(other.key, "/calls", "discuss", { action })).ok).toBe(true);
    expect((await t.hub.signed("GET", t.path)).ok).toBe(true);
    const note = { type: "comment", id: t.door, note: "Mine" };
    const { change } = ownerDoes(t.desk, allNewer(t.project), t.from.id, note);
    expect((await t.hub.signed("POST", `${t.path}/changes`, change)).ok).toBe(true);
    end();
    const replies = await Promise.all(all);
    expect(replies.filter(({ ok }) => ok)).toHaveLength(mostOfKey);
    expect(replies.filter(({ status }) => status === 429)).toHaveLength(2 * mostOfKey);
    // And it goes on with its own.
    expect((await t.calls(slow.key, "/mcp", "list", {})).ok).toBe(true);
  });

  test("the owner's computer gets its answers while calls of several keys never end", async () => {
    const keys = await Promise.all(["A", "B", "C"].map((name) => agent({ name })));
    let end = () => {};
    const over = new Promise<void>((go) => {
      end = go;
    });
    const all = keys.flatMap(({ key }) =>
      Array.from({ length: mostOfKey }, () => t.calls(key, "/mcp", "list", {}, over)),
    );
    await soon(20);
    for (const path of [t.path, "/v1/keys", "/v1/computers", "/v1/settings"])
      expect((await t.hub.signed("GET", path)).ok, path).toBe(true);
    // So the owner can still end one of them, and that one's calls do nothing once they are here.
    good(await t.hub.signed("POST", "/v1/keys/end", { id: keys[0]?.id }));
    await soon(limits.seen + 20);
    end();
    const replies = await Promise.all(all);
    expect(replies.slice(0, mostOfKey).every(({ status }) => status === 401)).toBe(true);
    expect(replies.slice(mostOfKey).every(({ ok }) => ok)).toBe(true);
  });

  test("honest agents aren't held up: many sessions of one key, and the longest review", async () => {
    const one = await agent();
    let away = 0;
    const session = async (i: number) => {
      for (;;) {
        const reply = await t.calls(one.key, "/mcp", "list", { session: `s${i}` });
        if (reply.status !== 429) return reply.ok;
        away++;
        await soon(50);
      }
    };
    expect(await Promise.all(Array.from({ length: 24 }, (_, i) => session(i)))).toEqual(
      Array(24).fill(true),
    );
    expect(away).toBeGreaterThan(0);
    good(await one.writes("claim", { id: t.door }));
    // Full of the signs that would count outside of a text.
    const words = '"It" shuts: {yes}, [no], and a \\ or two. '.repeat(60);
    const each = { requirement: "R-1", met: "yes", evidence: words.slice(0, 480) };
    const criteria = Array.from({ length: 80 }, (_, i) => ({ ...each, criterion: i + 1 }));
    const [note, test, expected] = [1_900, 1_900, 1_900].map((n) => words.slice(0, n));
    const review = { note, evidence: note, verification: note, remaining: note, test, expected };
    const reply = await one.writes("review", { id: t.door, ...review, criteria });
    // It's the rules of the project that answer, about a requirement that isn't there.
    expect(reply.why).not.toBe(serveWords.many);
    expect(JSON.stringify(reply)).toContain("R-1");
    good(await one.writes("review", { id: t.door, ...review }));
  });
});

describe("the text of a project", () => {
  test("is in no file of the server once the project is off it, whoever wrote it there", async () => {
    const from = await original();
    const words = ["Zebrawood", "Padouk", "Bubinga", "Wenge", "Cocobolo", "Ziricote"];
    const [title, brief, note, talk, idea, picture] = words;
    const door = from.issue(`Door ${title}`, { stage: "To do", description: `Of ${brief}` });
    from.work({ type: "comment", id: door, note: `Not ${note}` });
    const dir = mkdtempSync(join(tmpdir(), "hub-fixed-"));
    const desk = newComputerKey();
    let stores = storesIn(dir, codeFor(desk.key));
    let server = await listen(stores, { port: 0 });
    const port = Number(new URL(server.url).port);
    const hub = talking({
      ...{ address: server.url, desk, ask: (request) => fetch(request) },
      revision: (id) => stores.project(id).look()?.revision,
    });
    const there = () => {
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((one) => one.isFile())
        .map((one) => readFileSync(join(one.parentPath, one.name), "latin1"));
      return words.filter((word) => files.some((text) => text.includes(word)));
    };
    try {
      good(await hub.joins(desk, "Desk"));
      const path = `/v1/projects/${from.id}`;
      const bytes = Buffer.from(`A picture of ${picture} `.repeat(9_000));
      // The second time it's a project that was here before, as when the owner changes their mind.
      for (const time of ["first", "second"]) {
        await hub.copies(from);
        const agent = await hub.agent({ projects: [from.id], level: "work", name: time });
        good(await agent.writes("discuss", { action: { ...says, subject: `Of ${talk}` } }));
        good(await agent.writes("idea", { title: `Of ${idea}` }));
        const put = `${path}/pictures?digest=${createDigest(bytes)}`;
        good(await hub.signed("PUT", put, new Uint8Array(bytes)));
        expect(there(), time).toEqual(words);
        const { revision, chain, said, saidChain } = good(await hub.signed("GET", path)).at;
        const at = { revision, chain, said, saidChain };
        good(await hub.signed("POST", `${path}/moves`, { type: "away", at }));
        good(await hub.signed("DELETE", path));
        expect(there(), time).toEqual([]);
        await server.close();
        stores.close();
        expect(there(), time).toEqual([]);
        stores = storesIn(dir);
        server = await listen(stores, { port });
        // What `fetch` still had open to the one before is of no use any more.
        while (!(await fetch(`${server.url}/health`).catch(() => undefined))?.ok) await soon();
        expect((await hub.signed("GET", path)).status).toBe(404);
      }
    } finally {
      await server.close();
      stores.close();
      rmSync(dir, { recursive: true, force: true });
      from.close();
    }
  });
});
const createDigest = (bytes: Buffer) => Buffer.from(digestOf(bytes), "base64url").toString("hex");
