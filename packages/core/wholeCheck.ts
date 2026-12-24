import type { Project } from "../contracts";
import { type CriterionReport, requestLimits } from "../contracts/requests";
import { type Requirement, requirementLimits } from "../contracts/requirements";
import type { Item } from "../contracts/work";
import {
  type Check,
  checksOf,
  checkText,
  concernSentence,
  concernsIn,
  deliveryOf,
  type FoundBugs,
  foundBugs,
  nameOf,
  needName,
  reportedSince,
  sentBy,
  sinceWords,
  tooLarge,
  wentWords,
} from "./checks";
import { doneByWords, listed, openOn, type Request, requests, uncheckedWords } from "./requests";
import { type RequirementView, requirements, sameText } from "./requirements";
import { facts } from "./rollup";
import { perProject, setAside } from "./tiers";
import { type AlsoRow, alsoReported } from "./triagePage";
import { blockedBy, workspace } from "./work";

/**
 * What the owner reads when one check covers whole requirements (ADR 0044,
 * B62): each criterion with what the agents say of it, what the check leaves
 * out, and what moved while they read. An agent's "met" is its own report, told
 * as such and never as a result. Pure reads; the answers are in wholeAnswer.ts.
 */

/**
 * What an answer is about, as the owner read it. The write of one has the same shape, but
 * for the text and the work of each requirement, which only the page knows.
 */
export type Read = {
  requests: readonly string[];
  requirements: readonly {
    id: string;
    wording: number;
    /** The requirement as it read. */
    record?: Requirement;
    /** Its work on the page, by item: the pieces, the bugs the check closes and what is Done. */
    work?: readonly string[];
    /** The revision each piece of it that is Done was closed at. What its agent says is of that round. */
    done?: Readonly<Record<string, number>>;
  }[];
  closes?: readonly string[] | undefined;
  /** The other bugs it shows, by item: fixed, open for a Pass to close, or why they stay open. Only the page knows them. */
  bugs?: Readonly<Record<string, string>>;
  /** The problems reported on its pieces, as `concernsIn` has them: an agent task can report one later. */
  concerns?: readonly string[] | undefined;
};
/** The bugs earlier checks of some pieces filed that no requirement here waits for, as the page shows them. */
function bugsRead(p: Project, check: Check): Record<string, string> {
  const { fixed, open, stays } = wholeBugs(p, check);
  return Object.fromEntries([
    ...fixed.map(({ id }) => [id, "fixed"]),
    ...open.map(({ id }) => [id, "open"]),
    ...stays.map(({ item, why }) => [item.id, why]),
  ]);
}
/** When each of these that is Done was closed, by its revision. */
function closedAt(p: Project, work: readonly string[]): Record<string, number> {
  const { items } = workspace(p);
  const { closed } = facts(p);
  return Object.fromEntries(
    work.flatMap((id) => {
      const at = items.get(id)?.stage === "Done" && closed.get(id)?.revision;
      return at ? [[id, at]] : [];
    }),
  );
}
/** Work that was Done when the owner read it and has gone another round since, or is in one. */
export const doneAnew = (p: Project, { done = {} }: Read["requirements"][number]) => {
  const now = closedAt(p, Object.keys(done));
  return Object.keys(done).filter((id) => now[id] !== done[id]);
};
export function readOf(p: Project, check: Check): Read {
  const { items } = workspace(p);
  const here = new Set([...check.requests.map((r) => r.on), ...check.closes]);
  return {
    requests: check.requests.map((r) => r.id),
    requirements: check.requirements.map((view) => ({
      id: view.record.id,
      wording: view.wording,
      record: view.record,
      work: view.work.filter((id) => here.has(id) || items.get(id)?.stage === "Done"),
      done: closedAt(p, view.work),
    })),
    closes: check.closes,
    bugs: bugsRead(p, check),
    concerns: concernsIn(p, check.requests),
  };
}
type Named = Readonly<Record<string, string | number>>;
const sameIn = (a: Named = {}, b: Named = {}) =>
  [...Object.keys(a), ...Object.keys(b)].every((id) => a[id] === b[id]);
const sameIds = (a: readonly string[] = [], b: readonly string[] = []) =>
  a.length === b.length && a.every((id) => b.includes(id));
const sameRecord = (a: Requirement | undefined, b: Requirement | undefined) =>
  !a || !b ? a === b : sameText(a, b) && a.pending?.revision === b.pending?.revision;
