import { onTestFinished } from "vitest";

/**
 * GitHub's API as the pull request reader may use it (B67), in place of
 * `fetch`. It answers from the synthetic pull requests, check runs and statuses
 * given to it, and keeps every call. A request outside the rules is refused
 * and fails the test when it ends, even if the code under test swallows the
 * error: another method, host, repository, path or redirect setting, a header
 * missing, added or with another value, or credentials, a body, a cached answer
 * or no time limit. So does an answer left open, neither read to its end nor
 * given up. Made with a key, it is one private repository: every request must
 * then carry exactly that key, and without one none may carry any. Nothing
 * reaches the network.
 */
export type Trouble =
  | "offline"
  /** The connection drops halfway through the answer. */
  | "cut"
  /** The answer says it is compressed and can't be unpacked. */
  | "broken gzip"
  /** No answer at all, or one that never ends, until the caller gives up. */
  | "slow"
  | "slow body"
  | "oversized"
  | "malformed"
  | "redirect"
  /** Any other status, with its headers and body, which can stall halfway. */
  | { status: number; headers?: Record<string, string>; body?: unknown; stalls?: true };

type Run = { name: string; status: string; conclusion: string | null };
type State = { context: string; state: string };
type ActionRun = Run & {
  id: number;
  workflow_id: number;
  event: string;
  run_number: number;
  run_attempt: number;
};
type Pull = ReturnType<typeof apiPull>;

/** One pull request as GitHub sends it, with fields Hub has no use for. */
export function apiPull(
  number: number,
  more: {
    title?: string;
    body?: string | null;
    branch?: string;
    author?: string | null;
    state?: "open" | "draft" | "merged" | "closed";
    sha?: string;
    /** The repository its branch is in: null once that is deleted. */
    from?: string | null;
    repo?: string;
    private?: boolean;
    endedAt?: string;
  } = {},
) {
  const repo = more.repo ?? "demo/sample";
  const from = more.from === undefined ? repo : more.from;
  const state = more.state ?? "open";
  const ended = state === "merged" || state === "closed";
  const endedAt = more.endedAt ?? "2026-12-21T09:00:00Z";
  const author = more.author === undefined ? "octo-builder" : more.author;
  return {
    url: `https://api.github.com/repos/${repo}/pulls/${number}`,
    html_url: `https://github.com/${repo}/pull/${number}`,
    number,
    state: ended ? "closed" : "open",
    locked: false,
    title: more.title ?? `Change ${number}`,
    user: author === null ? null : { login: author, id: 1, email: "private@example.invalid" },
    body: more.body === undefined ? "UNIQUE-BODY-TEXT" : more.body,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-21T09:00:00Z",
    closed_at: ended ? endedAt : null,
    merged_at: state === "merged" ? endedAt : null,
    draft: state === "draft",
    author_association: "NONE",
    head: {
      ref: more.branch ?? `claude/change-${number}`,
      sha: more.sha ?? shaOf(number),
      repo: from === null ? null : { full_name: from, private: false, fork: from !== repo },
    },
    base: { ref: "main", sha: shaOf(0), repo: { full_name: repo, private: more.private ?? false } },
  };
}
/** A commit ID made from a number. */
export const shaOf = (n: number) => n.toString(16).padStart(40, "c");
export const run = (name: string, conclusion: string | null = "success", status = "completed") => ({
  name,
  status,
  conclusion,
});

/** A workflow run as GitHub lists it. Each workflow has its own number, and each run too. */
export const workflowRun = (
  id: number,
  conclusion: string | null = "success",
  more: Partial<ActionRun> = {},
): ActionRun => ({
  id,
  workflow_id: id,
  name: `Workflow ${id}`,
  event: "pull_request",
  run_number: id,
  run_attempt: 1,
  status: conclusion === null ? "in_progress" : "completed",
  conclusion,
  ...more,
});

/** Every request carries these, with the key if there is one, and no other header. */
const headers = (key?: string) => ({
  accept: "application/vnd.github+json",
  ...(key ? { authorization: `Bearer ${key}` } : {}),
  "user-agent": "Project-Hub",
  "x-github-api-version": "2026-03-10",
});
const forms = {
  list: /^\/pulls\?state=all&sort=updated&direction=desc&per_page=30$/,
  one: /^\/pulls\/([1-9][0-9]{0,8})$/,
  status: /^\/commits\/([a-f0-9]{40})\/status\?per_page=100$/,
  // No key of the kind Hub takes can read this one.
  checks: /^\/commits\/([a-f0-9]{40})\/check-runs\?per_page=100$/,
  // Asked for only with a key.
  repository: /^$/,
  actions: /^\/actions\/runs\?head_sha=([a-f0-9]{40})&per_page=50&exclude_pull_requests=true$/,
  jobs: /^\/actions\/runs\/([1-9][0-9]*)\/jobs\?filter=latest&per_page=100$/,
};
type Form = keyof typeof forms;
const allowed = (key?: string): Form[] =>
  key
    ? ["list", "one", "status", "repository", "actions", "jobs"]
    : ["list", "one", "status", "checks"];
