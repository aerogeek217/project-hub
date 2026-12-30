import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { type Check, checksOf, checkText, requestRowId, sentBy } from "./checks";
import { holdWords, waiting } from "./focus";
import { itemKeys } from "./keys";
import { plainWords } from "./plainWords";
import { isPlan } from "./plans";
import { listed, quoted, type Request, requests } from "./requests";
import { requirementKey } from "./requirements";
import { isTop } from "./rollup";
import { agentTasks, perProject } from "./tiers";
import type { WaitsOn } from "./waits";
import { partsOf } from "./wholeCheck";
import { revisit, workspace } from "./work";

/** What the owner inbox lists besides held agent requests (ADR 0032). */
export type OwnerRow = {
  kind: "decide" | "verify" | "review" | "handoff" | "revisit";
  /** A request's row is the request's own; every other row is its item's or project's. */
  id: string;
  project: Project;
  /** The question, else the title of the requirement a check is about, of the item or of the project. */
  title: string;
  item?: Item;
  key?: string;
  /** The open request a Decide or Verify row stands for (B60): the oldest, when a check covers several. */
  request?: Request;
  /** The question holds its item, so nobody goes on with that until it is answered (B60). */
  blocks?: true;
  /** The whole of what a Verify row asks: every piece it covers, with the requirements they finish (B62). */
  check?: Check;
  /** The requirement a piece counts toward while others are still to come (B62). */
  part?: string;
  /** Who asked: the worker who sent a review or handed work over. */
  requester: string | null;
  since: string | null;
  /** One line of consequence or context. */
  line: string;
  /** Why work in Review is the owner's by now, as `ownersNow` has it, once `ownersOnce` put that here (B138). */
  waits?: WaitsOn;
};

/**
 * History entries that change nobody's turn: notes, files, a hold, that a wait is over, a released
 * reservation, a question and its answer, the owner's mark, a link to a
 * requirement, and a change to a retest or to what an item writes. A handoff or
 * review stays the last word on who an item waits on (B60, B62, B70, B72, B75).
 */
const aside: ReadonlySet<string> = new Set([
  "comment",
  "attach",
  "hold",
  "unhold",
  "endWait",
  "unreserve",
  "ownerCheck",
  "ask",
  "answer",
  "keep",
  "retest",
  "writes",
  "assign",
  "cite",
]);

/** What happened last to each item, and who had it. */
const lastOf = perProject((p) => {
  const last = new Map<string, { type: string; at: string; note?: string; from: string | null }>();
  const workers = new Map<string, string | null>();
  for (const h of p.history) {
    const w = h.work;
    if (!w || !("item" in w)) continue;
    const before = workers.get(w.item.id) ?? null;
    workers.set(w.item.id, w.item.worker?.name ?? null);
    if (aside.has(w.type)) continue;
    last.set(w.item.id, {
      type: w.type,
      at: h.at,
      note: "note" in w && typeof w.note === "string" ? w.note : undefined,
      from: w.type === "handoff" ? before : (w.item.worker?.name ?? null),
    });
  }
  return last;
});
/** Whether some open work was handed to whoever has it, who hasn't gone on with it yet. */
export const handedOver = (p: Project, { id }: Item) => lastOf(p).get(id)?.type === "handoff";

/**
 * What waits on the owner, oldest first within each kind. Every open question
 * comes first, those that stop work before the rest, whatever became of the
 * item it is on: nothing else can settle it (B60). Then the open Verifies, with
 * one row for all the pieces that finish a requirement, named for it (B62). Then
 * reviews with no request, as from before B60, open work handed to a person, and
 * projects whose revisit is due or overdue.
 *
 * An agent's open Review waits for that agent and is left out: `ownersNow` has those
 * that are the owner's by now (B89). A Verify leaves while
 * its work is held, since a held item can't be accepted, but only when the hold
 * shows elsewhere: as its question's own row, or On hold in Issues, which lists
 * top-level work. Otherwise it stays and says it is on hold, so no
 * hold, an agent's included, hides a check (B60). A review without a request
 * waits on the owner when its reviewer is a person or nobody, and not while held
 * (B58, B70). A review sent back with `return` is in Doing and closed with
 * `close` is Done, so neither waits (B73). An agent task never waits for the
 * owner's review, but one handed to a person still asks a human (B59).
 */
