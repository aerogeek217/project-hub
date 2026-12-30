import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import type { Definition, Preferences } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { adviceLine, adviceReasons, advices, adviceTitle } from "./advice";
import { itWords, whyNot } from "./issueChanges";
import { asksFirst, heldBy, notYet } from "./settle";
import { takenIn } from "./tiers";
import { nameOf } from "./triagePage";
import { gateOf, reservedBy, sharing, workspace } from "./work";

/*
 * What the owner can do with the status of an issue from where it stands (PH-96, B189, ADR 0093).
 * The menu of its page, its row and its card have these and nothing else, each named by what it
 * does. What waits for the owner is answered with its own buttons, so nothing is offered beside
 * those, and what an agent works on stays with them. Pure.
 */

export type StatusMove = {
  /** The status it leads to. */
  to: Definition;
  name: string;
  /** The owner takes it themselves, so it is a claim and not only a status. */
  starts?: true;
  /** What has to be settled first, as a sentence. It stays in the menu and says so. */
  not?: string;
};
type Stage = Item["stage"];
/** One of Hub's own statuses, which can have another name. Any other is one the owner added. */
const hubs = ({ id, semantic }: Definition) => id === semantic;
const moveTo = ({ name }: Definition) => `Move to ${name}`;

/**
 * What a move to another status does, as the words of a button. Undefined for one that skips a
 * step, such as from To do to Review.
 */
export function moveName(from: Stage, to: Definition): string | undefined {
  const is = to.semantic as Stage;
  if (!hubs(to) || is === from) return moveTo(to);
  if (is === "Done") return "Mark as done";
  if (from === "Done") return is === "To do" ? "Reopen" : undefined;
  if (is === "To do") return `Move back to ${to.name}`;
  if (is === "Review") return from === "Doing" ? moveTo(to) : undefined;
  return from === "To do" ? "Start it myself" : `Move back to ${to.name}`;
}
/** The same for several at once, which can each stand somewhere else. */
export const moveSeveral = (to: Definition) =>
  hubs(to) && to.semantic === "Done" ? "Mark as done" : moveTo(to);

export function statusMoves(
  p: Project,
  item: Item,
  context: {
    now: number;
    /** What waits for the owner in messages, as the window has it. */
    talk?: DiscussionsWaiting | undefined;
    prefs: Pick<Preferences, "stages">;
  },
): StatusMove[] {
  const { now, prefs } = context;
  if (!takenIn(item) || heldBy(item, now)) return [];
  const at = item.stageId ?? item.stage;
  return prefs.stages.flatMap((to): StatusMove[] => {
    const name = to.id === at ? undefined : moveName(item.stage, to);
    const is = to.semantic as Stage;
    if (!name || asksFirst(p, item, is) || notYet(p, item, is)) return [];
    const { items } = workspace(p);
    // The store refuses a start once the time that a work session gave it is over, also under a
    // status that the owner added, and a claim while other work changes the same files.
    const begins = item.stage === "To do" && (is === "Doing" || is === "Review");
    if (begins && gateOf(p, item, items, new Date(now))) return [];
    if (begins && hubs(to) && is === "Doing")
      return reservedBy(item, items, sharing(p, now, true)).length > 0
        ? []
        : [{ to, name, starts: true }];
    // Nothing in it is in the way of opening it again.
    const why =
      item.stage === "Done" ? undefined : whyNot(p, item, { to: "status", id: to.id }, context);
    return [{ to, name, ...(why ? { not: itWords(why) } : {}) }];
  });
}

/**
 * What the owner is asked once before work is done that nobody has approved. Where a reviewer
 * advised against that, it says so instead, with the reasons in `more` (PH-80).
 */
export function doneAsks(p: Project, ids: readonly string[]): { text: string; more?: string[] } {
  const [only] = ids;
  const one = ids.length === 1 && only !== undefined;
  const against = ids.flatMap((id) => {
    const all = advices(p, id);
    return all.length ? [{ all, name: nameOf(p, id) }] : [];
  });
  const [first] = against;
  if (first)
    return one
      ? {
          text: `${adviceTitle(first.all, false, first.name)}. Mark it as done anyway?`,
          more: adviceReasons(first.all),
        }
      : {
          text: `Nobody has approved these ${ids.length} issues yet, and reviewers advise against approving ${against.length} of them. Mark them all as done anyway?`,
          more: against.map(({ all, name }) => adviceLine(all, name)),
        };
  return {
    text: one
      ? `Nobody has reviewed ${nameOf(p, only)} yet. Mark it as done anyway?`
      : `Nobody has reviewed these ${ids.length} issues yet. Mark them as done anyway?`,
  };
}
