import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { type Asks, doorOf } from "../../apps/server/door";
import { keyWords } from "../../apps/server/keys";
import { days, limits, prices } from "../../apps/server/limits";
import { listen, storesIn } from "../../apps/server/node";
import { type Host, serve, serveWords } from "../../apps/server/serve";
import { UnderWay } from "../../apps/server/turns";
import { type SignedHead, signedHeads } from "../../packages/contracts/computers";
import { format } from "../../packages/contracts/format";
import { nothing } from "../../packages/core/synced";
import { hashOf, looksLikeKey } from "../../packages/platform/agentKeys";
import { type ComputerKey, codeFor, signedHeaders } from "../../packages/platform/signing";
import { allNewer, onTop, shared, computer as signing } from "./fixtures/computer";
import { isThere, keyIn } from "./fixtures/keys";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** Every address of the server, who may use it and how much (B102). */
let dir = "";
let from: Original;
let stores: ReturnType<typeof storesIn>;
const asked: Asks = {
  isIn: (computer) => stores.access.computers.isIn(computer),
  spend: (...said) => stores.access.keys.spend(...said),
};
/** The joined computer that signs what is sent, while there is one. */
const me = signing(undefined, "http://127.0.0.1");
const computer: ComputerKey = me;
let joined = false;
let failures: unknown[] = [];
let host: Host;
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "hub-serve-"));
  from = await original();
  stores = storesIn(dir, codeFor(computer.key));
  failures = [];
  host = {
    access: stores.access,
    keys: stores.access.keys,
    project: (id) => doorOf(stores.project(id), asked),
    computers: stores.access.computers,
    desk: stores.access.desk,
    news: (...said) => stores.access.news(...said),
    pictures: (id) => stores.pictures(id),
    failed: (error) => failures.push(error),
  };
  joined = true;
  const asks = await send("POST", "/v1/computers", JSON.stringify({ name: "Desk" }));
  expect(await asks.json()).toMatchObject({ waiting: false });
  joined = false;
});
afterEach(() => {
  vi.useRealTimers();
  stores.close();
  from.close();
  rmSync(dir, { recursive: true, force: true });
});
const now = Date.UTC(2027, 0, 4, 9);
const uuid = () => crypto.randomUUID();
const send = (
  method: string,
  path: string,
  body?: string | Uint8Array<ArrayBuffer>,
  headers = {},
  at = now,
) => {
  const address = "http://127.0.0.1";
  const signed = joined
    ? signedHeaders(computer, { method, address, path }, Buffer.from(body ?? ""), at)
    : {};
  const more = { method, headers: { ...signed, ...headers }, ...(body ? { body } : {}) };
  return serve(new Request(address + path, more), host, at);
};
const keyFor = (projects: string[], more: object = {}) =>
  keyIn(stores.access, computer.key, now, { projects, ...more });
const keyLasts = 90 * 24 * 60 * 60_000;
/** An agent's call over the web, and what came back. */
async function call(
  key: string,
  operation: string,
  payload: object = {},
  { id = from.id, session = "s1", at = now } = {},
) {
  const body = JSON.stringify({
    session,
    call: { schemaVersion: 1, requestId: uuid(), operation, payload },
  });
  const auth = { authorization: `Bearer ${key}` };
  const reply = await send("POST", `/v1/projects/${id}/calls`, body, auth, at);
  return { status: reply.status, headers: reply.headers, body: await reply.json() };
}
/** Sends the whole project, over the web. */
async function copied() {
  joined = true;
  const texts = from.texts();
  const path = `/v1/projects/${from.id}`;
  const sent = await send("PUT", `${path}/copy?from=1&format=${format}`, packed(texts));
  expect(sent.status).toBe(200);
  const settings = me.shares("http://127.0.0.1", shared(), undefined, now);
  expect((await send("PUT", "/v1/settings", JSON.stringify(settings))).status).toBe(200);
  const wrote = JSON.stringify(me.wrote(from.id, nothing, onTop(nothing, texts)));
  const signed = `${path}/copy?from=1&format=${format}&what=written`;
  expect((await send("PUT", signed, packed([wrote]))).status).toBe(200);
  const end = JSON.stringify(me.ends(from.id, texts));
  expect((await send("POST", `${path}/copied`, end)).status).toBe(200);
  joined = false;
  return texts;
}

test("health says that the server runs, and nothing of what it has", async () => {
  await copied();
  const reply = await send("GET", "/health");
  expect([reply.status, await reply.text()]).toEqual([200, `{"ok":true}`]);
  expect((await send("POST", "/health", "{}")).status).toBe(405);
});

test("nothing but health is given to somebody without a key or a joined computer", async () => {
  const texts = await copied();
  const path = `/v1/projects/${from.id}`;
  const ways: [string, string, number][] = [
    ["GET", "/", 404],
    ["GET", "/v1/projects", 401],
    ["POST", "/v1/projects", 404],
    ["GET", "/v1/keys", 401],
    ["POST", "/v1/keys", 401],
    ["POST", "/v1/keys/end", 401],
    ["POST", "/v1/keys/projects", 401],
    ["DELETE", "/v1/keys", 404],
    ["POST", "/mcp", 401],
    ["GET", "/mcp", 405],
    ["DELETE", "/mcp", 405],
    ["GET", "/admin", 404],
    ["GET", path, 401],
    ["POST", "/v1/news", 401],
    ["GET", "/v1/news", 404],
    ["GET", "/v1/settings", 401],
    ["PUT", "/v1/settings", 401],
    ["GET", "/v1/rules", 404],
    ["PUT", "/v1/rules", 401],
    ["GET", "/v1/says", 401],
    ["POST", "/v1/says", 401],
    ["GET", `${path}/history?after=0&format=${format}`, 404],
    ["GET", `${path}/newer?after=0&said=0&format=${format}`, 401],
    ["POST", `${path}/changes`, 401],
    ["PUT", `${path}/settings`, 404],
    ["POST", `${path}/moves`, 401],
    ["POST", `${path}/pictures`, 401],
    ["PUT", `${path}/pictures?digest=${"a".repeat(64)}`, 401],
    ["GET", `${path}/pictures?digest=${"a".repeat(64)}`, 401],
    ["PUT", `${path}/copy?from=1&format=${format}`, 401],
    ["POST", `${path}/copied`, 401],
    ["POST", `${path}/calls`, 401],
    ["DELETE", path, 401],
    ["GET", `${path}/calls`, 404],
    ["GET", "/v1/projects/%2e%2e%2faccess", 404],
  ];
  for (const [method, at, status] of ways) {
    const body = method === "GET" || method === "DELETE" ? undefined : "{}";
    const reply = await send(method, at, body);
    expect([method, at, reply.status]).toEqual([method, at, status]);
    const said = await reply.text();
    expect(said).not.toContain("Garden");
    expect(said).not.toContain(chainOf(texts));
    expect(reply.headers.get("cache-control")).toBe("no-store");
  }
  // And nobody can tell from it whether a project is there.
  const other = await send("GET", `/v1/projects/${uuid()}`);
  expect(other.status).toBe(401);
  expect(
    readdirSync(join(dir, "projects")).filter((name) => name.endsWith(".sqlite")),
  ).toHaveLength(1);
});

