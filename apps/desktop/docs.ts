import {
  type DocsIndex,
  type DocsResult,
  docsIndex,
  docsRequest,
  docsResult,
} from "../../packages/contracts/docs";
import type { Location } from "../../packages/contracts/locations";
import { docSearch } from "../../packages/core/docs";
import { readDoc } from "../../packages/platform/docs";

/** A list answers from an index this young; older ones are read again. */
export const listAgeMs = 2 * 60_000;
/** A search reuses the open project's index this long before reading it again. */
export const searchAgeMs = 10 * 60_000;
/** Refresh reads a project again at most this often. */
export const refreshMs = 5000;
/** Indexes kept, least recently used dropped. */
export const keptIndexes = 100;
/**
 * The reader's own time budget, under the inspection worker's 20-second stop,
 * so a slow folder returns what was read instead of nothing.
 */
export const readerBudgetMs = 15_000;

export type DocsOptions = {
  /** The project's linked locations now, or undefined when there is no such project. */
  locations(projectId: string): readonly Location[] | undefined;
  /**
   * Indexes one project off the main thread: the inspection worker in the
   * app. `synced: "skip"` leaves cloud-synced locations unread.
   */
  build(projectId: string, locations: Location[], synced: "read" | "skip"): Promise<unknown>;
  read?: typeof readDoc;
  now?: () => number;
};

type Entry = { index: DocsIndex; print: string; at: number };

/** Identity of a project's locations, so a relink or detach drops its index at once. */
const fingerprint = (locations: readonly Location[]) =>
  JSON.stringify(
    locations.map((l) => [l.id, l.path, l.platform, l.rootDevice, l.device, l.fileId]),
  );

/**
 * Docs from linked folders for the window (ADR 0044, B66). Desktop only, not
 * a client method. Indexes live in memory until `clear`. Only `list` indexes
 * a project on purpose; `search` reads nothing but the open project, so it
 * never starts a scan of every project. The renderer names projects and
 * opaque document IDs only; paths are looked up here.
 */
export function docsSource(o: DocsOptions) {
  const now = o.now ?? Date.now;
  const read = o.read ?? readDoc;
  const cache = new Map<string, Entry>();
  const queues = new Map<string, Promise<unknown>>();
  let generation = 0;

  function locationsOf(projectId: string) {
    const locations = o.locations(projectId);
    if (!locations) throw Error("Unknown project");
    return [...locations];
  }
  function remember(projectId: string, entry: Entry) {
    cache.delete(projectId);
    cache.set(projectId, entry);
    for (const old of cache.keys()) {
      if (cache.size <= keptIndexes) break;
      cache.delete(old);
    }
    return entry.index;
  }
  /** One build at a time per project; a request that waited finds the fresh index. */
  function serial<T>(projectId: string, run: () => Promise<T>) {
    const next = (queues.get(projectId) ?? Promise.resolve()).catch(() => {}).then(run);
    queues.set(projectId, next);
    const done = () => {
      if (queues.get(projectId) === next) queues.delete(projectId);
    };
    next.then(done, done);
    return next;
  }
  /** The index the worker could not give: every location marked, nothing listed. */
  function failed(projectId: string, locations: Location[], error: unknown): DocsIndex {
    const state = error instanceof Error && error.message === "Timeout" ? "slow" : "inaccessible";
    return {
      projectId,
      builtAt: Math.max(0, Math.round(now())),
      locations: locations.map((l) => ({
        locationId: l.id,
        state,
        refused: [],
        limited: true,
      })),
      docs: [],
      limited: true,
    };
  }
  async function build(projectId: string, locations: Location[], synced: "read" | "skip") {
    if (!locations.length)
      return docsIndex.parse({
        projectId,
        builtAt: Math.max(0, Math.round(now())),
        locations: [],
        docs: [],
        limited: false,
      });
    try {
      const index = docsIndex.parse(await o.build(projectId, locations, synced));
      const ids = locations.map((l) => l.id);
      if (
        index.projectId !== projectId ||
        index.locations.map((l) => l.locationId).join() !== ids.join() ||
        index.docs.some((d) => !ids.includes(d.locationId))
      )
        throw Error("Mismatched index");
      return index;
    } catch (error) {
      return failed(projectId, locations, error);
    }
  }
  /**
   * The project's index, read again when it is missing, older than `maxAge`,
   * built for other locations, or (for `read`) built without its synced
   * locations. `refresh` reads again at most once every `refreshMs`.
   */
  function indexFor(
    projectId: string,
    mode: { synced: "read" | "skip"; maxAge: number; refresh?: boolean },
  ) {
    locationsOf(projectId);
    return serial(projectId, async () => {
      const locations = locationsOf(projectId);
      const print = fingerprint(locations);
      const cached = cache.get(projectId);
      const age = cached ? now() - cached.at : Number.POSITIVE_INFINITY;
      const usable =
        cached?.print === print &&
        (mode.synced === "skip" || !cached.index.locations.some((l) => l.state === "synced"));
      if (cached && usable && (mode.refresh ? age < refreshMs : age < mode.maxAge))
        return remember(projectId, cached);
      const started = generation;
      const index = await build(projectId, locations, mode.synced);
      if (started === generation) remember(projectId, { index, print, at: now() });
      return index;
    });
  }

  async function answer(input: unknown): Promise<DocsResult> {
    const parsed = docsRequest.safeParse(input);
    if (!parsed.success) throw Error("Invalid request");
    const cmd = parsed.data;
    if (cmd.type === "list") {
      const index = await indexFor(cmd.projectId, {
        synced: "read",
        maxAge: listAgeMs,
        refresh: cmd.refresh,
      });
      return { type: "list", index };
    }
    if (cmd.type === "read") {
      const locations = locationsOf(cmd.projectId);
      const entry = cache.get(cmd.projectId);
      const doc = entry?.index.docs.find((d) => d.id === cmd.id);
      if (!entry || !doc) throw Error("Unknown document");
      const location = locations.find((l) => l.id === doc.locationId);
      // Detached, or relinked since the list: the renderer lists again.
      if (!location || fingerprint(locations) !== entry.print)
        return { type: "read", problem: "gone" };
      if (doc.tooLarge) return { type: "read", problem: "too-large" };
      const result = await read(location, doc.path);
      return "problem" in result
        ? { type: "read", problem: result.problem }
        : { type: "read", doc: { id: doc.id, ...result } };
    }
    // Search: the projects indexed this session, plus the open one, read now if need be.
    const indexes: DocsIndex[] = [];
    if (cmd.projectId)
      indexes.push(await indexFor(cmd.projectId, { synced: "skip", maxAge: searchAgeMs }));
    for (const [projectId, entry] of [...cache]) {
      if (projectId === cmd.projectId) continue;
      const locations = o.locations(projectId);
      if (locations && fingerprint(locations) === entry.print) indexes.push(entry.index);
    }
    return { type: "search", hits: docSearch(indexes, cmd.query), searched: indexes.length };
  }

  return {
    /** Validates the request and the reply; invalid input and unknown projects throw. */
    async request(input: unknown): Promise<DocsResult> {
      return docsResult.parse(await answer(input));
    },
    /** Forgets every index, as when the window closes. */
    clear() {
      generation++;
      cache.clear();
    },
    /** Projects with an index this session, most recently used last. */
    indexed: () => [...cache.keys()],
  };
}
