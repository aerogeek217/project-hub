import type { Project } from "../contracts";
import type { Grant } from "../contracts/clients";
import type { Voice } from "../contracts/discussions";
import type { News, NewsKind, WaitReply } from "../contracts/news";
import { defaults } from "../contracts/preferences";
import type { WaitCall } from "../contracts/wait";
import type { Item, ReviewSetting, WakeWait } from "../contracts/work";
import { type Alert, alertsFor, alertsOf } from "./alerts";
import { givenSince } from "./assignments";
import { type Owner, type Reach, refusalWords } from "./clients";
import { queueFor } from "./control";
import type { Notice } from "./discussionInbox";
import {
  type Agent,
  cursorOf,
  entriesFrom,
  entriesSince,
  isSince,
  talk,
} from "./discussionReading";
import { movedBy, sharedWith } from "./discussions";
import { cursorAt, type FeedEvent, feedEvents, feedNow, placeOf } from "./feed";
import { mayRead } from "./grantReads";
import { author, holderSession } from "./index";
import { spotOf } from "./issueTalk";
import { itemKeys } from "./keys";
import type { Inactive } from "./later";
import { levelOf } from "./levels";
import { inactiveStatuses } from "./next";
import { isPlan } from "./plans";
import { notFor } from "./reach";
import { type Request, requests } from "./requests";
import { requirementKey, requirements } from "./requirements";
import type { Dealt } from "./stops";
import { presentIn, type There, trailOf, withAsker } from "./trail";
import { asRead } from "./undo";
import { letGoBy } from "./waitSays";
import { thereMs } from "./waits";
import { lookDue, outcomeWords, sameName, wakerOf, wakeWait } from "./wakeUps";
import { blockedBy, returned, workspace } from "./work";

/**
 * What is new for an agent that waits (B180, ADR 0087): the same that it would find in `queue`,
 * `feed` and `discussions`, without any text of others. Nothing is kept for it, and nothing here
 * counts as given to the agent or dealt with, so it finds all of it when it looks.
 */

/** So many lines at the most. The rest is counted, and `feed` has it. */
const newsMost = 20;

/** What only full access gets, since only that checks, sorts and coordinates. */
const forFull: ReadonlySet<NewsKind> = new Set(["checks", "reports", "work", "notes"]);
const onlyFull =
  "Your access is for one project, and nothing of what you chose comes to it. It can wait for returned, answers and messages.";

/** What a question or a message is to the agent. */
const talkWords: Record<Notice["kind"], string> = {
  question: "a question for you",
  decision: "a decision for you to help with",
  mention: "a message that names you",
  answer: "an answer to your question",
  reply: "a reply to you",
  outcome: "a discussion was settled",
  reopened: "a discussion was opened again",
  message: "a message in a discussion you follow",
  shared: "a discussion was shared with you",
};
/** Whether an entry says that released work waits for a wake-up, or that this is over (B182). */
const saysWake = ({ type, work }: FeedEvent) =>
  (type === "release" || type === "endWait") && "item" in work && work.item.wait?.kind === "wake";
/**
 * What is news once a wait is over: how it came out, where someone said that (B186), and which
 * session let go of the work, so that whoever wakes one knows which (B187).
 */
const goesOn = (wait: WakeWait | undefined) => {
  const ended = wait?.over && outcomeWords(wait.over);
  const since = wait
    ? `nobody has worked on it since ${letGoBy(wait)} let go`
    : "nobody is working on it";
  return `${ended ? `the wait ${ended}` : "it can continue"}, and ${since}`;
};
const wakeIn = ({ work }: FeedEvent) =>
  "item" in work && work.item.wait?.kind === "wake" ? work.item.wait : undefined;
/** What happened to work that the agent coordinates, or nothing for what is routine there. */
function workWords(e: FeedEvent): string | undefined {
  const { kind, type, state, to } = e;
  if (type === "requirement" || type === "undo") return undefined;
  if (kind === "review")
    return type === "answer" ? "passed by the first reviewer" : "handed in for review";
  if (kind === "result") return "finished";
  if (kind === "blocker")
    return type === "hold"
      ? "put on hold"
      : type === "unhold"
        ? "no longer on hold"
        : type === "endWait"
          ? goesOn(wakeIn(e))
          : saysWake(e)
            ? "released, and it waits for a wake-up"
            : "released before it was finished";
  if (kind === "handoff") return type === "return" ? "sent back" : "assigned to someone else";
  if (kind !== "decision") return undefined;
  if (type === "answer") return "a question about it was answered";
  // What comes into triage waits for the owner too, but it is no question about work.
  const asks = state === "waiting" && to === "owner" && type !== "create" && type !== "triage";
  return asks ? "a question for the owner" : undefined;
}

