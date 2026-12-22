import { z } from "zod";
import type { Project } from "../contracts";
import { type Remote, remote, repoName } from "../contracts/discovery";
import {
  type PullLimits,
  type PullProblem,
  type PullReason,
  pullLimits,
  type SavedPull,
  type SavedPulls,
  savedPulls,
} from "../contracts/pulls";
import { accountOf } from "../core/githubKey";
import {
  hasFailedJob,
  itemNamer,
  linkedRepo,
  pullRows,
  readActions,
  readChecks,
  readPull,
  readRuns,
  sameRepo,
} from "../core/pulls";
import { metadata } from "./github";

/**
 * Reads pull requests from GitHub (H41, D03; ADR 0044, B67). Every request is a
 * GET to api.github.com for the repository the owner linked, with no cookies,
 * body or redirects, one at a time, within time, size and count limits. A
 * private repository's carry its account's key, and a public one's carry none.
 * The only values that go into a path are that repository, a number and a
 * commit, each checked. There is no function here that writes, and no result or
 * error here holds the key.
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
  /** The saved key of the repository's account, which is private. Without it, a public one. */
  key?: GithubSecret;
};
/** An unsealed key, and the one account it is for. */
export type GithubSecret = { account: string; secret: string };
/** What GitHub said of the key: when it ends, and whether it answered with it or refused it. */
export type KeyNews = { endsAt?: number; taken?: true; refused?: true };
/** What GitHub still allows this internet address, for every project, until `resetsAt`. */
export type PullQuota = { left: number; resetsAt: number };
type Failure = { reason: PullReason | "missing"; until?: number };
/** After one of these GitHub is not asked again in the same read. */
const ends = new Set<Failure["reason"]>([
  "offline",
  "limited",
  "slow",
  "refused",
  "blocked",
  "classic",
  "public",
]);

/** A whole number from a header, or undefined. */
function whole(response: Response, name: string) {
  const value = response.headers.get(name) ?? "";
  return /^[0-9]{1,12}$/.test(value) ? Number(value) : undefined;
}
/** Whether fetch refused a redirect, which is how GitHub answers for a renamed repository. */
const redirected = (error: unknown) =>
  error instanceof Error && error.cause instanceof Error && /redirect/i.test(error.cause.message);

/**
 * When the key ends, from GitHub's header: `2027-03-22 09:00:00 UTC`, with an
 * offset, or as ISO writes it. Its form is not documented, so one Hub can't read
 * says nothing.
 */
function endOf(response: Response) {
  const said = response.headers.get("github-authentication-token-expiration") ?? "";
  const [, day, clock, zone = ""] =
    /^([0-9]{4}-[0-9]{2}-[0-9]{2})[ T]([0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.[0-9]+)? ?(UTC|Z|[+-][0-9]{2}:?[0-9]{2})$/.exec(
      said,
    ) ?? [];
  const offset = /^[+-]/.test(zone) ? zone.replace(/:?(..)$/, ":$1") : "Z";
  const at = Date.parse(`${day}T${clock}${offset}`);
  return at >= 0 ? at : undefined;
}
const timedOut = (error: unknown) => error instanceof Error && error.name === "TimeoutError";
/** Whether an answer could not be unpacked. Fetch gives it as a lost connection, with the cause. */
const garbled = (error: unknown) =>
  error instanceof Error &&
  error.cause instanceof Error &&
  "code" in error.cause &&
  /^(?:Z_|ZSTD_|ERR__)/.test(String(error.cause.code));

function connection(repo: string, options: PullsOptions, limits: PullLimits) {
  const { key, request = fetch, now = Date.now } = options;
  if (key && accountOf(repo) !== key.account) throw Error("The key is for another account");
  const news: KeyNews = {};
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
      // After several refused keys GitHub turns a good one away too, for a while.
      if (key && /login attempts exceeded/i.test(String(said?.message)))
        return { reason: "blocked", until: until(now() + limits.blockedMs) };
      if (status === 429 || /rate limit/i.test(String(said?.message)))
        return { reason: "limited", until: until() };
      return { reason: key ? "reach" : "denied" };
    }
    if (status === 404) return { reason: "missing" };
    if (status === 401 && key) {
      news.refused = true;
      return { reason: "refused" };
    }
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
        headers: { ...headers, ...(key ? { Authorization: `Bearer ${key.secret}` } : {}) },
      });
      const end = key && endOf(response);
      if (end !== undefined) news.endsAt = end;
      // GitHub names scopes only for the older kind of key, whose scopes can write.
      if (key && response.headers.get("x-oauth-scopes")?.trim()) {
        news.refused = true;
        void response.body?.cancel().catch(() => {});
        return { reason: "classic" };
      }
      const left = whole(response, "x-ratelimit-remaining");
      const reset = whole(response, "x-ratelimit-reset");
      if (left !== undefined && reset !== undefined)
        quota = { left, resetsAt: Math.min(reset * 1000, now() + limits.maxWaitMs) };
      if (response.status !== 200) {
        const failure = await refusal(response);
        void response.body?.cancel().catch(() => {});
        return failure;
      }
      if (key) news.taken = true;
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
  return { get, quota: () => quota, news: () => (Object.keys(news).length ? news : undefined) };
}