/** Whether both show the same: the same pieces, the same text, and the same work beside them. */
export const sameRead = (a: Read, b: Read) =>
  sameIds(a.requests, b.requests) &&
  sameIds(a.closes, b.closes) &&
  sameIn(a.bugs, b.bugs) &&
  sameIds(a.concerns, b.concerns) &&
  a.requirements.length === b.requirements.length &&
  a.requirements.every((one) => {
    const other = b.requirements.find(({ id }) => id === one.id);
    return (
      other?.wording === one.wording &&
      sameRecord(one.record, other.record) &&
      sameIds(one.work, other.work) &&
      sameIn(one.done, other.done)
    );
  });

type Written = { revision: number; wording: number; record: Requirement };
/** Every entry of each requirement with the revision its text dated from then, oldest first. */
const written = perProject((p) => {
  const out = new Map<string, Written[]>();
  for (const { work: w, revision } of p.history) {
    if (w?.type !== "requirement") continue;
    const { requirement: record, same } = w;
    const list = out.get(record.id) ?? [];
    const before = list.at(-1);
    const moved = !before || (!sameText(before.record, record) && !same);
    list.push({ revision, wording: moved ? revision : before.wording, record });
    out.set(record.id, list);
  }
  return out;
});
/** The latest of its entries that fits. */
const textBy = (p: Project, id: string, fits: (one: Written) => boolean) =>
  written(p).get(id)?.filter(fits).at(-1)?.record;
/** A requirement as it was at a revision. Undefined before there was one. */
const textAt = (p: Project, id: string, revision: number) =>
  textBy(p, id, (one) => one.revision <= revision);

/** A part of a requirement that reads differently now. One without `before` is new, one without `after` is gone. */
export type TextChange = { part: string; before?: string; after?: string };
function textChanges(before: Requirement, after: Requirement): TextChange[] {
  const part = (name: string, was: string | undefined, is: string | undefined): TextChange[] =>
    was === is
      ? []
      : [{ part: name, ...(was ? { before: was } : {}), ...(is ? { after: is } : {}) }];
  const text = ({ criteria }: Requirement, n: number) => criteria.find((c) => c.n === n)?.text;
  const numbers = new Set([...before.criteria, ...after.criteria].map((c) => c.n));
  return [
    ...part("Title", before.title, after.title),
    ...part("What it has to do", before.statement, after.statement),
    ...[...numbers]
      .sort((a, b) => a - b)
      .flatMap((n) => part(`Criterion ${n}`, text(before, n), text(after, n))),
  ];
}

/** Something that moved since the owner read a check, in one sentence. */
export type Change = {
  text: string;
  /** The requirement whose text it is, with what that said and what it says now. */
  of?: string;
  parts?: TextChange[];
  /** The answer can't be given on what they read: none at all, or only no Pass. */
  stops?: "pass" | "any";
};
const accepted = ({ record }: RequirementView) => record.state === "accepted";
/** The open check of a piece of work that nothing holds. */
const askedOn = (p: Project, id: string) =>
  workspace(p).items.get(id)?.hold
    ? undefined
    : openOn(p, id).find((r) => r.kind === "verify" && !r.resolution);

/** Why a Pass can't close a bug the check was to close, or nothing when it can. */
function stuckBug(p: Project, bug: Item, pieces: ReadonlySet<string>) {
  if (setAside(bug)) return bug.suggestion === "parked" ? "is kept for later" : "was dropped";
  if (bug.heldFor) return "is waiting for your answer";
  if (bug.hold) return "is on hold";
  if (blockedBy(bug, workspace(p).items).length) return "is blocked";
  // It closes with the piece whose check found it, and under another piece it is out of place.
  const on = bug.found && requests(p).get(bug.found)?.on;
  return on && on === bug.parent && pieces.has(on) ? undefined : "was moved";
}
/** Of these bugs, the ones that could be closed now with the pieces they are under. */
export function closable(p: Project, bugs: readonly string[], pieces: ReadonlySet<string>) {
  const { items } = workspace(p);
  return bugs.filter((id) => {
    const bug = items.get(id);
    return bug && bug.stage !== "Done" && !stuckBug(p, bug, pieces);
  });
}
/** The agent that last took an item out of Done, when it was one. */
function reopener(p: Project, id: string) {
  let done = false;
  let by: string | undefined;
  for (const { work, agent } of p.history) {
    if (!work || !("item" in work) || work.item.id !== id) continue;
    const now = work.item.stage === "Done";
    if (done && !now) by = agent;
    done = now;
  }
  return by;
}
/** The requirements among these that a piece of work was last linked to. */
function lastFor(p: Project, item: string, ids: readonly string[]) {
  for (let i = p.history.length - 1; i >= 0; i--) {
    const w = p.history[i]?.work;
    if (!w || !("item" in w) || w.item.id !== item) continue;
    const found = ids.filter((id) => w.item.cites?.includes(id));
    if (found.length) return found;
  }
  return ids;
}

