import { lstatSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Project } from "../../packages/contracts";
import type { Remote } from "../../packages/contracts/discovery";
import {
  type GithubKeyFile,
  type GithubKeysResult,
  type GithubStop,
  githubKeysRequest,
  githubKeysResult,
  type PullProblem,
  type PullsPermission,
  type PullsRequest,
  type PullsResult,
  pullLimits,
  pullsFile,
  pullsRequest,
  pullsResult,
  type SavedPulls,
} from "../../packages/contracts/pulls";
import {
  accountOf,
  allowPrompt,
  linkPrompt,
  type Prompt,
  removePrompt,
  savePrompt,
} from "../../packages/core/githubKey";
import { Conflict } from "../../packages/core/index";
import { itemNumbers } from "../../packages/core/keys";
import { pullRows, repositoryLink, sameRepo } from "../../packages/core/pulls";
import {
  mostRequests,
  type PullQuota,
  readPulls,
  readRepository,
} from "../../packages/platform/pulls";
import { type GithubKeys, writePrivate } from "./githubKeys";

export const pullsFileName = "pulls-v1.json";
/** The largest file Hub reads or writes. */
export const fileBytes = 1024 * 1024;
/** Refresh reads a project again at most this often. */
export const refreshMs = 10_000;
/** After a failure only Refresh reads the project again for this long, and nothing sends a refused key. */
export const pauseMs = 5 * 60_000;

/** Asks the owner in a native prompt, with cancel as the default. */
export type Confirm = (prompt: Prompt) => Promise<boolean>;
export type PullsSourceOptions = {
  profile: string;
  /** The project as it is now, or undefined when there is none. */
  project(projectId: string): Project | undefined;
  /** Links a repository to the project in the catalog. Throws `Conflict` when the project changed. */
  record(projectId: string, revision: number, remote: Remote): unknown;
  keys: GithubKeys;
  request: typeof fetch;
  now?: () => number;
  /** Smoke runs keep no permission: the file is neither read nor written. */
  readOnly?: boolean;
};

/** Whether `span` has not passed since `at`. A time still to come, from a clock since set back, has. */
const within = (at: number | undefined, span: number, now: number) =>
  at !== undefined && at <= now && now - at < span;

/** The permissions by project ID, and the linked repositories GitHub said are private. */
type Kept = { projects: Map<string, PullsPermission>; private: Set<string> };
/**
 * The permissions and what was last read, in one file of the profile only the
 * owner can read. It is read afresh each time, so it alone says what is allowed,
 * and a file Hub can't read in full allows nothing.
 */
function permissionFile(profile: string, readOnly: boolean) {
  const path = join(profile, pullsFileName);
  /** Results of another repository are dropped, and a wait ends within the hour GitHub may ask for. */
  function trusted({ saved, ...allowed }: PullsPermission): PullsPermission {
    if (!saved || !sameRepo(saved.repo, allowed.repo)) return allowed;
    const { problem } = saved;
    if (problem?.until === undefined) return { ...allowed, saved };
    const until = Math.min(problem.until, problem.at + pullLimits.maxWaitMs);
    return { ...allowed, saved: { ...saved, problem: { ...problem, until } } };
  }
  /** In a map, so a project ID such as `constructor` finds nothing of JavaScript's own. */
  function load(): Kept {
    const nothing = { projects: new Map(), private: new Set<string>() };
    if (readOnly) return nothing;
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.size > fileBytes) return nothing;
      const file = pullsFile.parse(JSON.parse(readFileSync(path, "utf8")));
      return {
        projects: new Map(Object.entries(file.projects).map(([id, one]) => [id, trusted(one)])),
        private: new Set(file.private),
      };
    } catch {
      return nothing;
    }
  }
  function clear() {
    rmSync(path, { force: true });
    rmSync(`${path}.tmp`, { force: true, recursive: true });
  }
  /** Writes it whole. Too much to hold drops the oldest results first. */
  function save({ projects: all, private: hidden }: Kept, current?: string) {
    if (readOnly) return;
    if (!all.size && !hidden.size) return clear();
    const oldest = [...all.keys()]
      .filter((id) => id !== current && all.get(id)?.saved)
      .sort((a, b) => (all.get(a)?.saved?.at ?? 0) - (all.get(b)?.saved?.at ?? 0));
    const text = () =>
      JSON.stringify({
        version: 1,
        projects: Object.fromEntries(all),
        ...(hidden.size ? { private: [...hidden].slice(-pullLimits.private) } : {}),
      });
    let next = text();
    while (Buffer.byteLength(next) > fileBytes) {
      const id = oldest.shift();
      const one = id === undefined ? undefined : all.get(id);
      if (!id || !one) throw Error("Too much to keep");
      const { saved: _dropped, ...allowed } = one;
      all.set(id, allowed);
      next = text();
    }
    writePrivate(path, next);
  }
  return { load, save, clear };
}

