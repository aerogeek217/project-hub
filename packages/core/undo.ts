import type { Project } from "../contracts";
import type { Requirement } from "../contracts/requirements";
import { type Item, orderMost, type WorkEvent } from "../contracts/work";
import { blockedBy } from "./blockers";
import { itemKeys } from "./keys";
import { isPlan, planChoice } from "./plans";
import { isSpot, quoted, type Request, requests, whoDid } from "./requests";
import { requirementKey, requirements } from "./requirements";
import { perProject } from "./tiers";
import { orderKept, reserved, reservedBy, sharing, workspace } from "./work";

/*
 * What the owner decided last on something, and whether that can still be taken back (B166,
 * ADR 0082). An answer goes back whole or not at all: all that one press of a button wrote, in
 * however many entries or writes. It can for as long as nobody has built on it, which is read from
 * the log, so that the window, the store and whoever asks tomorrow say the same. Pure.
 */

type Entry = Project["history"][number];
type ItemWork = Extract<WorkEvent, { item: Item }>;
type RequirementWork = Extract<WorkEvent, { type: "requirement" }>;
const onItem = (work: WorkEvent | undefined): work is ItemWork => !!work && "item" in work;

/** Who works on something, how it is checked and what a session allows are no answers. */
const others = new Set<WorkEvent["type"]>([
  ...(["undo", "scope", "session", "level"] as const),
  ...(["claim", "progress", "handoff", "release", "assign", "keep"] as const),
]);
/** The end of an agent's wait that came with something else, such as a pause for all agents (B182). */
const onlyCuts = (work: WorkEvent) =>
  work.type === "endWait" && !(work.item.wait?.kind === "wake" && work.item.wait.over);
/** What an agent writes about work it has. It builds on all that was decided about that. */
const working = new Set<WorkEvent["type"]>([
  "claim",
  "progress",
  "review",
  "handoff",
  "return",
  "close",
]);

/** The entry that a write made, by the ID it went by, or by the one all writes of one answer share. */
export const eventOf = (p: Project, part: string | undefined) =>
  part === undefined ? undefined : p.history.filter((e) => e.part === part).at(-1)?.revision;

/** One answer or change of the owner. */
export type Answer = {
  /** The revision of its last entry, which names it. */
  event: number;
  /** That of its first one. */
  first: number;
  at: string;
  entries: Entry[];
  /** What it changed, and as it was before, by ID. */
  items: Map<string, Item>;
  /** What it made: follow-ups, a bug, an issue from a note, a requirement or a document. */
  made: Set<string>;
  /** The requirements it is about, the ones it made included, and those it changed as they were. */
  needs: Set<string>;
  records: Map<string, Requirement>;
};
/** The entries of the answer that an entry is one of, or undefined when it can't be taken back. */
function entriesOf(p: Project, event: number): Entry[] | undefined {
  const own = (e: Entry | undefined): e is Entry => e?.actor === "Owner" && !!e.work;
  const at = p.history.findIndex((e) => e.revision === event);
  const entry = p.history[at];
  if (!own(entry)) return undefined;
  if (entry.part) return p.history.filter((e) => own(e) && e.part === entry.part);
  // Before schema 42 nothing says which entries came together, but for the moment they share.
  const same = (e: Entry | undefined) => own(e) && !e.part && e.at === entry.at;
  let [from, to] = [at, at];
  while (same(p.history[from - 1])) from--;
  while (same(p.history[to + 1])) to++;
  return p.history.slice(from, to + 1);
}
/** The answer that an entry is part of. None for anything but the owner's own answers and changes. */
export function answerAt(p: Project, event: number): Answer | undefined {
  const entries = entriesOf(p, event);
  const [start, end] = [entries?.[0], entries?.at(-1)];
  if (!entries || !start || !end) return undefined;
  if (entries.some(({ work }) => !work || others.has(work.type) || onlyCuts(work)))
    return undefined;
  const out: Answer = {
    ...{ event: end.revision, first: start.revision, at: end.at, entries },
    ...{ items: new Map(), made: new Set(), needs: new Set(), records: new Map() },
  };
  const ours = new Set(entries.map((e) => e.revision));
  const [was, had] = [new Map<string, Item>(), new Set<string>()];
  const records = new Map<string, Requirement>();
  for (const { work, revision } of p.history) {
    if (revision > end.revision || !work) continue;
    const mine = ours.has(revision);
    if (onItem(work)) {
      const { id } = work.item;
      if (mine && !had.has(id)) out.made.add(id);
      const before = was.get(id);
      if (mine && before && !out.made.has(id)) out.items.set(id, out.items.get(id) ?? before);
      if (!mine) was.set(id, work.item);
      had.add(id);
    } else if (work.type === "requirement" || work.type === "document") {
      const { id } = work.type === "document" ? work.document : work.requirement;
      if (mine && !had.has(id)) out.made.add(id);
      had.add(id);
      if (work.type === "document") continue;
      const before = records.get(id);
      if (mine) out.needs.add(id);
      if (mine && before && !out.made.has(id)) out.records.set(id, out.records.get(id) ?? before);
      if (!mine) records.set(id, work.requirement);
    }
  }
  return out;
}