/**
 * What moved since the owner read a check: text they changed, a piece that was settled, held
 * or no longer counts, a bug it can't close now, and work that is open and wasn't in it. The
 * last is said for as long as it is so, since it keeps the whole from being met.
 */
export function changesSince(p: Project, read: Read): Change[] {
  const { items } = workspace(p);
  const views = requirements(p);
  const known = requests(p);
  const out: Change[] = [];
  const say = (text: string, stops?: Change["stops"], of?: string, parts?: TextChange[]) => {
    if (out.some((one) => one.text === text)) return;
    out.push({ text, ...(stops ? { stops } : {}), ...(of && parts?.length ? { of, parts } : {}) });
  };
  const going: {
    view: RequirementView;
    work: readonly string[] | undefined;
    anew: readonly string[];
  }[] = [];
  const checked = new Set<string>();
  for (const one of read.requirements) {
    const { id, wording, record, work } = one;
    const view = views.get(id);
    if (!view) {
      say("This requirement isn't in Hub any more.", "any");
      continue;
    }
    const key = needName(p, view);
    if (!accepted(view)) {
      say(
        view.record.state === "deferred" ? `You kept ${key} for later.` : `You dropped ${key}.`,
        "any",
      );
      continue;
    }
    const was = record ?? textBy(p, id, (entry) => entry.wording === wording);
    const parts = was && textChanges(was, view.record);
    const reworded = record && !sameText(record, view.record);
    if (view.wording !== wording) say(`You changed ${key}.`, "any", id, parts);
    // A correction that leaves an earlier check standing leaves this one standing too.
    else if (reworded) say(`You corrected the wording of ${key}.`, undefined, id, parts);
    const [had, has] = [record?.pending, view.record.pending];
    if (record && has && has.revision !== had?.revision)
      say(`${view.proposal?.by ?? has.by} suggested a change to ${key}.`);
    else if (had && !has && !reworded) say(`The change suggested to ${key} has been answered.`);
    if (view.status === "verified") {
      say(`You've already checked ${key}.`, "any");
      for (const piece of view.work) checked.add(piece);
    } else going.push({ view, work, anew: doneAnew(p, one) });
  }
  const mine = new Set(read.closes ?? []);
  /** Pieces that wait still, on which nothing the owner read is left to check. */
  const adrift: string[] = [];
  const ids = read.requirements.map(({ id }) => id);
  const pieces = new Set(read.requests.flatMap((id) => known.get(id)?.on ?? []));
  for (const id of read.requests) {
    const r = known.get(id);
    if (!r) {
      say("One of its issues isn't in Hub any more.", "any");
      continue;
    }
    mine.add(r.on);
    const item = items.get(r.on);
    const key = nameOf(p, r.on);
    const s = r.resolution;
    if (s) {
      // The check of the whole says it already.
      if (s.outcome === "passed" && checked.has(r.on)) continue;
      say(
        s.unchecked
          ? `${s.by.agent ?? "An agent"} closed ${key} before you checked it${doneByWords(s.doneBy, s.by.agent)}.`
          : wentWords(p, r).text,
        "any",
      );
      continue;
    }
    if (item?.hold)
      say(
        item.heldFor
          ? `${key} is waiting for your answer to a question first.`
          : `${key} is on hold.`,
        "any",
      );
    if (ids.length && !ids.some((one) => views.get(one)?.work.includes(r.on))) adrift.push(r.on);
    if (!read.concerns) continue;
    const had = read.concerns.filter((one) => one.startsWith(`${id} `)).length;
    const has = concernsIn(p, [r]).length;
    if (reportedSince(p, r, read.concerns).length) say(`${key}: ${concernSentence(p, r)}`, "pass");
    else if (has < had)
      say(
        `${has ? "Fewer problems are" : "No problem is"} reported with ${key} ${has ? "now" : "any more"}.`,
      );
  }
  for (const { view, work } of going) {
    const { id: need } = view.record;
    const gone = work
      ? work.filter((id) => !view.work.includes(id))
      : adrift.filter((id) => lastFor(p, id, ids).includes(need));
    for (const id of gone)
      say(
        `${nameOf(p, id)} isn't part of ${needName(p, view)} any more.`,
        adrift.includes(id) ? "any" : undefined,
      );
  }
  for (const id of read.closes ?? []) {
    const bug = items.get(id);
    const key = nameOf(p, id);
    if (!bug || bug.stage === "Done") {
      // On its own that stops nothing: there is one bug less to close.
      if (bug) say(`${key} is already closed.`);
      continue;
    }
    const why = stuckBug(p, bug, pieces);
    if (why) say(`${key} ${why}, so your approval can't close it.`, "pass");
  }
  // A bug that none of these requirements waits for. A Pass closes the open ones as well, so one
  // that is open again, or can be closed only now, has to be read before it.
  const waiting = read.requests.flatMap((id) => {
    const r = known.get(id);
    return r && !r.resolution ? [r] : [];
  });
  const shown = read.bugs ?? {};
  const bugs = read.bugs
    ? bugsRead(p, { requests: waiting, requirements: [], closes: [...(read.closes ?? [])] })
    : {};
  for (const [id, is] of Object.entries(bugs)) {
    const was = shown[id];
    // One that is linked is said below, with what it is for.
    if (was === is || going.some(({ view }) => view.work.includes(id))) continue;
    const key = nameOf(p, id);
    const bug = items.get(id);
    if (is === "fixed") {
      // One the page only counted, beyond those a Pass closes, comes into its list that way.
      if (!pieces.has(id)) say(`${key} is already closed.`);
    } else if (was === "fixed") {
      const by = reopener(p, id);
      say(by ? `${by} reopened ${key}.` : `${key} is open again.`, "pass");
    } else if (is === "open") say(`Your approval would now close ${key} as well.`, "pass");
    else if (bug)
      say(`${key} ${stuckBug(p, bug, pieces) ?? "stays open"}, so your approval can't close it.`);
  }
  const { closed } = facts(p);
  for (const { view, work, anew } of going) {
    const need = needName(p, view);
    for (const id of view.work) {
      const item = items.get(id);
      if (!item) continue;
      const key = nameOf(p, id);
      const asked = askedOn(p, id);
      const done = item.stage === "Done";
      // A bug to close with the others that has come with a check of its own is news as well.
      if (done || (mine.has(id) && !(asked && !pieces.has(id)))) {
        // What its agent says of the criteria is another report now, and maybe another answer.
        if (done && anew.includes(id)) {
          const { actor, agent = "An agent" } = closed.get(id) ?? { actor: "Owner" };
          say(`${actor === "Agent" ? agent : "You"} closed ${key} again.`, "pass");
        } else if (work && !work.includes(id))
          say(`${key} ${done ? "is done, and it's" : "is"} part of ${need} as well now.`);
        continue;
      }
      const by = view.playedBy?.get(id);
      const did = {
        linked: `linked ${key} to ${need}`,
        accepted: `accepted ${key} for ${need}`,
        reopened: `reopened ${key}`,
        restored: `brought ${key} back`,
      };
      const how = item.hold ? "is on hold" : "isn't done yet";
      if (asked)
        say(`${sentBy(p, asked) ?? "An agent"} finished ${key} for ${need} as well.`, "pass");
      else
        say(
          by
            ? `${by.agent} ${did[by.how]}, and it ${how}.`
            : `${need} also needs ${key}, which ${how}.`,
          "pass",
        );
    }
  }
  for (const view of liveCheck(p, read)?.requirements ?? [])
    if (!ids.includes(view.record.id)) say(`${needName(p, view)} is ready for your check as well.`);
  return out;
}
/** How many changes are said before the rest are counted: an agent can make any number of them. */
const changesShown = 3;
/** What to say of what moved where there is little room: what stops an answer first, and how many more there are. */
export function inShort(moved: readonly Change[]): { first: Change[]; more: number } {
  const order = (one: Change) => ["any", "pass", undefined].indexOf(one.stops);
  const first = [...moved].sort((a, b) => order(a) - order(b)).slice(0, changesShown);
  return { first, more: moved.length - first.length };
}
/** The same in one paragraph. */
export function shortWords(moved: readonly Change[]) {
  const { first, more } = inShort(moved);
  return [...first.map((one) => one.text), ...(more ? [`And ${more} more.`] : [])].join(" ");
}

