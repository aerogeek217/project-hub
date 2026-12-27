import { beforeEach, describe, expect, test } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { type Host, serve } from "../../apps/server/serve";
import { newAgentKey } from "../../packages/platform/agentKeys";
import {
  type ComputerKey,
  codeFor,
  newComputerKey,
  signedHeaders,
} from "../../packages/platform/signing";
import { parts } from "../server/fixtures/parts";

/*
 * Attacks on the hosted sync by somebody who knows the address and has nothing else (B108, PH-25).
 * docs/b108-security-review-2026-12-27.md has the list that these belong to.
 */
const address = "https://hub.example";
const project = "7f0c2c0e-1a55-4a43-9b5e-3f6b1f4e9a10";
const methods = ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"];
const paths = [
  ...["/", "/health/", "/health/x", "/.env", "/.git/config", "/admin", "/mcp", "/mcp/", "/sse"],
  ...["/v1", "/v1/", "/v1/computers", "/v1/computers/waiting?code=0000-0000-0000"],
  ...["/v1/computers/approve", "/v1/computers/remove", "/v1/keys", "/v1/keys/", "/v1/keys/end"],
  ...["/v1/news", "/v1/settings", "/v1/rules", "/v1/statements", "/v1/projects", "/v1/projects/"],
  ...["", "/calls", "/changes", "/newer?after=0&said=0&format=48", "/copy?from=1", "/copied"].map(
    (rest) => `/v1/projects/${project}${rest}`,
  ),
  ...["/moves", "/pictures", `/pictures?digest=${"a".repeat(64)}`, "/../../keys"].map(
    (rest) => `/v1/projects/${project}${rest}`,
  ),
  ...["/v1/projects/%2e%2e/calls", "/v1/projects/a%2Fb/calls", "/v1/projects/a%00b/changes"],
  ...["//v1/keys", "/V1/KEYS", "/v1/./keys", "/v1/keys%2Fend", "/v1/projects/__proto__/calls"],
];

describe.each(parts)("somebody without a key, over %s", (_, make) => {
  let at: ReturnType<typeof make>;
  let access: AccessStore;
  let host: Host;
  const failures: unknown[] = [];
  beforeEach(() => {
    failures.length = 0;
    at = make();
    const desk = newComputerKey();
    access = new AccessStore(at, codeFor(desk.key));
    const never = () => {
      throw Error("A stranger got as far as a project");
    };
    host = {
      ...{ access, keys: access.keys, computers: access.computers, desk: access.desk },
      ...{ news: (...said) => access.news(...said), project: never, pictures: never },
      failed: (error) => failures.push(error),
    };
  });
  const written = () => at.used.written;
  /** A body that says when somebody reads it. */
  function watched() {
    let read = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          read = true;
          controller.enqueue(new TextEncoder().encode('{"a":1}'));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    return { body, read: () => read };
  }
  const signed = (by: ComputerKey, method: string, path: string, body = "") =>
    signedHeaders(by, { method, address, path }, Buffer.from(body), Date.now());

  test("gets nothing at any address by any method, whatever they show, and no body is read", async () => {
    const stranger = newComputerKey();
    const shown: Record<string, (method: string, path: string) => Record<string, string>> = {
      nothing: () => ({}),
      "an empty key": () => ({ authorization: "Bearer " }),
      "a made-up key": () => ({ authorization: `Bearer ${newAgentKey()}` }),
      "another kind": () => ({ authorization: `Basic ${btoa("owner:owner")}` }),
      "a cookie": () => ({ cookie: `key=${newAgentKey()}`, "x-api-key": newAgentKey() }),
      "a computer's signature": (method, path) => signed(stranger, method, path),
    };
    const before = written();
    const answers = new Set<string>();
    let tried = 0;
    for (const [what, heads] of Object.entries(shown))
      for (const method of methods)
        for (const path of paths) {
          // Asking to join is open to all, and has a test of its own.
          if (method === "POST" && path === "/v1/computers" && what.includes("signature")) continue;
          const { body, read } = watched();
          const has = !["GET", "HEAD"].includes(method);
          const more = has ? { body, duplex: "half" as const } : {};
          const sent = new Request(address + path, {
            method,
            headers: heads(method, path),
            ...more,
          });
          const reply = await serve(sent, host, Date.now(), "203.0.113.7");
          const text = await reply.text();
          const where = `${what}: ${method} ${path}`;
          expect([400, 401, 403, 404, 405], where).toContain(reply.status);
          expect(read(), where).toBe(false);
          expect(reply.headers.get("access-control-allow-origin"), where).toBeNull();
          expect(reply.headers.get("set-cookie"), where).toBeNull();
          answers.add(text);
          tried++;
        }
    expect(tried).toBeGreaterThan(1_000);
    // A handful of answers for all of it, so none tells what is there.
    expect(answers.size).toBeLessThan(8);
    for (const text of answers) expect(text).not.toContain(project);
    expect(written()).toBe(before);
    expect(failures).toEqual([]);
  });

  test("learns nothing from asking to join: not who is there, nor whether a code is right", async () => {
    const desk = newComputerKey();
    access = new AccessStore(make(), codeFor(desk.key));
    host = { ...host, access, keys: access.keys, computers: access.computers, desk: access.desk };
    const join = async (by: ComputerKey, name: string) => {
      const body = JSON.stringify({ name });
      const headers = signed(by, "POST", "/v1/computers", body);
      const sent = new Request(`${address}/v1/computers`, { method: "POST", headers, body });
      return (await serve(sent, host, Date.now())).json();
    };
    // Before anybody joined, and after, a stranger hears the same.
    const first = await join(newComputerKey(), "Desk");
    expect(await join(desk, "Desk")).toEqual({ ok: true, waiting: false });
    expect(await join(newComputerKey(), "Desk")).toEqual(first);
    expect(first).toEqual({ ok: true, waiting: true });
    expect(access.computers.list()).toHaveLength(1);
  });

  test("a name in another form, a key in the address or two keys at once open nothing", async () => {
    const desk = newComputerKey();
    await access.computers.approve(desk.key, "Desk", desk.key, Date.now());
    const key = newAgentKey();
    const tries: [string, Record<string, string>][] = [
      [`/mcp?key=${key}`, {}],
      [`/mcp?access_token=${key}`, {}],
      ["/mcp", { authorization: `bearer  ${key}` }],
      ["/mcp", { authorization: `Bearer ${key}, Bearer ${key}` }],
      ["/mcp", { authorization: `Bearer ${key}\t` }],
      ["/mcp", { authorization: `Bearer ${key.toUpperCase()}` }],
      ["/mcp", { authorization: "Bearer ' OR 1=1 --" }],
      ["/mcp", { "x-forwarded-authorization": `Bearer ${key}` }],
      ["/v1/keys", { "x-original-url": "/health", "x-http-method-override": "GET" }],
    ];
    for (const [path, headers] of tries) {
      const sent = new Request(address + path, { method: "POST", headers, body: "{}" });
      const reply = await serve(sent, host, Date.now());
      expect(reply.status, path + JSON.stringify(headers)).toBe(401);
      expect(await reply.text()).not.toContain(key);
    }
  });
});
