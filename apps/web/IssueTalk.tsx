import {
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Project } from "../../packages/contracts";
import { type DiscussionInput, discussionLimits } from "../../packages/contracts/discussions";
import type { Item } from "../../packages/contracts/work";
import { entriesOn, entrySaid } from "../../packages/core/activity";
import type { TalkAt } from "../../packages/core/answers";
import { letGo } from "../../packages/core/assignments";
import { cutText, requestRowId, settledWords } from "../../packages/core/checks";
import { notices } from "../../packages/core/discussionInbox";
import { sharedWith, wroteSince } from "../../packages/core/discussions";
import { spotOf, standsOn } from "../../packages/core/issueTalk";
import { waitingId } from "../../packages/core/now";
import { asSaid, plainWords } from "../../packages/core/plainWords";
import {
  agentName,
  heldQuestion,
  optionTitle,
  quoted,
  type Request,
} from "../../packages/core/requests";
import {
  foldedIn,
  type Here,
  hearsWords,
  type Line,
  leftHere,
  linesIn,
  linkedHere,
  type Place,
  placesOf,
  standsHere,
  type TalkRow,
  talkElsewhere,
  talkList,
  talkNote,
  talkRows,
  talkStands,
} from "../../packages/core/talkHere";
import { toAgents, toOwner } from "../../packages/core/toOwner";
import { nameIn, standsWords, topicIn, type Waiting, waitsFor } from "../../packages/core/topics";
import { trailOf } from "../../packages/core/trail";
import { nameOf } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { demo, discuss } from "./catalog";
import {
  forget,
  hear,
  isUnsure,
  keptAs,
  type Refused,
  refusals,
  refusalWords,
  takeAlong,
  text,
  textIn,
  typedIn,
  typedInInbox,
  useKept,
  useTyped,
  useTypedNames,
  WriteForm,
} from "./DiscussionForm";
import { Fold, talkFold, useOpens } from "./Fold";
import { everyone, onIssue, readNow, replyIn, useOwnReply, useTypedAt, writerOf } from "./ownReply";
import { firstClick } from "./press";
import { DecisionHold, OwnNote, PlainText } from "./Requests";
import { Named, Said } from "./Said";
import { outcomeName } from "./TopicForms";
import { audienceWords, ToMessage } from "./TopicPane";
import { type Live, Marks, Text, whomWords } from "./TopicSaid";
import { agoFrom } from "./time";
import { useKeepsPlace } from "./useKeepsPlace";
import { useSight } from "./useSight";
import type { Topics } from "./useTopics";
import { InMessages } from "./Waiting";
import { WentTo } from "./WentTo";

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
  /** The issue is open in the Inbox, which then says where a reply is that wasn't sent. */
  inbox?: boolean | undefined;
  /** Told once the owner has written to a topic here, read what is in it for them, or closed it. */
  wrote?: ((topic: string, what: Wrote) => void) | undefined;
};
/** What the owner did with a topic. A reply is `about` a message, or the topic's ID for all of it. */
export type Wrote =
  | { is: "read"; message: string }
  | { is: "closed" }
  | { is: "reply"; about: string; whom: string; answers: boolean };
/** Whether the form for a reply to a topic is open on its issue. */
const openIn = (topic: string) => `${topic}:here`;
/** Where the owner's reason to close a topic is kept. */
export const shutIn = (topic: string) => `${topic}:shut`;
/** Where the text in the box of an issue is kept. */
export const sayIn = (project: string, item: string) => `issue:${project}:${item}:say`;
/**
 * The issues whose box has something the owner wrote in the Inbox and never sent. The row of one can
 * go with their answer, and what they wrote stays with the issue (B181).
 */
export function useUnsentIn(): (project: string, item: string) => boolean {
  const names = useTypedNames(
    (form) => form.endsWith(":say") && keptAs<boolean>(`${form}:inbox`, false),
  );
  return (project, item) => names.includes(sayIn(project, item));
}
/** What the box at the end is called among the topics. */
const box = "box";
/** The name of a button, with the topic it is for. */
const forTopic = (does: string, { d }: Pick<Here, "d">) => `${does}: ${quoted(d.subject, 60)}`;

