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
import { finishedIssues, type Named, namedCommits } from "../../packages/core/commitNames";
import { commitRow, commitsOf, type Pulled } from "../../packages/core/merged";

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
  /** When it was last read for the owner. */
  owner?: number;
  took: number;
  folders: FolderFacts[];
};
type Job = {
  projectId: string;
  owner: boolean;
  /** Answers with what is kept by now, if that will do. */
  answered(): boolean;
  /** Reads, and settles whoever waits for it. It never throws. */
  run(): Promise<void>;
};

/**
 * Whether finished issues' commits are in the main branch, on a remote and all committed (B164,
 * ADR 0081). It reads when the owner opens an issue or the list and when an agent asks, and keeps
 * what it found in memory only. The page and agents name a project. The folders and the commits
 * come from the catalog here.
 *
 * One project is read at a time, the owner's question before any agent's. So the owner waits for
 * one read of an agent's at most, and a project that rests holds up no other.
 */
export function commitsSource(o: CommitsOptions) {
  const now = o.now ?? Date.now;
  const wait = o.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const kept = new Map<string, Kept>();
  const waiting: Job[] = [];
  let reads = false;
  let generation = 0;

  /** From when a project may be read again. What agents had read doesn't hold up the owner. */
  const restsUntil = ({ projectId, owner }: Job) => {
    const known = kept.get(projectId);
    const last = owner ? known?.owner : known?.at;
    return last === undefined ? 0 : last + restMs;
  };
  function next() {
    if (reads) return;
    // One read may have answered several questions.
    for (const job of [...waiting]) if (job.answered()) waiting.splice(waiting.indexOf(job), 1);
    if (!waiting.length) return;
    const ready = waiting.filter((job) => restsUntil(job) <= now());
    const job = ready.find(({ owner }) => owner) ?? ready[0];
    if (!job) {
      void wait(Math.min(...waiting.map(restsUntil)) - now()).then(next);
      return;
    }
    waiting.splice(waiting.indexOf(job), 1);
    reads = true;
    void job.run().then(() => {
      reads = false;
      next();
    });
  }
  function queued<T>(
    about: Pick<Job, "projectId" | "owner">,
    fresh: () => T | undefined,
    run: () => Promise<T>,
  ) {
    return new Promise<T>((done, failed) => {
      const answered = () => {
        try {
          const ready = fresh();
          if (ready) done(ready);
          return !!ready;
        } catch (error) {
          failed(error);
          return true;
        }
      };
      waiting.push({ ...about, answered, run: () => run().then(done, failed) });
      next();
    });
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
      const why = error instanceof Error && error.message === "Timeout" ? "big" : "failed";
      return folders.map(({ id }) => ({ id, why, commits: [] }));
    }
  }
  type Asked = { owner: boolean; item?: string | undefined; again?: boolean | undefined };
  async function facts(projectId: string, wanted: readonly Named[], { owner, again }: Asked) {
    const find = () => {
      const p = o.project(projectId);
      if (!p) throw Error("Unknown project");
      return { p, print: JSON.stringify(p.locations) };
    };
    /** What is kept, if it is about the same folders, has these commits and is young enough. */
    const fresh = () => {
      const { print } = find();
      const one = kept.get(projectId);
      if (one?.print !== print || !wanted.every(({ commit }) => one.names.has(commit))) return;
      return now() - one.at < (again ? restMs : Math.max(keptMs, one.took * 10)) ? one : undefined;
    };
    return (
      fresh() ??
      queued({ projectId, owner }, fresh, async () => {
        const { p, print } = find();
        // All of the project's at once, so the next issue that is opened needs no other read.
        const all = [...wanted, ...namedCommits(p)].map(({ commit }) => commit);
        const names = [...new Set(all)].slice(0, commitLimits.issues);
        const started = now();
        const began = generation;
        const folders = await read(p, names);
        const said = { folders, at: now() };
        if (began === generation) {
          const last = owner ? said.at : kept.get(projectId)?.owner;
          const about = { print, names: new Set(names), took: said.at - started };
          kept.delete(projectId);
          kept.set(projectId, {
            ...about,
            ...said,
            ...(last === undefined ? {} : { owner: last }),
          });
          for (const old of kept.keys()) if (kept.size > projectsKept) kept.delete(old);
        }
        return said;
      })
    );
  }
  async function answer(projectId: string, asked: Asked): Promise<CommitsResult> {
    const { item } = asked;
    const find = () => {
      const p = o.project(projectId);
      if (!p) throw Error("Unknown project");
      return p;
    };
    const finished = (p: Project) => (item === undefined ? finishedIssues(p).length : 1);
    const p = find();
    const nothing = { rows: [], looked: 0, finished: finished(p), more: 0 };
    if (!foldersOf(p).length) return { ...nothing, none: true };
    const wanted = namedCommits(p, item).slice(0, commitLimits.issues);
    if (!wanted.length) return nothing;
    const { folders, at } = await facts(projectId, wanted, asked);
    // An issue may have moved on while the folders were read.
    const then = find();
    const read = new Set(wanted.map(({ commit }) => commit));
    const named = namedCommits(then, item);
    const still = named.filter(({ commit }) => read.has(commit)).slice(0, commitLimits.issues);
    const told = o.told(then);
    const result =
      item === undefined
        ? commitsOf(still, folders, told, finished(then))
        : {
            rows: still.map((one) => commitRow(one, folders, told)),
            looked: still.length,
            finished: 1,
          };
    return commitsResult.parse({
      ...{ ...result, at },
      more: named.slice(commitLimits.issues).length,
    });
  }

  return {
    /** For the window. Invalid input and unknown projects throw. */
    async request(input: unknown): Promise<CommitsResult> {
      const parsed = commitsRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const { projectId, item, again } = parsed.data;
      return answer(projectId, { owner: true, item, again });
    },
    /** A project's whole list, for an agent that may read the project. */
    list: (projectId: string) => answer(projectId, { owner: false }),
    /** Forgets everything, as when the window closes. */
    clear() {
      generation++;
      kept.clear();
    },
  };
}
export type CommitsSource = ReturnType<typeof commitsSource>;
