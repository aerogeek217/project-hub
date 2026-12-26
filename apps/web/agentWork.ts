import { useState } from "react";
import type { Project, WorkResult } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import { workerName } from "../../packages/core/agentsPage";
import { dispatchAction, readyToDispatch, refusalText } from "../../packages/core/control";
import { claimed, owner } from "../../packages/core/issuePanel";
import { itemKeys } from "../../packages/core/keys";
import type { Names } from "../../packages/core/names";
import { agentName, quoted } from "../../packages/core/requests";
import { tasksOf } from "../../packages/core/rollup";
import type { Sent } from "../../packages/core/sends";
import { setAside } from "../../packages/core/tiers";
import { nameOf } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { useSendAny } from "./Requirements";
import { messages } from "./refusals";
import { useNames } from "./Settings";

/* What the owner does with agents' work on Agents (H27): gives it to one, or takes it over. */

const unsure = "Hub can't tell whether this was saved. Look at the issue before you try again.";
/** A full disk says itself what to do, and all else has words of its own below. */
const reasonOf = ({ reason, why }: Extract<WorkResult, { ok: false }>) =>
  reason === "storage" && why ? why : reason;
/** The same as anywhere, where the next press already goes by what this page has read since. */
const words: Partial<Record<string, string>> = {
  ...messages,
  conflict: "Somebody changed this project just now, so nothing was saved. Try again.",
};

/**
 * What became of work that stood still when the owner saw it, or undefined while it still does.
 * Their claim would take it whatever it is by then, and bring what was delivered back to Doing.
 * `agent` is the one that stopped on it, and a step of its own that it has in hand counts too.
 */
export function movedOn(p: Project, seen: Item, agent: string, names: Names, now = Date.now()) {
  const item = workspace(p).items.get(seen.id);
  const name = itemKeys(p).get(seen.id) ?? quoted(seen.title);
  const nothing = "Nothing was saved.";
  if (!item) return `${name} isn't in this project any more. ${nothing}`;
  if (item.stage === "Done") return `${name} is done already, so there's nothing to take over.`;
  if (setAside(item)) return `${name} isn't planned any more, so there's nothing to take over.`;
  const { worker } = item;
  const who = worker && workerName(worker);
  const holds = [item, ...tasksOf(p, item)].find(
    (one) => claimed(one, now) && (one === item || one.worker?.name === agent),
  );
  if (holds?.worker && holds.lease) {
    const has = workerName(holds.worker);
    if (has === "you") return `You're working on ${name} already.`;
    return holds.worker.name === agent
      ? `${has} is working on ${name} again. ${nothing}`
      : `${has} is working on ${name} now. ${nothing}`;
  }
  if (item.stage === "Review" && seen.stage !== "Review")
    return `${who ?? "Somebody"} has finished ${name} in the meantime, and it's waiting for a review. ${nothing}`;
  if (item.stage !== seen.stage) return `${name} is in ${names[item.stage]} now. ${nothing}`;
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
  const names = useNames();
  const sends = useSendAny(projects, update, reasonOf);
  const [busy, setBusy] = useState(false);
  const refused = ({ project, text, why }: Extract<Sent, { ok: false }>, item: string) =>
    say(text === why ? text : (refusalText(project, item, text, names) ?? words[text] ?? unsure));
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
        if (taken) say(`${name} isn't free any more, so nothing was saved.`);
        else if (sent.ok)
          say(
            `You assigned ${name} to ${agentName(agent)}. ${agentName(agent)} gets it the next time it asks Hub for work.`,
          );
        else refused(sent, id);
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
          since = movedOn(p, item, agent, names);
          return since ? undefined : { action: { type: "claim", id, worker: owner } };
        });
        // Somebody can have claimed it at the same moment, and the project says who.
        since ??= sent.ok ? undefined : movedOn(sent.project, item, agent, names);
        if (since) say(since);
        else if (!sent.ok) refused(sent, id);
        else
          say(
            tasks
              ? `${name} is yours now. ${who} can still finish the issues of its own that it has started under it, but can't add any more.`
              : `${name} is yours now, and ${who} can't change it any more.`,
          );
      }),
  };
}
export type AgentWork = ReturnType<typeof useAgentWork>;
