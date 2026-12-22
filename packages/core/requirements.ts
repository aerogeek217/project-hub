import type { Project } from "../contracts";
import { drawsNothing } from "../contracts/requests";
import type { Requirement, RequirementEvent } from "../contracts/requirements";
import type { Item } from "../contracts/work";
import { prefixesOf } from "./keys";
import {
  agentMade,
  madeIn,
  ownersReport,
  perProject,
  takenIn,
  taskAmong,
  waitsInTriage,
} from "./tiers";

/**
 * Requirements (ADR 0044, B62), read from the work history: the records, the
 * work linked to them and how far each has come. Nothing here is stored, and
 * nothing here writes. Pure, and free of work.ts and requests.ts, whose writes
 * use these rules.
 */

export type RequirementStatus =
  "proposed" | "accepted" | "inWork" | "delivered" | "verified" | "deferred" | "dropped";
/**
 * Where a proposed change and the owner's own changes since it was made meet. The
 * proposal's text wins there when it is accepted, so the owner is shown these first.
 */
export type Clashes = {
  /** Parts both changed, each to something else. */
  parts: ("title" | "statement" | "for" | "capability")[];
  /** The numbers of criteria the owner has rewritten, and the change rewrites too or takes out. */
  criteria: number[];
};
/** What waits for the owner: the requirement itself while it is proposed, or a change to it. */
export type RequirementProposal = {
  /** The entry that made it. An answer names it, so it never settles another proposal. */
  revision: number;
  at: string;
  /** The agent that proposed it, by name. */
  by: string;
  why: string;
  /** What accepting it would undo of the owner's. Left out when that is nothing. */
  clashes?: Clashes;
};
/** The agent work is in play through, by name, and what it did: linked the work, reopened it or brought it back. */
export type PlayedBy = { agent: string; how: "linked" | "accepted" | "reopened" | "restored" };
export type RequirementView = {
  record: Requirement;
  /** Its place among the project's requirements, which makes its key. */
  number: number;
  /** The revision its text dates from, leaving out changes the owner called wording only. */
  wording: number;
  /** The highest criterion number it ever had. */
  highest: number;
  status: RequirementStatus;
  /** Linked work that counts, by item ID, oldest first. */
  work: string[];
  /** Linked work that doesn't: what is in triage, parked or put away, and agents' tasks. */
  others: string[];
  /** The work among both that is in play only through an agent, which linked, restored or reopened it. */
  byAgent: string[];
  /** Who that was, by item ID, for each of those. Left out when there are none. */
  playedBy?: ReadonlyMap<string, PlayedBy>;
  /** The owner's latest check of this text, if it passed. */
  checked?: { revision: number; at: string };
  /**
   * The same if it didn't, with the numbers of the criteria not met, of those it still
   * has. It ends for good once every one of them is gone, or once work finished since the
   * check has left all of it Done: that is a new state nobody has checked.
   */
  failed?: { revision: number; at: string; unmet: number[] };
  /** Work that counted, then or at that check, and has left Done since while linked, which is why the check no longer counts. */
  reopened: string[];
  /**
   * All the work of a user requirement is Done and the owner hasn't checked this text,
   * whatever its state: finished before it was accepted, or piece by piece, the first
   * time or since a failed check. Not said of one they had checked: `reopened` tells
   * why that check no longer counts.
   */
  unchecked?: true;
  proposal?: RequirementProposal;
};

/** Whether linked work counts: the owner's issues and subtasks, once they are planned. `task` is an agent's. */
function counts(item: Item, task: boolean) {
  return (item.kind === "Issue" || item.kind === "Subtask") && !task && takenIn(item);
}
/** A requirement's text, to tell a change of it from any other. The order of its criteria is none of it. */
const textOf = ({ title, statement, criteria }: Requirement) =>
  JSON.stringify([
    title,
    statement ?? null,
    [...criteria].sort((a, b) => a.n - b.n).map(({ n, text }) => [n, text]),
  ]);
export const sameText = (a: Requirement, b: Requirement) => textOf(a) === textOf(b);
/**
 * Text as a requirement keeps it: with one blank line where there were several, so no
 * run of them can push what the owner answers with down the page. A line that draws
 * nothing is blank, whatever is in it. Other text stays to the letter.
 */
export function spaced(text: string): string {
  const rows = text.split(/\r\n?|[\n\u2028\u2029]/);
  const kept = rows.filter((row, i) => !drawsNothing(row) || !drawsNothing(rows[i - 1] ?? ""));
  if (kept.length === rows.length) return text;
  return kept
    .map((row) => (drawsNothing(row) ? "" : row))
    .join("\n")
    .trim();
}

