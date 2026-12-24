import { ArrowDown, ArrowLeft, Ellipsis, X } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Told } from "../../packages/contracts/crew";
import {
  type DiscussionInput,
  discussionLimits,
  type Voice,
} from "../../packages/contracts/discussions";
import { saidBy } from "../../packages/core/crew";
import { deliveries } from "../../packages/core/discussionInbox";
import {
  type Discussion,
  fold,
  type Message,
  messageLink,
  type Share,
  sharedWith,
} from "../../packages/core/discussions";
import { quoted } from "../../packages/core/requests";
import {
  firstNew,
  nameIn,
  namesFor,
  newIn,
  peopleWords,
  saidIn,
  standsWords,
  type Talk,
  type Topic,
  type Waiting,
  waitsFor,
} from "../../packages/core/topics";
import { discuss, load } from "./catalog";
import { copyText } from "./copy";
import {
  isKept,
  type Refused,
  refusals,
  refusalWords,
  text,
  useKept,
  WriteForm,
} from "./DiscussionForm";
import { firstClick } from "./press";
import { ProjectDot } from "./TopBar";
import {
  CloseForm,
  type HasRead,
  LinkForm,
  MakeForm,
  outcomeName,
  type Panel,
  ReopenForm,
  readerWords,
  type Send,
  ShareForm,
  type Title,
  type Write,
} from "./TopicForms";
import { type Acts, Flow, type Live, names, type OpenMessage, reachOf } from "./TopicSaid";
import { useSame } from "./useCrew";
import { usePopup } from "./usePopup";
import { showEntry, useSight } from "./useSight";
import type { Topics } from "./useTopics";

/*
 * One topic of Messages (B135, PH-12 to PH-15): what was said and done in it, oldest first, and the
 * reply at the bottom. Agents' text is shown as it was written, never run.
 */

/** Where the unsent reply to a topic is kept. */
const replyIn = (topic: string) => `${topic}:reply`;
const readNow = (d: Discussion): HasRead => ({
  revision: d.revision,
  outcome: d.resolution?.id ?? null,
  readers: sharedWith(d).map((s) => `${s.project}/${fold(s.name ?? "")}`),
});
/** What others have written since, that is there to be read. */
function since(d: Discussion, revision: number) {
  const theirs = (x: { revision: number; by: Voice }) =>
    x.revision > revision && x.by.kind !== "Owner";
  return {
    messages: d.messages.filter(theirs),
    outcome: d.resolutions.some((r) => theirs(r) || (r.ended && theirs(r.ended))),
  };
}
/** What a write goes by: all of it when nothing new is there to read, else what was read. */
function goesBy(d: Discussion, read: HasRead): HasRead {
  const { messages, outcome } = since(d, read.revision);
  return messages.length || outcome ? read : readNow(d);
}
const panels: Record<Panel, string> = {
  close: "Close this topic",
  reopen: "Reopen this topic",
  link: "Link an issue to this topic",
  make: "Make an issue from this topic",
  share: "Share this topic",
};
const wider: Refused = { reason: "audience", why: refusals.audience ?? "" };
/** The model an agent named for itself, or that was named for its run. */
const modelOf = (told: readonly Told[], by: Voice) =>
  by.kind === "Agent" ? saidBy(told, by.name, by.session).model : undefined;
/** Who reads what is written next (PH-14). */
function audienceWords(d: Discussion, home: Project, title: Title) {
  const shares = sharedWith(d);
  const whole = [home.title, ...shares.filter((s) => !s.name).map((s) => title(s.project))];
  const single = shares.filter((s) => s.name).map((s) => readerWords(s, title));
  return `Every agent in ${names(whole)} can read this${single.length ? `, and so can ${names(single)}` : ""}.`;
}

/** A message to show, and whether it takes the focus. A new one shows it again. */
export type Aim = { message: string; focus?: true };
type TopicPaneProps = {
  topic: Topic;
  talk: Talk;
  topics: Topics;
  projects: readonly Project[];
  /** What agents said of themselves, such as their model (B130). */
  told: readonly Told[];
  /** Who is connected, and to which project. */
  grants: readonly { name: string; scope?: { projectId: string } | undefined }[];
  /** What in this topic waits for the owner. */
  waiting: readonly Waiting[];
  aim: Aim | undefined;
  now: number;
  /** In one column, the way to the list. */
  back: (() => void) | undefined;
  update: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  openMessage: OpenMessage;
};

