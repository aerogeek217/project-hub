import type { Project } from "../contracts";
import type { Grant } from "../contracts/clients";
import type { News, NewsKind, WaitReply } from "../contracts/news";
import { defaults } from "../contracts/preferences";
import type { WaitCall } from "../contracts/wait";
import type { Item } from "../contracts/work";
import { alertsFor, alertsOf } from "./alerts";
import { type Owner, type Reach, refusalWords } from "./clients";
import { queueFor } from "./control";
import type { Notice } from "./discussionInbox";
import { type Agent, cursorOf, entriesSince, talk } from "./discussionReading";
import { cursorAt, type FeedEvent, feedNow, placeOf } from "./feed";
import { mayRead } from "./grantReads";
import { author, holderSession } from "./index";
import { spotOf } from "./issueTalk";
import { itemKeys } from "./keys";
import { levelOf, type Standard } from "./levels";
import { inactiveStatuses } from "./next";
import { isPlan } from "./plans";
import { requests } from "./requests";
import { stopMs } from "./stops";
import { withAsker } from "./trail";
import { returned, workspace } from "./work";

/**
 * What is new for an agent that waits (B180, ADR 0087): the same that it would find in `queue`,
 * `feed` and `discussions`, without any text of others. Nothing is kept for it, and nothing here
 * counts as given to the agent or dealt with, so it finds all of it when it looks.
 */

/** So many lines at the most. The rest is counted, and `feed` has it. */
const newsMost = 20;
/**
 * Work that stopped this long before the command was started is told as well, since the agent may
 * have looked just before that. Work that stopped earlier it has seen.
 */
const lookedMs = 10 * 60_000;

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
/** What happened to work that the agent coordinates, or nothing for what is routine there. */
function workWords({ kind, type, state, to }: FeedEvent): string | undefined {
  if (type === "requirement" || type === "undo") return undefined;
  if (kind === "review")
    return type === "answer" ? "passed by the first checker" : "handed in to be checked";
  if (kind === "result") return "finished";
  if (kind === "blocker")
    return type === "hold"
      ? "put on hold"
      : type === "unhold"
        ? "no longer on hold"
        : "released before it was finished";
  if (kind === "handoff") return type === "return" ? "sent back" : "given to somebody else";
  if (kind !== "decision") return undefined;
  if (type === "answer") return "a question about it was answered";
  // What comes into triage waits for the owner too, but it is no question about work.
  const asks = state === "waiting" && to === "owner" && type !== "create" && type !== "triage";
  return asks ? "a question for the owner" : undefined;
}

type Found = News & { kind: NewsKind; order: number };
type Asker = {
  name: string;
  client: string;
  session: string | undefined;
  full: boolean;
  write: boolean;
};

/** Whether this very agent wrote an entry. Without a session all that has its name is its own. */
const wroteIt = (entry: Project["history"][number] | undefined, { name, session }: Asker) =>
  entry?.agent === name && (!session || !entry.session || entry.session === session);
/** Whether something that is for a session of this name is for another one than this. */
const others = (session: string | null | undefined, me: Asker) =>
  !!session && !!me.session && session !== me.session;

