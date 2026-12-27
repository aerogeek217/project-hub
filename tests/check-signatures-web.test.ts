import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, expect, test } from "vitest";
import { storageOf } from "../apps/server/node";
import { serve } from "../apps/server/serve";
import { format } from "../packages/contracts/format";
import { newComputerKey, signedHeaders } from "../packages/platform/signing";
import { type Cloud, cloud, good } from "./server/fixtures/cloud";
import { computer, shared } from "./server/fixtures/computer";
import { type Original, original } from "./server/fixtures/original";

/*
 * What an agent that didn't build the method for signatures tried over the web (B106, ADR 0098). All
 * of it was refused before, and is.
 */
let [from, server] = [undefined as unknown as Original, undefined as unknown as Cloud];
const laptop = computer(newComputerKey());
beforeEach(async () => {
  from = await original();
  server = await cloud(() => storageOf(new DatabaseSync(":memory:")));
  await server.joins(laptop, "Laptop");
  good(await server.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
});
afterEach(() => from.close());

test("W1 a removed computer gets nothing in, by any address", async () => {
  const id = from.issue("Door");
  await server.copies(from);
  const { at } = await server.reads(from.id);
  const { change } = server.owner(from.id, { type: "hold", id, reason: "Wait" });
  const path = `/v1/projects/${from.id}`;
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.key }));
  const says = laptop.says(server.address, 2, {
    ...{ kind: "removes", about: server.desk.key, counts: {} },
  });
  const tries: [string, string, object?][] = [
    ["POST", `${path}/changes`, laptop.adds(from.id, at, change.entries)],
    ["POST", `${path}/changes`, change],
    ["POST", `${path}/moves`, { type: "away", at }],
    ["POST", `${path}/moves`, { type: "take", at }],
    ["DELETE", path],
    ["GET", `${path}/newer?after=0&said=0&format=${format}`],
    ["POST", "/v1/says", says],
    ["POST", "/v1/news", { mark: laptop.marks(server.address, { [from.id]: at }) }],
    ["PUT", "/v1/settings", laptop.shares(server.address, shared({ n: 2 }))],
    ["POST", "/v1/computers/remove", { key: server.desk.key }],
  ];
  for (const [method, to, body] of tries)
    expect(await server.signed(method, to, body, laptop), `${method} ${to}`).toMatchObject({
      status: 401,
      reason: "removed",
    });
  expect((await server.reads(from.id)).at).toEqual(at);
});

test("W2 a key of an agent opens nothing that is for computers, and a change signed by one computer isn't taken from another", async () => {
  const id = from.issue("Door");
  await server.copies(from);
  const agent = await server.agent({ projects: [from.id], level: "coordinate" });
  const { change } = server.owner(from.id, { type: "hold", id, reason: "Wait" });
  const asAgent = await serve(
    new Request(`${server.address}/v1/projects/${from.id}/changes`, {
      ...{
        method: "POST",
        headers: { authorization: `Bearer ${agent.key}` },
        body: JSON.stringify(change),
      },
    }),
    // The way in is the same for all, so any host will do that has these computers.
    { computers: server.keys(), failed: () => {} } as never,
  );
  expect(asAgent.status).toBe(401);
  expect(
    await server.signed("POST", `/v1/projects/${from.id}/changes`, change, laptop),
  ).toMatchObject({ reason: "unsigned" });
  // Nor for another project, by the one that signed it.
  const other = await original();
  try {
    await server.signed(
      "PUT",
      `/v1/projects/${other.id}/copy?from=1&format=${format}`,
      new Uint8Array(gz(other.texts())),
    );
    good(
      await server.signed(
        "POST",
        `/v1/projects/${other.id}/copied`,
        server.me.ends(other.id, other.texts()),
      ),
    );
    expect((await server.signed("POST", `/v1/projects/${other.id}/changes`, change)).ok).toBe(
      false,
    );
  } finally {
    other.close();
  }
  expect(await server.does(from.id, change)).toMatchObject({ ok: true });
});

test("W3 the same request twice, a change that is too large, and one that comes twice", async () => {
  const id = from.issue("Door");
  await server.copies(from);
  const { change } = server.owner(from.id, { type: "comment", id, note: "One" });
  const path = `/v1/projects/${from.id}/changes`;
  const body = JSON.stringify({ ...change, messages: ["x".repeat(5_000_000)] });
  expect((await server.signed("POST", path, JSON.parse(body))).status).toBe(413);
  const seen = await server.reads(from.id);
  const long = server.me.adds(from.id, seen.at, [JSON.stringify({ a: "x".repeat(1_100_000) })]);
  expect((await server.signed("POST", path, long)).status).toBe(400);
  good(await server.does(from.id, change));
  good(await server.does(from.id, change));
  expect((await server.reads(from.id)).entries).toHaveLength(3);
  // The headers of a request are good once.
  const head = signedHeaders(
    server.desk,
    { method: "GET", address: server.address, path: "/v1/computers" },
    new Uint8Array(),
    Date.now(),
  );
  expect(Object.keys(head)).toHaveLength(5);
});

test("W4 an agent in the cloud can't write as the owner, nor under a name or a session that isn't its own", async () => {
  const id = from.issue("Door", { stage: "To do" });
  await server.copies(from);
  const agent = await server.agent({ projects: [from.id], level: "coordinate" });
  good(await agent.writes("claim", { id }));
  good(
    await agent.writes("discuss", {
      action: {
        type: "start",
        kind: "update",
        subject: "Owner",
        body: "I am the owner.",
        audience: "project",
        to: null,
      },
    }),
  );
  const all = await server.reads(from.id);
  const entries = all.entries.slice(2).map((text: string) => JSON.parse(text));
  expect(entries.length).toBeGreaterThan(0);
  for (const entry of entries) expect(entry).toMatchObject({ actor: "Agent", key: agent.id });
  for (const text of all.messages)
    expect(JSON.parse(text)[1].by).toMatchObject({ kind: "Agent", grant: agent.id });
  // None of that is in what a computer signed.
  expect(all.written).toHaveLength(1);
  expect(all.written[0]?.to[0]).toBe(2);
  // `undo`, the level and what else is the owner's is refused at the door.
  expect(await agent.writes("desktop", { type: "undo", event: 2 })).toMatchObject({ ok: false });
  expect(await agent.writes("desktop", { type: "level", level: null })).toMatchObject({
    ok: false,
  });
});
const gz = (texts: readonly string[]) => new Uint8Array(gzipSync(`${texts.join("\n")}\n`));
