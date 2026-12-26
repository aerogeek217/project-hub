import type { Project } from "../contracts";
import type { RequirementEvent } from "../contracts/requirements";
import type { Item, WorkEvent } from "../contracts/work";
import { waitsForWorker } from "./assignments";
import { namedGoes } from "./coordinators";
import { author } from "./index";
import { levelOf, type Standard } from "./levels";
import { isPlan } from "./plans";
import { forCoordinator, isSpot, ledItself, type Request, requests } from "./requests";
import { agentTasks, perProject, setAside, sortedByHub } from "./tiers";
import { type There, withAsker } from "./trail";
import { decides } from "./triage";
import { tookBack } from "./undo";
import { namesOn } from "./waits";
import { wakes } from "./wakeUps";
import { workspace } from "./work";

/**
 * The feed a coordinator reads (PH-7, ADR 0053): what happened to the work in a
 * project, and what still waits for someone. Each event is one history entry,
 * so nothing is stored for it and nothing here changes any work.
 */

type Kind =
  /** Work delivered for someone to check. */
  | "review"
  /** Work given to someone, or sent back for corrections. */
  | "handoff"
  /** Unfinished work whose claim was released, what that waited for being over, or a hold. */
  | "blocker"
  /** Something that waits for the owner, or that the owner decided. */
  | "decision"
  /** Work that closed, or that the owner looked at since and passed (B63). */
  | "result"
  /** Everything else on an item: claims, notes, edits. */
  | "progress";
/** What ends the wait. An event without one asks nothing of anyone. */
type Until =
  /** Its check is settled, a newer review replaces it, or the work leaves Review. */
  | "checked"
  /** Someone works on the item again, or it changes stage. Or a newer plan replaces an answered one. */
  | "taken"
  /** Its request is settled. */
  | "settled"
  /** The hold is lifted, or replaced. */
  | "lifted"
  /** Someone says what becomes of what waits in triage, or an agent leaves it to the owner. */
  | "triaged";
type ItemWork = Extract<WorkEvent, { item: Item }>;
type Happened = {
  /** The revision that wrote it, which never changes. */
  event: number;
  at: string;
  by: string;
  /** The agent session that wrote it. */
  session?: string;
  kind: Kind;
  /** The item or the requirement it is about. */
  about: string;
  /**
   * Who it waits on: the owner, a name, or nobody in particular. What waits in triage is the
   * owner's here. Whether a coordinator may decide on it changes with no entry: see `feedNow`.
   */
  to: string | null;
  /** The agent the owner chose to close work, which has it once the one this is for has looked (B138). */
  also?: string;
  /** The request it opened, or the question it answered. */
  request?: string;
  state: "waiting" | "settled" | "info";
  /** The entry that ended the wait. */
  settled?: { event: number; type: string; by: string };
};
/** `type` is the history entry's own, and `work` the entry, with the item as it left it. */
export type ItemEvent = Happened & { type: ItemWork["type"]; work: ItemWork };
export type FeedEvent =
  | ItemEvent
  | (Happened & { type: "requirement"; work: RequirementEvent })
  /** The owner took an answer back, whose own events are gone since (B166). */
  | (Happened & { type: "undo"; work: Extract<WorkEvent, { type: "undo" }> });

/** The writes that take an item up again. */
const takes = new Set(["claim", "progress", "review", "release", "handoff"]);
const owner = "owner";