/** What a thing went through and which entries came together, so that no undo reads all of the log. */
const trails = perProject((p) => {
  const on = new Map<string, Entry[]>();
  const parts = new Map<string, Entry[]>();
  const taken = new Map<number, Entry[]>();
  const serves = new Map<string, Set<string>>();
  const raised = new Map<string, string>();
  const undos: Entry[] = [];
  const add = <K>(all: Map<K, Entry[]>, key: K, e: Entry) => {
    const had = all.get(key);
    if (had) had.push(e);
    else all.set(key, [e]);
  };
  for (const e of p.history) {
    if (e.part) add(parts, e.part, e);
    if (e.undone) add(taken, e.undone.by, e);
    const work = e.undone?.work ?? e.work;
    if (work?.type === "undo") undos.push(e);
    const thing = work && thingOf(work);
    if (!work || !thing) continue;
    add(on, thing.id, e);
    if (!onItem(work)) continue;
    for (const need of work.item.cites ?? [])
      serves.set(need, (serves.get(need) ?? new Set()).add(thing.id));
    if (work.raise) raised.set(work.raise.id, thing.id);
    // A request can be settled by what is written on something else.
    if (!work.resolve?.length) continue;
    const settled = new Set(work.resolve.map(({ id }) => raised.get(id)));
    for (const id of settled) if (id !== undefined && id !== thing.id) add(on, id, e);
  }
  /** What an answer that was taken back had made, by the entry that put it away, and all those entries. */
  const gone = new Set<number>();
  const put = new Map<string, Entry>();
  for (const { work, part } of undos) {
    if (work?.type !== "undo") continue;
    for (const e of [...together(p, parts, work.answer), ...(parts.get(part ?? "") ?? [])])
      gone.add(e.revision);
    for (const e of parts.get(part ?? "") ?? []) {
      const thing = e.work && thingOf(e.work);
      if (thing) put.set(thing.id, e);
    }
  }
  const away = new Set([...put].flatMap(([id, by]) => (stays(on.get(id), id, by) ? [id] : [])));
  return { on, parts, taken, serves, gone, put, away };
});
/** Whether nothing that stood at that time had brought a thing back since `by` put it away. */
const stays = (
  all: readonly Entry[] = [],
  id: string,
  { revision: from }: Entry,
  until = Number.POSITIVE_INFINITY,
) =>
  !all.some(({ revision, work, undone }) => {
    if (revision <= from || revision > until) return false;
    const stood = undone && undone.by > until ? undone.work : work;
    if (!stood || thingOf(stood)?.id !== id) return false;
    return stood.type === "requirement"
      ? stood.requirement.state !== "dropped"
      : onItem(stood) && stood.item.suggestion !== "dismissed";
  });
const entryAt = (p: Project, revision: number) => {
  const e = p.history[revision - 1];
  return e?.revision === revision ? e : p.history.find((one) => one.revision === revision);
};
/** The entries that came with one of the owner's, whether or not they still count. */
function together(p: Project, parts: ReadonlyMap<string, Entry[]>, event: number): Entry[] {
  const entry = entryAt(p, event);
  if (!entry) return [];
  if (entry.part) return parts.get(entry.part) ?? [];
  const at = p.history.indexOf(entry, Math.max(0, Math.min(event, p.history.length) - 1));
  const same = (e: Entry | undefined) => e?.actor === "Owner" && !e.part && e.at === entry.at;
  let [from, to] = [at, at];
  while (from > 0 && same(p.history[from - 1])) from--;
  while (same(p.history[to + 1])) to++;
  return p.history.slice(from, to + 1);
}
/**
 * What answers that were taken back had made, until someone brings it back. It keeps its number and
 * its page, but nobody decided against it, so no list and no count has it among what won't be done.
 * A comment on it, or a hold, doesn't change that, and nor does bringing it back when that was
 * taken back too.
 */
