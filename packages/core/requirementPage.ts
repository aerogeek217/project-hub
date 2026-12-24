import type { Project } from "../contracts";
import {
  ownId,
  type Requirement,
  type RequirementFields,
  requirementLimits,
  requirementText,
} from "../contracts/requirements";
import type { DocumentEntry, Item } from "../contracts/work";
import { cleaned, titleMax } from "./answers";
import { ownerRows } from "./attention";
import { type Check, checksOf, needName } from "./checks";
import { type Area, areaOf, bucket, decisionWords, otherArea } from "./focus";
import { agentMark, chipState, type Held, stageText } from "./project";
import { drawsNothing, listed, quoted } from "./requests";
import {
  type Clashes,
  type RequirementView,
  requirementKey,
  requirements,
  sameText,
  spaced,
  withChange,
} from "./requirements";
import { facts, isTop } from "./rollup";
import type { Write } from "./sends";
import { perProject, takenIn } from "./tiers";
import { awayWords } from "./triagePage";
import { workspace } from "./work";

/**
 * What the project page says of requirements (ADR 0044, B62): the map, the
 * panel, the form and what waits in Triage. Pure read projections and the
 * form's own arithmetic; nothing here writes.
 */

/** Where a requirement stands for the owner, and what they can do about it. */
export type Standing = {
  text: string;
  /** It waits for the owner, so it is in the Inbox too: the only amber. */
  wait: boolean;
  state: "waiting" | "unchecked" | "inWork" | "open" | "folded";
  /** The check that answers it whole, waiting in the Inbox. */
  check?: Check;
  /** The rows the Inbox has for its work, by ID: a check, a question, a review or a handoff. */
  rows?: readonly string[];
  /** The owner may say they have checked it: none of its work is open. */
  mayCheck?: true;
};
const stages = (p: Project, view: RequirementView) => {
  const { items } = facts(p);
  return view.work.map((id) => items.get(id)?.stage);
};
/** Whether it has work and all of it is Done. */
const finished = (p: Project, view: RequirementView) =>
  view.work.length > 0 && stages(p, view).every((stage) => stage === "Done");

/** What of a requirement's work waits on the owner. */
type Waits = { rows: Set<string>; pieces: Set<string>; asks: boolean; more: boolean };
/**
 * The same rows the Inbox lists, by the requirement whose work they are about, itself or
 * something under it.
 */
const waitsOf = perProject((p): ReadonlyMap<string, Waits> => {
  const { items } = facts(p);
  const serves = new Map<string, string[]>();
  for (const { record, work } of requirements(p).values())
    for (const id of work) serves.set(id, [...(serves.get(id) ?? []), record.id]);
  const out = new Map<string, Waits>();
  // The date only matters for revisits, which are about the project.
  for (const row of ownerRows([p], new Date(0)))
    for (const on of row.check?.requests.map((r) => r.on) ?? [row.item?.id ?? ""])
      for (let item = items.get(on); item; item = items.get(item.parent ?? ""))
        for (const id of serves.get(item.id) ?? []) {
          const waits = out.get(id) ?? {
            rows: new Set(),
            pieces: new Set(),
            asks: false,
            more: false,
          };
          waits.rows.add(row.id);
          if (row.kind === "verify") waits.pieces.add(on);
          else if (row.kind === "decide") waits.asks = true;
          else waits.more = true;
          out.set(id, waits);
        }
  return out;
});
/** What waits on the owner of its work, when no check answers it whole. */
function waitWords({ pieces, asks, more }: Waits) {
  if (pieces.size && !asks && !more)
    return `${pieces.size} ${pieces.size === 1 ? "issue" : "issues"} to check`;
  return asks && !pieces.size && !more ? decisionWords : "Waiting for you";
}

/** Everything for it is done, and the owner hasn't checked it. "Met" is only what they have. */
const builtUnchecked = "Built, waiting for your check";
/**
 * What waits on the owner comes first: a proposal, then a check, then anything
 * else that the Inbox lists for its work, such as the check of one piece. A user
 * requirement whose work was finished without one says it isn't checked, and
 * waits on nobody. A technical one has nothing left to do then, so it is folded
 * away with the finished ones, and says so too.
 */
