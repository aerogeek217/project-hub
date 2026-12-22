import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Project } from "../../packages/contracts";
import {
  type PullProblem,
  type PullsPermission,
  type PullsResult,
  pullLimits,
  pullsFile,
  pullsRequest,
  pullsResult,
  type SavedPulls,
} from "../../packages/contracts/pulls";
import { itemNumbers } from "../../packages/core/keys";
import { pullRows, repositoryLink, sameRepo } from "../../packages/core/pulls";
import { type PullQuota, readPulls } from "../../packages/platform/pulls";

export const pullsFileName = "pulls-v1.json";
/** The largest file Hub reads or writes. */
export const fileBytes = 1024 * 1024;
/** Refresh reads a project again at most this often. */
export const refreshMs = 10_000;
/** After a failure only Refresh reads the project again for this long. */
export const pauseMs = 5 * 60_000;
/** With fewer requests left than one read may send, only Refresh reads. */
export const reserve = 10;

/** Asks the owner in a native prompt, with cancel as the default. */
export type Confirm = (message: string, detail: string) => Promise<boolean>;
export type PullsSourceOptions = {
  profile: string;
  /** The project as it is now, or undefined when there is none. */
  project(projectId: string): Project | undefined;
  request: typeof fetch;
  now?: () => number;
  /** Smoke runs keep no permission: the file is neither read nor written. */
  readOnly?: boolean;
};

/** What the owner is asked, once for each project and repository. */
function permissionWords(repo: string, title: string): [string, string] {
  const project = title.replace(/[\p{Cc}\p{Cf}]/gu, " ");
  return [
    `Show pull requests from ${repo}?`,
    [
      `When you open a check or an issue in “${project}”, or press Refresh, Hub will read this repository's pull requests and their checks from GitHub. It never changes anything there.`,
      "GitHub learns the repository's name, which pull requests and commits Hub asks about, your internet address, the time, and that the program is Project Hub. Hub sends no key, file or project details.",
      "This is asked once for this project and repository. Turning it off, unlinking the repository or linking another ends it and deletes what was read.",
    ].join("\n\n"),
  ];
}

/** Whether `span` has not passed since `at`. A time still to come, from a clock since set back, has. */
const within = (at: number | undefined, span: number, now: number) =>
  at !== undefined && at <= now && now - at < span;

/**
 * The permissions and what was last read, in one file of the profile only the
 * owner can read. It is read afresh each time, so it alone says what is allowed,
 * and a file Hub can't read in full allows nothing.
 */
function permissionFile(profile: string, readOnly: boolean) {
  const path = join(profile, pullsFileName);
  const part = `${path}.tmp`;
  /** Results of another repository are dropped, and a wait ends within the hour GitHub may ask for. */
  function trusted({ saved, ...allowed }: PullsPermission): PullsPermission {
    if (!saved || !sameRepo(saved.repo, allowed.repo)) return allowed;
    const { problem } = saved;
    if (problem?.until === undefined) return { ...allowed, saved };
    const until = Math.min(problem.until, problem.at + pullLimits.maxWaitMs);
    return { ...allowed, saved: { ...saved, problem: { ...problem, until } } };
  }
  /** By project ID, in a map, so an ID such as `constructor` finds nothing of JavaScript's own. */
  function load() {
    const all = new Map<string, PullsPermission>();
    if (readOnly) return all;
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.size > fileBytes) return all;
      const { projects } = pullsFile.parse(JSON.parse(readFileSync(path, "utf8")));
      for (const [id, one] of Object.entries(projects)) all.set(id, trusted(one));
    } catch {
      all.clear();
    }
    return all;
  }
  function clear() {
    rmSync(path, { force: true });
    rmSync(part, { force: true, recursive: true });
  }
  /** Writes it whole, then puts it in place. Too much to hold drops the oldest results first. */
  function save(all: Map<string, PullsPermission>, current?: string) {
    if (readOnly) return;
    if (!all.size) return clear();
    const oldest = [...all.keys()]
      .filter((id) => id !== current && all.get(id)?.saved)
      .sort((a, b) => (all.get(a)?.saved?.at ?? 0) - (all.get(b)?.saved?.at ?? 0));
    const text = () => JSON.stringify({ version: 1, projects: Object.fromEntries(all) });
    let next = text();
    while (Buffer.byteLength(next) > fileBytes) {
      const id = oldest.shift();
      const one = id === undefined ? undefined : all.get(id);
      if (!id || !one) throw Error("Too much to keep");
      const { saved: _dropped, ...allowed } = one;
      all.set(id, allowed);
      next = text();
    }
    try {
      rmSync(part, { force: true });
      writeFileSync(part, next, { flag: "wx", mode: 0o600 });
      renameSync(part, path);
    } catch (error) {
      rmSync(part, { force: true, recursive: true });
      throw error;
    }
  }
  return { load, save, clear };
}

