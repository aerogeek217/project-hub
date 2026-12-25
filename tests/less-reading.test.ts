import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { AgentRules } from "../apps/desktop/agentRules";
import { Sessions } from "../apps/desktop/agents";
import { rulesHere } from "../apps/desktop/rules";
import { openCatalog } from "../packages/sqlite";
import { connected } from "./fixtures/toolTexts";

/*
 * How much an agent has to read before it does anything, and to find its work (B161, ADR 0083).
 * Made-up projects only.
 */

/**
 * Characters of the guide and of the whole reply to `tools/list`, so that they can't grow back
 * unseen. It is half of what they were before (34,318 and 75,021). Who adds a sentence that agents
 * need looks for one that they don't, and only raises this where a rule would be lost.
 */
const ceiling = 54_669;

async function hub() {
  const profile = mkdtempSync(join(tmpdir(), "hub-reading-"));
  const store = await openCatalog(":memory:");
  const rules = new AgentRules(rulesHere({ store, profile }), store);
  const none = undefined;
  const sessions = new Sessions(
    store,
    async () => none,
    Date.now,
    none,
    none,
    none,
    none,
    none,
    rules,
  );
  const { id: projectId } = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS" },
  });
  const close = () => {
    sessions.close();
    store.close();
    rmSync(profile, { recursive: true, force: true });
  };
  return { store, sessions, projectId, close };
}

test("the guide and the tools stay short, as an agent's program gets them (B161)", async () => {
  const h = await hub();
  try {
    const { secret } = await h.sessions.open({ type: "session", name: "Builder" });
    const { instructions, listed, tools, replies } = await connected({
      secret,
      calls: [{ name: "standard", arguments: {} }],
    });
    // Without rules of the owner's a program gets the guide alone as it connects, and all of it.
    expect(instructions).toBe(JSON.parse(replies[0] ?? "").standard);
    expect(tools).toHaveLength(33);
    const now = { guide: instructions.length, tools: listed.length };
    expect(now.guide + now.tools).toBeLessThanOrEqual(ceiling);
  } finally {
    h.close();
  }
}, 30_000);
