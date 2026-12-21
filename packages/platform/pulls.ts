import type { Project } from "../contracts";
import { repoName } from "../contracts/discovery";
import {
  type PullLimits,
  type PullReason,
  pullLimits,
  type SavedPull,
  type SavedPulls,
  savedPulls,
} from "../contracts/pulls";
import { itemNamer, linkedRepo, pullRows, readChecks, readPull, sameRepo } from "../core/pulls";
import { metadata } from "./github";

/**
 * Reads pull requests from GitHub (H41, D03; ADR 0044, B67). Every request is a
 * GET to api.github.com for the repository the owner linked, with no
 * credentials, cookies, body or redirects, one at a time, within time, size and
 * count limits. The only values that go into a path are that repository, a
 * number and a commit, each checked. There is no function here that writes.
 */
const origin = "https://api.github.com";
/** The version whose answers this file reads. Without it GitHub picks one, and changes it later. */
const headers = {
  "User-Agent": "Project-Hub",
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2026-03-10",
};

export type PullsOptions = {
  request?: typeof fetch;
  now?: () => number;
  /** Stops the read, as when the window closes. The read then rejects, so nothing is kept. */
  signal?: AbortSignal;
  limits?: Partial<PullLimits>;
};
/** What GitHub still allows this internet address, for every project, until `resetsAt`. */
export type PullQuota = { left: number; resetsAt: number };
type Failure = { reason: PullReason | "missing"; until?: number };
/** After one of these GitHub is not asked again in the same read. */
const ends = new Set<Failure["reason"]>(["offline", "limited", "slow"]);

/** A whole number from a header, or undefined. */
function whole(response: Response, name: string) {
  const value = response.headers.get(name) ?? "";
  return /^[0-9]{1,12}$/.test(value) ? Number(value) : undefined;
}
/** Whether fetch refused a redirect, which is how GitHub answers for a renamed repository. */
const redirected = (error: unknown) =>
  error instanceof Error && error.cause instanceof Error && /redirect/i.test(error.cause.message);

const timedOut = (error: unknown) => error instanceof Error && error.name === "TimeoutError";
/** Whether an answer could not be unpacked. Fetch gives it as a lost connection, with the cause. */
const garbled = (error: unknown) =>
  error instanceof Error &&
  error.cause instanceof Error &&
  "code" in error.cause &&
  /^(?:Z_|ZSTD_|ERR__)/.test(String(error.cause.code));

function connection(repo: string, options: PullsOptions, limits: PullLimits) {
  const request = options.request ?? fetch;
  const now = options.now ?? Date.now;
  const overall = AbortSignal.any([
    AbortSignal.timeout(limits.readMs),
    ...(options.signal ? [options.signal] : []),
  ]);
  let quota: PullQuota | undefined;
  /** GitHub's own time for the next request, at least a minute and at most an hour away. */
  const until = (at = 0) =>
    Math.min(Math.max(at, now() + limits.minWaitMs), now() + limits.maxWaitMs);

  async function refusal(response: Response): Promise<Failure> {
    const { status } = response;
    if (status === 403 || status === 429) {
      const after = whole(response, "retry-after");
      if (after !== undefined) return { reason: "limited", until: until(now() + after * 1000) };
      if (quota?.left === 0) return { reason: "limited", until: until(quota.resetsAt) };
      // A second limit can come with no header, only words in the answer. Words that never
      // come are a slow answer. Any others that can't be read say nothing.
      const words = (error: unknown) => {
        if (timedOut(error)) throw error;
      };
      const said = status === 403 ? await metadata(response, 65536).catch(words) : undefined;
      if (status === 429 || /rate limit/i.test(String(said?.message)))
        return { reason: "limited", until: until() };
      return { reason: "denied" };
    }
    if (status === 404) return { reason: "missing" };
    if (status === 401 || status === 451) return { reason: "denied" };
    return { reason: status >= 500 ? "offline" : "unreadable" };
  }
  async function get(path: string, bytes: number): Promise<{ data: unknown } | Failure> {
    options.signal?.throwIfAborted();
    if (quota?.left === 0 && quota.resetsAt > now())
      return { reason: "limited", until: until(quota.resetsAt) };
    let answered = false;
    try {
      const response = await request(`${origin}/repos/${repo}${path}`, {
        method: "GET",
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.any([overall, AbortSignal.timeout(limits.requestMs)]),
        headers,
      });
      const left = whole(response, "x-ratelimit-remaining");
      const reset = whole(response, "x-ratelimit-reset");
      if (left !== undefined && reset !== undefined)
        quota = { left, resetsAt: Math.min(reset * 1000, now() + limits.maxWaitMs) };
      if (response.status !== 200) {
        const failure = await refusal(response);
        void response.body?.cancel().catch(() => {});
        return failure;
      }
      answered = true;
      return { data: await metadata(response, bytes) };
    } catch (error) {
      options.signal?.throwIfAborted();
      if (timedOut(error)) return { reason: "slow" };
      if (redirected(error)) return { reason: "denied" };
      if (garbled(error)) return { reason: "unreadable" };
      // A connection lost halfway is a TypeError. Anything else is the answer's own fault.
      return { reason: answered && !(error instanceof TypeError) ? "unreadable" : "offline" };
    }
  }
  return { get, quota: () => quota };
}