const repositoryAnswer = z.object({
  full_name: z.string(),
  private: z.boolean(),
  default_branch: z.string(),
  open_issues_count: z.number(),
  stargazers_count: z.number(),
});
/**
 * Reads one private repository's own facts with its account's key, to link it.
 * A public one is refused, as it needs no key. Everything else GitHub sends is
 * dropped, a temporary password for the repository among it.
 */
export async function readRepository(
  name: string,
  options: PullsOptions & { key: GithubSecret },
): Promise<{ remote?: Remote; problem?: PullProblem; quota?: PullQuota; key?: KeyNews }> {
  const repo = repoName.parse(name);
  const limits: PullLimits = { ...pullLimits, ...options.limits };
  const now = options.now ?? Date.now;
  const { get, quota, news } = connection(repo, options, limits);
  const got = await get("", limits.pullBytes);
  options.signal?.throwIfAborted();
  const learned = {
    ...(quota() ? { quota: quota() } : {}),
    ...(news() ? { key: news() } : {}),
  };
  const fail = (reason: PullReason, until?: number) => ({
    problem: { reason, at: now(), ...(until === undefined ? {} : { until }) },
    ...learned,
  });
  if ("reason" in got) return fail(got.reason === "missing" ? "reach" : got.reason, got.until);
  const said = repositoryAnswer.safeParse(got.data).data;
  if (!said) return fail("unreadable");
  if (!sameRepo(said.full_name, repo)) return fail("reach");
  if (!said.private) return fail("public");
  const facts = remote.safeParse({
    repo,
    branch: said.default_branch,
    issues: said.open_issues_count,
    stars: said.stargazers_count,
    at: new Date(now()).toISOString(),
  });
  return facts.success ? { remote: facts.data, ...learned } : fail("unreadable");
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

/** The most requests one read sends. With a key, a few more name the jobs that failed. */
export const mostRequests = (keyed: boolean) =>
  1 + pullLimits.shown + 2 * pullLimits.shown + (keyed ? pullLimits.named : 0);

/**
 * Reads what is not fresh for these items: the project's latest pull requests,
 * a linked one the list leaves out, and the checks of those shown. With a key and
 * no pull request at all, the repository itself, to learn whether it is still
 * private. At most `mostRequests`. Answers with everything to keep, the earlier results it could not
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
): Promise<{ saved: SavedPulls; quota?: PullQuota; key?: KeyNews }> {
  const { project, itemIds, refresh } = input;
  const limits: PullLimits = { ...pullLimits, ...options.limits };
  const now = options.now ?? Date.now;
  // From the owner's own link, so no caller can name another repository.
  const repo = repoName.parse(linkedRepo(project));
  const earlier = input.saved && sameRepo(input.saved.repo, repo) ? input.saved : undefined;
  const keyed = !!options.key;
  const { get, quota, news } = connection(repo, options, limits);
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
      reason: reason !== "missing" ? reason : keyed ? "reach" : "denied",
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
      ? got.data.slice(0, limits.list).map((one) => readPull(one, repo, names, now(), keyed))
      : [undefined];
    const no = (["public", "denied"] as const).find((one) => listed.includes(one));
    if (no) {
      fail({ reason: no });
      return false;
    }
    if (listed.includes(undefined)) fail({ reason: "unreadable" });
    if (Array.isArray(got.data)) at = now();
    for (const pull of listed) if (typeof pull === "object") keep(pull);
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
    const pull = readPull(got.data, repo, names, now(), keyed);
    if (typeof pull === "object" && pull.number === number) keep(pull);
    else fail({ reason: typeof pull === "string" ? pull : "unreadable" });
    return typeof pull !== "string";
  }
  /** Asks for a part of a commit's checks. The pull request was there a moment ago, so only this is missing. */
  async function part(path: string) {
    const got = await ask(path, limits.checkBytes);
    if ("data" in got) return { data: got.data, ended: false };
    const ended = ends.has(got.reason);
    fail(ended ? got : { reason: keyed && got.reason !== "unreadable" ? "reach" : "unreadable" });
    return { data: undefined, ended };
  }
  /** Failed runs whose jobs were asked for, in this read. */
  let named = 0;
  /** What a key can read of a commit's checks: its workflow runs and statuses. */
  async function actions(sha: string) {
    const list = await part(
      `/actions/runs?head_sha=${sha}&per_page=${limits.runs}&exclude_pull_requests=true`,
    );
    const status = list.ended ? undefined : await part(statusOf(sha));
    let ended = list.ended || !!status?.ended;
    const jobs = new Map<number, unknown>();
    for (const run of readRuns(sha, list.data)?.runs.filter(hasFailedJob) ?? []) {
      if (ended || named === limits.named) break;
      named++;
      // Only for the name. Without it the workflow's own does, and nothing else is missing.
      const path = `/actions/runs/${run.id}/jobs?filter=latest&per_page=${limits.checks}`;
      const got = await ask(path, limits.checkBytes);
      if ("data" in got) jobs.set(run.id, got.data);
      else if (ends.has(got.reason)) {
        fail(got);
        ended = true;
      }
    }
    return {
      read: readActions(sha, { runs: list.data, jobs, status: status?.data }, now()),
      ended,
    };
  }
  const statusOf = (sha: string) => `/commits/${sha}/status?per_page=${limits.checks}`;
  /** The check runs and statuses of a public repository's commit. */
  async function checkRuns(sha: string) {
    const runs = await part(`/commits/${sha}/check-runs?per_page=${limits.checks}`);
    const status = runs.ended ? undefined : await part(statusOf(sha));
    return {
      read: readChecks(sha, { runs: runs.data, status: status?.data }, now()),
      ended: runs.ended || !!status?.ended,
    };
  }
  /** The checks and statuses of one's latest commit. False as above. */
  async function checks(pull: SavedPull) {
    const { read, ended } = await (keyed ? actions(pull.sha) : checkRuns(pull.sha));
    // Half an answer replaces an older whole one: it may hold a failure, and never says passed.
    if (read) pulls.set(pull.number, { ...pull, checks: read });
    else fail({ reason: "unreadable" });
    return !ended;
  }

  /** Whether a private repository with no pull request to tell by is public now. False as above. */
  async function stillPrivate() {
    const got = await ask("", limits.pullBytes);
    if ("reason" in got) {
      if (ends.has(got.reason)) fail(got);
      return !ends.has(got.reason);
    }
    if (repositoryAnswer.safeParse(got.data).data?.private !== false) return true;
    fail({ reason: "public" });
    return false;
  }

  async function read() {
    if (refresh) missing = [];
    const again = refresh || stale(at);
    if (again) {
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
    // Then nothing below is asked for either, so the read stays well within its limit.
    if (keyed && again && !done.size && !(await stillPrivate())) return;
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
  const learned = news();
  return {
    saved: savedPulls.parse({
      repo,
      ...(at === undefined ? {} : { at }),
      pulls: kept,
      missing,
      ...(problem ? { problem } : {}),
    }),
    ...(left ? { quota: left } : {}),
    ...(learned ? { key: learned } : {}),
  };
}