/**
 * How the sheet of an issue has it (B181): the box is always there. Beside the work every message
 * shows, with what was done between them. Below the work only the last one does, until they ask.
 */
export type TalkIn = {
  side: boolean;
  /** The message that they are here for, which shows once the conversation opens. */
  shows?: string | undefined;
  /** It is open in the Inbox. */
  inbox: boolean;
};
/** So many of the last things that were done stand between the messages. The rest is in Details. */
const stepsShown = 6;
type LastLine = { at: string; by: string; text: string; own: boolean; id: string; fresh: boolean };
/** What was said last, for the one line that shows of it, but not the question that is `asked` above. */
function lastSaid(rows: readonly TalkRow[], asked: string | undefined): LastLine | undefined {
  const said = rows.flatMap((row): LastLine[] => {
    if (row.is === "question") {
      if (row.id === asked) return [];
      const { request: r } = row;
      const by = r.by.agent ? agentName(r.by.agent) : "An agent";
      const text = r.raise.decide?.question ?? "";
      return [{ at: r.at, by, text: plainWords(text), own: false, id: r.id, fresh: false }];
    }
    const at = linesIn(row.at).at(-1);
    if (!at) return [];
    const text =
      at.is === "message" ? at.message.body : at.is === "reopened" ? at.reason : at.outcome.text;
    const own = at.by.kind === "Owner";
    return [
      {
        ...{ at: at.at, by: nameIn(at.by), text: asSaid(at.by, text), own, id: at.id },
        fresh: row.at.fresh.includes(at.id),
      },
    ];
  });
  return said.sort((a, b) => a.at.localeCompare(b.at)).at(-1);
}

/** What led here: a topic, or the box for a question. A new turn shows it once more. */
/** `still` shows it and leaves the focus where it is. */
export type TalkAim = TalkAt & { turn: number; still?: boolean };