test("no page in a browser gets to an address for agents, whatever key it sends (B106)", async () => {
  await copied();
  const { key } = keyFor([from.id]);
  const headers = { authorization: `Bearer ${key}`, origin: "https://page.example" };
  const call = JSON.stringify({ call: { operation: "list", requestId: uuid() }, session: null });
  for (const path of ["/mcp", `/v1/projects/${from.id}/calls`]) {
    const reply = await send("POST", path, call, headers);
    expect([path, reply.status, (await reply.json()).why]).toEqual([
      ...[path, 403, serveWords.browser],
    ]);
  }
});

test("a key is good for its projects, until it ends or is ended", async () => {
  await copied();
  const { id, key } = keyFor([from.id]);
  expect(looksLikeKey(key)).toBe(true);
  expect(await call(key, "list")).toMatchObject({ status: 200, body: { ok: true } });
  expect(await call(key, "list", {}, { at: now + keyLasts - 1 })).toMatchObject({ status: 200 });
  expect(await call(key, "list", {}, { at: now + keyLasts })).toMatchObject({
    ...{ status: 401, body: { ok: false, why: keyWords.unknown } },
  });
  stores.access.keys.end(id, computer.key, now);
  const ended = await call(key, "list");
  expect(ended).toMatchObject({ status: 401, body: { why: keyWords.unknown } });
  expect(ended.headers.get("www-authenticate")).toBe("Bearer");
  for (const wrong of ["hub_x", "x", `hub_${"A".repeat(43)}`, `${key}x`])
    expect((await call(wrong, "list")).status).toBe(401);
});

test("a project that isn't there and one that the key isn't for give the same answer", async () => {
  await copied();
  const { key } = keyFor([uuid()]);
  const [there, not] = [await call(key, "list"), await call(key, "list", {}, { id: uuid() })];
  expect(there.status).toBe(404);
  expect(there.body).toEqual(not.body);
  // One that the key is for, but that nobody ever sent.
  const gone = uuid();
  const { key: early } = keyFor([gone]);
  const none = await call(early, "list", {}, { id: gone });
  expect(none).toMatchObject({ status: 200, body: { ok: false } });
});

test("the key itself is nowhere on the disk, and in no answer", async () => {
  await copied();
  const { key } = keyFor([from.id]);
  const answer = await call(key, "list");
  expect(JSON.stringify(answer.body)).not.toContain(key.slice(4));
  stores.close();
  const files = [
    ...readdirSync(dir).filter((name) => name.startsWith("access")),
    ...readdirSync(join(dir, "projects")).map((name) => join("projects", name)),
  ].map((name) => readFileSync(join(dir, name), "latin1"));
  expect(files.length).toBeGreaterThan(1);
  for (const text of files) expect(text).not.toContain(key.slice(4));
  expect(files.some((text) => text.includes(hashOf(key)))).toBe(true);
  stores = storesIn(dir);
  host.access = stores.access;
  host.keys = stores.access.keys;
  host.desk = stores.access.desk;
  host.project = (id) => doorOf(stores.project(id), asked);
  // What was made before is still good after a restart.
  expect(await call(key, "list")).toMatchObject({ status: 200, body: { ok: true } });
});

test("nothing of a project can be read on the disk once it's off the server", async () => {
  const words = ["Hang the brass door", "beside the blue shed", "a picture of it"];
  for (const word of words.slice(0, 2)) from.issue(word);
  await copied();
  const title = "Garden shed";
  joined = true;
  const path = `/v1/projects/${from.id}`;
  const picture = Buffer.from(`${words[2]} `.repeat(1_000));
  const digest = createHash("sha256").update(picture).digest("hex");
  const put = await send("PUT", `${path}/pictures?digest=${digest}`, new Uint8Array(picture));
  expect(put.status).toBe(200);
  /** Which of these are in any file of the server. */
  const there = () => {
    const files = readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((one) => one.isFile())
      .map((one) => readFileSync(join(one.parentPath, one.name), "latin1"));
    return [...words, title].map((one) => files.some((text) => text.includes(one)));
  };
  const at = onTop(nothing, from.texts());
  const packedAway = await send("POST", `${path}/moves`, JSON.stringify({ type: "away", at }));
  expect(packedAway.status).toBe(200);
  expect(there()).toEqual([true, true, true, true]);
  expect((await send("DELETE", path)).status).toBe(200);
  expect(there().slice(0, 3)).toEqual([false, false, false]);
  expect((await send("GET", path)).status).toBe(404);
  // It can come back at once, and it's as if it had never been there.
  joined = false;
  await copied();
  expect(stores.project(from.id).look()).toMatchObject({ revision: from.texts().length });
  joined = true;
  await send("POST", `${path}/moves`, JSON.stringify({ type: "away", at }));
  expect((await send("DELETE", path)).status).toBe(200);
  // Its title was in the list of projects too, and is overwritten there.
  stores.close();
  expect(there()).toEqual([false, false, false, false]);
  stores = storesIn(dir);
  expect(stores.project(from.id).stands()).toMatchObject({ ok: false, reason: "gone" });
  expect(failures).toEqual([]);
});
test("a second server doesn't get at the files of the first", () => {
  expect(() => storesIn(dir)).toThrow("locked");
  stores.close();
  stores = storesIn(dir);
  expect(stores.access.keys.enter("nobody", "p", null, Date.now())).toMatchObject({ ok: false });
});
test("too many calls are turned away and told when to come back", async () => {
  await copied();
  const { key } = keyFor([from.id]);
  for (let i = 0; i < limits.minute; i++) expect((await call(key, "list")).status).toBe(200);
  const over = await call(key, "list", {}, { at: now + 20_000 });
  expect(over).toMatchObject({ status: 429, body: { why: keyWords.minute } });
  expect(over.headers.get("retry-after")).toBe("40");
  // Another key isn't held up by it, and a minute later neither is this one.
  expect((await call(keyFor([from.id]).key, "list")).status).toBe(200);
  expect((await call(key, "list", {}, { at: now + 60_000 })).status).toBe(200);
});

