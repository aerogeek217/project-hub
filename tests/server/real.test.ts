import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { limits } from "../../apps/server/limits";
import { signedHeads } from "../../packages/contracts/computers";
import { format } from "../../packages/contracts/format";
import { nothing } from "../../packages/core/synced";
import {
  type ComputerKey,
  codeFor,
  newComputerKey,
  signedHeaders,
} from "../../packages/platform/signing";
import { computer, onTop, shared } from "./fixtures/computer";
import { keyWith } from "./fixtures/keys";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { ownerDoes } from "./fixtures/owner";
import { real } from "./fixtures/real";

/*
 * The server as Cloudflare would run it, in the same program and with its memory limit, on this
 * computer (B102, B103). The other tests use a stand-in for its storage, and this is what says that
 * the stand-in is right about it. The steps follow one another.
 */
describe("in Cloudflare's program", { timeout: 60_000 }, () => {
  const [desk, laptop] = [newComputerKey(), newComputerKey()];
  let server: Awaited<ReturnType<typeof real>>;
  let from: Original;
  let path = "";
  let key = "";
  beforeAll(async () => {
    server = await real(codeFor(desk.key));
    me = computer(desk, server.url);
    from = await original();
    path = `/v1/projects/${from.id}`;
    for (const title of ["Hang the door", "Fix the roof"]) from.issue(title);
  }, 60_000);
  afterAll(async () => {
    from?.close();
    await server?.close();
  }, 60_000);

  type Body = string | Uint8Array<ArrayBuffer>;
  function message(who: ComputerKey, method: string, to: string, body?: Body) {
    const sending = { method, address: server.url, path: to };
    const headers = signedHeaders(who, sending, Buffer.from(body ?? ""), Date.now());
    return { to, method, headers, ...(body === undefined ? {} : { body }) };
  }
  const send = (who: ComputerKey, method: string, to: string, body?: Body) =>
    again(message(who, method, to, body));
  const again = ({ to, ...sent }: { to: string } & RequestInit) => fetch(server.url + to, sent);
  const said = async (reply: Promise<Response>) => (await reply).json();
  const agent = (session: string, operation: string, payload: object, requestId: string) =>
    said(
      fetch(`${server.url + path}/calls`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}` },
        body: JSON.stringify({
          session,
          call: { schemaVersion: 1, requestId, operation, payload },
        }),
      }),
    );
  const standing = async () => (await said(send(desk, "GET", path))).at;
  const newer = (who: ComputerKey, after = 0, messages = 0) =>
    said(send(who, "GET", `${path}/newer?after=${after}&said=${messages}&format=${format}`));
  let me: ReturnType<typeof computer>;

  test("a key that nobody holds is refused, though this program takes any signature for it", async () => {
    const one = Buffer.alloc(32);
    one[0] = 1;
    const { headers, method, to, body } = message(desk, "POST", "/v1/computers", `{"name":"A"}`);
    const forged = {
      [signedHeads.key]: one.toString("base64url"),
      [signedHeads.signature]: Buffer.concat([one, Buffer.alloc(32)]).toString("base64url"),
    };
    const sent = { to, method, headers: { ...headers, ...forged }, body: body ?? "" };
    expect(await said(again(sent))).toMatchObject({ reason: "unauthorized" });
  });
  test("computers join, and a message counts once, also after a crash", async () => {
    expect(await said(send(laptop, "POST", "/v1/computers", `{"name":"Laptop"}`))).toMatchObject({
      waiting: true,
    });
    expect(await said(send(desk, "POST", "/v1/computers", `{"name":"Desk"}`))).toMatchObject({
      waiting: false,
    });
    const to = "/v1/computers/approve";
    const body = JSON.stringify({ key: laptop.key, name: "Laptop" });
    const sending = { method: "POST", address: server.url, path: to };
    const headers = signedHeaders(desk, sending, Buffer.from(body), Date.now());
    const message = { to, method: "POST", body, headers };
    expect(await said(again(message))).toEqual({ ok: true });
    expect(await said(again(message))).toMatchObject({ ok: false, reason: "repeated" });
    await server.again();
    expect(await said(again(message))).toMatchObject({ ok: false, reason: "repeated" });
    expect(await said(send(laptop, "GET", "/v1/computers"))).toMatchObject({
      computers: [{ name: "Desk" }, { name: "Laptop", by: desk.key }],
    });
  });

  test("a project goes up in parts, with a crash in between, and comes back the same", async () => {
    const texts = from.texts();
    const half = Math.ceil(texts.length / 2);
    const put = (at: number, some: readonly string[]) =>
      send(desk, "PUT", `${path}/copy?from=${at}&format=${format}`, new Uint8Array(packed(some)));
    expect(await said(put(1, texts.slice(0, half)))).toMatchObject({ ok: true });
    await server.again();
    // Nobody sees it before it's whole.
    expect(await newer(laptop)).toMatchObject({ ok: false });
    expect(await said(put(half + 1, texts.slice(half)))).toMatchObject({ ok: true });
    const wrote = JSON.stringify(me.wrote(from.id, nothing, onTop(nothing, texts)));
    const signed = `${path}/copy?from=1&format=${format}&what=written`;
    const part = new Uint8Array(packed([wrote]));
    expect(await said(send(desk, "PUT", signed, part))).toMatchObject({ ok: true });
    const end = JSON.stringify(me.ends(from.id, texts));
    expect(await said(send(desk, "POST", `${path}/copied`, end))).toMatchObject({ ok: true });
    expect(await newer(laptop)).toMatchObject({
      ...{ ok: true, entries: texts, at: { chain: chainOf(texts) } },
      written: [{ key: desk.key, to: [texts.length, 0] }],
    });
    const lists = JSON.stringify(me.shares(server.url, shared()));
    expect(await said(send(desk, "PUT", "/v1/settings", lists))).toMatchObject({ ok: true });
  });

  test("an agent claims, reports and lets go, and a crash loses and doubles nothing", async () => {
    expect(await said(send(laptop, "GET", "/v1/projects"))).toEqual({
      ...{ ok: true, projects: [from.id] },
    });
    const made = keyWith(Date.now(), { name: "Builder", projects: [from.id] });
    const sent = JSON.stringify(made.sent);
    const [one, repeat] = [
      await said(send(desk, "POST", "/v1/keys", sent)),
      await said(send(desk, "POST", "/v1/keys", sent)),
    ];
    expect(one).toMatchObject({ ok: true });
    expect(repeat).toEqual(one);
    ({ key } = made);
    const ids = Array.from({ length: 4 }, () => crypto.randomUUID()) as [
      ...[string, string, string, string],
    ];
    const list = await agent("s1", "list", {}, ids[0]);
    expect(list.ok).toBe(true);
    const id = list.items.find(({ title }: { title: string }) => title === "Hang the door").id;
    let { revision } = await standing();
    const claimed = await agent("s1", "claim", { id, expectedRevision: revision }, ids[1]);
    expect(claimed.ok).toBe(true);
    await server.again();
    // The same call again, as when its answer was lost, and another session's.
    const repeated = await agent("s1", "claim", { id, expectedRevision: revision }, ids[1]);
    expect(repeated).toMatchObject({ ok: true, revision: claimed.revision });
    const other = { id, expectedRevision: claimed.revision };
    expect(await agent("s2", "claim", other, crypto.randomUUID())).toMatchObject({ ok: false });
    ({ revision } = await standing());
    expect(revision).toBe(claimed.revision);
    // With a dash and an emoji, which take more bytes than letters do.
    const note = `The door hangs — and shuts. 🚪${" It took a while.".repeat(110)}`;
    const told = await agent("s1", "progress", { id, note, expectedRevision: revision }, ids[2]);
    expect(told).toMatchObject({ ok: true });
    const left = { id, note: "Later.", expectedRevision: told.revision };
    expect(await agent("s1", "release", left, ids[3])).toMatchObject({ ok: true });
    const { entries } = await newer(desk, revision);
    expect(entries).toHaveLength(2);
    expect(JSON.parse(entries[0]).work.note).toBe(note);
  });

  test("the owner's change from one computer is there for the other", async () => {
    const { revision } = await standing();
    const fields = { kind: "Issue", title: "Paint the walls" };
    const action = { type: "create", fields };
    const change = JSON.stringify(
      ownerDoes(computer(laptop, server.url), await newer(laptop), from.id, action).change,
    );
    expect(await said(send(laptop, "POST", `${path}/changes`, change))).toMatchObject({ ok: true });
    expect(await said(send(laptop, "POST", `${path}/changes`, change))).toMatchObject({ ok: true });
    expect((await standing()).revision).toBe(revision + 1);
  });

  test("too much is refused, and a removed computer gets nothing more", async () => {
    const large = new Uint8Array(limits.part + 1);
    const to = `${path}/copy?from=1&format=${format}`;
    // It answers before it has read everything, and can close the connection while more is sent.
    const refused = await send(laptop, "PUT", to, large).then(
      ({ status }) => status,
      () => "closed",
    );
    expect([413, "closed"]).toContain(refused);
    const deep = `{"session":"s1","call":${"[".repeat(5_000)}${"]".repeat(5_000)}}`;
    const headers = { authorization: `Bearer ${key}` };
    const to2 = `${server.url + path}/calls`;
    expect((await fetch(to2, { method: "POST", headers, body: deep })).status).toBe(400);
    const body = JSON.stringify({ key: laptop.key });
    expect(await said(send(desk, "POST", "/v1/computers/remove", body))).toEqual({ ok: true });
    for (const what of ["/v1/computers", path, `${path}/newer?after=0&said=0&format=${format}`])
      expect(await said(send(laptop, "GET", what))).toMatchObject({ reason: "removed" });
    expect((await standing()).whole).toBe(true);
    // It writes nothing of a project or a key.
    for (const word of ["door", "Paint", key, desk.key]) expect(server.said()).not.toContain(word);
  });

  test("a program with agents gets in at the one address for them, until its key is ended", async () => {
    const { key: other, sent } = keyWith(Date.now(), {
      ...{ name: "Lead", level: "coordinate", projects: [from.id] },
    });
    const { id } = await said(send(desk, "POST", "/v1/keys", JSON.stringify(sent)));
    const speak = async (method: string, params: object = {}) => {
      const reply = await fetch(`${server.url}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${other}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return { status: reply.status, ...(await reply.json()) };
    };
    const begun = await speak("initialize", { protocolVersion: "2025-11-25" });
    expect(begun.result).toMatchObject({ protocolVersion: "2025-11-25" });
    const { result } = await speak("tools/list");
    expect(result.tools.map(({ name }: { name: string }) => name)).toContain("groom");
    const tool = async (name: string, args: object) =>
      JSON.parse(
        (await speak("tools/call", { name, arguments: args })).result.content[0].text as string,
      );
    expect(await tool("queue", { session: "lead" })).toMatchObject({ ok: true });
    const said1 = await tool("discuss", {
      ...{ session: "lead", requestId: crypto.randomUUID() },
      action: {
        ...{ type: "start", kind: "update", subject: "Hinges", body: "They squeak." },
        ...{ to: null, audience: "project" },
      },
    });
    expect(said1).toMatchObject({ ok: true });
    await server.again();
    expect(await tool("discussions", {})).toMatchObject({ ok: true });
    expect(JSON.stringify(await tool("discussions", {}))).toContain("Hinges");
    expect(await said(send(desk, "POST", "/v1/keys/end", JSON.stringify({ id })))).toEqual({
      ok: true,
    });
    expect((await speak("ping")).status).toBe(401);
    const { keys } = await said(send(desk, "GET", "/v1/keys"));
    expect(keys.at(-1)).toMatchObject({ name: "Lead", by: desk.key, endedBy: desk.key });
    for (const word of ["Hinges", other]) expect(server.said()).not.toContain(word);
  });

  test("a key's calls are counted across crashes, and stop at the limit", async () => {
    const ask = () => agent("s1", "list", {}, crypto.randomUUID());
    let went = 0;
    for (let i = 0; i < limits.minute + 5; i++) {
      if (i === 40 || i === 80) await server.again();
      if ((await ask()).ok) went++;
    }
    // Those of the steps before count too, unless their minute has just ended.
    expect(went).toBeLessThanOrEqual(limits.minute);
    expect(await ask()).toMatchObject({ ok: false, reason: "limited" });
  });

  test("many calls at once that take far more memory than bytes each get an answer", async () => {
    const made = keyWith(Date.now(), { name: "Many", projects: [from.id] });
    expect((await send(desk, "POST", "/v1/keys", JSON.stringify(made.sent))).ok).toBe(true);
    ({ key } = made);
    const { revision } = await standing();
    // Each has 240 kB and is 5 MB once it's read, which ended the program when all of them were.
    const many = Array.from({ length: 80_000 }, () => ({}));
    const says = {
      type: "start",
      kind: "update",
      audience: "project",
      to: null,
      subject: "Hinges",
    };
    const action = { ...says, body: "→".repeat(80_000) };
    const ask = (i: number) =>
      i % 2
        ? agent("s1", "list", { many }, crypto.randomUUID())
        : agent("s1", "discuss", { action }, crypto.randomUUID());
    const all = await Promise.all(Array.from({ length: 100 }, (_, i) => ask(i)));
    expect(all.every(({ ok }) => ok === false)).toBe(true);
    expect(all.filter(({ reason }) => reason === "limited").length).toBeGreaterThan(50);
    // It never ended, so it still knows how many calls this key had, and goes on.
    expect((await standing()).revision).toBe(revision);
    expect(server.runs()).toBe(true);
  });

  test("nothing of a project is on the disk once it's off the server", async () => {
    const files = () =>
      readdirSync(server.disk, { recursive: true, withFileTypes: true })
        .filter((one) => one.isFile())
        .map((one) => readFileSync(join(one.parentPath, one.name), "latin1"));
    const there = (word: string) => files().some((text) => text.includes(word));
    const picture = Buffer.from("a picture of the brass door ".repeat(1_000));
    const digest = createHash("sha256").update(picture).digest("hex");
    const put = `${path}/pictures?digest=${digest}`;
    expect((await send(desk, "PUT", put, new Uint8Array(picture))).status).toBe(200);
    const { revision, chain, said: messages, saidChain } = await standing();
    const at = { revision, chain, said: messages, saidChain };
    const away = JSON.stringify({ type: "away", at });
    expect(await said(send(desk, "POST", `${path}/moves`, away))).toMatchObject({ ok: true });
    const words = ["Hang the door", "a picture of the brass door"];
    expect(words.map(there)).toEqual([true, true]);
    expect(await said(send(desk, "DELETE", path))).toEqual({ ok: true });
    expect(words.map(there)).toEqual([false, false]);
    expect(await standing()).toBeUndefined();
    await server.again();
    expect(words.map(there)).toEqual([false, false]);
    expect(await said(send(desk, "GET", path))).toMatchObject({ ok: false, reason: "gone" });
    // It can be sent again at once.
    const texts = from.texts();
    const part = new Uint8Array(packed(texts));
    const copy = `${path}/copy?from=1&format=${format}`;
    expect(await said(send(desk, "PUT", copy, part))).toMatchObject({ ok: true });
  });
});