/**
 * Read again only on Refresh: merged, which is final, with checks read at least
 * an hour later, when there was one and every one was read and had ended. A
 * closed one can be opened again. A failure alone settles nothing, since others
 * may still be running or unread.
 */
function settled({ state, closedAt, checks }: SavedPull, limits: PullLimits) {
  if (state !== "merged" || closedAt === undefined || !checks) return false;
  const { passed, skipped, neutral, failed, running, partial } = checks;
  if (partial || running || !(passed + skipped + neutral + failed)) return false;
  return checks.at >= closedAt + limits.settleMs;
}

/**
 * Reads what is not fresh for these items: the project's latest pull requests,
 * a linked one the list leaves out, and the checks of those shown. At most ten
 * requests. Answers with everything to keep, the earlier results it could not
 * replace included, each with its own time. Asks for no permission: the caller
 * has it already.
 */
export async function readPulls(
  input: {
    project: Project;
    itemIds: readonly string[];
    saved?: SavedPulls;
    /** The owner asked: read it all again. */
    refresh?: boolean;
  },
  options: PullsOptions = {},
): Promise<{ saved: SavedPulls; quota?: PullQuota }> {
  const { project, itemIds, refresh } = input;
  const limits: PullLimits = { ...pullLimits, ...options.limits };
  const now = options.now ?? Date.now;
  // From the owner's own link, so no caller can name another repository.
  const repo = repoName.parse(linkedRepo(project));
  const earlier = input.saved && sameRepo(input.saved.repo, repo) ? input.saved : undefined;
  const { get, quota } = connection(repo, options, limits);
  const names = itemNamer(project);
  const started = now();
  /** Old, never read, or from a clock since set back. */
  const stale = (at: number | undefined) =>
    at === undefined || started - at > limits.freshMs || at > now();
  const pulls = new Map((earlier?.pulls ?? []).map((pull) => [pull.number, pull]));
  let { at, problem } = earlier ?? {};
  let missing = earlier?.missing ?? [];
  let sent = false;
  /** Pull requests this read has already read. */
  const done = new Set<number>();

  const shown = () =>
    pullRows(project, itemIds, { repo, pulls: [...pulls.values()], missing }).rows;
  /** The first problem is the one told, unless a later one ends the read. */
  const fail = ({ reason, until }: Failure) => {
    if (problem && !ends.has(reason)) return;
    problem = {
      reason: reason === "missing" ? "denied" : reason,
      at: now(),
      ...(until === undefined ? {} : { until }),
    };
  };
  /** Sends one request. The first one clears the last read's problem. */
  const ask = async (path: string, bytes: number) => {
    if (!sent) problem = undefined;
    sent = true;
    return get(path, bytes);
  };
  /** Keeps a pull request, and its checks while its latest commit is the same. */
  const keep = (pull: SavedPull) => {
    done.add(pull.number);
    const before = pulls.get(pull.number);
    const checks = before?.sha === pull.sha ? before.checks : undefined;
    pulls.set(pull.number, { ...pull, ...(checks ? { checks } : {}) });
  };

  /** The project's latest pull requests. False when there is no point asking for more. */
  async function list() {
    const got = await ask(
      `/pulls?state=all&sort=updated&direction=desc&per_page=${limits.list}`,
      limits.listBytes,
    );
    if ("reason" in got) {
      fail(got);
      return got.reason === "unreadable";
    }
    const listed = Array.isArray(got.data)
      ? got.data.slice(0, limits.list).map((one) => readPull(one, repo, names, now()))
      : [undefined];
    if (listed.includes("denied")) {
      fail({ reason: "denied" });
      return false;
    }
    if (listed.includes(undefined)) fail({ reason: "unreadable" });
    if (Array.isArray(got.data)) at = now();
    for (const pull of listed) if (pull && pull !== "denied") keep(pull);
    return true;
  }
  /** One pull request the list leaves out. False as above. */
  async function one(number: number) {
    const got = await ask(`/pulls/${number}`, limits.pullBytes);
    if ("reason" in got && got.reason === "missing" && !pulls.has(number)) {
      missing = [...missing, number].slice(-limits.links);
      return true;
    }
    if ("reason" in got) {
      // One read before that GitHub no longer shows keeps its last result, and the rest go on.
      fail(got);
      return got.reason === "unreadable" || got.reason === "missing";
    }
    const pull = readPull(got.data, repo, names, now());
    if (pull && pull !== "denied" && pull.number === number) keep(pull);
    else fail({ reason: pull === "denied" ? "denied" : "unreadable" });
    return pull !== "denied";
  }
  /** The checks and statuses of one's latest commit. False as above. */
  async function checks(pull: SavedPull) {
    const answers: { runs?: unknown; status?: unknown } = {};
    let ended = false;
    for (const [part, path] of [
      ["runs", "check-runs"],
      ["status", "status"],
    ] as const) {
      const got = await ask(
        `/commits/${pull.sha}/${path}?per_page=${limits.checks}`,
        limits.checkBytes,
      );
      if ("data" in got) {
        answers[part] = got.data;
        continue;
      }
      ended = ends.has(got.reason);
      // The pull request was there a moment ago, so it is only this answer that is missing.
      fail(ended ? got : { reason: "unreadable" });
      if (ended) break;
    }
    // Half an answer replaces an older whole one: it may hold a failure, and never says passed.
    const read = readChecks(pull.sha, answers, now());
    if (read) pulls.set(pull.number, { ...pull, checks: read });
    else fail({ reason: "unreadable" });
    return !ended;
  }

  async function read() {
    if (refresh) missing = [];
    if (refresh || stale(at)) {
      if (!(await list())) return;
      // Whatever the list said, the missing ones are asked for again.
      missing = [];
    }
    const asked = new Set<number>();
    while (asked.size < limits.shown) {
      const row = shown().find(({ number, pull, missing }) => {
        if (missing || asked.has(number) || done.has(number)) return false;
        return !pull || refresh || (stale(pull.at) && !settled(pull, limits));
      });
      if (!row) break;
      asked.add(row.number);
      if (!(await one(row.number))) return;
    }
    for (const { pull } of shown())
      if (pull && (refresh || (stale(pull.checks?.at) && !settled(pull, limits))))
        if (!(await checks(pull))) return;
  }
  await read();
  options.signal?.throwIfAborted();

  const first = new Set(shown().map((row) => row.number));
  const kept = [...pulls.values()]
    .sort(
      (a, b) =>
        Number(first.has(b.number)) - Number(first.has(a.number)) ||
        b.at - a.at ||
        b.number - a.number,
    )
    .slice(0, limits.kept);
  const left = quota();
  return {
    saved: savedPulls.parse({
      repo,
      ...(at === undefined ? {} : { at }),
      pulls: kept,
      missing,
      ...(problem ? { problem } : {}),
    }),
    ...(left ? { quota: left } : {}),
  };
}
