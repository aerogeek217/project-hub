import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import { type AnswerInput, cleaned, type Draft } from "./answers";
import { checkText, sentBy } from "./checks";
import { standsOn } from "./issueTalk";
import { isPlan } from "./plans";
import { questionsIn } from "./questions";
import { openOn, optionTitle, quoted, type Request, requests } from "./requests";
import { waitsFor } from "./topics";

/**
 * What an agent asks the owner about work they are about to approve (B144, W26), so that no
 * approval goes past a question they didn't see. There are three kinds. One the agent asked
 * properly is a request of its own on the same work. Another stands in the messages on the issue
 * (B150). The last stands somewhere in what the agent wrote, and gets a field of its own, whose
 * text goes along with the answer.
 */

/** The questions in the text of one check or plan, and who wrote them. */
export type TextAsk = { request: string; who: string; questions: string[] };
/**
 * What an agent asks in a check or a plan of its own. How to test it and what to see are left out,
 * since those ask the owner to look, and not to answer.
 */
export function askedIn(p: Project, r: Request): string[] {
  const d = r.raise.decide;
  if (d) return questionsIn(d.question, d.why);
  const { changed, remaining } = checkText(p, r);
  return questionsIn(changed, remaining);
}
/** Those in the text of one check or plan, each with who wrote it: the one who sent it, or a coordinator who passed it on. */
export function textAsks(p: Project, r: Request): TextAsk[] {
  const own = askedIn(p, r);
  const { reviewed } = isPlan(r) ? {} : checkText(p, r);
  const theirs =
    reviewed && reviewed.by !== "you"
      ? questionsIn(reviewed.note).filter((one) => !own.includes(one))
      : [];
  return [
    { request: r.id, who: sentBy(p, r) ?? r.by.agent ?? "The agent", questions: own },
    { request: r.id, who: reviewed?.by ?? "", questions: theirs },
  ].filter(({ questions }) => questions.length > 0);
}
/** A question to the owner in the messages on an issue. */
export type TalkAsk = { topic: string; item: string; who: string; text: string };
export type OwnerAsks = {
  /** Those of their own that are still open on the work, the first one asked first. */
  open: Request[];
  /** Those in the messages on the issue, oldest first, when there are any. */
  talk?: TalkAsk[];
  inText: TextAsk[];
};
/**
 * What the owner has to answer before they approve what these requests ask for, or some `work`
 * that no request asks about. `given` is whether they answered one in this window, which may not
 * be saved yet. `waiting` is what waits for them in messages.
 */
export function ownerAsks(
  p: Project,
  about: readonly Request[],
  given: (request: string) => boolean = () => false,
  work: readonly string[] = [],
  waiting: DiscussionsWaiting = [],
): OwnerAsks {
  const all = [...new Set([...about.map((r) => r.on), ...work])];
  // What is written about an agent's own step is on the issue above it.
  const on = new Set(all.map((id) => standsOn(p, id)?.id));
  const talk = waiting.flatMap((w): TalkAsk[] =>
    w.projectId === p.id && w.item && on.has(w.item) && waitsFor(w) === "asks"
      ? [{ topic: w.discussion, item: w.item, who: w.who, text: w.line }]
      : [],
  );
  const open = all
    .flatMap((on) => openOn(p, on))
    .filter((r) => r.kind === "decide" && !isPlan(r) && !given(r.id));
  return { open, ...(talk.length ? { talk } : {}), inText: about.flatMap((r) => textAsks(p, r)) };
}

/** The questions in the text, which a draft keeps beside the answer to them. */
export const textsAsked = ({ inText }: OwnerAsks) => inText.flatMap(({ questions }) => questions);
/** Whether what the owner wrote or ticked was for every question that is asked now. */
export const isFor = (asked: OwnerAsks, { replyTo = [] }: Draft) =>
  textsAsked(asked).every((one) => replyTo.includes(one));
/**
 * What keeps the owner from approving: a question of its own, one in the text without an answer, or
 * a new one in the text since they wrote theirs.
 */
export type Left = "open" | "text" | "new";
export function stillAsked(asked: OwnerAsks, draft: Draft): Left | undefined {
  if (asked.open.length || asked.talk?.length) return "open";
  if (!asked.inText.length) return undefined;
  const said = !!cleaned(draft.reply ?? "");
  if (isFor(asked, draft)) return draft.noReply || said ? undefined : "text";
  return said ? "new" : "text";
}
/** That, beside the button that waits for it. */
export const askedWords = (asked: OwnerAsks, left: Left, { replyTo = [] }: Draft = {}) => {
  const [one] = asked.open;
  const fresh = asked.inText.find(({ questions }) => questions.some((q) => !replyTo.includes(q)));
  const who =
    left === "open"
      ? (one?.by.agent ?? asked.talk?.[0]?.who ?? "An agent")
      : ((left === "new" ? fresh : asked.inText[0])?.who ?? "");
  return {
    text: {
      open: `${who} asked you something about this. Answer that first, and then you can approve it.`,
      text: `${who} asks you something here. Write an answer first, and then you can approve it.`,
      new: `${who} asks something else since you wrote your answer. Look at that first, and then you can approve it.`,
    }[left],
    names: [who],
  };
};

/**
 * The owner's answer to a question in the text, or nothing where there is none, or it isn't asked
 * any more. One they wrote for other questions says which, for whoever reads it with a no.
 */
export function replyIn(asked: OwnerAsks, draft: Draft) {
  const said = asked.inText.length && !draft.noReply ? cleaned(draft.reply ?? "") : "";
  const before = (draft.replyTo ?? []).filter((one) => !textsAsked(asked).includes(one));
  if (!said || !before.length || isFor(asked, draft)) return said;
  return `${said} (I wrote this about: ${before.join(" ")})`;
}
/** What an agent reads: the words of an answer, and what they said to its question. */
const answerLine = "Answer to your question: ";
export const withReply = (note: string, reply: string) =>
  note && reply ? `${note}\n\n${answerLine}${reply}` : note || reply;
/** Whether the words of a no have an answer in them as well. */
export const hasReply = (note: string) => note.includes(`\n\n${answerLine}`);
/** An answer with the reply in it. A yes has no other words, and a no has them first. */
export function replied<A extends AnswerInput>(action: A, reply: string): A {
  if (!reply) return action;
  return { ...action, note: withReply("note" in action ? (action.note ?? "") : "", reply) };
}

/**
 * What the owner answered to questions on this work since it was sent, one line each, so that they
 * see what they picked beside what they approve. `now` are answers that aren't saved yet.
 */
export function answeredLines(
  p: Project,
  about: Request,
  now: (request: string) => Extract<AnswerInput, { type: "answer" }> | undefined = () => undefined,
): { id: string; question: string; answer: string }[] {
  return [...requests(p).values()].flatMap((r) => {
    const d = r.raise.decide;
    if (r.on !== about.on || !d || isPlan(r)) return [];
    const s = r.resolution;
    const said = s ? (s.revision > about.revision && !s.by.agent ? s : undefined) : now(r.id);
    if (!said || (said.outcome !== "answered" && said.outcome !== "dismissed")) return [];
    const picked = said.choice === undefined ? "" : optionTitle(d.options, said.choice);
    const words = [picked, said.note].filter(Boolean).join(": ");
    return [
      {
        id: r.id,
        question: quoted(d.question),
        answer: said.outcome === "dismissed" ? "dismissed" : words,
      },
    ];
  });
}