/**
 * GitHub's hourly limit for one way of asking, shared by every project that asks
 * that way: this internet address without a key, or the owner of a key. `most`
 * is what one read may send.
 */
function allowance(now: () => number, most: number) {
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
      quota.left < most &&
      within(quota.resetsAt - pullLimits.maxWaitMs, pullLimits.maxWaitMs, now()),
  };
}

/** Whether anything GitHub sent holds a key, whole or cut short. None of it is then kept or shown. */
const shows = (secret: string, value: unknown) =>
  JSON.stringify(value).includes(secret.slice(0, 40));

/** What a running read or link depends on, so that ending one of them stops it. */
type Running = { stop: AbortController; projectId: string; account?: string };

/**
 * Pull requests for the window (H41, D03; ADR 0044, B67). Desktop only, not a
 * client method. It reads only for a project the owner allowed, from the
 * repository linked now, and only when the window asks: there is no timer and
 * nothing at start. A private repository is read with its account's saved key.
 * The permission, the link and the key are looked at again before every request
 * and before anything is kept.
 */
export function pullsSource(o: PullsSourceOptions) {
  const now = o.now ?? Date.now;
  const { keys } = o;
  const file = permissionFile(o.profile, !!o.readOnly);
  const queues = new Map<string, Promise<unknown>>();
  const running = new Set<Running>();
  /** When each project was last read by Refresh. */
  const refreshed = new Map<string, number>();
  /** By account, or "" without a key. */
  const limits = new Map<string, ReturnType<typeof allowance>>();
  let asking = false;
  let closed = false;

  function limitOf(account: string) {
    const known = limits.get(account) ?? allowance(now, mostRequests(!!account));
    limits.set(account, known);
    return known;
  }
  const wayOf = (allowed: PullsPermission) => (allowed.key ? accountOf(allowed.repo) : "");
  /** GitHub's wait for one way of asking, from this session or any project in the file. */
  const waiting = (kept: Kept, account: string) =>
    limitOf(account).wait(
      [...kept.projects.values()]
        .filter((allowed) => wayOf(allowed) === account)
        .map((allowed) => allowed.saved?.problem),
    );

  function open() {
    if (closed) throw Error("The window has closed");
  }
  function projectOf(projectId: string) {
    const p = o.project(projectId);
    if (!p) throw Error("Unknown project");
    return p;
  }
  /** One prompt at a time. Only a plain yes, while the window is open, counts. */
  async function ask(confirm: Confirm, prompt: Prompt) {
    if (asking) throw Error("Unavailable");
    asking = true;
    try {
      const yes = await confirm(prompt);
      open();
      return yes === true;
    } finally {
      asking = false;
    }
  }
  const isPrivate = (kept: Kept, repo: string) => kept.private.has(repo.toLowerCase());
  /**
   * Whether a permission is for the repository linked now, by the same link, and
   * read the way it was allowed: with a key when it is private, without when not.
   */
  function stands(p: Project, allowed: PullsPermission | undefined, kept: Kept) {
    const link = repositoryLink(p);
    return (
      !!link &&
      allowed?.link === link.since &&
      sameRepo(allowed.repo, link.repo) &&
      !!allowed.key === isPrivate(kept, link.repo)
    );
  }
  /** The project's permission, if it stands. */
  function permission(p: Project, kept = file.load()) {
    const allowed = kept.projects.get(p.id);
    return stands(p, allowed, kept) ? allowed : undefined;
  }
  function halt(why: string, which: (one: Running) => boolean = () => true) {
    for (const one of running) if (which(one)) one.stop.abort(Error(why));
  }
  /** Ends permissions, with what was read. A file that can't be rewritten is deleted instead. */
  function end(ids: string[], kept = file.load()) {
    for (const id of ids) {
      kept.projects.delete(id);
      refreshed.delete(id);
    }
    halt("Permission ended", (one) => ids.includes(one.projectId));
    try {
      file.save(kept);
    } catch {
      file.clear();
    }
  }
  /** Ends every permission that no longer stands, and writes what `changed`. */
  function sweep(kept: Kept, changed = true) {
    const gone = [...kept.projects.keys()].filter((id) => {
      const p = o.project(id);
      return !p || !stands(p, kept.projects.get(id), kept);
    });
    if (changed || gone.length) end(gone, kept);
  }
  /**
   * After a link changed elsewhere: ends the permissions it took with it. A
   * project linked there was read without a key, so its repository is public.
   * Never throws, since the link itself has already changed and a permission
   * without it allows nothing.
   */
  function tidy(linked?: Project) {
    try {
      const kept = file.load();
      const link = linked && repositoryLink(linked);
      sweep(kept, !!link && kept.private.delete(link.repo.toLowerCase()));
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

  function view(projectId: string, itemIds: string[] = [], stopped?: GithubStop): PullsResult {
    const p = projectOf(projectId);
    const link = repositoryLink(p);
    const kept = file.load();
    if (kept.projects.has(p.id) && !permission(p, kept)) end([p.id], kept);
    const allowed = kept.projects.get(p.id);
    const { rows, more, linked, elsewhere } = pullRows(p, itemIds, allowed?.saved);
    const problem = allowed && (waiting(kept, wayOf(allowed)) ?? allowed.saved?.problem);
    return pullsResult.parse({
      access: !link ? "unlinked" : allowed ? "on" : "off",
      ...(link ? { repo: link.repo } : {}),
      ...(link && isPrivate(kept, link.repo) ? { key: keys.state(accountOf(link.repo)) } : {}),
      rows: allowed ? rows : [],
      more: allowed ? more : 0,
      ...(linked ? { linked } : {}),
      ...(elsewhere ? { elsewhere } : {}),
      ...(allowed?.saved?.at === undefined ? {} : { at: allowed.saved.at }),
      ...(problem ? { problem } : {}),
      ...(stopped ? { stopped } : {}),
    });
  }

  async function allow(projectId: string, confirm: Confirm) {
    const p = projectOf(projectId);
    const link = repositoryLink(p);
    const before = file.load();
    if (!link || permission(p, before)) return view(projectId);
    const keyed = isPrivate(before, link.repo);
    if (keyed && !keys.held(accountOf(link.repo))) return view(projectId, [], "missing");
    if (!(await ask(confirm, allowPrompt(link.repo, p.title, keyed)))) return view(projectId);
    const still = repositoryLink(projectOf(projectId));
    const kept = file.load();
    // The yes is for the repository in the prompt, by the link it had then, read as it said.
    if (
      still?.since === link.since &&
      sameRepo(still.repo, link.repo) &&
      isPrivate(kept, link.repo) === keyed
    ) {
      const allowed = {
        repo: still.repo,
        link: still.since,
        allowedAt: Math.round(now()),
        ...(keyed ? { key: true as const } : {}),
      };
      kept.projects.set(projectId, allowed);
      file.save(kept, projectId);
    }
    return view(projectId);
  }

  /** A saved key, until it is replaced or removed. */
  const same = (used: GithubKeyFile) => keys.held(used.account)?.sealed === used.sealed;
  /** Runs one read with its own stop. `holds` is asked again before every request. */
  async function guarded<T>(
    about: Omit<Running, "stop">,
    holds: () => boolean,
    run: (options: { request: typeof fetch; now: () => number; signal: AbortSignal }) => Promise<T>,
  ): Promise<T | "stopped"> {
    const stop = new AbortController();
    const one = { stop, ...about };
    running.add(one);
    const request: typeof fetch = async (input, init) => {
      if (!holds()) stop.abort(Error("Permission ended"));
      stop.signal.throwIfAborted();
      return o.request(input, init);
    };
    try {
      return await run({ request, now, signal: stop.signal });
    } catch (error) {
      open();
      if (!stop.signal.aborted) throw error;
      return "stopped";
    } finally {
      running.delete(one);
    }
  }

  /**
   * Links a private repository, read once with its account's key. The owner's yes
   * is for this repository and the project as it was then.
   */
  async function link(cmd: Extract<PullsRequest, { type: "link" }>, confirm: Confirm) {
    const p = projectOf(cmd.projectId);
    const account = accountOf(cmd.repo);
    const stopped = (why: GithubStop) => view(p.id, [], why);
    if (p.revision !== cmd.revision) return stopped("changed");
    if (!keys.held(account)) return stopped("missing");
    if (!(await ask(confirm, linkPrompt(cmd.repo, p.title)))) return stopped("cancelled");
    const used = keys.held(account);
    if (!used) return stopped("missing");
    if (waiting(file.load(), account)) return stopped("limited");
    if (within(used.refusedAt, pauseMs, now())) return stopped("refused");
    const holds = () => same(used) && projectOf(p.id).revision === cmd.revision;
    const got = await guarded({ projectId: p.id, account }, holds, async (options) => {
      const secret = await keys.open(used);
      options.signal.throwIfAborted();
      if (!secret) return "locked" as const;
      const read = await readRepository(cmd.repo, { ...options, key: { account, secret } });
      return shows(secret, read) ? "unreadable" : read;
    });
    if (got === "locked" || got === "unreadable") return stopped(got);
    if (got === "stopped") return stopped("changed");
    limitOf(account).note(got.quota, got.problem);
    keys.note(used, got.key);
    if (!got.remote) return stopped(got.problem?.reason ?? "unreadable");
    if (!holds()) return stopped("changed");
    try {
      o.record(p.id, cmd.revision, got.remote);
    } catch (error) {
      if (error instanceof Conflict) return stopped("changed");
      throw error;
    }
    // Known to be private from here on, so a permission to read it without a key has ended.
    const kept = file.load();
    kept.private.delete(cmd.repo.toLowerCase());
    kept.private.add(cmd.repo.toLowerCase());
    sweep(kept);
    return view(p.id);
  }

  /** Whether a read may start now. Refresh passes everything but GitHub's own limit and a refused key. */
  function mayRead(again: boolean, allowed: PullsPermission, used: GithubKeyFile | undefined) {
    if (waiting(file.load(), wayOf(allowed))) return false;
    if (allowed.key) {
      if (!used || within(used.refusedAt, pauseMs, now())) return false;
      if (!again && ["ended", "refused"].includes(keys.state(used.account).state)) return false;
    }
    if (again) return true;
    return !limitOf(wayOf(allowed)).low() && !within(allowed.saved?.problem?.at, pauseMs, now());
  }
  async function check(projectId: string, itemIds: string[], refresh: boolean) {
    open();
    const p = projectOf(projectId);
    const allowed = permission(p);
    if (!allowed) return view(projectId, itemIds);
    const account = wayOf(allowed);
    const used = allowed.key && keys.held(account);
    // Refresh pressed again too soon reads only what is not fresh, as opening does.
    const again = refresh && !within(refreshed.get(projectId), refreshMs, now());
    if (!mayRead(again, allowed, used)) return view(projectId, itemIds);
    /** The same yes, for the same link and key, as when this read began. */
    const holds = () => {
      const found = permission(projectOf(projectId));
      return (
        found?.link === allowed.link &&
        found.allowedAt === allowed.allowedAt &&
        (!used || same(used))
      );
    };
    const { saved } = allowed;
    const nothing: SavedPulls = saved ?? { repo: allowed.repo, pulls: [], missing: [] };
    const failed = (reason: PullProblem["reason"]) => ({
      saved: { ...nothing, problem: { reason, at: Math.round(now()) } },
    });
    const about = { projectId, ...(account ? { account } : {}) };
    const got = await guarded(about, holds, async (options) => {
      const secret = used && (await keys.open(used));
      options.signal.throwIfAborted();
      if (used && !secret) return failed("locked");
      const read = await readPulls(
        { project: p, itemIds, ...(saved ? { saved } : {}), refresh: again },
        { ...options, ...(secret ? { key: { account, secret } } : {}) },
      );
      return secret && shows(secret, read) ? { ...read, ...failed("unreadable") } : read;
    }).finally(() => {
      if (again) refreshed.set(projectId, now());
    });
    // Ended by turning it off, by a new link or key or by a crashed page: what stands now is the answer.
    if (got === "stopped") return view(projectId, itemIds);
    const { problem } = got.saved;
    limitOf(account).note("quota" in got ? got.quota : undefined, problem);
    if (used && problem?.reason !== "locked") keys.note(used, "key" in got ? got.key : undefined);
    if (!holds()) return view(projectId, itemIds);
    const kept = file.load();
    if (problem?.reason === "public") {
      // Public now, so it needs no key, and a yes to reading it without one.
      kept.private.delete(allowed.repo.toLowerCase());
      sweep(kept);
      return view(projectId, itemIds, "public");
    }
    if (!isDeepStrictEqual(got.saved, saved)) {
      kept.projects.set(projectId, { ...allowed, saved: got.saved });
      file.save(kept, projectId);
    }
    return view(projectId, itemIds);
  }

  /** The saved keys, as the window may know them. */
  const known = (stopped?: GithubStop): GithubKeysResult =>
    githubKeysResult.parse({
      secure: keys.secure(),
      keys: keys.list(),
      ...(stopped ? { stopped } : {}),
    });
  async function saveKey(account: string, confirm: Confirm) {
    if (!keys.secure()) return known("unsealed");
    if (!(await ask(confirm, savePrompt(account)))) return known("cancelled");
    const stopped = await keys.take(account, open);
    if (stopped) return known(stopped);
    halt("Key replaced", (one) => one.account === account);
    // What the old key could not do says nothing of the new one, so opening may read again.
    const kept = file.load();
    const old = new Set(["refused", "reach", "classic", "locked"]);
    for (const [id, { saved, ...allowed }] of kept.projects)
      if (saved?.problem && wayOf(allowed) === account && old.has(saved.problem.reason)) {
        const { problem: _gone, ...rest } = saved;
        kept.projects.set(id, { ...allowed, saved: rest });
      }
    sweep(kept);
    return known();
  }
  async function removeKey(account: string, confirm: Confirm) {
    if (!keys.held(account)) return known();
    if (!(await ask(confirm, removePrompt(account)))) return known("cancelled");
    keys.remove(account);
    halt("Key removed", (one) => one.account === account);
    const kept = file.load();
    const used = [...kept.projects].filter(([, allowed]) => wayOf(allowed) === account);
    if (used.length)
      end(
        used.map(([id]) => id),
        kept,
      );
    return known();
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
      if (cmd.type === "link") return link(cmd, confirm);
      if (cmd.type === "forget") {
        end([p.id]);
        return view(p.id);
      }
      const { itemIds } = cmd;
      const items = itemNumbers(p);
      if (!itemIds.some((id) => items.has(id))) throw Error("Unknown item");
      if (cmd.type === "status") return view(p.id, itemIds);
      return serial(p.id, () => check(p.id, itemIds, !!cmd.refresh));
    },
    /** The owner's GitHub keys, for the window: saved, replaced or removed, never shown. */
    async keys(input: unknown, confirm: Confirm): Promise<GithubKeysResult> {
      const parsed = githubKeysRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      open();
      const cmd = parsed.data;
      if (cmd.type === "save") return saveKey(cmd.account, confirm);
      if (cmd.type === "remove") return removeKey(cmd.account, confirm);
      return known();
    },
    tidy,
    /** Stops every read under way, as when the page crashes. */
    cancel: () => halt("Stopped"),
    /** The window has closed: nothing is read, asked or kept from here on. */
    stop() {
      closed = true;
      halt("Stopped");
    },
  };
}