/** The check that asks about any of these requirements now, while one is ready. */
const liveCheck = (p: Project, { requirements: wanted }: Read) =>
  checksOf(p).find((one) =>
    one.requirements.some((view) => wanted.some(({ id }) => id === view.record.id)),
  );
/**
 * The check to go on with after something moved: the one the Inbox has for these
 * requirements, or else what is left of what the owner read. That can still be
 * failed while other work keeps it from being met. A requirement that has lost all
 * its work has nothing to check. With no requirement left in it, each piece is
 * answered on its own.
 */
export function checkNow(p: Project, read: Read): Check {
  const live = liveCheck(p, read);
  if (live) return live;
  const wanted = read.requirements.flatMap(({ id }) => requirements(p).get(id) ?? []);
  const views = wanted.filter(
    (view) =>
      accepted(view) &&
      view.status !== "verified" &&
      (view.work.length > 0 || !read.requests.length),
  );
  const known = requests(p);
  const work = views.length
    ? views.flatMap((view) => view.work)
    : read.requests.flatMap((id) => known.get(id)?.on ?? []);
  const asked = new Set([...new Set(work)].map((id) => askedOn(p, id)));
  return {
    requests: [...known.values()].filter((r) => asked.has(r)).slice(0, requirementLimits.pieces),
    requirements: views,
    closes: [],
  };
}

