import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { discussionLimits } from "../../packages/contracts/discussions";
import {
  type Discussion,
  type Message,
  type Resolution,
  readDiscussion,
  reopeningsIn,
  wroteSince,
} from "../../packages/core/discussions";
import { quoted } from "../../packages/core/requests";
import { nameList } from "../../packages/core/runningWork";
import { toAgents, toOwner } from "../../packages/core/toOwner";
import { nameIn, newIn, topicIn, type Waiting, writtenIn } from "../../packages/core/topics";
import { asksIn, replyNext } from "../../packages/core/whatNext";
import { InBar } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { discuss } from "./catalog";
import { moreWords, type Refused, refusals, text, typedText, WriteForm } from "./DiscussionForm";
import { Name, Title, useIsHere } from "./InboxPanes";
import { cameOf, everyone, readNow, useOwnReply, writerOf } from "./ownReply";
import { firstClick } from "./press";
import { PlainText, Section } from "./Requests";
import { outcomeName } from "./TopicForms";
import { Marks, whomWords } from "./TopicSaid";
import { agoFrom } from "./time";
import { useSight } from "./useSight";
import type { Topics } from "./useTopics";
import { NextStep } from "./WhatNext";

/**
 * What a reply goes by: all that was there when it opened, and what came since once its end was in
 * sight. What counts as read is another thing, which `useSight` tells message by message.
 */
function useReadTo(thread: Discussion | null | undefined) {
  const revision = thread?.revision;
  const end = useRef<HTMLElement>(null);
  const [to, setTo] = useState<number>();
  const opened = useRef<number>(undefined);
  opened.current ??= revision;
  const first = opened.current;
  useEffect(() => {
    if (!revision) return;
    let shown = revision === first;
    const seen = () => {
      if (!shown || document.visibilityState !== "visible" || !document.hasFocus()) return;
      setTo(revision);
    };
    const watch = new IntersectionObserver((all) => {
      shown ||= all.some((one) => one.isIntersecting);
      seen();
    });
    if (end.current) watch.observe(end.current);
    seen();
    window.addEventListener("focus", seen);
    return () => {
      watch.disconnect();
      window.removeEventListener("focus", seen);
    };
  }, [revision, first]);
  return { end, opened: first, to: to ?? first, setTo };
}

/**
 * Marks as read what was in sight here, and nothing that is folded away (B148). `last` is what the
 * row is about when it goes once that is read. It is told only as the owner goes on from here, or
 * the row would go away while they read it.
 */
function useReads(
  scroll: RefObject<HTMLElement | null>,
  { projectId, discussion }: Waiting,
  at: ReturnType<typeof writtenIn>,
  last: string | undefined,
  shows: (id: string) => boolean,
) {
  const latest = useRef({ revision: 0, last });
  latest.current = { revision: at?.written.d.revision ?? 0, last };
  const waits = useRef(false);
  const read = async (entries: readonly string[]) => {
    const { revision } = latest.current;
    if (!window.portfolio?.discuss || !entries.length) return true;
    const seen = { type: "seen" as const, projectId, discussion, revision };
    return (await discuss({ ...seen, entries: [...entries] })).ok;
  };
  /** Marks the last one too, and says whether that was kept. */
  const goesOn = useRef<() => Promise<boolean>>(undefined);
  goesOn.current = async () => {
    waits.current = false;
    return read(last ? [last] : []).catch(() => false);
  };
  useSight(
    scroll,
    at?.written,
    at?.seen,
    (entries) => {
      if (last && entries.includes(last)) waits.current = true;
      return read(entries.filter((one) => one !== last));
    },
    (id) => (shows(id) ? id : undefined),
  );
  useEffect(
    () => () => {
      if (waits.current) void goesOn.current?.();
    },
    [],
  );
  return async () => !!(await goesOn.current?.());
}

/**
 * What an agent asked the owner or answered them, with what was said since and a reply. What is
 * added while it is open comes in below at once, and a reply to what was there before waits until
 * the owner has seen that (B141).
 */
