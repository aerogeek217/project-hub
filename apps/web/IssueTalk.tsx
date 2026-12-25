import {
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { type DiscussionInput, discussionLimits } from "../../packages/contracts/discussions";
import type { Item } from "../../packages/contracts/work";
import type { TalkAt } from "../../packages/core/answers";
import { cutText, requestRowId, settledWords } from "../../packages/core/checks";
import { sharedWith, wroteSince } from "../../packages/core/discussions";
import { spotOf, standsOn } from "../../packages/core/issueTalk";
import { waitingId } from "../../packages/core/now";
import { heldQuestion, optionTitle, quoted, type Request } from "../../packages/core/requests";
import {
  foldedIn,
  type Here,
  hearsWords,
  type LeftRow,
  type Line,
  leftHere,
  linesIn,
  linkedHere,
  type Place,
  placesOf,
  standsHere,
  talkElsewhere,
  talkList,
  talkNote,
  talkRows,
  talkStands,
} from "../../packages/core/talkHere";
import { toAgents, toOwner } from "../../packages/core/toOwner";
import { nameIn, standsWords, topicIn, waitsFor } from "../../packages/core/topics";
import { trailOf } from "../../packages/core/trail";
import { nameOf } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { demo, discuss } from "./catalog";
import {
  keptAs,
  type Refused,
  refusals,
  refusalWords,
  takeAlong,
  text,
  typedIn,
  typedText,
  useKept,
  useTyped,
  WriteForm,
} from "./DiscussionForm";
import { Fold, talkFold, useFold } from "./Fold";
import { readNow, replyIn, useOwnReply } from "./ownReply";
import { firstClick } from "./press";
import { DecisionHold, PlainText } from "./Requests";
import { Named, Said } from "./Said";
import { outcomeName } from "./TopicForms";
import { audienceWords, ToMessage } from "./TopicPane";
import { type Live, Marks, Text, whomWords } from "./TopicSaid";
import { agoFrom } from "./time";
import { useSight } from "./useSight";
import type { Topics } from "./useTopics";
import { InMessages } from "./Waiting";

/*
 * Messages on an issue, in its panel (B150, W28): each question and remark with its replies, and a
 * box for the owner to write in. Agents' text stands under their name as they wrote it, never run.
 */

/** As much of a long message shows at first: characters and lines. */
const shown = [600, 12] as const;
type Desk = {
  project: Project;
  topics: Topics;
  now: number;
  openTopic: (topic: string, message?: string) => void;
  /** Tells a screen reader what came of a press. */
  tell: (text: string) => void;
};
/** Whether the form for a reply to a topic is open on its issue. */
const openIn = (topic: string) => `${topic}:here`;
/** Where the text in the box of an issue is kept. */
const sayIn = (project: string, item: string) => `issue:${project}:${item}:say`;
/** What the box at the end is called among the topics. */
const box = "box";
/** The name of a button, with the topic it is for. */
const forTopic = (does: string, { d }: Pick<Here, "d">) => `${does}: ${quoted(d.subject, 60)}`;

/** What led here: a topic, or the box for a question. A new turn shows it once more. */
export type TalkAim = TalkAt & { turn: number };

export function IssueTalk({
  project,
  item,
  aim,
  told,
  lift,
  select,
  ...desk
}: Omit<Desk, "tell"> & {
  item: Item;
  aim: TalkAim | undefined;
  /** What of it stands above the title with the way to answer it, by its row in the Inbox. */
  told: string | undefined;
  /** Takes the work off hold without an answer. */
  lift: () => void;
  /** Opens other work in the panel. */
  select: (id: string) => void;
}) {
  const { topics, openTopic, now } = desk;
  const { id } = item;
  const { talks, failed } = topics;
  const available = demo || !!window.portfolio?.discuss;
  const talk = talks?.get(project.id);
  const rows = talkRows(project, talk, id);
  const elsewhere = talkElsewhere(project, id);
  const linked = available && talks ? linkedHere(project, talks, id) : [];
  const [all, setAll] = useState(false);
  const [said, tell] = useState("");
  /** The topics the owner has written in here, also once one has gone elsewhere. */
  const wrote = useRef(new Set<string>());
  for (const row of rows)
    if (keptAs(openIn(row.id), false) || typedText(replyIn(row.id))) wrote.current.add(row.id);
    else wrote.current.delete(row.id);
  const left = leftHere(project, talk, rows, wrote.current);
  const typed = useTyped(
    [...rows, ...left].map((row) => replyIn(row.id)).concat(sayIn(project.id, elsewhere?.id ?? id)),
  );
  const unsent = new Set(rows.flatMap((row) => (typed.has(replyIn(row.id)) ? [row.id] : [])));
  // What was typed in the box of an issue that was merged is in the box of the one it is in now.
  useLayoutEffect(() => {
    for (const form of typedIn((one) => /^issue:[^:]+:[^:]+:say$/.test(one))) {
      const [, of, from = ""] = form.split(":");
      const at = of === project.id ? standsOn(project, from)?.id : undefined;
      if (at && at !== from) takeAlong(form, sayIn(project.id, at));
    }
  });
  /** Where each stood as the owner came. Until the messages are there, nothing has a place. */
  const had = useRef<ReadonlyMap<string, Place>>(undefined);
  const places = placesOf([...rows, ...left], had.current);
  useLayoutEffect(() => {
    if (talk || !available) had.current = places;
  });
  const { shown, older, olderNew } = talkList([...rows, ...left], places, all, unsent);
  const list = useRef<HTMLUListElement>(null);
  /** The first of the older ones takes the focus as they come in. */
  const goes = useRef(false);
  useLayoutEffect(() => {
    if (!goes.current) return;
    goes.current = false;
    const first = shown.find((row) => !places.get(row.id)?.shows && !unsent.has(row.id));
    list.current
      ?.querySelector<HTMLElement>(`[data-topic="${first?.id}"] [data-entry]`)
      ?.focus({ preventScroll: true });
  });
  const waiting = useContext(InMessages);
  const toldIn = waiting.find((one) => waitingId(one) === told)?.discussion;
  const [, setOpen] = useFold(talkFold);
  /** What led here, once the messages are there to show it in. */
  const [goal, setGoal] = useState<TalkAim>();
  const fold = useRef<HTMLDetailsElement>(null);
  useFocusStays(fold);
  const ready = !!talk;
  useEffect(() => {
    if (!aim || !ready) return;
    setOpen(true);
    const at = "topic" in aim ? rows.find((row) => row.id === aim.topic) : undefined;
    if (at && !places.get(at.id)?.shows) setAll(true);
    setGoal(aim);
    // It can have gone to another place since.
    if ("topic" in aim && !at) fold.current?.querySelector("summary")?.focus();
  }, [aim?.turn, ready]);
  if (!available && !rows.length && !item.heldFor) return null;
  const at = { ...desk, project, tell };
  // One from before questions had a record of their own has only what the hold says.
  const held = item.heldFor && !rows.some((row) => row.id === item.heldFor);
  const waits = !!held && heldQuestion(project, item) !== undefined;
  return (
    <Fold
      // Whether it stands open is settled once the messages are there.
      key={talk || !available ? "there" : "loading"}
      name={talkFold}
      at={fold}
      note={talkNote(rows, linked.length) || (waits && "1 open")}
      start={waits || talkStands(rows) || typed.size > 0}
    >
      {waits && <DecisionHold project={project} item={item} lift={lift} />}
      {older > 0 && !all && (
        <button
          type="button"
          className="text-link"
          onClick={() => {
            goes.current = true;
            setAll(true);
          }}
        >
          {`Show ${older} older${olderNew ? `, ${olderNew} new` : ""}`}
        </button>
      )}
      {shown.length > 0 && (
        <ul className="here-list" aria-label="Messages about this" ref={list}>
          {shown.map((row) =>
            row.is === "topic" ? (
              <Topic
                key={row.id}
                at={row.at}
                {...at}
                aim={goal && "topic" in goal && goal.topic === row.id ? goal : undefined}
                told={row.at.asksYou && row.id === toldIn}
                unsent={unsent.has(row.id)}
              />
            ) : row.is === "left" ? (
              <Left key={row.id} row={row} project={project} unsent={typed.has(replyIn(row.id))} />
            ) : (
              <Question
                key={row.id}
                {...{ project, request: row.request, now }}
                told={told === requestRowId(project, row.id)}
                lift={row.id === item.heldFor ? lift : undefined}
              />
            ),
          )}
        </ul>
      )}
      {linked.length > 0 && (
        <div className="here-linked">
          <p>{linked.length === 1 ? "A topic that is" : "Topics that are"} linked to this:</p>
          <ul aria-label="Topics about this">
            {linked.map((d) => (
              <li key={d.id}>
                <button
                  type="button"
                  className="text-link"
                  data-nav={`item-topic:${d.id}`}
                  onClick={() => openTopic(d.id)}
                >
                  {d.subject}
                </button>
                <small>
                  {[
                    ...(d.items.some((i) => i.id === id && i.created)
                      ? ["This was made from it"]
                      : []),
                    ...(standsWords(d) ? [standsWords(d)] : []),
                  ].join(". ")}
                </small>
              </li>
            ))}
          </ul>
        </div>
      )}
      {available && !talk && (
        <p className="quiet" role="status">
          {failed
            ? "Hub couldn't load the messages about this. Open Messages to try again."
            : "Loading the messages…"}
        </p>
      )}
      {elsewhere ? (
        <p data-topic={box}>
          {item.into ? "This was merged, so messages" : "Messages"} about this are on{" "}
          <button
            type="button"
            className="text-link"
            data-nav={`item:${elsewhere.id}`}
            data-went
            onClick={() => select(elsewhere.id)}
          >
            {nameOf(project, elsewhere.id)} <bdi>{elsewhere.title}</bdi>
          </button>
          {typed.has(sayIn(project.id, elsewhere.id)) &&
            ". What you haven't sent yet is in the box there."}
        </p>
      ) : (
        talk && <Write {...at} item={item} aim={goal && "ask" in goal ? goal : undefined} />
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </Fold>
  );
}

/**
 * Keeps the place of the keys. When what the owner was writing in goes elsewhere, the line in its
 * place takes the focus.
 */
function useFocusStays(within: RefObject<HTMLElement | null>) {
  const was = useRef<string>(undefined);
  useEffect(() => {
    const into = ({ target }: FocusEvent) => {
      const at = target as HTMLElement;
      const topic = at.closest<HTMLElement>("[data-topic]")?.dataset.topic;
      was.current = within.current?.contains(at)
        ? (topic ?? (at.closest("form") ? box : undefined))
        : undefined;
    };
    // The page can take away what has the focus, and another window can come up. Neither is a press.
    const out = ({ target }: FocusEvent) =>
      queueMicrotask(() => {
        if ((target as HTMLElement).isConnected && document.activeElement === document.body)
          was.current = undefined;
      });
    document.addEventListener("focusin", into);
    document.addEventListener("focusout", out);
    return () => {
      document.removeEventListener("focusin", into);
      document.removeEventListener("focusout", out);
    };
  }, [within]);
  useLayoutEffect(() => {
    if (!was.current || document.activeElement !== document.body) return;
    within.current
      ?.querySelector<HTMLElement>(`[data-topic="${was.current}"] [data-went]`)
      ?.focus({ preventScroll: true });
  });
}

/** What stays in the place of a topic that went elsewhere while the owner was writing in it. */
function Left({
  row: { id, d, on },
  project,
  unsent,
}: {
  row: LeftRow;
  project: Project;
  unsent: boolean;
}) {
  const answers = useAnswerDesk();
  const open = () =>
    answers.open(
      project.id,
      on
        ? { talk: { topic: id, reply: true }, on: on.id, label: "Open" }
        : { topic: id, label: "Open" },
    );
  return (
    <li data-topic={id}>
      <p>
        <bdi>{quoted(d.subject, 80)}</bdi> is {on ? "on" : "among"}{" "}
        <button type="button" className="text-link" data-went onClick={open}>
          {on ? (
            <>
              {nameOf(project, on.id)} <bdi>{on.title}</bdi>
            </>
          ) : (
            "the topics about the whole project"
          )}
        </button>{" "}
        now.{unsent && " What you haven't sent yet is there too."}
      </p>
    </li>
  );
}

/** Whoever wrote something, when, and for whom when that isn't plain. */
const By = ({
  who,
  at,
  now,
  children,
}: {
  who: ReactNode;
  at: string;
  now: number;
  children?: ReactNode;
}) => (
  <p className="talk-by">
    <b>
      <bdi>{who}</bdi>
    </b>{" "}
    <small>{agoFrom(Date.parse(at), now)}</small>
    {children}
  </p>
);

/** A question with choices, which the owner answers in the Inbox, with what they chose (B60). */
function Question({
  project,
  request: r,
  now,
  told,
  lift,
}: {
  project: Project;
  request: Request;
  now: number;
  told: boolean;
  /** Only for the one that holds the work. */
  lift: (() => void) | undefined;
}) {
  const answers = useAnswerDesk();
  const { decide } = r.raise;
  const { resolution } = r;
  if (!decide) return null;
  const chosen =
    resolution?.choice === undefined ? undefined : optionTitle(decide.options, resolution.choice);
  const answer = [chosen, resolution?.note].filter(Boolean).join("\n");
  const ends = settledWords(r, project);
  // Not while their answer is on its way.
  const asks = !resolution && !answers.of(r.id);
  return (
    <li data-topic={r.id} data-open={!resolution || undefined}>
      <ol className="here-said">
        <li data-yours={!resolution || undefined} data-entry={r.id} tabIndex={-1}>
          <By who={r.by.agent ?? "An agent"} at={r.at} now={now}>
            <Marks yours />
          </By>
          <div className="here-bubble">
            <PlainText text={decide.question} />
          </div>
        </li>
        {resolution?.outcome === "answered" && answer && (
          <li data-own>
            <By who="You" at={resolution.at} now={now} />
            <div className="here-bubble">
              <PlainText text={answer} />
            </div>
          </li>
        )}
      </ol>
      {resolution && !answer && (
        <p className="here-stands">
          <Said text={ends.replace(/^./, (first) => first.toUpperCase())} />
        </p>
      )}
      {asks && (
        <p className="here-stands" data-tone={told ? undefined : "wait"}>
          {told ? "You can answer this at the top." : "Waiting for your answer"}
        </p>
      )}
      {((asks && !told) || lift) && (
        <div className="actions">
          {asks && !told && (
            <button
              type="button"
              className="primary"
              data-nav={`request:${r.id}`}
              onClick={() => answers.open(project.id, { request: r.id, label: "Answer" })}
            >
              Answer
            </button>
          )}
          {lift && (
            <button type="button" onClick={lift}>
              Take off hold
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** Text as it was written, in which only links to messages and the keys of issues lead somewhere. */
function Words({ text, ...at }: Parameters<typeof Text>[0]) {
  const [all, setAll] = useState(false);
  const cut = cutText(text, ...shown);
  return (
    <>
      <Text {...at} text={all ? text : (cut ?? text)} />
      {cut !== undefined && (
        <button
          type="button"
          className="text-link"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

/** One question or remark, with its replies and a form for the owner's. */
function Topic({
  at,
  project,
  topics,
  now,
  openTopic,
  tell,
  aim,
  told,
  unsent,
}: Desk & {
  at: Here;
  /** What led here is this topic. */
  aim: Extract<TalkAt, { topic: string }> | undefined;
  /** That it waits for their answer stands above the title. */
  told: boolean;
  /** They have written a reply to it, here or elsewhere, and not sent it. */
  unsent: boolean;
}) {
  const answers = useAnswerDesk();
  const { d, id, spot, fresh } = at;
  const { talks } = topics;
  const lines = linesIn(at);
  /** What waits in the middle, as it was when this came on the page. So nothing goes while it's read. */
  const [middle, setMiddle] = useState<readonly string[]>(() => foldedIn(lines, fresh));
  const place = useRef<HTMLLIElement>(null);
  const latest = useRef(d.revision);
  latest.current = d.revision;
  useSight(
    place,
    at,
    talks?.get(project.id)?.seen,
    async (entries) => {
      const seen = { type: "seen", projectId: project.id, discussion: id } as const;
      const { ok } = await discuss({ ...seen, revision: latest.current, entries: [...entries] });
      return ok;
    },
    (one) => (middle.includes(one) ? undefined : one),
  );
  /** What was new when it came on the page stays marked while the owner is here. */
  const news = useRef(new Set<string>());
  for (const one of fresh) news.current.add(one);
  const show = (entry: string | undefined) => {
    const to = place.current?.querySelector<HTMLElement>(`[data-entry="${entry}"]`);
    to?.focus();
    return !!to;
  };
  /** The first of the folded ones takes the focus once they are there. */
  const goes = useRef<string>(undefined);
  useLayoutEffect(() => {
    if (goes.current && show(goes.current)) goes.current = undefined;
  });
  const reveal = (entry: string | undefined) => {
    if (middle.length) goes.current = entry;
    if (middle.length) setMiddle([]);
    else show(entry);
  };
  const live: Live = {
    find: (topic, message) => {
      const there = topicIn(talks ?? new Map(), project.id, topic);
      const m = there?.messages.find((one) => one.id === message);
      return there && m ? { d: there, m } : undefined;
    },
    open: (topic, message) => (topic === id ? reveal(message) : openTopic(topic, message)),
  };
  const words = { ...live, d, show: reveal };
  const [theirs, others] = [toOwner(d), toAgents(d)];
  const line = (one: Line) => {
    const own = one.by.kind === "Owner";
    const yours = theirs.has(one.id);
    return (
      <li
        key={one.id}
        data-entry={one.id}
        data-own={own || undefined}
        data-yours={yours || undefined}
        tabIndex={-1}
      >
        <By who={nameIn(one.by)} at={one.at} now={now}>
          <Marks yours={yours} whom={whomWords(others.get(one.id))} />
          {news.current.has(one.id) && <em>New</em>}
        </By>
        <div className="here-bubble">
          {one.is === "message" ? (
            <Words text={one.message.body} {...words} />
          ) : one.is === "reopened" ? (
            <Words text={one.reason} before={<b>Reopened: </b>} {...words} />
          ) : (
            <>
              <Words text={one.outcome.text} before={<b>{outcomeName(d)}: </b>} {...words} />
              <Words text={one.outcome.rationale} before={<b>Why: </b>} {...words} />
            </>
          )}
        </div>
      </li>
    );
  };
  const [form, setForm] = useKept<"reply" | "shut" | false>(openIn(id), unsent && "reply");
  // One that was begun elsewhere shows here as well.
  useEffect(() => {
    if (unsent && !form) setForm("reply");
  }, [unsent]);
  const opener = useRef<HTMLButtonElement>(null);
  const into = useRef(false);
  useEffect(() => {
    if (!into.current) return;
    into.current = false;
    // A closed topic has no such button, and then the last thing said in it takes the focus.
    const last = place.current?.querySelectorAll<HTMLElement>("[data-entry]");
    (form
      ? place.current?.querySelector("textarea")
      : (opener.current ?? last?.item(last.length - 1))
    )?.focus();
  });
  const turn = (to: typeof form) => {
    into.current = true;
    setForm(to);
  };
  useEffect(() => {
    if (!aim) return;
    place.current?.scrollIntoView({ block: "nearest" });
    if (!aim.reply || d.state === "resolved") return reveal(aim.message ?? id);
    // Where the form is open already, nothing is drawn again for it.
    if (form === "reply") place.current?.querySelector("textarea")?.focus();
    else turn("reply");
  }, [aim]);
  const stands = told ? "" : standsHere(d, spot);
  /** What waits for them here and isn't a question: it goes once they say that they have seen it. */
  const toSee = useContext(InMessages).find(
    (one) =>
      one.discussion === id &&
      waitsFor(one) !== "asks" &&
      d.messages.some((m) => m.id === one.message),
  )?.message;
  const missed = useMissed(project, spot.item.id);
  const marking = useRef(false);
  const seenIt = async (message: string) => {
    if (marking.current) return;
    marking.current = true;
    const action = { type: "acknowledge", message } as const;
    const refused = await write(topics, project, crypto.randomUUID(), id, action);
    marking.current = false;
    if (refused) return missed(refused);
    tell("Marked as seen.");
    reveal(message);
  };
  const folded = lines.filter((one) => middle.includes(one.id));
  const readers = audienceOf(at, project, topics);
  return (
    <li ref={place} data-topic={id} data-open={at.open || undefined}>
      {d.named && (
        <p className="here-title">
          <bdi>{d.subject}</bdi>
        </p>
      )}
      <ol className="here-said">
        {lines.map((one) => {
          if (!middle.includes(one.id)) return line(one);
          if (one !== folded[0]) return null;
          return (
            <li key="folded" className="here-folded">
              <button type="button" className="text-link" onClick={() => reveal(one.id)}>
                Show {folded.length} more {folded.length === 1 ? "reply" : "replies"}
              </button>
            </li>
          );
        })}
      </ol>
      {stands && (
        <p className="here-stands" data-tone={at.asksYou ? "wait" : undefined}>
          <Named text={stands} name={d.to ? nameIn(d.to) : undefined} />
        </p>
      )}
      {!form && readers && <p className="here-stands">{readers}</p>}
      {form === "reply" ? (
        <Reply
          {...{ at, project, topics, readers, tell }}
          show={reveal}
          close={() => turn(false)}
          shut={at.open ? () => turn("shut") : undefined}
        />
      ) : form === "shut" && at.open ? (
        <Shut {...{ at, project, topics, tell }} close={() => turn(unsent && "reply")} />
      ) : (
        <div className="actions">
          {d.state !== "resolved" && (
            <button
              ref={opener}
              type="button"
              className={at.asksYou ? "primary" : "soft"}
              data-nav={`reply:${id}`}
              aria-label={forTopic(at.asksYou ? "Answer" : "Reply", at)}
              onClick={() => turn("reply")}
            >
              {at.asksYou ? "Answer" : "Reply"}
            </button>
          )}
          {toSee && (
            <button
              type="button"
              className="soft"
              aria-label={forTopic("Mark as seen", at)}
              onClick={firstClick(() => void seenIt(toSee))}
            >
              Mark as seen
            </button>
          )}
          {at.open && <ShutLink at={at} open={() => turn("shut")} />}
          <button
            type="button"
            className="text-link"
            data-nav={`topic:${id}`}
            aria-label={forTopic("Open in Messages", at)}
            onClick={() => answers.open(project.id, { topic: id, label: "Open" })}
          >
            Open in Messages
          </button>
        </div>
      )}
    </li>
  );
}
/** Who else reads a topic that is shared, and nothing for any other. */
const audienceOf = ({ d }: Here, project: Project, { title }: Topics) =>
  sharedWith(d).length ? audienceWords(d, project, title) : undefined;

/** The owner's reply to a topic, which answers the question when that is put to them. */
function Reply({
  at,
  project,
  topics,
  readers,
  tell,
  show,
  close,
  shut,
}: Pick<Desk, "project" | "topics" | "tell"> & {
  at: Here;
  readers: string | undefined;
  show: (entry: string) => void;
  close: () => void;
  /** Closes the question instead, where it still waits for an answer. */
  shut: (() => void) | undefined;
}) {
  const { d, id, spot, open, asksYou } = at;
  const [from, setFrom] = useState(d.revision);
  const own = useOwnReply(d, id, asksYou, from);
  const missed = useMissed(project, spot.item.id);
  const says = open && own.answers ? "Answer" : "Reply";
  return (
    <WriteForm
      label={forTopic(says === "Answer" ? "Your answer" : "Your reply", at)}
      button={says}
      draft={own.name}
      cancel={close}
      typed={() => {
        own.typed();
        tell("");
      }}
      missed={missed}
      save={async (data, requestId) => {
        // Something came since they began, so it is read before an answer goes out (B141).
        const stop = own.waits(requestId, says);
        if (stop) {
          setFrom(d.revision);
          own.setBegun(readNow(d));
          return stop.why;
        }
        const { seen, to } = own.goesBy(requestId, own.to?.id ?? null);
        const refused = own.settled(
          await write(topics, project, requestId, id, {
            ...{ type: "reply", to, seen, body: text(data, "body") },
            ...(says === "Answer" ? { answer: true } : {}),
            ...(readers ? { audience: "shared" } : {}),
          }),
        );
        if (refused) return refused;
        close();
        tell(says === "Answer" ? "Your answer was sent." : "Your reply was sent.");
        return undefined;
      }}
    >
      <ToMessage to={own.to} show={show} everyone={() => own.setTo(undefined)} />
      <textarea
        name="body"
        aria-label={says === "Answer" ? "Your answer" : "Your reply"}
        rows={3}
        required
        maxLength={discussionLimits.body}
      />
      {open && (
        <label className="here-check">
          <input
            type="checkbox"
            checked={own.answers}
            onChange={(e) => own.setAnswers(e.target.checked)}
          />
          This answers the question
        </label>
      )}
      {readers && <p className="here-stands">{readers}</p>}
      {shut && (
        <p>
          <ShutLink at={at} open={shut} />
        </p>
      )}
    </WriteForm>
  );
}
/** For a question that needs no answer. It asks nothing of Approve once its topic is closed (W26). */
const ShutLink = ({ at, open }: { at: Here; open: () => void }) => (
  <button
    type="button"
    className="text-link"
    aria-label={forTopic("Close topic…", at)}
    onClick={open}
  >
    Close topic…
  </button>
);
/** Closes a question that nobody has to answer, with why if the owner says so. */
function Shut({
  at,
  project,
  topics,
  tell,
  close,
}: Pick<Desk, "project" | "topics" | "tell"> & { at: Here; close: () => void }) {
  const { d, id, spot } = at;
  const [read, setRead] = useState(d.revision);
  const missed = useMissed(project, spot.item.id);
  return (
    <WriteForm
      label={forTopic("Close without an answer", at)}
      button="Close topic"
      draft={`${id}:shut`}
      cancel={close}
      missed={missed}
      save={async (data, requestId) => {
        const news = wroteSince(d, read);
        if (news.messages.length || news.outcome) {
          setRead(d.revision);
          return { reason: "changed", why: refusals.changed ?? "" };
        }
        const refused = await write(topics, project, requestId, id, {
          ...{ type: "resolve", seen: d.revision, text: "This needs no answer." },
          rationale: text(data, "why").trim() || "The owner closed this without an answer.",
        });
        if (refused) return refused;
        close();
        tell("The topic is closed.");
        return undefined;
      }}
    >
      <label>
        Why (optional)
        <textarea name="why" rows={2} maxLength={discussionLimits.outcome} />
      </label>
      <p className="here-stands">
        Then nobody has to answer this, and <Named text={nameIn(d.by)} name={nameIn(d.by)} /> is
        told so.
      </p>
    </WriteForm>
  );
}

/** Where the owner writes something new on the issue: a remark, or a question. */
function Write({
  project,
  topics,
  tell,
  item,
  aim,
}: Desk & {
  item: Item;
  /** Set when they came to ask something. */
  aim: TalkAt | undefined;
}) {
  const draft = sayIn(project.id, item.id);
  const [asks, setAsks] = useKept(`${draft}:asks`, false);
  /** The agent it is written to, where that isn't left to who has the issue. */
  const [to, setTo] = useKept<string | undefined>(`${draft}:to`, undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!aim) return;
    setAsks(true);
    // Nobody has an idea yet, so it goes to the agent that had it (B153).
    if (!spot?.holder) setTo(trailOf(project, item.id)?.by?.agent);
    field.current?.focus();
  }, [aim]);
  const line = useId();
  const missed = useMissed(project, item.id);
  const spot = spotOf(project, { about: item.id });
  const hears = spot && hearsWords(spot, asks, (name) => topics.reaches(name, project.id), to);
  return (
    <WriteForm
      label="Write about this issue"
      button="Send"
      draft={draft}
      missed={missed}
      typed={() => tell("")}
      save={async (data, requestId) => {
        const refused = await write(topics, project, requestId, null, {
          ...{ type: "start", item: item.id, body: text(data, "body") },
          ...(asks ? { kind: "question" } : {}),
          ...(to === undefined ? {} : { to: { kind: "Agent", name: to } }),
        });
        if (refused) return refused;
        // Back to where they wrote, unless they have gone on from here.
        const at = document.activeElement;
        if (at === document.body || field.current?.form?.contains(at)) field.current?.focus();
        tell(asks ? "Your question was sent." : "Your message was sent.");
        return undefined;
      }}
    >
      <textarea
        ref={field}
        name="body"
        aria-label="Your message"
        aria-describedby={line}
        placeholder="Write something about this"
        rows={2}
        required
        maxLength={discussionLimits.body}
      />
      <label className="here-check">
        <input type="checkbox" checked={asks} onChange={(e) => setAsks(e.target.checked)} />I need
        an answer
      </label>
      <p className="here-stands" id={line}>
        {hears && <Named text={hears.text} name={hears.name} />}
        {to !== undefined && (
          <>
            {" "}
            <button
              type="button"
              className="text-link"
              onClick={() => {
                setTo(undefined);
                field.current?.focus();
              }}
            >
              Ask everyone instead
            </button>
          </>
        )}
      </p>
    </WriteForm>
  );
}

/** Writes in the talk of a project, and reads it again when something was new there. */
async function write(
  topics: Topics,
  { id: projectId }: Project,
  requestId: string,
  discussion: string | null,
  action: DiscussionInput,
): Promise<Refused | undefined> {
  const result = await discuss({
    type: "write",
    command: { requestId, projectId, discussion, action },
  });
  if (result.ok) return undefined;
  const { reason, why } = result;
  if (reason !== "invalid" && reason !== "storage") await topics.readOne(projectId);
  return { reason, why: refusalWords(reason, why) };
}
/** Says in the bar that something wasn't saved, once the owner has gone on from here. */
function useMissed(project: Project, item: string) {
  const { tell } = useAnswerDesk();
  return ({ why: text }: Refused) =>
    tell({ about: nameOf(project, item), text, projectId: project.id, item });
}