/** How many pieces of work a sentence names before it counts them. */
export const namedShown = 3;
/**
 * "PS-R1 isn't met yet, because PS-4 isn't done.", for those of these requirements that the owner says
 * are met and that still have open work. `done` is work the same answer closes.
 */
export function staysWords(
  p: Project,
  met: readonly string[],
  done: ReadonlySet<string> = new Set(),
): string[] {
  const { items } = workspace(p);
  const known = requirements(p);
  const waits = new Map<string, string[]>();
  for (const id of met) {
    const view = known.get(id);
    if (!view || !accepted(view) || view.status === "verified") continue;
    const open = view.work.filter((one) => items.get(one)?.stage !== "Done" && !done.has(one));
    if (!open.length) continue;
    const what =
      open.length > namedShown
        ? `${open.length} of its issues aren't`
        : `${listed(open.map((one) => nameOf(p, one)))} ${open.length === 1 ? "isn't" : "aren't"}`;
    waits.set(what, [...(waits.get(what) ?? []), needName(p, view)]);
  }
  return [...waits].map(
    ([what, needs]) =>
      `${listed(needs)} ${needs.length === 1 ? "isn't" : "aren't"} met yet, because ${what} done.`,
  );
}

/**
 * The User requirements a piece is or may be the last work of, and that nobody has checked once
 * it is Done. The owner can accept that piece in a coordinator's place, and that is no check of
 * them (B63). The answer is the same before it is Done and after.
 */
export function checksLeft(p: Project, item: string): RequirementView[] {
  const { items } = workspace(p);
  const over = (id: string) => id === item || items.get(id)?.stage === "Done";
  return [...requirements(p).values()].filter(
    (view) =>
      view.record.for === "user" &&
      accepted(view) &&
      view.status !== "verified" &&
      view.work.includes(item) &&
      // Open work that an agent linked may never have been part of it, as in `finishes`.
      view.work.every((id) => over(id) || view.byAgent.includes(id)),
  );
}
/** That for the owner, before they approve the piece. */
export function lastPieceWords(p: Project, item: string) {
  const views = checksLeft(p, item);
  if (!views.length) return undefined;
  const needs = listed(views.map((view) => needName(p, view)));
  const still = views.length === 1 ? `${needs} still needs` : "they still need";
  return `This may be the last issue for ${needs}. If you approve it, ${still} your check.`;
}
/**
 * And once they have: what still needs their check, or waits for work an agent added, with the
 * one to open first (B63).
 */
export function acceptedLast(p: Project, item: string) {
  const views = checksLeft(p, item);
  const { items } = workspace(p);
  const isReady = (view: RequirementView) =>
    view.work.every((id) => items.get(id)?.stage === "Done");
  const ready = views.filter(isReady);
  const [first] = ready.length ? ready : views;
  if (!first) return undefined;
  const need = ready.length === 1 ? "needs" : "need";
  return {
    text: [
      ...(ready.length
        ? [`${listed(ready.map((view) => needName(p, view)))} still ${need} your check.`]
        : []),
      ...staysWords(
        p,
        views.map((view) => view.record.id),
      ),
    ],
    open: {
      requirement: first.record.id,
      label: !ready.length ? "Open it" : ready.length === 1 ? "Check it" : "Check the first",
    },
  };
}

/** What an agent says of one criterion, from its review of one piece. */
export type Report = {
  /** The piece it sent. */
  key: string;
  who: string;
  said: CriterionReport["met"];
  /** Its report in Hub's words, which never read as a result. */
  text: string;
  /** How it knows, in its own words. */
  evidence?: string;
  /** The criterion read differently when it said so. */
  earlier?: true;
};
export type Criterion = {
  n: number;
  text: string;
  reports: Report[];
  /** Said when nobody says whether it is met as it reads now: "Builder didn't test this". */
  untested?: string;
};
/**
 * The request that speaks for each piece of a requirement's work: its own in this check, or
 * for a piece that is Done the one settled as it went there. Any other is about a round
 * that came to nothing, and work that is still open has nothing to show for it yet.
 */