export function MessageOpen({
  waiting,
  topics,
  now,
  open,
  done,
  stays,
}: {
  waiting: Waiting;
  /** What was said in every project, as it is now. */
  topics: Topics;
  now: number;
  /** To the discussion on its own page. */
  open: () => void;
  /** It was answered. */
  done: (text: string) => void;
  /** It was sent and answered nothing, so this stays in the list. */
  stays: (text: string) => void;
}) {
  const answersDesk = useAnswerDesk();
  const here = useIsHere();
  const { projectId, discussion: id, message, event, who } = waiting;
  // As it stands on its issue, where it is put to whoever has that (B150).
  const found =
    topics.rows.find((row) => row.id === id)?.d ??
    topicIn(topics.talks ?? new Map(), projectId, id);
  // The list can be a moment ahead of the topics.
  const whole =
    found &&
    [...found.messages, ...found.resolutions, ...reopeningsIn(found)].some((x) => x.id === message)
      ? found
      : undefined;
  const thread = whole ?? (topics.failed ? null : undefined);
  const { end, opened = 0, to = 0, setTo } = useReadTo(thread);
  /** What closed a question of theirs, when that is what the row is about. */
  const closed = thread?.resolutions.find((r) => r.id === message);
  /** What took that back, with the answer it had until then. */
  const undone = thread?.resolutions.find(
    (r) => r.ended?.how === "reopened" && r.ended.id === message,
  );
  /** When the row is about either, where it stands among the messages. */
  const stands = closed ?? undone?.ended;
  const asks = asksIn(event);
  // The same reply as on the issue and in Messages, whichever they began it in (B150).
  const own = useOwnReply(thread ?? undefined, id, asks, {
    ...{ here: ["inbox"] as const, about: message, read: to },
  });
  const { begun, setBegun } = own;
  const says = asks && own.answers ? "Answer" : "Reply";
  /** Whether what they have begun is for this one, and otherwise whom it is for (B150). */
  const forThis = own.isFor(message);
  const whom = forThis ? who : own.aimed && writerOf(own.aimed);
  const [error, setError] = useState("");
  const from = begun?.revision ?? to;
  const news = thread ? wroteSince(thread, from).messages : [];
  const list = useRef<HTMLOListElement>(null);
  /** A message to bring into sight, once it is there. */
  const [aim, setAim] = useState<{ message: string }>();
  useEffect(() => {
    if (!aim) return;
    // Once what is said of it is drawn as well, which takes some of the room.
    const frame = requestAnimationFrame(() => {
      const at = list.current?.querySelector(`[data-message="${CSS.escape(aim.message)}"]`);
      at?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [aim]);
  /** The owner has it before them now, so what they send next goes by it. */
  const caughtUp = (d: Discussion, first: Message | undefined) => {
    if (begun) setBegun(readNow(d));
    setTo(d.revision);
    if (first) setAim({ message: first.id });
  };
  /** Why a reply waits: something came that they haven't read. */
  const waits = (d: Discussion): Refused | undefined => {
    const { messages, outcome } = wroteSince(d, from);
    if (!messages.length && !outcome) return undefined;
    caughtUp(d, messages[0]);
    return {
      reason: "changed",
      why: moreWords(
        messages.map((m) => nameIn(m.by)),
        says,
      ),
    };
  };
  // A reply that others can read is written where Hub says who they are.
  const wide = !!thread && (thread.shares.some((s) => !s.ended) || !!thread.guest);
  const messages = thread?.messages ?? [];
  const at = stands
    ? messages.filter((m) => m.revision < stands.revision).length
    : Math.max(
        messages.findIndex((m) => m.id === message),
        0,
      );
  const earlier = messages.slice(0, at);
  /** Whether the earlier ones are unfolded. */
  const [early, setEarly] = useState(false);
  const written = thread ? writtenIn(topics.talks ?? new Map(), id) : undefined;
  const scroll = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    scroll.current = list.current?.closest<HTMLElement>(".ip-scroll") ?? null;
  });
  const goOn = useReads(
    ...[scroll, waiting, written, stands?.id],
    (one) => early || !earlier.some((m) => m.id === one),
  );
  /** Folded, they aren't read. So it says when one of them is for the owner. */
  const missed = written
    ? newIn(written.written, written.seen).filter(
        (one) => earlier.some((m) => m.id === one) && toOwner(written.written.d).has(one),
      ).length
    : 0;
  const [theirs, others] = thread ? [toOwner(thread), toAgents(thread)] : [];
  const said = (m: Message) => (
    <li
      key={m.id}
      data-entry={m.id}
      data-message={m.id}
      data-own={m.by.kind === "Owner" || undefined}
      data-yours={theirs?.has(m.id) || undefined}
    >
      <p className="talk-by">
        <small>
          <bdi>{nameIn(m.by)}</bdi>, {agoFrom(Date.parse(m.at), now)}
        </small>
        <Marks yours={!!theirs?.has(m.id)} whom={whomWords(others?.get(m.id))} />
        {m.revision > opened && m.by.kind !== "Owner" && <em>New</em>}
      </p>
      <PlainText own={m.by.kind === "Owner"} text={m.body} />
      {m === messages.at(-1) && <i ref={end} aria-hidden="true" />}
    </li>
  );
  const outcome = (r: Resolution, d: Discussion) => (
    <li data-entry={r.id} data-message={r.id}>
      <small>
        {outcomeName(d)} by <bdi>{nameIn(r.by)}</bdi>, {agoFrom(Date.parse(r.at), now)}
      </small>
      <PlainText own={r.by.kind === "Owner"} text={r.text} />
      <PlainText own={r.by.kind === "Owner"} text={`Why: ${r.rationale}`} />
      {at === messages.length && <i ref={end} aria-hidden="true" />}
    </li>
  );
  const reopening = ({ text, ended }: Resolution, d: Discussion) =>
    ended && (
      <li data-entry={ended.id} data-message={ended.id}>
        <small>
          Reopened by <bdi>{nameIn(ended.by)}</bdi>, {agoFrom(Date.parse(ended.at), now)}
        </small>
        <PlainText own={ended.by.kind === "Owner"} text={ended.reason ?? ""} />
        <PlainText text={`Previous ${outcomeName(d).toLowerCase()}: ${text}`} />
        {at === messages.length && <i ref={end} aria-hidden="true" />}
      </li>
    );
  const write = async (requestId: string, action: Reply): Promise<Refused | undefined> => {
    const result = await discuss({
      type: "write",
      command: { requestId, projectId, discussion: id, action },
    });
    if (result.ok) return undefined;
    // Something came that isn't in this window yet, and they read it before they send it again.
    if (result.reason === "changed") {
      const read = await topics.readOne(projectId);
      const entries = read?.discussions.find(([first]) => first?.id === id);
      const news = entries && waits(readDiscussion(entries));
      if (news) return news;
    }
    const why = result.why ?? refusals[result.reason] ?? refusals.storage;
    // The pane is gone with what it would say.
    if (!here.current) answersDesk.tell({ about: waiting.subject, text: why, projectId });
    return { reason: result.reason, why };
  };
  const field = useRef<HTMLTextAreaElement>(null);
  const button = (
    <button type="button" className="soft" onClick={open}>
      {waiting.item ? "Open the issue" : "Open the topic"}
    </button>
  );
  return (
    <>
      <Title>
        <Name text={waiting.subject} />
      </Title>
      {!thread && (
        <>
          <PlainText text={waiting.line} />
          <p className="ip-dim" role="status">
            {thread === null
              ? "Hub couldn't load the whole topic. Open it to try again."
              : "Loading the messages…"}
          </p>
        </>
      )}
      {at > 0 && (
        <details className="ip-earlier" onToggle={(e) => setEarly(e.currentTarget.open)}>
          <summary>
            {at} earlier {at === 1 ? "message" : "messages"}
            {missed > 0 && <b>, {missed} new for you</b>}
          </summary>
          <ol className="ip-messages">{earlier.map(said)}</ol>
        </details>
      )}
      {thread && (
        <ol className="ip-messages" aria-label="Messages" ref={list}>
          {closed && outcome(closed, thread)}
          {undone && reopening(undone, thread)}
          {messages.slice(at).map(said)}
        </ol>
      )}
      <InBar>
        {!thread || wide ? (
          <div className="req-form">
            {own.has && (
              <Section title="Your reply, not sent yet">
                <PlainText text={typedText(own.name)} />
              </Section>
            )}
            {wide && (
              <p className="hint">
                Other projects can read this too, so open the {waiting.item ? "issue" : "topic"} to{" "}
                {own.has ? "send your reply. You'll find it there." : "reply."}
              </p>
            )}
            <div className="actions">{button}</div>
          </div>
        ) : (
          <>
            <WriteForm
              label="Reply"
              button={says}
              draft={own.name}
              typed={own.typed}
              save={async (data, requestId) => {
                const stop = own.waits(requestId, says);
                if (stop) {
                  caughtUp(thread, stop.first);
                  return stop.why;
                }
                const { seen, to } = own.goesBy(requestId);
                const refused = own.settled(
                  await write(requestId, {
                    ...{ type: "reply", seen, to, body: text(data, "body") },
                    ...(says === "Answer" ? { answer: true } : {}),
                  }),
                );
                if (refused) return refused;
                const reply = { about: own.aim, answers: says === "Answer" };
                const came = cameOf({ asks, message, who }, { ...reply, whom: whom ?? everyone });
                if (came.waits) stays(came.text);
                else {
                  void goOn();
                  done(came.text);
                }
                return undefined;
              }}
            >
              {/* Hub says it aloud, so it is there before it has anything to say. */}
              <p className="ip-since" role="status">
                {news.length > 0 && (
                  <>
                    <bdi>{nameList([...new Set(news.map((m) => nameIn(m.by)))], 2)}</bdi> wrote more
                    {begun && " while you were writing"}.{" "}
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => {
                        caughtUp(thread, news[0]);
                        field.current?.focus({ preventScroll: true });
                      }}
                    >
                      Show it
                    </button>
                  </>
                )}
              </p>
              {!forThis && (
                <p className="ip-since">
                  You started this as a reply to{" "}
                  {own.aimed ? (
                    <>
                      <bdi>{whom}</bdi>: <bdi>{quoted(own.aimed.text, 80)}</bdi>
                    </>
                  ) : (
                    `${everyone}.`
                  )}{" "}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      own.setTo(message);
                      own.setAnswers(asks);
                      field.current?.focus({ preventScroll: true });
                    }}
                  >
                    {who === whom ? (
                      "Reply here"
                    ) : (
                      <>
                        Reply to <bdi>{who}</bdi>
                      </>
                    )}
                  </button>
                </p>
              )}
              <label className="req-field">
                <span>
                  Reply to <bdi>{whom ?? everyone}</bdi>
                </span>
                <textarea
                  ref={field}
                  data-answer
                  name="body"
                  rows={2}
                  required
                  maxLength={discussionLimits.body}
                />
              </label>
              <NextStep next={replyNext({ who: whom })} />
              {asks && (
                <label className="ip-check">
                  <input
                    type="checkbox"
                    checked={own.answers}
                    onChange={(e) => own.setAnswers(e.target.checked)}
                  />
                  This answers the question
                </label>
              )}
            </WriteForm>
            <div className="actions ip-beside">
              {!asks && (
                <button
                  type="button"
                  className="soft"
                  data-refuse="focus"
                  onClick={firstClick(() => {
                    const seen = () => done(`Marked ${quoted(waiting.subject)} as read.`);
                    if (stands)
                      void goOn().then((kept) => (kept ? seen() : setError(refusals.storage)));
                    else
                      void write(crypto.randomUUID(), { type: "acknowledge", message }).then(
                        (refused) => (refused ? setError(refused.why) : seen()),
                      );
                  })}
                >
                  Mark as read
                </button>
              )}
              {button}
            </div>
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </InBar>
    </>
  );
}
type Reply = Extract<Parameters<typeof discuss>[0], { type: "write" }>["command"]["action"];
