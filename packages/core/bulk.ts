import type { Change, Project, Result } from "../contracts";
import { details } from "./index";

/**
 * One portfolio change from the board or a bulk selection (ADR 0031, B33).
 * Status and priority replace the value; category and tag add or remove one ID.
 */
export type Patch =
  | { field: "status" | "priority"; value: string }
  | { field: "category" | "tag"; op: "add" | "remove"; value: string };

const labelLimit = 32;

type Skip = { skip: "unchanged" | "limit" };
/** The project's fields with the patch applied, or why there is nothing to save. */
export function patchFields(p: Project, patch: Patch): Skip | { fields: Change["fields"] } {
  const { cover, ...rest } = details(p);
  const fields = { ...rest, ...(cover ? { cover } : {}) };
  if (!("op" in patch)) {
    if (fields[patch.field] === patch.value) return { skip: "unchanged" };
    return { fields: { ...fields, [patch.field]: patch.value } };
  }
  const key = patch.field === "category" ? "categories" : "tags";
  const list = fields[key];
  const has = list.some((v) => v.toLowerCase() === patch.value.toLowerCase());
  if (patch.op === "add") {
    if (has) return { skip: "unchanged" };
    if (list.length >= labelLimit) return { skip: "limit" };
    return { fields: { ...fields, [key]: [...list, patch.value] } };
  }
  if (!has) return { skip: "unchanged" };
  return {
    fields: { ...fields, [key]: list.filter((v) => v.toLowerCase() !== patch.value.toLowerCase()) },
  };
}

/** A change command against the revision the owner saw, so a later edit conflicts. */
export function changeFor(p: Project, patch: Patch, requestId: string): Skip | { change: Change } {
  const out = patchFields(p, patch);
  if ("skip" in out) return out;
  const change: Change = {
    version: 2,
    id: p.id,
    requestId,
    expectedRevision: p.revision,
    fields: out.fields,
  };
  return { change };
}

export type Outcome = {
  id: string;
  title: string;
  result: "saved" | "unchanged" | "limit" | "conflict" | "failed";
  project?: Project;
};

/**
 * Save a bulk change one project at a time. Each project keeps its own revision
 * check and its own result; one conflict or failure never stops the rest, and
 * nothing here suggests a folder move. Agents write all the time, so what was
 * refused for that goes on the `newest` state, unless the very status or
 * priority the owner replaces has changed by then (B141).
 */
export async function runBulk(
  projects: Project[],
  patch: Patch,
  save: (change: Change) => Promise<Result>,
  newest: (id: string) => Promise<Project | undefined>,
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const p of projects) {
    const base = { id: p.id, title: p.title };
    try {
      outcomes.push({ ...base, ...(await saveOne(p)) });
    } catch {
      outcomes.push({ ...base, result: "failed" });
    }
  }
  return outcomes;

  async function saveOne(seen: Project): Promise<Pick<Outcome, "result" | "project">> {
    let now = seen;
    for (let tries = 1; ; tries++) {
      const planned = changeFor(now, patch, crypto.randomUUID());
      if ("skip" in planned) return { result: planned.skip };
      const response = await save(planned.change);
      if (response.ok) return { result: "saved", project: response.project };
      if (response.reason !== "conflict") return { result: "failed" };
      const next = tries < 3 ? await newest(now.id) : undefined;
      const replaced = !("op" in patch) && next && next[patch.field] !== seen[patch.field];
      if (!next || next.revision === now.revision || replaced) return { result: "conflict" };
      now = next;
    }
  }
}

/** A one-line account of a bulk change for a status region. */
export function summarize(outcomes: Outcome[]) {
  const count = (r: Outcome["result"]) => outcomes.filter((o) => o.result === r).length;
  const parts = [
    `Saved ${count("saved")} of ${outcomes.length}.`,
    count("unchanged") && `${count("unchanged")} had this already.`,
    count("limit") && `${count("limit")} can't have more than 32.`,
    count("conflict") && `Somebody changed ${count("conflict")} in the meantime.`,
    count("failed") && `Hub couldn't save ${count("failed")}.`,
  ];
  return parts.filter(Boolean).join(" ");
}

export type Direction = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";
type Box = { x: number; y: number; width: number; height: number };
/**
 * The card a direction key moves to, by position on screen, so the same rule
 * serves a grid that wraps and a board of status columns. Left and Right fall
 * back to the previous or next card in reading order at the end of a row.
 */
export function nearest(boxes: Box[], from: number, direction: Direction): number {
  const here = boxes[from];
  if (!here) return from;
  const cx = (b: Box) => b.x + b.width / 2;
  const cy = (b: Box) => b.y + b.height / 2;
  const horizontal = direction === "ArrowLeft" || direction === "ArrowRight";
  const sign = direction === "ArrowRight" || direction === "ArrowDown" ? 1 : -1;
  let best = -1;
  let score = Number.POSITIVE_INFINITY;
  boxes.forEach((b, i) => {
    if (i === from) return;
    const along = horizontal ? cx(b) - cx(here) : cy(b) - cy(here);
    const across = horizontal ? cy(b) - cy(here) : cx(b) - cx(here);
    // Ahead in the direction, and overlapping the current row or column.
    const span = horizontal ? (here.height + b.height) / 2 : (here.width + b.width) / 2;
    if (along * sign <= 1 || Math.abs(across) >= span) return;
    const s = Math.abs(along) + 2 * Math.abs(across);
    if (s < score) {
      score = s;
      best = i;
    }
  });
  if (best >= 0) return best;
  if (horizontal) {
    const next = boxes[from + sign];
    // A board column continues downward; only a wrapping grid falls through.
    return next && Math.abs(cx(next) - cx(here)) >= here.width / 2 ? from + sign : from;
  }
  return from;
}