export function standing(p: Project, view: RequirementView): Standing {
  const { state } = view.record;
  const waits = waitsOf(p).get(view.record.id);
  const rows = waits ? { rows: [...waits.rows] } : {};
  /** Beside a status that asks for nothing. */
  const also = (status: string, words: string) =>
    `${status}, ${words.charAt(0).toLowerCase()}${words.slice(1)}`;
  if (state === "proposed")
    return { text: "Suggested by an agent", wait: true, state: "waiting", ...rows };
  // One set aside keeps the change proposed to it and what its work asks, which wait like any other.
  if (state === "deferred") {
    const words = view.record.pending ? "change suggested" : waits && waitWords(waits);
    return words
      ? { text: also("Kept for later", words), wait: true, state: "waiting", ...rows }
      : { text: "Kept for later", wait: false, state: "folded" };
  }
  if (state === "dropped") return { text: "Dropped", wait: false, state: "folded" };
  const verified = view.status === "verified";
  const check = verified
    ? undefined
    : checksOf(p).find((one) => one.requirements.some((v) => v.record.id === view.record.id));
  const done = finished(p, view);
  const mayCheck = !verified && !check && (done || !view.work.length);
  const more = {
    ...(check ? { check } : {}),
    ...(mayCheck ? { mayCheck: true as const } : {}),
    ...rows,
  };
  const says = (text: string, how: Standing["state"]): Standing => ({
    text,
    wait: how === "waiting",
    state: how,
    ...more,
  });
  if (view.record.pending) return says("Change suggested", "waiting");
  if (check) return says(builtUnchecked, "waiting");
  if (waits) return says(verified ? also("Met", waitWords(waits)) : waitWords(waits), "waiting");
  if (view.unchecked) return says(builtUnchecked, "unchecked");
  if (verified) return says("Met", "folded");
  const going = view.status === "inWork" ? "inWork" : "open";
  if (view.failed) return says("Not met", going);
  if (view.reopened.length) return says(done ? "Reopened, then built again" : "Reopened", going);
  if (going === "inWork") return says("Being worked on", going);
  if (done) return says("Built, not checked by you", "folded");
  if (view.status === "delivered") return says("Built", going);
  return says(view.work.length ? "Not started yet" : "No issues yet", going);
}

export type PanelAction = "accept" | "edit" | "drop" | "defer" | "restore" | "checked";
/**
 * The buttons that fit a requirement, but for the check of finished work, which
 * stands with the sentence that asks for it. One with no work linked can be
 * checked too: it may describe what the project does already.
 */
export function panelActions(p: Project, view: RequirementView): PanelAction[] {
  const { state } = view.record;
  if (state === "proposed") return ["accept", "edit", "drop"];
  if (state === "deferred") return ["restore", "edit", "drop"];
  if (state === "dropped") return ["restore"];
  if (view.status === "verified") return ["edit", "drop"];
  const bare = !view.work.length && standing(p, view).mayCheck;
  return [...(bare ? (["checked"] as const) : []), "edit", "defer", "drop"];
}

export type RequirementChip = { view: RequirementView; key: string; standing: Standing };
export type RequirementRow = {
  /** The area's ID, or `other` for requirements and work outside every capability. */
  id: string;
  title: string;
  /** What opens beside the map for it. None when nothing but requirements is there. */
  area: Area | null;
  /** Requirements with something left to do, waiting ones first. */
  open: RequirementChip[];
  /** Finished ones, then those the owner set aside. */
  folded: RequirementChip[];
  /** Open top-level work that serves no requirement. */
  loose: number;
  counts: RequirementCounts;
};
export type RequirementCounts = {
  verified: number;
  /** What the project must do: accepted requirements. Proposed, deferred and dropped ones aren't counted. */
  total: number;
  /**
   * What waits on the owner, as the Inbox lists it: each row about their work once, also
   * when it is about several requirements, and each proposal and proposed change.
   */
  waiting: number;
  /** User requirements whose work is done, which the owner hasn't checked. They wait on nobody. */
  unchecked: number;
  inWork: number;
};
/** From where each stands by itself, so a change proposed to one takes it out of no other number. */
const count = (chips: RequirementChip[]): RequirementCounts => {
  const accepted = chips.filter((c) => c.view.record.state === "accepted");
  return {
    verified: accepted.filter((c) => c.view.status === "verified").length,
    total: accepted.length,
    waiting:
      new Set(chips.flatMap((c) => c.standing.rows ?? [])).size +
      chips.filter((c) => c.view.record.state === "proposed" || c.view.record.pending).length,
    unchecked: accepted.filter((c) => c.view.unchecked).length,
    inWork: accepted.filter((c) => c.view.status === "inWork").length,
  };
};
const openOrder: Standing["state"][] = ["waiting", "unchecked", "inWork", "open"];
const foldOrder = ["verified", "accepted", "deferred", "dropped"];
const foldPlace = ({ view }: RequirementChip) =>
  foldOrder.indexOf(view.status === "verified" ? "verified" : view.record.state);

/**
 * Whether the map shows requirements in place of areas: from the first one the
 * owner writes or accepts, and for good. What agents propose waits in Triage, so
 * an agent's write never changes the page the owner knows.
 */
export const mapsRequirements = perProject((p) =>
  p.history.some(
    ({ work }) => work?.type === "requirement" && work.requirement.state === "accepted",
  ),
);

