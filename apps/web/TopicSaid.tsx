import { ChevronRight, Ellipsis, Reply } from "lucide-react";
import {
  Fragment,
  memo,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Voice } from "../../packages/contracts/discussions";
import { moment, timeOf } from "../../packages/core/dates";
import type { MessageDelivery } from "../../packages/core/discussionInbox";
import {
  type Discussion,
  type Message,
  messageLinks,
  type Resolution,
} from "../../packages/core/discussions";
import { asSaid } from "../../packages/core/plainWords";
import { agentName, quoted } from "../../packages/core/requests";
import { toAgents, toOwner } from "../../packages/core/toOwner";
import {
  huesIn,
  issuesIn,
  nameIn,
  oneLine,
  placesIn,
  type Run,
  runWords,
  type Said,
  type Written,
} from "../../packages/core/topics";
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
    ...say(
      silent,
      "will see it the next time it checks in",
      "will see it the next time they check in",
    ),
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
export function Text({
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
    <p className="talk-text" dir="auto">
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
  /** It's written to the owner (B148). */
  yours: boolean;
};
/** Whom a message is for, in words: the agents it is put to, or anyone who knows. */
export const whomWords = (whom: readonly string[] | undefined) =>
  whom && (whom.length ? `To ${names(whom.map(agentName))}` : "To anyone");
/**
 * What is written to the owner says so for good, and so does what an agent asks someone else, so
 * that the two are never mixed up (B148).
 */
export const Marks = ({ yours, whom }: { yours: boolean; whom?: string | undefined }) => (
  <>
    {yours && <em className="talk-yours">To you</em>}
    {whom && <em>{whom}</em>}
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
/** The time of day, since a line of its own says which day it was. */
const When = ({ at, number }: { at: string; number?: number }) => (
  <time dateTime={at} title={number ? `Message ${number}, ${moment(at)}` : moment(at)}>
    {timeOf(at)}
  </time>
);
const Ago = ({ at, now }: { at: string; now: number }) => (
  <time dateTime={at} title={moment(at)}>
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
/** How wide the menu of a message can get, so that it never sticks out at the left. */
const menuWidth = 300;
/**
 * A message as chat apps show it (B148): the owner's at the right, and an agent's at the left under
 * its name. Of several in a row by one agent only the first has the name and the face.
 */
const MessageRow = memo(function MessageRow({
  one: { message: m, to, reads, by },
  d,
  title,
  live,
  model,
  target,
  far,
  first,
  hue,
  acts,
  ...marks
}: Omit<RowProps<"message">, "now"> & {
  target: boolean;
  far: string;
  /** It doesn't go on from the one above. */
  first: boolean;
  /** Which color its writer has here. */
  hue: number;
  whom: string | undefined;
  acts: Acts;
}) {
  const own = by.kind === "Owner";
  const id = useId();
  const { open, setOpen, box, toggle, pick } = usePopup();
  const menu = useRef<HTMLDivElement>(null);
  // On a low window it can open past the edge.
  useLayoutEffect(() => {
    if (open) menu.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const [at, place] = useState({ above: false, shift: 0, known: false });
  const name = nameIn(by);
  const got = open && acts.reach(m);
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
        data-first={first || undefined}
        data-yours={marks.yours || undefined}
        data-hue={hue}
        data-target={target || undefined}
        data-initial-focus={target || undefined}
        aria-label={`Message ${m.number}`}
        tabIndex={-1}
      >
        {own ? (
          <span className="sr-only">You</span>
        ) : first ? (
          <>
            <span className="talk-face" aria-hidden="true">
              {[...name][0]?.toUpperCase()}
            </span>
            <p className="talk-by">
              <b>
                <Who by={by} title={title} />
              </b>
              {model && (
                <>
                  {" "}
                  <small>
                    <bdi>{model}</bdi>
                  </small>
                </>
              )}
              <Marks {...marks} />
            </p>
          </>
        ) : (
          <span className="sr-only">{name}</span>
        )}
        <div className="talk-row">
          <div className="talk-bubble">
            {to && (
              <button type="button" className="talk-to" onClick={() => acts.show(to.id)}>
                <b>{to.by.kind === "Owner" ? "You" : nameIn(to.by)}</b>
                <span className="sr-only"> wrote: </span>
                <bdi>{oneLine(asSaid(to.by, to.body))}</bdi>
              </button>
            )}
            <Text text={asSaid(m.by, m.body)} {...{ ...live, d }} show={acts.show} />
            {m.answer && d.kind !== "update" && (
              <small>Meant as the {outcomeName(d).toLowerCase()}</small>
            )}
            <When at={m.at} number={m.number} />
          </div>
          <div className="talk-do">
            <button
              type="button"
              className="talk-dots"
              aria-label={`Reply to ${own ? "your message" : name}`}
              title="Reply"
              onClick={() => acts.reply(m)}
            >
              <Reply size={16} aria-hidden="true" />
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
                  const dots = e.currentTarget.getBoundingClientRect();
                  const all = e.currentTarget.closest(".ip-scroll")?.getBoundingClientRect();
                  place({
                    above: !!all && all.bottom - dots.bottom < 200 && dots.top - all.top > 200,
                    // What the menu has stays while it's open, also when something is read meanwhile.
                    known: [by, ...m.acknowledged].some((v) => v.kind === "Owner"),
                    shift: all ? Math.max(0, menuWidth - (dots.right - all.left)) : 0,
                  });
                  setOpen(!open);
                }}
              >
                <Ellipsis size={16} aria-hidden="true" />
              </button>
              <div
                ref={menu}
                id={id}
                className="popup"
                hidden={!open}
                data-above={at.above || undefined}
                style={{ right: -at.shift }}
              >
                {open && (
                  <>
                    <p>
                      Message {m.number}, {moment(m.at)}
                      {got &&
                        [...readWords(got), ...awayWords(got)].map((words) => (
                          <span key={words}>{words}</span>
                        ))}
                    </p>
                    {!at.known && (
                      <button type="button" onClick={() => pick(() => acts.seenIt(m))}>
                        Mark as read
                      </button>
                    )}
                    <button type="button" onClick={() => pick(() => acts.copy(m))}>
                      Copy link
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
        {far && (
          <small className="talk-far">
            <bdi>{far}</bdi>
          </small>
        )}
      </li>
    </>
  );
});

function Outcome({
  one: { id, by, at, outcome, changed, from },
  d,
  title,
  live,
  model,
  target,
  show,
  yours,
}: Omit<RowProps<"closed">, "now"> & { target: boolean; show: Acts["show"] }) {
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
          , <When at={at} />
        </small>
        <Marks yours={yours} />
      </p>
      <Text text={asSaid(outcome.by, outcome.text)} {...text} />
      <p className="talk-why">Why</p>
      <Text text={asSaid(outcome.by, outcome.rationale)} {...text} />
      {from && <TakenFrom from={from} show={show} />}
    </li>
  );
}
const TakenFrom = ({ from, show }: { from: Message; show: Acts["show"] }) => (
  <button type="button" className="text-link talk-to" onClick={() => show(from.id)}>
    Taken from {from.by.kind === "Owner" ? "your message" : `${nameIn(from.by)}'s message`}:{" "}
    <bdi>{quoted(asSaid(from.by, from.body), 80)}</bdi>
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
          Closed by <Who by={outcome.by} title={title} amid />, <Ago at={outcome.at} now={now} />
        </small>
        <Marks yours={toOwner(d).has(outcome.id)} />
      </p>
      <Text text={asSaid(outcome.by, outcome.text)} {...text} />
      <Text text={asSaid(outcome.by, outcome.rationale)} before={<b>Why: </b>} {...text} />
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
  title,
  live,
  projects,
  home,
  openItem,
  target,
  show,
  yours,
}: Omit<RowProps<Exclude<Said["is"], "message">>, "now"> &
  InProjects & { target: boolean; show: Acts["show"] }) {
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
        if (one.item === null) return "made this a topic about the whole project again";
        const p = projects.find((p) => p.id === ((one.is !== "moved" && one.project) || home.id));
        const { items, keys } = p ? issuesIn(p) : {};
        const item = items?.get(one.item);
        const did = { made: "created", linked: "linked", moved: "moved this to" }[one.is];
        // It can be gone, or so new that this window doesn't have it yet.
        if (!p || !item) return `${did} an issue Hub can't show right now`;
        return (
          <>
            {one.is === "made" ? "created an issue from this topic:" : did}{" "}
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
    <li
      className="talk-event"
      data-entry={one.id}
      data-target={target || undefined}
      data-initial-focus={target || undefined}
      tabIndex={-1}
    >
      <div>
        <Who by={one.by} title={title} /> {words()}{" "}
        <small>
          <When at={one.at} />
        </small>{" "}
        {one.is === "reopened" && <Marks yours={yours} />}
      </div>
      {one.is === "reopened" && (
        <Text text={asSaid(one.by, one.reason)} {...{ ...live, d, show }} />
      )}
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
  topic,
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
  topic: Written;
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
  const { d } = topic;
  const [theirs, others] = [toOwner(d), toAgents(d)];
  const begins = new Map(runs.map((run) => [run.id, run]));
  const folded = new Set(runs.flatMap((run) => (open.has(run.id) ? [] : run.ids)));
  const places = placesIn(topic, flow, { fresh, runs, folded, now });
  const hue = huesIn(d);
  const lastOwn = d.messages.filter((m) => m.by.kind === "Owner").at(-1)?.id;
  const row = (one: Said) => {
    const props = { d, title, model: modelOf(one.by), yours: theirs.has(one.id) };
    if (one.is === "message") {
      const m = one.message;
      // Most have no link in them, and needn't draw again when another topic goes on.
      const links = messageLinks(m.body).length > 0;
      return (
        <MessageRow
          {...{ ...props, one, acts }}
          whom={whomWords(others.get(one.id))}
          first={!!places.get(one.id)?.first}
          hue={hue(one.by)}
          live={links ? live : nowhere}
          target={one.id === target}
          far={m.by.kind === "Owner" && one.id !== lastOwn ? "" : farWords(m, d, reach)}
        />
      );
    }
    const { show } = acts;
    if (one.is === "closed" && one.id !== above)
      return <Outcome {...{ ...props, one, live, show }} target={one.id === target} />;
    return (
      <Deed
        {...{ ...props, model: undefined, one, live, show, ...deeds }}
        target={one.id === target}
      />
    );
  };
  return (
    <ol className="talk-flow" aria-labelledby={labelledBy}>
      {flow.map((one) => {
        const run = begins.get(one.id);
        const place = places.get(one.id);
        return (
          <Fragment key={one.id}>
            {place?.day && <li className="talk-day">{place.day}</li>}
            {place?.fresh && <li className="talk-fresh">New messages</li>}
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