export function IssueTalk({
  project,
  item,
  aim,
  told,
  lift,
  select,
  sheet,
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
  /** Undefined where it is one fold among others, as on the page of an epic. */
  sheet?: TalkIn | undefined;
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
  /**
   * The topics that the owner has begun to write in here, also once one has gone elsewhere. One with
   * a text that wasn't sent is known for as long as that is there, whatever they did since.
   */
  const typedHere = useTypedAt(onIssue(id));
  const begun = useRef(new Set<string>());
  for (const row of rows)
    if (keptAs(openIn(row.id), false)) begun.current.add(row.id);
    else begun.current.delete(row.id);
  const left = leftHere(project, talk, rows, new Set([...begun.current, ...typedHere]));
  const typed = useTyped(
    [...rows, ...left].map((row) => replyIn(row.id)).concat(sayIn(project.id, elsewhere?.id ?? id)),
  );
  const unsent = new Set(rows.flatMap((row) => (typed.has(replyIn(row.id)) ? [row.id] : [])));
  /** Those they had begun to close with a reason. */
  const shut = useSyncExternalStore(hear, () =>
    rows.flatMap((row) => (textIn(shutIn(row.id)) ? [row.id] : [])).join(),
  );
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
  const { shown, older, olderNew } = talkList(
    [...rows, ...left],
    places,
    all,
    new Set([...unsent, ...shut.split(",")]),
  );
  /** What was done meanwhile, for the messages beside the work. */
  const steps = useMemo(
    () => (sheet?.side ? entriesOn(project, id).slice(-stepsShown) : []),
    [sheet?.side, project, id],
  );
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
  const [opens, setOpen] = useOpens(talkFold);
  /** What led here, once the messages are there to show it in. */
  const [goal, setGoal] = useState<TalkAim>();
  const fold = useRef<HTMLElement>(null);
  useFocusStays(fold);
  const ready = !!talk;
  useEffect(() => {
    if (!aim || !ready) return;
    setOpen(true);
    const at = "topic" in aim ? rows.find((row) => row.id === aim.topic) : undefined;
    if (at && !places.get(at.id)?.shows) setAll(true);
    setGoal(aim);
    // It can have gone to another place since.
    if ("topic" in aim && !at) fold.current?.querySelector<HTMLElement>("summary, h3")?.focus();
  }, [aim?.turn, ready]);
  if (!available && !rows.length && !item.heldFor) return null;
  const at = { ...desk, project, tell, inbox: sheet?.inbox };
  // One from before questions had a record of their own has only what the hold says.
  const held = item.heldFor && !rows.some((row) => row.id === item.heldFor);
  const waits = !!held && heldQuestion(project, item) !== undefined;
  const row = (row: (typeof shown)[number]) =>
    row.is === "topic" ? (
      <Topic
        key={row.id}
        at={row.at}
        {...at}
        aim={goal && "topic" in goal && goal.topic === row.id ? goal : undefined}
        led={goal && "topic" in goal ? goal.message : sheet?.shows}
        told={row.at.asksYou && row.id === toldIn}
        unsent={unsent.has(row.id)}
      />
    ) : row.is === "left" ? (
      <li key={row.id} data-topic={row.id}>
        <WentTo {...{ project, d: row.d, on: row.on }} unsent={typed.has(replyIn(row.id))} />
      </li>
    ) : (
      <Question
        key={row.id}
        {...{ project, request: row.request, now }}
        told={told === requestRowId(project, row.id)}
        lift={row.id === item.heldFor ? lift : undefined}
      />
    );
  /** In the sheet they stand by the time, as in any chat, with what was done between them. */
  const byTime = () =>
    [
      ...shown.map((one) => ({ when: places.get(one.id)?.when ?? "9", is: row(one) })),
      ...steps.map((entry) => {
        const when = "back" in entry ? entry.back.at : entry.at;
        const { revision } = "back" in entry ? entry.back : entry;
        const { text, names } =
          "back" in entry
            ? { text: "You undid this", names: [] }
            : entrySaid(entry, (one) => nameOf(project, one), undefined, project);
        const is = (
          <li key={`step:${revision}`} className="here-step">
            <Named text={text} name={names} />, {agoFrom(Date.parse(when), now)}
          </li>
        );
        return { when, is };
      }),
    ]
      .sort((a, b) => a.when.localeCompare(b.when))
      .map(({ is }) => is);
  const note = [
    talkNote(rows, sheet ? undefined : linked.length) || (waits && "1 open"),
    typed.size > 0 && `${typed.size} not sent`,
  ]
    .filter(Boolean)
    .join(", ");
  const messages = (
    <>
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
      {(shown.length > 0 || steps.length > 0) && (
        <ul className="here-list" aria-label="Messages about this" ref={list}>
          {sheet ? byTime() : shown.map(row)}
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
                      ? ["This issue was created from this topic"]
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
    </>
  );
  const writes = (
    <>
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
          {typed.has(sayIn(project.id, elsewhere.id)) && ". Your unsent message is there too."}
        </p>
      ) : (
        talk && (
          <Write
            {...at}
            item={item}
            aim={goal && "ask" in goal ? goal : undefined}
            rows={sheet ? 1 : 2}
            inbox={!!sheet?.inbox}
          />
        )
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </>
  );
  if (sheet)
    return (
      <Talk
        {...{ rows, note, messages, now }}
        within={fold}
        side={sheet.side}
        shows={sheet.shows}
        asked={
          rows.find((one) => one.is === "question" && requestRowId(project, one.id) === told)?.id
        }
        open={
          opens ??
          (waits || [...rows, ...left].some((one) => typed.has(replyIn(one.id))) || !!sheet.shows)
        }
        setOpen={setOpen}
        loading={available && !talk}
        linked={linked.length}
      >
        {writes}
      </Talk>
    );
  return (
    <Fold
      // Whether it stands open is settled once the messages are there.
      key={talk || !available ? "there" : "loading"}
      name={talkFold}
      at={fold as RefObject<HTMLDetailsElement | null>}
      // Closed by hand it says so too, or they would look for what they wrote.
      note={note}
      start={waits || talkStands(rows) || typed.size > 0}
    >
      {messages}
      {writes}
    </Fold>
  );
}
/** The conversation in the sheet of an issue, whose box to write in never goes (B181). */
function Talk({
  rows,
  note,
  messages,
  now,
  within,
  side,
  shows: message,
  asked,
  open,
  setOpen,
  loading,
  linked,
  children,
}: {
  rows: readonly TalkRow[];
  note: string;
  messages: ReactNode;
  now: number;
  within: RefObject<HTMLElement | null>;
  side: boolean;
  shows: string | undefined;
  /** The ID of a question that the page asks above, with its answers. */
  asked: string | undefined;
  open: boolean;
  setOpen: (open: boolean) => void;
  loading: boolean;
  /** How many topics in Messages are linked to it. */
  linked: number;
  children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const shows = side || open;
  useKeepsPlace(box, shows ? `${side}` : undefined);
  const count = rows.reduce(
    (all, row) => all + (row.is === "topic" ? linesIn(row.at).length : row.id === asked ? 0 : 1),
    linked,
  );
  // As in any chat it opens at its end, or at the first one that is new.
  useLayoutEffect(() => {
    const at = box.current;
    if (!shows || loading || !at) return;
    const first =
      message ?? rows.flatMap((row) => (row.is === "topic" ? (row.at.fresh[0] ?? []) : []))[0];
    const to = first && at.querySelector<HTMLElement>(`[data-entry="${CSS.escape(first)}"]`);
    at.scrollTop = to
      ? at.scrollTop + to.getBoundingClientRect().top - at.getBoundingClientRect().top - 12
      : at.scrollHeight;
  }, [shows, loading, message]);
  const last = shows ? undefined : lastSaid(rows, asked);
  return (
    <section
      className="sheet-talk work"
      aria-labelledby={id}
      data-fold={talkFold}
      data-shows={shows || undefined}
      ref={within}
    >
      <header>
        <h3 id={id} tabIndex={-1}>
          Conversation
        </h3>
        {note && <span className="ip-dim">{note}</span>}
        {!side && (count > 0 || loading || open) && (
          <button
            type="button"
            className="text-link sheet-all"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? "Show less" : count > 1 ? `Show all ${count}` : "Show it"}
          </button>
        )}
      </header>
      {shows ? (
        <div className="sheet-said" ref={box}>
          {messages}
        </div>
      ) : (
        last && (
          <button type="button" className="sheet-last" onClick={() => setOpen(true)}>
            <b>
              <bdi>{last.own ? "You" : last.by}</bdi>
            </b>
            {last.fresh && <em>New</em>}
            <span>
              <bdi>{last.text.replace(/\s+/g, " ").trim().slice(0, 300)}</bdi>
            </span>
            <small>{agoFrom(Date.parse(last.at), now)}</small>
          </button>
        )
      )}
      {children}
    </section>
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
  inbox,
  wrote,
  aim,
  led,
  told,
  unsent,
}: Desk & {
  at: Here;
  /** What led here is this topic. */
  aim: Extract<TalkAim, { topic: string }> | undefined;
  /** The message that led to the issue, in this topic or in another. What they write next is for it. */
  led: string | undefined;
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
  /** What waits for them here and isn't a question: it goes once they say that they have read it. */
  const unread = useContext(InMessages).filter(
    (one) =>
      one.discussion === id &&
      waitsFor(one) !== "asks" &&
      lines.some((line) => line.id === one.message),
  );
  // What led here before any other, since that is what the strip is about.
  const toSee = unread.find((one) => one.message === led) ?? unread[0];
  const kept = talks?.get(project.id)?.kept;
  /** What came of a question of theirs, by the same rule and before the Inbox has looked again. */
  const cameOfIt = useMemo(
    () =>
      kept
        ? notices([d], { kind: "Owner" }, [], { ...kept, spot: () => spot }).flatMap((n) =>
            n.state === "waiting" && n.resolution
              ? [n.resolution.ended?.id ?? n.resolution.id]
              : [],
          )
        : [],
    [d, kept, spot],
  );
  useSight(
    place,
    at,
    talks?.get(project.id)?.seen,
    async (entries) => {
      const seen = { type: "seen", projectId: project.id, discussion: id } as const;
      const { ok } = await discuss({ ...seen, revision: latest.current, entries: [...entries] });
      return ok;
    },
    // Being in sight doesn't clear it, or it would go while they read it.
    (one) =>
      middle.includes(one) ||
      cameOfIt.includes(one) ||
      unread.some(({ message }) => message === one)
        ? undefined
        : one,
  );
  /** What was new when it came on the page stays marked while the owner is here. */
  const news = useRef(new Set<string>());
  for (const one of fresh) news.current.add(one);
  const show = (entry: string | undefined, still = false) => {
    const to = place.current?.querySelector<HTMLElement>(`[data-entry="${entry}"]`);
    if (!to) return false;
    if (!still) to.focus({ preventScroll: true });
    // Of a message that is higher than its box its start is what they came for.
    // In a low window that box doesn't scroll, but the page around it.
    const room = Math.min(
      to.closest(".sheet-said")?.clientHeight || window.innerHeight,
      window.innerHeight,
    );
    to.scrollIntoView({ block: to.offsetHeight > room ? "start" : "nearest" });
    return true;
  };
  /** The first of the folded ones takes the focus once they are there. */
  const goes = useRef<{ entry: string; still: boolean }>(undefined);
  useLayoutEffect(() => {
    if (goes.current && show(goes.current.entry, goes.current.still)) goes.current = undefined;
  });
  const reveal = (entry: string | undefined, still = false) => {
    if (middle.length && entry) goes.current = { entry, still };
    if (middle.length) setMiddle([]);
    else show(entry, still);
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
            <Words text={asSaid(one.by, one.message.body)} {...words} />
          ) : one.is === "reopened" ? (
            <Words text={asSaid(one.by, one.reason)} before={<b>Reopened: </b>} {...words} />
          ) : (
            <>
              <Words
                text={asSaid(one.by, one.outcome.text)}
                before={<b>{outcomeName(d)}: </b>}
                {...words}
              />
              <Words
                text={asSaid(one.by, one.outcome.rationale)}
                before={<b>Why: </b>}
                {...words}
              />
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
  // As part of drawing it: an effect that was still due would run before the form is there.
  useLayoutEffect(() => {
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
    if (!aim.reply || d.state === "resolved") return reveal(aim.message ?? id, aim.still);
    // Where the form is open already, nothing is drawn again for it.
    if (form === "reply") place.current?.querySelector("textarea")?.focus();
    else turn("reply");
  }, [aim]);
  const stands = told ? "" : standsHere(d, spot);
  const markRead = useMarkRead(topics);
  const readIt = async (one: Waiting) => {
    if (!(await markRead(project, spot.item.id, one))) return;
    tell("Marked as read.");
    wrote?.(id, { is: "read", message: one.message });
    // The button is gone, so the message takes the focus. They were just reading it: nothing moves.
    const read = place.current?.querySelector<HTMLElement>(`[data-entry="${one.message}"]`);
    if (read) read.focus({ preventScroll: true });
    else reveal(one.message);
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
      {!at.open && <OwnNote text={textIn(shutIn(id))} drop={() => forget(shutIn(id))} />}
      {form === "reply" ? (
        <Reply
          {...{ at, project, topics, readers, tell, inbox, wrote }}
          about={lines.some((one) => one.id === led) ? led : undefined}
          show={reveal}
          close={() => turn(false)}
          shut={at.open ? () => turn("shut") : undefined}
        />
      ) : form === "shut" && at.open ? (
        <Shut
          {...{ at, project, topics, tell, inbox, wrote }}
          close={() => turn(unsent && "reply")}
        />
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
              aria-label={forTopic("Mark as read", at)}
              onClick={firstClick(() => void readIt(toSee))}
            >
              Mark as read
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
  wrote,
  about,
  inbox,
  show,
  close,
  shut,
}: Pick<Desk, "project" | "topics" | "tell" | "wrote" | "inbox"> & {
  at: Here;
  readers: string | undefined;
  /** The message in it that they came for, as when the Inbox has a row for each (B150, B181). */
  about: string | undefined;
  show: (entry: string) => void;
  close: () => void;
  /** Closes the question instead, where it still waits for an answer. */
  shut: (() => void) | undefined;
}) {
  const { d, id, spot, open, asksYou } = at;
  const [from, setFrom] = useState(d.revision);
  const own = useOwnReply(d, id, asksYou, {
    here: [onIssue(spot.item.id), ...(inbox ? (["inbox"] as const) : [])],
    read: from,
    ...(about ? { about } : {}),
  });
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
        const { seen, to } = own.goesBy(requestId);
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
        wrote?.(id, {
          ...{ is: "reply", about: own.aim, answers: says === "Answer" },
          whom: own.aimed ? writerOf(own.aimed) : everyone,
        });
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
  wrote,
  inbox,
  close,
}: Pick<Desk, "project" | "topics" | "tell" | "wrote" | "inbox"> & {
  at: Here;
  close: () => void;
}) {
  const { d, id, spot } = at;
  const [read, setRead] = useState(d.revision);
  const missed = useMissed(project, spot.item.id);
  return (
    <WriteForm
      label={forTopic("Close without an answer", at)}
      button="Close topic"
      draft={shutIn(id)}
      {...(inbox ? { typed: () => typedInInbox(shutIn(id)) } : {})}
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
        wrote?.(id, { is: "closed" });
        return undefined;
      }}
    >
      <label>
        Why (optional)
        <textarea name="why" rows={2} maxLength={discussionLimits.outcome} />
      </label>
      <p className="here-stands">
        Nobody will have to answer this, and <Named text={nameIn(d.by)} name={nameIn(d.by)} /> will
        be told.
      </p>
    </WriteForm>
  );
}

/** Where the owner writes something new on the issue: a remark, or a question. */
function Write({
  project,
  topics,
  now,
  tell,
  item,
  aim,
  rows,
  inbox,
}: Desk & {
  item: Item;
  /** It is open in the Inbox, which says where an unsent message is once the issue has left it. */
  inbox: boolean;
  /** How high the box is while it is empty. */
  rows: number;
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
  const reaches = (name: string) => topics.reaches(name, project.id);
  const hears = spot && hearsWords(spot, asks, reaches, to, letGo(project, item, now));
  return (
    <WriteForm
      label="Write about this issue"
      button="Send"
      draft={draft}
      missed={missed}
      typed={() => {
        tell("");
        if (inbox) typedInInbox(draft);
      }}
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
        placeholder={rows > 1 ? "Write something about this" : "Write a message"}
        rows={rows}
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
/** What was marked as read, for as long as a page still shows it. Hub would refuse it a second time. */
const marked = new Set<string>();
/**
 * Clears what only has to be read, from the strip or from the topic itself (B184). Where that isn't
 * saved the bar says so. True once it is.
 */
export function useMarkRead(topics: Topics) {
  const { tell } = useAnswerDesk();
  const marking = useRef(false);
  return async (project: Project, item: string, { discussion, message, event }: Waiting) => {
    if (marking.current || marked.has(message)) return false;
    marking.current = true;
    const refused = await (waitsFor({ event }) === "closed"
      ? readTo(topics, project, discussion, message)
      : write(topics, project, crypto.randomUUID(), discussion, { type: "acknowledge", message }));
    marking.current = false;
    // How a question ended can come to wait again under the same ID, and marking it twice is no fault.
    if (!refused && waitsFor({ event }) !== "closed") marked.add(message);
    if (refused) {
      // They wrote nothing here, so the words for a text would mislead. A full disk says so itself.
      const text = isUnsure(refused)
        ? "Hub can't tell whether this message was marked as read. If it's still there, try again."
        : refused.reason === "storage"
          ? refused.why
          : "Hub couldn't mark this message as read. Try again.";
      tell({ about: nameOf(project, item), text, projectId: project.id, item });
    }
    return !refused;
  };
}
/** How a topic ended isn't a message that one can mark. It has been read, like all that was in sight. */
async function readTo(
  topics: Topics,
  { id: projectId }: Project,
  discussion: string,
  entry: string,
): Promise<Refused | undefined> {
  const at = topics.talks && topicIn(topics.talks, projectId, discussion);
  const seen = { type: "seen", projectId, discussion, revision: at?.revision ?? 1 } as const;
  const { ok } = await discuss({ ...seen, entries: [entry] });
  return ok ? undefined : { reason: "storage", why: refusals.storage ?? "" };
}