function sources(p: Project, check: Check, view: RequirementView) {
  const mine = new Map(check.requests.map((r) => [r.on, r]));
  const { closed } = facts(p);
  const { items } = workspace(p);
  const settled = [...requests(p).values()].filter((r) => r.kind !== "decide" && r.resolution);
  return view.work.flatMap((id): Request[] => {
    const own = mine.get(id);
    if (own) return [own];
    if (items.get(id)?.stage !== "Done") return [];
    const at = closed.get(id)?.revision;
    const last = settled.filter((r) => r.on === id && r.resolution?.revision === at).at(-1);
    return last ? [last] : [];
  });
}
/** The revision at which the work a request is about was sent. */
const sentAt = (p: Project, r: Request) => deliveryOf(p, r)?.revision ?? r.revision;
const names = (list: string[]) => listed([...new Set(list)]);

/**
 * The criteria of a requirement with what the agents say of each: those who sent
 * the pieces of this check, and those whose pieces are done already. What was said
 * of an earlier text is told as that.
 */
export function criteriaOf(p: Project, check: Check, view: RequirementView): Criterion[] {
  const { id, criteria } = view.record;
  const sent = sources(p, check, view).map((r) => ({
    r,
    who: sentBy(p, r) ?? "The agent",
    said: (checkText(p, r).criteria ?? []).filter((one) => one.requirement === id),
  }));
  return criteria.map(({ n, text }) => {
    const on = sent.flatMap(({ r, who, said }) => {
      const report = said.find((one) => one.criterion === n);
      return report ? [{ r, who, ...report }] : [];
    });
    const reports = on.flatMap(({ r, who, met, evidence }): Report[] => {
      if (met === "untested" && !evidence) return [];
      const then = textAt(p, id, sentAt(p, r))?.criteria.find((c) => c.n === n)?.text;
      const earlier = then !== undefined && then !== text;
      const it = earlier ? "the earlier text is" : "it's";
      const not = earlier ? "the earlier text isn't" : "it isn't";
      const words = {
        yes: `says ${it} met`,
        no: `says ${not} met`,
        untested: "didn't test this",
      }[met];
      return [
        {
          key: nameOf(p, r.on),
          who,
          said: met,
          text: `${who} ${words}`,
          ...(evidence ? { evidence } : {}),
          ...(earlier ? { earlier: true as const } : {}),
        },
      ];
    });
    // Those who said that they didn't, or everyone when nobody said a word. Silent once anyone
    // speaks of it as it reads now, and never twice for one who says how it came.
    const told = reports.some((one) => one.said !== "untested" && !one.earlier);
    const nobody = on.length ? on.filter((one) => one.met === "untested" && !one.evidence) : sent;
    return {
      n,
      text,
      reports,
      ...(!told && nobody.length
        ? { untested: `${names(nobody.map((one) => one.who))} didn't test this` }
        : {}),
    };
  });
}

/**
 * What the agent that sent one piece of work says of the requirements it is for, with only
 * the criteria it reported on. For a spot check, which is never part of a whole one (B63).
 */
export function reportedIn(p: Project, r: Request) {
  const said = checkText(p, r).criteria ?? [];
  const check: Check = { requests: [r], requirements: [], closes: [] };
  return [...requirements(p).values()].flatMap((view) => {
    const { id } = view.record;
    const told = said.filter((one) => one.requirement === id).map((one) => one.criterion);
    if (!accepted(view) || !told.length || !view.work.includes(r.on)) return [];
    const mine = criteriaOf(p, check, { ...view, work: [r.on] });
    const criteria = mine.filter(({ n }) => told.includes(n));
    return criteria.length ? [{ view, criteria }] : [];
  });
}

/** How many criteria a doubt names before it counts them. */
const doubtsNamed = 3;
/**
 * What the agents' own word says against a Pass, in a line or two above it: criteria one of
 * them says aren't met, and those nobody tested as they read now. Undefined when there is
 * nothing of the kind, or when no agent sent anything.
 */
