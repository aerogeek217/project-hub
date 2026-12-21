import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { waiting } from "./focus";
import { itemKeys } from "./keys";
import { agentTasks } from "./tiers";
import { revisit, workspace } from "./work";

/** What the owner inbox lists besides held agent requests (ADR 0032). */
export type OwnerRow = {
  kind: "review" | "handoff" | "revisit";
  id: string;
  project: Project;
  item?: Item;
  key?: string;
  /** Who asked: the worker who sent a review or handed work over. */
  requester: string | null;
  since: string | null;
  /** One line of consequence or context. */
  line: string;
};

/**
 * Reviews waiting on a person, open work handed to a person, and projects whose
 * revisit is due or overdue, oldest first within each kind. A review with no
 * reviewer waits on the owner; one an agent reviews, such as a coordinator, waits
 * on nobody and is left out, as is one the owner holds (B70). A review sent back
 * with `return` is in Doing and closed with `close` is Done, so neither waits (B73).
 * An agent task never waits for the owner's review, but one handed to a person
 * still asks a human (B59).
 */
export function ownerRows(projects: Project[], now: Date): OwnerRow[] {
  const reviews: OwnerRow[] = [];
  const handoffs: OwnerRow[] = [];
  for (const p of projects) {
    const keys = itemKeys(p);
    const last = new Map<
      string,
      { type: string; at: string; note?: string; from: string | null }
    >();
    const workers = new Map<string, string | null>();
    for (const h of p.history) {
      const w = h.work;
      if (!w || !("item" in w)) continue;
      const before = workers.get(w.item.id) ?? null;
      workers.set(w.item.id, w.item.worker?.name ?? null);
      // Notes, files, the owner's hold and a released reservation change nobody's turn:
      // a handoff or review stays the last word on who an item waits on (B70, B72).
      if (
        w.type === "comment" ||
        w.type === "attach" ||
        w.type === "hold" ||
        w.type === "unhold" ||
        w.type === "unreserve"
      )
        continue;
      last.set(w.item.id, {
        type: w.type,
        at: h.at,
        note: "note" in w && typeof w.note === "string" ? w.note : undefined,
        from: w.type === "handoff" ? before : (w.item.worker?.name ?? null),
      });
    }
    const { items } = workspace(p);
    const agent = agentTasks(p);
    for (const item of items.values()) {
      // Held work waits on nobody until the owner lifts the hold (B70).
      if (item.suggestion === "dismissed" || item.stage === "Done" || item.hold) continue;
      const event = last.get(item.id);
      const base = {
        id: `${p.id}:${item.id}`,
        project: p,
        item,
        key: keys.get(item.id),
        since: event?.at ?? null,
      };
      if (waiting(item) && !agent.has(item.id))
        reviews.push({
          ...base,
          kind: "review",
          requester: item.worker?.name ?? null,
          line: firstLine(event?.type === "review" ? event.note : "") || `Review ${item.title}`,
        });
      else if (event?.type === "handoff" && item.worker?.kind === "Human")
        handoffs.push({
          ...base,
          kind: "handoff",
          requester: event.from,
          line: firstLine(event.note) || `Handed to ${item.worker.name}`,
        });
    }
  }
  const revisits: OwnerRow[] = revisit(projects, now)
    .filter((r) => r.reason === "Overdue" || r.reason === "Today")
    .map((r) => ({
      kind: "revisit",
      id: r.project.id,
      project: r.project,
      requester: null,
      since: r.project.revisitDate,
      line:
        firstLine(r.project.nextAction) ||
        firstLine(r.project.resumeConditions) ||
        `${r.reason === "Today" ? "Due today" : "Overdue"}`,
    }));
  const oldest = (a: OwnerRow, b: OwnerRow) => (a.since ?? "").localeCompare(b.since ?? "");
  return [...reviews.sort(oldest), ...handoffs.sort(oldest), ...revisits];
}

function firstLine(text?: string) {
  return (text ?? "").split(/\r?\n/, 1)[0]?.trim().slice(0, 200) ?? "";
}
