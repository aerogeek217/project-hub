import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import {
  type RulesRequest,
  type RulesResult,
  type RulesState,
  ruleEntry,
  rulesResult,
} from "../../packages/contracts/rules";
import { applyRules, RulesRefused } from "../../packages/core/rules";
import { answerRules } from "../../packages/core/rulesDesk";
import { demo } from "./catalog";

/**
 * The owner's rules for agents, for the page and the Inbox (B156). In the app they come over a channel
 * of the window alone. The demo keeps its own in the browser, by the same rules.
 */

const key = "hub.demo.rules.v1";
const demoRules = z.object({
  entries: ruleEntry.array().default([]),
  // Another shape from an earlier build counts as nothing, so the owner confirms once more.
  approved: z.record(z.string(), z.string()).default({}).catch({}),
});
const readDemo = () => demoRules.parse(JSON.parse(localStorage.getItem(key) ?? "{}"));
const writeDemo = (more: Partial<z.infer<typeof demoRules>>) =>
  localStorage.setItem(key, JSON.stringify({ ...readDemo(), ...more }));
/** As long as a real digest, and only to tell texts apart in the demo. */
function demoDigest(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0").repeat(8);
}
function askDemo(input: RulesRequest): RulesResult {
  return answerRules(input, {
    entries: () => readDemo().entries,
    save(cmd, before) {
      const { entries } = readDemo();
      if (entries.some(({ id }) => id === cmd.requestId)) return { hidden: 0 };
      const now = { now: new Date(), id: () => crypto.randomUUID() };
      const { added, hidden } = applyRules(entries, cmd, now);
      const after = [...entries, ...added];
      before(after);
      writeDemo({ entries: after });
      return { hidden };
    },
    approvals: { read: () => readDemo().approved, write: (approved) => writeDemo({ approved }) },
    hides: () => false,
    digest: demoDigest,
  });
}

export const hasRules = () => demo || !!window.portfolio?.rules;
export async function askRules(input: RulesRequest): Promise<RulesResult> {
  try {
    if (demo) return askDemo(input);
    return rulesResult.parse(await window.portfolio?.rules?.(input));
  } catch (error) {
    return { ok: false, reason: error instanceof RulesRefused ? error.reason : "storage" };
  }
}

export type Rules = {
  /** Undefined until they were read, or where there are none to read. */
  state: RulesState | undefined;
  failed: boolean;
  /** Sends one of the owner's requests, and shows what it left. */
  send: (input: RulesRequest) => Promise<RulesResult>;
};
/** `at` moves when anybody added something to them, as the app says it. */
export function useRules(at: number | undefined): Rules {
  const [state, setState] = useState<RulesState>();
  const [failed, setFailed] = useState(false);
  // Hub answers one after the other, so what came last is the newest.
  const send = useCallback(async (input: RulesRequest) => {
    const reply = await askRules(input);
    if (reply.state) setState(reply.state);
    setFailed(!reply.ok && !reply.state);
    return reply;
  }, []);
  useEffect(() => {
    if (!hasRules()) return;
    const read = () => void send({ type: "read" });
    read();
    if (!demo) return;
    // Another window of the demo has saved.
    const heard = (event: StorageEvent) => event.key === key && read();
    window.addEventListener("storage", heard);
    return () => window.removeEventListener("storage", heard);
  }, [at, send]);
  return { state, failed, send };
}