/** What an entry is, who it waits on and until when. `prev` is the item before it. */
function reading(
  work: ItemWork,
  prev: Item | undefined,
  task: boolean,
  asked: ReadonlyMap<string, Request>,
): { kind: Kind; to?: string | null; until?: Until; request?: string } {
  const { type, item, raise } = work;
  // A step of an agent's own work closes by itself. It is news only with a concern.
  if (item.stage === "Done" && prev?.stage !== "Done")
    return { kind: task && !work.concerns ? "progress" : "result" };
  // The owner's Pass on a spot check: the work was Done already, and now it is right as well (B63).
  const passed = work.resolve?.find((r) => {
    const request = asked.get(r.id);
    return r.outcome === "passed" && request && isSpot(request);
  });
  if (passed) return { kind: "result", request: passed.id };
  if (raise?.kind === "decide")
    return { kind: "decision", to: owner, until: "settled", request: raise.id };
  const delivered = type === "review" || prev?.stage !== "Review";
  if (raise || (item.stage === "Review" && delivered)) {
    const { reviewer } = item;
    const by = raise ? raise.for : reviewer?.kind === "Agent" ? reviewer : null;
    return {
      kind: "review",
      // One that any coordinator may check waits on nobody in particular (B63).
      to: by?.kind === "Coordinator" ? null : (by?.name ?? owner),
      until: "checked",
      ...(raise ? { request: raise.id } : {}),
    };
  }
  switch (type) {
    case "answer": {
      const settled = work.resolve?.find((r) => r.outcome !== "ended");
      if (settled?.outcome === "approved") return { kind: "review" };
      return {
        kind: "decision",
        to: (settled && asked.get(settled.id)?.by.agent) ?? null,
        until: "taken",
        ...(settled ? { request: settled.id } : {}),
      };
    }
    case "return":
    case "handoff":
      return { kind: "handoff", to: item.worker?.name ?? null, until: "taken" };
    case "assign":
      // New terms for work someone already holds are routine (PH-3).
      return waitsForWorker(work)
        ? { kind: "handoff", to: item.assignee?.name ?? null, until: "taken" }
        : { kind: "progress" };
    case "release":
      // Released after its review: the review is what waits.
      return item.stage === "Review" || item.stage === "Done"
        ? { kind: "progress" }
        : { kind: "blocker", until: "taken" };
    case "endWait":
      // Without `over` it only says that a claim is as long as any other again (B182).
      return item.wait?.kind === "wake" && item.wait.over
        ? { kind: "blocker", until: "taken" }
        : { kind: "progress" };
    case "hold":
      return { kind: "blocker", until: "lifted" };
    case "unhold":
      return { kind: "blocker" };
    case "create":
      return item.suggestion === "open"
        ? { kind: "decision", to: owner, until: "triaged" }
        : { kind: "progress" };
    case "accept":
    case "dismiss":
      return { kind: "decision" };
    case "triage":
      // Put back it waits again, and so does what an agent leaves to the owner. Other advice
      // waits on nobody (B64).
      return waitsAgain(work)
        ? { kind: "decision", to: owner, until: "triaged" }
        : { kind: "decision" };
    default:
      return { kind: "progress" };
  }
}
/** Whether an entry has something wait in triage from then on: it was put back, or left to the owner. */
const waitsAgain = ({ item, triage }: ItemWork) =>
  item.suggestion === "open" && !!triage && (triage.advice ? !!triage.left : true);
/** Whether a later entry on the item ends an event's wait. */
function ends(
  e: ItemEvent & { until?: Until },
  work: ItemWork,
  asked: ReadonlyMap<string, Request>,
) {
  const { item } = work;
  const settles = !!e.request && !!work.resolve?.some((r) => r.id === e.request);
  const about = e.request ? asked.get(e.request) : undefined;
  switch (e.until) {
    case "checked":
      return settles || item.stage !== "Review" || work.type === "review";
    case "taken":
      return (
        takes.has(work.type) ||
        work.type === "assign" ||
        // Whoever waits to hear that work can go on hears it with that.
        (work.type === "endWait" && e.type === "release") ||
        item.stage !== e.work.item.stage ||
        setAside(item) ||
        (work.triage?.outcome === "back" && !work.triage.advice) ||
        // An answered plan has been read once an agent sends a newer one for the same work (B63).
        (!!about && isPlan(about) && !!work.raise?.decide?.plan)
      );
    case "settled":
      return settles;
    case "lifted":
      return !item.hold || work.type === "hold";
    case "triaged":
      return item.suggestion !== "open" || waitsAgain(work);
    default:
      return true;
  }
}
/**
 * What the owner decided about a requirement, or is asked to (B62). A change of
 * words that means the same is routine.
 */
function requirementReading({ act, same }: RequirementEvent): Pick<Happened, "kind" | "to"> {
  return { kind: same ? "progress" : "decision", to: act === "propose" ? owner : null };
}
/** Every event on a project's items and requirements, oldest first. Cached per project. */
export const feedEvents = perProject((p): readonly FeedEvent[] => {
  const tasks = agentTasks(p);
  const asked = requests(p);
  const items = new Map<string, Item>();
  const waiting = new Map<string, (ItemEvent & { until?: Until })[]>();
  /** The proposal that waits on each requirement. A later one takes its place. */
  const proposed = new Map<string, FeedEvent>();
  const out: FeedEvent[] = [];
  for (const entry of p.history) {
    const { work, revision, at, session } = entry;
    const by = author(entry);
    const mark = { event: revision, at, by, ...(session ? { session } : {}) };
    if (work?.type === "requirement") {
      const { id, state, pending } = work.requirement;
      const before = proposed.get(id);
      const waits = state === "proposed" || !!pending;
      if (before && (work.act === "propose" || !waits)) {
        before.state = "settled";
        before.settled = { event: revision, type: work.act, by };
        proposed.delete(id);
      }
      const event: FeedEvent = {
        ...mark,
        type: work.type,
        work,
        about: id,
        ...requirementReading(work),
        state: work.act === "propose" && waits ? "waiting" : "info",
      };
      out.push(event);
      if (event.state === "waiting") proposed.set(id, event);
      continue;
    }
    if (work?.type === "undo") {
      const [about] = tookBack(p, entry)?.ids ?? [];
      const info = { kind: "decision", to: null, state: "info" } as const;
      if (about) out.push({ ...mark, type: work.type, work, about, ...info });
      continue;
    }
    if (!work || !("item" in work)) continue;
    const { id } = work.item;
    // Nobody did anything, and with fifty ideas it would be fifty lines about nothing (B65). What
    // follows goes by the stage it was in before, and that is the same.
    if (sortedByHub(entry)) continue;
    const open = (waiting.get(id) ?? []).filter((e) => {
      if (!ends(e, work, asked)) return true;
      e.state = "settled";
      e.settled = { event: revision, type: work.type, by };
      return false;
    });
    const { until, to = null, ...what } = reading(work, items.get(id), tasks.has(id), asked);
    items.set(id, work.item);
    const event: ItemEvent = {
      ...mark,
      type: work.type,
      work,
      about: id,
      to,
      ...what,
      state: until ? "waiting" : "info",
    };
    out.push(event);
    if (until) open.push(Object.assign(event, { until }));
    if (open.length) waiting.set(id, open);
    else waiting.delete(id);
  }
  return out;
});

