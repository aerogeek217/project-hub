import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { limits } from "../../apps/server/limits";
import { format } from "../../packages/contracts/format";
import { defaults } from "../../packages/contracts/preferences";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { real } from "./fixtures/real";

/*
 * The server as Cloudflare would run it, in the same program and with its memory limit, on this
 * computer (B102). The other tests use a stand-in for its storage, and this is what says that
 * the stand-in is right about it. The steps follow one another.
 */
describe("in Cloudflare's program", { timeout: 60_000 }, () => {
  let server: Awaited<ReturnType<typeof real>>;
  let from: Original;
  let path = "";
  let key = "";
  beforeAll(async () => {
    server = await real();
    from = await original();
    path = `/v1/projects/${from.id}`;
    for (const title of ["Hang the door", "Fix the roof"]) from.issue(title);
  }, 60_000);
  afterAll(async () => {
    from?.close();
    await server?.close();
  }, 60_000);

  const send = (method: string, to: string, body?: string | Uint8Array<ArrayBuffer>) =>
    fetch(server.url + to, { method, ...(body === undefined ? {} : { body }) });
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
  const standing = () => said(send("GET", path));

  test("a project goes up in parts, with a crash in between, and comes back the same", async () => {
    const texts = from.texts();
    const half = Math.ceil(texts.length / 2);
    const put = (at: number, some: readonly string[]) =>
      send("PUT", `${path}/copy?from=${at}&format=${format}`, new Uint8Array(packed(some)));
    expect(await said(put(1, texts.slice(0, half)))).toMatchObject({ ok: true });
    await server.again();
    // Nobody sees it before it's whole.
    expect(await said(send("GET", `${path}/history?after=0&format=${format}`))).toMatchObject({
      ok: false,
    });
    expect(await said(put(half + 1, texts.slice(half)))).toMatchObject({ ok: true });
    const settings = { lists: defaults() };
    const end = JSON.stringify({ revision: texts.length, chain: chainOf(texts), settings });
    expect(await said(send("POST", `${path}/copied`, end))).toMatchObject({ ok: true });
    const page = await send("GET", `${path}/history?after=0&format=${format}`);
    const back = gunzipSync(Buffer.from(await page.arrayBuffer())).toString();
    expect(back.trimEnd().split("\n")).toEqual(texts);
    expect(page.headers.get("hub-chain")).toBe(chainOf(texts));
  });

  test("an agent claims, reports and lets go, and a crash loses and doubles nothing", async () => {
    const made = await fetch(`${server.url}/test/key`, {
      method: "POST",
      body: JSON.stringify({ name: "Builder", level: "work", projects: [from.id] }),
    });
    ({ key } = (await made.json()) as { key: string });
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
    const page = await send("GET", `${path}/history?after=${revision}&format=${format}`);
    const entries = gunzipSync(Buffer.from(await page.arrayBuffer())).toString();
    // It gives whole rows, and says with which entry they begin.
    const first = Number(page.headers.get("hub-first"));
    expect(first + entries.trimEnd().split("\n").length - 1).toBe(revision + 2);
    expect(entries).toContain(JSON.stringify(note).slice(1, -1));
  });

  test("the owner's change from one computer is there for the other", async () => {
    const { revision } = await standing();
    const fields = { kind: "Issue", title: "Paint the walls" };
    const change = JSON.stringify({
      ...{ projectId: from.id, requestId: crypto.randomUUID(), expectedRevision: revision },
      action: { type: "create", fields },
    });
    expect(await said(send("POST", `${path}/changes`, change))).toMatchObject({ ok: true });
    expect(await said(send("POST", `${path}/changes`, change))).toMatchObject({ ok: true });
    expect((await standing()).revision).toBe(revision + 1);
  });

  test("too much is refused, and what a host can't pass on is said to be wrong", async () => {
    const large = new Uint8Array(limits.part + 1);
    const to = `${path}/copy?from=1&format=${format}`;
    // It answers before it has read everything, and can close the connection while more is sent.
    const refused = await send("PUT", to, large).then(
      ({ status }) => status,
      () => "closed",
    );
    expect([413, "closed"]).toContain(refused);
    const deep = `{"session":"s1","call":${"[".repeat(5_000)}${"]".repeat(5_000)}}`;
    const headers = { authorization: `Bearer ${key}` };
    const reply = await fetch(`${server.url + path}/calls`, {
      method: "POST",
      headers,
      body: deep,
    });
    expect(reply.status).toBe(400);
    expect((await standing()).ok).toBe(true);
    // It writes nothing of a project or a key.
    for (const word of ["door", "Paint", key]) expect(server.said()).not.toContain(word);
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
});
