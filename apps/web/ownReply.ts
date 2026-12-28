import type { Voice } from "../../packages/contracts/discussions";
import {
  type Discussion,
  fold,
  type Message,
  reopeningsIn,
  sharedWith,
  wroteSince,
} from "../../packages/core/discussions";
import { nameIn } from "../../packages/core/topics";
import {
  isKept,
  isUnsure,
  keptAs,
  moreWords,
  type Refused,
  refusals,
  useKept,
  useTyped,
  useTypedNames,
} from "./DiscussionForm";
import type { HasRead } from "./TopicForms";

/*
 * What the owner has written to a topic and not sent. It is one reply wherever the topic shows: on
 * its issue, in Messages and in the Inbox. So it is still there when an agent moves the topic or
 * the issue is merged, and what goes with it is kept with it from its first letter: what they had
 * read, whom it is for and where they wrote it (B150).
 */

/** The name it is kept under. What goes with it is under names that begin with this one. */
export const replyIn = (topic: string) => `${topic}:reply`;
/** The places where the owner writes one: on an issue by its ID, in Messages or in the Inbox. */
export const onIssue = (item: string) => `item:${item}`;
export type Place = ReturnType<typeof onIssue> | "messages" | "inbox";
const wroteAt = (form: string) => keptAs<readonly string[]>(`${form}:at`, []);
/** The topics with a reply that the owner wrote in this place and never sent. */
export function useTypedAt(place: Place): ReadonlySet<string> {
  const forms = useTypedNames(
    (form) => form.endsWith(replyIn("")) && wroteAt(form).includes(place),
  );
  return new Set(forms.map((form) => form.slice(0, -replyIn("").length)));
}
/** What a reply can be for: a message, how the topic ended, or why it was opened again. */
export type Aimed = { id: string; by: Voice; text: string };
const aimedIn = (d: Discussion): Aimed[] => [
  ...d.messages.map(({ id, by, body }) => ({ id, by, text: body })),
  ...d.resolutions.map(({ id, by, text }) => ({ id, by, text })),
  ...reopeningsIn(d).map(({ id, by, reason }) => ({ id, by, text: reason })),
];
export const writerOf = ({ by }: Pick<Aimed, "by">) =>
  by.kind === "Owner" ? "your own message" : nameIn(by);
/** All of a topic that is there to read now, and who reads what is written in it. */
export const readNow = (d: Discussion): HasRead => ({
  revision: d.revision,
  outcome: d.resolution?.id ?? null,
  readers: sharedWith(d).map((s) => `${s.project}/${fold(s.name ?? "")}`),
});
/** Whom a reply is for that names no message. */
export const everyone = "everyone in this topic";
/**
 * What the Inbox says once a reply was sent from one of its rows, which is about `message` by `who`,
 * and whether the row stays: one for another message leaves this one waiting (B150).
 */
export function cameOf(
  { asks, message, who }: { asks: boolean; message: string; who: string },
  { about, whom, answers }: { about: string; whom: string; answers: boolean },
): { text: string; waits: boolean } {
  const replied = `You replied to ${about === message ? who : whom}.`;
  if (asks && !answers)
    return { text: `${replied} The question is still waiting for your answer.`, waits: true };
  if (about !== message && !answers)
    return { text: `${replied} The message from ${who} is still waiting for you.`, waits: true };
  return { text: replied, waits: false };
}
/** What a reply was first sent with, so that sending it again is the same write. */
type Sent = { requestId: string; seen: number; to: string | null };

/**
 * The owner's reply to a topic, as they write it `here`. `asksYou` is whether its question is theirs
 * to answer, `read` how far they have read it where that isn't all of it, and `about` what this
 * place has them reply to. An issue that is open in the Inbox is in both places (B181). Once there is
 * a letter of it, whom it is for changes only by their hand.
 */
export function useOwnReply(
  d: Discussion | undefined,
  id: string,
  asksYou: boolean,
  { here, about, read }: { here: readonly Place[]; about?: string; read?: number },
) {
  const name = replyIn(id);
  const has = useTyped([name]).has(name);
  const [chosen, setAnswers] = useKept<boolean | undefined>(`${name}:answers`, undefined);
  const [begun, setBegun] = useKept<HasRead | undefined>(`${name}:read`, undefined);
  /** What it is for, or null for the topic as a whole. */
  const [toId, setTo] = useKept<string | null | undefined>(`${name}:to`, undefined);
  const [places, setPlaces] = useKept<readonly Place[] | undefined>(`${name}:at`, undefined);
  const [sent, setSent] = useKept<Sent | undefined>(`${name}:sent`, undefined);
  const now = (): HasRead | undefined =>
    d && { ...readNow(d), ...(read === undefined ? {} : { revision: read }) };
  const answers = chosen ?? asksYou;
  const aim = (!has && about !== undefined ? about : toId) ?? id;
  const all = d ? aimedIn(d) : [];
  const to = all.find((one) => one.id === aim);
  const others = all.some(({ by }) => by.kind === "Agent" && to && nameIn(by) !== nameIn(to.by));
  return {
    name,
    /** There is something of it that wasn't sent. */
    has,
    /** Whether it answers the question, by their tick or by whom that was put to. */
    answers,
    setAnswers,
    /** What they had read when they began to write. */
    begun,
    setBegun,
    /**
     * What it is for, for whoever writes it to see. The opening message is the topic as a whole, and
     * so it is only named where that was chosen and someone else wrote there too.
     */
    to: aim !== id || (toId === id && others) ? to : undefined,
    /** The same, also where it's plain. With nothing it was never for one of them. */
    aimed: toId === null && aim === id ? undefined : to,
    /** The ID of that, or the topic's own for all of it. */
    aim,
    /** Whether it is for this message, or for the topic as a whole when that is what opened it. */
    isFor: (message: string) => aim === message,
    /** For a message, or with nothing for the topic as a whole. */
    setTo: (message: string | undefined) => setTo(message ?? null),
    /** To call as they type: what they see now is what it's for, whatever comes. */
    typed() {
      if (!isKept(`${name}:read`)) setBegun(now());
      if (!isKept(`${name}:answers`)) setAnswers(answers);
      if (!has || !isKept(`${name}:to`))
        setTo(about !== undefined && !has ? about : (toId ?? null));
      const more = here.filter((one) => !places?.includes(one));
      if (more.length) setPlaces([...(places ?? []), ...more]);
    },
    /** Why it can't go out yet, since there is something they haven't read or someone new reads it. */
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
    /** What it goes out with, the same each time it is sent. Only a message can be replied to. */
    goesBy(requestId: string): Sent {
      const message = aim !== id && d?.messages.some((m) => m.id === aim) ? aim : null;
      const first =
        sent?.requestId === requestId ? sent : { requestId, seen: d?.revision ?? 1, to: message };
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
