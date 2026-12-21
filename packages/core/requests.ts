import type { Project } from "../contracts";
import type { Concern, Raise, RequestKind, Resolution } from "../contracts/requests";
import { requestLimits } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { perProject } from "./tiers";

/**
 * Typed requests (ADR 0044, B60), derived from the work history: a `raise` on
 * an item event opens a request and a `resolve` on a later one settles it.
 * Nothing is stored apart from the history. Pure, and free of work.ts, which
 * applies these rules inside its writes.
 */

/** Who wrote a history entry (B47, B55). */
export type Author = { actor: "Owner" | "Migration" | "Agent"; agent?: string; session?: string };
/** A settled request: the resolution, the entry that settled it, and the owner's note. */
export type Settled = Resolution & {
  revision: number;
  at: string;
  by: Author;
  note?: string;
  /** Closed by the entry's agent, not checked by the owner (decision 2). */
  unchecked?: true;
};
export type Request = {
  id: string;
  kind: RequestKind;
  /** The item it is on. */
  on: string;
  /** The agent a Review waits on, or null for the owner. */
  for: Raise["for"];
  raise: Raise;
  /** The entry that raised it: its type, such as `review`, revision, time and author. */
  via: string;
  revision: number;
  at: string;
  by: Author;
  /** The raising entry's note: what a review delivered, or why a Review was asked. */
  note?: string;
  /** The Review whose approval opened this Verify. */
  from?: string;
  resolution?: Settled;
};

const author = (e: Author): Author => ({
  actor: e.actor,
  ...(e.agent ? { agent: e.agent } : {}),
  ...(e.session ? { session: e.session } : {}),
});

/** Every request in a project by ID, in the order raised. Cached per project. */
export const requests = perProject((p): ReadonlyMap<string, Request> => {
  const out = new Map<string, Request>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w)) continue;
    if (w.raise)
      out.set(w.raise.id, {
        id: w.raise.id,
        kind: w.raise.kind,
        on: w.item.id,
        for: w.raise.for,
        raise: w.raise,
        via: w.type,
        revision: entry.revision,
        at: entry.at,
        by: author(entry),
        ...(w.note ? { note: w.note } : {}),
      });
    for (const r of w.resolve ?? []) {
      const request = out.get(r.id);
      if (!request) continue;
      request.resolution = {
        ...r,
        revision: entry.revision,
        at: entry.at,
        by: author(entry),
        ...(w.note && r.outcome !== "ended" ? { note: w.note } : {}),
        ...(w.unchecked ? { unchecked: true as const } : {}),
      };
      const next = r.next ? out.get(r.next) : undefined;
      if (next) next.from = r.id;
    }
  }
  return out;
});

/** The open requests on an item, oldest first. */
export function openOn(p: Project, item: Item | string) {
  const id = typeof item === "string" ? item : item.id;
  return [...requests(p).values()].filter((r) => r.on === id && !r.resolution);
}
/** A Verify or a Review: a check on work in Review, as against a question. */
export const isCheck = (r: Request) => r.kind !== "decide";

/** The grant in a claim holder, `<grant>/<session>`, or the whole holder (ADR 0043). */
export function grantOf(client: string) {
  return client.split("/")[0] ?? client;
}

/** The hold a blocking Decide puts on the work: its question (B70). */
export function heldWords(question: string) {
  return `Waiting for your decision: ${question}`;
}

/**
 * Whether one more open request of this kind would pass a limit: the
 * project's, the agent's Decides, or the item's Decides or Reviews.
 */
export function crowded(p: Project, kind: "decide" | "review", agent: string, on: string) {
  const open = [...requests(p).values()].filter((r) => !r.resolution);
  const count = (f: (r: Request) => boolean) => open.filter(f).length;
  if (open.length >= requestLimits.open) return true;
  if (kind === "review")
    return count((r) => r.kind === "review" && r.on === on) >= requestLimits.reviewsPerItem;
  return (
    count((r) => r.kind === "decide" && r.by.agent === agent) >= requestLimits.decidesPerAgent ||
    count((r) => r.kind === "decide" && r.on === on) >= requestLimits.decidesPerItem
  );
}

/**
 * Who did an item's work, by name and by grant: whoever sent it to review last,
 * holds its claim or held it last, and its worker. The worker never grades its
 * own work.
 */
export function workedBy(p: Project, item: Item) {
  const names = new Set<string>();
  const grants = new Set<string>();
  let review: { agent?: string; grant?: string } | undefined;
  let claim: { agent?: string; grant?: string } | undefined;
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w) || w.item.id !== item.id) continue;
    const held = w.item.lease ? grantOf(w.item.lease.client) : undefined;
    if (w.type === "review") review = { agent: entry.agent, grant: w.raise?.grant ?? held };
    if (w.type === "claim") claim = { agent: entry.agent, grant: held };
  }
  for (const one of [review, claim]) {
    if (one?.agent) names.add(one.agent);
    if (one?.grant) grants.add(one.grant);
  }
  if (item.worker) names.add(item.worker.name);
  if (item.lease) grants.add(grantOf(item.lease.client));
  return { names, grants };
}

/**
 * Whether an agent may settle a Review: only the agent it names, and never the
 * one that raised it or did the work, by grant or by name.
 */
export function mayReview(p: Project, r: Request, item: Item, agent: string, client: string) {
  if (r.kind !== "review" || r.for?.name !== agent) return false;
  const grant = grantOf(client);
  if (r.raise.grant === grant || r.by.agent === agent) return false;
  const did = workedBy(p, item);
  return !did.names.has(agent) && !did.grants.has(grant);
}