test("what is too large, broken or not a call at all is refused before it counts", async () => {
  await copied();
  const { key } = keyFor([from.id]);
  const auth = { authorization: `Bearer ${key}` };
  const to = `/v1/projects/${from.id}/calls`;
  const large = await send("POST", to, "x".repeat(limits.call + 1), auth);
  expect([large.status, await large.json()]).toEqual([
    413,
    { ok: false, reason: "large", why: serveWords.large },
  ]);
  for (const body of [
    "{",
    "[]",
    "null",
    "{}",
    `{"session":"a b","call":{}}`,
    new Uint8Array([255]),
  ])
    expect((await send("POST", to, body, auth)).status).toBe(400);
  // Cloudflare can't pass on what is nested as deep as this, and the caller has to hear why.
  const deep = `{"session":"s","call":${"[".repeat(5_000)}${"]".repeat(5_000)}}`;
  const nested = await send("POST", to, deep, auth);
  expect([nested.status, await nested.json()]).toMatchObject([400, { why: serveWords.deep }]);
  // The same words as on a computer for a call that is wrong inside.
  const wrong = await send("POST", to, JSON.stringify({ session: "s", call: { a: 1 } }), auth);
  expect(wrong.status).toBe(200);
  expect(await wrong.json()).toMatchObject({ ok: false, reason: "invalid" });
  expect(failures).toEqual([]);
});

test("a stream that says it is short and isn't is stopped where it gets too long", async () => {
  const { key } = keyFor([from.id]);
  let given = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(to) {
      given += 65_536;
      to.enqueue(new Uint8Array(65_536));
    },
  });
  const request = new Request(`http://127.0.0.1/v1/projects/${from.id}/calls`, {
    ...{ method: "POST", body, duplex: "half" },
    headers: { authorization: `Bearer ${key}` },
  } as RequestInit);
  expect((await serve(request, host, now)).status).toBe(413);
  expect(given).toBeLessThan(limits.call + 4 * 65_536);
});

test("a computer reads what is new, and changes something", async () => {
  const id = from.issue("Door");
  const texts = await copied();
  const path = `/v1/projects/${from.id}`;
  joined = true;
  const { at } = await (await send("GET", path)).json();
  expect(at).toMatchObject({ revision: 2, whole: true, format });
  const read = async (query: string) => (await send("GET", `${path}/newer${query}`)).json();
  expect(await read(`?after=0&said=0&format=${format}`)).toMatchObject({
    ...{ ok: true, entries: texts, messages: [], at: { revision: 2, chain: chainOf(texts) } },
    written: [{ from: [0, 0], to: [2, 0], key: computer.key }],
  });
  expect(await read(`?after=2&said=0&format=${format}`)).toMatchObject({ entries: [] });
  for (const query of [
    ...["", "?after=-1&said=0&format=49", "?after=0&said=0", "?after=1.5&said=0&format=49"],
    ...["?after=x", "?after=0&format=49"],
  ])
    expect((await send("GET", `${path}/newer${query}`)).status).toBe(400);
  const old = await send("GET", `${path}/newer?after=0&said=0&format=${format - 1}`);
  expect(old.status).toBe(426);
  // Further than the server is: somebody gave it an older copy of its disk.
  expect(await read(`?after=3&said=0&format=${format}`)).toMatchObject({
    ...{ ok: false, reason: "behind", at: { revision: 2 } },
  });
  from.work({ type: "comment", id, note: "Use oak." });
  const change = me.adds(from.id, at, from.texts().slice(2));
  const done = await send("POST", `${path}/changes`, JSON.stringify(change));
  expect(await done.json()).toMatchObject({ ok: true, at: { revision: 3 } });
  const stale = JSON.stringify(
    me.adds(from.id, at, [`${change.entries[0]}`.replace("oak", "pine")]),
  );
  expect((await send("POST", `${path}/changes`, stale)).status).toBe(409);
  expect(allNewer(stores.project(from.id)).entries).toEqual(from.texts());
  expect((await send("GET", `/v1/projects/${uuid()}`)).status).toBe(404);
  expect(failures).toEqual([]);
});

