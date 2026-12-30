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
  type IntoFile,
  intoFile,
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
import type { Pulled } from "../../packages/core/merged";
import { pullRows, repositoryLink, sameRepo } from "../../packages/core/pulls";
import { SyncClosed } from "../../packages/core/syncing";
import { untouched } from "../../packages/core/untouched";
import {
  mostRequests,
  type PullQuota,
  readPulls,
  readRepository,
} from "../../packages/platform/pulls";
import { type GithubKeys, sameKey, writePrivate } from "./githubKeys";

export const pullsFileName = "pulls-v1.json";
export const intoFileName = "pulls-into-v1.json";
/** The largest file Hub reads or writes. */
export const fileBytes = 1024 * 1024;
/** Refresh reads a project again at most this often. */
export const refreshMs = 10_000;
/** After a failure only Refresh reads the project again for this long, and nothing sends a refused key. */
export const pauseMs = 5 * 60_000;

/** Asks the owner in a native prompt, with cancel as the default. */
export type { Prompt };
export type Confirm = (prompt: Prompt) => Promise<boolean>;
export type PullsSourceOptions = {
  profile: string;
  /** The project as it is now, or undefined when there is none. */
  project(projectId: string): Project | undefined;
  /** Every project, to forget private repositories that none links any more. */
  projects(): readonly Project[];
  /** Whether the owner took a project out of Hub, whose permission then waits for it (B145). */
  removed?(projectId: string): boolean;
  /** Links a repository to the project in the catalog. Throws `Conflict` when the project changed. */
  record(projectId: string, revision: number, remote: Remote, agent?: string): unknown;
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
type Kept = {
  projects: Map<string, PullsPermission>;
  private: Set<string>;
  /** The file is there and could not be read just now, so these are not all, and must not replace it. */
  unread?: true;
};
/**
 * The permissions and what was last read, in one file of the profile only the
 * owner can read. It is read afresh each time, and one Hub can't read in full
 * allows nothing. While it can't be changed, memory stands in for this session:
 * what ended is refused at every use, and what was read or learned stays. Each
 * use tries again to bring the file in line. A permission comes only from the
 * file, so one that could not be written is none, and deleting it ends them all.
 */
function permissionFile(profile: string, readOnly: boolean) {
  const path = join(profile, pullsFileName);
  /** Which branches the pull requests go into. It allows nothing, and without it Hub knows less. */
  const beside = join(profile, intoFileName);
  /**
   * Projects whose permission ended while the file could not be changed. Every
   * write that succeeds clears it, so one still here is never about a newer yes.
   */
  const ended = new Set<string>();
  /** What the file should say, when only that failed to be written, and what it said then. */
  let unwritten: { kept: Kept; over: string | undefined } | undefined;
  /** The file's text as last read. */
  let said: string | undefined;
  /** Results of another repository are dropped, and a wait ends within the hour GitHub may ask for. */
  function trusted({ saved, ...allowed }: PullsPermission): PullsPermission {
    if (!saved || !sameRepo(saved.repo, allowed.repo)) return allowed;
    const { problem } = saved;
    if (problem?.until === undefined) return { ...allowed, saved };
    const until = Math.min(problem.until, problem.at + pullLimits.maxWaitMs);
    return { ...allowed, saved: { ...saved, problem: { ...problem, until } } };
  }
  /** The text of one of the files, when it is there and isn't too large. */
  function textOf(at: string) {
    const info = lstatSync(at, { throwIfNoEntry: false });
    return info?.isFile() && info.size <= fileBytes ? readFileSync(at, "utf8") : undefined;
  }
  /** Adds the branch of each pull request that is still the one that was read with it. */
  function addBranches(projects: Kept["projects"]) {
    try {
      const all = new Map(
        Object.entries(intoFile.parse(JSON.parse(textOf(beside) ?? "")).projects),
      );
      for (const [id, { saved }] of projects)
        for (const pull of saved?.pulls ?? []) {
          const is = (one: IntoFile["projects"][string][number]) =>
            one.number === pull.number && one.sha === pull.sha && one.at === pull.at;
          const into = all.get(id)?.find(is)?.into;
          if (into) pull.into = into;
        }
    } catch {
      // Then Hub can't tell where they went.
    }
  }
  /** A build from before the branches can't read a file with one in it. */
  const withoutBranches = ({ saved, ...allowed }: PullsPermission): PullsPermission => ({
    ...allowed,
    ...(saved
      ? { saved: { ...saved, pulls: saved.pulls.map(({ into: _into, ...pull }) => pull) } }
      : {}),
  });
  /** Writes those branches down, and nothing about a project that isn't in the first file. */
  function keepBranches(projects: Kept["projects"]) {
    const all = [...projects].flatMap(([id, { saved }]) => {
      const pulls = (saved?.pulls ?? []).flatMap(({ number, sha, at, into }) =>
        into ? [{ number, sha, at, into }] : [],
      );
      return pulls.length ? [[id, pulls] as const] : [];
    });
    try {
      const file: IntoFile = { version: 1, projects: Object.fromEntries(all) };
      if (all.length) return writePrivate(beside, JSON.stringify(file));
    } catch {
      // What it says is of another reading then, so it counts for none.
    }
    try {
      rmSync(beside, { force: true });
    } catch {
      // The next time something is written.
    }
  }
  /** In a map, so a project ID such as `constructor` finds nothing of JavaScript's own. */
  function read(): Kept {
    const nothing: Kept = { projects: new Map(), private: new Set() };
    if (readOnly) return nothing;
    try {
      said = textOf(path);
    } catch {
      return { ...nothing, unread: true };
    }
    // Changed or deleted by someone else since: then it alone counts again.
    if (unwritten && unwritten.over !== said) unwritten = undefined;
    if (unwritten) return copyOf(unwritten.kept);
    if (said === undefined) return nothing;
    try {
      const file = pullsFile.parse(JSON.parse(said));
      const projects = new Map(
        Object.entries(file.projects).map(([id, one]) => [id, trusted(one)]),
      );
      addBranches(projects);
      return { projects, private: new Set(file.private) };
    } catch {
      return nothing;
    }
  }
  /** What stands. Every other function here starts from this, so none can bring an ended one back. */
  function load(): Kept {
    const kept = read();
    for (const id of ended) kept.projects.delete(id);
    if ((ended.size || unwritten) && !kept.unread) settle(copyOf(kept));
    return kept;
  }
  const copyOf = ({ projects, private: hidden }: Kept): Kept => ({
    projects: new Map(projects),
    private: new Set(hidden),
  });
  /**
   * Brings the file in line. When something ended and it can't be rewritten, it
   * is deleted, and one that can't be either is left for the next use. Otherwise
   * what it should say is kept in memory, and nobody loses a permission for it.
   */
  function settle(kept: Kept, current?: string) {
    try {
      return save(copyOf(kept), current);
    } catch {
      // In use, as by an antivirus or a sync, or the disk is full.
    }
    if (ended.size)
      try {
        return clear();
      } catch {
        // `ended` stands until it can be changed.
      }
    if (!kept.unread) unwritten = { kept: copyOf(kept), over: said };
  }
  /** Ends permissions, with what was read. Never throws, and they are off from here on. */
  function end(kept: Kept, ids: readonly string[]) {
    if (kept.unread && !ids.length) return;
    // While the file can't be read there is no telling whether it holds one.
    for (const id of ids) if (kept.projects.delete(id) || kept.unread) ended.add(id);
    settle(kept);
  }
  function clear() {
    rmSync(path, { force: true });
    ended.clear();
    unwritten = undefined;
    for (const left of [`${path}.tmp`, beside, `${beside}.tmp`])
      rmSync(left, { force: true, recursive: true });
  }
  /** Writes it whole. Too much to hold drops the oldest results first. */
  function save({ projects: all, private: hidden, unread }: Kept, current?: string) {
    if (readOnly) return;
    if (unread) throw Error("The file could not be read");
    if (!all.size && !hidden.size) return clear();
    const oldest = [...all.keys()]
      .filter((id) => id !== current && all.get(id)?.saved)
      .sort((a, b) => (all.get(a)?.saved?.at ?? 0) - (all.get(b)?.saved?.at ?? 0));
    const text = () =>
      JSON.stringify({
        version: 1,
        projects: Object.fromEntries([...all].map(([id, one]) => [id, withoutBranches(one)])),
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
    ended.clear();
    unwritten = undefined;
    keepBranches(all);
  }
  return {
    load,
    /** Throws when it can't, for a yes that would then be none. */
    save,
    /** The same for what was only read: kept for the session when it can't be written. */
    note: settle,
    end,
    /** What ended, for this project or any, may still be in the file. */
    clearing: (id?: string) => (id === undefined ? ended.size > 0 : ended.has(id)),
  };
}

/**
 * What GitHub still allows one way of asking, shared by every project that asks
 * that way: this internet address without a key, or the owner of a key. `most`
 * is what one read may send.
 */
function allowance(now: () => number, most: number) {
  let quota: PullQuota | undefined;
  let limited: PullProblem | undefined;
  const holds = (problem: PullProblem | undefined): problem is PullProblem =>
    (problem?.reason === "limited" || problem?.reason === "blocked") &&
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
  JSON.stringify(value).includes(secret.slice(0, 20));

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
  /** By project ID, or `key` and the account whose key is used. */
  const queues = new Map<string, Promise<unknown>>();
  const queueOf = (account: string) => `key ${account}`;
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
      allowed.linkedAt === link.at &&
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
  /** Ends permissions, with what was read, and stops their reads. */
  function end(ids: string[], kept = file.load()) {
    for (const id of ids) refreshed.delete(id);
    halt("Permission ended", (one) => ids.includes(one.projectId));
    file.end(kept, ids);
  }
  /**
   * Ends every permission that no longer stands, forgets private repositories
   * that no project links any more, and writes what `changed`.
   */
  function sweep(kept: Kept, changed = true) {
    // What a removed project had waits for it as it was (B145).
    const away = [...kept.projects].filter(([id]) => o.removed?.(id));
    const linked = new Set([
      ...o.projects().map((p) => repositoryLink(p)?.repo.toLowerCase()),
      ...away.map(([, { repo }]) => repo.toLowerCase()),
    ]);
    const unlinked = [...kept.private].filter((repo) => !linked.has(repo));
    for (const repo of unlinked) kept.private.delete(repo);
    const gone = [...kept.projects.keys()].filter((id) => {
      if (o.removed?.(id)) return false;
      const p = o.project(id);
      return !p || !stands(p, kept.projects.get(id), kept);
    });
    if (changed || unlinked.length || gone.length) end(gone, kept);
  }
  /**
   * At start, and after a link changed elsewhere: ends the permissions that went
   * with it, and deletes what was left to delete. A project `linked` there was
   * read without a key, so its repository is public. Sends nothing, and never
   * throws, since the link itself has already changed and a permission without
   * it allows nothing.
   */
  function tidy(linked?: Project) {
    try {
      keys.tidy();
      const kept = file.load();
      const link = linked && repositoryLink(linked);
      sweep(kept, !!link && kept.private.delete(link.repo.toLowerCase()));
    } catch {
      // The next request for the project ends it.
    }
  }
  /** GitHub says a repository is public, so it needs no key, and a yes to reading it without one. */
  function published(repo: string) {
    const kept = file.load();
    if (kept.private.delete(repo.toLowerCase())) sweep(kept);
  }
  /**
   * One at a time for each project, and with a key for each account, so a key
   * GitHub refuses is tried once. One that waited finds what the last one read.
   */
  function serial<T>(queue: string, run: () => Promise<T>) {
    const next = (queues.get(queue) ?? Promise.resolve()).catch(() => {}).then(run);
    queues.set(queue, next);
    const done = () => {
      if (queues.get(queue) === next) queues.delete(queue);
    };
    next.then(done, done);
    return next;
  }

  /** What stands for these items. `fresh` when it was read just now, so no wait is told. */
  function view(
    projectId: string,
    itemIds: string[] = [],
    stopped?: GithubStop,
    fresh = false,
  ): PullsResult {
    const p = projectOf(projectId);
    const link = repositoryLink(p);
    const kept = file.load();
    if (kept.projects.has(p.id) && !permission(p, kept)) end([p.id], kept);
    const allowed = kept.projects.get(p.id);
    const { rows, more, linked, elsewhere } = pullRows(p, itemIds, allowed?.saved);
    const wait = allowed && !fresh ? waiting(kept, wayOf(allowed)) : undefined;
    const problem = wait ?? allowed?.saved?.problem;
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
      ...(file.clearing(p.id) ? { clearing: true } : {}),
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
      still.at === link.at &&
      sameRepo(still.repo, link.repo) &&
      isPrivate(kept, link.repo) === keyed
    ) {
      const allowed = {
        repo: still.repo,
        link: still.since,
        linkedAt: still.at,
        allowedAt: Math.round(now()),
        ...(keyed ? { key: true as const } : {}),
      };
      kept.projects.set(projectId, allowed);
      file.save(kept, projectId);
    }
    return view(projectId);
  }

  /** A saved key, until it is replaced or removed. */
  const same = (used: GithubKeyFile) => sameKey(used, keys.held(used.account));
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
   * is for this repository, and for the project as long as its repository and title stay.
   */
  async function link(cmd: Extract<PullsRequest, { type: "link" }>, confirm: Confirm) {
    const p = projectOf(cmd.projectId);
    const account = accountOf(cmd.repo);
    const stopped = (why: GithubStop) => view(p.id, [], why);
    if (!untouched(p, cmd.revision, "github")) return stopped("changed");
    if (!keys.held(account)) return stopped("missing");
    if (!(await ask(confirm, linkPrompt(cmd.repo, p.title)))) return stopped("cancelled");
    return serial(queueOf(account), () => readAndLink(cmd, account, stopped));
  }
  async function readAndLink(
    cmd: Omit<Extract<PullsRequest, { type: "link" }>, "type">,
    account: string,
    stopped: (why: GithubStop) => PullsResult,
    by?: { agent: string; holds: () => boolean },
  ) {
    open();
    const p = projectOf(cmd.projectId);
    const used = keys.held(account);
    if (!used) return stopped("missing");
    const wait = waiting(file.load(), account);
    if (wait) return stopped(wait.reason);
    if (within(used.refusedAt, pauseMs, now())) return stopped("refused");
    // What agents write about the project meanwhile is no reason to refuse this (B141).
    const newest = () => untouched(projectOf(p.id), cmd.revision, "github");
    const holds = () => same(used) && !!newest() && (by?.holds() ?? true);
    const got = await guarded({ projectId: p.id, account }, holds, async (options) => {
      const secret = await keys.open(used);
      options.signal.throwIfAborted();
      if (!secret) return "locked" as const;
      const read = await readRepository(cmd.repo, { ...options, key: { account, secret } });
      return shows(secret, read) ? "unreadable" : read;
    });
    if (got === "locked" || got === "unreadable") return stopped(got);
    // The key went, or the project changed, while GitHub was asked.
    const late = () => stopped(keys.held(account) ? "changed" : "missing");
    if (got === "stopped") return late();
    limitOf(account).note(got.quota, got.problem);
    keys.note(used, got.key);
    if (got.problem?.reason === "public") published(cmd.repo);
    if (!got.remote) return stopped(got.problem?.reason ?? "unreadable");
    const left = holds() && newest();
    if (!left) return late();
    try {
      await o.record(p.id, left.revision, got.remote, by?.agent);
    } catch (error) {
      if (error instanceof Conflict || error instanceof SyncClosed) return stopped("changed");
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
      if (!secret || !shows(secret, read)) return read;
      // None of it is kept, but that the repository is public still ends the key's part.
      const reason = read.saved.problem?.reason === "public" ? "public" : "unreadable";
      return { ...read, ...failed(reason) };
    }).finally(() => {
      if (again) refreshed.set(projectId, now());
    });
    // Ended by turning it off, by a new link or key or by a crashed page: what stands now is the answer.
    if (got === "stopped") return view(projectId, itemIds);
    const { problem } = got.saved;
    limitOf(account).note("quota" in got ? got.quota : undefined, problem);
    if (used && problem?.reason !== "locked") keys.note(used, "key" in got ? got.key : undefined);
    if (!holds()) return view(projectId, itemIds);
    if (problem?.reason === "public") {
      published(allowed.repo);
      return view(projectId, itemIds, "public");
    }
    const kept = file.load();
    if (!isDeepStrictEqual(got.saved, saved)) {
      kept.projects.set(projectId, { ...allowed, saved: got.saved });
      file.note(kept, projectId);
    }
    // It worked. That it used up GitHub's limit is for the next read to say.
    return view(projectId, itemIds, undefined, !problem);
  }

  /** The saved keys, as the window may know them. */
  function known(stopped?: GithubStop): GithubKeysResult {
    const list = keys.list();
    // A use like any other, so what a permission left behind is tried again too.
    if (file.clearing()) file.load();
    return githubKeysResult.parse({
      secure: keys.secure(),
      keys: list,
      ...(keys.clearing() ? { clearing: true } : {}),
      ...(stopped ? { stopped } : {}),
    });
  }
  async function saveKey(account: string, confirm: Confirm) {
    if (!keys.secure()) return known("unsealed");
    if (!(await ask(confirm, savePrompt(account)))) return known("cancelled");
    const stopped = await keys.take(account, open);
    if (stopped && stopped !== "uncleared") return known(stopped);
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
    return known(stopped);
  }
  /** Nothing here throws once the owner said yes: first the reads end, then the key goes. */
  async function removeKey(account: string, confirm: Confirm) {
    if (!keys.exists(account)) return known();
    if (!(await ask(confirm, removePrompt(account)))) return known("cancelled");
    halt("Key removed", (one) => one.account === account);
    const kept = file.load();
    const used = [...kept.projects].filter(([, allowed]) => wayOf(allowed) === account);
    if (used.length)
      end(
        used.map(([id]) => id),
        kept,
      );
    keys.remove(account);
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
      if (!itemIds) return view(p.id);
      const items = itemNumbers(p);
      if (!itemIds.some((id) => items.has(id))) throw Error("Unknown item");
      if (cmd.type === "status") return view(p.id, itemIds);
      const allowed = permission(p);
      const queue = allowed?.key ? queueOf(accountOf(allowed.repo)) : p.id;
      return serial(queue, () => check(p.id, itemIds, !!cmd.refresh));
    },
    /**
     * Links the private repository that the project's own folder belongs to, for an agent on this
     * computer (PH-186). It isn't on any channel: agentLinks.ts alone calls it, with a name that it
     * read from the folder. It needs a key that the owner saved for the account.
     */
    async linkFor(
      cmd: { projectId: string; revision: number; repo: string },
      by: { agent: string; holds: () => boolean },
    ): Promise<GithubStop | undefined> {
      open();
      const { id } = projectOf(cmd.projectId);
      const account = accountOf(cmd.repo);
      if (!keys.held(account)) return "missing";
      const stopped = (why: GithubStop) => view(id, [], why);
      const run = () => readAndLink(cmd, account, stopped, by);
      return (await serial(queueOf(account), run)).stopped;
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
    /** What GitHub last said of commits, from what is kept. It asks nothing (B164). */
    told(p: Project): Pulled[] {
      const { saved } = permission(p) ?? {};
      return (saved?.pulls ?? []).map(({ sha, state, into }) => ({
        id: sha,
        merged: state === "merged",
        repo: saved?.repo ?? "",
        ...(into ? { into } : {}),
      }));
    },
    /** Stops every read under way, as when the page crashes. */
    cancel: () => halt("Stopped"),
    /** The window has closed: nothing is read, asked or kept from here on. What had to go is tried once more. */
    stop() {
      closed = true;
      halt("Stopped");
      if (file.clearing()) file.load();
      if (keys.clearing()) keys.tidy();
    },
  };
}
