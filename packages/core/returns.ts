import type { Project } from "../contracts";

/**
 * How often agents have sent some work back since it was last Done (B117, ADR 0065). The owner's
 * own returns don't count: the work was with them already. Pure.
 */
export type AgentReturn = { revision: number; at: string; agent: string; note?: string };
export function agentReturns(p: Project, id: string): AgentReturn[] {
  let out: AgentReturn[] = [];
  for (const h of p.history) {
    const w = h.work;
    if (!w || !("item" in w) || w.item.id !== id) continue;
    // Once it was Done it starts afresh, and so it does when the owner takes their mark off again.
    const cleared = w.type === "ownerCheck" && !w.item.ownerCheck && h.agent === undefined;
    if (w.item.stage === "Done" || cleared) out = [];
    else if (w.type === "return" && h.agent !== undefined)
      out.push({
        revision: h.revision,
        at: h.at,
        agent: h.agent,
        ...(w.note ? { note: w.note } : {}),
      });
  }
  return out;
}
/** Whether it has gone back and forth as often as the owner allows. No limit, never. */
export const backTooOften = (p: Project, id: string, limit: number | undefined) =>
  limit !== undefined && agentReturns(p, id).length >= limit;
export const returnsWords = {
  owners: (times: number) =>
    `Agents have sent this back ${times === 1 ? "once" : `${times} times`}, and the owner wants to look at it themselves after that, so no agent closes it. If a check of it waits for you, answer that with approved, which hands it to them. Otherwise send it to review.`,
  /** For the owner, beside the check. */
  told: (times: number) =>
    `Agents sent this back ${times === 1 ? "once" : `${times} times`}, so it comes to you.`,
};
