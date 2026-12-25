import {
  type Discussion,
  fold,
  type Message,
  sharedWith,
  wroteSince,
} from "../../packages/core/discussions";
import { nameIn } from "../../packages/core/topics";
import { isKept, isUnsure, moreWords, type Refused, refusals, useKept } from "./DiscussionForm";
import type { HasRead } from "./TopicForms";

/*
 * What the owner has written to a topic and not sent. It is one reply wherever the topic shows: on
 * its issue, in Messages and in the Inbox. So it is still there when an agent moves the topic or
 * the issue is merged, and what they had read as they began goes with it (B150).
 */

/** The name it is kept under. What goes with it is under names that begin with this one. */
export const replyIn = (topic: string) => `${topic}:reply`;
/** All of a topic that is there to read now, and who reads what is written in it. */
export const readNow = (d: Discussion): HasRead => ({
  revision: d.revision,
  outcome: d.resolution?.id ?? null,
  readers: sharedWith(d).map((s) => `${s.project}/${fold(s.name ?? "")}`),
});
/** What a reply was first sent with, so that sending it again is the same write. */
type Sent = { requestId: string; seen: number; to: string | null };

/**
 * The owner's reply to a topic. `asksYou` is whether its question is theirs to answer, and `read`
 * how far they have read it where that isn't all of it.
 */
export function useOwnReply(
  d: Discussion | undefined,
  id: string,
  asksYou: boolean,
  read?: number,
) {
  const name = replyIn(id);
  const [chosen, setAnswers] = useKept<boolean | undefined>(`${name}:answers`, undefined);
  const [begun, setBegun] = useKept<HasRead | undefined>(`${name}:read`, undefined);
  const [toId, setTo] = useKept<string | undefined>(`${name}:to`, undefined);
  const [sent, setSent] = useKept<Sent | undefined>(`${name}:sent`, undefined);
  const now = (): HasRead | undefined =>
    d && { ...readNow(d), ...(read === undefined ? {} : { revision: read }) };
  const answers = chosen ?? asksYou;
  return {
    name,
    /** Whether it answers the question, by their tick or by whom that was put to. */
    answers,
    setAnswers,
    /** What they had read when they began to write. */
    begun,
    setBegun,
    /** The message it replies to, or undefined for the topic as a whole. */
    to: d?.messages.find((m) => m.id === toId && m.id !== d.id),
    setTo,
    /** To call as they type: what they see now is what it's for, whatever comes. */
    typed() {
      if (!isKept(`${name}:read`)) setBegun(now());
      if (!isKept(`${name}:answers`)) setAnswers(answers);
    },
    /** Why it can't go out yet, since there is something they haven't read or somebody new reads it. */
    waits(
      requestId: string,
      button: string,
    ): { why: Refused; first?: Message | undefined } | undefined {
      const from = begun ?? now();
      if (!d || !from) return undefined;
      if (readNow(d).readers.some((who) => !from.readers.includes(who)))
        return { why: { reason: "audience", why: refusals.audience ?? "" } };
      if (sent?.requestId === requestId) return undefined;
      const { messages, outcome } = wroteSince(d, from.revision);
      if (!messages.length && !outcome) return undefined;
      const names = messages.map((m) => nameIn(m.by));
      return { why: { reason: "changed", why: moreWords(names, button) }, first: messages[0] };
    },
    /** What it goes out with, the same each time it is sent. */
    goesBy(requestId: string, to: string | null): Sent {
      const first =
        sent?.requestId === requestId ? sent : { requestId, seen: d?.revision ?? 1, to };
      setSent(first);
      return first;
    },
    /** Without an answer from Hub it may have been saved, so it stays as it was sent. */
    settled(refused: Refused | undefined) {
      if (!refused || !isUnsure(refused)) setSent(undefined);
      return refused;
    },
  };
}
