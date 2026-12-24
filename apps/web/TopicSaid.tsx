import { ChevronRight, Ellipsis } from "lucide-react";
import { Fragment, memo, type ReactNode, useContext, useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Voice } from "../../packages/contracts/discussions";
import { moment } from "../../packages/core/dates";
import type { MessageDelivery } from "../../packages/core/discussionInbox";
import {
  type Discussion,
  type Message,
  messageLinks,
  type Resolution,
} from "../../packages/core/discussions";
import { agentName, quoted } from "../../packages/core/requests";
import { toOwner } from "../../packages/core/toOwner";
import { issuesIn, nameIn, type Run, runWords, type Said } from "../../packages/core/topics";
import { KeyText } from "./KeyText";
import { Config, Mark } from "./Settings";
import { outcomeName, readerWords, type Title } from "./TopicForms";
import { agoFrom } from "./time";
import { usePopup } from "./usePopup";

/* What was said and done in a topic, each as a row of it (B135). */

export const names = (list: readonly string[]) =>
  list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

type To = Exclude<MessageDelivery["to"], { kind: "Owner" }>;
/**
 * How far a message got. That it was delivered doesn't mean that anyone is there (PH-15). `silent`
 * says of one with access whether Hub hasn't heard from it for hours.
 */
export function reachOf(
  m: Message,
  far: readonly MessageDelivery[],
  title: Title,
  silent: (to: To) => boolean = () => false,
) {
  const who = ({ to }: MessageDelivery) =>
    to.kind === "Owner" ? "" : agentName(to.name) + (to.project ? ` in ${title(to.project)}` : "");
  const of = (state: MessageDelivery["state"]) =>
    far.filter((one) => one.state === state && one.to.kind !== "Owner").map(who);
  const seen = m.acknowledged.map((by) => (by.kind === "Owner" ? "you" : nameIn(by)));
  const read = [...new Set([...seen, ...of("acknowledged")])];
  const waits = (quiet: boolean) =>
    far
      .filter(({ to, state }) => state === "queued" && to.kind !== "Owner" && silent(to) === quiet)
      .map(who);
  return {
    ...{ read, delivered: of("delivered"), away: of("unavailable") },
    ...{ waiting: waits(false), silent: waits(true) },
  };
}
type Reach = ReturnType<typeof reachOf>;
const readWords = ({ read, delivered }: Reach) => [
  ...(read.length ? [`Read by ${names(read)}`] : []),
  ...(delivered.length ? [`Delivered to ${names(delivered)}`] : []),
];
/** "Systems hasn't seen this yet, and App isn't connected." Only one without access isn't connected. */
function awayWords({ waiting, silent, away }: Reach) {
  const say = (who: readonly string[], one: string, more: string) =>
    who.length ? [`${names(who)} ${who.length > 1 ? more : one}`] : [];
  const parts = [
    ...say(waiting, "hasn't seen this yet", "haven't seen this yet"),
    ...say(silent, "will see it when it next asks Hub", "will see it when they next ask Hub"),
    ...say(away, "isn't connected", "aren't connected"),
  ];
  const last = parts.pop();
  return last ? [`${parts.length ? `${parts.join(", ")}, and ` : ""}${last}.`] : [];
}

