import { ArrowDown, ArrowLeft, ArrowUp, Ellipsis, X } from "lucide-react";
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
  isOver,
  type Message,
  messageLink,
  reopeningsIn,
  type Share,
  sharedWith,
  wroteSince,
} from "../../packages/core/discussions";
import { onlyNamed, standsOn } from "../../packages/core/issueTalk";
import { prefixesOf } from "../../packages/core/keys";
import { quoted } from "../../packages/core/requests";
import { standsHere } from "../../packages/core/talkHere";
import { toOwner } from "../../packages/core/toOwner";
import {
  firstNew,
  nameIn,
  namesFor,
  newIn,
  peopleIn,
  peopleWords,
  runsIn,
  saidIn,
  standsWords,
  type Talk,
  type Topic,
  type Waiting,
  waitsFor,
} from "../../packages/core/topics";
import { useAnswerDesk } from "./Answers";
import { discuss, load } from "./catalog";
import { copyText } from "./copy";
import {
  isKept,
  moreWords,
  type Refused,
  refusals,
  refusalWords,
  text,
  useKept,
  WriteForm,
} from "./DiscussionForm";
import { firstClick } from "./press";
import { useHere } from "./Requirements";
import { ProjectDot } from "./TopBar";
import {
  CloseForm,
  type HasRead,
  LinkForm,
  MakeForm,
  MoveForm,
  outcomeName,
  type Panel,
  ReopenForm,
  readerWords,
  type Send,
  ShareForm,
  type Title,
  type Write,
} from "./TopicForms";
import {
  type Acts,
  Flow,
  type Live,
  names,
  type OpenMessage,
  reachOf,
  Standing,
} from "./TopicSaid";
import { usePopup } from "./usePopup";
import { showEntry, useSight, useStaysAtEnd } from "./useSight";
import { accessOf, type Grant, type TopicNote, type Topics } from "./useTopics";

/*
 * One topic of Messages (B135, PH-12 to PH-15): what was said and done in it, oldest first, and the
 * reply at the bottom. Agents' text is shown as it was written, never run.
 */

/** What in a form can be typed in or chosen. */
const fields = "input,select,textarea";
/** Where the unsent reply to a topic is kept. */
const replyIn = (topic: string) => `${topic}:reply`;
const readNow = (d: Discussion): HasRead => ({
  revision: d.revision,
  outcome: d.resolution?.id ?? null,
  readers: sharedWith(d).map((s) => `${s.project}/${fold(s.name ?? "")}`),
});
/** What a write goes by: all of it when nothing new is there to read, else what was read. */
function goesBy(d: Discussion, read: HasRead): HasRead {
  const { messages, outcome } = wroteSince(d, read.revision);
  return messages.length || outcome ? read : readNow(d);
}
const panels: Record<Panel, string> = {
  close: "Close this topic",
  reopen: "Reopen this topic",
  link: "Link an issue to this topic",
  make: "Make an issue from this topic",
  share: "Share this topic",
  move: "Move this topic to an issue",
};
const wider: Refused = { reason: "audience", why: refusals.audience ?? "" };
/** The model an agent named for itself, or that was named for its run. */
const modelOf = (told: readonly Told[], by: Voice) =>
  by.kind === "Agent" ? saidBy(told, by.name, by.session).model : undefined;
