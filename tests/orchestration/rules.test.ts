import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { realHub } from "../../apps/runner/hub";
import { agentEnvelope, release, toolsLevel } from "../../packages/contracts/clients";
import type { RuleText } from "../../packages/contracts/rules";
import { callOwner } from "../../packages/platform/channel";
import { boatyard, dinghy, forProject, set, shared } from "../fixtures/rules";
import { type World, world } from "./fixtures/runnerWorld";

/*
 * The owner's rules reach the agents that the runner starts, by the replies to their own calls
 * (B156, PH-67). The runner looks at an issue under the session of its agent, before and while that
 * works, and mustn't use up what the agent is told once. Made-up rules, no real agent.
 */

type Reply = { ok: boolean; rules?: { says: string; text?: string }; me?: unknown };
/** The runner with rules for every project, and for the one it works in. */
async function boats(run: (w: World, save: ReturnType<typeof saver>) => Promise<void>, more = {}) {
  const w = await world(more);
  try {
    const save = saver(w);
    save(shared, boatyard);
    save(forProject(w.id), dinghy);
    await run(w, save);
  } finally {
    await w.close();
  }
}
const saver =
  (w: World) =>
  (about: typeof shared, text: RuleText, read = 0) => {
    const requestId = crypto.randomUUID();
    expect(w.rules.answer({ type: "save", requestId, about, text, read }).ok).toBe(true);
  };
/** What an agent of the runner's asks, as its connector sends it. */
const asks =
  (w: World, name: string, session: string) =>
  (operation: string, payload: object = {}) =>
    callOwner(w.secrets[name], {
      ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload, session },
      client: { version: release, tools: toolsLevel },
    }) as Promise<Reply>;

test("an agent the runner starts gets the rules with its own first calls, and its project's own (B156)", async () => {
  await boats(async (w, save) => {
    const issue = w.add();
    const runner = w.runner();
    await runner.pass();
    const [agent] = await w.agents(1);
    const ask = asks(w, "Runner", agent?.run ?? "");
    // What its instruction says to do first.
    const standard = await ask("standard");
    expect(standard.rules?.text).toContain("Never paint over the name of a boat.");
    expect(standard).toHaveProperty("me");
    const look = await ask("inspect", { projectId: w.id, id: issue });
    expect(look.rules?.text).toContain("Never drill the keel.");
    await w.claims(agent?.run ?? "", issue);
    await runner.pass();
    expect(await ask("inspect", { projectId: w.id, id: issue })).not.toHaveProperty("rules");
    // The owner changes them while it works, and the runner looks first.
    save(shared, set({ never: "- Never sail in fog." }), 1);
    await runner.pass();
    const next = await ask("inspect", { projectId: w.id, id: issue });
    expect(next.rules?.says).toContain("The owner has changed the rules for every project");
    expect(next.rules?.text).toContain("Never sail in fog.");
    save(forProject(w.id), set(), 1);
    await runner.pass();
    const last = await ask("inspect", { projectId: w.id, id: issue });
    expect(last.rules?.says).toContain("Those for every project still count.");
  });
}, 60_000);

test("nothing the runner asks under a session brings the rules or uses them up (B156)", async () => {
  await boats(async (w) => {
    const id = w.add();
    const session = crypto.randomUUID();
    const who = { grantFile: w.grants.Runner ?? "", session };
    const at = { projectId: w.id };
    const all = [
      ["standard", {}],
      ["queue", {}],
      ["next", {}],
      ["feed", { ...at, waiting: true, mine: true }],
      ["inspect", { ...at, id }],
      ["project", at],
      ["projects", {}],
    ] as const;
    for (const [operation, payload] of all) {
      const reply = (await realHub.ask(who, operation, payload)) as Reply;
      expect([operation, reply.ok]).toEqual([operation, true]);
      expect(reply).not.toHaveProperty("rules");
      expect(reply).not.toHaveProperty("me");
      expect(reply).not.toHaveProperty("outdated");
    }
    const ask = asks(w, "Runner", session);
    const first = await ask("queue");
    expect(first.rules?.text).toContain("Never paint over the name");
    expect(first).toHaveProperty("me");
    const own = await ask("inspect", { ...at, id });
    expect(own.rules?.text).toContain("Never drill the keel");
  });
}, 60_000);

test("every call of the runner's goes through the one place that marks it, and older Hubs take the mark (B156)", () => {
  const loop = readFileSync("apps/runner/loop.ts", "utf8");
  const hub = readFileSync("apps/runner/hub.ts", "utf8");
  expect(loop).not.toMatch(/callOwner/);
  expect(hub.match(/callOwner\(/g)).toHaveLength(1);
  expect(hub).toContain("client: runnerClient");
  // What a version could be in every Hub since B71.
  const version = /^[0-9A-Za-z.+-]{1,32}$/;
  expect(`${release}+runner`).toMatch(version);
  const requestId = crypto.randomUUID();
  const client = { version: `${release}+runner`, tools: toolsLevel };
  const envelope = { schemaVersion: 1, requestId, operation: "queue", payload: {}, client };
  expect(agentEnvelope.safeParse(envelope).success).toBe(true);
});