/**
 * GitHub's hourly limit for one way of asking, shared by every project. Without
 * a key that is this internet address.
 */
function allowance(now: () => number) {
  let quota: PullQuota | undefined;
  let limited: PullProblem | undefined;
  const holds = (problem: PullProblem | undefined): problem is PullProblem =>
    problem?.reason === "limited" &&
    problem.until !== undefined &&
    problem.at <= now() &&
    now() < problem.until;
  return {
    /** What a read learned of it. */
    note(left: PullQuota | undefined, problem: PullProblem | undefined) {
      if (left) quota = left;
      if (left?.left === 0) limited = { reason: "limited", at: now(), until: left.resetsAt };
      if (holds(problem)) limited = problem;
    },
    /** The wait every read keeps to, from this session or from what the file still holds. */
    wait: (earlier: (PullProblem | undefined)[]) => [limited, ...earlier].find(holds),
    /** Too little is left for a whole read. */
    low: () =>
      !!quota &&
      quota.left < reserve &&
      within(quota.resetsAt - pullLimits.maxWaitMs, pullLimits.maxWaitMs, now()),
  };
}

/**
 * Pull requests for the window (H41, D03; ADR 0044, B67). Desktop only, not a
 * client method. It reads only for a project the owner allowed, from the
 * repository linked now, and only when the window asks: there is no timer and
 * nothing at start. The permission and the link are looked at again before
 * every request and before anything is kept.
 */