export const putAway = (p: Project): ReadonlySet<string> => trails(p).away;
/** Whether something was put away like that when the log had come to this revision. */
export function awayAt(p: Project, id: string, revision: number) {
  const { put, on } = trails(p);
  const by = put.get(id);
  return !!by && by.revision <= revision && stays(on.get(id), id, by, revision);
}
/** Whether an entry did that: it put something away since the answer that had made it was taken back. */
export function putsAway(p: Project, { work, revision }: Entry) {
  const thing = work && thingOf(work);
  return !!thing && trails(p).put.get(thing.id)?.revision === revision;
}
/** What the page of such a thing says of itself. */
export const awayWhy = "You undid the answer that added this.";

/** What ends the time in which an answer can be taken back: the entry, and what it says. */
export type Ended = {
  text: string;
  revision: number;
  /** Whether it was the owner, and not an agent. */
  owner: boolean;
  /** Who else it was, by the name in the text. */
  by?: string;
  at: string;
  /** What it was on, where that is some work. */
  on?: string;
  /** They only wrote about it in the messages, or closed a topic there. */
  said?: true;
};
/**
 * What an agent said in the messages on some work, or that it closed a topic there. The store and
 * the window both have it.
 */
export type Wrote = { on: string; agent: string; at: string; closed?: true };

/**
 * The first thing since an answer that builds on it, or undefined while it can be taken back.
 * Someone took up what it is about, or what only the answer let begin, or changed what it changed.
 * Nothing else in the project counts, and nor does reading it. `on` is what the reader looks at.
 */