const lookWords = (wake: WakeWait | undefined) =>
  `time to look whether it can continue${wake ? `. ${letGoBy(wake)} let go of it` : ""}`;
/** What an alert says, which no entry does. */
function alertWords(a: Alert, wake: WakeWait | undefined): string {
  if (a.kind === "stopped") return "nobody has worked on it for 30 minutes";
  if (a.kind === "ready") return "can be started now";
  if (a.kind === "look") return lookWords(wake);
  if (a.kind === "late") return "a report on it is late";
  if (a.kind === "reassess") return "time to look at its plan again";
  if (a.kind === "deadline") return "ends soon";
  return a.passed ? "its time is up" : "its time is nearly up";
}

type Found = News & { kind: NewsKind; order: number };
type Entry = Project["history"][number];
type Asker = {
  name: string;
  client: string;
  session: string | undefined;
  full: boolean;
  write: boolean;
};
/** A project and what counts for it, now or at the time the agent looked. */
type Then = { p: Project; now: number; review: ReviewSetting | undefined; there: There };

/** A program that has an agent's access said that a wait is over, which the agent may not know (B186). */
const byCommand = (work: Entry["work"]) =>
  work?.type === "endWait" && work.item.wait?.kind === "wake" && !!work.item.wait.over?.command;
/** Whether this very agent wrote an entry. Without a session all that has its name is its own. */
const wroteIt = (
  entry: Pick<Entry, "agent" | "session" | "work"> | undefined,
  { name, session }: Asker,
) =>
  entry?.agent === name &&
  (!session || !entry.session || entry.session === session) &&
  !byCommand(entry.work);
/**
 * Whether something that is for a session of this name is for another one than this, which Hub still
 * hears from. Once that one is gone nobody else would hear of it.
 */
const others = (session: string | null | undefined, me: Asker, there: There) =>
  !!session &&
  !!me.session &&
  session !== me.session &&
  presentIn(there).some(({ name, sessions }) => name === me.name && sessions.includes(session));

/** Who was there at a time, by when Hub last heard from each. */
const thereAt = (there: There, at: number): There =>
  there.map((one) =>
    "since" in one && at - one.since < thereMs ? { name: one.name, sessions: [] } : one,
  );