/**
 * The requirement as it would read with the change an agent proposes to it: what
 * the owner compares with the text as it is, and what an accept writes. A
 * criterion the owner has taken out since stays out, and one the owner has added
 * stays in.
 */
export function withChange(view: Pick<RequirementView, "record" | "highest">): Requirement {
  const { pending, ...record } = view.record;
  if (!pending) return record;
  const { why: _why, by: _by, revision: _revision, statement, ...rest } = pending;
  const { criteria = [], removes = [], ...changed } = rest;
  const texts = new Map(criteria.map((c) => [c.n, c.text]));
  let last = view.highest;
  const { statement: current, ...next } = {
    ...record,
    ...changed,
    criteria: [
      ...record.criteria
        .filter((c) => !removes.includes(c.n))
        .map(({ n, text }) => ({ n, text: texts.get(n) ?? text })),
      ...criteria.filter((c) => c.n === undefined).map(({ text }) => ({ n: ++last, text })),
    ],
  };
  const text = statement === undefined ? current : statement;
  return text ? { ...next, statement: text } : next;
}

/** What accepting a proposed change would undo, given the requirement as it was when that was made. */
function clashesOf(
  was: Requirement,
  view: Pick<RequirementView, "record" | "highest">,
): Clashes | undefined {
  const { record: now } = view;
  const next = withChange(view);
  const text = (r: Requirement, n: number) => r.criteria.find((c) => c.n === n)?.text;
  const parts = (["title", "statement", "for", "capability"] as const).filter(
    (part) => now[part] !== was[part] && now[part] !== next[part],
  );
  // One the owner added is never the proposal's, and one they took out stays out.
  const criteria = now.criteria
    .filter(({ n, text: mine }) => mine !== text(was, n) && mine !== text(next, n))
    .map(({ n }) => n);
  return parts.length || criteria.length ? { parts, criteria } : undefined;
}

type All = {
  views: ReadonlyMap<string, RequirementView>;
  /** Items that are Done. */
  done: ReadonlySet<string>;
};
const none: All = { views: new Map(), done: new Set() };
/** What the history says of one link from an item to a requirement. */
type Link = {
  /** The agent that last put the work in play for the requirement, unless the owner did. */
  by?: PlayedBy;
  /** The revision the work last left Done at, while linked, if it counted or had been checked. */
  left?: number;
};