export function endedBy(
  p: Project,
  answer: Answer,
  on?: string,
  wrote: readonly Wrote[] = [],
): Ended | undefined {
  const { items: before, made, needs } = answer;
  const { gone, away } = trails(p);
  const ours = new Set(answer.entries.map((e) => e.revision));
  const now = workspace(p).items;
  /** Everything as it would be without the answer. */
  const without = new Map([...now, ...before]);
  const touched = new Set([...before.keys(), ...made]);
  /** From which entry on the answer had to do with something, since one can take several. */
  const from = new Map<string, number>();
  for (const { work, revision } of answer.entries) {
    const id = onItem(work)
      ? work.item.id
      : work?.type === "requirement"
        ? work.requirement.id
        : undefined;
    if (id !== undefined && !from.has(id)) from.set(id, revision);
  }
  const by = (id: string, e: Entry) => (from.get(id) ?? Number.POSITIVE_INFINITY) < e.revision;
  const views = requirements(p);
  const was = new Map<string, Item>();
  const name = (id: string) =>
    id === on ? "this" : (itemKeys(p).get(id) ?? quoted(now.get(id)?.title ?? "", 60));
  /** What the reader looks at, or else what was answered, by its key. */
  const main = answer.entries.at(-1)?.work;
  const it =
    on !== undefined
      ? "this"
      : onItem(main)
        ? name(main.item.id)
        : main?.type === "requirement"
          ? needName(p, main.requirement)
          : "this";
  const said = (e: Entry, id: string, how = ""): Ended => ({
    text:
      e.work?.type === "writes" && how === shares
        ? `${whoDid(e) === "You" ? "You've started using" : `${whoDid(e)} has started using`} the same files for ${name(id)} since.`
        : `${didWords(p, e, name(id))}${name(id) === it || !how ? "" : `, ${how}`}.`,
    ...madeBy(e),
    ...(e.work?.type === "claim" || e.work?.type === "progress"
      ? { by: tookIt(now.get(id), e) }
      : {}),
    on: id,
  });
  const plain = (e: Entry, what: string): Ended => ({
    text: `${whoDid(e) === "You" ? "You've" : `${whoDid(e)} has`} ${what} since.`,
    ...madeBy(e),
  });
  /** What some work is in, as it stands now or stood when it was written. */
  const above = (item: Item) => {
    const all = new Set<string>();
    for (let at = item.parent; at && !all.has(at); at = now.get(at)?.parent ?? null) all.add(at);
    return all;
  };
  /** What is built on some work or requirement by an entry about something else. */
  const builds = (e: Entry, work: ItemWork): string | undefined => {
    const { item } = work;
    const had = was.get(item.id);
    const agent = e.actor === "Agent";
    const under = above(item);
    const inside = [...under].some((id) => by(id, e));
    const moved = !had || had.parent !== item.parent;
    if (inside && (agent || moved)) return `which is part of ${it}`;
    // What was merged into other work is done with that.
    const into = [...before.keys()].some((id) => by(id, e) && now.get(id)?.into?.id === item.id);
    if (into && ((agent && working.has(work.type)) || item.stage === "Done"))
      return `which ${it} went into`;
    if (item.into && by(item.into.id, e) && item.into.id !== had?.into?.id)
      return `which went into ${it}`;
    const links = item.cites?.filter((id) => needs.has(id) && by(id, e)) ?? [];
    if (
      links.length &&
      ((agent && working.has(work.type)) || links.some((id) => !had?.cites?.includes(id)))
    )
      return `which is for ${it}`;
    const refs = ({ dependencies, milestone }: Item) => [...dependencies, milestone ?? ""];
    if (refs(item).some((id) => made.has(id) && !(had && refs(had).includes(id))))
      return `which builds on ${it}`;
    if (item.milestone && by(item.milestone, e) && item.milestone !== had?.milestone)
      return `which is part of ${it}`;
    // What it is in was finished or put away with this as it is.
    const holds = [...before.values()].some(
      (one) => by(one.id, e) && (above(one).has(item.id) || one.milestone === item.id),
    );
    const over = (i: Item | undefined) => i?.stage === "Done" || i?.suggestion === "dismissed";
    if (holds && ((over(item) && !over(had)) || work.type === "review"))
      return `which ${it} is part of`;
    const starts = work.type === "claim" || (begun(item) && !begun(had));
    // Someone at work already can take more files, also those that the answer let go of.
    const wider = begun(item) && !!item.resources?.some((one) => !had?.resources?.includes(one));
    if (!starts && !wider) return undefined;
    const open = new Set(blockedBy(item, now));
    if (starts && blockedBy(item, without).some((id) => !open.has(id)))
      return `which was blocked by ${it}`;
    const share = sharing(p, Date.parse(e.at), !agent);
    const taken = new Set(reservedBy(item, now, share).map(({ id }) => id));
    if (
      reserved({ ...item, stage: "Doing" }).length &&
      reservedBy(item, without, share).some(({ id }) => before.has(id) && !taken.has(id))
    )
      return shares;
    return undefined;
  };
  const days = answer.entries.some((e) => e.work?.type === "snooze");
  let found: Ended | undefined;
  for (const e of p.history) {
    const { work, revision } = e;
    if (found) break;
    const later = revision > answer.first && !ours.has(revision);
    if (later && days && e.before?.revisitDate !== e.after.revisitDate)
      found = plain(e, "chosen another day");
    // What an answer made that was itself taken back since is put away, and builds on nothing.
    if (!work || gone.has(revision)) continue;
    if (onItem(work)) {
      const { id } = work.item;
      if (later && by(id, e))
        found = said(
          e,
          id,
          made.has(id) ? `which came from ${it}` : "which was part of the same answer",
        );
      else if (later) {
        const how = builds(e, work);
        if (how) found = said(e, id, how);
      }
      was.set(id, work.item);
      continue;
    }
    if (!later) continue;
    if (work.type === "requirement") {
      const { requirement: r, act } = work;
      const view = views.get(r.id);
      const key = r.id === on ? "this" : needName(p, r);
      const checks = act === "verify" || act === "fail";
      if (by(r.id, e)) found = plain(e, `${checks ? "reviewed" : "changed"} ${key}`);
      else if (checks && [...before.keys()].some((id) => by(id, e) && view?.work.includes(id)))
        found = plain(e, `reviewed ${key}, which ${it} is linked to,`);
      else if (r.capability && by(r.capability, e) && act !== "propose")
        found = plain(e, `changed ${key}, which belongs to ${it},`);
    } else if (work.type === "document") {
      if (made.has(work.document.id)) found = plain(e, "changed the decision in Docs");
    } else if (work.type === "session") {
      if (work.act === "start" && work.session.package?.items.some((id) => by(id, e)))
        found = plain(e, `started a work session with ${it}`);
    } else if (work.type === "level") {
      if (work.capability && by(work.capability, e))
        found = plain(e, `chosen who reviews the work in ${it}`);
    }
  }
  /** From its first entry on. What came in the same moment is taken for later. */
  const since = answer.entries[0]?.at ?? answer.at;
  const [note] = wrote
    .flatMap((one) => {
      const item = now.get(one.on);
      if (one.at < since || away.has(one.on)) return [];
      if (touched.has(one.on)) return [{ ...one, how: "" }];
      const inside = !!item && [...above(item)].some((id) => touched.has(id));
      return inside ? [{ ...one, how: `, which is part of ${it}` }] : [];
    })
    .sort((a, b) => a.at.localeCompare(b.at));
  if (note && !(found && found.at <= note.at)) {
    const who = whoDid({ actor: "Agent", agent: note.agent });
    const did = note.closed ? "closed a topic" : "written";
    const text = `${who} has ${did} about ${name(note.on)} since${note.how}.`;
    return {
      text,
      revision: p.revision,
      owner: false,
      by: who,
      at: note.at,
      on: note.on,
      said: true,
    };
  }
  return found;
}
const shares = "which changes the same files";
const madeBy = (e: Entry) => ({
  ...{ revision: e.revision, owner: e.actor === "Owner", at: e.at },
  ...(e.actor === "Owner" ? {} : { by: whoDid(e) }),
});
const needName = (p: Project, { id, title }: Requirement) => {
  const view = requirements(p).get(id);
  return view ? requirementKey(p, view) : quoted(title, 60);
};
const begun = (i: Item | undefined) => i?.stage === "Doing" || i?.stage === "Review";
/** What became of work that `who` took, as it is now and not as it was when they began. */
function takenWords(item: Item | undefined, who: string, it: string) {
  if (item?.stage === "Done") return `${who} has already finished ${it}`;
  if (item?.stage === "Review") return `${who} has finished ${it} since`;
  if (item?.stage === "To do") return `${who} started on ${it} and then gave it back`;
  return `${who} has already started on ${it}`;
}
/** Who that is by now: someone else can have it, after the one who took it first gave it back. */
const tookIt = (item: Item | undefined, e: Pick<Entry, "actor" | "agent">) =>
  item?.stage === "Doing" && item.worker?.kind === "Agent"
    ? whoDid({ actor: "Agent", agent: item.worker.name })
    : whoDid(e);
