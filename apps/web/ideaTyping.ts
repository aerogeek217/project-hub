import type { Proposal, Turn } from "../../packages/contracts/planning";
import { listed, quoted } from "../../packages/core/requests";
import { keep, keptAs, typedOn, useKept } from "./DiscussionForm";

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
type Message = Pick<Turn, "kind" | "text" | "source">;
/** With the title of the idea, for the question before Hub ends, and what of it is being saved. */
type Kept = Message & { title: string; sending?: Message };
const blank: Message = { kind: "Note", text: "", source: "" };
/** Whether there is a message in it that nobody has saved or is saving. A source alone is none. */
const unsent = ({ text, sending = blank }: Kept) => !!typedOn(text, sending.text).trim();
const messageAt = (id: string) => keptAs<ByIdea<Kept>>(messages, none)[id];
/** The message the owner is writing in the conversation about an idea, and all that goes with it. */
export function useMessage(id: string, title: string) {
  const [all] = useKept<ByIdea<Kept>>(messages, none);
  const { sending, ...message } = all[id] ?? { ...blank, title };
  function write(change: Partial<Message>) {
    const next: Kept = { ...blank, ...messageAt(id), ...change, title };
    const empty = !next.sending && !next.text && !next.source && next.kind === blank.kind;
    put(messages, id, empty ? undefined : next);
  }
  /**
   * Sends it, unless one is on its way, also from a panel that was closed since. What is typed
   * meanwhile stays for the next one. It says whether it was saved, or nothing if it wasn't sent.
   */
  async function send(save: (message: Message) => Promise<boolean>) {
    if (messageAt(id)?.sending) return undefined;
    const { kind, text, source } = message;
    const sent = { kind, text, source };
    put<Kept>(messages, id, { ...sent, title, sending: sent });
    let saved = false;
    try {
      saved = await save(sent);
    } finally {
      const { sending: _, ...now } = messageAt(id) ?? { ...blank, title };
      put<Kept>(messages, id, now);
      if (saved)
        write({
          text: typedOn(now.text, text),
          source: now.source === source ? "" : now.source,
        });
    }
    return saved;
  }
  return { ...message, sending: !!sending, write, send };
}
/** The project they are making of it, until it is one or they cancel. */
export function useStart(id: string) {
  const [all] = useKept<ByIdea<Start>>(starts, none);
  return [all[id], (start: Start | undefined) => put(starts, id, start)] as const;
}
const changed = ({ proposal, start, template }: Start) =>
  template !== "" || JSON.stringify(proposal) !== JSON.stringify(start);
/** What of the owner's about ideas only this window knows, each by the title of its idea. */
export type Typed = { what: "message" | "project"; title: string };
export const typedIdeas = (): Typed[] => [
  ...Object.values(keptAs<ByIdea<Kept>>(messages, none))
    .filter(unsent)
    .map(({ title }) => ({ what: "message" as const, title })),
  ...Object.values(keptAs<ByIdea<Start>>(starts, none))
    .filter(changed)
    .map(({ start }) => ({ what: "project" as const, title: start.title })),
];
/** The one question before Hub ends, about all of it. */
export function endWords(typed: readonly Typed[]) {
  const about = (of: Typed["what"]) =>
    typed.flatMap(({ what, title }) => (what === of ? title : []));
  const named = (titles: string[]) => listed(titles.map((title) => quoted(title, 60)));
  const [sends, makes] = [about("message"), about("project")];
  const [oneSent, oneMade] = [sends.length === 1, makes.length === 1];
  const lost = [
    ...(sends.length ? [`sending your ${oneSent ? "message" : "messages"}`] : []),
    ...(makes.length ? [`creating the ${oneMade ? "project" : "projects"}`] : []),
  ];
  const did = [
    ...(sends.length ? [`What you wrote about ${named(sends)} hasn't been sent.`] : []),
    ...(makes.length
      ? [
          `The changes you made to turn ${named(makes)} into ${oneMade ? "a project" : "projects"} aren't saved.`,
        ]
      : []),
  ];
  const ideas = new Set(typed.map(({ title }) => title)).size;
  const saved = ideas === 1 ? "The idea itself is" : "The ideas themselves are";
  return {
    text: `Close Hub without ${lost.join(" or ")}?`,
    more: [
      `${did.join(" ")} You'll lose that if you close Hub now. ${saved} saved, with all the messages already in ${ideas === 1 ? "it" : "them"}.`,
    ],
  };
}
/** What of the owner's isn't saved about an idea, in a line for its card. */
export function useUnsaved(id: string) {
  const [all] = useKept<ByIdea<Kept>>(messages, none);
  const [start] = useStart(id);
  const message = all[id];
  if (message && unsent(message)) return "Message not sent yet";
  return start && changed(start) ? "Project not created yet" : undefined;
}
