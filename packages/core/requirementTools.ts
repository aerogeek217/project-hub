import type { Project } from "../contracts";
import {
  type CriterionReport,
  hiddenText,
  requestLimits,
  textLimits,
  verifyFields,
} from "../contracts/requests";
import {
  proposalLimits,
  proposeAction,
  type Requirement,
  requirementLimits,
  requirementText,
} from "../contracts/requirements";
import type { Item } from "../contracts/work";
import { isFromCloud } from "./fromCloud";
import { brief } from "./index";
import { itemKeys } from "./keys";
import { quoted } from "./requests";
import {
  findRequirement,
  hubKey,
  type RequirementView,
  requirementKey,
  requirements,
  withChange,
} from "./requirements";
import { putAway } from "./undo";
import { factsOf, workspace } from "./work";

/**
 * What agents read and send of requirements (ADR 0044, B62): always by key, never
 * by ID, each reply of a bounded length, and a reason in words for text that breaks
 * a limit. Reads only; the writes and their rules are in work.ts.
 */

/** A requirement by the name an agent gives it, or why it isn't found: the same words whatever the reason. */
export function named(p: Project, name: string): RequirementView | string {
  return (
    findRequirement(p, name) ??
    `No requirement in this project goes by ${quoted(name, 40)}. The requirements tool lists them.`
  );
}
/** Of what an item is linked to, the keys. Nothing when that is nothing. */
export function citedKeys(p: Project, item: Item | undefined) {
  const keys = (item?.cites ?? []).flatMap((id) => {
    const view = requirements(p).get(id);
    return view ? [requirementKey(p, view)] : [];
  });
  return keys.length ? { requirements: keys } : {};
}

const waits = { waitsFor: "owner" } as const;
/** What every reply says of a requirement: its key, how far it is and whether a change is proposed. */
function briefly(p: Project, view: RequirementView) {
  return {
    key: requirementKey(p, view),
    title: view.record.title,
    status: view.status,
    ...(view.record.pending ? { changeProposed: true } : {}),
    ...(view.record.state === "proposed" ? inCloud(p, view) : {}),
  };
}
/** That its words were written in the cloud, and the owner hasn't answered them yet (B106). */
const inCloud = (p: Project, { proposal }: RequirementView) =>
  proposal && isFromCloud(p, proposal.revision) ? { cloud: true } : {};
/** The owner's last check of the text as it is: met or not, and which criteria weren't. */
function lastCheck({ checked, failed }: RequirementView) {
  if (!checked && !failed) return undefined;
  return { met: !failed, ...(failed?.unmet.length ? { unmet: failed.unmet } : {}) };
}
/** One an agent has just proposed, or proposed a change to, which nothing comes of until the owner answers. */
export function proposedReply(p: Project, view: RequirementView) {
  return { ...briefly(p, view), ...waits };
}
/** How much of the work that counts is done. */
function amount({ work }: RequirementView, items: ReadonlyMap<string, Item>) {
  return { done: work.filter((id) => items.get(id)?.stage === "Done").length, of: work.length };
}
/** Hub's own key as well, for one that goes by the owner's ID. */
const both = (p: Project, view: RequirementView) =>
  view.record.ref ? { hubKey: hubKey(p, view) } : {};
/** A requirement in a list, with none of its text: any grant for the project reads it. */
function row(p: Project, view: RequirementView, items: ReadonlyMap<string, Item>) {
  return {
    ...briefly(p, view),
    ...both(p, view),
    for: view.record.for,
    criteria: view.record.criteria.length,
    ...amount(view, items),
  };
}
const page = 25;
/** The project's requirements, 25 at a time, in the order written, those put aside last. */
export function requirementList(p: Project, offset: number) {
  const { items } = workspace(p);
  const aside = ({ status }: RequirementView) => status === "deferred" || status === "dropped";
  const views = [...requirements(p).values()].filter(({ record }) => !putAway(p).has(record.id));
  const ordered = [...views.filter((v) => !aside(v)), ...views.filter(aside)];
  const rows = ordered.slice(offset, offset + page).map((view) => row(p, view, items));
  return {
    title: p.title,
    total: ordered.length,
    requirements: rows,
    next: offset + rows.length < ordered.length ? offset + rows.length : null,
  };
}