/** "Builder has already started on this", without the full stop. */
function didWords(p: Project, { work, actor, agent }: Entry, it: string) {
  const who = whoDid({ actor, agent });
  const has = who === "You" ? "You've" : `${who} has`;
  if (!onItem(work)) return `${has} changed ${it} since`;
  const { item, raise } = work;
  switch (work.type) {
    case "create":
      return `${has} added ${it} since`;
    case "claim":
    case "progress": {
      const now = workspace(p).items.get(item.id);
      return takenWords(now, tookIt(now, { actor, agent }), it);
    }
    case "review":
      return it === "this" ? `${has} finished this since` : `${has} already finished ${it}`;
    case "ask":
      if (raise?.decide?.plan)
        return `${has} sent a newer plan${it === "this" ? "" : ` for ${it}`} since`;
      return `${has} ${raise?.kind === "review" ? "asked for a review of" : "asked about"} ${it} since`;
    case "comment":
      return `${has} written about ${it} since`;
    case "close":
      return `${has} closed ${it} since`;
    case "endWait":
      return onlyCuts(work) ? `${has} changed ${it} since` : `${has} since let ${it} continue`;
    case "writes":
      return `${has} changed the files of ${it} since`;
    case "release":
      return `${has} ${actor === "Owner" ? "taken" : "given"} ${it} back since`;
    case "handoff":
      return `${has} passed ${it} on since`;
    case "answer": {
      const r = requests(p).get(work.resolve?.[0]?.id ?? "");
      return `${has} ${r?.kind === "decide" ? "answered a question about" : "reviewed"} ${it} since`;
    }
    default:
      return begun(item) && work.type === "edit" && begunBy(p, item, work)
        ? `${has} already started on ${it}`
        : `${has} changed ${it} since`;
  }
}
/** Whether an edit is what began some work. */
function begunBy(p: Project, item: Item, work: ItemWork) {
  let had: Item | undefined;
  for (const { work: w } of p.history) {
    if (w === work) return had?.stage === "To do";
    if (onItem(w) && w.item.id === item.id) had = w.item;
  }
  return false;
}

/**
 * What an answer said, as it follows "You": "approved this". Undefined for what isn't an answer,
 * which has no line of its own. `it` is what the work is called there. An `agent` may know no
 * titles, and has other words for the backlog.
 */