/** A key of the right shape that opens nothing. */
export const fakeKey = (word = "SYNTHETIC") =>
  `github_pat_${word.padEnd(22, "0")}_${"k".repeat(59)}`;

export function fakeGitHub(repo = "demo/sample", key?: string) {
  const hub = {
    /** Latest updated first, as the list is asked for. */
    pulls: [] as Pull[],
    runs: new Map<string, Run[]>(),
    /** Workflow runs by commit, and the jobs of each by its ID. Seen only with a key. */
    actions: new Map<string, ActionRun[]>(),
    jobs: new Map<number, Run[]>(),
    /** What GitHub says of the repository itself. */
    repository: { full_name: repo, private: !!key } as object,
    /** Headers about the key: when it ends, or its scopes. */
    about: {} as Record<string, string>,
    /** GitHub takes the key. */
    takes: true,
    statuses: new Map<string, State[]>(),
    /** GitHub's overall state of a commit, when it is not what its statuses come to. */
    overall: new Map<string, string>(),
    /** What GitHub says it has beyond what it sends, by commit. */
    more: new Map<string, { runs?: number; statuses?: number }>(),
    /** Every path asked for, below the repository, in order. */
    calls: [] as string[],
    /** The most requests in the air at once. */
    together: 0,
    /** Trouble for each path that contains the text, or for all with "". */
    trouble: new Map<string, Trouble>(),
    /** The hourly limit, as sent in headers. */
    left: 60,
    resetsAt: 0,
    /** Chunks handed out of an oversized answer. */
    chunks: 0,
    request: undefined as unknown as typeof fetch,
  };
  const broken: string[] = [];
  /** Answers handed out and not yet read to their end or given up. */
  const open = new Set<{ path: string }>();
  onTestFinished(() => {
    if (broken.length) throw Error(`Requests outside the rules: ${broken.join("; ")}`);
    if (open.size) throw Error(`Answers left open: ${[...open].map((o) => o.path).join("; ")}`);
  });
  const refuse = (why: string): never => {
    broken.push(why);
    throw Error(why);
  };
  function answer(path: string, form: Form, id: string): [number, unknown] {
    if (form === "list") return [200, hub.pulls.slice(0, 30)];
    if (form === "repository")
      return [
        200,
        {
          default_branch: "main",
          open_issues_count: 2,
          stargazers_count: 1,
          temp_clone_token: "UNIQUE-CLONE-TOKEN",
          permissions: { admin: true, push: true, pull: true },
          ...hub.repository,
        },
      ];
    if (form === "actions") {
      const runs = hub.actions.get(id) ?? [];
      const sent = runs.slice(0, 50).map((r) => ({ ...r, head_sha: id, pull_requests: [] }));
      return [
        200,
        { total_count: runs.length + (hub.more.get(id)?.runs ?? 0), workflow_runs: sent },
      ];
    }
    if (form === "jobs") {
      const jobs = hub.jobs.get(Number(id)) ?? [];
      const sha = [...hub.actions].find(([, runs]) => runs.some((r) => r.id === Number(id)))?.[0];
      const sent = jobs
        .slice(0, 100)
        .map((job) => ({ run_id: Number(id), head_sha: sha, steps: ["UNIQUE-STEP-TEXT"], ...job }));
      return [200, { total_count: jobs.length, jobs: sent }];
    }
    if (form === "one") {
      const one = hub.pulls.find((p) => p.number === Number(id));
      return one ? [200, { ...one, merged: !!one.merged_at }] : [404, { message: "Not Found" }];
    }
    const more = hub.more.get(id) ?? {};
    if (form === "checks") {
      const runs = hub.runs.get(id) ?? [];
      const sent = runs.slice(0, 100).map((r) => ({
        ...r,
        head_sha: id,
        output: { title: "Output", summary: "UNIQUE-OUTPUT-TEXT", text: null },
      }));
      return [200, { total_count: runs.length + (more.runs ?? 0), check_runs: sent }];
    }
    const states = hub.statuses.get(id) ?? [];
    const failed = states.some((s) => s.state === "failure" || s.state === "error");
    const passed = states.length > 0 && states.every((s) => s.state === "success");
    return [
      200,
      {
        // As documented: pending while there are no statuses at all.
        state: hub.overall.get(id) ?? (failed ? "failure" : passed ? "success" : "pending"),
        sha: id,
        total_count: states.length + (more.statuses ?? 0),
        statuses: states.slice(0, 100),
        path,
      },
    ];
  }
  /** Rejects with the caller's own reason once it gives up. */
  const never = (signal: AbortSignal) =>
    new Promise<never>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason));
    });
  async function reply(url: string, signal: AbortSignal) {
    const path = url.slice(`https://api.github.com/repos/${repo}`.length);
    const form = allowed(key).find((one) => forms[one].test(path)) ?? refuse(`path ${url}`);
    const id = forms[form].exec(path)?.[1] ?? "";
    hub.calls.push(path);
    await new Promise((done) => setImmediate(done));
    if (signal.aborted) throw signal.reason;
    if (!hub.takes) return send(path, 401, [JSON.stringify({ message: "Bad credentials" })]);
    const trouble = [...hub.trouble].find(([part]) => path.includes(part))?.[1];
    if (trouble === "offline") throw new TypeError("fetch failed", { cause: Error("ENOTFOUND") });
    if (trouble === "redirect")
      throw new TypeError("fetch failed", { cause: Error("unexpected redirect") });
    if (trouble === "slow") return never(signal);
    if (hub.left > 0) hub.left--;
    else if (typeof trouble !== "object")
      return send(path, 403, [JSON.stringify({ message: "API rate limit exceeded" })]);
    if (typeof trouble === "object") {
      const { status, headers: more, body = { message: "No" }, stalls } = trouble;
      const text = JSON.stringify(body);
      return send(path, status, stalls ? [text.slice(0, 1), () => never(signal)] : [text], more);
    }
    if (trouble === "malformed") return send(path, 200, ["<html>Not JSON"]);
    if (trouble === "slow body") return send(path, 200, ["[", () => never(signal)]);
    // As Node's fetch rejects when the connection closes, and when unpacking fails.
    if (trouble === "cut")
      return send(path, 200, ["[", () => terminated("other side closed", "UND_ERR_SOCKET")]);
    if (trouble === "broken gzip")
      return send(path, 200, [() => terminated("incorrect header check", "Z_DATA_ERROR")]);
    if (trouble === "oversized") {
      const chunk = () => {
        hub.chunks++;
        return " ".repeat(256 * 1024);
      };
      return send(path, 200, Array<typeof chunk>(1000).fill(chunk));
    }
    const [status, body] = answer(path, form, id);
    return send(path, status, [JSON.stringify(body)]);
  }
  const terminated = (why: string, code: string) =>
    Promise.reject(new TypeError("terminated", { cause: Object.assign(Error(why), { code }) }));
  /** An answer in pieces, each made when it is asked for. It stays open until its end. */
  function send(
    path: string,
    status: number,
    pieces: (string | (() => string | Promise<never>))[],
    more: Record<string, string> = {},
  ) {
    const one = { path };
    open.add(one);
    let next = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const piece = pieces[next++];
        if (piece === undefined) {
          open.delete(one);
          return controller.close();
        }
        try {
          const text = typeof piece === "string" ? piece : await piece();
          controller.enqueue(new TextEncoder().encode(text));
        } catch (error) {
          open.delete(one);
          throw error;
        }
      },
      cancel: () => {
        open.delete(one);
      },
    });
    return new Response(stream, { status, headers: { ...rate(), ...hub.about, ...more } });
  }
  const rate = () => ({
    "x-ratelimit-limit": "60",
    "x-ratelimit-remaining": String(hub.left),
    "x-ratelimit-reset": String(Math.floor(hub.resetsAt / 1000)),
  });
  let flying = 0;
  hub.request = async (input, init = {}) => {
    if (typeof input !== "string") return refuse("a request that is not a plain address");
    const { origin, username, password, hash } = new URL(input);
    if (origin !== "https://api.github.com" || username || password || hash)
      refuse(`address ${input}`);
    const base = `https://api.github.com/repos/${repo}`;
    if (input !== base && !input.startsWith(`${base}/`)) refuse(`repository ${input}`);
    if (init.method !== "GET") refuse(`method ${init.method}`);
    if (init.body !== undefined) refuse("a body");
    if (init.redirect !== "error") refuse(`redirect ${init.redirect}`);
    if (init.credentials !== "omit") refuse(`credentials ${init.credentials}`);
    if (init.cache !== "no-store") refuse(`cache ${init.cache}`);
    const sent = JSON.stringify([...new Headers(init.headers)]);
    if (sent !== JSON.stringify(Object.entries(headers(key)))) refuse(`headers ${sent}`);
    if (!init.signal) return refuse("no time limit");
    hub.together = Math.max(hub.together, ++flying);
    try {
      return await reply(input, init.signal);
    } finally {
      flying--;
    }
  };
  return hub;
}