/**
 * What a proposed change would do to the text as it is now, part by part: what
 * accepting it writes, so nothing the owner has changed or taken out since.
 */
function changes(view: RequirementView, epic: (id: string | null) => string | null) {
  const { record } = view;
  const next = withChange(view);
  const differs = <T>(now: T, proposed: T) => (now === proposed ? undefined : { now, proposed });
  const texts = new Map(next.criteria.map((c) => [c.n, c.text]));
  const criteria = [
    ...record.criteria.flatMap(({ n, text }) =>
      texts.get(n) === text ? [] : [{ n, now: text, proposed: texts.get(n) ?? null }],
    ),
    // A new one gets its number when the owner accepts it.
    ...next.criteria
      .filter(({ n }) => !record.criteria.some((c) => c.n === n))
      .map(({ text }) => ({ proposed: text })),
  ];
  const parts = {
    title: differs(record.title, next.title),
    statement: differs(record.statement ?? null, next.statement ?? null),
    criteria: criteria.length ? criteria : undefined,
    for: differs(record.for, next.for),
    capability: differs(epic(record.capability), epic(next.capability)),
  };
  return Object.fromEntries(Object.entries(parts).filter(([, part]) => part !== undefined));
}
const linkedShown = 50;
/** One requirement in full: its text, its work, the owner's last check of it and what is proposed. */
export function wholeRequirement(p: Project, view: RequirementView) {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const key = (id: string) => keys.get(id) ?? id.slice(0, 8);
  const { record, checked, failed, proposal, work, others, reopened } = view;
  const epic = record.capability ? items.get(record.capability) : undefined;
  const linked = [...work, ...others];
  const last = checked ?? failed;
  const entry = last && p.history.find((e) => e.revision === last.revision)?.work;
  const note = entry?.type === "requirement" ? entry.note : undefined;
  const answer = proposal
    ? undefined
    : p.history
        .filter(
          ({ work }) =>
            work?.type === "requirement" &&
            work.requirement.id === record.id &&
            work.act === "settle",
        )
        .at(-1);
  return {
    ...briefly(p, view),
    ...both(p, view),
    for: record.for,
    ...(record.statement ? { statement: record.statement } : {}),
    criteria: record.criteria,
    ...(epic ? { capability: { key: key(epic.id), title: epic.title } } : {}),
    ...amount(view, items),
    work: linked.slice(0, linkedShown).map((id, i) => ({
      key: key(id),
      title: items.get(id)?.title ?? null,
      stage: items.get(id)?.stage ?? null,
      // An open or dismissed finding, or an agent's task.
      ...(i < work.length ? {} : { counts: false }),
    })),
    ...(linked.length > linkedShown ? { moreWork: linked.length - linkedShown } : {}),
    ...(last
      ? {
          lastCheck: {
            ...lastCheck(view),
            at: last.at,
            ...(note ? { note } : {}),
          },
        }
      : {}),
    // What the owner answered last to a suggestion, with why if they said so (B231).
    ...(answer?.work?.type === "requirement" && answer.work.note
      ? { answer: { at: answer.at, note: answer.work.note } }
      : {}),
    // Work that has left Done since the check, which is why it reads verified no longer.
    ...(reopened.length ? { reopened: reopened.map(key) } : {}),
    ...(proposal
      ? {
          proposal: {
            by: proposal.by,
            ...inCloud(p, view),
            at: proposal.at,
            why: proposal.why,
            ...(record.pending
              ? { changes: changes(view, (id) => (id === null ? null : key(id))) }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * The owner's answers to what this agent suggested for a project's requirements, once for each
 * session that was there before the answer (B231). `waiting` has what waited when it was last heard
 * from, of every project, and is brought up to date.
 */
export function suggestedNews(p: Project, name: string, waiting: Set<string>) {
  const mark = (id: string, revision: number) => `${p.id} ${id} ${revision}`;
  const views = [...requirements(p).values()];
  const now = new Set(
    views.flatMap(({ record, proposal }) =>
      proposal?.by === name ? [mark(record.id, proposal.revision)] : [],
    ),
  );
  const over = [...waiting].filter((one) => one.startsWith(`${p.id} `) && !now.has(one));
  for (const one of over) waiting.delete(one);
  for (const one of now) waiting.add(one);
  const answers = over.flatMap((one) => {
    const [, id = "", asked = ""] = one.split(" ");
    const view = requirements(p).get(id);
    let before: Requirement | undefined;
    for (const { revision, work } of view ? p.history : []) {
      if (work?.type !== "requirement" || work.requirement.id !== id) continue;
      const { requirement: is, note } = work;
      // What the owner writes while it waits is no answer, unless they drop the whole requirement.
      const waits = is.state === "proposed" || is.pending?.revision === Number(asked);
      if (revision > Number(asked) && !waits && view && before) {
        const same = before.state === is.state && factsOf(before) === factsOf(is);
        const state = is.state === "accepted" ? (same ? "kept" : "accepted") : is.state;
        const at = { requirement: requirementKey(p, view), title: is.title };
        return [{ ...at, state, ...(note ? { note } : {}) }];
      }
      before = is;
    }
    return [];
  });
  if (!answers.length) return undefined;
  const says = `The owner has answered ${answers.length === 1 ? "a suggestion" : `${answers.length} suggestions`} of yours for the requirements. kept means that the text stays as it was, and note is why, if they said so. You may suggest something better.`;
  return { says, answers };
}

/** Characters of requirement text in one `inspect`. */
export const inspectText = 16_000;
/** The revision of the last claim on an item by an agent of this name, or by anyone if it made none. */
function lastClaim(p: Project, id: string, agent: string) {
  const claims = p.history.filter(({ work: w }) => w?.type === "claim" && w.item.id === id);
  return (claims.filter((e) => e.agent === agent).at(-1) ?? claims.at(-1))?.revision;
}
/**
 * The requirements an item serves, with what the agent on it builds to. A
 * requirement whose text would take the reply past `inspectText` comes without
 * any, marked `cut`: part of a list of criteria would read like all of it.
 * `changed` says the text has moved since the agent claimed the work.
 */
export function servedBy(p: Project, item: Item, agent: string) {
  const claimed = lastClaim(p, item.id, agent);
  let room = inspectText;
  const rows = (item.cites ?? []).flatMap((id) => {
    const view = requirements(p).get(id);
    if (!view) return [];
    const { statement, criteria, for: who } = view.record;
    const size = criteria.reduce((sum, c) => sum + c.text.length, statement?.length ?? 0);
    const fits = size <= room;
    if (fits) room -= size;
    const check = lastCheck(view);
    return [
      {
        ...briefly(p, view),
        for: who,
        ...(claimed !== undefined && view.wording > claimed ? { changed: true } : {}),
        ...(check ? { lastCheck: check } : {}),
        ...(fits ? { ...(statement ? { statement } : {}), criteria } : { cut: true }),
      },
    ];
  });
  return rows.length ? { requirements: rows } : {};
}

/**
 * What the owner said wasn't met when a check of whole requirements sent work
 * back at this revision, and the owner's note, which says why. A criterion the
 * owner has taken out since is asked for no more. Nothing for any other return:
 * its note is read as before.
 */
export function unmetAt(p: Project, revision: number) {
  const back = p.history.find((e) => e.revision === revision)?.work;
  if (back?.type !== "return") return {};
  const sent = new Set(back.resolve?.map((r) => r.id));
  const unmet = p.history.flatMap(({ work: w }) => {
    if (w?.type !== "requirement" || w.act !== "fail") return [];
    if (!w.check?.requests.some((id) => sent.has(id))) return [];
    const view = requirements(p).get(w.requirement.id);
    if (!view) return [];
    const criteria = w.check.unmet?.filter((n) => view.record.criteria.some((c) => c.n === n));
    if (criteria?.length === 0) return [];
    return [{ requirement: requirementKey(p, view), ...(criteria ? { criteria } : {}) }];
  });
  return unmet.length ? { unmet, ...(back.note ? brief(back.note) : {}) } : {};
}
export type Unmet = ReturnType<typeof unmetAt>;

/** What a review reported on criteria, by key. Up to 80, with 500 characters of evidence each. */
export function reported(p: Project, criteria: readonly CriterionReport[]) {
  return criteria.map(({ requirement: id, ...said }) => {
    const view = requirements(p).get(id);
    return { requirement: view ? requirementKey(p, view) : null, ...said };
  });
}

const count = (n: number) => n.toLocaleString("en-US");
const size = (text: string | null | undefined) => text?.trim().length ?? 0;
/** Says that something is too long, how long it may be and how long it is. */
const tooLong = (what: string, text: string | null | undefined, max: number) =>
  size(text) > max
    ? `${what} has at most ${count(max)} characters, and this one has ${count(size(text))}.`
    : undefined;
const blank = "Text for the owner has to show something.";
type Issues = { issues: { message: string; path: PropertyKey[] }[] };
/** The reason text itself is refused, once its length is right: hidden characters, or nothing to see. */
function textWords({ issues }: Issues) {
  if (issues.some((i) => i.message === hiddenText)) return hiddenText;
  if (issues.some((i) => i.path.at(-1) === "title"))
    return "A title is one line that shows something.";
  return blank;
}
/** What an agent proposes, before its limits are checked. */
type Proposed = {
  title?: string | undefined;
  statement?: string | null | undefined;
  criteria?: { n?: number | undefined; text?: string | undefined }[] | undefined;
};
/**
 * Why a proposal can't be taken: which limit it breaks and what the number is,
 * never a bare `invalid`. The contract has the limits and the last word.
 */
export function proposalWords(of: string | undefined, fields: Proposed, why: string) {
  const { title, statement, criteria = [] } = fields;
  // Before anything looks at them one by one.
  if (criteria.length > requirementLimits.criteria)
    return `A requirement has at most ${requirementLimits.criteria} criteria, and this list has ${count(criteria.length)}.`;
  const { criteria: most, criterion } = proposalLimits;
  const written = criteria.filter((c) => c.text !== undefined);
  const long = criteria.findIndex((c) => size(c.text) > criterion);
  const twice = criteria.find((c, i) => c.n && criteria.findIndex((o) => o.n === c.n) < i);
  if (written.length > most)
    return `A proposal writes or rewrites at most ${most} criteria, and this one has ${written.length}. Name the ones that stay by their number alone.`;
  if (long >= 0)
    return `A proposed criterion has at most ${criterion} characters, and number ${long + 1} in your list has ${count(size(criteria[long]?.text))}.`;
  if (criteria.some((c) => c.n === undefined && c.text === undefined))
    return "A criterion needs its text, or its number if it stays as it is.";
  if (twice) return `Criterion ${twice.n} is in the list twice.`;
  if (!of && title === undefined)
    return "A new requirement needs a title. To change one, name it in of.";
  const words =
    tooLong("A title", title, requirementText.title) ??
    tooLong("A proposed statement", statement, proposalLimits.statement) ??
    tooLong("The why", why, requirementText.why);
  if (words) return words;
  const { error } = proposeAction.safeParse({ type: "propose", of, fields, why });
  return error && textWords(error);
}
/** Why a review's report on criteria can't be taken, as for a proposal. Its requirements are found by now. */
export function reportWords(p: Project, criteria: readonly CriterionReport[]) {
  const name = ({ requirement, criterion }: CriterionReport) => {
    const view = requirements(p).get(requirement);
    return `riterion ${criterion} of ${view ? requirementKey(p, view) : requirement}`;
  };
  const max = textLimits.criterion;
  const long = criteria.find((c) => size(c.evidence) > max);
  if (long)
    return `Evidence for one criterion has at most ${max} characters, and that for c${name(long)} has ${count(size(long.evidence))}.`;
  const seen = new Set<string>();
  for (const one of criteria) {
    if (seen.has(name(one))) return `C${name(one)} is in the list twice.`;
    seen.add(name(one));
  }
  const { error } = verifyFields.shape.criteria.safeParse(criteria);
  return error && textWords(error);
}
/** The same for how many there are, before any is looked up. */
export const reportsWords = (n: number) =>
  n > requestLimits.criteria
    ? `A review reports on at most ${requestLimits.criteria} criteria, and this one names ${count(n)}.`
    : undefined;
