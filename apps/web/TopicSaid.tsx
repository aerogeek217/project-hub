import { Ellipsis } from "lucide-react";
import { memo, type ReactNode, useContext, useId, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Voice } from "../../packages/contracts/discussions";
import type { MessageDelivery } from "../../packages/core/discussionInbox";
import { type Discussion, type Message, messageLinks } from "../../packages/core/discussions";
import { agentName, quoted } from "../../packages/core/requests";
import { issuesIn, nameIn, type Said } from "../../packages/core/topics";
import { KeyText } from "./KeyText";
import { Config, Mark } from "./Settings";
import { outcomeName, readerWords, type Title } from "./TopicForms";
import { agoFrom, moment } from "./time";
import { usePopup } from "./usePopup";

/* What was said and done in a topic, each as a row of it (B135). */

export const names = (list: readonly string[]) =>
  list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;

/** How far a message got. That it was delivered doesn't mean that anyone is there (PH-15). */
export function reachOf(m: Message, far: readonly MessageDelivery[], title: Title) {
  const who = ({ to }: MessageDelivery) =>
    to.kind === "Owner" ? "" : agentName(to.name) + (to.project ? ` in ${title(to.project)}` : "");
  const of = (state: MessageDelivery["state"]) =>
    far.filter((one) => one.state === state && one.to.kind !== "Owner").map(who);
  const seen = m.acknowledged.map((by) => (by.kind === "Owner" ? "you" : nameIn(by)));
  const read = [...new Set([...seen, ...of("acknowledged")])];
  return { read, delivered: of("delivered"), waiting: of("queued"), away: of("unavailable") };
}
type Reach = ReturnType<typeof reachOf>;
const readWords = ({ read, delivered }: Reach) => [
  ...(read.length ? [`Read by ${names(read)}`] : []),
  ...(delivered.length ? [`Delivered to ${names(delivered)}`] : []),
];
/** "Systems hasn't seen this yet, and App isn't connected." */
function awayWords({ waiting, away }: Reach) {
  const parts = [
    ...(waiting.length
      ? [`${names(waiting)} ${waiting.length > 1 ? "haven't" : "hasn't"} seen this yet`]
      : []),
    ...(away.length ? [`${names(away)} ${away.length > 1 ? "aren't" : "isn't"} connected`] : []),
  ];
  return parts.length ? [`${parts.join(", and ")}.`] : [];
}

export type OpenMessage = (topic: string, message: string) => void;
export type Live = {
  /** What a link to a message leads to, when it is one that Hub has. */
  find: (topic: string, message: string) => { d: Discussion; m: Message } | undefined;
  open: OpenMessage;
};
/**
 * A message as written. A link to another message opens it, and so does an issue number (B127).
 * Nothing else is live.
 */