export type OpenMessage = (topic: string, message: string) => void;
export type Live = {
  /** What a link to a message leads to, when it is one that Hub has. */
  find: (topic: string, message: string) => { d: Discussion; m: Message } | undefined;
  open: OpenMessage;
};
/** A message of the topic by its number, as in "see #28". */
const numbered = /(?<![\w/#&])#(\d{1,4})(?![\w-])/g;
/** Text in which the numbers of messages that are there lead to them, and issue numbers to issues. */
function Numbers({ text, d, show }: { text: string; d: Discussion; show: Acts["show"] }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const link of text.matchAll(numbered)) {
    const m = d.messages.find((one) => one.number === Number(link[1]));
    if (!m) continue;
    parts.push(
      <KeyText key={`before:${link.index}`} text={text.slice(from, link.index)} />,
      <button
        key={link.index}
        type="button"
        className="text-link talk-number"
        title={
          m.by.kind === "Owner"
            ? `Message ${m.number}, from you`
            : `Message ${m.number}, from ${nameIn(m.by)}`
        }
        onClick={() => show(m.id)}
      >
        {link[0]}
      </button>,
    );
    from = link.index + link[0].length;
  }
  return (
    <>
      {parts}
      <KeyText text={text.slice(from)} />
    </>
  );
}
/**
 * A message as written. A link to another message or its number opens it, and an issue number opens
 * the issue (B127). Nothing else is live.
 */
function Text({
  text,
  find,
  open,
  before,
  ...numbers
}: Live & { text: string; before?: ReactNode; d: Discussion; show: Acts["show"] }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const link of messageLinks(text)) {
    const at = find(link.discussion, link.message);
    if (!at) continue;
    const whose = at.m.by.kind === "Owner" ? "Your message" : `Message from ${nameIn(at.m.by)}`;
    parts.push(
      <Numbers key={`before:${link.at}`} text={text.slice(from, link.at)} {...numbers} />,
      <button
        key={link.at}
        type="button"
        className="text-link"
        data-nav={`message:${link.message}`}
        onClick={() => open(at.d.id, at.m.id)}
      >
        {whose} in {quoted(at.d.subject)}
      </button>,
    );
    from = link.at + link.text.length;
  }
  return (
    <p className="talk-text">
      {before}
      {parts}
      <Numbers text={text.slice(from)} {...numbers} />
    </p>
  );
}

type RowProps<Is extends Said["is"]> = {
  one: Extract<Said, { is: Is }>;
  d: Discussion;
  now: number;
  title: Title;
  live: Live;
  model: string | undefined;
  /** It came since the owner was here last. */
  fresh: boolean;
  /** It's written to the owner (B148). */
  yours: boolean;
};
/** What is written to the owner says so for good, and not only while it's new. */
const Marks = ({ yours, fresh }: { yours: boolean; fresh?: boolean }) => (
  <>
    {yours && <em className="talk-yours">To you</em>}
    {fresh && <em>New</em>}
  </>
);
/** Who wrote something, with the project when that is another one than the topic's. */
/** `amid` is for the middle of a sentence. */
function Who({ by, title, amid }: { by: Voice; title: Title; amid?: true }) {
  return (
    <>
      <bdi>{amid && by.kind === "Owner" ? "you" : nameIn(by)}</bdi>
      {by.kind === "Agent" && by.project && (
        <>
          {" "}
          from <bdi>{title(by.project)}</bdi>
        </>
      )}
    </>
  );
}
const When = ({ at, now, number }: { at: string; now: number; number?: number }) => (
  <time dateTime={at} title={number ? `Message ${number}, ${moment(at)}` : moment(at)}>
    {agoFrom(Date.parse(at), now)}
  </time>
);

/** What a message can do, the same functions for as long as its topic is open. */
export type Acts = {
  /** Goes to another message of the topic. */
  show: (id: string) => void;
  reply: (m: Message) => void;
  seenIt: (m: Message) => void;
  copy: (m: Message) => void;
  /** Opens a long run between agents, or folds it again. */
  fold: (run: string) => void;
  /** How far a message got. It takes a while, so it is worked out only for what says it. */
  reach: (m: Message) => Reach;
};
/**
 * How far the owner's words got shows at once, and why a question gets no answer. The rest is there
 * for whoever asks.
 */