function gaveWords(p: Project, work: WorkEvent, it: string, agent = false): string | undefined {
  if (work.type === "requirement") return needWords(work, it);
  if (work.type === "snooze") return `snoozed ${it}`;
  if (!onItem(work)) return undefined;
  const { item, triage } = work;
  const [said] = work.resolve ?? [];
  const r = said && requests(p).get(said.id);
  const spot = !!r && isSpot(r);
  switch (work.type) {
    case "answer":
      if (r && isPlan(r) && said?.outcome !== "dismissed")
        return said?.choice === planChoice.go
          ? `approved the plan for ${it}`
          : `sent back the plan for ${it}`;
      if (said?.outcome === "dismissed") return `dismissed ${askedWords(r, it, agent)}`;
      return said?.outcome === "answered"
        ? `answered ${askedWords(r, it, agent)}`
        : `approved ${it}`;
    case "close":
      return spot ? `said ${it} looks good` : r ? `approved ${it}` : `closed ${it}`;
    case "return":
      return `sent ${it} back`;
    case "accept":
      return plannedWords(it, item, agent);
    case "dismiss":
      return `decided not to do ${it}`;
    case "endWait":
      return `let ${it} continue`;
    case "triage": {
      const { outcome, into, under } = triage ?? {};
      const key = (id: string) => itemKeys(p).get(id) ?? "another issue";
      if (triage?.advice || !outcome) return undefined;
      if (into?.type === "requirement") return `made ${it} a requirement`;
      if (outcome === "merge") return `merged ${it} into ${into ? key(into.id) : "another issue"}`;
      if (outcome === "park") return `kept ${it} for later`;
      if (outcome === "drop") return `decided not to do ${it}`;
      if (outcome === "back")
        return item.suggestion === "parked"
          ? `made ${it} an idea again`
          : `moved ${it} back to ${agent ? "triage" : "New"}`;
      return under ? `added ${it} to ${key(under)}` : plannedWords(it, item, agent);
    }
    case "edit":
      return item.stage === "Done" ? `closed ${it}` : undefined;
    default:
      return undefined;
  }
}
/** What was asked: for the owner in its own words, for an agent by the work it was about. */
export const askedWords = (r: Request | undefined, it: string, agent = false) =>
  r?.raise.decide && !isPlan(r) && !agent
    ? quoted(r.raise.decide.question, 60)
    : `the ${r && isPlan(r) ? "plan for" : "question about"} ${it}`;
export const plannedWords = (it: string, { kind, stage }: Item, agent = false) => {
  if (agent) return `added ${it} to the plan`;
  if (kind === "Epic") return `made ${it} an epic`;
  return stage === "To do" ? `added ${it} to the backlog` : `planned ${it}`;
};
function needWords({ act, requirement: r }: RequirementWork, it: string) {
  if (act === "verify") return `marked ${it} as met`;
  if (act === "fail") return `marked ${it} as not met`;
  if (r.state === "dropped") return `dropped ${it}`;
  if (r.state === "deferred") return `kept ${it} for later`;
  return act === "settle" ? `approved ${it}` : undefined;
}

/**
 * What an entry of the owner says as an answer, beside what it was about as it stood before that.
 * Undefined for a change that is none, such as new words for a requirement.
 */
function answered(
  p: Project,
  work: WorkEvent,
  had: Item | Requirement | undefined,
  it = "this",
  agent = false,
) {
  if (work.type !== "requirement") {
    const over = work.type === "edit" && had && "stage" in had && had.stage === "Done";
    return over ? undefined : gaveWords(p, work, it, agent);
  }
  const { requirement: r, act } = work;
  const was = had && "state" in had ? had : undefined;
  if (act === "write")
    return was && was.state !== r.state ? (gaveWords(p, work, it) ?? `restored ${it}`) : undefined;
  if (act === "settle" && r.state === "accepted" && was?.state === "accepted")
    return sameAs(was, r) ? `kept the current text of ${it}` : `approved the change to ${it}`;
  return gaveWords(p, work, it);
}
/** The owner's last answer about each thing, by the ID of that and the revision of the entry on it. */
const lastAnswers = perProject((p) => {
  const out = new Map<string, { revision: number; words: string }>();
  const had = new Map<string, Item | Requirement>();
  for (const { work, actor, revision } of p.history) {
    const thing = work && thingOf(work);
    if (!work || !thing) continue;
    const words = actor === "Owner" && answered(p, work, had.get(thing.id));
    had.set(thing.id, thing);
    if (words) out.set(thing.id, { revision, words });
  }
  return out;
});
const thingOf = (work: WorkEvent) =>
  onItem(work) ? work.item : work.type === "requirement" ? work.requirement : undefined;
const isParked = (thing: Item | Requirement | undefined) =>
  !!thing && "suggestion" in thing && thing.suggestion === "parked";