/** Something that waits for the agent, under a name that stays the same for as long as it does. */
type Waiting = { kind: NewsKind; id: string; what: string; cause: Entry | undefined };
/** What the queue has for the agent. Whatever put it there, it is new when it wasn't there before. */
function waitsIn({ p, now, review, there }: Then, me: Asker, kinds: ReadonlySet<NewsKind>) {
  const out = new Map<string, Waiting>();
  const { items } = workspace(p);
  const asked = requests(p);
  const at = (when: string | null | undefined, id?: string) =>
    p.history
      .filter(
        (h) => h.at === when && (!id || (!!h.work && "item" in h.work && h.work.item.id === id)),
      )
      .at(-1);
  const add = (name: string, one: Waiting) => {
    if (kinds.has(one.kind)) out.set(name, one);
  };
  const o = { write: me.write, full: me.full, there, all: true };
  for (const row of queueFor([p], me.name, me.client, review, now, o)) {
    const { id, review: check, triage, returned: back, answered, dispatched } = row;
    const item = items.get(id);
    // One that another agent looks at first comes again once that one has.
    if (check && !("wait" in check && check.wait)) {
      const whole = item?.stage !== "Review";
      const what = whole
        ? "everything in it is finished, for you to review"
        : "finished work for you to review";
      // An epic is ready to be closed with the last thing in it, which is another item.
      const cause = at(dispatched, whole ? undefined : id);
      add(`check@${check.request ?? dispatched}/${id}`, { kind: "checks", id, what, cause });
    }
    if (triage?.decides === "coordinator") {
      const what = `${item?.origin === "idea" ? "an idea" : "a report"} for you to decide on`;
      const by = trailOf(p, id);
      const cause = p.history.find(
        (h) => h.at === by?.at && !!h.work && "item" in h.work && h.work.item.id === id,
      );
      add(`report@${id}`, { kind: "reports", id, what, cause });
    }
    if (back && !others(back.session, me, there)) {
      const cause = p.history[back.revision - 1];
      add(`back@${back.revision}/${id}`, { kind: "returned", id, what: "sent back to you", cause });
    }
    for (const one of answered ?? []) {
      const request = asked.get(one.request);
      if (others(request?.by.session, me, there)) continue;
      const what = answerWords(request);
      add(`answer@${one.request}`, { kind: "answers", id, what, cause: at(one.at, id) });
    }
    const wake = item && wakeWait(item, now);
    // Nobody can go on with it while it is on hold or waits for other work, so that comes after.
    const stops = !!item && (!!item.hold || (!!wake?.over && blockedBy(item, items).length > 0));
    if (stops) {
      // Nothing to do yet.
    } else if (wake?.over) {
      // Whoever let go of it hears it too, and so does whoever it was given to. Another session of
      // its name only does if it has to wake an agent.
      const theirs =
        !!item &&
        wake.from.name === me.name &&
        others(wake.from.session, me, there) &&
        !sameName(wakerOf(p, item, items, { review, now }), me.name);
      const what = goesOn(wake);
      if (!theirs)
        add(`on@${wake.over.at}/${id}`, {
          ...{ kind: "returned", id, what },
          cause: at(wake.over.at, id),
        });
    } else if (item && wake && sameName(wakerOf(p, item, items, { review, now }), me.name)) {
      const look = lookWords(wake);
      if (lookDue(wake, now))
        add(`look@${wake.look}/${id}`, { kind: "returned", id, what: look, cause: undefined });
      const what = "released to wait for something, after which you have to wake an agent";
      add(`wake@${wake.at}/${id}`, { kind: "returned", id, what, cause: at(wake.at, id) });
    }
    // What it was given before its last worker put it back is no news to it.
    const again = item && wake && !givenSince(p, item);
    const only = !check && !triage && !back && !answered && !again;
    // Someone has it already: this agent, or another session of its name.
    const taken = !!item?.lease && Date.parse(item.lease.until) > now;
    if (only && !taken && item?.stage !== "Review") {
      const cause = at(dispatched, id);
      add(`given@${dispatched}/${id}`, { kind: "returned", id, what: "assigned to you", cause });
    }
  }
  return out;
}
/** What the owner's answer is to the agent. */
function answerWords(request: Request | undefined) {
  if (request?.kind !== "decide") return "an answer about what you handed in";
  return isPlan(request) ? "an answer to your plan" : "an answer to your question";
}

/**
 * What is new in the work since `from`, or what waits now when that is left out. Entries say most of
 * it. Something can come to an agent without one of its own, because the owner chose it as the
 * coordinator or another one went silent, and time runs out without any. So what waits now is held
 * against what waited then.
 */