export function ownerRows(projects: Project[], now: Date): OwnerRow[] {
  const decides: OwnerRow[] = [];
  const verifies: OwnerRow[] = [];
  const reviews: OwnerRow[] = [];
  const handoffs: OwnerRow[] = [];
  for (const p of projects) {
    const keys = itemKeys(p);
    const last = lastOf(p);
    const { items } = workspace(p);
    const agent = agentTasks(p);
    const open = [...requests(p).values()].filter((r) => !r.resolution);
    const asked = new Set(open.filter((r) => r.kind === "decide").map((r) => r.id));
    const checked = new Set<string>();
    for (const request of open) {
      const item = items.get(request.on);
      if (!item) continue;
      const base = {
        id: requestRowId(p, request.id),
        project: p,
        item,
        key: keys.get(item.id),
        request,
        since: request.at,
      };
      const question = request.raise.decide?.question;
      if (question !== undefined) {
        const blocks = item.heldFor === request.id;
        decides.push({
          ...base,
          kind: "decide",
          title: question,
          requester: request.by.agent ?? null,
          line: `${isPlan(request) ? "Plan for" : blocks ? "Blocks" : "About"} ${quoted(item.title)}`,
          ...(blocks ? { blocks } : {}),
        });
      }
    }
    for (const check of checksOf(p)) {
      const pieces = check.requests.flatMap((request) => items.get(request.on) ?? []);
      const [request] = check.requests;
      const [item] = pieces;
      const [first, ...more] = check.requirements;
      if (!request || !item || item.stage === "Done") continue;
      for (const piece of pieces) checked.add(piece.id);
      // Held, and said so elsewhere: by its question's row above, or in Issues.
      if (item.hold && (item.heldFor ? asked.has(item.heldFor) : isTop(item, items, agent)))
        continue;
      const [part] = first ? [] : partsOf(p, check);
      const keyed = check.requirements.filter((view) => p.key || view.record.ref);
      verifies.push({
        id: requestRowId(p, request.id),
        project: p,
        item,
        request,
        check,
        since: request.at,
        kind: "verify",
        ...(first
          ? {
              title: `${first.record.title}${more.length ? ` and ${more.length} more` : ""}`,
              ...(keyed.length ? { key: listed(keyed.map((v) => requirementKey(p, v))) } : {}),
            }
          : { title: item.title, key: keys.get(item.id) }),
        requester: listed([...new Set(check.requests.flatMap((r) => sentBy(p, r) ?? []))]) || null,
        ...(part ? { part: part.brief } : {}),
        line: item.hold
          ? `${holdWords}: ${firstLine(item.hold)}`
          : pieces.length > 1
            ? `${pieces.length} pieces: ${listed(pieces.map((piece) => quoted(piece.title)))}`
            : firstLine(checkText(p, request).changed) || `Review ${quoted(item.title)}`,
      });
    }
    for (const item of items.values()) {
      // Held work waits on nobody until the hold is lifted (B70). Its Verify is above.
      if (item.suggestion === "dismissed" || item.stage === "Done" || item.hold) continue;
      if (checked.has(item.id)) continue;
      const event = last.get(item.id);
      const base = {
        id: `${p.id}:${item.id}`,
        project: p,
        title: item.title,
        item,
        key: keys.get(item.id),
        since: event?.at ?? null,
      };
      if (waiting(item) && !agent.has(item.id))
        reviews.push({
          ...base,
          kind: "review",
          requester: item.worker?.name ?? null,
          line:
            firstLine(event?.type === "review" ? event.note : "") || `Review ${quoted(item.title)}`,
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
  const revisits: OwnerRow[] = revisit(projects, now).map((r) => ({
    kind: "revisit",
    id: r.project.id,
    project: r.project,
    title: r.project.title,
    requester: null,
    since: r.project.revisitDate,
    line:
      firstLine(r.project.nextAction) ||
      firstLine(r.project.resumeConditions) ||
      (r.today ? "Due today" : "Overdue"),
  }));
  const oldest = (a: OwnerRow, b: OwnerRow) => (a.since ?? "").localeCompare(b.since ?? "");
  return [
    ...decides.sort((a, b) => Number(!!b.blocks) - Number(!!a.blocks) || oldest(a, b)),
    ...verifies.sort(oldest),
    ...reviews.sort(oldest),
    ...handoffs.sort(oldest),
    ...revisits,
  ];
}

function firstLine(text?: string) {
  return plainWords((text ?? "").split(/\r?\n/, 1)[0] ?? "")
    .trim()
    .slice(0, 200);
}
