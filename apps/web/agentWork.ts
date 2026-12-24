import { useState } from "react";
import type { Project, WorkResult } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { workerName } from "../../packages/core/agentsPage";
import { dispatchAction, readyToDispatch, refusalText } from "../../packages/core/control";
import { claimed, owner } from "../../packages/core/issuePanel";
import { itemKeys } from "../../packages/core/keys";
import { agentName, quoted } from "../../packages/core/requests";
import { tasksOf } from "../../packages/core/rollup";
import { setAside } from "../../packages/core/tiers";
import { nameOf } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { useSendAny } from "./Requirements";

/* What the owner does with agents' work on Agents (H27): gives it to one, or takes it over. */

const errors: Partial<Record<string, string>> = {
  conflict: "This project changed just now, so nothing was saved. Try again.",
  claimed: "An agent holds this item.",
  invalid: "This item can no longer be changed that way.",
  blocked: "This item waits for others first. Open it to see which.",
  held: "This item is on hold. Open it to lift the hold first.",
  reserved: "Another item holds the files this one writes. Open it to see which.",
  unscoped: "This project needs to know what the work writes. Open the item and fill in Writes.",
  expired: "The claim has expired. Try again.",
  over: "This item's time has ended. Give it more time before starting it.",
  sessionPaused: "This item belongs to a paused work session. Resume the session first.",
  forbidden: "Hub wouldn't accept this change. Nothing was saved.",
  limited: "Too many requests are open in this project. Nothing was saved.",
};
const unsure = "Couldn't confirm this. Look at the work as it is now before you try again.";
const reasonOf = ({ reason }: Extract<WorkResult, { ok: false }>) => reason;
const clock = (at: string) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/**
 * What became of work that stood still when the owner saw it, or undefined while it still does.
 * Their claim would take it whatever it is by then, and bring what was delivered back to Doing.
 * `agent` is the one that stopped on it, and a step of its own that it has in hand counts too.
 */
export function movedOn(p: Project, seen: Item, agent: string, now = Date.now()) {
  const item = workspace(p).items.get(seen.id);
  const name = itemKeys(p).get(seen.id) ?? quoted(seen.title);
  const nothing = "Nothing was saved.";
  if (!item) return `${name} isn't in this project any more. ${nothing}`;
  if (item.stage === "Done") return `${name} is done by now, so there's nothing to take over.`;
  if (setAside(item)) return `${name} isn't planned any more, so there's nothing to take over.`;
  const { worker } = item;
  const who = worker && workerName(worker);
  const holds = [item, ...tasksOf(p, item)].find(
    (one) => claimed(one, now) && (one === item || one.worker?.name === agent),
  );
  if (holds?.worker && holds.lease) {
    const has = workerName(holds.worker);
    if (has === "you") return `You hold ${name} already.`;
    const until = clock(holds.lease.until);
    return holds.worker.name === agent
      ? `${has} works on ${name} again and has it until ${until}. ${nothing}`
      : `${has} works on ${name} now and has it until ${until}. ${nothing}`;
  }
  if (item.stage === "Review" && seen.stage !== "Review")
    return `${who ?? "Somebody"} sent ${name} to review in the meantime. ${nothing}`;
  if (item.stage !== seen.stage) return `${name} is in ${item.stage} by now. ${nothing}`;
  if (worker?.kind !== seen.worker?.kind || worker?.name !== seen.worker?.name)
    return who ? `${name} is with ${who} now. ${nothing}` : `Nobody has ${name} now. ${nothing}`;
  return undefined;
}

/** Both, one write after the other. `say` tells what came of each. */
export function useAgentWork(
  projects: Project[],
  update: (p: Project) => void,
  say: (text: string) => void,
) {
  const sends = useSendAny(projects, update, reasonOf);
  const [busy, setBusy] = useState(false);
  const refused = (p: Project, item: string, reason: string) =>
    say(refusalText(p, item, reason) ?? errors[reason] ?? unsure);
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    try {
      return await work();
    } catch {
      say(unsure);
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    /** Says whether it was given. */
    give: (project: Project, { id }: Item, agent: string) =>
      run(async () => {
        const name = nameOf(project, id);
        let taken = false;
        // The page can show it as it was a while ago.
        const live = projects.find((p) => p.id === project.id) ?? project;
        const sent = await sends(live).send((p) => {
          // Another agent can have taken it since it was listed.
          const row = readyToDispatch([p], () => 0).find(({ item }) => item.id === id);
          taken = !row;
          return row && { action: dispatchAction(row.item, agent) };
        });
        if (taken) say(`${name} is no longer free. Nothing was saved.`);
        else if (sent.ok)
          say(
            `Gave ${name} to ${agentName(agent)}. It takes it up when it next asks Hub for work.`,
          );
        else refused(sent.project, id, sent.text);
        return sent.ok && !taken;
      }),
    /**
     * Claims the work for the owner. With `tasks` the agent's claims are on its own tasks under
     * that work, which stay its own (B59).
     */
    takeOver: (project: Project, item: Item, agent: string, tasks: boolean) =>
      run(async () => {
        const { id } = item;
        const name = nameOf(project, id);
        const who = agentName(agent);
        let since: string | undefined;
        const sent = await sends(project).send((p) => {
          since = movedOn(p, item, agent);
          return since ? undefined : { action: { type: "claim", id, worker: owner } };
        });
        // Somebody can have claimed it at the same moment, and the project says who.
        since ??= sent.ok ? undefined : movedOn(sent.project, item, agent);
        if (since) say(since);
        else if (!sent.ok) refused(sent.project, id, sent.text);
        else
          say(
            tasks
              ? `You hold ${name} now. ${who} can add no more tasks under it. Tasks it has claimed stay its own to finish.`
              : `You hold ${name} now. ${who} can no longer change it.`,
          );
      }),
  };
}
export type AgentWork = ReturnType<typeof useAgentWork>;