const sameAs = (
  { pending: _a, revision: _b, ...had }: RequirementWork["requirement"],
  { pending: _c, revision: _d, ...is }: RequirementWork["requirement"],
) => JSON.stringify(had) === JSON.stringify(is);
/** The owner's last answer about an item or a requirement, and what it said, as it follows "You". */
export function lastAnswerOn(p: Project, id: string) {
  const last = lastAnswers(p).get(id);
  const answer = last && answerAt(p, last.revision);
  return answer && { answer, words: last.words };
}

/** What an answer said, as it follows "You", with what it was about called `it`. */
export function answerWords(p: Project, answer: Answer, it: string, agent = false) {
  const work = answer.entries.at(-1)?.work;
  const thing = work && thingOf(work);
  const had = thing && (answer.items.get(thing.id) ?? answer.records.get(thing.id));
  return work && thing && answered(p, work, had, it, agent);
}

/** The order of the backlog with each of these back at its place, or undefined when it's right as it is. */
function orderBack(p: Project, answer: Answer): string[] | undefined {
  const changed = p.history.some(
    ({ work, revision }) =>
      work?.type === "order" &&
      revision > answer.first &&
      !answer.entries.some((e) => e.revision === revision),
  );
  if (!changed) return undefined;
  const until = p.history.filter(({ revision }) => revision < answer.first);
  const had = orderKept({ history: until });
  const next = orderKept(p);
  let moved = false;
  for (const id of had) {
    if (!answer.items.has(id) || next.includes(id)) continue;
    const ahead = had
      .slice(0, had.indexOf(id))
      .filter((one) => next.includes(one))
      .at(-1);
    next.splice(ahead === undefined ? 0 : next.indexOf(ahead) + 1, 0, id);
    moved = true;
  }
  return moved ? next.slice(0, orderMost) : undefined;
}
/**
 * The entries that take an answer back, its own last. What it made is put away and not deleted, so
 * no number changes, and everything else it wrote counts as never written. `revision` is that of
 * the first of them.
 */
export function undoEntries(p: Project, answer: Answer, revision: number): WorkEvent[] {
  const out: WorkEvent[] = [];
  const now = workspace(p).items;
  const makes = new Set<number>();
  let next = revision;
  for (const { work, revision: at } of answer.entries) {
    if (onItem(work) && answer.made.has(work.item.id)) {
      makes.add(at);
      const item = now.get(work.item.id);
      if (item && item.suggestion !== "dismissed" && item.revision === at)
        out.push({
          type: "dismiss",
          item: { ...item, revision: next++, suggestion: "dismissed", lease: null },
        });
    } else if (work?.type === "requirement" && answer.made.has(work.requirement.id)) {
      makes.add(at);
      const { pending: _pending, ...record } = work.requirement;
      const requirement = { ...record, revision: next++, state: "dropped" as const };
      out.push({ type: "requirement", act: "write", requirement });
    }
  }
  const order = orderBack(p, answer);
  if (order) {
    out.push({ type: "order", ids: order });
    next++;
  }
  const takes = answer.entries.map((e) => e.revision).filter((at) => !makes.has(at));
  return [...out, { type: "undo", answer: answer.event, takes }];
}
/** What an `undo` entry took back, for whoever tells of it. */
export type TookBack = {
  /** What the answer was about, first the one that names it. */
  ids: string[];
  /** What the answer said of a thing by that name, for an agent, as it follows who gave it: "approved PS-4". */
  words: (it: string) => string;
  /** It was only a comment, which changed nothing on what it was about. */
  wrote?: true;
  /** It was an idea before that answer too, which only kept it for later once more. */
  still?: true;
};
export function tookBack(p: Project, { work: by, revision: at }: Entry): TookBack | undefined {
  if (by?.type !== "undo") return undefined;
  const { on, taken } = trails(p);
  const last = entryAt(p, by.answer);
  const ours = [...(taken.get(at) ?? []), ...(last && last.undone?.by !== at ? [last] : [])].sort(
    (a, b) => a.revision - b.revision,
  );
  const things = ours.flatMap((e) => {
    const work = e.undone?.work ?? e.work;
    const thing = work && thingOf(work);
    if (!work || !thing) return [];
    /** The thing in an entry as it stood when the answer was given. */
    const stood = ({ work, undone }: Entry) => {
      const w = undone && undone.by > by.answer ? undone.work : work;
      const one = w && thingOf(w);
      return one?.id === thing.id ? one : undefined;
    };
    const all = on.get(thing.id) ?? [];
    let at = all.indexOf(e) - 1;
    while (at >= 0 && !stood(all[at] as Entry)) at--;
    const had = all[at];
    return [{ id: thing.id, work, had: had && stood(had) }];
  });
  // Its own entry comes last. What it wrote on the way there has no words, or the same ones.
  const main = things.filter(({ work, had }) => answered(p, work, had)).at(-1) ?? things.at(-1);
  if (!main) {
    const off = ours.some((e) => e.undone?.work.type === "snooze");
    return { ids: [], words: () => (off ? "snoozed this project" : "changed this project") };
  }
  return {
    ids: [...new Set([main.id, ...things.map(({ id }) => id)])],
    words: (it) =>
      answered(p, main.work, main.had, it, true) ?? `${main.had ? "changed" : "added"} ${it}`,
    ...(main.work.type === "comment" ? { wrote: true } : {}),
    ...(isParked(main.had) && isParked(thingOf(main.work)) ? { still: true } : {}),
  };
}
let small = 0;
/** Entries as they stood at a revision, and as a project that is none that is there. */
function stood(p: Project, entries: readonly Entry[], revision: number): Project {
  const history = entries
    .filter((e) => e.revision <= revision)
    .map((e) => (e.undone && e.undone.by > revision ? { ...e, work: e.undone.work } : e));
  // What is kept for each project goes by its ID and revision.
  return { ...p, id: "", revision: --small, history };
}
/** A whole project as someone read it at a revision, with the key it had then (B171). */
export function asRead(p: Project, revision: number): Project {
  if (revision === p.revision) return p;
  const { key } = p.history[revision - 1]?.after ?? p;
  return { ...stood(p, p.history, revision), key };
}
/**
 * A project with only what one thing went through until a revision, and with what counted at that
 * time. It is for reading that thing as it stood then, and nothing else in it can be asked for.
 */
