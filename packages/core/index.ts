import { type Change, extended, type Project, type Snapshot, snapshot } from "../contracts";
import { session as sessionId } from "../contracts/clients";
import { plainName } from "../contracts/keys";
import { display, type Preferences } from "../contracts/preferences";
import type { Note } from "../contracts/work";
import { itemNumbers, prefixesOf } from "./keys";
import { SyncClosed } from "./syncing";
export interface Catalog {
  all(): unknown[];
}
/** The projects that were checked as they were read, so that a long history isn't checked again (B160). */
const read = new WeakSet<object>();
export function checked(p: Project): Project {
  read.add(p);
  return p;
}
export function list(catalog: Catalog): Snapshot {
  const projects = catalog.all();
  return projects.every((p) => read.has(p as object))
    ? { version: 2, projects: projects as Project[] }
    : snapshot.parse({ version: 2, projects });
}
export interface Facets {
  category?: string;
  tag?: string;
  priority?: string;
}
function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
export function indexPortfolio(projects: Project[], prefs?: Preferences) {
  const rows = projects.map((project) => ({
    project,
    text: fold(
      [
        project.title,
        prefs ? display(prefs.statuses, project.status) : project.status,
        prefs ? display(prefs.priorities, project.priority) : project.priority,
        project.brief,
        project.nextAction,
        project.resumeConditions,
        project.revisitDate,
        ...project.categories.map((id) => (prefs ? display(prefs.categories, id) : id)),
        ...project.tags.map((id) => (prefs ? display(prefs.tags, id) : id)),
        ...project.locations.map((r) => r.path),
        // Full issue keys under every prefix, so ps-12 finds its project (ADR 0029).
        ...prefixesOf(project).flatMap((k) =>
          [...itemNumbers(project).values()].map((n) => `${k}-${n}`),
        ),
      ].join("\n"),
    ),
  }));
  const labels = (key: "categories" | "tags") =>
    Array.from(new Set(projects.flatMap((p) => p[key]))).sort((a, b) => a.localeCompare(b));
  return {
    categories: labels("categories"),
    tags: labels("tags"),
    search(query: string, facets: Facets = {}) {
      const terms = fold(query).split(/\s+/).filter(Boolean);
      return rows
        .filter(
          ({ project: p, text }) =>
            (!facets.category || p.categories.includes(facets.category)) &&
            (!facets.tag || p.tags.includes(facets.tag)) &&
            (!facets.priority || p.priority === facets.priority) &&
            terms.every((term) => text.includes(term)),
        )
        .map((row) => row.project);
    },
  };
}
export class Conflict extends Error {
  /**
   * Why a work write conflicted, for the agent's reply (B50): the project moved
   * on, the request ID was used for a different command, or the item is unknown.
   */
  constructor(readonly why?: "stale" | "replayed" | "unknown") {
    super("Conflict");
  }
}
/** The disk had no room for a write, so none of it is there. What it says is for the owner too. */
export class DiskFull extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "The disk is full, so nothing was saved. Try again once there's more room on it.",
      options,
    );
  }
}
/** Goes with the reason `storage`, which alone says that nobody knows whether something was saved. */
export const storageWhy = (error: unknown, agent = false) =>
  error instanceof DiskFull
    ? { why: error.message }
    : error instanceof SyncClosed
      ? { why: agent ? error.forAgents : error.message }
      : {};
/** History attribution: the named agent, or the owner (B47). */
export function by(agent?: string, session?: string, key?: string) {
  return agent
    ? {
        ...{ actor: "Agent" as const, agent },
        ...(session ? { session } : {}),
        ...(key ? { key } : {}),
      }
    : { actor: "Owner" as const };
}
/**
 * The start of a session, which tells two of one name apart (B55): the first characters of an ID,
 * and more of a name that somebody gave it, since those often begin alike (B187).
 */
export const sessionMark = (session: string) =>
  session.slice(0, /^[0-9a-f]{8}-?[0-9a-f]{4}/i.test(session) ? 8 : 24);