test("a key that is ended while a call with it is on its way does nothing more", async () => {
  const door = from.issue("Door", { stage: "To do" });
  const texts = await copied();
  vi.useFakeTimers({ now, toFake: ["Date"] });
  let looks = 0;
  const { keys } = stores.access;
  host.keys = {
    ...{ enter: (...of) => keys.enter(...of), list: (at) => keys.list(at) },
    ...{ make: (...of) => keys.make(...of), end: (...of) => keys.end(...of) },
    ...{ change: (...of) => keys.change(...of), changes: (at) => keys.changes(at) },
    spend: (...of) => {
      looks++;
      return keys.spend(...of);
    },
  };
  const claim = { id: door, requestId: uuid(), expectedRevision: texts.length };
  const asks = {
    "/mcp": {
      ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
      params: { name: "claim", arguments: { ...claim, session: "s1" } },
    },
    [`/v1/projects/${from.id}/calls`]: {
      session: "s1",
      call: {
        ...{ schemaVersion: 1, requestId: uuid(), operation: "claim" },
        payload: { id: door, expectedRevision: texts.length },
      },
    },
  };
  /** A call whose end comes that much later, and what happens by then. */
  async function held(path: string, asked: object, ms: number, meanwhile: () => void, key: string) {
    let finish = () => {};
    const body = new ReadableStream({
      start(to) {
        finish = () => {
          to.enqueue(Buffer.from(JSON.stringify(asked)));
          to.close();
        };
      },
    });
    const headers = { authorization: `Bearer ${key}` };
    const sent = { method: "POST", headers, body, duplex: "half" } as RequestInit;
    const reply = serve(new Request(`http://127.0.0.1${path}`, sent), host, Date.now());
    await new Promise((done) => setTimeout(done, 20));
    vi.setSystemTime(Date.now() + ms);
    meanwhile();
    finish();
    return { status: (await reply).status, body: await (await reply).json() };
  }
  for (const [path, asked] of Object.entries(asks)) {
    const { id, key } = keyFor([from.id]);
    const end = () => stores.access.keys.end(id, computer.key, Date.now());
    expect(await held(path, asked, 5_000, end, key)).toMatchObject({
      ...{ status: 401, body: { why: keyWords.unknown } },
    });
  }
  expect(looks).toBe(2);
  expect(stores.project(from.id).look()?.revision).toBe(texts.length);
  // One that is still good goes on however slow the line is. A slow one is looked at once more than
  // a quick one, which pays for its write and no more.
  const { key } = keyFor([from.id]);
  const [path = "", asked = {}] = Object.entries(asks)[0] ?? [];
  expect(await held(path, asked, 5_000, () => {}, key)).toMatchObject({ status: 200 });
  expect(stores.project(from.id).look()?.revision).toBe(texts.length + 1);
  expect(looks).toBe(4);
  expect((await held(path, asked, 0, () => {}, key)).status).toBe(200);
  expect(looks).toBe(5);
  expect(failures).toEqual([]);

  // The same for a key that lost the project meanwhile (PH-181): alone, or with others left.
  const revision = stores.project(from.id).look()?.revision;
  isThere(stores.access, "p-0");
  for (const projects of [[from.id], [from.id, "p-0"]])
    for (const [path, asked] of Object.entries(asks)) {
      const { id, key } = keyFor(projects);
      const add = projects.length > 1 ? [] : ["p-0"];
      const loses = () =>
        void keys.change({ id, add, remove: [from.id] }, computer.key, Date.now());
      const params = "params" in asked ? (asked.params as { arguments: object }) : undefined;
      const names = params && {
        ...{ ...asked, params: { ...params } },
      };
      if (names) names.params.arguments = { ...params.arguments, projectId: from.id };
      const said = await held(path, names ?? asked, 5_000, loses, key);
      if (path !== "/mcp") {
        expect(said).toMatchObject({ status: 404, body: { why: keyWords.elsewhere } });
        continue;
      }
      // Its program would keep an error of HTTP to itself.
      const { isError, content } = said.body.result;
      expect([said.status, isError, JSON.parse(content[0].text)]).toMatchObject([
        ...[200, true],
        { ok: false, reason: "unavailable", why: keyWords.elsewhere },
      ]);
    }
  // A write is looked at once more before it runs, so a moment is enough.
  const { enter } = host.keys;
  for (const [path, asked] of Object.entries(asks)) {
    const { id, key } = keyFor([from.id]);
    host.keys.enter = async (...of) => {
      const entered = await enter(...of);
      keys.change({ id, add: ["p-0"], remove: [from.id] }, computer.key, Date.now());
      return entered;
    };
    expect(JSON.stringify(await held(path, asked, 0, () => {}, key))).toContain(keyWords.elsewhere);
  }
  host.keys.enter = enter;
  expect(stores.project(from.id).look()?.revision).toBe(revision);
  expect(failures).toEqual([]);
});

test("only so many calls are under way at once, and the others are turned away before they are read", async () => {
  await copied();
  const [{ key }, other] = [keyFor([from.id]), keyFor([from.id])];
  const asks = { schemaVersion: 1, operation: "list", payload: {} };
  const text = () => JSON.stringify({ session: "s1", call: { ...asks, requestId: uuid() } });
  /** A call of which nothing comes until it's told to, and whether anybody waits for that. */
  const held = (by = key, path = `/v1/projects/${from.id}/calls`) => {
    let ends = () => {};
    let read = false;
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(to) {
          read = true;
          await new Promise<void>((done) => {
            ends = done;
          });
          to.enqueue(Buffer.from(text()));
          to.close();
        },
      },
      { highWaterMark: 0 },
    );
    const headers = { authorization: `Bearer ${by}` };
    const sent = { method: "POST", headers, body, duplex: "half" } as RequestInit;
    const reply = serve(new Request(`http://127.0.0.1${path}`, sent), host, now);
    return { reply, ends: () => ends(), read: () => read };
  };
  const soon = () => new Promise((done) => setTimeout(done, 5));
  const some = Array.from({ length: limits.atOnce.key }, () => held());
  await soon();
  expect(some.every((one) => one.read())).toBe(true);
  for (const path of [undefined, "/mcp"]) {
    const over = held(key, path);
    const said = await over.reply;
    expect([said.status, said.headers.get("retry-after"), over.read()]).toEqual([429, "1", false]);
    expect(await said.json()).toMatchObject({ reason: "limited", why: keyWords.atOnce });
  }
  // Somebody else's key isn't in anybody's way.
  expect((await call(other.key, "list")).status).toBe(200);
  // Once one of them is done, there is room for another.
  some[0]?.ends();
  expect((await some[0]?.reply)?.status).toBe(200);
  expect((await call(key, "list")).status).toBe(200);
  for (const one of some.slice(1)) one.ends();
  for (const one of some) expect((await one.reply).status).toBe(200);
  // The rest of one that never comes isn't waited for.
  vi.useFakeTimers({ now, toFake: ["setTimeout", "clearTimeout"] });
  const never = held();
  await vi.advanceTimersByTimeAsync(limits.arrives + 1);
  const late = await never.reply;
  expect([late.status, await late.json()]).toMatchObject([408, { why: serveWords.late }]);
  vi.useRealTimers();
  // The project itself has the same limit, for a host that has several ways in.
  const store = stores.project(from.id);
  const agent = { key: "key-1", name: "Builder", level: "work", shared: shared() } as const;
  const all = Array.from({ length: limits.atOnce.key + 2 }, () =>
    store.asks(agent, JSON.parse(text())),
  );
  // What waits there takes some of the memory.
  expect(store.weight).toBeGreaterThan(8 * text().length);
  const said = await Promise.all(all);
  expect(said.filter((one) => typeof one === "object" && "stopped" in one)).toHaveLength(2);
  expect(failures).toEqual([]);
});
test("a call that a host dropped without a word doesn't count for long", () => {
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const here = new UnderWay({ key: 2, all: 3 }, 40_000);
  const done = here.enters("a", 10);
  expect(here.enters("a", 5)).toBeDefined();
  expect([here.enters("a"), here.bytes]).toEqual([undefined, 15]);
  expect(here.enters("b")).toBeDefined();
  expect(here.enters("c")).toBeUndefined();
  done?.();
  done?.();
  expect([here.enters("b"), here.enters("c"), here.bytes]).toEqual([
    ...[expect.any(Function), undefined, 5],
  ]);
  vi.setSystemTime(now + 40_001);
  expect([here.bytes, here.enters("c")]).toEqual([0, expect.any(Function)]);
});
test("a call with more values than anything has a use for isn't read, and long texts are", async () => {
  await copied();
  const { key } = keyFor([from.id]);
  const many = Array.from({ length: 10_000 }, () => ({}));
  expect(await call(key, "list", { many })).toMatchObject({
    ...{ status: 400, body: { why: serveWords.many } },
  });
  const names = Object.fromEntries(Array.from({ length: 11_000 }, (_, i) => [`n${i}`, 1]));
  expect((await call(key, "list", names)).status).toBe(400);
  // Whatever is within a text is one value, also with its quotes and brackets.
  const words = JSON.stringify(many) + '"\\"[{,'.repeat(5_000);
  expect((await call(key, "search", { words })).body.why).not.toBe(serveWords.many);
});

