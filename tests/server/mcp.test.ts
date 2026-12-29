import { afterEach, beforeEach, expect, test } from "vitest";
import { limits } from "../../apps/server/limits";
import { serveWords } from "../../apps/server/serve";
import { type Cloud, cloud, good, type Reply } from "./fixtures/cloud";
import { type Original, original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** What programs with agents speak with the server, in each revision that it knows (B105, ADR 0096). */
let from: Original;
let server: Cloud;
let key = "";
beforeEach(async () => {
  from = await original();
  from.issue("Door");
  server = await cloud(parts[1]?.[1] as never);
  await server.copies(from);
  ({ key } = await server.agent({ name: "Builder", projects: [from.id] }));
});
afterEach(() => {
  from.close();
  expect(server.failures).toEqual([]);
});
const about = "io.modelcontextprotocol/protocolVersion";
/** A message as the newest revision has it, which says all of it in the headers too. */
const newest = (method: string, params: object = {}, headers: Record<string, string> = {}) => {
  const { name } = params as { name?: string };
  return server.posted(
    key,
    { jsonrpc: "2.0", id: "a", method, params: { ...params, _meta: { [about]: "2026-07-28" } } },
    {
      ...{ "mcp-protocol-version": "2026-07-28", "mcp-method": method },
      ...(name ? { "mcp-name": name } : {}),
      ...headers,
    },
  );
};

test("a program of an older revision shakes hands, and gets the one it asked for", async () => {
  for (const version of ["2025-11-25", "2025-06-18", "2025-03-26"]) {
    const { result } = await server.speaks(key, "initialize", { protocolVersion: version });
    expect(result).toMatchObject({
      ...{ protocolVersion: version, capabilities: { tools: {} } },
      ...{ serverInfo: { name: "project-hub-cloud" } },
    });
    expect(result.instructions).toContain("You're in the cloud");
    const headers = { "mcp-protocol-version": version };
    const begun = { jsonrpc: "2.0", method: "notifications/initialized" };
    expect((await server.posted(key, begun, headers)).status).toBe(202);
    const list = { jsonrpc: "2.0", id: 2, method: "tools/list" };
    const listed = await server.posted(key, list, headers);
    expect(listed).toMatchObject({ status: 200, id: 2 });
    expect(Object.keys(listed.result)).toEqual(["tools"]);
  }
  // One that nobody here knows gets the newest that begins this way.
  for (const protocolVersion of ["1999-01-01", "2026-07-28", undefined])
    expect((await server.speaks(key, "initialize", { protocolVersion })).result).toMatchObject({
      protocolVersion: "2025-11-25",
    });
  expect((await server.speaks(key, "ping")).result).toEqual({});
});

test("a program of the newest revision asks at once, and says each time which it is", async () => {
  const found = await newest("server/discover");
  expect(found.result).toMatchObject({
    ...{ resultType: "complete", capabilities: { tools: {} }, cacheScope: "private" },
    supportedVersions: expect.arrayContaining(["2026-07-28", "2025-11-25"]),
  });
  const { result } = await newest("tools/list");
  expect(result).toMatchObject({ resultType: "complete", ttlMs: expect.any(Number) });
  const listed = await newest("tools/call", { name: "list", arguments: {} });
  expect(listed.result).toMatchObject({ resultType: "complete", isError: false });
  // What the headers say has to be what the message says.
  for (const [params, headers] of [
    [{ name: "list" }, { "mcp-name": "claim" }],
    [{ name: "list" }, { "mcp-method": "tools/list" }],
    [{ name: "list" }, { "mcp-protocol-version": "2025-11-25" }],
  ] as const)
    expect(await newest("tools/call", params, headers)).toMatchObject({
      ...{ status: 400, id: "a", error: { code: -32020 } },
    });
  const unknown = { "mcp-protocol-version": "2031-01-01" };
  expect(await newest("tools/list", {}, unknown)).toMatchObject({
    ...{ status: 400, error: { code: -32022, data: { requested: "2031-01-01" } } },
  });
  expect(await newest("prompts/list")).toMatchObject({ status: 404, error: { code: -32601 } });
  expect(await server.speaks(key, "prompts/list")).toMatchObject({ error: { code: -32601 } });
});

test("whatever isn't one message is refused, and nothing is done", async () => {
  for (const [body, status] of [
    ["{", 400],
    ["[]", 400],
    [[{ jsonrpc: "2.0", id: 1, method: "ping" }], 400],
    [{ id: 1, method: "ping" }, 400],
    [{ jsonrpc: "2.0", id: 1 }, 400],
    [{ jsonrpc: "2.0", id: { a: 1 }, method: "ping" }, 400],
    [{ jsonrpc: "2.0", id: 1, method: "ping", params: [] }, 400],
    ["x".repeat(limits.call + 1), 413],
  ] as const)
    expect([body, (await server.posted(key, body)).status]).toEqual([body, status]);
  // A page in a browser is turned away, whatever key it has.
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  expect(await server.posted(key, ping, { origin: "https://evil.example" })).toMatchObject({
    ...{ status: 403, why: serveWords.browser },
  });
  // A tool that nobody waits for an answer of isn't called.
  const before = server.project(from.id).look();
  const claim = { name: "claim", arguments: { id: "GS-1", session: "s", expectedRevision: 2 } };
  const silent = { jsonrpc: "2.0", method: "tools/call", params: claim };
  expect((await server.posted(key, silent)).status).toBe(202);
  expect(server.project(from.id).look()).toEqual(before);
});

test("a call that is wrong is told how, in words that an agent can act on", async () => {
  const call = async (params: object): Promise<Reply> => {
    const { result } = await server.speaks(key, "tools/call", params as never);
    expect(result.isError).toBe(true);
    return JSON.parse(result.content[0].text);
  };
  for (const [params, why] of [
    [{ name: "nothing" }, "no such tool"],
    [{ name: "constructor" }, "no such tool"],
    [{}, "no such tool"],
    [{ name: "list", arguments: [] }, "object"],
    [{ name: "list", arguments: { session: 7 } }, "session"],
    [{ name: "list", arguments: { stge: "Done" } }, "stge"],
    [{ name: "projects", arguments: { offset: -1 } }, "offset"],
    [{ name: "claim", arguments: { session: "s", id: "GS-1" } }, "requestId"],
    [{ name: "claim", arguments: { session: "s", requestId: "x", id: "GS-1" } }, "requestId"],
  ] as const) {
    const said = await call(params);
    expect(said).toMatchObject({ ok: false, reason: "invalid" });
    expect(said.why).toContain(why);
  }
});

test("a session goes by its name, and one that can't be a name by its hash", async () => {
  const agent = await server.agent({ name: "Other", projects: [from.id] });
  // Longer than a name can be, and with what no name has.
  const odd = `session/${"x".repeat(300)} ü`;
  good(await agent.in(odd).writes("claim", { id: "GS-1" }));
  good(await agent.in(odd).writes("progress", { id: "GS-1", note: "Going on." }));
  expect(await agent.in(`${odd}y`).writes("progress", { id: "GS-1", note: "x" })).toMatchObject({
    ok: false,
  });
  // Antigravity says it beside the arguments.
  const said = {
    ...{ name: "queue", arguments: {} },
    _meta: { "antigravity.google/root_conversation_id": odd },
  };
  const { result } = await server.speaks(agent.key, "tools/call", said);
  expect(JSON.parse(result.content[0].text).me).toBeTruthy();
});

test("too many calls are told to the agent itself, and nothing else gets through", async () => {
  for (let i = 0; i < limits.minute; i++) await server.speaks(key, "ping");
  const { result, status } = await server.speaks(key, "tools/call", { name: "queue" });
  expect(status).toBe(200);
  expect(JSON.parse(result.content[0].text)).toMatchObject({ ok: false, reason: "limited" });
  const ping = await server.speaks(key, "ping");
  expect(ping.status).toBe(429);
  expect(Number(ping.headers.get("retry-after"))).toBeGreaterThan(0);
  // Another key goes on.
  const other = await server.agent({ projects: [from.id] });
  good(await other("queue"));
});

test("when a project can't answer, the agent hears it and nobody hears why", async () => {
  const reads = { name: "list", arguments: {} };
  server.storage(from.id).run("DROP TABLE history");
  server.restart();
  const { result } = await server.speaks(key, "tools/call", reads);
  const said = result.content[0].text;
  expect(JSON.parse(said)).toMatchObject({ ok: false, reason: "internal", why: serveWords.failed });
  expect(said).not.toContain("table");
  expect(server.failures.length).toBeGreaterThan(0);
  server.failures.length = 0;
});
