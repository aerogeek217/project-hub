import type { Project } from "../contracts";
import type { Requirement, RequirementEvent } from "../contracts/requirements";
import type { Item } from "../contracts/work";
import { prefixesOf } from "./keys";
import { agentTasks, agentTasksIn, perProject } from "./tiers";

/**
 * Requirements (ADR 0044, B62), read from the work history: the records, the
 * work linked to them and how far each has come. Nothing here is stored, and
 * nothing here writes. Pure, and free of work.ts and requests.ts, whose writes
 * use these rules.
 */

export type RequirementStatus =
  "proposed" | "accepted" | "inWork" | "delivered" | "verified" | "deferred" | "dropped";
/** What waits for the owner: the requirement itself while it is proposed, or a change to it. */
export type RequirementProposal = {
  /** The entry that made it. An answer names it, so it never settles another proposal. */
  revision: number;
  at: string;
  /** The agent that proposed it, by name. */
  by: string;
  why: string;
};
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
  /** Linked work that doesn't: open or dismissed suggestions, and agents' tasks. */
  others: string[];
  /** The work among both that is in play only through an agent, which linked, restored or reopened it. */
  byAgent: string[];
  /** The owner's latest check of this text, if it passed. */
  checked?: { revision: number; at: string };
  /** The same if it didn't, with the numbers of the criteria not met. */
  failed?: { revision: number; at: string; unmet: number[] };
  /** Work that has left Done since that check while linked, which is why the check no longer counts. */
  reopened: string[];
  /**
   * All the work of a user requirement is Done and the owner has never checked this
   * text, whatever its state: finished before it was accepted, or piece by piece.
   */
  unchecked?: true;
  proposal?: RequirementProposal;
};

/** Whether linked work counts: the owner's issues and subtasks, once they are planned. */
export function counts(item: Item, agent: ReadonlySet<string>) {
  return (
    (item.kind === "Issue" || item.kind === "Subtask") &&
    !agent.has(item.id) &&
    (item.suggestion === undefined || item.suggestion === "accepted")
  );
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

type All = {
  views: ReadonlyMap<string, RequirementView>;
  /** Items that are Done. */
  done: ReadonlySet<string>;
};
const none: All = { views: new Map(), done: new Set() };
/** What the history says of one link from an item to a requirement. */
type Link = {
  /** Whether an agent, and not the owner, last put the work in play for the requirement. */
  byAgent: boolean;
  /** The revision the work last left Done at, while linked. */
  left?: number;
};

/** Works all of it out. `agent` are the project's agent tasks, which don't count. */
function read(p: Project, agent: () => ReadonlySet<string>): All {
  if (!p.history.some((e) => e.work?.type === "requirement")) return none;
  const views = new Map<string, RequirementView>();
  const items = new Map<string, Item>();
  /** By item, then by requirement. */
  const links = new Map<string, Map<string, Link>>();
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
    } else if ("item" in w) {
      const { item } = w;
      const reopened = items.get(item.id)?.stage === "Done" && item.stage !== "Done";
      items.set(item.id, item);
      const had = links.get(item.id);
      links.delete(item.id);
      if (!item.cites) continue;
      // Whoever links work puts it in play, and so does whoever accepts it, restores
      // it or takes it out of Done. The owner takes a finding with its links.
      const played = reopened || w.type === "accept";
      const now = item.cites.map((id): [string, Link] => {
        const link = had?.get(id);
        const left = reopened ? revision : link?.left;
        const byAgent = link && !played ? link.byAgent : actor === "Agent";
        return [id, { byAgent, ...(left ? { left } : {}) }];
      });
      links.set(item.id, new Map(now));
    }
  }
  const tasks = agent();
  const done = new Set<string>();
  for (const item of items.values()) {
    if (item.stage === "Done") done.add(item.id);
    for (const id of item.cites ?? []) {
      const view = views.get(id);
      if (!view) continue;
      (counts(item, tasks) ? view.work : view.others).push(item.id);
      const { byAgent, left = 0 } = links.get(item.id)?.get(id) ?? {};
      if (byAgent) view.byAgent.push(item.id);
      // Also when it no longer counts, or putting it away would undo its reopening.
      if (view.checked && item.suggestion !== "open" && left > view.checked.revision)
        view.reopened.push(item.id);
    }
  }
  for (const view of views.values()) {
    if (view.record.state === "accepted") view.status = progress(view, items);
    if (view.record.for === "user" && !view.checked && !view.failed && allDone(view, done))
      view.unchecked = true;
  }
  return { views, done };
}
const all = perProject((p) => read(p, () => agentTasks(p)));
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
 * The requirements this work would finish if it went to Done: accepted and not
 * verified, with every other piece of it Done. Open work that is in play only
 * through an agent is no such piece, or an agent could link or reopen something
 * and then close the owner's last one. Both kinds are named; the owner checks the
 * last piece of a user requirement (decision of 21 December 2026).
 */
export function finishes(p: Project, item: string): RequirementView[] {
  const { views, done } = all(p);
  if (done.has(item)) return [];
  return [...views.values()].filter(
    (view) =>
      view.record.state === "accepted" &&
      view.status !== "verified" &&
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
/**
 * The user requirements a write leaves with all their work Done that weren't so
 * before it, and that the owner hasn't checked: what no agent's write may do,
 * whichever write it is and however it got there. `after` may never be saved, so
 * nothing about it is kept.
 */
export function finishedBy(before: Project, after: Project): RequirementView[] {
  const was = all(before);
  if (!was.views.size) return [];
  const { views, done } = read(after, () => agentTasksIn(after));
  return [...views.values()].filter((view) => {
    const old = was.views.get(view.record.id);
    return (
      view.record.for === "user" &&
      view.record.state === "accepted" &&
      view.status !== "verified" &&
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