function workNews(
  now: Then,
  then: Then | undefined,
  me: Asker,
  kinds: ReadonlySet<NewsKind>,
  o: {
    inactive: Inactive;
    up: number;
    dealt: readonly Dealt[];
  },
): Found[] {
  const { p, there } = now;
  const from = then?.p === p ? p.revision : (then?.p.history.length ?? 0);
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const keyed = (id: string) => {
    const need = keys.has(id) ? undefined : requirements(p).get(id);
    return need ? requirementKey(p, need) : (keys.get(id) ?? id.slice(0, 8));
  };
  const found: Found[] = [];
  /** What was told of an item, so that the queue doesn't tell it again. */
  const told = new Set<string>();
  const tell = (kind: NewsKind, id: string, what: string, cause: Entry | undefined) => {
    told.add(`${kind}/${id}`);
    const by = cause ? author(cause) : null;
    found.push({ kind, about: keyed(id), what, by, order: cause?.revision ?? p.revision });
  };

  const closed = notFor(p, me.client, me.full, now.now);
  if (from < p.revision) {
    const reads = me.full ? { agent: me.name, client: me.client } : undefined;
    const events = feedNow(p, now, there, reads).flatMap((e) => {
      const entry = p.history[e.event - 1];
      return e.event > from && !wroteIt(entry, me) ? [{ e, entry }] : [];
    });
    const asked = requests(p);
    const back = returned(p);
    for (const { e, entry } of events) {
      const mine = e.to === me.name;
      const waits = mine && e.state === "waiting";
      if (kinds.has("returned") && waits && e.kind === "handoff" && !closed(e.about)) {
        const to = back.get(e.about);
        // Which session had it is known only for what came back.
        const theirs = to?.revision === e.event && others(to.to.session, me, there);
        if (e.type !== "return") tell("returned", e.about, "assigned to you", entry);
        else if (!theirs) tell("returned", e.about, "sent back to you", entry);
      }
      if (kinds.has("answers") && mine && e.kind === "decision" && e.type === "answer") {
        const request = e.request ? asked.get(e.request) : undefined;
        // One that the agent has gone on without still counts: it may not know of it.
        if ((then || waits) && !others(request?.by.session, me, there))
          tell("answers", e.about, answerWords(request), entry);
      }
      // The owner's answer to a requirement it suggested, or to a change of one (B231).
      if (kinds.has("answers") && then && e.type === "requirement" && entry?.actor === "Owner") {
        const one = feedEvents(p).find(({ settled }) => settled?.event === e.event);
        const theirs = one && p.history[one.event - 1];
        if (theirs?.agent === me.name && !others(theirs.session, me, there))
          tell("answers", e.about, "your suggestion was answered", entry);
      }
      // What it had been told no longer holds. Whoever asked, or has the work, goes by that.
      if (kinds.has("answers") && then && e.type === "undo") {
        const item = items.get(e.about);
        const has = item?.lease && (me.session ? item.lease.client === me.client : true);
        const holds = has && item.worker?.name === me.name;
        const asks = [...asked.values()].some(
          (r) =>
            r.on === e.about &&
            !r.resolution &&
            r.by.agent === me.name &&
            !others(r.by.session, me, there),
        );
        if (holds || asks) tell("answers", e.about, "the owner took an answer back", entry);
      }
      // What happened to work that it coordinates. Without a place there is no saying what is new.
      const waited = saysWake(e);
      // The one that has to wake someone hears it as that, and what is over by now isn't news.
      // So does whoever let go of it, once it's over.
      const letGo =
        e.type === "endWait" &&
        waited &&
        wakeIn(e)?.from.name === me.name &&
        !others(wakeIn(e)?.from.session, me, there);
      const hears = (mine || letGo) && kinds.has("returned");
      const known = waited && (e.state !== "waiting" || hears);
      if (me.full && then && !known && leads(now, items.get(e.about), me)) {
        if (kinds.has("notes") && e.type === "progress")
          tell("notes", e.about, "a progress note", entry);
        const what = kinds.has("work") ? workWords(e) : undefined;
        if (what) tell("work", e.about, what, entry);
      }
    }
  }

  const before = then && waitsIn(then, me, kinds);
  for (const [name, { kind, id, what, cause }] of waitsIn(now, me, kinds))
    if (!before?.has(name) && !told.has(`${kind}/${id}`) && !wroteIt(cause, me))
      tell(kind, id, what, cause);

  // Nobody writes an entry when work stops or its time runs out (B163).
  if (me.full && kinds.has("work")) {
    const alerts = (at: Then) =>
      alertsOf(at.p, new Date(at.now), at.review, undefined, o.inactive, o.up);
    const nameOf = (a: Alert) => `${a.event}/${a.id}${a.kind === "cutoff" && a.passed ? "!" : ""}`;
    const had = new Set(then && alerts(then).map(nameOf));
    for (const a of alertsFor(p, alerts(now), me.name, o.dealt)) {
      if (had.has(nameOf(a)) || o.dealt.some((k) => k.id === a.id && k.event === a.event)) continue;
      const item = items.get(a.id);
      const mine = item ? leads(now, item, me) : a.to === null || a.to === me.name;
      if (a.kind === "look" && kinds.has("returned")) continue;
      if (a.kind === "ready" && closed(a.id)) continue;
      if (a.kind !== "stopped" && a.kind !== "look" && !mine) continue;
      const about = item ? keyed(a.id) : "Your work session";
      const what = alertWords(a, item && wakeWait(item, now.now));
      found.push({ kind: "work", about, what, by: null, order: p.revision });
    }
  }
  return found;
}
/** Whether this agent coordinates some work: the owner chose it for that, or chose nobody (B138). */
function leads({ p, now, review }: Then, item: Item | undefined, me: Asker) {
  if (!item) return false;
  const { coordinator } = levelOf(p, item, workspace(p).items, { review, now });
  return coordinator === undefined || coordinator === me.name;
}

