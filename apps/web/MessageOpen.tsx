import { useEffect, useRef, useState } from "react";
import { discussionLimits } from "../../packages/contracts/discussions";
import {
  type Discussion,
  type Message,
  readDiscussion,
  wroteSince,
} from "../../packages/core/discussions";
import { quoted } from "../../packages/core/requests";
import { nameList } from "../../packages/core/runningWork";
import { nameIn, topicIn, type Waiting } from "../../packages/core/topics";
import { asksIn, replyNext } from "../../packages/core/whatNext";
import { InBar } from "./AnswerForm";
import { useAnswerDesk } from "./Answers";
import { discuss } from "./catalog";
import {
  isKept,
  moreWords,
  type Refused,
  refusals,
  text,
  useKept,
  WriteForm,
} from "./DiscussionForm";
import { Name, replyTo, Title, useIsHere } from "./InboxPanes";
import { firstClick } from "./press";
import { PlainText } from "./Requests";
import { agoFrom } from "./time";
import type { Topics } from "./useTopics";
import { NextStep } from "./WhatNext";

/** How far down the owner has read: all that was there when it opened, and what came since once its end was in sight. */
function useReadTo({ projectId, discussion }: Waiting, thread: Discussion | null | undefined) {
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
      if (window.portfolio?.discuss)
        void discuss({ type: "seen", projectId, discussion, revision }).catch(() => {});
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
  }, [projectId, discussion, revision, first]);
  return { end, opened: first, to: to ?? first, setTo };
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
  const found = topicIn(topics.talks ?? new Map(), projectId, id);
  // The list can be a moment ahead of the topics.
  const whole = found?.messages.some((m) => m.id === message) ? found : undefined;
  const thread = whole ?? (topics.failed ? null : undefined);
  const { end, opened = 0, to = 0, setTo } = useReadTo(waiting, thread);
  const asks = asksIn(event);
  const [answers, setAnswers] = useKept(`message:${event}:answers`, true);
  const [error, setError] = useState("");
  /** How far they had read when they began to type. */
  const begunAs = `${replyTo(event)}:read`;
  const [begun, setBegun] = useKept<number | undefined>(begunAs, undefined);
  const from = begun ?? to;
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
    if (begun !== undefined) setBegun(d.revision);
    setTo(d.revision);
    if (first) setAim({ message: first.id });
  };
  /** Why a reply waits: something came that they haven't read. */
  const waits = (d: Discussion): Refused | undefined => {
    const { messages, outcome } = wroteSince(d, from);
    if (!messages.length && !outcome) return undefined;
    caughtUp(d, messages[0]);
    return { reason: "changed", why: moreWords(messages.map((m) => nameIn(m.by))) };
  };
  // A reply that others can read is written where Hub says who they are.
  const wide = !!thread && (thread.shares.some((s) => !s.ended) || !!thread.guest);
  const messages = thread?.messages ?? [];
  const at = Math.max(
    messages.findIndex((m) => m.id === message),
    0,
  );
  const said = (m: Message) => (
    <li key={m.id} data-message={m.id} data-own={m.by.kind === "Owner" || undefined}>
      <small>
        {m.revision > opened && m.by.kind !== "Owner" && (
          <>
            <em>New</em>{" "}
          </>
        )}
        <bdi>{nameIn(m.by)}</bdi>, {agoFrom(Date.parse(m.at), now)}
      </small>
      <PlainText text={m.body} />
      {m === messages.at(-1) && <i ref={end} aria-hidden="true" />}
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
  /** What each reply went by when it was first sent, so that sending it again is the same write. */
  const sent = useRef<{ requestId: string; seen: number }>(undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  const button = (
    <button type="button" className="soft" onClick={open}>
      Open the topic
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
        <details className="ip-earlier">
          <summary>
            {at} earlier {at === 1 ? "message" : "messages"}
          </summary>
          <ol className="ip-messages">{messages.slice(0, at).map(said)}</ol>
        </details>
      )}
      {thread && (
        <ol className="ip-messages" aria-label="Messages" ref={list}>
          {messages.slice(at).map(said)}
        </ol>
      )}
      <InBar>
        {!thread || wide ? (
          <div className="req-form">
            {wide && (
              <p className="hint">Other projects can read this topic too, so open it to reply.</p>
            )}
            <div className="actions">{button}</div>
          </div>
        ) : (
          <>
            <WriteForm
              label="Reply"
              button="Reply"
              draft={replyTo(event)}
              typed={() => {
                if (!isKept(begunAs)) setBegun(to);
              }}
              save={async (data, requestId) => {
                const again = sent.current?.requestId === requestId ? sent.current : undefined;
                const news = again ? undefined : waits(thread);
                if (news) return news;
                const { seen } = again ?? { seen: thread.revision };
                sent.current = { requestId, seen };
                const refused = await write(requestId, {
                  ...{ type: "reply", seen, body: text(data, "body") },
                  to: message === id ? null : message,
                  ...(asks && answers ? { answer: true } : {}),
                });
                // Without an answer it may have been saved, so it stays as it was sent.
                if (refused?.reason !== "storage") sent.current = undefined;
                if (refused) return refused;
                if (asks && !answers)
                  stays(`You replied to ${who}. The question is still waiting for your answer.`);
                else done(`You replied to ${who}.`);
                return undefined;
              }}
            >
              {/* Hub says it aloud, so it is there before it has anything to say. */}
              <p className="ip-since" role="status">
                {news.length > 0 && (
                  <>
                    <bdi>{nameList([...new Set(news.map((m) => nameIn(m.by)))], 2)}</bdi> wrote more
                    {begun !== undefined && " while you were writing"}.{" "}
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
              <label className="req-field">
                <span>
                  Reply to <bdi>{who}</bdi>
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
              <NextStep next={replyNext(waiting)} />
              {asks && (
                <label className="ip-check">
                  <input
                    type="checkbox"
                    checked={answers}
                    onChange={(e) => setAnswers(e.target.checked)}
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
                  onClick={firstClick(
                    () =>
                      void write(crypto.randomUUID(), { type: "acknowledge", message }).then(
                        (refused) =>
                          refused
                            ? setError(refused.why)
                            : done(`You've seen ${quoted(waiting.subject)}.`),
                      ),
                  )}
                >
                  Mark as seen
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
