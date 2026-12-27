import { execFile } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { connectorAddresses } from "../../packages/core/cloudKeys";
import { newAgentKey } from "../../packages/platform/agentKeys";
import { codeFor, newComputerKey, signedHeaders } from "../../packages/platform/signing";
import { good, talking } from "../server/fixtures/cloud";
import { type Original, original } from "../server/fixtures/original";
import { real } from "../server/fixtures/real";

/*
 * Attacks on the hosted sync in the program that Cloudflare runs it with, on this computer (B108,
 * PH-25): what a crash forgets, what is logged, what a refused request costs, and what a connection
 * can send that a program with fetch can't. The steps follow one another.
 */
describe("in Cloudflare's program", { timeout: 60_000 }, () => {
  const [desk, laptop] = [newComputerKey(), newComputerKey()];
  let server: Awaited<ReturnType<typeof real>>;
  let from: Original;
  let hub: ReturnType<typeof talking>;
  beforeAll(async () => {
    from = await original();
    from.issue("Quokkaberry door", { stage: "To do" });
    server = await real(codeFor(desk.key), true);
    hub = talking({
      ...{ address: server.url, desk, ask: (request) => fetch(request) },
      revision: async (id) => (await hub.signed("GET", `/v1/projects/${id}`)).at?.revision,
    });
    good(await hub.joins(desk, "Desk"));
    await hub.joins(laptop, "Laptop");
    good(await hub.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
    await hub.copies(from);
  }, 60_000);
  afterAll(async () => {
    from?.close();
    await server?.close();
  }, 60_000);
  const counted = async () => (await fetch(`${server.url}/counted`)).json();

  test("a request that is refused writes nothing and asks at most one store for one row", async () => {
    const [stranger, key] = [newComputerKey(), newAgentKey()];
    const path = "/v1/computers";
    const signed = () =>
      signedHeaders(
        stranger,
        { method: "GET", address: server.url, path },
        Buffer.from(""),
        Date.now(),
      );
    const tries: Record<string, [requests: number, read: number, () => Promise<Response>]> = {
      "nothing there": [0, 0, () => fetch(`${server.url}/.env`)],
      "no key": [0, 0, () => fetch(`${server.url}/mcp`, { method: "POST", body: "{}" })],
      "no real key": [
        ...[0, 0],
        () =>
          fetch(`${server.url}/mcp`, { method: "POST", headers: { authorization: "Bearer x" } }),
      ] as [number, number, () => Promise<Response>],
      "a made-up key": [
        ...[1, 1],
        () =>
          fetch(`${server.url}/mcp`, {
            method: "POST",
            headers: { authorization: `Bearer ${key}` },
          }),
      ] as [number, number, () => Promise<Response>],
      "no signature": [0, 0, () => fetch(server.url + path)],
      "an unknown computer": [1, 1, () => fetch(server.url + path, { headers: signed() })],
    };
    for (const [what, [requests, read, run]] of Object.entries(tries)) {
      await counted();
      const reply = await run();
      expect(reply.ok, what).toBe(false);
      const took = await counted();
      expect(took.written, what).toBe(0);
      expect(took.requests, what).toBeLessThanOrEqual(requests);
      expect(took.read, what).toBeLessThanOrEqual(read);
    }
  });

  test("what was revoked, removed or used up stays so after a crash right behind it", async () => {
    const agent = await hub.agent({ projects: [from.id], level: "work", name: "Builder" });
    good(await agent("list"));
    const { paid } = await counted();
    good(await hub.signed("POST", "/v1/keys/end", { id: agent.id }));
    await server.again();
    expect((await hub.speaks(agent.key, "tools/list")).status).toBe(401);
    good(await hub.signed("POST", "/v1/computers/remove", { key: laptop.key }));
    await server.again();
    expect(await hub.signed("GET", "/v1/computers", undefined, laptop)).toMatchObject({
      reason: "removed",
    });
    expect(await hub.joins(laptop, "Laptop")).toMatchObject({ reason: "removed" });
    // Crashing the server doesn't begin the day anew either.
    const after = (await counted()).paid;
    expect(after.requests).toBeGreaterThanOrEqual(paid.requests);
    // Nor does the code in its settings let in a second computer after the first.
    const { computers } = good(await hub.signed("GET", "/v1/computers"));
    expect(computers.filter(({ removed }: { removed?: number }) => !removed)).toHaveLength(1);
  });

  /** Sends bytes as they are, and gives what came back before the connection ended or fell silent. */
  const raw = (text: string) =>
    new Promise<string>((done) => {
      let said = "";
      const socket = connect(Number(new URL(server.url).port), "127.0.0.1", () =>
        socket.write(text),
      );
      const over = () => {
        socket.destroy();
        done(said);
      };
      socket.setTimeout(700, over);
      socket.on("data", (part) => {
        said += part;
      });
      socket.on("error", over).on("close", over);
    });

  test("what no ordinary program sends gets nothing either", async () => {
    const agent = await hub.agent({ projects: [from.id], level: "work", name: "Second" });
    const call = `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`;
    const host = new URL(server.url).host;
    const bad = `Authorization: Bearer ${newAgentKey()}`;
    const inner = `POST /mcp HTTP/1.1\r\nHost: ${host}\r\n${bad}\r\nContent-Length: 2\r\n\r\n{}`;
    const tries: Record<string, string> = {
      "a request hidden behind another one": `POST /mcp HTTP/1.1\r\nHost: ${host}\r\n${bad}\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n${inner}`,
      "two lengths": `POST /mcp HTTP/1.1\r\nHost: ${host}\r\n${bad}\r\nContent-Length: 2\r\nContent-Length: 200\r\n\r\n{}`,
      "a line within a header": `GET /v1/keys HTTP/1.1\r\nHost: ${host}\r\nX: a\r\n b: c\r\n\r\n`,
      "a path up and over": `GET /v1/projects/../../keys HTTP/1.1\r\nHost: ${host}\r\n\r\n`,
      "another server's name": "GET /v1/keys HTTP/1.1\r\nHost: 127.0.0.1.evil.example\r\n\r\n",
      "no HTTP at all": "\u0016\u0003\u0001\u0002 hello\r\n\r\n",
      "a method nobody knows": `TRACE /mcp HTTP/1.1\r\nHost: ${host}\r\n${bad}\r\n\r\n`,
    };
    for (const [what, text] of Object.entries(tries)) {
      const said = await raw(text);
      expect(said, what).not.toMatch(/^HTTP\/1\.1 2/m);
      expect(said, what).not.toContain(from.id);
      expect(said, what).not.toMatch(/Error:|at .*\.m?js|workerd\//);
    }
    // It still runs, and the key that is good still is.
    expect((await hub.posted(agent.key, call)).status).toBe(200);
  });

  test("nothing of what was sent is in what the server writes out", async () => {
    const agent = await hub.agent({ projects: [from.id], level: "work", name: "Third" });
    const secret = "Zebrawood-4711";
    await agent.writes("idea", { title: secret });
    await agent("inspect", { id: secret });
    await hub.posted(agent.key, `{"broken": "${secret}"`);
    await hub.posted(agent.key, { jsonrpc: "2.0", id: 1, method: secret });
    await hub.signed("POST", `/v1/projects/${from.id}/changes`, { entries: secret });
    await hub.signed("PUT", `/v1/projects/${from.id}/copy?from=1&format=48`, Buffer.from(secret));
    await hub.signed("GET", `/v1/projects/${secret}`);
    const said = server.said();
    for (const word of [secret, agent.key, agent.id, from.id, desk.key, desk.secret, "Quokkaberry"])
      expect(said).not.toContain(word);
  });

  test("the attacks for the running service hold here, and the script for them works", async () => {
    const at = { projects: [from.id], level: "work" as const };
    const agent = await hub.agent({ ...at, name: "Reviewer" });
    const limited = await hub.agent({ ...at, name: "Limited", addresses: connectorAddresses });
    const over = await hub.agent({ ...at, name: "Over" });
    good(await hub.signed("POST", "/v1/keys/end", { id: over.id }));
    const env = {
      ...{ ...process.env, HUB_SERVICE: server.url, HUB_SERVICE_KEY: agent.key },
      ...{ HUB_SERVICE_OVER: over.key },
    };
    const script = fileURLToPath(new URL("service.mjs", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [script], { env });
    expect(stdout).toMatch(/requests, all held\.\n$/);
    expect(stdout).not.toContain("FAILED");
    expect(Number(/(\d+) requests/.exec(stdout)?.[1])).toBeLessThan(40);
    for (const { key } of [agent, limited, over]) expect(stdout).not.toContain(key);
    // Here nothing says where a call came from, and Cloudflare will. Without a word on it the key is
    // refused. Whether somebody can make one up is for the running service, with HUB_SERVICE_LIMITED.
    expect((await hub.speaks(limited.key, "tools/list")).status).toBe(403);
  });
});
