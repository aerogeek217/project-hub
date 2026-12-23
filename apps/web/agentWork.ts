import { useState } from "react";
import type { Project, WorkResult } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { dispatchAction, readyToDispatch, refusalText } from "../../packages/core/control";
import { owner } from "../../packages/core/issuePanel";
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
  async function run(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch {
      say(unsure);
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    give: (project: Project, { id }: Item, agent: string) =>
      run(async () => {
        const name = nameOf(project, id);
        let taken = false;
        const sent = await sends(project).send((p) => {
          // Another agent can have taken it since it was listed.
          const row = readyToDispatch([p], () => 0).find(({ item }) => item.id === id);
          taken = !row;
          return row && { action: dispatchAction(row.item, agent) };
        });
        if (taken) say(`${name} is no longer free. Nothing was saved.`);
        else if (sent.ok)
          say(`Gave ${name} to ${agent}. It takes it up when it next asks Hub for work.`);
        else refused(sent.project, id, sent.text);
      }),
    /**
     * Claims the work for the owner. With `tasks` the agent's claims are on its own tasks under
     * that work, which stay its own (B59).
     */
    takeOver: (project: Project, { id }: Item, agent: string, tasks: boolean) =>
      run(async () => {
        const name = nameOf(project, id);
        const sent = await sends(project).send(() => ({
          action: { type: "claim", id, worker: owner },
        }));
        if (sent.ok) {
          say(
            tasks
              ? `You hold ${name} now. ${agent} can add no more tasks under it. Tasks it has claimed stay its own to finish.`
              : `You hold ${name} now. ${agent} can no longer change it.`,
          );
          return;
        }
        const { lease } = workspace(sent.project).items.get(id) ?? {};
        if (sent.text === "claimed" && lease)
          say(`${agent} holds ${name} until ${clock(lease.until)}. Try again after that.`);
        else refused(sent.project, id, sent.text);
      }),
  };
}
export type AgentWork = ReturnType<typeof useAgentWork>;