/** What is new for the agent in discussions after `from`, or what waits and it wasn't given yet. */
function talkNews(
  db: Owner,
  p: Project,
  me: Asker,
  from: string | undefined,
  reach: Reach,
  there: There,
  since?: { since: number; now: number },
): { found: Found[]; from: string | undefined } | undefined {
  const [grant = me.client] = me.client.split("/");
  const { name, client, session } = me;
  const reader: Agent = { kind: "Agent", name, grant, client, session };
  const open = (who: string, project: string) => reach(who, project, true);
  const about = talk(db, p, reader, open, () => ({ key: null, title: "" }));
  /** The last one before the moment it begins at, which it is told nothing of. */
  const begins = since && entriesFrom(db, p.id, since, about.thread);
  const before = from ?? begins?.place;
  const written = new Set(begins?.written);
  if (from !== undefined)
    for (let after = from === "start" ? null : from; ; ) {
      const page = entriesSince(db, p.id, name, after, undefined, about.thread);
      if (!page) return undefined;
      for (const { entry } of page) written.add(entry.id);
      const next = page.at(-1)?.entry.id;
      if (!next || next === after) break;
      after = next;
    }
  const entryOf = ({ event, kind, message, resolution }: Notice) =>
    kind === "reopened"
      ? resolution?.ended?.id
      : (message?.id ?? resolution?.id ?? event.split("@")[1]);
  const own = (v: Voice) =>
    v.kind === "Agent" && v.grant === grant && (!session || !v.session || v.session === session);
  /** Whether an entry since then brings something older to the agent: asked again, moved or shared. */
  const brought = ({ kind, state, discussion: d }: Notice, isNew: boolean) => {
    const asks = kind === "question" || kind === "decision";
    const again = asks ? d.resolutions.at(-1)?.ended : undefined;
    const come = state === "waiting" || isNew ? [movedBy(d), ...sharedWith(d)] : [];
    return [again, ...come].some((e) => !!e && written.has(e.id) && !own(e.by));
  };
  /** What answers another session of this name is for that one, while it is there. */
  const theirs = ({ kind, discussion: d, message: m }: Notice) => {
    if (kind !== "answer" && kind !== "reply" && kind !== "outcome") return false;
    const to = (m?.to && d.messages.find((x) => x.id === m.to)?.by) || d.by;
    return to.kind === "Agent" && to.name === name && others(to.session, me, there);
  };
  const keys = itemKeys(p);
  const found = about.notices().flatMap((n): Found[] => {
    if (!n.mine || theirs(n)) return [];
    const isNew = about.isNew(n);
    const isNews =
      before === undefined
        ? n.state === "waiting" || isNew
        : written.has(entryOf(n) ?? "") || brought(n, isNew);
    if (!isNews) return [];
    const on = n.discussion.guest ? undefined : spotOf(p, n.discussion)?.item.id;
    const place = `discussion ${n.discussion.id}`;
    const { by } = n;
    const who = by.kind === "Owner" ? "Owner" : author({ actor: "Agent", agent: by.name, ...by });
    const at = n.message ? `, message ${n.message.number}` : "";
    return [
      {
        kind: "messages",
        about: on ? (keys.get(on) ?? on.slice(0, 8)) : "Discussion",
        what: `${talkWords[n.kind]} (${place}${at})`,
        by: who,
        order: Number.POSITIVE_INFINITY,
      },
    ];
  });
  return { found, from: before };
}
/** The revision that a project was at then. */
function revisionAt(p: Project, since: number, now: number) {
  let i = p.history.length;
  while (i > 1 && isSince(p.history[i - 1]?.at ?? "", since, now)) i--;
  return i;
}

/** The same thing by the same agent on the same work is one line, with how often. */
function lines(found: readonly Found[]): News[] {
  const out = new Map<string, News>();
  for (const { about, what, by } of [...found].sort((a, b) => a.order - b.order || 0)) {
    const name = JSON.stringify([about, what, by]);
    const had = out.get(name);
    if (had) had.count = (had.count ?? 1) + 1;
    else out.set(name, { about, what, by });
  }
  return [...out.values()];
}