function Text({ text, find, open }: Live & { text: string }) {
  const parts: ReactNode[] = [];
  let from = 0;
  for (const link of messageLinks(text)) {
    const at = find(link.discussion, link.message);
    if (!at) continue;
    const whose = at.m.by.kind === "Owner" ? "Your message" : `Message from ${nameIn(at.m.by)}`;
    parts.push(
      <KeyText key={`before:${link.at}`} text={text.slice(from, link.at)} />,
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
      {parts}
      <KeyText text={text.slice(from)} />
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
};
/** Who wrote something, with the project when that is another one than the topic's. */
function Who({ by, title }: { by: Voice; title: Title }) {
  return (
    <>
      <bdi>{nameIn(by)}</bdi>
      {by.kind === "Agent" && by.project && (
        <>
          {" "}
          from <bdi>{title(by.project)}</bdi>
        </>
      )}
    </>
  );
}
const When = ({ at, now }: { at: string; now: number }) => (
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
  return [...(own ? readWords(got) : []), ...away].join(" · ");
}
const MessageRow = memo(function MessageRow({
  one: { message: m, to, reads, by },
  d,
  now,
  title,
  live,
  model,
  fresh,
  target,
  far,
  acts,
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
              <When at={m.at} now={now} />
              {[model, far].map(
                (words) =>
                  words && (
                    <span key={words}>
                      {" · "}
                      <bdi>{words}</bdi>
                    </span>
                  ),
              )}
            </small>
            {fresh && <em>New</em>}
          </p>
          {to && (
            <button type="button" className="text-link talk-to" onClick={() => acts.show(to.id)}>
              To {to.by.kind === "Owner" ? "you" : nameIn(to.by)}: <bdi>{quoted(to.body, 80)}</bdi>
            </button>
          )}
          <Text text={m.body} {...live} />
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
                    {moment(m.at)}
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
  fresh,
  show,
}: RowProps<"closed"> & { show: (id: string) => void }) {
  return (
    <li className="talk-outcome" data-entry={id} data-ended={!!outcome.ended} tabIndex={-1}>
      <p className="talk-by">
        <b>{outcomeName(d)}</b>{" "}
        <small>
          {changed ? "Changed" : "Closed"} by <Who by={by} title={title} />
          {model && (
            <>
              {" · "}
              <bdi>{model}</bdi>
            </>
          )}
          {" · "}
          <When at={at} now={now} />
        </small>
        {fresh && <em>New</em>}
      </p>
      <Text text={outcome.text} {...live} />
      <p className="talk-why">Why</p>
      <Text text={outcome.rationale} {...live} />
      {from && (
        <button type="button" className="text-link talk-to" onClick={() => show(from.id)}>
          Taken from {from.by.kind === "Owner" ? "your message" : `${nameIn(from.by)}'s message`}:{" "}
          <bdi>{quoted(from.body, 80)}</bdi>
        </button>
      )}
    </li>
  );
}

/** What was done in a topic and isn't something to read: one line. */
function Deed({
  one,
  now,
  title,
  live,
  projects,
  home,
  openItem,
}: RowProps<Exclude<Said["is"], "message" | "closed">> & {
  projects: readonly Project[];
  home: Project;
  openItem: (p: Project, item: string) => void;
}) {
  const { stages } = useContext(Config);
  const words = () => {
    switch (one.is) {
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
        if (!p || !item) return `${made ? "made" : "linked"} an issue that isn't in Hub any more`;
        return (
          <>
            {made ? "made an issue from this topic:" : "linked"}{" "}
            <button
              type="button"
              className="text-link"
              data-nav={`topic-issue:${item.id}`}
              onClick={() => openItem(p, item.id)}
            >
              {keys?.get(item.id)} · <bdi>{item.title}</bdi>
            </button>{" "}
            <small>
              <Mark rows={stages} id={item.stageId ?? item.stage} /> ·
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
      {one.is === "reopened" && <Text text={one.reason} {...live} />}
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
  target,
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
  /** The message that something led to. */
  target: string | undefined;
  /** As `acts` has it, but another one when something got further. */
  reach: Acts["reach"];
  acts: Acts;
  projects: readonly Project[];
  home: Project;
  openItem: (p: Project, item: string) => void;
}) {
  return (
    <ol className="talk-flow" aria-labelledby={labelledBy}>
      {flow.map((one) => {
        const props = {
          ...{ d, now, title, model: modelOf(one.by), fresh: fresh.has(one.id) },
        };
        if (one.is === "message") {
          // Most have no link in them, and needn't draw again when another topic goes on.
          const links = messageLinks(one.message.body).length > 0;
          return (
            <MessageRow
              key={one.id}
              {...{ ...props, one, acts }}
              live={links ? live : nowhere}
              target={one.id === target}
              far={farWords(one.message, d, reach)}
            />
          );
        }
        if (one.is === "closed")
          return <Outcome key={one.id} {...{ ...props, one, live }} show={acts.show} />;
        return <Deed key={one.id} {...{ ...props, one, live, ...deeds }} />;
      })}
    </ol>
  );
});
const nowhere: Live = { find: () => undefined, open: () => {} };