/** The agents that filed an item: its create entry's agent, and an agent it names as creator. */
function filedBy(p: Project, id: string) {
  const names = new Set<string>();
  for (const entry of p.history) {
    const w = entry.work;
    if (w?.type !== "create" || w.item.id !== id) continue;
    if (entry.agent) names.add(entry.agent);
    if (w.item.creator?.kind === "Agent") names.add(w.item.creator.name);
  }
  return names;
}

/**
 * The review that delivered what is in Review now: the latest request a
 * `review` raised on the item since it last moved into Review. None when it
 * was moved there by hand and nobody has reviewed it since, so an approval
 * never hands the owner an earlier round's build or worker (B60).
 */
export function deliveredNow(p: Project, id: string) {
  let since: number | undefined;
  let stage: Item["stage"] | undefined;
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w) || w.item.id !== id) continue;
    if (w.item.stage === "Review" && stage !== "Review") since = entry.revision;
    stage = w.item.stage;
  }
  if (since === undefined || stage !== "Review") return undefined;
  const from = since;
  return [...requests(p).values()]
    .filter((r) => r.on === id && r.via === "review" && r.revision >= from)
    .at(-1);
}

/** What the latest review of an item reported. */
export function concernsOf(p: Project, id: string): Concern[] {
  for (let i = p.history.length - 1; i >= 0; i--) {
    const w = p.history[i]?.work;
    if (w && "item" in w && w.item.id === id && w.type === "review") return w.concerns ?? [];
  }
  return [];
}
const concernWords: Record<Concern, string> = {
  "failed-tests": "failed tests",
  "skipped-tests": "skipped tests",
  security: "a security-sensitive change",
  overrun: "a large overrun",
  requirement: "a requirement change",
};
function listed(words: string[]) {
  return words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/**
 * Decision 2 of B60 (ADR 0044, "B60 notes"): may an agent close the owner's
 * work before the owner has checked it? On its own judgment, yes, unless the
 * owner marked the item to check it themselves, the agent did the work, or the
 * latest review reported a concern. The owner's mark is the only hard
 * guarantee: concerns are the agent's own report. Covers every agent write
 * that takes the owner's work to Done, whatever its stage. A close it allows
 * is recorded as not checked by the owner.
 */
export function agentMayClose(
  p: Project,
  item: Item,
  agent: string,
  client: string,
): { ok: true } | { ok: false; why: string } {
  if (item.ownerCheck) return { ok: false, why: "The owner wants to check this item themselves." };
  const did = workedBy(p, item);
  if (did.names.has(agent) || did.grants.has(grantOf(client)))
    return { ok: false, why: "Work can't be closed by the agent that did it." };
  // An agent can't file work and close it with nobody else having worked on it. Once
  // another agent has done it, the agent that filed it may close it, as a coordinator does.
  if (filedBy(p, item.id).has(agent) && !did.names.size && !did.grants.size)
    return {
      ok: false,
      why: "Work can't be closed by the agent that filed it until another agent has worked on it.",
    };
  const concerns = concernsOf(p, item.id);
  if (concerns.length)
    return {
      ok: false,
      why: `This review reported ${listed(concerns.map((c) => concernWords[c]))}, so the owner checks it.`,
    };
  return { ok: true };
}
/** How a close that `agentMayClose` allowed reads to the owner. */
export function uncheckedWords(agent: string) {
  return `Closed by ${agent}, not checked by the owner`;
}
/** Why an agent can't close work while a Review is open on it (B60). */
export function reviewsOpenWords(names: string[]) {
  return names.length === 1
    ? `A review by ${names[0]} is still open.`
    : `Reviews by ${listed(names)} are still open.`;
}

/**
 * Agent text, quoted line by line, so it reads as theirs inside Hub's own
 * words. Every line break is one, so a `\r` can't end the quote, and no line
 * can define a link that Hub's or the owner's words would then show (B60).
 */
function quote(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replaceAll("]:", "\\]:")
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
}
/**
 * Text set inside Hub's own line, such as an agent's name or an item's title:
 * on one line, with the characters Markdown formats by escaped, so it reads
 * as written (B60).
 */
function plain(text: string) {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_~[\]<>]/g, "\\$&");
}

/**
 * The body of the Decision document an answer writes: the question, what the
 * owner chose with its case for and against, the owner's reason, what the
 * agent recommended, what would have happened by default, who asked and on
 * which item. Within the document limit for every request the contract allows.
 */
export function decisionBody(
  r: Request,
  on: { key: string; title: string },
  choice: number | undefined,
  note: string | undefined,
) {
  const d = r.raise.decide;
  if (!d) throw Error("Not a Decide");
  const asker = r.by.agent ? `${plain(r.by.agent)} (agent)` : "The owner";
  const picked = choice === undefined ? undefined : d.options[choice];
  const recommended = d.recommend === undefined ? undefined : d.options[d.recommend];
  const parts = ["Question", quote(d.question)];
  if (picked) {
    parts.push("", "Decision", quote(picked.title));
    if (picked.for) parts.push("", "For", quote(picked.for));
    if (picked.against) parts.push("", "Against", quote(picked.against));
    if (picked.effort) parts.push("", "Effort", quote(picked.effort));
    if (note) parts.push("", "The owner's reason", note);
  } else parts.push("", "The owner's answer", note ?? "");
  parts.push(
    "",
    recommended
      ? `Recommended by ${asker}\n${quote(recommended.title)}`
      : `${asker} recommended no option.`,
    "",
    "If unanswered",
    quote(d.fallback),
    "",
    `Asked by ${asker} on ${on.key}, ${plain(on.title)}.`,
  );
  return parts.join("\n");
}
