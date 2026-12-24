import type { Project } from "../contracts";
import { type AnswerInput, cleaned, type Draft } from "./answers";
import { checkText, sentBy } from "./checks";
import { isPlan } from "./plans";
import { questionsIn } from "./questions";
import { openOn, optionTitle, quoted, type Request, requests } from "./requests";

/**
 * What an agent asks the owner about work they are about to approve (B144, W26), so that no
 * approval goes past a question they didn't see. There are two kinds. One the agent asked
 * properly is a request of its own on the same work. The other stands somewhere in what the
 * agent wrote, and gets a field of its own, whose text goes along with the answer.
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
export type OwnerAsks = {
  /** Those of their own that are still open on the work, the first one asked first. */
  open: Request[];
  inText: TextAsk[];
};
/**
 * What the owner has to answer before they approve what these requests ask for. `given` is
 * whether they answered one in this window, which may not be saved yet.
 */
export function ownerAsks(
  p: Project,
  about: readonly Request[],
  given: (request: string) => boolean = () => false,
): OwnerAsks {
  const work = new Set(about.map((r) => r.on));
  const open = [...work]
    .flatMap((on) => openOn(p, on))
    .filter((r) => r.kind === "decide" && !isPlan(r) && !given(r.id));
  const inText = about.flatMap((r): TextAsk[] => {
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
  });
  return { open, inText };
}

/** What keeps the owner from approving: a question of its own, or one in the text without an answer. */
export function stillAsked({ open, inText }: OwnerAsks, draft: Draft): "open" | "text" | undefined {
  if (open.length) return "open";
  if (inText.length && !draft.noReply && !cleaned(draft.reply ?? "")) return "text";
  return undefined;
}
/** That, beside the button that waits for it. */
export const askedWords = (asked: OwnerAsks, left: "open" | "text") => {
  const [one] = asked.open;
  const who = left === "open" ? (one?.by.agent ?? "An agent") : (asked.inText[0]?.who ?? "");
  return {
    text:
      left === "open"
        ? `${who} asked you something about this. Answer that first, and then you can approve it.`
        : `${who} asks you something here. Write an answer first, and then you can approve it.`,
    names: [who],
  };
};

/** The owner's answer to a question in the text, or nothing where there is none, or it isn't asked any more. */
export const replyIn = ({ inText }: OwnerAsks, draft: Draft) =>
  inText.length && !draft.noReply ? cleaned(draft.reply ?? "") : "";
/** What an agent reads: the words of an answer, and what they said to its question. */
export const withReply = (note: string, reply: string) =>
  note && reply ? `${note}\n\nAnswer to your question: ${reply}` : note || reply;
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
