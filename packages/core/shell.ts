import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { formatKey, itemNumbers, parseKey, prefixesOf } from "./keys";
import {
  findRequirement,
  hubKey,
  type RequirementStatus,
  type RequirementView,
  requirementKey,
  requirements,
} from "./requirements";
import { agentTasks, takenIn } from "./tiers";
import { workspace } from "./work";

/**
 * The owner's issues and subtasks that are not Done: the All work count (B58).
 * What waits in triage, is parked or was put away is not open work (B64), and
 * agent tasks never count, whatever Show agent work says (B59).
 */
export function openWork(p: Project) {
  const agent = agentTasks(p);
  let n = 0;
  for (const item of workspace(p).items.values())
    if (
      (item.kind === "Issue" || item.kind === "Subtask") &&
      takenIn(item) &&
      item.stage !== "Done" &&
      !agent.has(item.id)
    )
      n++;
  return n;
}

export type PaletteHit =
  | { kind: "project"; project: Project }
  | { kind: "item"; project: Project; item: Item; key: string };

const words = (value: string) => value.toLowerCase().split(/\s+/).filter(Boolean);
/** The start of a key as it is typed: "AI-", "AI-9". */
const keyStart = /^([A-Za-z][A-Za-z0-9]{0,5})-([0-9]{0,6})$/;
/** A bare item number: "90" or "#90". */
const bareNumber = /^#?([1-9][0-9]{0,5})$/;

/**
 * Projects and work items for the command palette (ADR 0031), in this order:
 * the item a whole key names, under the project's prefix or a retired one;
 * items with that number in every project when only a number is typed; items
 * whose key starts with what was typed, newest first for a bare prefix such
 * as "AI-" and in number order once digits follow; projects by title or key;
 * then items whose key and title hold every word, open work before Done and
 * newest first. Title and key search find agent tasks only when `agentWork`
 * shows them, and dismissed ideas not at all; a whole key always opens its
 * item (B59).
 */
export function paletteSearch(
  projects: Project[],
  query: string,
  limit = 8,
  o: { agentWork?: boolean } = {},
): PaletteHit[] {
  const terms = words(query);
  if (!terms.length) return [];
  const typed = query.trim();
  const upper = typed.toUpperCase();
  const whole = parseKey(typed);
  const start = keyStart.exec(typed);
  const startPrefix = start?.[1]?.toUpperCase();
  const startDigits = start?.[2] ?? "";
  const number = bareNumber.exec(typed)?.[1];
  type Ranked = { hit: PaletteHit; n: number; open: boolean };
  const exact: PaletteHit[] = [];
  const numbered: PaletteHit[] = [];
  const keyed: Ranked[] = [];
  const named: PaletteHit[] = [];
  const titled: Ranked[] = [];
  for (const project of projects) {
    const hay = `${project.title} ${project.key ?? ""}`.toLowerCase();
    if (terms.every((t) => hay.includes(t))) named.push({ kind: "project", project });
    const numbers = itemNumbers(project);
    const prefixes = prefixesOf(project);
    const wholeHere = whole && prefixes.includes(whole.prefix) ? whole.number : undefined;
    const startHere = startPrefix !== undefined && prefixes.includes(startPrefix);
    const hidden = o.agentWork ? null : agentTasks(project);
    for (const item of workspace(project).items.values()) {
      const n = numbers.get(item.id);
      const key = formatKey(project.key, n, item.id);
      const hit = { kind: "item" as const, project, item, key };
      if ((n !== undefined && n === wholeHere) || key.toUpperCase() === upper) {
        exact.push(hit);
        continue;
      }
      if (item.suggestion === "dismissed" || hidden?.has(item.id)) continue;
      const ranked = { hit, n: n ?? 0, open: item.stage !== "Done" };
      if (project.key && n !== undefined && String(n) === number) numbered.push(hit);
      else if (startHere && n !== undefined && String(n).startsWith(startDigits))
        keyed.push(ranked);
      else if (terms.every((t) => `${key} ${item.title}`.toLowerCase().includes(t)))
        titled.push(ranked);
    }
  }
  keyed.sort((a, b) => (startDigits ? a.n - b.n : b.n - a.n));
  titled.sort((a, b) => Number(b.open) - Number(a.open) || b.n - a.n);
  return [
    ...exact,
    ...numbered,
    ...keyed.map((k) => k.hit),
    ...named,
    ...titled.map((t) => t.hit),
  ].slice(0, limit);
}

export type NoteHit = { project: Project; id: string; title: string; kind: string };
/**
 * Hub's own notes, the Knowledge documents, for the palette (B66): from three
 * characters, every word in the title or kind, newest first within a project.
 */
export function noteSearch(projects: Project[], query: string, limit = 4): NoteHit[] {
  if (query.trim().length < 3) return [];
  const terms = words(query);
  const hits: NoteHit[] = [];
  for (const project of projects) {
    for (const doc of [...workspace(project).documents.values()].reverse()) {
      const hay = `${doc.title} ${doc.kind}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) continue;
      hits.push({ project, id: doc.id, title: doc.title, kind: doc.kind });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/** How far a requirement is, as agents read it in what Hub writes for them. */
export const statusWords: Record<RequirementStatus, string> = {
  proposed: "Proposed",
  accepted: "Accepted",
  inWork: "In work",
  delivered: "Delivered",
  verified: "Verified",
  deferred: "Deferred",
  dropped: "Dropped",
};
/** The same for the owner. */
const statusSaid: Record<RequirementStatus, string> = {
  proposed: "Suggested by an agent",
  accepted: "Not started yet",
  inWork: "Being worked on",
  delivered: "Built",
  verified: "Met",
  deferred: "Kept for later",
  dropped: "Dropped",
};
export type RequirementHit = {
  project: Project;
  id: string;
  key: string;
  title: string;
  /** How far it is, in a word. */
  text: string;
  /** What was typed is its key or its own ID. */
  exact?: true;
};
/**
 * Requirements for the palette (B62): the one a whole key or the owner's own ID
 * names, in every project, then those whose key, ID and title hold every word,
 * unfinished ones first. One the owner dropped is found by its key alone.
 */
export function requirementSearch(projects: Project[], query: string, limit = 4): RequirementHit[] {
  const terms = words(query);
  if (!terms.length) return [];
  const exact: RequirementHit[] = [];
  const open: RequirementHit[] = [];
  const rest: RequirementHit[] = [];
  for (const project of projects) {
    const named = findRequirement(project, query);
    const hit = (view: RequirementView): RequirementHit => ({
      project,
      id: view.record.id,
      key: requirementKey(project, view),
      title: view.record.title,
      text: statusSaid[view.status],
    });
    if (named) exact.push({ ...hit(named), exact: true });
    for (const view of requirements(project).values()) {
      if (view === named || view.record.state === "dropped") continue;
      const { ref = "", title } = view.record;
      const hay = `${hubKey(project, view)} ${ref} ${title}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) continue;
      const done = view.status === "verified" || view.status === "deferred";
      (done ? rest : open).push(hit(view));
    }
  }
  return [...exact, ...open, ...rest].slice(0, limit);
}
