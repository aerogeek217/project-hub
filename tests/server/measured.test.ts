import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { stored } from "../../apps/server/limits";
import { event } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { cloudTools } from "../../packages/core/cloud";
import { codeFor, newComputerKey } from "../../packages/platform/signing";
import { longLog } from "../fixtures/long-log";
import { cloud, good, type Reply, type Took, talking } from "./fixtures/cloud";
import { idOf, shared } from "./fixtures/computer";
import type { Counted } from "./fixtures/counted";
import { everyTool } from "./fixtures/everyTool";
import { busy, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";
import { real } from "./fixtures/real";

/*
 * What calls take of Cloudflare's plan, counted by the program that Cloudflare runs the server with
 * (PH-19, B102). The limits for keys go by these numbers (apps/server/limits.ts), so a call that
 * gets dearer than what it pays fails here. Rows and memory have limits here, and time has none.
 */
const kinds = ["requests", "read", "written"] as const;
/** The server in that program. `last` is what the last call by an agent took and paid. */
async function counted() {
  const desk = newComputerKey();
  const server = await real(codeFor(desk.key), true);
  const taken = async (): Promise<Counted> => (await fetch(`${server.url}/counted`)).json();
  const last = { took: {} as Took, paid: {} as Took };
  const agents = talking({
    ...{ address: server.url, desk },
    async ask(request) {
      if (new URL(request.url).pathname !== "/mcp") return fetch(request);
      const { paid: had } = await taken();
      const reply = await fetch(request);
      const { paid, ...took } = await taken();
      for (const kind of kinds) {
        last.took[kind] = took[kind];
        last.paid[kind] = paid[kind] - had[kind];
      }
      return reply;
    },
    revision: async (id) => (await agents.signed("GET", `/v1/projects/${id}`)).at?.revision,
  });
  await agents.joins(desk, "Desk");
  return { ...agents, server, last };
}
const paysFor = (name: string, { took, paid }: { took: Took; paid: Took }) => {
  for (const kind of kinds)
    expect(paid[kind], `${name} took ${JSON.stringify(took)}`).toBeGreaterThanOrEqual(took[kind]);
};

describe("in Cloudflare's program", { timeout: 180_000 }, () => {
  test("every tool pays for what it takes, and no stand-in counts less", async () => {
    const from = await busy();
    const there = await counted();
    const projects = [from.id];
    const crew = async (at: Pick<typeof there, "agent">) => ({
      builder: await at.agent({ name: "Builder", level: "work", projects }),
      lead: await at.agent({ name: "Lead", level: "coordinate", projects }),
    });
    try {
      const all: { name: string; took: Took }[] = [];
      await there.copies(from);
      await everyTool(await crew(there), async (name, run) => {
        const said = good(await run());
        paysFor(name, there.last);
        all.push({ name, took: { ...there.last.took } });
        return said;
      });
      expect(new Set(all.map(({ name }) => name)).size).toBe(cloudTools("coordinate").length);
      // The limit of a project's storage goes by this, also in the middle of a write.
      const asks = { method: "POST", body: from.id };
      const sizes = await (await fetch(`${there.server.url}/sizes`, asks)).json();
      expect(sizes[1]).toBeGreaterThan(sizes[0] + 1_000_000);
      expect(sizes[2]).toBe(sizes[0]);
      // Pictures work in this program too, and so does deleting a project with all of them.
      const path = `/v1/projects/${from.id}`;
      const picture = Buffer.from("A door");
      const digest = createHash("sha256").update(picture).digest("hex");
      const put = `${path}/pictures?digest=${digest}`;
      const asked = () => there.signed("POST", `${path}/pictures`, { digests: [digest] });
      expect(await asked()).toMatchObject({ ok: true, misses: [digest] });
      good(await there.signed("PUT", put, new Uint8Array(picture)));
      expect(await asked()).toMatchObject({ ok: true, misses: [] });
      const { at: now } = good(await there.signed("GET", path));
      const { revision, chain, said, saidChain } = now;
      const at = { revision, chain, said, saidChain };
      good(await there.signed("POST", `${path}/moves`, { type: "away", at }));
      good(await there.signed("DELETE", path));
      expect(await there.signed("PUT", put, new Uint8Array(picture))).toMatchObject({
        ...{ status: 404, reason: "gone" },
      });
      for (const [part, make] of parts) {
        const here = await cloud(make);
        await here.copies(from);
        const steps = all.values();
        await everyTool(await crew(here), async (name, run) => {
          const said = good(await run());
          const { took } = here.last ?? {};
          const { value } = steps.next();
          expect(value?.name).toBe(name);
          for (const kind of kinds)
            expect(took?.[kind], `${kind} of ${name} on ${part}`).toBeGreaterThanOrEqual(
              value?.took[kind] ?? Number.NaN,
            );
          return said;
        });
      }
    } finally {
      from.close();
      await there.server.close();
    }
  });

  test("50,000 entries fit in the memory, and no call reads more for them", async () => {
    const { p } = longLog({ issues: 2_000, entries: 50_000, topics: 0 });
    const texts = p.history.map((entry) => JSON.stringify(event.parse(entry)));
    const there = await counted();
    const { server, last, signed } = there;
    const table: string[] = [];
    try {
      const path = `/v1/projects/${p.id}`;
      const many = 2_000;
      for (let i = 0; i < texts.length; i += many) {
        const part = new Uint8Array(packed(texts.slice(i, i + many)));
        good(await signed("PUT", `${path}/copy?from=${i + 1}&format=${format}`, part));
      }
      await there.shares();
      good(await signed("POST", `${path}/copied`, there.me.ends(p.id, texts)));
      const [builder, lead] = [
        await there.agent({ name: "Builder", level: "work", projects: [p.id] }),
        await there.agent({ name: "Lead", level: "coordinate", projects: [p.id] }),
      ];
      const lists = shared();
      // 400 messages by several agents, most of which somebody was given.
      const calls = Array.from({ length: 400 }, (_, i) => {
        const agent = {
          ...{ key: idOf(`${i % 5}`), name: `Agent ${i % 5}`, level: "work", shared: lists },
        };
        const says = { type: "start", kind: "question", subject: `Door ${i}`, body: "Which oil?" };
        const to = { kind: "Agent", name: i % 2 ? `Agent ${(i + 1) % 5}` : "Builder" };
        const call = { schemaVersion: 1, requestId: crypto.randomUUID() };
        const about = { action: { ...says, to, audience: "project" } };
        const asks = i % 10 ? ["discuss", about] : ["feed", {}];
        const [operation, payload] = asks;
        return [p.id, agent, { session: `s${i % 7}`, call: { ...call, operation, payload } }];
      });
      const body = JSON.stringify({ id: p.id, calls });
      const said = await (await fetch(`${server.url}/many`, { method: "POST", body })).json();
      expect(said.map((one: string) => JSON.parse(one)).filter(({ ok }: Reply) => !ok)).toEqual([]);

      /** Runs one call, which has to work, pay for itself and take no more than that. */
      const most = async (
        name: string,
        read: number,
        written: number,
        run: () => Promise<Reply>,
      ) => {
        const reply = good(await run());
        table.push(`${name} ${JSON.stringify(last)}`);
        paysFor(name, last);
        expect(last.took.read, `${name} read too many rows`).toBeLessThanOrEqual(read);
        expect(last.took.written, `${name} wrote too many rows`).toBeLessThanOrEqual(written);
        return reply;
      };
      // The host let go of all of it, so the state is read anew: a row has up to 256 entries.
      for (const name of ["queue", "list"] as const) {
        await server.again();
        await most(`first ${name}`, 300, 6, () => builder(name));
      }
      const first = await server.memory();
      const { items } = await most("list", 20, 1, () => builder("list", { stage: "To do" }));
      const { id } = items.find(({ ready }: Reply) => ready !== false) ?? items[0];
      await most("queue", 30, 4, () => builder("queue"));
      await most("me", 30, 4, () => builder("me", { model: "Model 5" }));
      await most("next", 20, 1, () => builder("next"));
      await most("claim", 60, 10, () => builder.writes("claim", { id }));
      await most("progress", 50, 9, () => builder.writes("progress", { id, note: "One hinge." }));
      await most("feed", 60, 7, () => builder("feed"));
      await most("lead's queue", 30, 4, () => lead("queue"));
      await most("lead's feed", 60, 7, () => lead("feed"));
      // Those whose words are in old notes read the rows that these are in, and no other.
      await most("search", 1_000, 2, () => builder("search", { words: "hinge" }));
      // A whole project of this length is more than one answer can be, and says how to ask instead.
      const long = await lead("project");
      expect(long).toMatchObject({ ok: false, reason: "limited", why: /Ask with since/ });
      await most("project since", 60, 2, () => lead("project", { since: texts.length - 3 }));
      // The owner waits for the search that runs, and not for all that are there already.
      const searches = Array.from({ length: 8 }, () => {
        const call = { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "search" };
        const agent = { key: idOf("9"), name: "Agent 9", level: "work", shared: lists };
        return [p.id, agent, { session: "s1", call: { ...call, payload: { words: "ka lo" } } }];
      });
      const began = Date.now();
      const asked = fetch(`${server.url}/many`, {
        method: "POST",
        body: JSON.stringify({ id: p.id, calls: searches }),
      });
      const all = asked.then(async (reply) => ({ said: await reply.json(), at: Date.now() }));
      await new Promise((go) => setTimeout(go, 100));
      good(await signed("GET", path));
      const waited = Date.now() - began;
      const { said: found, at } = await all;
      for (const one of found) good(JSON.parse(one));
      table.push(`the owner waited ${waited} ms, and eight searches took ${at - began}`);
      expect(waited).toBeLessThan((at - began) / 2);
      // Whoever hangs up while it waits holds up nobody behind it.
      const gone = new AbortController();
      const { signal } = gone;
      const left = Array.from({ length: 3 }, () =>
        fetch(`${server.url}/mcp`, {
          ...{ method: "POST", signal, headers: { authorization: `Bearer ${builder.key}` } },
          body: JSON.stringify({
            ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
            params: { name: "search", arguments: { words: "ka lo", session: "s2" } },
          }),
        }).catch(() => "gone"),
      );
      await new Promise((go) => setTimeout(go, 300));
      gone.abort();
      expect(await Promise.all(left)).toContain("gone");
      // The runtime keeps what the last of several calls at once had until the next one comes.
      good(await lead("list"));
      const after = await server.memory();
      const asks = { method: "POST", body: p.id };
      const [size] = await (await fetch(`${server.url}/sizes`, asks)).json();
      const weight = await (await fetch(`${server.url}/weight`, asks)).json();
      table.push(`memory ${first} ${after} size ${size} weight ${weight}`);
      // One that is a quarter longer still fits in what a first copy can have.
      expect(1.25 * size).toBeLessThan(stored.bytes.copy);
      expect(1.25 * weight).toBeLessThan(stored.memory.copy);
      // It has 128 MB for this and for whatever a call needs while it runs.
      expect(first).toBeLessThan(50_000_000);
      expect(after).toBeLessThan(64_000_000);
      expect(server.said()).not.toContain("exceeded");
    } finally {
      if (process.env.OUT) writeFileSync(process.env.OUT, table.join("\n"));
      await server.close();
    }
  });
});
