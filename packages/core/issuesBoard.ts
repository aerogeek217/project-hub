import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import { type Definition, display, type Preferences } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { ownEntries } from "./assignments";
import type { Made } from "./becomes";
import { requestRowId, rowOf } from "./checks";
import { fieldsOf, refusalText } from "./control";
import { timeOf } from "./dates";
import { awaitingDecision, inAgentReview } from "./focus";
import { type IdeasIn, ideasId } from "./ideasColumn";
import { claimed, owner, personId } from "./issuePanel";
import {
  boardType,
  type Filters,
  type IssueRow,
  type IssuesInput,
  issueRows,
  type Let,
  type Listed,
  letThrough,
  noteOf,
  stageOf,
} from "./issuesPage";
import { namesOf } from "./names";
import { byPriority, plannedWork, rankBy } from "./next";
import { doneDays } from "./picture";
import { isPlan } from "./plans";
import { stageFields } from "./preferences";
import { isCheck, listed, openOn, quoted, requests } from "./requests";
import { requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { asksFirst, heldBy, stepWhy, type Unseen, unseenWords, unsettledSteps } from "./settle";
import { isAgentTask, takenIn } from "./tiers";
import type { TalkAsk } from "./topics";
import { nameOf } from "./triagePage";
import { eventOf } from "./undo";
import { undoFailed } from "./undoNews";
import type { WaitsNow } from "./wakePage";
import { wakeWait } from "./wakeUps";

/*
 * The board (W21, B133): a column for each status, and what it does when the owner puts a card in
 * another one. That is the write the status in the panel makes, but no check is answered by it. Pure.
 */

export type BoardColumn = {
  id: string;
  name: string;
  done: boolean;
  cards: Listed[];
  /** How many belong here now, which a card that still stands where it was doesn't. */
  count: number;
  /** How many were done before that. */
  older: number;
};
export type Board = Omit<Let, "rows"> & {
  columns: BoardColumn[];
  count: number;
  steps: number;
  /** New bugs nobody has sorted yet, which have no column. The line about them is there with any. */
  fresh?: number | undefined;
};
export type BoardInput = IssuesInput & {
  now: number;
  /** Where the owner has just put a card, while Hub saves it, by the ID of its row. */
  doing: ReadonlyMap<string, string>;
};
/** What the list is narrowed down to for the bugs nobody has sorted, among what the owner looks for. */
export const freshFilters = (filters: Filters): Filters => ({
  ...filters,
  type: "bug",
  status: "triage",
});
export function issueBoard(input: BoardInput): Board {
  const { projects, stages, priorities, doing, now, shown, filters, kinds } = input;
  const { rows, ...rest } = letThrough(input, true);
  const rank = rankBy(priorities);
  // What agents take first stands first, as in the backlog.
  const next = new Map(
    byPriority(projects, rank)
      .flatMap((p) => plannedWork(p, rank, now).map((item) => issueRows(p).get(item.id)?.id))
      .map((id, at) => [id, at]),
  );
  const newest = (a: IssueRow, b: IssueRow) =>
    a.changed < b.changed ? 1 : a.changed > b.changed ? -1 : a.number - b.number;
  const since = now - doneDays * 86_400_000;
  const at = new Map<string, IssueRow[]>();
  for (const row of rows) {
    const id = doing.get(row.id) ?? stageOf(row, stages);
    const had = at.get(id);
    if (had) had.push(row);
    else at.set(id, [row]);
  }
  const columns = stages.map(({ id, name, semantic }): BoardColumn => {
    const all = at.get(id) ?? [];
    const done = semantic === "Done";
    const recent = done
      ? all.filter(
          (row) =>
            row.id === shown ||
            doing.has(row.id) ||
            (row.closed ?? Date.parse(row.changed)) >= since,
        )
      : all;
    const last = next.size;
    const order =
      semantic === "To do"
        ? (a: IssueRow, b: IssueRow) =>
            (next.get(a.id) ?? last) - (next.get(b.id) ?? last) || newest(a, b)
        : done
          ? (a: IssueRow, b: IssueRow) => (b.closed ?? now) - (a.closed ?? now) || newest(a, b)
          : newest;
    const cards = recent.sort(order);
    return { id, name, done, cards, count: cards.length, older: all.length - cards.length };
  });
  const bugs = ["work", "bug"].includes(boardType(filters.type, kinds));
  const fresh = bugs
    ? letThrough({ ...input, shown: undefined, filters: freshFilters(filters) }).rows.length
    : 0;
  return {
    ...rest,
    columns,
    count: columns.reduce((sum, { cards }) => sum + cards.length, 0),
    steps: columns.reduce((sum, { cards }) => sum + cards.filter((row) => row.under).length, 0),
    ...(fresh ? { fresh } : {}),
  };
}
/**
 * The status a board with room for only one opens on: the first where something waits for the
 * owner, or else the first with anything in it. The ideas come after the statuses in both, since
 * work that waits holds someone up. Undefined on an empty board. `asks` is what the sessions of
 * agents ask, by row.
 */
export const opensOn = (
  { columns }: Board,
  asks: ReadonlyMap<string, string>,
  at: WaitsNow,
  { ideas }: Pick<IdeasIn, "ideas"> = { ideas: [] },
) =>
  columns.find(({ cards }) => cards.some((row) => noteOf(row, at)?.wait || asks.has(row.id)))?.id ??
  (ideas.some(({ waits }) => waits) ? ideasId : undefined) ??
  columns.find(({ cards }) => cards.length)?.id ??
  (ideas.length ? ideasId : undefined);
export const olderWords = (n: number) =>
  `${n} more ${n === 1 ? "was" : "were"} finished over ${doneDays} days ago`;
export const freshWords = (n: number) =>
  n ? `${n} new ${n === 1 ? "bug" : "bugs"}` : "No new bugs";

/**
 * The row of the Inbox with the plan, the question or the check that some work waits with. Undefined
 * for a check that is only in the owner's list, and for one that isn't in the Inbox at all, as that
 * of an agent's own issue or of one on hold.
 */
export function askRow(p: Project, item: Item) {
  const waits = openOn(p, item);
  const ask = waits.find(isPlan) ?? waits.find(({ kind }) => kind === "decide");
  if (awaitingDecision(item) && item.heldFor) return requestRowId(p, item.heldFor);
  if (ask) return rowOf(p, ask.id);
  if (item.hold || isAgentTask(p, item)) return undefined;
  const open = openOn(p, item).filter(isCheck);
  const check = open.find((r) => r.kind === "verify") ?? open[0];
  if (check) return rowOf(p, check.id);
  return inAgentReview(item) ? requestRowId(p, item.id) : undefined;
}
/**
 * What the owner loses for good when something that is done goes back to work, as a question.
 * Undefined where moving it back again leaves everything as it was.
 */
export function reopenAsks(p: Project, id: string) {
  const close = facts(p).closed.get(id);
  if (facts(p).items.get(id)?.stage !== "Done" || !close) return undefined;
  const agent = close.actor === "Agent" ? (close.agent ?? "An agent") : undefined;
  const checked = [...requirements(p).values()].filter(
    (view) => view.checked && view.work.includes(id),
  );
  const names = checked.map(({ record }) => quoted(record.title, 60));
  const answered = [...requests(p).values()].some(
    ({ on, resolution: r }) =>
      on === id && r?.revision === close.revision && r.outcome !== "ended" && !r.by.agent,
  );
  const gone = "and that will no longer count";
  const lost = names.length
    ? `You reviewed ${names.length > 2 ? `${names.length} requirements` : listed(names)} after this was done, ${gone}`
    : close.checked
      ? `You reviewed this after ${agent} closed it, ${gone}`
      : close.unchecked
        ? `${agent} closed this, and you haven't looked at it yet`
        : answered
          ? `You approved this, ${gone}`
          : agent && `${agent} finished this`;
  return lost && `${lost}. Reopen it?`;
}

/** What an agent let go of it to wait for, where a move to this kind of status ends that (B182). */
function endsWait(p: Project, id: string, to: Item["stage"], now: number) {
  const item = facts(p).items.get(id);
  // Undo of Done brings it back with the rest.
  const wait = item && to !== "Done" && to !== item.stage ? wakeWait(item, now) : undefined;
  return wait && !wait.over ? `is waiting for ${quoted(wait.for, 60)}` : undefined;
}
/** The same as a question, for one issue or for several at once. */
export function waitAsks(p: Project, ids: readonly string[], to: Item["stage"], now: number) {
  const waits = ids.flatMap((id) => {
    const why = endsWait(p, id, to, now);
    return why ? [`${nameOf(p, id)} ${why}`] : [];
  });
  if (!waits.length) return undefined;
  const [is, it] =
    waits.length > 1
      ? [`${waits.length} of these are waiting for something`, "them"]
      : [waits[0], "it"];
  return `${is}. If you move ${it}, nobody will be told when that's over. Move ${ids.length > 1 ? "all" : "it"} anyway?`;
}
/** Which waits a yes to that question gives up, each with the question about it alone. */
export const waitsLost = (
  p: Project,
  ids: readonly string[],
  to: Item["stage"],
  now: number,
): ReadonlyMap<string, string> =>
  new Map(
    ids.flatMap((id) => {
      const asks = waitAsks(p, [id], to, now);
      return asks ? [[id, asks] as const] : [];
    }),
  );

type Stages = Pick<Preferences, "stages"> & Partial<Pick<Preferences, "review">>;
const statusOf = (item: Item) => item.stageId ?? item.stage;
/** Whether the move changed the status and nothing else, so that moving it back leaves it as it was. */
function onlyStatus(was: Item, now: Item) {
  const rest = ({ stage: _s, stageId: _i, revision: _r, ...more }: Item) =>
    JSON.stringify(
      Object.entries(more)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return rest(was) === rest(now);
}
/** What became of one that left the plan while the owner had it before them. */
export function leftWords(p: Project, id: string) {
  const item = facts(p).items.get(id);
  if (!item || takenIn(item)) return undefined;
  const name = nameOf(p, id);
  if (item.suggestion === "open") return `Nobody has decided on ${name} yet, so it can't be moved.`;
  if (item.suggestion === "parked") return `${name} was kept for later a moment ago.`;
  if (item.into?.type === "item")
    return `${name} was merged into ${nameOf(p, item.into.id)} a moment ago.`;
  return item.into
    ? `${name} became a requirement a moment ago.`
    : `Someone just decided not to do ${name}.`;
}
export type Moved = Made & {
  /** The status to put it back to, where that leaves everything as it was. */
  undo?: string;
  /** It waits for a check, an answer or the owner's word on a plan, which has to be opened instead. */
  check?: true;
  /** The question in the messages on it, where it is one of those. */
  talk?: TalkAsk;
  /** The step in it that has to be settled first. */
  at?: string;
  /** What comes first, as the end of a sentence about it, also when only the last look found that. */
  why?: string;
  /** What the owner has to say yes to first. */
  asks?: string;
  /** Nobody could say whether a question waits, so it isn't done (B150). */
  held?: Unseen;
};
/**
 * Puts an issue under another status, by the write and the rules of the status in the panel. One
 * that was moved since the owner looked stays where it is. `sure` is the question they said yes to,
 * `talk` what waits for them in messages as the window has it, and `anyway` that they go on where
 * the messages can't be read.
 */
export async function moveIssue(
  sends: Sends,
  project: Project,
  id: string,
  to: Definition,
  prefs: Stages,
  {
    from,
    back = false,
    sure,
    now = Date.now(),
    talk: known,
    anyway,
  }: {
    from: string;
    back?: boolean;
    sure?: string | undefined;
    now?: number;
    talk?: DiscussionsWaiting | undefined;
    anyway?: boolean | undefined;
  },
): Promise<Moved> {
  let talk = known;
  const itemIn = (p: Project) => facts(p).items.get(id);
  const nameAt = (item: Item) =>
    prefs.stages.find((one) => one.id === statusOf(item))?.name ?? item.stage;
  const stage = to.semantic as Item["stage"];
  const asked = (p: Project, item: Item) => asksFirst(p, item, stage, talk);
  /** What is under it goes on when it is done, so that comes first. */
  const step = (p: Project, item: Item) =>
    to.semantic === "Done" ? unsettledSteps(p, item, now, talk)[0] : undefined;
  const asks = (p: Project) =>
    stage === "Done" ? undefined : (reopenAsks(p, id) ?? waitAsks(p, [id], stage, now));
  const stands = (p: Project) => {
    const item = itemIn(p);
    if (!item || !takenIn(item)) return false;
    // It is there already, whoever put it there.
    if (statusOf(item) === to.id) return true;
    return statusOf(item) === from && !asked(p, item) && !step(p, item) && asks(p) === sure;
  };
  const refused = (p: Project, text: string, reason?: string): Moved => {
    const item = itemIn(p);
    const no = (text: string) => ({ ok: false as const, project: p, text });
    const name = nameOf(p, id);
    const left = leftWords(p, id);
    if (left) return no(left);
    const first = item && asked(p, item);
    if (first) {
      const why = first.is === "check" ? "is waiting for a review" : first.why;
      return {
        ...no(`${name} ${why}, so it stays in ${nameAt(item)}.`),
        why: first.why,
        ...(back ? {} : { check: true, ...(first.talk ? { talk: first.talk } : {}) }),
      };
    }
    if (item && statusOf(item) !== from)
      return no(`Someone already moved ${name} to ${nameAt(item)}, so Hub left it there.`);
    const under = item && step(p, item);
    if (under) {
      const why = stepWhy(p, under);
      return { ...no(`${name} ${why}, so ${name} stays in ${nameAt(item)}.`), why, at: under.id };
    }
    const question = asks(p);
    if (question && question !== sure)
      return back
        ? { ...no(changedSince(name)), why: sinceWords }
        : { ...no(question), asks: question, why: endsWait(p, id, stage, now) };
    const why = reason && refusalText(p, id, reason, namesOf(prefs));
    return no(why || text || `${name} has changed, so Hub didn't move it.`);
  };
  if (!stands(project)) return refused(project, "");
  let was: Item | undefined;
  /** What this window has by now can be newer than what the owner looked at. */
  let gone = false;
  const sent = await sends.send(
    (p) => {
      const item = itemIn(p);
      gone = !stands(p);
      if (!item || gone || statusOf(item) === to.id) return undefined;
      was = item;
      const fields = { ...fieldsOf(item), ...stageFields(prefs as Preferences, to.id) };
      return { action: { type: "edit", id, fields } };
    },
    stands,
    anyway,
  );
  if (!sent.ok) {
    const { held, project: then, text } = sent;
    if (held?.held === "asked") talk = held.talk;
    else if (held)
      return {
        ...{ ok: false, project: then, held: held.held },
        text: unseenWords(then, held.held, nameOf(then, id)),
      };
    // Taken back, it is the Undo that nobody is sure of.
    if (back && sent.unsure !== undefined) return { ok: false, project: then, ...undoFailed(sent) };
    return refused(then, text, sent.reason);
  }
  if (gone) return refused(sent.project, "");
  const { project: then } = sent;
  const item = itemIn(then);
  const same = was && item && statusOf(item) === to.id && onlyStatus(was, item);
  const name = nameOf(then, id);
  const text = back
    ? `Undone. ${name} is back in ${to.name}.`
    : to.semantic === "Done"
      ? `You closed ${name}.`
      : `Moved ${name} to ${to.name}.`;
  // Done is the owner's answer to it, which goes back as any other (B166).
  if (to.semantic === "Done")
    return { ok: true, project: then, text, event: eventOf(then, sent.part) };
  const undo = !back && !sure && same;
  return { ok: true, project: then, text, ...(undo ? { undo: from } : {}) };
}
/** Work the owner has now, by a claim of their own. */
const yours = (item: Item | undefined, now: number) =>
  !!item?.worker && claimed(item, now) && personId(item.worker) === personId(owner);
/**
 * The owner starts on an issue themselves (PH-96): the claim that the button in its details makes,
 * so that agents leave it alone. One that somebody has started since they looked stays with them.
 * `was` is what Undo brings back.
 */
export async function startIssue(
  sends: Sends,
  id: string,
  prefs: Stages,
  now = Date.now(),
): Promise<Moved & { was?: Item }> {
  const itemIn = (p: Project) => facts(p).items.get(id);
  const waits = (p: Project) => {
    const item = itemIn(p);
    return !!item && takenIn(item) && item.stage === "To do" && !heldBy(item, now);
  };
  let was: Item | undefined;
  const sent = await sends.send(
    (p) => {
      if (!waits(p)) return undefined;
      was = itemIn(p);
      return { action: { type: "claim", id, worker: owner } };
    },
    (p) => waits(p) || yours(itemIn(p), now),
  );
  const { project: then } = sent;
  const item = itemIn(then);
  const name = nameOf(then, id);
  if (sent.ok && item?.lease && yours(item, now)) {
    const text = `You're working on ${name} until ${timeOf(item.lease.until)}.`;
    return { ok: true, project: then, text, ...(was ? { was } : {}) };
  }
  const who = item && heldBy(item, now);
  const why = who
    ? `${who === "someone" ? "Someone" : who} has already started on ${name}, so it stays with them.`
    : sent.ok
      ? `${name} has changed, so you haven't started on it.`
      : ((sent.reason && refusalText(then, id, sent.reason, namesOf(prefs))) ?? sent.text);
  return { ok: false, project: then, text: leftWords(then, id) ?? why };
}
const sinceWords = "has changed since, so that can't be undone";
const changedSince = (name: string) => `${name} ${sinceWords}.`;
/**
 * Takes that back: they let go of it, and it is where it was and with whom it was. What an agent has
 * worked on since stays, also when nobody is on it now.
 */
export async function undoStart(
  sends: Sends,
  id: string,
  was: Item,
  prefs: Stages,
  now = Date.now(),
): Promise<Made> {
  const itemIn = (p: Project) => facts(p).items.get(id);
  /** Somebody else has had it since, also when the owner has it again by now. */
  const others = (p: Project) =>
    ownEntries(p, id).some(
      ({ actor, work }) =>
        work.type === "claim" && work.item.revision > was.revision && actor !== "Owner",
    );
  const mine = (p: Project) => yours(itemIn(p), now) && !others(p);
  const free = (p: Project) => {
    const item = itemIn(p);
    const theirs = !!item?.worker && personId(item.worker) === personId(owner);
    const doing = item?.stage === "Doing" && theirs;
    return doing && !item.wait && !claimed(item, now) && !others(p);
  };
  const back = (p: Project) => itemIn(p)?.stage === "To do";
  const freed = await sends.send(
    (p) => (mine(p) ? { action: { type: "release", id } } : undefined),
    (p) => mine(p) || free(p),
  );
  const sent = freed.ok
    ? await sends.send(
        (p) => {
          const item = itemIn(p);
          if (!item || !free(p)) return undefined;
          const { stage, stageId, worker } = fieldsOf(was);
          return {
            action: { type: "edit", id, fields: { ...fieldsOf(item), stage, stageId, worker } },
          };
        },
        (p) => free(p) || back(p),
      )
    : freed;
  const { project: then } = sent;
  const name = nameOf(then, id);
  if (sent.ok && back(then))
    return {
      ok: true,
      project: then,
      text: `Undone. ${name} is back in ${display([...prefs.stages], statusOf(was))}.`,
    };
  if (!sent.ok && sent.unsure !== undefined)
    return { ok: false, project: then, ...undoFailed(sent) };
  return { ok: false, project: then, text: changedSince(name) };
}