/** Works all of it out. `madeByAgents` gives the items agents made, whose tasks don't count. */
function read(p: Project, madeByAgents: () => ReadonlySet<string>): All {
  if (!p.history.some((e) => e.work?.type === "requirement")) return none;
  const made = madeByAgents();
  const views = new Map<string, RequirementView>();
  const items = new Map<string, Item>();
  const counted = (item: Item) => counts(item, taskAmong(item, items, made));
  /** By item, then by requirement. */
  const links = new Map<string, Map<string, Link>>();
  /** The items linked to each requirement. */
  const linked = new Map<string, Set<string>>();
  /** The work that counted when the owner last checked each requirement. */
  const covered = new Map<string, Set<string>>();
  /** The work linked to a requirement that counts. */
  const workOf = (id: string) =>
    [...(linked.get(id) ?? [])].flatMap((one) => {
      const item = items.get(one);
      return item && counted(item) ? [item] : [];
    });
  /** The revision each item last became Done at. */
  const finished = new Map<string, number>();
  /** Each requirement as it was when the latest change to it was proposed. */
  const proposedOn = new Map<string, Requirement>();
  for (const { work: w, actor, agent, revision, at } of p.history) {
    if (!w) continue;
    if (w.type === "requirement") {
      const { requirement: record, act, note, same, check } = w;
      const before = views.get(record.id);
      const moved = !before || (!sameText(before.record, record) && !same);
      const highest = record.criteria.reduce((max, c) => Math.max(max, c.n), before?.highest ?? 0);
      // Only the owner's own check says anything, and the latest one ends any before it.
      const { checked, failed }: Pick<RequirementView, "checked" | "failed"> =
        check && actor === "Owner"
          ? act === "verify"
            ? { checked: { revision, at } }
            : { failed: { revision, at, unmet: check.unmet ?? [] } }
          : moved
            ? {}
            : before;
      const waits = record.state === "proposed" || record.pending;
      const proposal =
        act === "propose" && waits
          ? { revision, at, by: agent ?? "Owner", why: note ?? record.pending?.why ?? "" }
          : waits
            ? before?.proposal
            : undefined;
      if (act === "propose") proposedOn.set(record.id, record);
      views.set(record.id, {
        record,
        number: before?.number ?? views.size + 1,
        wording: moved ? revision : before.wording,
        highest,
        status: record.state,
        work: [],
        others: [],
        byAgent: [],
        ...(checked ? { checked } : {}),
        ...(failed ? { failed } : {}),
        reopened: [],
        ...(proposal ? { proposal } : {}),
      });
      if (checked?.revision === revision)
        covered.set(record.id, new Set(workOf(record.id).map((item) => item.id)));
    } else if ("item" in w) {
      const { item } = w;
      const was = items.get(item.id);
      const reopened = was?.stage === "Done" && item.stage !== "Done";
      // Judged as it stood, now or when the owner checked it: an agent's task or a finding
      // nobody had taken was no part of what they checked, whatever becomes of it later.
      const counting = reopened && counted(was);
      if (item.stage === "Done" && was?.stage !== "Done") finished.set(item.id, revision);
      items.set(item.id, item);
      const had = links.get(item.id);
      links.delete(item.id);
      for (const id of item.cites ?? []) {
        const those = linked.get(id);
        if (those) those.add(item.id);
        else linked.set(id, new Set([item.id]));
      }
      for (const id of had?.keys() ?? [])
        if (!item.cites?.includes(id)) linked.get(id)?.delete(item.id);
      // Whatever comes later, a failed check has ended once its work is done anew.
      for (const id of new Set([...(had?.keys() ?? []), ...(item.cites ?? [])])) {
        const view = views.get(id);
        if (!view?.failed) continue;
        const since = view.failed.revision;
        const work = workOf(id);
        if (
          work.every((one) => one.stage === "Done") &&
          work.some((one) => (finished.get(one.id) ?? 0) > since)
        )
          delete view.failed;
      }
      if (!item.cites) continue;
      // Whoever links work puts it in play, and so does whoever takes it in, restores
      // it or takes it out of Done, and the owner by adding a link that is there. The
      // owner takes a finding with its links. When an agent takes in a bug the owner reported,
      // each link stays with whoever made it (B64).
      const taken = !!was && !takenIn(was) && takenIn(item);
      const played =
        reopened ||
        (taken && !(actor === "Agent" && waitsInTriage(was) && ownersReport(item, made)));
      const now = item.cites.map((id): [string, Link] => {
        const link = had?.get(id);
        const left = counting || (reopened && covered.get(id)?.has(item.id));
        const at = left ? revision : link?.left;
        const same = link && !played && !w.confirms?.includes(id);
        const how = !link
          ? "linked"
          : reopened
            ? "reopened"
            : was && waitsInTriage(was)
              ? "accepted"
              : "restored";
        const mine: PlayedBy | undefined =
          actor === "Agent" ? { agent: agent ?? "An agent", how } : undefined;
        const by = same ? link.by : mine;
        return [id, { ...(by ? { by } : {}), ...(at ? { left: at } : {}) }];
      });
      links.set(item.id, new Map(now));
    }
  }
  const done = new Set<string>();
  for (const item of items.values()) {
    if (item.stage === "Done") done.add(item.id);
    for (const id of item.cites ?? []) {
      const view = views.get(id);
      if (!view) continue;
      (counted(item) ? view.work : view.others).push(item.id);
      const { by, left = 0 } = links.get(item.id)?.get(id) ?? {};
      if (by) {
        view.byAgent.push(item.id);
        view.playedBy = new Map([...(view.playedBy ?? []), [item.id, by]]);
      }
      // Also when it no longer counts, or putting it away would undo its reopening.
      if (view.checked && left > view.checked.revision) view.reopened.push(item.id);
    }
  }
  for (const view of views.values()) {
    const { record, failed, proposal } = view;
    if (record.state === "accepted") view.status = progress(view, items);
    if (failed) {
      const unmet = failed.unmet.filter((n) => record.criteria.some((c) => c.n === n));
      if (failed.unmet.length && !unmet.length) delete view.failed;
      else view.failed = { ...failed, unmet };
    }
    const base = record.pending && proposedOn.get(record.id);
    const clashes = base && clashesOf(base, view);
    if (proposal && clashes) view.proposal = { ...proposal, clashes };
    if (record.for === "user" && !view.checked && !view.failed && allDone(view, done))
      view.unchecked = true;
  }
  return { views, done };
}
const all = perProject((p) => read(p, () => agentMade(p)));
/** Whether a requirement has work and all of it is Done. */
const allDone = ({ work }: RequirementView, done: ReadonlySet<string>) =>
  work.length > 0 && work.every((id) => done.has(id));