function farWords(m: Message, d: Discussion, reach: Acts["reach"]) {
  const own = m.by.kind === "Owner";
  const waits = d.state === "open" && !d.answered && m.id === d.id;
  if (!own && !waits) return "";
  const got = reach(m);
  const away = waits || d.state !== "resolved" ? awayWords(got) : [];
  return [...(own ? readWords(got) : []), ...away].join(". ");
}
const MessageRow = memo(function MessageRow({
  one: { message: m, to, reads, by },
  d,
  now,
  title,
  live,
  model,
  target,
  far,
  acts,
  ...marks
}: RowProps<"message"> & { target: boolean; far: string; acts: Acts }) {
  const own = by.kind === "Owner";
  const id = useId();
  const { open, setOpen, box, toggle, pick } = usePopup();
  const [above, setAbove] = useState(false);
  const name = nameIn(by);
  const got = open && acts.reach(m);
  const known = [by, ...m.acknowledged].some((v) => v.kind === "Owner");
  return (
    <>
      {reads.map((share) => (
        <li key={share.id} className="talk-line">
          <bdi>{readerWords(share, title)}</bdi> can read this from here on
        </li>
      ))}
      <li
        className="talk-said"
        data-entry={m.id}
        data-own={own || undefined}
        data-target={target || undefined}
        data-initial-focus={target || undefined}
        aria-label={`Message ${m.number}`}
        tabIndex={-1}
      >
        <span className="talk-face" aria-hidden="true">
          {[...name][0]?.toUpperCase()}
        </span>
        <div>
          <p className="talk-by">
            <b>
              <Who by={by} title={title} />
            </b>{" "}
            <small>
              <When at={m.at} now={now} number={m.number} />
              {model && (
                <>
                  , <bdi>{model}</bdi>
                </>
              )}
              {far && (
                <>
                  . <bdi>{far}</bdi>
                </>
              )}
            </small>
            <Marks {...marks} />
          </p>
          {to && (
            <button type="button" className="text-link talk-to" onClick={() => acts.show(to.id)}>
              {to.by.kind === "Owner" ? "You wrote" : `To ${nameIn(to.by)}`}:{" "}
              <bdi>{quoted(to.body, 80)}</bdi>
            </button>
          )}
          <Text text={m.body} {...{ ...live, d }} show={acts.show} />
          {m.answer && d.kind !== "update" && (
            <small>Meant as the {outcomeName(d).toLowerCase()}</small>
          )}
        </div>
        <div className="talk-do">
          <button type="button" className="text-link" onClick={() => acts.reply(m)}>
            Reply<span className="sr-only"> to {own ? "your message" : name}</span>
          </button>
          <div ref={box}>
            <button
              ref={toggle}
              type="button"
              className="talk-dots"
              aria-label="More for this message"
              title="More for this message"
              aria-expanded={open}
              aria-controls={id}
              onClick={(e) => {
                const at = e.currentTarget.getBoundingClientRect();
                const all = e.currentTarget.closest(".ip-scroll")?.getBoundingClientRect();
                setAbove(!!all && all.bottom - at.bottom < 200 && at.top - all.top > 200);
                setOpen(!open);
              }}
            >
              <Ellipsis size={16} aria-hidden="true" />
            </button>
            <div id={id} className="popup" hidden={!open} data-above={above || undefined}>
              {open && (
                <>
                  <p>
                    Message {m.number}, {moment(m.at)}
                    {got &&
                      [...readWords(got), ...awayWords(got)].map((words) => (
                        <span key={words}>{words}</span>
                      ))}
                  </p>
                  {!known && (
                    <button type="button" onClick={() => pick(() => acts.seenIt(m))}>
                      Mark as seen
                    </button>
                  )}
                  <button type="button" onClick={() => pick(() => acts.copy(m))}>
                    Copy a link to this message
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </li>
    </>
  );
});

function Outcome({
  one: { id, by, at, outcome, changed, from },
  d,
  now,
  title,
  live,
  model,
  target,
  show,
  ...marks
}: RowProps<"closed"> & { target: boolean; show: Acts["show"] }) {
  const text = { ...live, d, show };
  return (
    <li
      className="talk-outcome"
      data-entry={id}
      data-ended={!!outcome.ended}
      data-target={target || undefined}
      tabIndex={-1}
    >
      <p className="talk-by">
        <b>{outcomeName(d)}</b>{" "}
        <small>
          {changed ? "Changed" : "Closed"} by <Who by={by} title={title} amid />
          {model && (
            <>
              , <bdi>{model}</bdi>
            </>
          )}
          , <When at={at} now={now} />
        </small>
        <Marks {...marks} />
      </p>
      <Text text={outcome.text} {...text} />
      <p className="talk-why">Why</p>
      <Text text={outcome.rationale} {...text} />
      {from && <TakenFrom from={from} show={show} />}
    </li>
  );
}
const TakenFrom = ({ from, show }: { from: Message; show: Acts["show"] }) => (
  <button type="button" className="text-link talk-to" onClick={() => show(from.id)}>
    Taken from {from.by.kind === "Owner" ? "your message" : `${nameIn(from.by)}'s message`}:{" "}
    <bdi>{quoted(from.body, 80)}</bdi>
  </button>
);

type InProjects = {
  projects: readonly Project[];
  home: Project;
  openItem: (p: Project, item: string) => void;
};
/** So many linked issues are named at once. */
const issuesNamed = 3;
/**
 * The answer a closed topic has, over all that led to it: what it is, why, who gave it and which
 * message it came from, with the issues the topic is linked to.
 */
export function Standing({
  outcome,
  d,
  now,
  title,
  live,
  show,
  projects,
  home,
  openItem,
}: {
  outcome: Resolution;
  d: Discussion;
  now: number;
  title: Title;
  live: Live;
  show: Acts["show"];
} & InProjects) {
  const [all, setAll] = useState(false);
  const name = outcomeName(d);
  const from = d.messages.find((m) => m.id === outcome.answer);
  const text = { ...live, d, show };
  const linked = d.items.flatMap((one) => {
    const p = projects.find((p) => p.id === (one.project ?? home.id));
    const { items, keys } = p ? issuesIn(p) : {};
    const item = items?.get(one.id);
    return p && item ? [{ p, item, key: keys?.get(item.id) }] : [];
  });
  const shown = all || linked.length <= issuesNamed ? linked : linked.slice(0, issuesNamed);
  const more = linked.length - shown.length;
  return (
    <section className="talk-stands" aria-label={name} data-ended={!!outcome.ended}>
      <p className="talk-by">
        <b>
          {outcome.ended
            ? `The ${name.toLowerCase()} until ${outcome.ended.how === "reopened" ? "this was reopened" : "it was changed"}`
            : name}
        </b>{" "}
        <small>
          Closed by <Who by={outcome.by} title={title} amid />, <When at={outcome.at} now={now} />
        </small>
        <Marks yours={toOwner(d).has(outcome.id)} />
      </p>
      <Text text={outcome.text} {...text} />
      <Text text={outcome.rationale} before={<b>Why: </b>} {...text} />
      {from && <TakenFrom from={from} show={show} />}
      {linked.length > 0 && (
        <p className="talk-issues">
          {linked.length === 1 ? "Issue: " : "Issues: "}
          {shown.map(({ p, item, key }, i) => (
            <Fragment key={item.id}>
              {i > 0 && (i === shown.length - 1 && !more ? " and " : ", ")}
              <button
                type="button"
                className="text-link"
                title={item.title}
                data-nav={`stands-issue:${item.id}`}
                onClick={() => openItem(p, item.id)}
              >
                {key}
                <span className="sr-only"> {item.title}</span>
              </button>
            </Fragment>
          ))}
          {more > 0 && (
            <>
              {" and "}
              <button type="button" className="text-link" onClick={() => setAll(true)}>
                {more} more
              </button>
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** What was done in a topic and isn't something to read: one line. */
function Deed({
  one,
  d,
  now,
  title,
  live,
  projects,
  home,
  openItem,
  show,
}: Omit<RowProps<Exclude<Said["is"], "message">>, "fresh" | "yours"> &
  InProjects & { show: Acts["show"] }) {
  const { stages } = useContext(Config);
  const words = () => {
    switch (one.is) {
      case "closed": {
        const name = outcomeName(d).toLowerCase();
        return one.changed
          ? `changed the ${name} to the one at the top`
          : `closed this topic with the ${name} at the top`;
      }
      case "reopened":
        return "reopened this topic";
      case "shared":
        return (
          <>
            shared {{ start: "all of ", later: "part of ", now: "" }[one.from]}this topic with{" "}
            <bdi>{readerWords(one.share, title)}</bdi>
            {one.from === "now" && ", from here on"}
          </>
        );
      case "unshared":
        return (
          <>
            stopped sharing this topic with <bdi>{readerWords(one.share, title)}</bdi>
          </>
        );
      default: {
        const p = projects.find((p) => p.id === (one.project ?? home.id));
        const { items, keys } = p ? issuesIn(p) : {};
        const item = items?.get(one.item);
        const made = one.is === "made";
        // It can be gone, or so new that this window doesn't have it yet.
        if (!p || !item) return `${made ? "made" : "linked"} an issue Hub can't show right now`;
        return (
          <>
            {made ? "made an issue from this topic:" : "linked"}{" "}
            <button
              type="button"
              className="text-link"
              data-nav={`topic-issue:${item.id}`}
              onClick={() => openItem(p, item.id)}
            >
              {keys?.get(item.id)} <bdi>{item.title}</bdi>
            </button>
            ,{" "}
            <small>
              <Mark rows={stages} id={item.stageId ?? item.stage} />,
            </small>
          </>
        );
      }
    }
  };
  return (
    <li className="talk-event" data-entry={one.id} tabIndex={-1}>
      <div>
        <Who by={one.by} title={title} /> {words()}{" "}
        <small>
          <When at={one.at} now={now} />
        </small>
      </div>
      {one.is === "reopened" && <Text text={one.reason} {...{ ...live, d, show }} />}
    </li>
  );
}

/** Many messages between agents as one line, which opens where it is (B148). */
function Folded({
  run,
  fresh,
  open,
  toggle,
}: {
  run: Run;
  fresh: number;
  open: boolean;
  toggle: (id: string) => void;
}) {
  return (
    <li className="talk-fold" data-entry={open ? undefined : run.id} data-fold={run.id}>
      <button type="button" aria-expanded={open} onClick={() => toggle(run.id)}>
        <ChevronRight size={16} aria-hidden="true" />
        <span>
          <bdi>{runWords(run)}</bdi>
        </span>
        {fresh > 0 && <em>{fresh} new</em>}
      </button>
    </li>
  );
}

/** All of a topic, which draws again only when something in it does and not for each letter typed. */
export const Flow = memo(function Flow({
  labelledBy,
  flow,
  d,
  now,
  title,
  live,
  modelOf,
  fresh,
  runs,
  open,
  target,
  above,
  reach,
  acts,
  ...deeds
}: {
  labelledBy: string;
  flow: readonly Said[];
  d: Discussion;
  now: number;
  title: Title;
  live: Live;
  modelOf: (by: Voice) => string | undefined;
  /** What came since the owner was here last. */
  fresh: ReadonlySet<string>;
  /** What folds into one line, and which of those the owner has opened. */
  runs: readonly Run[];
  open: ReadonlySet<string>;
  /** The message that something led to. */
  target: string | undefined;
  /** The answer that shows over the messages, so that one line is enough of it here. */
  above: string | undefined;
  /** As `acts` has it, but another one when something got further. */
  reach: Acts["reach"];
  acts: Acts;
} & InProjects) {
  const theirs = toOwner(d);
  const first = new Map(runs.map((run) => [run.id, run]));
  const folded = new Set(runs.flatMap((run) => (open.has(run.id) ? [] : run.ids)));
  const row = (one: Said) => {
    const props = { d, now, title, model: modelOf(one.by) };
    const marks = { fresh: fresh.has(one.id), yours: theirs.has(one.id) };
    if (one.is === "message") {
      // Most have no link in them, and needn't draw again when another topic goes on.
      const links = messageLinks(one.message.body).length > 0;
      return (
        <MessageRow
          {...{ ...props, ...marks, one, acts }}
          live={links ? live : nowhere}
          target={one.id === target}
          far={farWords(one.message, d, reach)}
        />
      );
    }
    const { show } = acts;
    if (one.is === "closed" && one.id !== above)
      return <Outcome {...{ ...props, ...marks, one, live, show }} target={one.id === target} />;
    return <Deed {...{ ...props, one, live, show, ...deeds }} />;
  };
  return (
    <ol className="talk-flow" aria-labelledby={labelledBy}>
      {flow.map((one) => {
        const run = first.get(one.id);
        return (
          <Fragment key={one.id}>
            {run && (
              <Folded
                run={run}
                fresh={run.ids.filter((id) => fresh.has(id)).length}
                open={open.has(run.id)}
                toggle={acts.fold}
              />
            )}
            {!folded.has(one.id) && row(one)}
          </Fragment>
        );
      })}
    </ol>
  );
});
const nowhere: Live = { find: () => undefined, open: () => {} };