/** Who reads what is written next (PH-14). */
export function audienceWords(d: Discussion, home: Project, title: Title) {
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
  /** Who has access, and to which project. Hub has `heard` from some of them lately. */
  grants: readonly Grant[];
  /** What in this topic waits for the owner. */
  waiting: readonly Waiting[];
  aim: Aim | undefined;
  now: number;
  /** In one column, the way to the list. */
  back: (() => void) | undefined;
  update: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  openMessage: OpenMessage;
  /** What Hub said of this topic when the owner was elsewhere, as this opened. */
  note: TopicNote | undefined;
  /** Says what came of something once the owner has gone on from this topic. */
  tell: (note: TopicNote) => void;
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
  note,
  tell,
}: TopicPaneProps) {
  const { d, project: home, on } = topic;
  const here = useHere();
  const base = useId();
  const pane = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const { title } = topics;
  const answers = useAnswerDesk();
  const asIs = useRef(d);
  asIs.current = d;
  const { entries } = topic;
  const flow = useMemo(() => saidIn({ d, entries }), [d, entries]);
  const { seen } = talk;
  /** What was new when it came on screen. It stays marked while this is open. */
  const fresh = useRef(new Set<string>());
  for (const id of newIn(topic, seen)) fresh.current.add(id);
  // It opens at the message that was named, else at the first that is new and to the owner, else at
  // the first that is new, else at the end.
  const target =
    aim &&
    [...d.messages, ...d.resolutions, ...reopeningsIn(d)].some((one) => one.id === aim.message)
      ? aim
      : undefined;
  // What folds stays as it was when this opened, so nothing goes away while it's being read.
  const [runs] = useState(() => runsIn(topic));
  const runOf = useMemo(
    () => new Map(runs.flatMap((run) => run.ids.map((id) => [id, run.id] as const))),
    [runs],
  );
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(
    () => new Set([runOf.get(target?.message ?? "") ?? []].flat()),
  );
  /** Where an entry shows: itself, or the line it is folded in. */
  const placeOf = useCallback(
    (id: string) => {
      const run = runOf.get(id);
      return run && !unfolded.has(run) ? run : id;
    },
    [runOf, unfolded],
  );
  const markRead = async (entries?: readonly string[]) => {
    const { revision } = asIs.current;
    const request = { type: "seen", projectId: home.id, discussion: d.id, revision } as const;
    return (await discuss({ ...request, ...(entries ? { entries: [...entries] } : {}) })).ok;
  };
  const { above: unreadAbove, below } = useSight(scroll, topic, seen, markRead, placeOf);
  const forOwner = toOwner(d);
  /** Of what is new above or below, how many to say, and where that leads: to the owner's first. */
  const ahead = (ids: readonly string[]) => {
    const yours = ids.filter((id) => forOwner.has(id));
    const [first] = yours.length ? yours : ids;
    return { n: yours.length || ids.length, yours: yours.length > 0, first };
  };

  const start = useRef(target?.message ?? firstNew(topic, seen));
  useLayoutEffect(() => {
    showEntry(scroll.current, start.current && placeOf(start.current));
  }, []);
  /** Where to go once a fold that hid it is open. */
  const goes = useRef<Aim>(undefined);
  /** Shows a message, and opens what it is folded in first. */
  const reveal = ({ message, focus }: Aim) => {
    const run = runOf.get(message);
    if (run && !unfolded.has(run)) {
      goes.current = { message, ...(focus ? { focus } : {}) };
      setUnfolded(new Set([...unfolded, run]));
      return;
    }
    const at = showEntry(scroll.current, message);
    if (focus) at?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const to = goes.current;
    goes.current = undefined;
    if (to) reveal(to);
  }, [unfolded]);
  /** Goes to a message, which takes the focus. */
  const show = (id: string | undefined) => {
    if (id) reveal({ message: id, focus: true });
    else showEntry(scroll.current, undefined);
  };
  /** Goes to what is new. Between agents that can be a line, which stays folded. */
  const goTo = (id: string | undefined) => {
    const at = showEntry(scroll.current, id && placeOf(id));
    (at?.querySelector<HTMLElement>("[aria-expanded]:only-child") ?? at)?.focus({
      preventScroll: true,
    });
  };
  useEffect(() => {
    if (target) reveal(target);
  }, [target]);
  /** After the owner wrote: to the end, or first to what is new before it. */
  const wrote = useRef<{ entries: number; below: string | undefined }>(undefined);
  useLayoutEffect(() => {
    const at = wrote.current;
    if (!at || topic.entries.length <= at.entries) return;
    wrote.current = undefined;
    showEntry(scroll.current, at.below);
  }, [topic]);
  // Who is at the end stays there when something comes in or the reply takes more room. Nobody else
  // is moved (B148).
  useStaysAtEnd(scroll, topic, () => newIn(topic, seen).map(placeOf), unfolded);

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
  /** A form that the owner opens takes the focus. One that was open already doesn't. */
  const into = useRef(false);
  useEffect(() => {
    if (!into.current || !panel) return;
    into.current = false;
    pane.current?.querySelector<HTMLElement>(`.talk-form :is(${fields})`)?.focus();
  });
  /**
   * So does the reply the owner begins, which can take the place of such a form. It has the focus
   * before the next key, or that would go to what they had pressed.
   */
  const toReply = useRef(false);
  const [, again] = useState(0);
  useLayoutEffect(() => {
    if (!toReply.current) return;
    toReply.current = false;
    document.getElementById(`${base}-reply`)?.focus();
  });
  const openPanel = (next: Panel) => {
    into.current = true;
    setPanel(next);
  };
  /** The message a reply answers. Null is the topic as a whole. */
  const [toId, setToId] = useKept<string | null>(`${replyIn(d.id)}:to`, null);
  const to = d.messages.find((m) => m.id === toId && m.id !== d.id);
  /** Who could read the reply when it was begun. */
  const begunAs = `${replyIn(d.id)}:read`;
  const [begun, setBegun] = useKept<HasRead | undefined>(begunAs, undefined);
  /** What each request was first sent with, so sending it again is the same write. */
  const sent = useRef<{ requestId: string; read: HasRead } | null>(null);
  /** Rises when a refusal showed the owner what is new. */
  const [caughtUp, setCaughtUp] = useState(0);
  const catchUp = useRef<() => void>(undefined);
  catchUp.current = () => {
    const from = form?.read ?? begun;
    const [first] = from ? wroteSince(d, from.revision).messages : [];
    if (first) reveal({ message: first.id });
    if (form) setOpened({ ...form, read: readNow(d) });
    if (begun) setBegun(readNow(d));
  };
  useEffect(() => {
    if (caughtUp) catchUp.current?.();
  }, [caughtUp]);
  const busy = useRef(false);
  const [said, setSaid] = useState<{ text: string; alert?: boolean }>(() =>
    // A form says itself why it was refused. For a button that was pressed it stands here.
    note?.what === "press" && note.why ? { text: note.why, alert: true } : { text: "" },
  );
  // Said with each write, so what was meant for one project is not read in another.
  const known = sharedWith(d).length ? { audience: "shared" as const } : {};
  const asks = d.kind !== "update";

  const write: Write = async ({ from = home.id, ...command }) => {
    const { first } = ahead(below);
    const at = { entries: topic.entries.length, below: first && placeOf(first) };
    const put = (one: typeof command) =>
      discuss({ type: "write", command: { projectId: from, ...one } });
    const newest = async () => (await load().catch((): Project[] => [])).find((p) => p.id === from);
    let result = await put(command);
    // A new issue goes to the project as it is now, whatever else was written in it (B141).
    for (let tries = 1; tries < 3 && !result.ok && result.reason === "conflict"; tries++) {
      const { item } = command;
      const now = item && (await newest());
      if (!now || now.revision === item.expectedRevision) break;
      result = await put({ ...command, item: { ...item, expectedRevision: now.revision } });
    }
    if (result.ok) {
      wrote.current = at;
      if (result.project) update(result.project);
      return undefined;
    }
    if (result.reason !== "invalid" && result.reason !== "storage") {
      await topics.readOne(home.id);
      const latest = result.reason === "conflict" ? await newest() : undefined;
      if (latest) update(latest);
    }
    return { reason: result.reason, why: refusalWords(result.reason, result.why) };
  };
  /** Says that something wasn't saved, once the owner has gone on from here. */
  const missed = (what: TopicNote["what"]) => (refused: Refused) =>
    tell({
      ...{ id: d.id, subject: d.subject, project: home.id, what, why: refused.why },
      unsure: refused.reason === "storage",
    });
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
    // Something came since they began to write, so it is read before an answer goes out (B141).
    const news = action.type === "reply" && !again ? wroteSince(d, now.read.revision) : undefined;
    if (news?.messages.length || news?.outcome) {
      setCaughtUp((n) => n + 1);
      return { reason: "changed", why: moreWords(news.messages.map((m) => nameIn(m.by))) };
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
  const act = async (action: DiscussionInput, done: string, had?: () => Promise<boolean>) => {
    if (busy.current) return;
    busy.current = true;
    const refused = await write({ requestId: crypto.randomUUID(), discussion: d.id, action });
    const fine = !refused || (refused.reason === "invalid" && (await had?.()));
    busy.current = false;
    if (fine) setSaid({ text: done });
    else if (here.current) setSaid({ text: refused.why, alert: true });
    else missed("press")(refused);
  };
  const seenIt = (m: Message) =>
    void act({ type: "acknowledge", message: m.id }, "Marked as seen.", async () => {
      // They may have done that in the Inbox, and then it is as they want it.
      const read = await topics.readOne(home.id);
      return !!read?.discussions
        .find(([first]) => first?.id === d.id)
        ?.some((e) => e.type === "acknowledge" && e.message === m.id && e.by.kind === "Owner");
    });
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
    setSaid(ok ? { text: done } : notSaved);
  };

  const notSaved = { text: "Hub couldn't save that. Try again.", alert: true };
  const readAll = async () => setSaid((await markRead()) ? { text: "Marked as read." } : notSaved);

  const reach = useCallback(
    (m: Message) => {
      const { kept } = talk;
      if (!kept) return reachOf(m, [], title);
      const beside = {
        receipts: kept.receipts.filter((r) => r.entry === m.id),
        dealt: kept.dealt.filter((k) => k.id === d.id),
      };
      const access = (name: string, id: string | null | undefined) =>
        accessOf(grants, name, id ?? home.id);
      const reads = (name: string, id: string | null) => access(name, id).length > 0;
      const far = deliveries(d, m, namesFor(home, talk), beside, reads, on?.spot);
      // One who is only named can be in any project that takes part.
      const all = [home.id, ...sharedWith(d).map((s) => s.project)];
      return reachOf(m, far, title, ({ name, project }) =>
        (project ? [project] : all).every((id) => access(name, id).every((g) => !g.heard)),
      );
    },
    [d, on, talk, home, grants, title],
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
    fold: (run) => {
      const next = new Set(unfolded);
      if (!next.delete(run)) next.add(run);
      setUnfolded(next);
    },
    reply: (m) => {
      setPanel(undefined);
      setToId(m.id === d.id ? null : m.id);
      toReply.current = true;
      again((n) => n + 1);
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
    fold: (run) => latest.current.fold(run),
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
            run: () => openPanel("close"),
          },
        ]
      : []),
    ...(standing ? [{ label: "Reopen…", run: () => openPanel("reopen") }] : []),
    { label: "Link an issue…", run: () => openPanel("link") },
    { label: "Make an issue from this…", run: () => openPanel("make") },
    { label: `Move to ${on ? "another" : "an"} issue…`, run: () => openPanel("move") },
    ...(on
      ? [
          {
            label: `Move off ${on.key}`,
            run: () =>
              void act(
                { type: "move", item: null },
                "Moved. It's among the topics about the whole project.",
              ),
          },
        ]
      : []),
    ...(others.length || shares.length
      ? [
          {
            label: shares.length ? "Change who it's shared with…" : "Share with another project…",
            run: () => openPanel("share"),
          },
        ]
      : []),
    ...(newIn(topic, seen).length
      ? [{ label: "Mark everything here as read", run: () => void readAll() }]
      : []),
    ...(talk.kept
      ? [{ label: muted ? "Stop muting this topic" : "Mute this topic", run: () => void mute() }]
      : []),
  ];
  const from = form ? form.at : begun?.revision;
  const newer = from === undefined ? undefined : wroteSince(d, from);
  const [later, ...evenLater] = newer?.messages ?? [];
  /** What waits for the owner here and isn't a question: it goes once they have seen it. */
  const toSee = waiting.flatMap((w) =>
    waitsFor(w) === "asks" ? [] : d.messages.filter((m) => m.id === w.message),
  )[0];
  const forms = {
    ...{ d, cancel, send, title, home, projects, draft: `${d.id}:${panel}` },
    missed: missed("change"),
  };
  /**
   * The answer over the messages: the one that stood when this opened, or what the owner has made
   * of it since. What an agent does to it shows there the next time, so that nothing moves.
   */
  const [stood] = useState(standing?.id);
  const theirs = d.resolutions.find((r) => r.id === stood && r.ended?.by.kind !== "Owner");
  const above = standing?.by.kind === "Owner" ? standing : theirs;
  const who = usePopup();
  const people = peopleIn(topic);
  /** What is new and out of sight. It has its place also while there is nothing, so nothing moves. */
  const hint = (ids: readonly string[], where: "above" | "below") => {
    const { n, yours, first } = ahead(ids);
    const Arrow = where === "above" ? ArrowUp : ArrowDown;
    return (
      <button
        type="button"
        className="talk-hint"
        data-on={n > 0}
        data-yours={yours || undefined}
        onClick={() => goTo(first)}
      >
        {n || 1} {yours ? "for you" : "new"} {where} <Arrow size={14} aria-hidden="true" />
      </button>
    );
  };
  const stands = on ? standsHere(d, on.spot) : standsWords(d);
  /** The one issue it is about, where it says so in its words or by its link. */
  const only = () => {
    const linked = d.items.flatMap((i) => (i.project ? [] : i.id));
    const [first] = d.messages;
    const named = onlyNamed(home, `${d.subject}\n${first?.body ?? ""}`, (prefix) =>
      others.some((p) => prefixesOf(p).includes(prefix)),
    );
    return (named ?? (linked.length === 1 ? standsOn(home, linked[0] ?? "") : undefined))?.id;
  };
  const where = `${home.title}${shares.length ? `, shared with ${names(shares.map((s) => readerWords(s, title)))}` : ""}`;
  return (
    <aside className="inbox-detail talk" aria-label="Topic" data-nav={topic.id} ref={pane}>
      <header className="talk-head">
        {back && (
          <button type="button" className="soft ip-back" onClick={back}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to the list
          </button>
        )}
        <h2 id={`${base}-title`} tabIndex={-1}>
          <bdi>{topic.title}</bdi>
        </h2>
        <p className="talk-facts">
          {on && (
            <button
              type="button"
              className="ip-key"
              aria-label={`Open ${on.key}`}
              data-nav={`topic-on:${d.id}`}
              onClick={() =>
                answers.open(home.id, {
                  ...{ talk: { topic: d.id }, on: on.spot.item.id, label: "Open" },
                })
              }
            >
              {on.key}
            </button>
          )}
          <ProjectDot id={home.id} />{" "}
          <span className="talk-where" title={shares.length ? where : undefined}>
            <bdi>{home.title}</bdi>
            {shares.length > 0 && (
              <>
                , shared with <bdi>{names(shares.map((s) => readerWords(s, title)))}</bdi>
              </>
            )}
            {stands && "."}
          </span>
          {stands && (
            <>
              {" "}
              <span
                data-tone={
                  d.to?.kind === "Owner" && d.state === "open" && !d.answered ? "wait" : undefined
                }
              >
                {stands}
              </span>
            </>
          )}
        </p>
        {/* One line for any number of them, so that nothing below moves when one more joins. */}
        <div className="talk-people" ref={who.box}>
          <button
            ref={who.toggle}
            type="button"
            className="text-link"
            title="Who takes part"
            aria-expanded={who.open}
            aria-controls={`${base}-people`}
            onClick={() => who.setOpen(!who.open)}
          >
            <bdi>{peopleWords(topic)}</bdi>
          </button>
          <ul
            id={`${base}-people`}
            className="popup"
            aria-label="Who takes part"
            hidden={!who.open}
          >
            {people.map(({ name, wrote }) => (
              <li key={name}>
                <bdi>{name}</bdi>
                {!wrote && <small> hasn't written yet</small>}
              </li>
            ))}
          </ul>
          {hint(unreadAbove, "above")}
        </div>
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
      {above && (
        <Standing outcome={above} {...{ d, now, title, live, show, projects, home, openItem }} />
      )}
      <div className="ip-scroll" ref={scroll}>
        <Flow
          labelledBy={`${base}-title`}
          {...{ flow, topic, now, title, live, reach, acts, projects, home, openItem }}
          modelOf={model}
          fresh={fresh.current}
          runs={runs}
          open={unfolded}
          target={target?.message}
          above={above?.id}
        />
      </div>
      <div className="ip-foot talk-foot">
        <div>
          <p className="talk-note">
            <span role={said.alert ? "alert" : "status"}>
              {said.text || (panel ? <b>{panels[panel]}</b> : audienceWords(d, home, title))}
            </span>
            {hint(below, "below")}
          </p>
          {newer && (later || newer.outcome) && (
            <p role="status" className="talk-since">
              {later ? (
                <>
                  <bdi>{nameIn(later.by)}</bdi> wrote more while you were writing
                  {evenLater.length > 0 && `, and there's ${evenLater.length} more`}.{" "}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      show(later.id);
                      catchUp.current?.();
                    }}
                  >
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
              {panel === "move" && <MoveForm {...forms} suggested={on ? undefined : only()} />}
              {panel === "share" && <ShareForm {...forms} projects={others} stop={stop} />}
            </div>
          ) : (
            <ReplyForm
              {...{ d, to, show }}
              // On an issue the first answer ends it, so a later reply isn't another one (B150).
              asks={asks && !(on && isOver(d))}
              field={`${base}-reply`}
              everyone={() => {
                setToId(null);
                document.getElementById(`${base}-reply`)?.focus();
              }}
              typed={() => {
                if (!isKept(begunAs)) setBegun(readNow(asIs.current));
              }}
              missed={missed("reply")}
              save={async (data, requestId) => {
                const refused = await submit(
                  ({ revision }) => ({
                    type: "reply",
                    seen: revision,
                    body: text(data, "body"),
                    to: to?.id ?? null,
                    ...(data.get("answer") ? { answer: true } : {}),
                    ...known,
                  }),
                  begun ?? readNow(d),
                  requestId,
                );
                if (!refused) setSaid({ text: "" });
                return refused;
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
  missed,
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
  missed: (refused: Refused) => void;
  save: Parameters<typeof WriteForm>[0]["save"];
  children: ReactNode;
}) {
  // What was put to the owner is answered by them, unless they say that they only ask back.
  const forMe = d.to?.kind === "Owner" && d.state === "open" && !d.answered;
  const whom = to && (to.by.kind === "Owner" ? "your own message" : nameIn(to.by));
  return (
    <WriteForm label="Reply" button="Reply" draft={replyIn(d.id)} {...{ typed, missed, save }}>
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