export function doubts(p: Project, check: Check): string | undefined {
  type One = { n: number; view: RequirementView };
  const no = new Map<string, One[]>();
  const [untested, older]: [One[], One[]] = [[], []];
  let all = 0;
  for (const view of check.requirements)
    for (const c of criteriaOf(p, check, view)) {
      all++;
      const one = { n: c.n, view };
      const now = c.reports.filter((r) => !r.earlier);
      const against = [...new Set(now.filter((r) => r.said === "no").map((r) => r.who))];
      for (const who of against) no.set(who, [...(no.get(who) ?? []), one]);
      if (now.some((r) => r.said !== "untested")) continue;
      if (c.reports.some((r) => r.earlier && r.said !== "untested")) older.push(one);
      else if (c.reports.length || c.untested) untested.push(one);
    }
  const several = check.requirements.length > 1;
  /** "criterion 2", "criteria 2 and 3 of PS-R1", or "5 of 12 criteria". */
  const which = (list: One[]) => {
    if (list.length > doubtsNamed)
      return list.length === all
        ? `any of the ${all} criteria`
        : `${list.length} of ${all} criteria`;
    const parts = check.requirements.flatMap((view) => {
      const numbers = list.filter((one) => one.view === view).map((one) => `${one.n}`);
      if (!numbers.length) return [];
      const word = numbers.length === 1 ? "criterion" : "criteria";
      return [`${word} ${listed(numbers)}${several ? ` of ${needName(p, view)}` : ""}`];
    });
    return listed(parts);
  };
  const said = [
    ...[...no].map(([who, list]) =>
      list.length === all && all > doubtsNamed
        ? `${who} says that none of the ${all} criteria are met.`
        : `${who} says ${which(list)} ${list.length === 1 ? "isn't" : "aren't"} met.`,
    ),
    ...(untested.length ? [`Nobody tested ${which(untested)}.`] : []),
    ...(older.length
      ? [`Nobody tested ${which(older)} as ${older.length === 1 ? "it reads" : "they read"} now.`]
      : []),
  ];
  return said.join(" ") || undefined;
}

/**
 * Said when the owner changed the text after a piece of this check was sent, or
 * wrote it only then, with what reads differently since the first of those. When
 * `above` on the page lists differences in this text already, they aren't listed twice.
 */
export function sentEarlier(
  p: Project,
  check: Check,
  view: RequirementView,
  above: Change[] = [],
): { text: string; parts: TextChange[] } | undefined {
  const { id } = view.record;
  const sent = check.requests
    .filter((r) => view.work.includes(r.on))
    .map((r) => ({ key: nameOf(p, r.on), at: sentAt(p, r) }))
    .filter(({ at }) => at < view.wording);
  if (!sent.length) return undefined;
  const were = `${listed(sent.map((one) => one.key))} ${sent.length === 1 ? "was" : "were"} finished`;
  const read = sent.map(({ at }) => textAt(p, id, at));
  const first = read.find((record) => record !== undefined);
  if (!first) return { text: `${were} before you wrote this.`, parts: [] };
  return {
    text: `You changed this after ${were}, so ${sent.length === 1 ? "it" : "they"} may still follow the earlier text.`,
    parts: above.some((one) => one.of === id) ? [] : textChanges(first, view.record),
  };
}

/** How many pieces of a requirement's work are done: closed, or sent and waiting for the owner's check. */
export function piecesDone(p: Project, view: RequirementView) {
  const { items } = workspace(p);
  return view.work.filter(
    (id) => items.get(id)?.stage === "Done" || openOn(p, id).some((r) => r.kind === "verify"),
  ).length;
}

/** A requirement that a piece of a check serves and that the check doesn't ask about. */
export type PartOf = {
  id: string;
  key: string;
  title: string;
  text: string;
  /** The same for a row in a list, where every piece would give the same reason. */
  brief: string;
};
/**
 * What a check leaves out: requirements its pieces serve that have work to come,
 * that make it too large for one answer, or that the owner has checked already.
 */
export function partsOf(p: Project, check: Check): PartOf[] {
  const pieces = new Set(check.requests.map((r) => r.on));
  const asked = new Set(check.requirements.map((view) => view.record.id));
  const over = tooLarge(p);
  return [...requirements(p).values()].flatMap((view): PartOf[] => {
    const { id, title } = view.record;
    if (!accepted(view) || asked.has(id) || !view.work.some((one) => pieces.has(one))) return [];
    const key = needName(p, view);
    const count = `${view.work.length} ${view.work.length === 1 ? "issue" : "issues"}`;
    const part = `Part of ${key}, ${piecesDone(p, view)} of ${count} built`;
    const brief =
      view.status === "verified" ? `Part of ${key}, which you've already checked` : part;
    const text =
      view.status === "verified" || !over.has(id)
        ? brief
        : !check.requirements.length
          ? `${part}. That's too much for one check, so each issue has its own`
          : check.requirements.length < requirementLimits.together
            ? `Also part of ${key}. That's too much for one check, so ${key} comes after this one`
            : `Also part of ${key}. One check covers up to ${requirementLimits.together} requirements, so check ${key} on its page after this`;
    return [{ id, key, title, text, brief }];
  });
}

