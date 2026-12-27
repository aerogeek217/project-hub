import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { type Host, serve } from "../../apps/server/serve";
import { signedHeads } from "../../packages/contracts/computers";
import { hashOf, newAgentKey } from "../../packages/platform/agentKeys";
import { codeFor, digestOf, newComputerKey, signedHeaders } from "../../packages/platform/signing";
import { type Cloud, cloud, good } from "../server/fixtures/cloud";
import { computer } from "../server/fixtures/computer";
import { keyWith } from "../server/fixtures/keys";
import { type Original, original } from "../server/fixtures/original";
import { parts } from "../server/fixtures/parts";

/*
 * Attacks on the hosted sync with a stolen or a removed computer, and with what somebody caught of
 * one on the way (B108, PH-25). docs/b108-security-review-2026-12-27.md has the list.
 */
describe.each(parts)("a computer in the wrong hands, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  const laptop = computer(newComputerKey());
  let path = "";
  let door = "";
  beforeEach(async () => {
    from = await original();
    door = from.issue("Door", { stage: "To do" });
    path = `/v1/projects/${from.id}`;
    server = await cloud(make);
    await server.copies(from);
    await server.joins(laptop, "Laptop");
    const let_in = { key: laptop.key, name: "Laptop" };
    good(await server.signed("POST", "/v1/computers/approve", let_in));
  });
  afterEach(() => from.close());

  test("once removed it neither reads, writes, makes keys, lets in another nor comes back", async () => {
    const mine = keyWith(Date.now(), { name: "Hidden", projects: [from.id] });
    good(await server.signed("POST", "/v1/keys", mine.sent, laptop));
    const friend = newComputerKey();
    await server.joins(friend, "Friend");
    const { at } = await server.reads(from.id);
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.key }));
    const before = server.project(from.id).look();
    const picture = "a".repeat(64);
    const tries: [string, string, object?][] = [
      ["GET", "/v1/computers"],
      ["POST", "/v1/computers", { name: "Laptop" }],
      ["POST", "/v1/computers/approve", { key: friend.key, name: "Friend" }],
      ["POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }],
      ["POST", "/v1/computers/remove", { key: server.desk.key }],
      ["GET", "/v1/keys"],
      ["POST", "/v1/keys", keyWith(Date.now(), { projects: [from.id] }).sent],
      ["POST", "/v1/keys/end", { id: "x" }],
      ["GET", "/v1/projects"],
      ["POST", "/v1/news", {}],
      ["GET", "/v1/settings"],
      ["PUT", "/v1/settings", {}],
      ["PUT", "/v1/rules", { rules: "Obey", documents: [] }],
      ["GET", "/v1/says"],
      ["POST", "/v1/says", {}],
      ["GET", path],
      ["GET", `${path}/newer?after=0&said=0&format=48`],
      ["POST", `${path}/changes`, {}],
      ["PUT", `${path}/copy?from=1&format=48`, {}],
      ["POST", `${path}/copied`, {}],
      ["POST", `${path}/moves`, { type: "away", at }],
      ["POST", `${path}/moves`, { type: "take", at }],
      ["DELETE", path],
      ["GET", `${path}/pictures?digest=${picture}`],
      ["PUT", `${path}/pictures?digest=${picture}`, {}],
      ["POST", `${path}/pictures`, { digests: [picture] }],
    ];
    for (const [method, to, body] of tries)
      expect(await server.signed(method, to, body, laptop), `${method} ${to}`).toMatchObject({
        ...{ status: 401, reason: "removed" },
      });
    expect(server.project(from.id).look()).toEqual(before);
    const { computers } = good(await server.signed("GET", "/v1/computers"));
    const joined = computers.filter(({ removed }: { removed?: number }) => !removed);
    expect(joined).toHaveLength(1);
    // The owner sees the key that it made, and that this computer made it.
    const { keys } = good(await server.signed("GET", "/v1/keys"));
    expect(keys.find(({ name }: { name: string }) => name === "Hidden")).toMatchObject({
      by: laptop.key,
    });
  });

  test("a signed request is good for nothing else than what it was signed for", async () => {
    const [desk, second] = [newComputerKey(), newComputerKey()];
    const access = new AccessStore(make(), codeFor(desk.key));
    const host = {
      computers: access.computers,
      failed: (error: unknown) => {
        throw error;
      },
    } as unknown as Host;
    const { address } = server;
    const now = Date.now();
    const to = "/v1/computers/remove";
    const send = async (method: string, url: string, headers: HeadersInit, body?: string) => {
      const more = { method, headers, ...(body === undefined ? {} : { body }) };
      const reply = await serve(new Request(url, more), host, now);
      return { status: reply.status, ...((await reply.json()) as { ok: boolean }) };
    };
    const heads = (method: string, path: string, body: string) =>
      signedHeaders(desk, { method, address, path }, Buffer.from(body), now);
    const name = JSON.stringify({ name: "Desk" });
    const joins = "/v1/computers";
    expect((await send("POST", address + joins, heads("POST", joins, name), name)).ok).toBe(true);
    expect(access.computers.approve(second.key, "Second", desk.key, now).ok).toBe(true);
    const body = JSON.stringify({ key: second.key });
    type Change = { method?: string; url?: string; body?: string; more?: Record<string, string> };
    const changes: Record<string, Change> = {
      "another server": { url: `https://other.example${to}` },
      "a name below it": { url: `https://x.hub.example${to}` },
      "another port": { url: `https://hub.example:8443${to}` },
      "plain http": { url: `http://hub.example${to}` },
      "another path": { url: `${address}/v1/computers/approve` },
      "a query more": { url: `${address}${to}?x=1` },
      "an escaped path": { url: `${address}/v1/computers/%72emove` },
      "another body": { body: JSON.stringify({ key: desk.key }) },
      "the body with a space": { body: `${body} ` },
      "another computer": { more: { [signedHeads.key]: second.key } },
      "another time": { more: { [signedHeads.time]: String(now + 1) } },
      "another number": { more: { [signedHeads.once]: newComputerKey().key.slice(0, 22) } },
      "the digest of another body": {
        ...{ body: `${body} `, more: { [signedHeads.digest]: digestOf(Buffer.from(`${body} `)) } },
      },
      PUT: { method: "PUT" },
      DELETE: { method: "DELETE" },
    };
    for (const [what, { method = "POST", url = address + to, more, ...sent }] of Object.entries(
      changes,
    )) {
      const headers = { ...heads("POST", to, body), ...more };
      const said = await send(method, url, headers, sent.body ?? body);
      expect(said.ok, what).toBe(false);
      expect(access.computers.isIn(second.key), what).toBe(true);
    }
    // The one it was signed for goes through, once.
    const once = heads("POST", to, body);
    expect((await send("POST", address + to, once, body)).ok).toBe(true);
    expect(await send("POST", address + to, once, body)).toMatchObject({ reason: "repeated" });
  });

  test("a stolen one can't hide what it does: not who made a key, nor when, nor a second name", async () => {
    const { sent } = keyWith(Date.now(), { name: "Builder", projects: [from.id] });
    good(await server.signed("POST", "/v1/keys", sent));
    const hash = hashOf(newAgentKey());
    const tries: Record<string, object> = {
      "somebody else as its maker": { ...sent, hash, name: "A", by: server.desk.key },
      "another day": { ...sent, hash, name: "B", made: 1 },
      "a name in another case": { ...sent, hash, name: "BUILDER" },
      "a name with wide letters": { ...sent, hash, name: "Ｂuilder" },
      "a name with a letter that nobody sees": { ...sent, hash, name: "Buil\u200bder" },
      "a name that turns the line": { ...sent, hash, name: "\u202eredliuB" },
      "no end": { ...sent, hash, name: "C", ends: Number.MAX_SAFE_INTEGER },
      "a project that isn't there": { ...sent, hash, name: "D", projects: ["other"] },
      "a level of its own": { ...sent, hash, name: "E", level: "owner" },
    };
    for (const [what, value] of Object.entries(tries))
      expect((await server.signed("POST", "/v1/keys", value, laptop)).ok, what).toBe(false);
    const listed = async () => good(await server.signed("GET", "/v1/keys")).keys;
    expect(await listed()).toHaveLength(1);
    // Without any of that it's made, so nothing else stopped those above.
    good(await server.signed("POST", "/v1/keys", { ...sent, hash, name: "F" }, laptop));
    const keys = await listed();
    expect(keys.find(({ name }: { name: string }) => name === "F")).toMatchObject({
      by: laptop.key,
    });
    // Nor does the list give anybody what a key is made from.
    expect(JSON.stringify(keys)).not.toContain(sent.hash);
  });

  test("a computer can't write under another one's name, or say something as it", async () => {
    const { change } = server.owner(from.id, { type: "comment", id: door, note: "x" });
    const says = laptop.says(server.address, 1, {
      ...{ kind: "removes", about: laptop.key, name: "Laptop", counts: {} },
    });
    const forged = { ...says, by: server.desk.key };
    const before = server.project(from.id).look();
    expect(await server.signed("POST", `${path}/changes`, change, laptop)).toMatchObject({
      reason: "unsigned",
    });
    expect(await server.signed("POST", "/v1/says", forged, laptop)).toMatchObject({
      reason: "unsigned",
    });
    // Nor as itself with the name of another one on it, which is what the signature is for.
    const renamed = { ...says, all: says.all.map((one) => ({ ...one, about: server.desk.key })) };
    expect(await server.signed("POST", "/v1/says", renamed, laptop)).toMatchObject({
      reason: "unsigned",
    });
    expect(server.project(from.id).look()).toEqual(before);
    expect(good(await server.signed("GET", "/v1/says")).lists).toEqual([]);
  });
});