/** The answer to one call of the waiting command, by the access it comes with. */
/** A suggestion for the owner's rules or documents that they have answered (B231). */
export type RuleAnswered = {
  about: "shared" | "project" | "document";
  document: number | undefined;
  session: string | undefined;
};
const ruleNews = (one: RuleAnswered): News => ({
  about:
    one.about === "document"
      ? `your suggestion for ${one.document === undefined ? "a new document" : `document ${one.document}`}`
      : `your suggestion for the rules of ${one.about === "project" ? "this project" : "every project"}`,
  what: "answered, and the tool rules has the answer",
  by: "Owner",
});

/** `ruled` gives what the owner answered after a time of what this access suggested for their rules. */
export function waitReply(
  db: Owner,
  grant: Grant,
  call: WaitCall,
  reach: Reach,
  ruled: (after: number) => readonly RuleAnswered[] = () => [],
): WaitReply {
  const { requestId, payload } = call;
  const fail = (reason: string, why: string) => ({ ok: false as const, reason, why, requestId });
  // It says who did what and when, as the feed does.
  if (!mayRead(grant).texts) return fail("forbidden", refusalWords.readNeedsWrite);
  const p = db.get(grant.projectId);
  if (!p) return fail("gone", refusalWords.unavailable);
  const now = Date.now();
  // Whoever begins at a moment knows no place there, so Hub finds it (B188). If the clock was set
  // back since then nobody can tell what is newer, and it gets what waits.
  const begins = payload.after === undefined && (payload.since ?? now + 1) <= now;
  const since = begins ? payload.since : undefined;
  const from =
    payload.after !== undefined
      ? placeOf(p, payload.after)
      : since !== undefined
        ? revisionAt(p, since, now)
        : undefined;
  if (payload.after !== undefined && from === undefined)
    return fail("rewound", refusalWords.rewound);
  const { client, name = "External client", write, full = false } = grant;
  const me: Asker = { name, client, session: holderSession(client), write, full };
  const kinds = new Set(payload.kinds);
  if (!full && !payload.kinds.some((kind) => !forFull.has(kind)))
    return fail("forbidden", onlyFull);
  const read = from === undefined ? undefined : p.history[from - 1];
  const looked = Math.min(now, payload.looked ?? since ?? Date.parse(read?.at ?? "1970-01-01"));
  const { statuses = defaults().statuses } = db.preferences();
  const there = withAsker(db.there?.(p.id), { agent: name, client, full }) ?? [];
  const state: Then = { p, now, review: db.preferences().review, there };
  const then: Then | undefined =
    from === undefined
      ? undefined
      : {
          p: asRead(p, from),
          now: looked,
          review: db.reviewAt ? db.reviewAt(looked) : state.review,
          there: thereAt(there, looked),
        };
  const last = cursorOf(db, p.id, name);
  const talks = kinds.has("messages") && last !== (payload.message ?? null);
  const moment = since === undefined || payload.message ? undefined : { since, now };
  const talked =
    talks || moment
      ? talkNews(db, p, me, payload.message, reach, there, moment)
      : { found: [], from: payload.message };
  if (!talked) return fail("rewound", refusalWords.rewoundTalk);
  const o = {
    inactive: inactiveStatuses(statuses),
    up: db.upSince?.() ?? 0,
    dealt: (db.alertAcknowledgements?.(p.id) ?? []).filter((k) => k.agent === name),
  };
  const suggested =
    then && kinds.has("answers")
      ? ruled(looked)
          .filter((one) => !others(one.session, me, there))
          .map(ruleNews)
      : [];
  const all = [
    ...suggested,
    ...lines([...workNews(state, then, me, kinds, o), ...(talks ? talked.found : [])]),
  ];
  // Messages that it didn't ask for weren't looked at, so they are news the next time.
  const message = kinds.has("messages") ? last : talked.from;
  return {
    ok: true,
    requestId,
    title: p.title,
    news: all.slice(0, newsMost),
    more: Math.max(0, all.length - newsMost),
    place: { after: cursorAt(p, p.revision), ...(message ? { message } : {}), looked: now },
    ...(since !== undefined && from !== undefined
      ? {
          began: {
            after: cursorAt(p, from),
            ...(talked.from ? { message: talked.from } : {}),
            looked,
          },
        }
      : {}),
  };
}