/** One row for each capability with requirements or with open work that serves none, in the areas' order. */
export function requirementRows(p: Project, areas: Area[]): RequirementRow[] {
  const { items, agent } = facts(p);
  const chips = new Map<string, RequirementChip[]>();
  const known = new Map(areas.map((a) => [a.id, a]));
  for (const view of requirements(p).values()) {
    // A capability moved under another is part of that one now.
    const epic = view.record.capability ? items.get(view.record.capability) : undefined;
    const place = epic ? areaOf(epic, items) : otherArea;
    const id = known.has(place) ? place : otherArea;
    const chip = { view, key: requirementKey(p, view), standing: standing(p, view) };
    chips.set(id, [...(chips.get(id) ?? []), chip]);
  }
  const serving = served(p);
  const row = (id: string, area: Area | null): RequirementRow => {
    const all = chips.get(id) ?? [];
    const open = all.filter((c) => c.standing.state !== "folded");
    return {
      id,
      title: area?.title ?? "Other",
      area,
      open: openOrder.flatMap((state) => open.filter((c) => c.standing.state === state)),
      folded: all
        .filter((c) => c.standing.state === "folded")
        .sort((a, b) => foldPlace(a) - foldPlace(b) || a.view.number - b.view.number),
      loose: (area?.items ?? []).filter(
        (i) =>
          isTop(i, items, agent) &&
          i.stage !== "Done" &&
          bucket(i) !== "ideas" &&
          !serving.has(i.id),
      ).length,
      counts: count(all),
    };
  };
  const rows = areas.map((area) => row(area.id, area));
  if (chips.has(otherArea) && !known.has(otherArea)) rows.push(row(otherArea, null));
  return rows.filter((r) => r.open.length || r.folded.length || r.loose);
}
/** Work that serves a requirement the owner hasn't dropped, itself or through work under it. */
function served(p: Project): Set<string> {
  const { items } = facts(p);
  const out = new Set<string>();
  for (const view of requirements(p).values()) {
    if (view.record.state === "dropped") continue;
    for (const id of view.work) {
      let item = items.get(id);
      while (item && !out.has(item.id)) {
        out.add(item.id);
        item = item.parent ? items.get(item.parent) : undefined;
      }
    }
  }
  return out;
}
/** The whole map's counts. */
export const requirementCounts = (p: Project): RequirementCounts =>
  count(
    [...requirements(p).values()].map((view) => ({
      view,
      key: requirementKey(p, view),
      standing: standing(p, view),
    })),
  );

