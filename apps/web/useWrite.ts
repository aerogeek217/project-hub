import { useContext, useRef } from "react";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { refusalText } from "../../packages/core/control";
import {
  type DocFields,
  type IssueFields,
  type Wrote,
  writeOn,
} from "../../packages/core/onNewest";
import { useSendAny } from "./Requirements";
import { refusedWith } from "./refusals";
import { Config, useNames } from "./Settings";

/** `opened` is what a form said as the owner began to change it, where that is older. */
export type Write = (
  read: Project,
  action: WorkInput,
  opened?: IssueFields | DocFields,
  /** They go on where the messages of the project can't be read (B150). */
  anyway?: boolean,
) => Promise<Wrote>;
/**
 * Writes what the owner does on a page, on what they `read`, to the newest state of a project
 * (B141, W21). An agent that wrote something else meanwhile is no reason to refuse it. Why one was
 * refused is said with the names, where the project knows them.
 */
export function useWrite(projects: readonly Project[], update: (p: Project) => void): Write {
  const words = useContext(Config);
  const names = useNames();
  const latest = useRef(projects);
  latest.current = projects;
  const sends = useSendAny(projects, update);
  return async (read, action, opened, anyway) => {
    const now = latest.current.find(({ id }) => id === read.id) ?? read;
    const sent = await writeOn(sends(now), {
      ...{ read, latest: now, action, opened, words, anyway },
    });
    const { reason, why } = sent.ok ? {} : sent;
    // That it changed, or that nobody knows, says itself what to do now.
    if (sent.ok || !reason || reason === "conflict" || reason === "storage") return sent;
    // A question, a hold or a reservation names the item in the way (B70, B72).
    const id = "id" in action ? action.id : undefined;
    const named = id && refusalText(sent.project, id, reason, names);
    return { ...sent, text: named || refusedWith(action, { reason, why }) };
  };
}