export function asOf(p: Project, revision: number, id: string): Project {
  const { on, serves } = trails(p);
  const all = [id, ...(serves.get(id) ?? [])].flatMap((one) => on.get(one) ?? []);
  return stood(
    p,
    [...new Set(all)].sort((a, b) => a.revision - b.revision),
    revision,
  );
}
/** The entries on a thing after a revision that still count. */
export const entriesSince = (p: Project, id: string, revision: number) =>
  (trails(p).on.get(id) ?? []).filter((e) => e.revision > revision && !!e.work);
/** Whether an undo put a thing away, since the answer had made it. */
export const putAwayBy = (p: Project, { part }: Entry, id: string) =>
  (trails(p).parts.get(part ?? "") ?? []).some(
    ({ work }) =>
      !!work &&
      (work.type === "dismiss" || work.type === "requirement") &&
      thingOf(work)?.id === id,
  );
/** Whether the answer an entry is part of was taken back already. */
export function takenBack(p: Project, event: number) {
  if (p.history.find(({ revision }) => revision === event)?.undone) return true;
  const last = answerAt(p, event)?.event;
  return p.history.some(({ work }) => work?.type === "undo" && work.answer === last);
}
/** Why an answer isn't taken back, for whoever pressed Undo. */
export const undoWords = {
  owner: "Only the owner undoes what they decided.",
  part: "Only the owner's writes are part of an answer.",
  already: "You've already undone that.",
  none: "There's no answer here for you to undo.",
  changed: "Something else has changed since, so this can no longer be undone.",
  priority: "You've since removed its old priority in Settings, so this can no longer be undone.",
} as const;
/** The answer that an entry is part of, or why it can't be taken back. */
export function undoable(
  p: Project,
  event: number,
  wrote: readonly Wrote[] = [],
): { answer: Answer } | { why: string } {
  if (takenBack(p, event)) return { why: undoWords.already };
  const answer = answerAt(p, event);
  if (!answer) return { why: undoWords.none };
  const ended = endedBy(p, answer, undefined, wrote);
  return ended ? { why: ended.text } : { answer };
}
/**
 * Whether what an answer changed had a priority that is gone from Settings since. Every other name
 * that an issue ever had can't be removed there.
 */
export const lostPriority = ({ items }: Answer, priorities: readonly { id: string }[]) => {
  const known = new Set(priorities.map(({ id }) => id));
  return [...items.values()].some(({ priority }) => !!priority && !known.has(priority));
};
/** The day the project was put off until before an answer that put it off, or undefined for any other. */
export function dayBefore(p: Project, answer: number) {
  const { entries = [] } = answerAt(p, answer) ?? {};
  return entries.find(({ work }) => work?.type === "snooze")?.before?.revisitDate;
}