/** How far an accepted requirement has come. The first that fits. */
function progress(view: RequirementView, items: Map<string, Item>): RequirementStatus {
  if (view.checked && !view.reopened.length) return "verified";
  const stages = view.work.map((id) => items.get(id)?.stage);
  if (stages.every((stage) => stage === "To do")) return "accepted";
  return stages.every((stage) => stage === "Review" || stage === "Done") ? "delivered" : "inWork";
}

/** Every requirement of a project by ID, in the order first written. Worked out once per project. */
export const requirements = (p: Project) => all(p).views;

/**
 * The requirements this work would finish if it went to Done: accepted, with
 * every other piece of it Done. Open work that is in play only through an agent
 * is no such piece, or an agent could link or reopen something and then close
 * the owner's last one. Both kinds are named; the owner checks the last piece of
 * a user requirement (decision of 21 December 2026). One the owner has verified is
 * no exception: they check the new work, and passing it leaves Verified as it is.
 */
export const finishes = (p: Project, item: string) => finishedWith(all(p), item);
function finishedWith({ views, done }: All, item: string): RequirementView[] {
  if (done.has(item)) return [];
  return [...views.values()].filter(
    (view) =>
      view.record.state === "accepted" &&
      view.work.includes(item) &&
      view.work.every((id) => id === item || done.has(id) || view.byAgent.includes(id)),
  );
}

/**
 * The user requirements among those. No agent takes such a piece to Done: not by
 * closing it, and not by a bug that closes on its own review.
 */
export const lastPieceOf = (p: Project, item: string) =>
  finishes(p, item).filter((view) => view.record.for === "user");
/** The same once a write is in. `next` may never be saved, so nothing about it is kept (B63). */
export const lastPieceIn = (next: Project, item: string) =>
  finishedWith(
    read(next, () => madeIn(next)),
    item,
  ).filter((view) => view.record.for === "user");
/**
 * The user requirements a write leaves with all their work Done that weren't so
 * before it, verified ones included: what no agent's write may do, whichever write
 * it is and however it got there. `after` may never be saved, so nothing about it
 * is kept.
 */
export function finishedBy(before: Project, after: Project): RequirementView[] {
  const was = all(before);
  if (!was.views.size) return [];
  const { views, done } = read(after, () => madeIn(after));
  return [...views.values()].filter((view) => {
    const old = was.views.get(view.record.id);
    return (
      view.record.for === "user" &&
      view.record.state === "accepted" &&
      allDone(view, done) &&
      !(old && allDone(old, was.done))
    );
  });
}

/** Hub's key for a requirement: PS-R3, or the start of its ID in a project without a prefix. */
export function hubKey(p: Pick<Project, "key">, { number, record }: RequirementView) {
  return p.key ? `${p.key}-R${number}` : record.id.slice(0, 8);
}
/** The key a requirement goes by: the owner's own ID for it, such as H33, or else Hub's. */
export function requirementKey(p: Pick<Project, "key">, view: RequirementView) {
  return view.record.ref ?? hubKey(p, view);
}
const keyPattern = /^([A-Za-z][A-Za-z0-9]{1,5})-R([1-9][0-9]{0,5})$/i;
/**
 * A requirement by its Hub key, under any prefix the project has had, by the
 * owner's own ID in any case, or by its full ID. A key with another project's
 * prefix finds nothing.
 */
export function findRequirement(p: Project, name: string): RequirementView | undefined {
  const wanted = name.trim();
  const views = requirements(p);
  const key = keyPattern.exec(wanted);
  if (key) {
    const number = Number(key[2]);
    if (!prefixesOf(p).includes((key[1] ?? "").toUpperCase())) return undefined;
    return [...views.values()].find((v) => v.number === number);
  }
  return views.get(wanted) ?? ownIdHolder(views, wanted);
}
/** The requirement with this own ID, in any case: it is unique in the project. */
export function ownIdHolder(views: ReadonlyMap<string, RequirementView>, id: string) {
  return [...views.values()].find((v) => v.record.ref?.toUpperCase() === id.toUpperCase());
}

/** What an entry about a requirement is called where the owner reads the activity. */
export function requirementWords({ act, requirement: r }: RequirementEvent): string {
  const words = {
    write: "Requirement written",
    propose: r.pending ? "Requirement change proposed" : "Requirement proposed",
    settle: "Requirement proposal settled",
    verify: "Requirement checked, met",
    fail: "Requirement checked, not met",
  }[act];
  return r.state === "deferred" || r.state === "dropped" ? `${words}, ${r.state}` : words;
}
