import type { Project } from "../contracts";
import type { Note } from "../contracts/work";

/**
 * How often agents have sent some work back since it was last Done (B117, ADR 0065). The owner's
 * own returns don't count: the work was with them already. Pure.
 */
export type AgentReturn = { revision: number; at: string; agent: string; note?: Note };
function trace(p: Project, id: string) {
  let returns: AgentReturn[] = [];
  /** Whether an agent's review gave it to the owner, who hadn't asked for it themselves. */
  let handed = false;
  let before: { stage: string; ownerCheck?: boolean | undefined } | undefined;
  /** Who sent it to review last. Taking your own work back is no return. */
  let sender: string | undefined;
  for (const h of p.history) {
    const w = h.work;
    if (!w || !("item" in w) || w.item.id !== id) continue;
    const { item } = w;
    const who = h.agent === undefined ? undefined : `${h.agent}/${h.session ?? ""}`;
    // Once it was Done it starts afresh, and so it does when the owner takes their mark off again.
    const cleared = w.type === "ownerCheck" && !item.ownerCheck && who === undefined;
    // Moved out of Review by hand it is sent back all the same, whatever the write is called.
    const back =
      w.type === "return" ||
      (before?.stage === "Review" && item.stage !== "Review" && who !== sender);
    if (item.stage === "Done" || cleared) {
      returns = [];
      handed = false;
    } else if (back && h.agent !== undefined)
      returns.push({
        revision: h.revision,
        at: h.at,
        agent: h.agent,
        ...(w.note ? { note: w.note } : {}),
      });
    if (who !== undefined && before && !before.ownerCheck && item.ownerCheck) handed = true;
    if (item.stage === "Review" && before?.stage !== "Review") sender = who;
    before = item;
  }
  return { returns, handed };
}
export const agentReturns = (p: Project, id: string) => trace(p, id).returns;
/** The returns to tell the owner of: those of work that came to them because of its limit. */
export function returnsToTell(p: Project, id: string): AgentReturn[] {
  const { returns, handed } = trace(p, id);
  return handed ? returns : [];
}
/** Whether it has gone back and forth as often as the owner allows. No limit, never. */
export const backTooOften = (p: Project, id: string, limit: number | undefined) =>
  limit !== undefined && agentReturns(p, id).length >= limit;
export const returnsWords = {
  owners: (times: number) =>
    `Agents have sent this back ${times === 1 ? "once" : `${times} times`}, and the owner wants to look at it themselves after that, so no agent closes it. If a review of it waits for you, answer that with approved, which hands it to them. Otherwise send it to review.`,
  /** For the owner, beside the check. */
  told: (times: number) =>
    `Agents sent this back ${times === 1 ? "once" : `${times} times`}, so it comes to you.`,
};