test("a computer that is removed while its change is on its way changes nothing", async () => {
  joined = true;
  const path = `/v1/projects/${from.id}/copy?from=1&format=${format}`;
  const part = packed(from.texts());
  let finish = () => {};
  const body = new ReadableStream({
    start(to) {
      finish = () => {
        to.enqueue(part);
        to.close();
      };
    },
  });
  const signed = signedHeaders(
    computer,
    { method: "PUT", address: "http://127.0.0.1", path },
    part,
    now,
  );
  const sent = { method: "PUT", headers: signed, body, duplex: "half" };
  const reply = serve(new Request(`http://127.0.0.1${path}`, sent as RequestInit), host, now);
  // Its headers are fine, and the rest comes once it's no longer joined.
  await new Promise((done) => setTimeout(done, 20));
  stores.access.computers.remove(computer.key, computer.key, now);
  finish();
  expect([(await reply).status, await (await reply).json()]).toMatchObject([
    401,
    { reason: "removed" },
  ]);
  expect(stores.project(from.id).look()).toBeUndefined();
});
test("a key that is revoked while its calls wait in front of a project does nothing with them", async () => {
  await copied();
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const { keys } = stores.access;
  const store = stores.project(from.id);
  let looks = 0;
  const { spend } = asked;
  asked.spend = (...of) => {
    looks++;
    return spend(...of);
  };
  try {
    const run = store.ask.bind(store) as (...of: unknown[]) => string;
    let first = () => {};
    // The first one takes so long that the others wait for it.
    store.ask = ((...of: unknown[]) => {
      const done = run(...of);
      first();
      first = () => {};
      return done;
    }) as typeof store.ask;
    const all = (key: string) =>
      Promise.all(
        [1, 2, 3, 4, 5].map((n) => {
          const says = { type: "start", kind: "update", audience: "project", to: null };
          const action = { ...says, subject: `News ${n}`, body: "It opens again." };
          return call(key, "discuss", { action }, { at: Date.now() });
        }),
      );
    const { id, key } = keyFor([from.id]);
    first = () => {
      vi.setSystemTime(Date.now() + limits.seen + 1);
      keys.end(id, computer.key, Date.now());
    };
    const said = await all(key);
    expect(said.map(({ status }) => status)).toEqual([200, 401, 401, 401, 401]);
    expect(said[0]?.body).toMatchObject({ ok: true });
    expect(said[1]?.body.why).toBe(keyWords.unknown);
    expect(store.look()?.said).toBe(1);
    // Each of them was looked at, since none of it was good.
    expect(looks).toBe(4);
    // The same for one that loses this project and keeps another (PH-181).
    isThere(stores.access, "p-0");
    const { id: changed, key: less } = keyFor([from.id, "p-0"]);
    first = () => {
      vi.setSystemTime(Date.now() + limits.seen + 1);
      keys.change({ id: changed, add: [], remove: [from.id] }, computer.key, Date.now());
    };
    const lost = await all(less);
    expect(lost.map(({ status }) => status)).toEqual([200, 404, 404, 404, 404]);
    expect(lost[1]?.body.why).toBe(keyWords.elsewhere);
    expect(store.look()?.said).toBe(2);
    // One that is still good goes on, and one look is enough for all of its calls at that moment.
    looks = 0;
    first = () => void vi.setSystemTime(Date.now() + limits.seen + 1);
    expect((await all(keyFor([from.id]).key)).map(({ status }) => status)).toEqual(
      Array(5).fill(200),
    );
    expect([store.look()?.said, looks]).toEqual([7, 1]);
    // Nobody looks twice where none had to wait.
    expect((await all(keyFor([from.id]).key)).every(({ status }) => status === 200)).toBe(true);
    expect(looks).toBe(1);
    expect(failures).toEqual([]);
  } finally {
    asked.spend = spend;
  }
});
test("a computer that is removed while its change waits in front of a project changes nothing", async () => {
  const texts = await copied();
  joined = true;
  const { computers } = stores.access;
  const store = stores.project(from.id);
  const { project } = host;
  let busy = () => {};
  // What is sent gets to a project that is busy, and waits there.
  host.project = (id) =>
    new Proxy(project(id), {
      get: (door, name) => {
        const run = Reflect.get(door, name) as (...of: unknown[]) => unknown;
        return async (...of: unknown[]) => {
          await new Promise<void>((free) => {
            busy = free;
          });
          return run(...of);
        };
      },
    });
  const path = `/v1/projects/${from.id}`;
  const at = onTop(nothing, texts);
  const last = JSON.parse(texts.at(-1) ?? "");
  const { project: _, ...plain } = last;
  const next = { ...plain, revision: 2, before: last.after, after: last.after };
  const ways: [string, string, string][] = [
    ["POST", `${path}/changes`, JSON.stringify(me.adds(from.id, at, [JSON.stringify(next)]))],
    ["POST", `${path}/moves`, JSON.stringify({ type: "away", at })],
    ["POST", `${path}/copied`, JSON.stringify(me.ends(from.id, texts))],
    ["PUT", `${path}/copy?from=1&format=${format}`, "part"],
    ["DELETE", path, ""],
  ];
  const before = JSON.stringify(allNewer(store));
  const { isIn } = asked;
  try {
    for (const [method, to, body] of ways) {
      const reply = send(method, to, body);
      await new Promise((done) => setTimeout(done, 5));
      // It was removed, and the one who removed it was told so. Only then does its turn come.
      asked.isIn = () => false;
      busy();
      expect([method, to, (await reply).status, await (await reply).json()]).toMatchObject([
        ...[method, to, 401],
        { ok: false, reason: "removed" },
      ]);
      asked.isIn = isIn;
    }
    expect(JSON.stringify(allNewer(store))).toBe(before);
    expect(computers.isIn(computer.key)).toBe(true);
    // The same ones count for a computer that is still joined.
    const [method = "", to = "", body = ""] = ways[1] ?? [];
    const reply = send(method, to, body);
    await new Promise((done) => setTimeout(done, 5));
    busy();
    await new Promise((done) => setTimeout(done, 5));
    busy();
    expect((await reply).status).toBe(200);
  } finally {
    asked.isIn = isIn;
  }
});
test("when the host lets a project go in the middle, the call is made once more and counts once", async () => {
  const id = from.issue("Door");
  await copied();
  const { key } = keyFor([from.id]);
  let times = 0;
  const { project } = host;
  host.project = (one) => {
    const door = project(one);
    return {
      ...door,
      async asks(...said) {
        const reply = door.asks(...said);
        // It was written, and then the answer never came.
        if (++times === 1) throw Error("Durable Object reset");
        return reply;
      },
    };
  };
  const claim = await call(key, "claim", { id, expectedRevision: 2 });
  expect(claim).toMatchObject({ status: 200, body: { ok: true, revision: 3 } });
  expect([times, failures.length]).toEqual([2, 1]);
  expect(stores.project(from.id).look()).toMatchObject({ revision: 3 });
  // When it fails again, nobody knows, and the answer says what to do.
  times = 0;
  host.project = (one) => ({
    ...project(one),
    async asks() {
      throw Error("Storage is full");
    },
  });
  const failed = await call(key, "list");
  expect(failed).toMatchObject({ status: 500, body: { ok: false, why: serveWords.failed } });
  expect(JSON.stringify(failed.body)).not.toContain("Storage");
});

