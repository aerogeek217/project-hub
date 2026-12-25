import type { Proposal } from "../../packages/contracts/planning";
import { keep, keptAs, useKept } from "./DiscussionForm";

/*
 * What the owner has typed about ideas that belong to no project and hasn't saved, by idea, so that
 * looking at another one loses nothing. It is in this window's memory only.
 */

/** What a project would start with, as the owner has changed it so far. */
export type Start = {
  proposal: Proposal;
  /** The same from the conversation alone. */
  start: Proposal;
  template: string;
  /** How many messages they had seen by then. */
  read: number;
};
type ByIdea<T> = Readonly<Record<string, T>>;
const none: ByIdea<never> = {};
const [messages, starts] = ["idea-messages", "idea-projects"];
/** On what is there by now, since another one can have changed while this was being saved. */
function put<T>(key: string, id: string, value: T | undefined) {
  const { [id]: _, ...rest } = keptAs<ByIdea<T>>(key, none);
  keep(key, value === undefined ? rest : { ...rest, [id]: value });
}
/** The message the owner is writing in the conversation about an idea. */
export function useMessage(id: string) {
  const [all] = useKept<ByIdea<string>>(messages, none);
  return [all[id] ?? "", (text: string) => put(messages, id, text || undefined)] as const;
}
/** The project they are making of it, until it is one or they cancel. */
export function useStart(id: string) {
  const [all] = useKept<ByIdea<Start>>(starts, none);
  return [all[id], (start: Start | undefined) => put(starts, id, start)] as const;
}
const changed = ({ proposal, start, template }: Start) =>
  template !== "" || JSON.stringify(proposal) !== JSON.stringify(start);
/** The ideas whose new project has something in it that only this window knows, by title. */
export const changedStarts = () =>
  Object.values(keptAs<ByIdea<Start>>(starts, none))
    .filter(changed)
    .map(({ start }) => start.title);
/** What of the owner's isn't saved about an idea, in a line for its card. */
export function useUnsaved(id: string) {
  const [text] = useMessage(id);
  const [start] = useStart(id);
  if (text.trim()) return "Message not sent yet";
  return start && changed(start) ? "Project not created yet" : undefined;
}