export function TopicPane({
  topic,
  talk,
  topics,
  projects,
  told,
  grants,
  waiting,
  aim,
  now,
  back,
  update,
  openItem,
  openMessage,
}: TopicPaneProps) {
  const { d, project: home } = topic;
  const base = useId();
  const pane = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const titles = useSame(projects.map(({ id, title }) => ({ id, title })));
  const title = useCallback<Title>(
    (id) => titles.find((p) => p.id === id)?.title ?? "another project",
    [titles],
  );
  const { entries } = topic;
  const flow = useMemo(() => saidIn({ d, entries }), [d, entries]);
  const { seen } = talk;
  /** What was new when it came on screen. It stays marked while this is open. */
  const fresh = useRef(new Set<string>());
  for (const id of newIn(topic, seen)) fresh.current.add(id);
  const below = useSight(scroll, topic, seen, async (revision) => {
    const request = { type: "seen", projectId: home.id, discussion: d.id, revision } as const;
    return (await discuss(request)).ok;
  });

  // It opens at the message that was named, else at the first that is new, else at the end.
  const target = aim && d.messages.some((m) => m.id === aim.message) ? aim : undefined;
  const start = useRef(target?.message ?? firstNew(topic, seen));
  useLayoutEffect(() => {
    showEntry(scroll.current, start.current);
  }, []);
  /** Goes to a message, which takes the focus. */
  const show = (id: string | undefined) => {
    showEntry(scroll.current, id)?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const at = target && showEntry(scroll.current, target.message);
    if (target?.focus) at?.focus({ preventScroll: true });
  }, [target]);
  /** After the owner wrote: to the end, or first to what is new before it. */
  const wrote = useRef<{ entries: number; below: string | undefined }>(undefined);
  useLayoutEffect(() => {
    const at = wrote.current;
    if (!at || topic.entries.length <= at.entries) return;
    wrote.current = undefined;
    showEntry(scroll.current, at.below);
  }, [topic]);

  const [opened, setOpened] = useKept<{ panel: Panel; at: number; read: HasRead } | undefined>(
    `${d.id}:panel`,
    undefined,
  );
  // One that was left without a word in it is closed when the owner comes back.
  const [returned] = useState(() => !!opened && isKept(`${d.id}:${opened.panel}`));
  const [touched, setTouched] = useState(false);
  const form = returned || touched ? opened : undefined;
  const panel = form?.panel;
  const setPanel = (next: Panel | undefined) => {
    setTouched(true);
    setOpened(next && { panel: next, at: d.revision, read: readNow(d) });
  };
  /** The message a reply answers. Null is the topic as a whole. */
  const [toId, setToId] = useKept<string | null>(`${replyIn(d.id)}:to`, null);
  const to = d.messages.find((m) => m.id === toId && m.id !== d.id);
  /** Who could read the reply when it was begun. */
  const [begun, setBegun] = useKept<HasRead | undefined>(`${replyIn(d.id)}:read`, undefined);
  /** What each request was first sent with, so sending it again is the same write. */
  const sent = useRef<{ requestId: string; read: HasRead } | null>(null);
  /** Rises when a refusal showed the owner what is new. */
  const [caughtUp, setCaughtUp] = useState(0);
  const catchUp = useRef<() => void>(undefined);
  catchUp.current = () => {
    if (form) setOpened({ ...form, read: readNow(d) });
    if (begun) setBegun(readNow(d));
  };
  useEffect(() => {
    if (caughtUp) catchUp.current?.();
  }, [caughtUp]);
  const busy = useRef(false);
  const [said, setSaid] = useState<{ text: string; alert?: boolean }>({ text: "" });
  // Said with each write, so what was meant for one project is not read in another.
  const known = sharedWith(d).length ? { audience: "shared" as const } : {};
  const asks = d.kind !== "update";

  const write: Write = async ({ from = home.id, ...command }) => {
    const at = { entries: topic.entries.length, below: below[0] };
    const result = await discuss({ type: "write", command: { projectId: from, ...command } });
    if (result.ok) {
      wrote.current = at;
      if (result.project) update(result.project);
      return undefined;
    }
    if (result.reason !== "invalid" && result.reason !== "storage") {
      await topics.readOne(home.id);
      const rows = result.reason === "conflict" ? await load().catch(() => []) : [];
      const latest = rows.find((p) => p.id === from);
      if (latest) update(latest);
    }
    return { reason: result.reason, why: refusalWords(result.reason, result.why) };
  };
  /** Sends what a form says, going by what the owner had read. */
  const submit = async (
    make: Parameters<Send>[0],
    had: HasRead,
    requestId: string,
    more: { item?: Parameters<Write>[0]["item"]; from?: string | undefined } = {},
  ) => {
    const again = sent.current?.requestId === requestId ? sent.current : null;
    const now = again ?? { requestId, read: goesBy(d, had) };
    const action = typeof make === "function" ? make(now.read) : make;
    const says = action.type === "reply" || action.type === "reopen";
    if (says && readNow(d).readers.some((who) => !had.readers.includes(who))) {
      setCaughtUp((n) => n + 1);
      return wider;
    }
    sent.current = now;
    const { item, from } = more;
    const refused = await write({
      ...{ requestId, discussion: d.id, action, from },
      ...(item ? { item } : {}),
    });
    // Without an answer it may have been saved, so it stays as it was sent.
    if (refused?.reason === "storage") return refused;
    sent.current = null;
    if (refused) setCaughtUp((n) => n + 1);
    return refused;
  };
  const more = usePopup();
  const cancel = () => {
    setPanel(undefined);
    more.toggle.current?.focus();
  };
  const send: Send = async (make, requestId, more) => {
    const refused = await submit(make, form?.read ?? readNow(d), requestId, more);
    if (refused) return refused;
    setPanel(undefined);
    setSaid({ text: "" });
    pane.current?.querySelector<HTMLElement>("h2")?.focus();
    return undefined;
  };
  /** One click that writes, beside whatever form is open. */
  const act = async (action: DiscussionInput, done: string) => {
    if (busy.current) return;
    busy.current = true;
    const refused = await write({ requestId: crypto.randomUUID(), discussion: d.id, action });
    busy.current = false;
    setSaid(refused ? { text: refused.why, alert: true } : { text: done });
  };
  const seenIt = (m: Message) =>
    void act({ type: "acknowledge", message: m.id }, "Marked as seen.");
  const stop = (share: Share) =>
    void act(
      { type: "unshare", share: share.id },
      share.name
        ? `${readerWords(share, title)} can't read this any more.`
        : `Agents in ${readerWords(share, title)} can't read this any more.`,
    );
  const muted = talk.muted.has(d.id);
  const mute = async () => {
    const how = muted ? null : "mute";
    const { ok } = await discuss({
      ...{ type: "watch", projectId: home.id, discussion: d.id, how },
    });
    const done = how
      ? "Muted. Hub still tells you when someone asks you something here or mentions you."
      : "No longer muted.";
    setSaid(ok ? { text: done } : { text: "Hub couldn't save that. Try again.", alert: true });
  };

  const reach = useCallback(
    (m: Message) => {
      const { kept } = talk;
      if (!kept) return reachOf(m, [], title);
      const beside = {
        receipts: kept.receipts.filter((r) => r.entry === m.id),
        dealt: kept.dealt.filter((k) => k.id === d.id),
      };
      const here = (name: string, id: string | null) =>
        grants.some(
          (g) => fold(g.name) === fold(name) && (!g.scope || g.scope.projectId === (id ?? home.id)),
        );
      return reachOf(m, deliveries(d, m, namesFor(home, talk), beside, here), title);
    },
    [d, talk, home, grants, title],
  );
  const { rows } = topics;
  const live = useMemo((): Live => {
    const byId = new Map(rows.map((row) => [row.id, row.d]));
    return {
      find: (id, message) => {
        const there = byId.get(id);
        const m = there?.messages.find((one) => one.id === message);
        return there && m ? { d: there, m } : undefined;
      },
      open: (id, message) => latest.current.openMessage(id, message),
    };
  }, [rows]);
  const model = useCallback((by: Voice) => modelOf(told, by), [told]);
  const latest = useRef<Acts & { openMessage: OpenMessage }>(null as never);
  latest.current = {
    ...{ show, seenIt, reach, openMessage },
    reply: (m) => {
      setPanel(undefined);
      setToId(m.id === d.id ? null : m.id);
      requestAnimationFrame(() => document.getElementById(`${base}-reply`)?.focus());
    },
    copy: (m) => {
      const link = messageLink(d.id, m.id);
      setSaid({
        text: copyText(link) ? "Link copied." : `Hub couldn't copy the link. Here it is: ${link}`,
      });
    },
  };
  // The same ones all the time, so that a long topic isn't drawn again for a letter in the reply.
  const [acts] = useState<Acts>(() => ({
    show: (id) => latest.current.show(id),
    reply: (m) => latest.current.reply(m),
    seenIt: (m) => latest.current.seenIt(m),
    copy: (m) => latest.current.copy(m),
    reach: (m) => latest.current.reach(m),
  }));

  const standing = d.resolution;
  const name = outcomeName(d).toLowerCase();
  const others = projects.filter((p) => p.id !== home.id);
  const shares = sharedWith(d);
  const choices = [
    ...(asks
      ? [
          {
            label: standing
              ? `Change the ${name}…`
              : `Close with ${name === "answer" ? "an" : "a"} ${name}…`,
            run: () => setPanel("close"),
          },
        ]
      : []),
    ...(standing ? [{ label: "Reopen…", run: () => setPanel("reopen") }] : []),
    { label: "Link an issue…", run: () => setPanel("link") },
    { label: "Make an issue from this…", run: () => setPanel("make") },
    ...(others.length || shares.length
      ? [
          {
            label: shares.length ? "Change who it's shared with…" : "Share with another project…",
            run: () => setPanel("share"),
          },
        ]
      : []),
    ...(talk.kept
      ? [{ label: muted ? "Stop muting this topic" : "Mute this topic", run: () => void mute() }]
      : []),
  ];
  const newer = form && since(d, form.at);
  const [later, ...evenLater] = newer?.messages ?? [];
  /** What waits for the owner here and isn't a question: it goes once they have seen it. */
  const named = waiting.find((w) => waitsFor(w) !== "asks");
  const toSee = named && d.messages.find((m) => m.id === named.message);
  const forms = { d, cancel, send, title, home, projects, draft: `${d.id}:${panel}` };
  return (
    <aside className="inbox-detail talk" aria-label="Topic" data-nav={topic.id} ref={pane}>
      <header className="talk-head">
        {back && (
          <button type="button" className="soft ip-back" onClick={back}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to the list
          </button>
        )}
        <h2 id={`${base}-title`} tabIndex={-1}>
          <bdi>{d.subject}</bdi>
        </h2>
        <p className="talk-facts">
          <ProjectDot id={home.id} />{" "}
          <span>
            <bdi>{home.title}</bdi>
            {shares.length > 0 && (
              <>
                , shared with <bdi>{names(shares.map((s) => readerWords(s, title)))}</bdi>
              </>
            )}
            {" · "}
            <bdi>{peopleWords(topic)}</bdi>
            {standsWords(d) && (
              <>
                {" · "}
                <span
                  data-tone={
                    d.to?.kind === "Owner" && d.state === "open" && !d.answered ? "wait" : undefined
                  }
                >
                  {standsWords(d)}
                </span>
              </>
            )}
          </span>
        </p>
        <div className="talk-more" ref={more.box}>
          <button
            ref={more.toggle}
            type="button"
            className="soft"
            aria-label="More for this topic"
            title="More for this topic"
            aria-expanded={more.open}
            aria-controls={`${base}-more`}
            onClick={() => more.setOpen(!more.open)}
          >
            <Ellipsis size={18} aria-hidden="true" />
          </button>
          <ul id={`${base}-more`} className="popup" hidden={!more.open}>
            {choices.map(({ label, run }) => (
              <li key={label}>
                <button type="button" onClick={() => more.pick(run)}>
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </header>
      <div className="ip-scroll" ref={scroll}>
        <Flow
          labelledBy={`${base}-title`}
          {...{ flow, d, now, title, live, reach, acts, projects, home, openItem }}
          modelOf={model}
          fresh={fresh.current}
          target={target?.message}
        />
      </div>
      <div className="ip-foot talk-foot">
        <div>
          <p className="talk-note">
            <span role={said.alert ? "alert" : "status"}>
              {said.text || (panel ? <b>{panels[panel]}</b> : audienceWords(d, home, title))}
            </span>
            {/* It has its place also while there is nothing below, so nothing moves when it comes. */}
            <button
              type="button"
              className="talk-below"
              data-on={below.length > 0}
              onClick={() => show(below[0])}
            >
              {below.length || 1} new below <ArrowDown size={14} aria-hidden="true" />
            </button>
          </p>
          {newer && (later || newer.outcome) && (
            <p role="status" className="talk-since">
              {later ? (
                <>
                  <bdi>{nameIn(later.by)}</bdi> wrote something while you were writing
                  {evenLater.length > 0 && `, and there's ${evenLater.length} more`}.{" "}
                  <button type="button" className="text-link" onClick={() => show(later.id)}>
                    Show it
                  </button>
                </>
              ) : (
                "This topic was closed or reopened while you were writing."
              )}
            </p>
          )}
          {panel ? (
            <div className="talk-form" key={panel}>
              {panel === "close" && <CloseForm {...forms} />}
              {panel === "reopen" && (
                <ReopenForm {...forms} audience={known} readers={audienceWords(d, home, title)} />
              )}
              {panel === "link" && <LinkForm {...forms} />}
              {panel === "make" && <MakeForm {...forms} />}
              {panel === "share" && <ShareForm {...forms} projects={others} stop={stop} />}
            </div>
          ) : (
            <ReplyForm
              {...{ d, to, asks, show }}
              field={`${base}-reply`}
              everyone={() => setToId(null)}
              typed={() => {
                if (!begun) setBegun(readNow(d));
              }}
              save={async (data, requestId) => {
                const refused = await submit(
                  {
                    type: "reply",
                    body: text(data, "body"),
                    to: to?.id ?? null,
                    ...(data.get("answer") ? { answer: true } : {}),
                    ...known,
                  },
                  begun ?? readNow(d),
                  requestId,
                );
                if (refused) return refused;
                setToId(null);
                setBegun(undefined);
                setSaid({ text: "" });
                return undefined;
              }}
            >
              {toSee && (
                <button type="button" className="soft" onClick={firstClick(() => seenIt(toSee))}>
                  Mark as seen
                </button>
              )}
            </ReplyForm>
          )}
        </div>
      </div>
    </aside>
  );
}

function ReplyForm({
  d,
  to,
  asks,
  field,
  everyone,
  show,
  typed,
  save,
  children,
}: {
  d: Discussion;
  to: Message | undefined;
  asks: boolean;
  field: string;
  everyone: () => void;
  show: (id: string) => void;
  typed: () => void;
  save: Parameters<typeof WriteForm>[0]["save"];
  children: ReactNode;
}) {
  // What was put to the owner is answered by them, unless they say that they only ask back.
  const forMe = d.to?.kind === "Owner" && d.state === "open" && !d.answered;
  const whom = to && (to.by.kind === "Owner" ? "your own message" : nameIn(to.by));
  return (
    <WriteForm label="Reply" button="Reply" draft={replyIn(d.id)} typed={typed} save={save}>
      {to && (
        <p className="talk-answers">
          <button type="button" className="text-link" onClick={() => show(to.id)}>
            To {whom}: <bdi>{quoted(to.body, 80)}</bdi>
          </button>
          <button
            type="button"
            className="talk-dots"
            aria-label="Reply to everyone instead"
            title="Reply to everyone instead"
            onClick={everyone}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </p>
      )}
      <textarea
        id={field}
        aria-label={whom ? `Your reply to ${whom}` : "Your reply"}
        name="body"
        rows={2}
        required
        placeholder="Write a reply"
        maxLength={discussionLimits.body}
      />
      {(asks || children) && (
        <div className="talk-options">
          {asks && (
            <label className="ip-check">
              <input type="checkbox" name="answer" defaultChecked={forMe} />
              {d.kind === "decision" ? "This is my decision" : "This answers the question"}
            </label>
          )}
          {children}
        </div>
      )}
    </WriteForm>
  );
}
