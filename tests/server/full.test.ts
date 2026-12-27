import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { stored } from "../../apps/server/limits";
import { words } from "../../apps/server/project";
import { event } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { defaults } from "../../packages/contracts/preferences";
import { codeFor, newComputerKey, signedHeaders } from "../../packages/platform/signing";
import { longLog } from "../fixtures/long-log";
import { good, type Reply, talking } from "./fixtures/cloud";
import { chainOf, packed } from "./fixtures/original";
import { real } from "./fixtures/real";

/*
 * Projects that have all they can have, in Cloudflare's program with the memory it gives (PH-19,
 * B102). It ends without a word when that isn't enough, and then nobody reaches the project. Both
 * projects here are in one program, since a host does that too.
 */
describe("a project at its limits", { timeout: 300_000 }, () => {
  const desk = newComputerKey();
  let server: Awaited<ReturnType<typeof real>>;
  let agents: ReturnType<typeof talking>;
  const table: string[] = [];
  const post = async (path: string, body: string): Promise<Reply> =>
    (await fetch(server.url + path, { method: "POST", body })).json();
  const weighs = (id: string) => post("/weight", id);
  /** What the program holds, without the 5 MB that it has before anybody asks for a project. */
  async function holds(what: string, id: string) {
    const [memory, weight, [disk]] = [
      await server.memory(),
      await weighs(id),
      await post("/sizes", id),
    ];
    table.push(`${what}: memory ${memory}, weight ${weight}, disk ${disk}`);
    return { memory, weight, disk };
  }
  beforeAll(async () => {
    server = await real(codeFor(desk.key), true);
    agents = talking({
      ...{ address: server.url, desk, ask: (request) => fetch(request) },
      revision: async (id) => (await agents.signed("GET", `/v1/projects/${id}`)).revision,
    });
    await agents.joins(desk, "Desk");
  });
  afterAll(async () => {
    if (process.env.OUT) writeFileSync(process.env.OUT, `${table.join("\n")}\n${server.said()}`);
    await server.close();
  });

  /** Sends as many of these entries as the server takes, and gives how many that are. */
  async function copies(id: string, texts: string[]): Promise<number> {
    const many = 1_000;
    const { signed } = agents;
    const path = `/v1/projects/${id}`;
    for (let i = 0; i < texts.length; i += many) {
      const part = new Uint8Array(packed(texts.slice(i, i + many)));
      const said = await signed("PUT", `${path}/copy?from=${i + 1}&format=${format}`, part);
      if (said.ok) continue;
      expect(said).toMatchObject({ status: 507, reason: "full", why: words.large });
      return i;
    }
    const end = { revision: texts.length, chain: chainOf(texts), settings: { lists: defaults() } };
    good(await signed("POST", `${path}/copied`, end));
    return texts.length;
  }
  /** Agents write long messages, each with a letter that makes it twice as long in the memory. */
  async function fills(id: string, to: string, until: string) {
    const agent = { key: "key-1", name: "Agent 1", level: "work" };
    const body = `→ ${"oil the hinge ".repeat(570)}`;
    for (let sent = 0; ; sent += 50) {
      const calls = Array.from({ length: 50 }, (_, i) => {
        const says = { type: "start", kind: "question", subject: "Door", audience: "project" };
        const about = { ...says, body: `${body}${sent + i}.`, to: { kind: "Agent", name: to } };
        const call = { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "discuss" };
        return [id, agent, { session: "s1", call: { ...call, payload: { action: about } } }];
      });
      const said: string[] = await post("/many", JSON.stringify({ id, calls }));
      const no = said.map((one) => JSON.parse(one)).find(({ ok }) => !ok);
      if (!no) continue;
      expect(no).toMatchObject({ reason: "limited", why: until });
      return;
    }
  }
  /** Everything that an agent and a computer do to read, and what comes back. */
  async function answers(id: string, lead: Reply) {
    const tried = async (name: string, more: object) => {
      const began = Date.now();
      good(await lead(name, more));
      table.push(`${name} ${JSON.stringify(more)} ${Date.now() - began} ms`);
    };
    for (const name of ["list", "queue", "feed", "next", "me", "discussions"] as const)
      await tried(name, {});
    // What each of them holds while it runs isn't there four times.
    await Promise.all(
      ["oil", "ka lo mi", "hinge", "ter sun"].map((words) => tried("search", { words })),
    );
    const path = `/v1/projects/${id}`;
    const { revision } = good(await agents.signed("GET", path));
    const news = `${path}/history?after=${revision - 5}&format=${format}`;
    const asks = { method: "GET", address: server.url, path: news };
    const headers = signedHeaders(desk, asks, Buffer.from(""), Date.now());
    expect((await fetch(server.url + news, { headers })).status).toBe(200);
  }
  const change = async (id: string, item: string, note: string) => {
    const { revision } = await agents.signed("GET", `/v1/projects/${id}`);
    const more = { requestId: crypto.randomUUID(), expectedRevision: revision };
    const action = { type: "comment", id: item, note };
    return agents.signed("POST", `/v1/projects/${id}/changes`, { projectId: id, ...more, action });
  };

  test.each([
    ["many entries", 90_000],
    ["long messages", 1_000],
  ])(
    "with %s, keys stop where the owner goes on, and everything answers",
    async (name, entries) => {
      const { p } = longLog({ issues: entries / 25, entries, topics: 0 });
      const texts = p.history.map((entry) => JSON.stringify(event.parse(entry)));
      const { id } = p;
      // The first is more than the server takes, and says so. What fits comes in its place.
      const taken = await copies(id, texts);
      if (taken < texts.length) expect(await copies(id, texts.slice(0, taken))).toBe(taken);
      await holds(`${name}, ${taken} entries, copied`, id);
      const lead = await agents.agent({
        name: `Lead ${name}`,
        level: "coordinate",
        projects: [id],
      });
      const open = good(await lead("list", { stage: "To do" })).items;
      await fills(id, lead.sent.name, words.keysFull);
      const keys = await holds("At the limit for keys", id);
      expect(keys.weight).toBeGreaterThan(stored.memory.keys - 1_000_000);
      // Another start of the server has to read all of it at once.
      await server.again();
      await answers(id, lead);

      // The owner goes on for a good while, until there's no more room for anybody.
      const note = `→ ${"The hinge needs oil. ".repeat(700)}`;
      let went = 0;
      for (; ; went++) {
        const said = await change(id, open[0].id, note);
        if (said.ok) continue;
        expect(said).toMatchObject({ status: 507, reason: "full", why: words.full });
        break;
      }
      expect(went).toBeGreaterThan(200);
      const all = await holds("At the limit for all", id);
      expect(all.weight).toBeLessThanOrEqual(stored.memory.all);
      expect(all.memory).toBeLessThan(105_000_000);
      await answers(id, lead);
      await server.again();
      await answers(id, lead);
      expect(server.said()).not.toMatch(/exceeded|out of memory/i);
    },
  );
});