export function pullsSource(o: PullsSourceOptions) {
  const now = o.now ?? Date.now;
  const file = permissionFile(o.profile, !!o.readOnly);
  const limit = allowance(now);
  const queues = new Map<string, Promise<unknown>>();
  const reading = new Map<string, AbortController>();
  /** When each project was last read by Refresh. */
  const refreshed = new Map<string, number>();
  let asking = false;
  let closed = false;

  function open() {
    if (closed) throw Error("The window has closed");
  }
  function projectOf(projectId: string) {
    const p = o.project(projectId);
    if (!p) throw Error("Unknown project");
    return p;
  }
  /** Whether a permission is for the repository linked now, by the same link. */
  function stands(p: Project, allowed: PullsPermission | undefined) {
    const link = repositoryLink(p);
    return !!link && allowed?.link === link.since && sameRepo(allowed.repo, link.repo);
  }
  /** The project's permission, if it stands. */
  function permission(p: Project) {
    const allowed = file.load().get(p.id);
    return stands(p, allowed) ? allowed : undefined;
  }
  /** Ends permissions, with what was read. A file that can't be rewritten is deleted instead. */
  function end(ids: string[], all = file.load()) {
    for (const id of ids) {
      all.delete(id);
      refreshed.delete(id);
      reading.get(id)?.abort(Error("Permission ended"));
    }
    try {
      file.save(all);
    } catch {
      file.clear();
    }
  }
  /**
   * Ends every permission whose link has gone, as when the owner unlinks a
   * repository. Never throws, since the link itself has already changed and a
   * permission without it allows nothing.
   */
  function tidy() {
    try {
      const all = file.load();
      const gone = [...all.keys()].filter((id) => {
        const p = o.project(id);
        return !p || !stands(p, all.get(id));
      });
      if (gone.length) end(gone, all);
    } catch {
      // The next request for the project ends it.
    }
  }
  /** One at a time per project; a request that waited finds what the last one read. */
  function serial<T>(projectId: string, run: () => Promise<T>) {
    const next = (queues.get(projectId) ?? Promise.resolve()).catch(() => {}).then(run);
    queues.set(projectId, next);
    const done = () => {
      if (queues.get(projectId) === next) queues.delete(projectId);
    };
    next.then(done, done);
    return next;
  }

  function view(projectId: string, itemIds: string[] = []): PullsResult {
    const p = projectOf(projectId);
    const link = repositoryLink(p);
    const all = file.load();
    if (all.has(p.id) && !stands(p, all.get(p.id))) end([p.id], all);
    const allowed = all.get(p.id);
    const { rows, more, linked, elsewhere } = pullRows(p, itemIds, allowed?.saved);
    const problem = allowed && (waiting(all) ?? allowed.saved?.problem);
    return pullsResult.parse({
      access: !link ? "unlinked" : allowed ? "on" : "off",
      ...(link ? { repo: link.repo } : {}),
      rows: allowed ? rows : [],
      more: allowed ? more : 0,
      ...(linked ? { linked } : {}),
      ...(elsewhere ? { elsewhere } : {}),
      ...(allowed?.saved?.at === undefined ? {} : { at: allowed.saved.at }),
      ...(problem ? { problem } : {}),
    });
  }
  const waiting = (all = file.load()) =>
    limit.wait([...all.values()].map((allowed) => allowed.saved?.problem));

  async function allow(projectId: string, confirm: Confirm) {
    const p = projectOf(projectId);
    const link = repositoryLink(p);
    if (!link || permission(p)) return view(projectId);
    if (asking) throw Error("Unavailable");
    asking = true;
    try {
      const yes = await confirm(...permissionWords(link.repo, p.title));
      open();
      const still = repositoryLink(projectOf(projectId));
      // The yes is for the repository in the prompt, by the link it had then.
      if (yes === true && still?.since === link.since && sameRepo(still.repo, link.repo)) {
        const allowed = { repo: still.repo, link: still.since, allowedAt: Math.round(now()) };
        file.save(file.load().set(projectId, allowed), projectId);
      }
      return view(projectId);
    } finally {
      asking = false;
    }
  }

  /** Whether a read may start now. Refresh passes everything but GitHub's own limit. */
  function mayRead(again: boolean, saved: SavedPulls | undefined) {
    if (waiting()) return false;
    return again || (!limit.low() && !within(saved?.problem?.at, pauseMs, now()));
  }
  async function check(projectId: string, itemIds: string[], refresh: boolean) {
    open();
    const p = projectOf(projectId);
    const allowed = permission(p);
    // Refresh pressed again too soon reads only what is not fresh, as opening does.
    const again = refresh && !within(refreshed.get(projectId), refreshMs, now());
    if (!allowed || !mayRead(again, allowed.saved)) return view(projectId, itemIds);
    const stop = new AbortController();
    reading.set(projectId, stop);
    /** The same yes, for the same link, as when this read began. */
    const holds = () => {
      const found = permission(projectOf(projectId));
      return found?.link === allowed.link && found.allowedAt === allowed.allowedAt;
    };
    const request: typeof fetch = async (input, init) => {
      if (!holds()) stop.abort(Error("Permission ended"));
      stop.signal.throwIfAborted();
      return o.request(input, init);
    };
    try {
      const { saved } = allowed;
      const got = await readPulls(
        { project: p, itemIds, ...(saved ? { saved } : {}), refresh: again },
        { request, now, signal: stop.signal },
      );
      limit.note(got.quota, got.saved.problem);
      if (holds() && !isDeepStrictEqual(got.saved, saved)) {
        const all = file.load();
        file.save(all.set(projectId, { ...allowed, saved: got.saved }), projectId);
      }
    } catch (error) {
      open();
      // Ended by turning it off, by a new link or by a crashed page: what stands now is the answer.
      if (!stop.signal.aborted) throw error;
    } finally {
      reading.delete(projectId);
      if (again) refreshed.set(projectId, now());
    }
    return view(projectId, itemIds);
  }

  /** Stops every read under way, as when the page crashes. */
  function cancel() {
    for (const stop of reading.values()) stop.abort(Error("Stopped"));
  }
  return {
    /** Validates the request and the reply; invalid input, unknown projects and items throw. */
    async request(input: unknown, confirm: Confirm): Promise<PullsResult> {
      const parsed = pullsRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      open();
      const cmd = parsed.data;
      const p = projectOf(cmd.projectId);
      if (cmd.type === "allow") return allow(p.id, confirm);
      if (cmd.type === "forget") {
        end([p.id]);
        return view(p.id);
      }
      const known = itemNumbers(p);
      if (!cmd.itemIds.some((id) => known.has(id))) throw Error("Unknown item");
      if (cmd.type === "status") return view(p.id, cmd.itemIds);
      return serial(p.id, () => check(p.id, cmd.itemIds, !!cmd.refresh));
    },
    tidy,
    cancel,
    /** The window has closed: nothing is read, asked or kept from here on. */
    stop() {
      closed = true;
      cancel();
    },
  };
}