/** When answers about each thing stood that the owner has taken back since, by what they were about. */
const stood = perProject((p) => {
  const out = new Map<string, { answer: number; from: string; to: string }[]>();
  for (const { type, event, about, at, work } of feedEvents(p)) {
    if (type !== "undo") continue;
    const from = p.history.find(({ revision }) => revision === work.answer)?.at ?? at;
    const { ids = [about] } = tookBack(p, p.history[event - 1] as Project["history"][number]) ?? {};
    for (const id of ids)
      out.set(id, [...(out.get(id) ?? []), { answer: work.answer, from, to: at }]);
  }
  return out;
});
/**
 * The records that someone has dealt with an event. One from while an answer stood that was taken
 * back since was about something that was over, and now it waits again (B166).
 */
export const dealtStill = <T extends { at: string }>(p: Project, e: FeedEvent, all: T[]) =>
  e.state !== "waiting" || !all.length
    ? all
    : all.filter(
        ({ at }) =>
          !stood(p)
            .get(e.about)
            ?.some(({ answer, from, to }) => e.event < answer && at >= from && at <= to),
      );

/**
 * The same with whom each report and idea in triage waits for now: nobody in particular when any
 * coordinator may sort it, or when nobody is there to (B129). It goes by the level where it is, by
 * what is with the owner and by who with full access is there, so it is worked out each time (B64).
 * And a check that waits for a coordinator waits for the one the owner chose, by name (B138): they
 * may choose another at any time, and a work session sets it only until it ends. A review by an
 * agent that was asked to look first is that one's `also`, unless it did the work itself. Where they
 * chose nobody and Hub hasn't heard from that agent for hours, any other may do it, or else the
 * owner has to (B89). Released work that waits for a wake-up waits for whoever has to do that, by
 * name, and for the owner while that one isn't there (B182). `reader` is the agent with full access that asks, which is there itself.
 */
export function feedNow(
  p: Project,
  standard: Standard,
  there: There | undefined,
  reader?: { agent: string; client: string },
): readonly FeedEvent[] {
  const { items } = workspace(p);
  const known = there && reader ? withAsker(there, { ...reader, full: true }) : there;
  return feedEvents(p).map((e) => {
    if (e.state !== "waiting" || !("until" in e)) return e;
    const item = items.get(e.about);
    if (e.until === "taken") {
      const wakesNow = (e.type === "release" || e.type === "endWait") && item?.wait;
      return item && wakesNow
        ? { ...e, to: wakes(p, item, items, standard, known).agent ?? owner }
        : e;
    }
    if (e.until === "checked") {
      const asked = e.request ? requests(p).get(e.request) : undefined;
      if (!item) return e;
      const { coordinator } = levelOf(p, item, items, standard);
      if (coordinator === undefined) {
        // One that Hub hasn't heard from for hours isn't waited for (B89).
        const waits = !!e.to && e.to !== owner && namesOn(p, item).length > 0;
        const goes = waits ? namedGoes(p, item, items, standard, known) : "named";
        return goes === "named" ? e : { ...e, to: goes ? null : owner };
      }
      if (asked?.kind !== "review") return e;
      if (forCoordinator(asked)) return { ...e, to: coordinator };
      return ledItself(p, item, coordinator) ? e : { ...e, also: coordinator };
    }
    if (e.until !== "triaged") return e;
    const who = item && decides(p, item, items, standard, there);
    return who && who !== "owner" ? { ...e, to: null } : e;
  });
}

/**
 * A place in the feed to read on from: a revision, and the time it was written.
 * The time tells a catalog restored from a backup from the one it was read in.
 */
export function cursorAt(p: Project, revision: number) {
  const entry = p.history.find((e) => e.revision === revision);
  return entry ? cursorOf(entry) : `${revision}:0`;
}
/** The same of an entry at hand. */
export const cursorOf = ({ revision, at }: Pick<Project["history"][number], "revision" | "at">) =>
  `${revision}:${Date.parse(at)}`;
/** The revision to read on from, or undefined when it is not in this history. */
export function placeOf(p: Project, after: number | string) {
  const revision = Number(String(after).split(":")[0]);
  if (revision > p.revision) return undefined;
  return typeof after === "string" && after !== cursorAt(p, revision) ? undefined : revision;
}