test("the server answers over a real connection, on this computer only", async () => {
  const id = from.issue("Door");
  await copied();
  const { key } = keyFor([from.id]);
  const server = await listen(stores, { port: 0 });
  try {
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(await (await fetch(`${server.url}/health`)).json()).toEqual({ ok: true });
    const reply = await fetch(`${server.url}/v1/projects/${from.id}/calls`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({
        session: "s1",
        call: {
          ...{ schemaVersion: 1, requestId: uuid(), operation: "claim" },
          payload: { id, expectedRevision: 2 },
        },
      }),
    });
    expect(await reply.json()).toMatchObject({ ok: true, revision: 3 });
    // A computer has to sign.
    expect((await fetch(`${server.url}/v1/projects/${from.id}`)).status).toBe(401);
    const large = await fetch(`${server.url}/v1/projects/${from.id}/calls`, {
      ...{ method: "POST", body: "x".repeat(limits.call + 1) },
      headers: { authorization: `Bearer ${key}` },
    });
    expect(large.status).toBe(413);
  } finally {
    await server.close();
  }
});

test("who sends too much hears why, also while the rest is on its way", async () => {
  const { key } = keyFor([from.id]);
  const server = await listen(stores, { port: 0 });
  const part = "x".repeat(50_000);
  /** Sends all of it at once, whatever comes back meanwhile. */
  const sends = (said: string, one: string, count: number) =>
    new Promise<{ got: string; failed?: string }>((done) => {
      const to = connect(Number(new URL(server.url).port), "127.0.0.1");
      const head = `POST /v1/projects/${from.id}/calls HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${key}`;
      let got = "";
      let failed: string | undefined;
      to.write(`${head}\r\n${said}\r\n\r\n${one.repeat(count)}`);
      to.on("data", (more) => {
        got += more;
      });
      to.on("error", (error: NodeJS.ErrnoException) => {
        failed = error.code;
      });
      to.once("close", () => done({ got, ...(failed ? { failed } : {}) }));
    });
  try {
    const chunk = `${part.length.toString(16)}\r\n${part}\r\n`;
    for (const { got, failed } of [
      await sends(`content-length: ${16 * part.length}`, part, 16),
      await sends("transfer-encoding: chunked", chunk, 16),
      // A list of changes may have 4 MB, so somewhat more has to hear it as well.
      await sends(`content-length: ${90 * part.length}`, part, 90),
      // Nobody waits for the rest for long.
      await sends(`content-length: ${20 * part.length}`, part, 16),
    ]) {
      expect(failed).toBeUndefined();
      expect(got).toMatch(/^HTTP\/1\.1 413 /);
      expect(got).toContain(serveWords.large);
    }
  } finally {
    await server.close();
  }
});