/**
 * Work for the requirements of a check that is done already, so it isn't in it. `unchecked`
 * says that an agent closed it before the owner checked it, as Agents says of it.
 */
export function doneBefore(p: Project, check: Check): { item: Item; unchecked?: string }[] {
  const { items } = workspace(p);
  const { closed } = facts(p);
  const ids = new Set(check.requirements.flatMap((view) => view.work));
  return [...ids].flatMap((id) => {
    const item = items.get(id);
    if (item?.stage !== "Done") return [];
    const close = closed.get(id);
    return [
      {
        item,
        ...(close?.unchecked
          ? {
              unchecked: sinceWords(p, close) ?? uncheckedWords(close.agent, close.doneBy),
            }
          : {}),
      },
    ];
  });
}

/**
 * The bugs a check lists that are fixed or that its Pass closes. What was merged into one of those
 * is passed with it. One that stays open is for another check.
 */
const settledBugs = ({ fixed, needed = [], open }: FoundBugs & { needed?: Item[] }) =>
  [...fixed, ...needed, ...open].map(({ id }) => id);
/**
 * What was merged into the work a check is about, or into a bug it settles, so that it isn't
 * passed unread (B64). Of what is done already only what the owner never checked, unless all of
 * it is and they look at the whole.
 */
export function mergedIn(p: Project, check: Check): AlsoRow[] {
  const pieces = check.requests.map((r) => r.on);
  const done = doneBefore(p, check).filter((one) => !pieces.length || one.unchecked);
  const bugs = settledBugs(wholeBugs(p, check));
  return alsoReported(p, [...pieces, ...bugs, ...done.map(({ item }) => item.id)]);
}
/** The same for a check of one piece, with the bugs as its answer lists them. */
export const mergedFor = (p: Project, on: string, bugs: FoundBugs): AlsoRow[] =>
  alsoReported(p, [on, ...settledBugs(bugs)], on);

/** Bugs from earlier checks of all the pieces, and those the requirements wait for, which a Pass closes. */
export type WholeBugs = FoundBugs & { needed: Item[] };
export function wholeBugs(p: Project, check: Check): WholeBugs {
  const { items } = workspace(p);
  const found = check.requests.map((r) => foundBugs(p, r));
  // One with a check of its own here is a piece, and one the check closes is needed.
  const own = new Set([...check.requests.map((r) => r.on), ...check.closes]);
  const free = (item: Item) => !own.has(item.id);
  const open = found.flatMap((one) => one.open).filter(free);
  const room = requestLimits.closes - check.closes.length;
  return {
    // One that was closed meanwhile asks nothing of the Pass any more.
    needed: check.closes.flatMap((id) => {
      const bug = items.get(id);
      return bug && bug.stage !== "Done" ? [bug] : [];
    }),
    fixed: found.flatMap((one) => one.fixed).filter(free),
    open: open.slice(0, room),
    stays: found.flatMap((one) => one.stays).filter(({ item }) => free(item)),
    more: Math.max(0, open.length - room) + found.reduce((sum, one) => sum + one.more, 0),
  };
}

/**
 * What became of a check of whole requirements that no longer waits, when the owner
 * was on it: what moved, and where the same requirements or their work are asked now.
 */
export function endedCheck(p: Project, check: Check): { text: string; next?: string } {
  const [first] = check.requests;
  const text = shortWords(changesSince(p, readOf(p, check)));
  const [next] = checkNow(p, readOf(p, check)).requests;
  return {
    text: text || (first ? wentWords(p, first).text : ""),
    ...(next ? { next: next.id } : {}),
  };
}

/** Whether two checks ask about any of the same work, so one is the other after something moved. */
export const shares = (a: Check, b: Check) =>
  a.requests.some((r) => b.requests.some(({ id }) => id === r.id));
/**
 * Where the Inbox asks about the pieces of a check now that its requirements aren't ready any
 * more: each by itself, or with another requirement it serves. The way on when the whole
 * can't be answered.
 */
export function askedApart(p: Project, check: Check): Check[] {
  const mine = new Set(check.requirements.map((view) => view.record.id));
  return checksOf(p).filter(
    (one) => shares(one, check) && !one.requirements.some((view) => mine.has(view.record.id)),
  );
}