/** What is new in the history after `from`, or what waits now when that is left out. */
function workNews(
  db: Owner,
  p: Project,
  me: Asker,
  kinds: ReadonlySet<NewsKind>,
  from: number | undefined,
  began: number,
): Found[] {
  const now = Date.now();
  const { review, statuses = defaults().statuses } = db.preferences();
  const standard: Standard = { review, now };
  const there = withAsker(db.there?.(), { agent: me.name, client: me.client, full: me.full });
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const keyed = (id: string) => keys.get(id) ?? id.slice(0, 8);
  const found: Found[] = [];
  const told = new Set<number>();
  const tell = (kind: NewsKind, e: FeedEvent, what: string) => {
    if (told.has(e.event)) return;
    told.add(e.event);
    const { event: order, by } = e;
    found.push({ kind, about: keyed(e.about), what, by, order });
  };

  if (from === undefined || from < p.revision) {
    const reads = me.full ? { agent: me.name, client: me.client } : undefined;
    const events = feedNow(p, standard, db.there?.(), reads).filter(
      (e) => e.event > (from ?? 0) && !wroteIt(p.history[e.event - 1], me),
    );
    /** The newest of them about some work that is what is asked for. */
    const last = (id: string, is: (e: FeedEvent) => boolean) =>
      events.filter((e) => e.about === id && is(e)).at(-1);
    const asked = requests(p);
    const back = returned(p);

    if (kinds.has("checks") || kinds.has("reports"))
      // The queue says what is for this agent to check or to sort, by all the rules there are.
      for (const row of queueFor([p], me.name, me.client, review, now, { ...me, there })) {
        const { review: check, triage } = row;
        // One that another agent looks at first comes again once that one has.
        if (kinds.has("checks") && check && !("wait" in check && check.wait)) {
          const e = last(row.id, ({ kind }) => kind === "review");
          if (e) tell("checks", e, "finished work for you to check");
          else if (!check.request && row.dispatched) {
            // An epic is ready to be closed with the last thing in it, which is another item.
            const at = p.history.filter((h) => h.at === row.dispatched).at(-1);
            if (at && at.revision > (from ?? 0) && !wroteIt(at, me))
              found.push({
                ...{ kind: "checks", about: row.key, order: at.revision, by: author(at) },
                what: "everything in it is finished, for you to check",
              });
          }
        }
        if (kinds.has("reports") && triage?.decides === "coordinator") {
          const e = last(row.id, ({ kind, state }) => kind === "decision" && state === "waiting");
          const idea = items.get(row.id)?.origin === "idea";
          if (e) tell("reports", e, `${idea ? "an idea" : "a report"} for you to sort`);
        }
      }
    for (const e of events) {
      const mine = e.to === me.name && e.state === "waiting";
      if (kinds.has("returned") && mine && e.kind === "handoff") {
        const to = back.get(e.about);
        // Which session had it is known only for what came back.
        if (e.type === "return" && to?.revision === e.event && others(to.to.session, me)) continue;
        tell("returned", e, e.type === "return" ? "sent back to you" : "given to you");
      }
      if (!kinds.has("answers")) continue;
      if (mine && e.kind === "decision" && e.type === "answer") {
        const request = e.request ? asked.get(e.request) : undefined;
        if (others(request?.by.session, me)) continue;
        const what =
          request?.kind !== "decide"
            ? "an answer about what you handed in"
            : isPlan(request)
              ? "an answer to your plan"
              : "an answer to your question";
        tell("answers", e, what);
      }
      // What it had been told doesn't hold any more. Whoever asked, or has the work, goes by that.
      if (e.type === "undo" && from !== undefined) {
        const lease = items.get(e.about)?.lease;
        const has = lease && (me.session ? lease.client === me.client : true);
        const holds = has && items.get(e.about)?.worker?.name === me.name;
        const asks = [...asked.values()].some(
          (r) =>
            r.on === e.about &&
            !r.resolution &&
            r.by.agent === me.name &&
            !others(r.by.session, me),
        );
        if (holds || asks) tell("answers", e, "the owner took an answer back");
      }
    }
    // What happened to work that it coordinates. Without a place there is no saying what is new.
    if (me.full && from !== undefined && (kinds.has("work") || kinds.has("notes")))
      for (const e of events) {
        const item = items.get(e.about);
        if (!item || !leads(p, item, items, standard, me)) continue;
        if (kinds.has("notes") && e.type === "progress") tell("notes", e, "a progress note");
        const what = kinds.has("work") ? workWords(e) : undefined;
        if (what) tell("work", e, what);
      }
  }

  // Nobody writes an entry when work just stops, so that is told by the clock (B163).
  if (me.full && kinds.has("work")) {
    const up = db.upSince?.() ?? 0;
    const kept = (db.alertAcknowledgements?.(p.id) ?? []).filter((k) => k.agent === me.name);
    const alerts = alertsOf(p, new Date(now), review, undefined, inactiveStatuses(statuses), up);
    for (const a of alertsFor(p, alerts, me.name, kept)) {
      if (a.kind !== "stopped" || Math.max(Date.parse(a.at), up) + stopMs < began - lookedMs)
        continue;
      if (kept.some((k) => k.id === a.id && k.event === a.event)) continue;
      const about = items.has(a.id) ? keyed(a.id) : "Your work session";
      const what = "nobody has worked on it for 30 minutes";
      found.push({ kind: "work", about, what, by: null, order: p.revision });
    }
  }
  return found;
}
/** Whether this agent coordinates some work: the owner chose it for that, or chose nobody (B138). */
function leads(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  me: Asker,
) {
  const { coordinator } = levelOf(p, item, items, standard);
  return coordinator === undefined || coordinator === me.name;
}

/** What is new for the agent in discussions after `from`, or what waits and it wasn't given yet. */
function talkNews(
  db: Owner,
  p: Project,
  me: Asker,
  from: string | undefined,
  reach: Reach,
): Found[] | undefined {
  const [grant = me.client] = me.client.split("/");
  const { name, client, session } = me;
  const reader: Agent = { kind: "Agent", name, grant, client, session };
  const open = (who: string, project: string) => reach(who, project, true);
  const about = talk(db, p, reader, open, () => ({ key: null, title: "" }));
  const written = new Set<string>();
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
  const keys = itemKeys(p);
  return about.notices().flatMap((n): Found[] => {
    if (!n.mine) return [];
    const isNews =
      from === undefined ? n.state === "waiting" || about.isNew(n) : written.has(entryOf(n) ?? "");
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
export function waitReply(db: Owner, grant: Grant, call: WaitCall, reach: Reach): WaitReply {
  const { requestId, payload } = call;
  const fail = (reason: string, why: string) => ({ ok: false as const, reason, why, requestId });
  // It says who did what and when, as the feed does.
  if (!mayRead(grant).texts) return fail("forbidden", refusalWords.readNeedsWrite);
  const p = db.get(grant.projectId);
  if (!p) return fail("gone", refusalWords.unavailable);
  const from = payload.after === undefined ? undefined : placeOf(p, payload.after);
  if (payload.after !== undefined && from === undefined)
    return fail("rewound", refusalWords.rewound);
  const { client, name = "External client", write, full = false } = grant;
  const me: Asker = { name, client, session: holderSession(client), write, full };
  const kinds = new Set(payload.kinds);
  const message = cursorOf(db, p.id, name);
  const reads = kinds.has("messages") && message !== (payload.message ?? null);
  const talked = reads ? talkNews(db, p, me, payload.message, reach) : [];
  if (!talked) return fail("rewound", refusalWords.rewoundTalk);
  const all = lines([...workNews(db, p, me, kinds, from, payload.began), ...talked]);
  return {
    ok: true,
    requestId,
    title: p.title,
    news: all.slice(0, newsMost),
    more: Math.max(0, all.length - newsMost),
    place: { after: cursorAt(p, p.revision), message },
  };
}