test("a key for some addresses goes by who connected, or by what is in front of the server", async () => {
  await copied();
  const { key } = keyFor([from.id], { addresses: ["192.0.2.0/24"] });
  const { key: near } = keyFor([from.id], { addresses: ["127.0.0.1/32"] });
  const ping = async (url: string, by: string, headers = {}) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
    const sent = { method: "POST", body, headers: { authorization: `Bearer ${by}`, ...headers } };
    return (await fetch(`${url}/mcp`, sent)).status;
  };
  const forged = { "x-forwarded-for": "192.0.2.7" };
  const direct = await listen(stores, { port: 0 });
  try {
    expect(await ping(direct.url, near)).toBe(200);
    // Nobody in front was named, so a header is only what somebody says of themselves.
    expect(await ping(direct.url, key, forged)).toBe(403);
  } finally {
    await direct.close();
  }
  const behind = await listen(stores, { port: 0, behind: "x-forwarded-for" });
  try {
    expect(await ping(behind.url, key, forged)).toBe(200);
    // What is in front adds the address it saw at the end.
    const more = { "x-forwarded-for": "192.0.2.7, 198.51.100.4" };
    expect(await ping(behind.url, key, more)).toBe(403);
    expect(await ping(behind.url, near)).toBe(403);
  } finally {
    await behind.close();
  }
});

/** Sends something of which nothing comes before `finish`, and says whether anybody waits for that. */
function slowly(
  method: string,
  path: string,
  body: Uint8Array<ArrayBuffer>,
  headers: Record<string, string> = {},
) {
  const address = "http://127.0.0.1";
  const isRead = { is: false };
  let finish = () => {};
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(to) {
        isRead.is = true;
        await new Promise<void>((done) => {
          finish = done;
        });
        to.enqueue(body);
        to.close();
      },
    },
    { highWaterMark: 0 },
  );
  const signed = joined
    ? signedHeaders(computer, { method, address, path }, Buffer.from(body), Date.now())
    : {};
  const sent = { method, headers: { ...signed, ...headers }, body: stream, duplex: "half" };
  const reply = serve(new Request(address + path, sent as RequestInit), host, Date.now());
  return { reply, finish: () => finish(), isRead: () => isRead.is };
}
const soon = () => new Promise((done) => setTimeout(done, 5));
/** The owner's settings with all agents paused or not, on top of the ones that are there. */
async function pauses(paused: boolean) {
  const had = stores.access.desk.settled();
  const { lists } = shared();
  const n = (had?.settings.settings.n ?? 0) + 1;
  const next = me.shares("http://127.0.0.1", shared({ lists, n, paused }), had, now);
  expect(stores.access.desk.sets(next, computer.key, "http://127.0.0.1")).toEqual({ ok: true });
}

test("a write that was on its way when the owner paused all agents isn't made", async () => {
  const door = from.issue("Door", { stage: "To do" });
  const texts = await copied();
  const { key } = keyFor([from.id]);
  const auth = { authorization: `Bearer ${key}` };
  const revision = () => stores.project(from.id).look()?.revision;
  const claim = () => ({ id: door, requestId: uuid(), expectedRevision: revision() });
  const tool = (name: string, given: object) => ({
    ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
    params: { name, arguments: { ...given, session: "s1" } },
  });
  const calls = `/v1/projects/${from.id}/calls`;
  const plain = (
    operation: string,
    { requestId = uuid(), ...payload }: Record<string, unknown>,
  ) => ({
    session: "s1",
    call: { schemaVersion: 1, requestId, operation, payload },
  });
  vi.useFakeTimers({ now, toFake: ["Date"] });
  for (const [path, body] of [
    ["/mcp", tool("claim", claim())],
    [calls, plain("claim", claim())],
  ] as const) {
    const one = slowly("POST", path, Buffer.from(JSON.stringify(body)), auth);
    await soon();
    await pauses(true);
    vi.setSystemTime(Date.now() + 5_000);
    one.finish();
    const said = await (await one.reply).text();
    expect(said).toContain("paused");
    expect(revision()).toBe(texts.length);
    // It still reads, and once the owner lets them go on it writes.
    expect((await call(key, "list", {}, { at: Date.now() })).body).toMatchObject({ ok: true });
    await pauses(false);
  }
  // One that waited in front of the project hears it as well, without another look at its key.
  const store = stores.project(from.id);
  const run = store.ask.bind(store) as (...of: unknown[]) => string;
  const { spend } = asked;
  let looks = 0;
  asked.spend = (...of) => {
    looks++;
    return spend(...of);
  };
  try {
    let first = () => {};
    store.ask = ((...of: unknown[]) => {
      const done = run(...of);
      first();
      first = () => {};
      return done;
    }) as typeof store.ask;
    first = () => {
      vi.setSystemTime(Date.now() + limits.seen + 1);
      const had = stores.access.desk.settled();
      const settings = shared({ n: (had?.settings.settings.n ?? 0) + 1, paused: true });
      const next = me.shares("http://127.0.0.1", settings, had, now);
      stores.access.desk.sets(next, computer.key, "http://127.0.0.1");
    };
    const said = await Promise.all(
      [1, 2, 3].map((n) => {
        const says = { type: "start", kind: "update", audience: "project", to: null };
        const action = { ...says, subject: `News ${n}`, body: "It opens again." };
        return call(key, "discuss", { action }, { at: Date.now() });
      }),
    );
    expect(said.map(({ body }) => body.reason ?? "said")).toEqual(["said", "paused", "paused"]);
    expect([store.look()?.said, looks]).toEqual([1, 1]);
  } finally {
    asked.spend = spend;
  }
  expect(failures).toEqual([]);
});

test("a picture that is on its way counts neither for a removed computer nor for a deleted project", async () => {
  const texts = await copied();
  joined = true;
  const path = `/v1/projects/${from.id}/pictures`;
  const picture = Buffer.from("a picture");
  const digest = createHash("sha256").update(picture).digest("hex");
  const put = `${path}?digest=${digest}`;
  const asks = Buffer.from(JSON.stringify({ digests: [digest] }));
  const misses = () => stores.pictures(from.id).misses([digest]);
  const { computers } = stores.access;
  const isIn = computers.isIn.bind(computers);
  const removedNow = (is: boolean) => {
    computers.isIn = is ? () => false : isIn;
  };
  vi.useFakeTimers({ now, toFake: ["Date"] });
  for (const [method, to, body] of [
    ["PUT", put, picture],
    ["POST", path, asks],
  ] as const) {
    const one = slowly(method, to, body);
    await soon();
    removedNow(true);
    one.finish();
    const said = await one.reply;
    expect([said.status, await said.json()]).toMatchObject([401, { reason: "removed" }]);
    removedNow(false);
  }
  expect(misses()).toEqual([digest]);
  // The project goes while the picture is about to be stored, or right after that.
  const { pictures } = host;
  let meanwhile = () => {};
  host.pictures = (id) => {
    const all = pictures(id);
    return {
      ...{ get: (one) => all.get(one), misses: (some) => all.misses(some), drop: () => all.drop() },
      put: (one, bytes) => {
        meanwhile();
        return all.put(one, bytes);
      },
    };
  };
  meanwhile = () => {
    stores.project(from.id).leaves(computer.key);
    stores.pictures(from.id).drop();
  };
  const at = onTop(nothing, texts);
  expect(
    (await send("POST", `/v1/projects/${from.id}/moves`, JSON.stringify({ type: "away", at })))
      .status,
  ).toBe(200);
  const late = await send("PUT", put, picture);
  expect([late.status, await late.json()]).toMatchObject([404, { reason: "gone" }]);
  expect(misses()).toEqual([digest]);
  expect(failures).toEqual([]);
});