export type LinkedRow = {
  item: Item;
  key: string;
  text: string;
  wait: boolean;
  /** What an agent did to bring it here, until the owner keeps it. */
  by?: { did: string; agent: string };
};
const played = {
  linked: "Linked",
  accepted: "Accepted",
  reopened: "Reopened",
  restored: "Brought back",
};
/** The work linked to a requirement with its stage: what counts first, then what doesn't, which says so. */
export function linkedRows(
  p: Project,
  view: RequirementView,
  held: ReadonlyMap<string, Held> = new Map(),
): LinkedRow[] {
  const { items, keys } = facts(p);
  const row = (id: string, counts: boolean): LinkedRow[] => {
    const item = items.get(id);
    if (!item) return [];
    const mark = agentMark(p, item);
    const task = mark !== null;
    const by = view.playedBy?.get(id);
    const text = awayWords(item) ?? stageText(item, items, held.get(id), task);
    return [
      {
        item,
        key: keys.get(id) ?? "",
        text: mark ? `${mark}, ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text,
        wait:
          counts &&
          item.stage !== "Done" &&
          chipState(item, items, held.get(id), task) === "waiting",
        ...(by && counts ? { by: { did: played[by.how], agent: by.agent } } : {}),
      },
    ];
  };
  return [
    ...view.work.flatMap((id) => row(id, true)),
    ...view.others.flatMap((id) => row(id, false)),
  ];
}

/** How many finds the link box lists. */
const findsShown = 6;
/**
 * The owner's work a requirement could be linked to, by key or by words of the
 * title: open work first, then what is done. Agents' tasks and ideas nobody has
 * taken up can't serve one.
 */
export function linkFinds(p: Project, view: RequirementView, query: string): Item[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const { items, keys, agent } = facts(p);
  const had = new Set([...view.work, ...view.others]);
  const fits = [...items.values()].filter((item) => {
    if (item.kind !== "Issue" && item.kind !== "Subtask") return false;
    if (!takenIn(item)) return false;
    if (agent.has(item.id) || had.has(item.id)) return false;
    const text = `${keys.get(item.id) ?? ""} ${item.title}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  // A key typed whole is meant, whatever else has it in it, as PS-1 is in PS-10.
  const exact = (item: Item) => Number(keys.get(item.id)?.toLowerCase() === words.join(" "));
  return fits
    .sort((a, b) => exact(b) - exact(a) || Number(a.stage === "Done") - Number(b.stage === "Done"))
    .slice(0, findsShown);
}

/**
 * What the owner's checks and its work say of a requirement, in sentences for
 * its panel: what the status over them doesn't say already.
 */
export function checkWords(
  p: Project,
  view: RequirementView,
  day: (at: string) => string,
): string[] {
  const { items, keys } = facts(p);
  const named = (ids: string[]) => listed(ids.map((id) => keys.get(id) ?? "work"));
  const { check } = standing(p, view);
  const { record, checked, failed, reopened } = view;
  if (record.state === "proposed" || record.state === "dropped") return [];
  const left = view.work.filter((id) => items.get(id)?.stage !== "Done");
  const done = finished(p, view);
  const out: string[] = [];
  if (checked && !reopened.length)
    out.push(`You checked this on ${day(checked.at)}, and it's met.`);
  else if (failed)
    out.push(
      `You checked this on ${day(failed.at)}, and it wasn't met.${left.length && !check ? ` Still open: ${named(left)}.` : ""}`,
    );
  else if (checked)
    out.push(
      `You checked this on ${day(checked.at)}, but ${named(reopened)} ${reopened.length === 1 ? "was" : "were"} reopened after that.${done ? " By now it's all done again." : ""}`,
    );
  else if (view.unchecked)
    out.push("Everything for this is built, but you haven't checked it yet.");
  return out;
}
/** The revision of the owner's latest check of a requirement, met or not. 0 when there is none. */
export const lastChecked = (p: Project, id: string) =>
  p.history.reduce(
    (last, { work, revision }) =>
      work?.type === "requirement" && work.check && work.requirement.id === id ? revision : last,
    0,
  );
/**
 * Whether each criterion was met at the owner's latest check, while that still
 * counts. Undefined when they haven't checked it, or something was reopened since.
 */
export function criterionMet(view: RequirementView, n: number): boolean | undefined {
  if (view.failed) return !view.failed.unmet.includes(n);
  return view.checked && !view.reopened.length ? true : undefined;
}

/** What each kind changes, for the one choice in the form and wherever it is told. */
export const kindWords = {
  user: { name: "User", means: "Only you can say that this requirement is met." },
  technical: { name: "Technical", means: "An agent can finish this without asking you." },
} as const;

/**
 * What a form reads and compares: a requirement's text, or that with the change an agent
 * proposes to it. A criterion that is only proposed has no number of its own yet, since the
 * next one the owner writes takes it, so it goes by a name in `added`.
 */
export type Reading = Requirement & {
  /** The proposal it answers. */
  answers?: number;
  /** The names of the criteria the change would add, by the number each has in this reading. */
  added?: ReadonlyMap<number, string>;
};
/** A requirement as it reads now, with the change of this proposal while that waits. */
export function reading(view: RequirementView, proposal?: number): Reading {
  if (proposal === undefined || view.proposal?.revision !== proposal) return view.record;
  const next = withChange(view);
  if (!view.record.pending) return { ...next, answers: proposal };
  const fresh = next.criteria.filter((c) => c.n > view.highest);
  const added = new Map(fresh.map((c, i) => [c.n, `p${proposal}-${i + 1}`]));
  return { ...next, answers: proposal, added };
}
const own = (n: number) => `c${n}`;
const nameIn = (r: Reading, n: number) => r.added?.get(n) ?? own(n);

const named = (r: Reading) => new Map(r.criteria.map((c) => [nameIn(r, c.n), c]));
/**
 * The criteria a change would have added that are stored since, because it was accepted
 * somewhere else: each by the name it had, with the number it has now.
 */
function landed(was: Reading, now: Reading) {
  const [before, after] = [named(was), named(now)];
  const fresh = [...after].filter(([name]) => !before.has(name)).map(([, c]) => c);
  const out = new Map<string, Requirement["criteria"][number]>();
  for (const [name, { n, text }] of before) {
    if (!was.added?.has(n) || after.has(name)) continue;
    const at = fresh.findIndex((c) => c.text === text);
    const [found] = at < 0 ? [] : fresh.splice(at, 1);
    if (found) out.set(name, found);
  }
  return out;
}

export type Difference = {
  part: "title" | "statement" | "criterion" | "for" | "capability" | "ref";
  label: string;
  /** Left out for something new. */
  now?: string;
  /** Left out for something taken out. */
  next?: string;
  /** The owner has changed it since the change was proposed, and accepting puts the proposal's text there. */
  yours?: true;
};
const partOrder: Difference["part"][] = [
  "title",
  "statement",
  "criterion",
  "for",
  "capability",
  "ref",
];
const kindSaid = (kind: Requirement["for"]) => `${kindWords[kind].name}. ${kindWords[kind].means}`;
/** Everything that differs between two readings of a requirement, a part at a time. */
export function compared(p: Project, now: Reading, next: Reading, clashes?: Clashes): Difference[] {
  const { items } = facts(p);
  const epic = (id: string | null) => (id ? (items.get(id)?.title ?? "Unknown") : "None");
  const mine = (part: string) => !!clashes?.parts.some((one) => one === part);
  const differs = (
    part: Difference["part"],
    label: string,
    was: string | undefined,
    is: string | undefined,
    yours: boolean,
  ): Difference[] =>
    was === is
      ? []
      : [
          {
            part,
            label,
            ...(was === undefined ? {} : { now: was }),
            ...(is === undefined ? {} : { next: is }),
            ...(yours ? { yours: true as const } : {}),
          },
        ];
  const [was, is] = [named(now), named(next)];
  // One that was accepted meanwhile has its number now, and reads the same.
  const taken = landed(now, next);
  const there = new Set(taken.values());
  const fresh = [...is].filter(([name, c]) => !was.has(name) && !there.has(c)).map(([, c]) => c);
  const all = [
    ...differs("title", "Title", now.title, next.title, mine("title")),
    ...differs("statement", "What it has to do", now.statement, next.statement, mine("statement")),
    ...[...was].flatMap(([name, { n, text }]) =>
      taken.has(name)
        ? []
        : differs(
            "criterion",
            now.added?.has(n) ? "New criterion" : `Criterion ${n}`,
            text,
            is.get(name)?.text,
            !!clashes?.criteria.includes(n),
          ),
    ),
    ...fresh.flatMap((c) => differs("criterion", "New criterion", undefined, c.text, false)),
    ...differs("for", "Kind", kindSaid(now.for), kindSaid(next.for), mine("for")),
    ...differs(
      "capability",
      "Epic",
      epic(now.capability),
      epic(next.capability),
      mine("capability"),
    ),
    ...differs("ref", "Own ID", now.ref, next.ref, false),
  ];
  return all.sort(
    (a, b) =>
      Number(!!b.yours) - Number(!!a.yours) ||
      partOrder.indexOf(a.part) - partOrder.indexOf(b.part),
  );
}
/** What accepting the change proposed to a requirement would change, what the owner changed since first. */
export const proposedDifferences = (p: Project, view: RequirementView) =>
  compared(p, view.record, reading(view, view.proposal?.revision), view.proposal?.clashes);

/**
 * What happened to a requirement, or to the change a form answers, since the form opened:
 * something the owner has to know before they go on, whatever they typed. Undefined when
 * neither did, and only the text may have changed.
 */
export function stateMoved(key: string, was: Reading, now: Reading): string | undefined {
  const did = {
    proposed: "proposed",
    accepted: was.state === "proposed" ? "accepted" : "brought back",
    deferred: "kept for later",
    dropped: "dropped",
  }[now.state];
  if (was.state !== now.state) return `${key} was ${did} while you had it open.`;
  return was.answers === now.answers
    ? undefined
    : `The change to ${key} was answered while you had it open.`;
}
/** Whether anything the form was opened on is different by now. */
export const hasMoved = (p: Project, was: Reading, now: Reading) =>
  !!stateMoved("", was, now) || compared(p, was, now).length > 0;

export type WaitingProposal = {
  view: RequirementView;
  key: string;
  /** Null for a new requirement. An empty list is a change that would change nothing any more. */
  changes: Difference[] | null;
};
/** What agents propose here, oldest first. */
export const waitingProposals = (p: Project): WaitingProposal[] =>
  [...requirements(p).values()]
    .filter((view) => view.proposal)
    .sort((a, b) => (a.proposal?.revision ?? 0) - (b.proposal?.revision ?? 0))
    .map((view) => ({
      view,
      key: requirementKey(p, view),
      changes: view.record.state === "proposed" ? null : proposedDifferences(p, view),
    }));

/**
 * What the owner is told once they have accepted a requirement or a change to
 * one, or taken one up again: work can have been finished before anyone asked
 * for it, and then nobody has checked it.
 */
export function acceptedWords(
  p: Project,
  id: string,
  did: "accepted" | "changed" = "accepted",
): { text: string; wait: boolean } {
  const view = requirements(p).get(id);
  if (!view) return { text: "", wait: false };
  const key = requirementKey(p, view);
  const said = did === "changed" ? `The change to ${key} is accepted.` : `${key} is accepted.`;
  if (standing(p, view).check)
    return { text: `${said} Everything for it is built, so you can check it now.`, wait: true };
  if (view.unchecked)
    return {
      text: `${said} Everything for it is built already, but you haven't checked it yet.`,
      wait: false,
    };
  if (finished(p, view) && !view.checked && !view.failed)
    return { text: `${said} Everything for it is built already, without your check.`, wait: false };
  return { text: said, wait: false };
}

/**
 * Why Hub refused a write, in the page's words. Agents read the same reasons,
 * and what they call a capability is an epic here.
 */
export const refusedWords = (why: string) =>
  why.startsWith("A capability ")
    ? "That epic isn't at the top level of this project any more. Choose another one."
    : why;

export type CriterionDraft = {
  /** What it goes by: a stored one by its number, a proposed one by its proposal, a new one by itself. */
  id: string;
  /** The number of a stored one. */
  n?: number;
  text: string;
  /** The owner took it out. It keeps its place until they save, so it can come back. */
  out?: true;
};
/** What is in the form: text as typed, so nothing the owner writes is lost before they save it. */
export type RequirementDraft = {
  title: string;
  statement: string;
  criteria: CriterionDraft[];
  for: Requirement["for"];
  capability: string | null;
  ref: string;
  /** "Only the wording changed", so an earlier check still counts. */
  same: boolean;
};
/** The form for a requirement as it reads, or an empty one. */
export function draftOf(r?: Reading, capability: string | null = null): RequirementDraft {
  return {
    title: r?.title ?? "",
    statement: r?.statement ?? "",
    criteria:
      r?.criteria.map(({ n, text }) => ({
        id: nameIn(r, n),
        ...(r.added?.has(n) ? {} : { n }),
        text,
      })) ?? [],
    for: r?.for ?? "user",
    capability: r ? r.capability : capability,
    ref: r?.ref ?? "",
    same: false,
  };
}
const bullet = /^(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(\S.*)$/;
/**
 * The form filled from a note: its list, if it has just one that fits, as the
 * criteria, and the rest as what it has to do. The owner reads both before
 * anything is saved.
 */
export function draftFromNote(note: Pick<DocumentEntry, "title" | "body">): RequirementDraft {
  const lines = cleaned(note.body).split("\n");
  const rest: string[] = [];
  const list: string[] = [];
  let lists = 0;
  let within = false;
  for (const line of lines) {
    const [, text] = bullet.exec(line) ?? [];
    if (text) {
      if (!within) lists++;
      within = true;
      list.push(text.trim());
    } else if (within && /^\s+\S/.test(line)) list.push(`${list.pop()}\n${line.trim()}`);
    else {
      if (line.trim()) within = false;
      rest.push(line);
    }
  }
  const fits =
    lists === 1 &&
    list.length <= requirementLimits.criteria &&
    list.every((text) => text.length <= requirementText.criterion);
  return {
    ...draftOf(),
    title: note.title,
    statement: (fits ? rest : lines)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    criteria: fits ? list.map((text, i) => ({ id: `note-${i + 1}`, text })) : [],
  };
}

const oneLine = (text: string) => cleaned(text).replace(/\s+/g, " ").trim();
const kept = (text: string) => spaced(cleaned(text));
/**
 * The draft as it would be stored. An empty box is no criterion, so emptying one takes it
 * out too. Text the owner left alone is what is stored, to the letter: tidying it here
 * would count as a change, and end their check.
 */
function said(draft: RequirementDraft, base?: Reading) {
  const had = new Map(base?.criteria.map((c) => [nameIn(base, c.n), c]));
  const tidy = (text: string, stored: string | undefined, by: (text: string) => string) => {
    const now = by(text);
    return stored !== undefined && now === by(stored) ? stored : now;
  };
  return {
    title: tidy(draft.title, base?.title, oneLine),
    statement: tidy(draft.statement, base?.statement, kept),
    criteria: draft.criteria
      .filter((c) => !c.out)
      .map(({ id, text }) => {
        const there = had.get(id);
        const now = tidy(text, there?.text, kept);
        return { id, text: now, ...(there ? { n: there.n, same: now === there.text } : {}) };
      })
      .filter((c) => !drawsNothing(c.text)),
    ref: draft.ref.trim(),
  };
}
/** What the draft changes about a requirement, or all of a new one. Undefined when that is nothing. */
export function draftFields(
  draft: RequirementDraft,
  base?: Reading,
): RequirementFields | undefined {
  const { title, statement, criteria, ref } = said(draft, base);
  const sameList =
    criteria.length === (base?.criteria.length ?? 0) &&
    criteria.every((c, i) => c.same && c.n === base?.criteria[i]?.n);
  const list = criteria.map(({ n, text, same }) =>
    n === undefined ? { text } : same ? { n } : { n, text },
  );
  const fields: RequirementFields = {
    ...(title === base?.title ? {} : { title }),
    ...(statement === (base?.statement ?? "") ? {} : { statement: statement || null }),
    ...(sameList ? {} : { criteria: list }),
    ...(draft.for === (base?.for ?? "user") ? {} : { for: draft.for }),
    ...(draft.capability === (base?.capability ?? null) ? {} : { capability: draft.capability }),
    ...(ref === (base?.ref ?? "") ? {} : { ref: ref || null }),
  };
  return Object.keys(fields).length ? fields : undefined;
}
/** The first thing in the draft Hub can't keep, and where. */
export function draftProblem(
  draft: RequirementDraft,
): { part: "title" | "statement" | "criteria" | "ref"; id?: string; text: string } | undefined {
  const { title, statement, criteria, ref } = said(draft);
  const long = (text: string, max: number) =>
    text.length > max
      ? `This has ${text.length.toLocaleString("en")} characters, and ${max.toLocaleString("en")} is the most.`
      : undefined;
  if (drawsNothing(title)) return { part: "title", text: "Give it a title." };
  const tooLong = long(title, titleMax);
  if (tooLong) return { part: "title", text: tooLong };
  const wordy = long(statement, requirementText.statement);
  if (wordy) return { part: "statement", text: wordy };
  if (statement && drawsNothing(statement))
    return {
      part: "statement",
      text: "There's nothing to see in this text. Write it again, or leave it empty.",
    };
  for (const { id, text } of criteria) {
    const much = long(text, requirementText.criterion);
    if (much) return { part: "criteria", id, text: much };
  }
  if (criteria.length > requirementLimits.criteria)
    return {
      part: "criteria",
      text: `A requirement can have up to ${requirementLimits.criteria} criteria, and this has ${criteria.length}.`,
    };
  if (ref && !ownId.safeParse(ref).success)
    return {
      part: "ref",
      text: `An ID can have up to ${requirementText.ownId} letters, digits and dots, such as H33. R with a number is what Hub uses itself.`,
    };
  return undefined;
}

/**
 * Whether the form asks if only the wording changed: when a check of the text
 * would be lost, and nothing in it is new, since nobody has checked that.
 */
export function asksSame(view: RequirementView, next: Requirement): boolean {
  return (
    !!(view.checked || view.failed) &&
    !sameText(view.record, next) &&
    next.criteria.every((c) => view.record.criteria.some((had) => had.n === c.n))
  );
}
/** The requirement as the draft would leave it, to compare with the one before. */
export function drafted(draft: RequirementDraft, base: Reading): Requirement {
  const { title, statement, criteria, ref } = said(draft, base);
  const { statement: _s, ref: _r, answers: _a, added: _n, ...rest } = base;
  let last = Math.max(0, ...base.criteria.map((c) => c.n));
  return {
    ...rest,
    title,
    ...(statement ? { statement } : {}),
    ...(ref ? { ref } : {}),
    criteria: criteria.map(({ n, text }) => ({ n: n ?? ++last, text })),
    for: draft.for,
    capability: draft.capability,
  };
}

/**
 * What saving the form writes to a project as it is by then. Undefined when that is
 * nothing: the text already reads this way.
 */
export function formWrite(
  p: Project,
  form: {
    draft: RequirementDraft;
    /** The requirement it is about. None for a new one. */
    of?: string | undefined;
    /** The proposal it accepts, while that waits. */
    asked?: number | undefined;
    /** The note a new one is made from, or what waits in triage, which has its answer with that (B64). */
    from?: Requirement["from"];
    /**
     * The ID a new one went by when nobody heard whether it was saved. It goes by that again, so
     * it is made once, and another text for one that was saved is refused.
     */
    tried?: string | undefined;
  },
): Write | undefined {
  const { draft, of, asked, from, tried } = form;
  const view = requirements(p).get(of ?? "");
  if (!view) {
    const made = from ? { from } : {};
    const action = { type: "requirement" as const, fields: { ...draftFields(draft) }, ...made };
    return { action, ...(tried ? { requestId: tried } : {}) };
  }
  const { id, revision: read } = view.record;
  const now = reading(view, asked);
  const fields = draftFields(draft, now);
  const same = draft.same && asksSame(view, drafted(draft, now)) ? { same: true as const } : {};
  if (now.answers === undefined)
    return fields && { action: { type: "requirement", id, fields, ...same } };
  const accept = { type: "settle", id, proposal: now.answers, outcome: "accept", read } as const;
  return { action: { ...accept, ...(fields ? { fields } : {}), ...same } };
}

/**
 * The draft on a text that has moved since the form opened: what the owner
 * typed stays, and what they left alone reads as it does now. So the form shows
 * what saving it would store. New criteria come last, as they get the next numbers.
 * A proposed one that was accepted meanwhile is the stored one now, with what the
 * owner did to it here.
 */
export function rebased(draft: RequirementDraft, was: Reading, now: Reading): RequirementDraft {
  const [old, next] = [draftOf(was), draftOf(now)];
  const pick = <K extends "title" | "statement" | "for" | "capability" | "ref">(part: K) =>
    draft[part] === old[part] ? next[part] : draft[part];
  const before = new Map(old.criteria.map((c) => [c.id, c.text]));
  const there = new Set(next.criteria.map((c) => c.id));
  const mine = new Map(draft.criteria.map((c) => [c.id, c]));
  const typed = (c: CriterionDraft) => c.text !== before.get(c.id);
  const taken = landed(was, now);
  const names = new Map([...taken].map(([name, { n }]) => [own(n), name]));
  return {
    title: pick("title"),
    statement: pick("statement"),
    for: pick("for"),
    capability: pick("capability"),
    ref: pick("ref"),
    criteria: [
      ...next.criteria.flatMap((c): CriterionDraft[] => {
        const had = names.get(c.id) ?? c.id;
        if (!before.has(had)) return [c];
        const one = mine.get(had);
        return one
          ? [{ ...c, ...(one.out && { out: one.out }), ...(typed(one) && { text: one.text }) }]
          : [];
      }),
      ...draft.criteria.flatMap((c): CriterionDraft[] => {
        if (!before.has(c.id)) return [c];
        // Taken out meanwhile: what the owner wrote in its place is a criterion of its own.
        return !there.has(c.id) && !taken.has(c.id) && typed(c) && !c.out
          ? [{ id: `${c.id}-kept`, text: c.text }]
          : [];
      }),
    ],
    same: draft.same,
  };
}
/**
 * What became of the proposed criteria the owner took out in the form, once they accepted the
 * proposal somewhere else: they are in the requirement, and only this form still leaves them out.
 */
export function tookOut(
  key: string,
  draft: RequirementDraft,
  was: Reading,
  now: Reading,
): string | undefined {
  if (was.answers === undefined || now.answers !== undefined || now.state !== "accepted") return;
  const taken = new Set([...landed(was, now).values()].map((c) => c.n));
  const out = rebased(draft, was, now).criteria.flatMap(({ n, out }) =>
    out && n && (was.state === "proposed" || taken.has(n)) ? [String(n)] : [],
  );
  if (!out.length) return undefined;
  const one = out.length === 1;
  return `${one ? "Criterion" : "Criteria"} ${listed(out)}, which you took out here, ${one ? "is" : "are"} in ${key} now. ${one ? "It stays" : "They stay"} taken out in this form, so saving removes ${one ? "it" : "them"}.`;
}
/**
 * A new requirement that turned out to be saved, though nobody heard so then. `same` says the
 * form holds what was saved and no more.
 */
export function savedAfterAll(
  p: Project,
  tried: string,
  draft: RequirementDraft,
): { view: RequirementView; same: boolean; text: string } | undefined {
  const view = requirements(p).get(tried);
  const first = p.history.find(
    ({ work }) => work?.type === "requirement" && work.requirement.id === tried,
  )?.work;
  if (!view || first?.type !== "requirement") return undefined;
  const bare = (one: RequirementDraft) => {
    const { title, statement, criteria, ref } = said(one);
    const texts = criteria.map((c) => c.text);
    return JSON.stringify([title, statement, texts, ref, one.for, one.capability]);
  };
  return {
    view,
    same: bare(draft) === bare(draftOf(first.requirement)),
    text: `${requirementKey(p, view)} ${quoted(view.record.title, 60)} was saved after all. Saving this adds another one.`,
  };
}
/** Whether the draft holds anything the owner typed or chose. */
export const touched = (draft: RequirementDraft, fresh: RequirementDraft) => {
  const bare = ({ criteria, same: _same, ...rest }: RequirementDraft) =>
    JSON.stringify([rest, criteria.filter((c) => c.text || c.n).map((c) => [c.n, c.text, c.out])]);
  return bare(draft) !== bare(fresh);
};

/** What the bar says of a save that failed once the owner had left its form: which one, and what is kept. */
export function unsavedWords(
  p: Project,
  form: {
    /** The requirement it is about. None for a new one. */
    view?: RequirementView | undefined;
    /** The title typed for a new one. */
    title: string;
    typed: boolean;
    /** Nobody knows whether it was saved. */
    unsure: boolean;
  },
): { about: string; text: string } {
  const { view, title, typed, unsure } = form;
  const became = unsure ? "Hub couldn't confirm that this was saved." : "Nothing was saved.";
  return {
    about: view ? needName(p, view) : `New requirement ${quoted(title, 60)}`,
    text: typed ? `${became} What you typed is kept.` : became,
  };
}

/** Notes marked Requirement that no requirement was made from yet, oldest first. */
export function requirementNotes(p: Project): DocumentEntry[] {
  const used = new Set(
    [...requirements(p).values()].flatMap(({ record: { from } }) =>
      from?.type === "document" ? [from.id] : [],
    ),
  );
  return [...workspace(p).documents.values()].filter(
    (d) => d.kind === "Requirement" && !used.has(d.id),
  );
}
/** The requirements made from a note, in the order they were written. */
export const madeFrom = (p: Project, note: string) =>
  [...requirements(p).values()].filter(
    ({ record: { from } }) => from?.type === "document" && from.id === note,
  );
