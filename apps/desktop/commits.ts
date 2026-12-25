import type { Project } from "../../packages/contracts";
import {
  type CommitsResult,
  type CommitsTask,
  commitLimits,
  commitsRequest,
  commitsResult,
  type FolderFacts,
  foldersFacts,
} from "../../packages/contracts/commits";
import { commitsOf, type Named, namedCommits, type Pulled } from "../../packages/core/merged";

/** What was read answers for this long, and longer when reading it took long. */
export const keptMs = 30_000;
/** A project's folders are read at most this often, whoever asks. */
export const restMs = 5000;
/** How many projects' answers stay. */
const projectsKept = 50;

export type CommitsOptions = {
  project(id: string): Project | undefined;
  /** What GitHub last said of commits, when the owner lets Hub read that. Nothing is asked. */
  told(p: Project): readonly Pulled[];
  /** Reads the folders off the main thread. */
  read(task: CommitsTask): Promise<unknown>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};
type Kept = {
  print: string;
  names: ReadonlySet<string>;
  at: number;
  took: number;
  folders: FolderFacts[];
};

/**
 * Whether finished issues' commits are in the main branch, on a remote and all committed (B164,
 * ADR 0081). It reads when the owner opens an issue or the list and when an agent asks, one project
 * at a time, and keeps what it found in memory only. The page and agents name a project. The
 * folders and the commits come from the catalog here.
 */
export function commitsSource(o: CommitsOptions) {
  const now = o.now ?? Date.now;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const kept = new Map<string, Kept>();
  let last: Promise<unknown> = Promise.resolve();
  let generation = 0;

  /** One read at a time, so ten open issues don't start ten of them. */
  function serial<T>(run: () => Promise<T>) {
    const next = last.catch(() => {}).then(run);
    last = next;
    return next;
  }
  const foldersOf = (p: Project) => p.locations.filter(({ kind }) => kind === "git").slice(0, 100);
  /** What each folder says of the commits. What fails as a whole says so for each. */
  async function read(p: Project, names: string[]): Promise<FolderFacts[]> {
    const folders = foldersOf(p);
    try {
      const said = foldersFacts.parse(
        await o.read({
          folders,
          linked: p.locations.slice(0, 100),
          names,
          milliseconds: commitLimits.milliseconds,
        }),
      );
      if (said.map(({ id }) => id).join() !== folders.map(({ id }) => id).join())
        throw Error("Mismatched folders");
      return said;
    } catch (error) {
      const why = error instanceof Error && error.message === "Timeout" ? "big" : "broken";
      return folders.map(({ id }) => ({ id, why, commits: [] }));
    }
  }
  async function facts(projectId: string, wanted: readonly Named[], again: boolean) {
    const find = () => {
      const p = o.project(projectId);
      if (!p) throw Error("Unknown project");
      return { p, print: JSON.stringify(p.locations) };
    };
    /** What is kept, if it is about the same folders, has these commits and is young enough. */
    const fresh = (print: string, most: (one: Kept) => number) => {
      const one = kept.get(projectId);
      return one?.print === print &&
        wanted.every(({ commit }) => one.names.has(commit)) &&
        now() - one.at < most(one)
        ? one
        : undefined;
    };
    const age = (one: Kept) => (again ? restMs : Math.max(keptMs, one.took * 10));
    const first = find();
    return (
      fresh(first.print, age) ??
      serial(async () => {
        const known = kept.get(projectId);
        const rest = known ? known.at + restMs - now() : 0;
        const ready = fresh(find().print, age);
        if (ready) return ready;
        if (rest > 0) await wait(rest);
        const { p, print } = find();
        // All of the project's at once, so the next issue that is opened needs no other read.
        const all = [...wanted, ...namedCommits(p)].map(({ commit }) => commit);
        const names = [...new Set(all)].slice(0, commitLimits.issues);
        const started = now();
        const began = generation;
        const folders = await read(p, names);
        const said = { folders, at: now() };
        if (began === generation) {
          const about = { print, names: new Set(names), took: said.at - started };
          kept.delete(projectId);
          kept.set(projectId, { ...about, ...said });
          for (const old of kept.keys()) if (kept.size > projectsKept) kept.delete(old);
        }
        return said;
      })
    );
  }
  async function answer(projectId: string, item?: string, again = false): Promise<CommitsResult> {
    const find = () => {
      const p = o.project(projectId);
      if (!p) throw Error("Unknown project");
      return p;
    };
    const p = find();
    const nothing = { rows: [], looked: 0, more: 0 };
    if (!foldersOf(p).length) return { ...nothing, none: true };
    const wanted = namedCommits(p, item).slice(0, commitLimits.issues);
    if (!wanted.length) return nothing;
    const { folders, at } = await facts(projectId, wanted, again);
    // An issue may have moved on while the folders were read.
    const then = find();
    const read = new Set(wanted.map(({ commit }) => commit));
    const named = namedCommits(then, item);
    const older = named.slice(commitLimits.issues).length;
    const still = named.filter(({ commit }) => read.has(commit)).slice(0, commitLimits.issues);
    const result = commitsOf(still, folders, o.told(then), item === undefined);
    return commitsResult.parse({ ...result, at, more: older });
  }

  return {
    /** For the window. Invalid input and unknown projects throw. */
    async request(input: unknown): Promise<CommitsResult> {
      const parsed = commitsRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const { projectId, item, again } = parsed.data;
      return answer(projectId, item, again);
    },
    /** A project's whole list, for an agent that may read the project. */
    list: (projectId: string) => answer(projectId),
    /** Forgets everything, as when the window closes. */
    clear() {
      generation++;
      kept.clear();
    },
  };
}
export type CommitsSource = ReturnType<typeof commitsSource>;