/**
 * How the app shows who made a history entry. Sessions sharing a grant share
 * its name, so an entry that recorded a session shows its first characters (B55).
 */
export function author(entry: { actor: string; agent?: string; session?: string }) {
  // What Hub writes itself when it is updated is stored as a migration's (B65).
  if (!entry.agent) return entry.actor === "Migration" ? "Hub" : entry.actor;
  return entry.session
    ? `${entry.agent} (agent, ${sessionMark(entry.session)})`
    : `${entry.agent} (agent)`;
}
/** The start of a text, at most `max` characters and never half of a surrogate pair. */
export function clip(text: string, max: number) {
  const split = text.length > max && /[\uD800-\uDBFF]/.test(text.charAt(max - 1));
  return text.slice(0, split ? max - 1 : max);
}
type Cut = { note: string; cut?: true; length?: number };
/** Notes in lists stay short. A cut one says so, with its full length (B71). */
const shorten = (note: string, to: number, over = to, length = note.length): Cut =>
  length > over ? { note: clip(note, to), cut: true, length } : { note };
export const brief = (note: string) => shorten(note, 1500);
/**
 * What an agent gets of a note that isn't the newest: enough to see whether to read it (B171). A
 * few words more stay, since to read them would cost a call.
 */
export const glimpse = (note: Note) =>
  typeof note === "string"
    ? shorten(note, 200, 250)
    : // The saved state has more of it than that (B160).
      shorten(note.start, 200, 250, note.length);
/** The session in a claim holder, `<grant>/<session>`; none for a grant alone (ADR 0043). */
export function holderSession(holder: string) {
  const part = holder.split("/")[1];
  return part !== undefined && sessionId.safeParse(part).success ? part : undefined;
}
/**
 * How the ID of a key for agents in the cloud begins, which stands where the ID of a grant does
 * (B105). Grants on a computer have plain UUIDs.
 */
export const keyMark = "key-";
/** Whether an agent came with a key. All of its sessions are one agent then: see `sessionsCount`. */
export const withKey = (holder: string) => holder.startsWith(keyMark);
const plain = new Map<string, string>();
function plainOf(name: string): string {
  const had = plain.get(name);
  if (had !== undefined) return had;
  if (plain.size > 1000) plain.clear();
  const is = plainName(name);
  plain.set(name, is);
  return is;
}
/**
 * Whether that is the name of this agent. With a key for the cloud it is in any spelling. No two
 * keys in use have names that read alike, but a new one could spell the name of an earlier one in
 * another way, to review what was done with that. On a computer it has to be the very same (B105).
 */
export const isNamed = (
  name: string | undefined,
  { agent, grant = "" }: { agent?: string | undefined; grant?: string | undefined },
) => !!name && !!agent && (name === agent || (withKey(grant) && plainOf(name) === plainOf(agent)));
/** The key that an agent came with, as its entries name it. */
export const keyIn = (holder: string) => (withKey(holder) ? holder.split("/")[0] : undefined);
/** The session that tells an agent apart from others with its name, which none does with a key. */
export const tellingSession = (holder: string) =>
  withKey(holder) ? undefined : holderSession(holder);
export function applyChange(
  existing: Project | undefined,
  command: Change,
  newId: string,
  at: string,
  agent?: string,
): Project {
  if (existing?.id !== command.id || (existing?.revision ?? 0) !== command.expectedRevision)
    throw new Conflict();
  const revision = command.expectedRevision + 1;
  const before = existing ? details(existing) : null;
  // A project keeps its short name when nobody says one, and the entry says so (B106).
  const { key = existing?.key, ...rest } = command.fields;
  const fields = { ...(key ? { key } : {}), ...rest };
  const item = { revision, at, ...by(agent), before, after: fields };
  const locations = existing?.locations ?? [];
  const next = { ...fields, locations, id: existing?.id ?? newId, revision };
  return extended(existing?.history ?? [], next, [item]);
}
export function details({
  id: _id,
  revision: _rev,
  history: _history,
  locations: _locations,
  cloudWork: _cloud,
  ...data
}: Project) {
  return data;
}