test("keys that have used up their share take no place from the others", async () => {
  await copied();
  const full = Array.from({ length: 5 }, () => keyFor([from.id]).key);
  const { keys } = stores.access;
  const used = new Set(full.map((key) => hashOf(key)));
  host.keys = {
    ...{ list: (at) => keys.list(at), make: (...of) => keys.make(...of) },
    ...{ end: (...of) => keys.end(...of), spend: (...of) => keys.spend(...of) },
    ...{ change: (...of) => keys.change(...of), changes: (at) => keys.changes(at) },
    enter: (hash, ...of) =>
      used.has(hash)
        ? { ok: false, status: 429, why: keyWords.day, after: 60 }
        : keys.enter(hash, ...of),
  };
  const other = keyFor([from.id]);
  const asks = { ...{ jsonrpc: "2.0", id: 7, method: "tools/call" }, params: { name: "list" } };
  const text = Buffer.from(JSON.stringify(asks));
  const auth = (key: string) => ({ authorization: `Bearer ${key}` });
  vi.useFakeTimers({ now, toFake: ["setTimeout", "clearTimeout"] });
  const quick = async () => void (await vi.advanceTimersByTimeAsync(1));
  // Each of them sends as many calls as it can, and the end of none of these comes.
  const all = full.flatMap((key) =>
    Array.from({ length: limits.atOnce.key }, () => slowly("POST", "/mcp", text, auth(key))),
  );
  await quick();
  const { atOnce, arrives } = limits.over;
  expect(all.filter((one) => one.isRead())).toHaveLength(atOnce.all);
  const list = call(other.key, "list");
  await quick();
  expect((await list).status).toBe(200);
  // Without a place nothing of it is read, and it hears why all the same.
  const last = await all.at(-1)?.reply;
  expect([last?.status, await last?.json()]).toMatchObject([
    ...[429, { reason: "limited", why: keyWords.day }],
  ]);
  await vi.advanceTimersByTimeAsync(arrives + 1);
  expect((await Promise.all(all.map(({ reply }) => reply))).map(({ status }) => status)).toEqual(
    all.map(() => 429),
  );
  // An agent is told in its own way as soon as there's room for that.
  const one = slowly("POST", "/mcp", text, auth(full[0] ?? ""));
  await quick();
  one.finish();
  const said = await one.reply;
  expect(said.status).toBe(200);
  expect(await said.json()).toMatchObject({ id: 7, result: { isError: true } });
  // The other address says it with its status, and reads nothing.
  const plain = slowly("POST", `/v1/projects/${from.id}/calls`, text, auth(full[0] ?? ""));
  expect([(await plain.reply).status, plain.isRead()]).toEqual([429, false]);
  expect(failures).toEqual([]);
});

describe.each(parts)("access over %s", (_, make) => {
  /** The store for access, with one computer joined. */
  const joinedTo = (storage = make()) => {
    const access = new AccessStore(storage, codeFor(computer.key));
    const sending = { method: "POST", address: "http://127.0.0.1", path: "/v1/computers" };
    const headers = signedHeaders(computer, sending, Buffer.from(""), now);
    const head = Object.fromEntries(
      Object.entries(signedHeads).map(([name, header]) => [
        name,
        name === "time" ? Number(headers[header]) : headers[header],
      ]),
    ) as SignedHead;
    expect(access.computers.join(head, sending, "Desk", now)).toEqual({ ok: true, waiting: false });
    return access;
  };
  const enters = (access: AccessStore, key: string, at: number) =>
    access.keys.enter(hashOf(key), "p", null, at);

  test("a day's calls are counted across restarts, and begin anew at midnight", () => {
    const storage = make();
    const access = joinedTo(storage);
    const { key } = keyIn(access, computer.key, now, { level: "read" });
    let at = now;
    let last = enters(access, key, at);
    for (let i = 1; i < days.key.requests / prices.look.requests; i++) {
      if (i % limits.minute === 0) at += 60_000;
      last = enters(access, key, at);
    }
    expect(last.ok).toBe(true);
    at += 60_000;
    const over = enters(access, key, at);
    expect(over).toMatchObject({ ok: false, status: 429, why: keyWords.day });
    const midnight = Date.UTC(2027, 0, 5);
    expect((over as { after: number }).after).toBe((midnight - at) / 1000);
    // A restart forgets nothing of it.
    expect(enters(new AccessStore(storage), key, at + 1_000)).toEqual({
      ...over,
      after: (midnight - at) / 1000 - 1,
    });
    expect(enters(access, key, midnight)).toMatchObject({ ok: true });
  });
  test("a minute's calls are counted by a host that forgets everything after each one", () => {
    const storage = make();
    const { key } = keyIn(joinedTo(storage), computer.key, now, { level: "read" });
    const enter = (at: number) => enters(new AccessStore(storage), key, at).ok;
    for (let i = 0; i < limits.minute; i++) expect(enter(now + i * 100)).toBe(true);
    expect(enter(now + 59_999)).toBe(false);
    expect(enter(now + 60_000)).toBe(true);
    // A clock that is set back doesn't keep it out for longer than a minute.
    for (let i = 1; i < limits.minute; i++) expect(enter(now + 60_000 + i * 100)).toBe(true);
    expect(enter(now + 80_000)).toBe(false);
    expect(enter(now - 3_600_000)).toBe(true);
  });
});
