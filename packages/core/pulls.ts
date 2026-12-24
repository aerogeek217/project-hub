import { z } from "zod";
import type { Project } from "../contracts";
import { repoName } from "../contracts/discovery";
import {
  type PullChecks,
  type PullReason,
  type PullRow,
  type PullState,
  pullLimits,
  pullNumber,
  type SavedPull,
  type SavedPulls,
} from "../contracts/pulls";
import { unseen } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { clip } from "./index";
import { itemNumbers, prefixesOf } from "./keys";
import { agentTasks, ownerOf } from "./tiers";

/**
 * Pull request evidence (H41, D03; ADR 0044, B67): which pull request belongs
 * to which work, what GitHub's answers mean, and the words for them. Pure. A
 * match or a result only ever shows a line: nothing in the write rules, the
 * requests or the catalog reads this file.
 */

/** GitHub's names ignore case. `repoName` allows ASCII only, so no other letter folds into one. */
export const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/**
 * The repository the owner linked, the only one Hub reads pull requests from
 * (D03), and the revision that linked it. Reading its facts again keeps the
 * link. Unlinking it, or linking another, ends it, and a later link is new.
 */
export function repositoryLink(p: Project) {
  let link: { repo: string; since: number; at: number } | undefined;
  for (const { github, revision, at } of p.history) {
    if (github === undefined) continue;
    const from =
      github && link && sameRepo(link.repo, github.repo)
        ? { since: link.since, at: link.at }
        : { since: revision, at: Date.parse(at) };
    link = github ? { repo: github.repo, ...from } : undefined;
  }
  return link;
}
export const linkedRepo = (p: Project) => repositoryLink(p)?.repo;
/**
 * The repository someone typed or pasted: `owner/name`, or any address of it on
 * github.com, with or without `.git`. Nothing else, so another host never passes.
 */
export function repositoryNamed(text: string) {
  const typed = text.trim();
  const address =
    /^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/\s]+\/[^/?#\s]+)(?:[/?#]\S*)?$/i;
  const name = (address.exec(typed)?.[1] ?? typed.replace(/\/$/, "")).replace(/\.git$/i, "");
  return repoName.safeParse(name).data;
}

const hidden = new RegExp(unseen.source, "gu");
const piled = new RegExp(`(\\p{M}{${pullLimits.marks}})\\p{M}+`, "gu");
/**
 * Someone else's text as one plain line, at most `max` characters: nothing
 * hidden in it, few marks on any one character, and none at the start, where
 * it would land on what stands before the text.
 */
export function plainLine(text: string, max: number) {
  const line = text
    .replace(/\s/gu, " ")
    .replace(hidden, "")
    .replace(/ {2,}/g, " ")
    .replace(piled, "$1")
    .replace(/^[\p{M} ]+/u, "")
    .trimEnd();
  return line.length > max ? `${clip(line, max - 1)}…` : line;
}

/** Every mark that opens or closes a quotation, and those that look like one. */
const marks =
  /[\p{Quotation_Mark}`\u00b4\u02b9-\u02bf\u02c8\u02ca\u02cb\u02dd\u02ee\u02f4-\u02f6\u05f3\u05f4\u2032-\u2037\u2057\u275b-\u2760\u276e\u276f\u3003\u{1f676}-\u{1f678}]+/gu;
/**
 * Someone else's name inside “ ” of Hub's: one short line with no quotation mark
 * in it, so it can't end early and pass for Hub's words.
 */
export const quotable = (name: string, max: number) =>
  plainLine(name, max).replace(marks, "'") || "No name";
/** A project's title as a native prompt says it: an agent can write one. Titles have 160 characters at most. */
export const titled = (title: string) => `“${quotable(title, 160)}”`;

/**
 * A full pull request address as text. The number must end there: 41x, 41%20,
 * 41,000 and 4.1 are malformed, while 41/files, 41#issuecomment-1 and 41:done
 * are not, and a comma can join two addresses. It can't start in the middle of
 * a word, a path or a query, though a label of its own may stand before it, as
 * in PR=. After a colon, a comma or a bracket it counts even inside a longer
 * address, which does no harm: the number is all that is taken.
 */
const address =
  /(?:(?<![\p{L}\p{N}/=@.%&?#+-])|(?<=(?<![^\s([<"'`])[\p{L}\p{N}_-]{1,40}=))https:\/\/github\.com\/([A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100})\/pull\/([1-9][0-9]{0,8})(?![\p{L}\p{N}\p{M}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800%@=&+-])(?![._~]+[\p{L}\p{N}]|[,:]\p{N})/gu;
/**
 * Pull requests a text links. Only the number of one in `repo` is taken, so
 * agent text never chooses where Hub connects. `elsewhere` says that it links
 * one in another repository, or any at all while no repository is linked.
 */
export function pullLinks(text: string, repo: string | undefined) {
  const numbers = new Set<number>();
  let elsewhere = false;
  for (const [, name = "", number] of text.matchAll(address))
    if (!repo || !sameRepo(name, repo)) elsewhere = true;
    else if (numbers.size < pullLimits.links) numbers.add(Number(number));
  return { numbers: [...numbers], elsewhere };
}

/** A key or an ID as a whole token: PS-1 is not in PS-12, NPS-1 or PS-1.2. */
const token =
  /(?<![\p{L}\p{N}])(?:([A-Za-z][A-Za-z0-9]{1,5})-([1-9][0-9]{0,5})|([0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}))(?![\p{L}\p{N}]|\.[0-9])/gu;
/**
 * Finds the items a pull request names, by key under any prefix the project has
 * had or by full ID. Keys count in capitals, and in any case in a branch, as
 * Hub writes them there. Unknown keys and IDs name nothing. Hidden characters
 * go first, so a title matches as the owner reads it.
 */
export function itemNamer(p: Project) {
  const prefixes = new Set(prefixesOf(p));
  const ids = new Map<string, string>();
  const numbers = new Map<number, string>();
  for (const [id, n] of itemNumbers(p)) {
    ids.set(id.toLowerCase(), id);
    numbers.set(n, id);
  }
  return (pull: { title: string; branch: string; body: string }) => {
    const found = new Set<string>();
    for (const [text, anyCase] of [
      [pull.title, false],
      [pull.branch, true],
      [pull.body, false],
    ] as const)
      for (const [, prefix, number, id] of plainLine(text, text.length).matchAll(token)) {
        const known = prefix && prefixes.has(anyCase ? prefix.toUpperCase() : prefix);
        const item = id ? ids.get(id.toLowerCase()) : known && numbers.get(Number(number));
        if (item) found.add(item);
        if (found.size === pullLimits.names) return [...found];
      }
    return [...found];
  };
}
export type ItemNamer = ReturnType<typeof itemNamer>;

const commit = /^[a-f0-9]{40}$/;
/** What Hub reads of a pull request, listed or alone. Everything else is dropped. */
const answer = z.object({
  number: pullNumber,
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(["open", "closed"]),
  draft: z.boolean().nullish(),
  merged_at: z.string().nullish(),
  closed_at: z.string().nullish(),
  user: z.object({ login: z.string() }).nullish(),
  head: z.object({
    ref: z.string(),
    sha: z.string().regex(commit),
    // Documented as always there, but GitHub sends null once a fork is deleted.
    repo: z.object({ full_name: z.string() }).nullish(),
  }),
  base: z.object({ repo: z.object({ full_name: z.string(), private: z.boolean() }) }),
});
/**
 * One pull request from GitHub's answer: `denied` when it is not one of `repo`,
 * or `repo` is private and was asked for without a key, `public` when it was
 * asked for with a key and needs none, and undefined when it does not read as
 * documented. The description is used here to match and goes no further.
 */
export function readPull(
  data: unknown,
  repo: string,
  names: ItemNamer,
  at: number,
  keyed = false,
): SavedPull | "denied" | "public" | undefined {
  const parsed = answer.safeParse(data);
  if (!parsed.success) return undefined;
  const { number, title, body, state, draft, merged_at, closed_at, user, head, base } = parsed.data;
  if (!sameRepo(base.repo.full_name, repo) || (base.repo.private && !keyed)) return "denied";
  if (keyed && !base.repo.private) return "public";
  const fork = !head.repo || !sameRepo(head.repo.full_name, repo);
  const author = plainLine(user?.login ?? "", pullLimits.author);
  const closedAt = Date.parse(closed_at ?? merged_at ?? "");
  return {
    number,
    title: plainLine(title, pullLimits.title) || "No title",
    ...(author ? { author } : {}),
    branch: plainLine(head.ref, pullLimits.branch) || "No branch name",
    state: state === "open" ? (draft ? "draft" : "open") : merged_at ? "merged" : "closed",
    ...(fork ? { fork: true as const } : {}),
    sha: head.sha,
    ...(state === "closed" && closedAt >= 0 ? { closedAt } : {}),
    // Anyone can open a pull request from a fork, so what it names counts for nothing.
    items: fork ? [] : names({ title, branch: head.ref, body: body ?? "" }),
    at,
  };
}

const total = z.int().nonnegative();
const runsAnswer = z.object({
  total_count: total,
  check_runs: z
    .object({
      name: z.string(),
      head_sha: z.string(),
      status: z.string(),
      conclusion: z.string().nullish(),
    })
    .array(),
});
const statusAnswer = z.object({
  sha: z.string(),
  state: z.string(),
  total_count: total,
  statuses: z.object({ context: z.string(), state: z.string() }).array(),
});
type How = PullChecks["failing"][number]["how"];
type Counted = "passed" | "skipped" | "neutral" | "running";
const waiting = new Set(["queued", "in_progress", "waiting", "requested", "pending", "expected"]);
/** GitHub's conclusions and states. It may add more, and one not here is never a pass. */
const counted = new Map<string, Counted>([
  ["success", "passed"],
  ["skipped", "skipped"],
  ["neutral", "neutral"],
  ["pending", "running"],
]);
const ended = new Map<string, How>([
  ["failure", "failed"],
  ["error", "failed"],
  ["startup_failure", "failed"],
  ["cancelled", "cancelled"],
  ["timed_out", "timed out"],
  ["action_required", "needs action"],
  ["stale", "stale"],
]);
type Said = { name: string; said: string };
/** What a run or a job says once it ended, or `pending`. Nothing when Hub does not know its status. */
function saidBy(one: { status?: string | null; conclusion?: string | null }) {
  const status = one.status ?? "";
  if (status === "completed") return one.conclusion ?? "";
  if (waiting.has(status)) return "pending";
  return ended.has(status) ? status : "";
}
/**
 * A commit's statuses, or undefined when they were not read. With none GitHub
 * calls the commit pending, so they are counted one by one. When its own word
 * for them all does not fit what it lists, something is missing.
 */
function readStatuses(sha: string, data: unknown): { each: Said[]; partial: boolean } | undefined {
  const status = statusAnswer.safeParse(data).data;
  // Another commit's answer is no answer.
  if (status?.sha !== sha) return undefined;
  const states = status.statuses.map((s) => s.state);
  const fits =
    status.state === "success" ||
    (status.state === "pending"
      ? !states.length || states.includes("pending")
      : status.state === "failure" && states.some((state) => ended.has(state)));
  return {
    each: status.statuses.map((s) => ({ name: s.context, said: s.state })),
    partial: !fits || status.total_count > states.length,
  };
}
/** Counts what each check said. A word Hub does not know makes the result partial. */
function tally(each: Said[], cut: boolean, at: number): PullChecks {
  const sum = { passed: 0, skipped: 0, neutral: 0, running: 0, failed: 0 };
  const failing = new Map<string, PullChecks["failing"][number]>();
  let partial = cut;
  for (const { name, said } of each) {
    const kind = counted.get(said);
    const how = ended.get(said);
    if (kind) sum[kind]++;
    else if (how) {
      sum.failed++;
      const one = { name: plainLine(name, pullLimits.check) || "No name", how };
      failing.set(`${how} ${one.name}`, one);
    } else partial = true;
  }
  return {
    at,
    ...sum,
    // Those that failed outright come first.
    failing: [...failing.values()]
      .sort((a, b) => Number(b.how === "failed") - Number(a.how === "failed"))
      .slice(0, pullLimits.failing),
    ...(partial ? { partial: true as const } : {}),
  };
}
/**
 * A commit's check runs and commit statuses, from GitHub's two answers. Leave
 * one out when it was not read: the summary is then partial, or undefined when
 * neither was.
 */
export function readChecks(
  sha: string,
  answers: { runs?: unknown; status?: unknown },
  at: number,
): PullChecks | undefined {
  const all = runsAnswer.safeParse(answers.runs).data;
  const runs = all?.check_runs.every((r) => r.head_sha === sha) ? all : undefined;
  const status = readStatuses(sha, answers.status);
  if (!runs && !status) return undefined;
  const each = (runs?.check_runs ?? []).map((run) => ({ name: run.name, said: saidBy(run) }));
  const cut = !runs || !status || status.partial || runs.total_count > runs.check_runs.length;
  return tally([...each, ...(status?.each ?? [])], cut, at);
}

const id = z.int().positive();
const actionsAnswer = z.object({
  total_count: total,
  workflow_runs: z
    .object({
      id,
      workflow_id: id,
      event: z.string(),
      run_number: id,
      run_attempt: id.nullish(),
      head_branch: z.string().nullish(),
      name: z.string().nullish(),
      head_sha: z.string(),
      status: z.string().nullish(),
      conclusion: z.string().nullish(),
    })
    .array(),
});
const jobsAnswer = z.object({
  jobs: z
    .object({
      run_id: id,
      head_sha: z.string(),
      name: z.string(),
      status: z.string(),
      conclusion: z.string().nullish(),
    })
    .array(),
});
/** Runs started by hand or by another program: each can be for something else, so every one counts. */
const single = new Set(["workflow_dispatch", "repository_dispatch"]);
/**
 * A commit's workflow runs, or undefined when they were not read. Only the
 * latest of a workflow for one event and branch counts, so a new run replaces an
 * older one. One that was skipped replaces only another skipped one: it says
 * nothing of what the earlier run found.
 */
export function readRuns(sha: string, data: unknown) {
  const answer = actionsAnswer.safeParse(data).data;
  if (!answer?.workflow_runs.every((run) => run.head_sha === sha)) return undefined;
  const latest = new Map<string, { run: (typeof answer.workflow_runs)[number]; said: string }>();
  for (const run of answer.workflow_runs) {
    const { workflow_id, event, head_branch, run_number, run_attempt } = run;
    const about = [workflow_id, event, head_branch ?? null, single.has(event) && run_number];
    const key = JSON.stringify(about);
    const said = saidBy(run);
    const other = latest.get(key);
    const later = other
      ? Number(other.said === "skipped") - Number(said === "skipped") ||
        run_number - other.run.run_number ||
        (run_attempt ?? 1) - (other.run.run_attempt ?? 1)
      : 1;
    if (later > 0) latest.set(key, { run, said });
  }
  return {
    runs: [...latest.values()].map(({ run, said }) => ({ id: run.id, name: run.name ?? "", said })),
    partial: answer.total_count > answer.workflow_runs.length,
  };
}
/** Whether a run failed in one of its jobs, which its list of jobs then names. */
export const hasFailedJob = ({ said }: { said: string }) => said === "failure";
/**
 * The same for a private repository, whose list of checks no key can read: each
 * workflow run by its own conclusion, and the commit statuses. `jobs` holds the
 * answers with the jobs of failed runs, by run, and only gives a failure its
 * name: a run counts once, whatever its jobs say.
 */
export function readActions(
  sha: string,
  answers: { runs?: unknown; jobs?: ReadonlyMap<number, unknown>; status?: unknown },
  at: number,
): PullChecks | undefined {
  const list = readRuns(sha, answers.runs);
  const status = readStatuses(sha, answers.status);
  if (!list && !status) return undefined;
  const runs = (list?.runs ?? []).map((run): Said => {
    if (!hasFailedJob(run)) return run;
    const jobs = jobsAnswer.safeParse(answers.jobs?.get(run.id)).data?.jobs ?? [];
    const bad = jobs
      .filter((job) => job.run_id === run.id && job.head_sha === sha)
      .map((job) => ({ name: job.name, said: saidBy(job) }))
      .filter((job) => ended.has(job.said));
    // One that failed outright explains more than those stopped because of it.
    return bad.find((job) => ended.get(job.said) === "failed") ?? bad[0] ?? run;
  });
  const statuses = status?.each ?? [];
  const cut = !list || !status || list.partial || status.partial;
  return {
    ...tally([...runs, ...statuses], cut, at),
    actions: { runs: runs.length, statuses: statuses.length },
  };
}

/**
 * When Hub read a pull request, as it is shown: the older of the two halves. A
 * read of the list renews every pull request in it, and the checks only of those
 * it was for.
 */
export const readAt = ({ at, checks }: Pick<SavedPull, "at" | "checks">) =>
  Math.min(at, checks?.at ?? at);
/** What the checks come to. The one place that says passed, and only with nothing else in the way. */
export function checkVerdict(checks: PullChecks | undefined) {
  if (!checks) return "unread";
  if (checks.failed) return "failed";
  if (checks.partial) return "partial";
  if (checks.running) return "running";
  if (checks.passed) return "passed";
  return checks.skipped || checks.neutral ? "idle" : "none";
}
/**
 * The checks in words. In `failing`, `name` is GitHub's and `how` is Hub's. The
 * window sets them apart and isolates each name, so none passes for Hub's words.
 */
export function checkWords(checks: PullChecks | undefined): {
  text: string;
  failing: PullChecks["failing"];
} {
  const verdict = checkVerdict(checks);
  const say = (text: string, failing: PullChecks["failing"] = []) => ({ text, failing });
  if (!checks || verdict === "unread") return say("Hub hasn't read the checks");
  if (verdict === "partial") return say("Hub hasn't read all the checks");
  // Read with a key, Hub names what it saw, since other checks may exist that it can't see.
  const { actions } = checks;
  const seen = !actions
    ? "Checks"
    : !actions.statuses
      ? "Actions"
      : actions.runs
        ? "Actions and commit statuses"
        : "Commit statuses";
  if (verdict === "running") return say(`${seen} are still running`);
  if (verdict === "none") return say(actions ? "No Actions have run" : "There are no checks");
  if (verdict === "failed") {
    const some = checks.failing.some((f) => f.how === "failed");
    const text = some ? `${seen} failed` : `${seen} didn't pass`;
    return say(`${text} (${checks.failed})`, checks.failing);
  }
  const rest = [
    ...(checks.skipped ? [`${checks.skipped} skipped`] : []),
    ...(checks.neutral ? [`${checks.neutral} neutral`] : []),
  ];
  const none = actions ? "Nothing passed" : "No check passed";
  const lead = verdict === "passed" ? `${seen} passed (${checks.passed})` : none;
  return say([lead, ...rest].join(", "));
}
/**
 * The same as one line of plain text, for a place that can't set names apart.
 * Each name stands in quotation marks and holds none itself.
 */
export function checkLine(checks: PullChecks | undefined) {
  const { text, failing } = checkWords(checks);
  const names = failing.map(({ name, how }) => {
    const quoted = `“${quotable(name, pullLimits.check)}”`;
    return how === "failed" ? quoted : `${quoted} ${how}`;
  });
  return names.length ? `${text}: ${names.join(", ")}` : text;
}

export const stateWords: Record<PullState, string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};
export const problemWords: Record<PullReason, string> = {
  offline: "Couldn't reach GitHub.",
  denied: "GitHub won't show this repository. It may be private or renamed.",
  limited: "GitHub's hourly limit is reached.",
  slow: "GitHub took too long to answer.",
  unreadable: "GitHub's answer was too large or not what Hub expected.",
  refused: "GitHub refused your key. It may have ended or been deleted.",
  blocked: "GitHub is turning sign-ins away for a while, after too many it refused.",
  reach:
    "Your key can't read all of this repository. Check that it covers the repository, that it can read pull requests, Actions and commit statuses, and that it has been approved.",
  classic: "This key is of an older kind that can change things on GitHub. Make a new one.",
  locked: "Hub can't open the saved key on this computer. Save it again.",
  public: "This repository is public, so it needs no key. Link it without one.",
};
export const pullWords = {
  none: "No pull request is linked.",
  elsewhere: "This links to another repository, which Hub didn't look at.",
  fork: "from a fork",
  changed: "It has changed since this was sent to you",
  missing: "GitHub has no pull request with this number.",
  unread: "Hub hasn't read this yet.",
  /** Once beside results read with a key, which can't see them. */
  others: "Checks from other apps aren't shown.",
  /** Turned off while the file that holds the permission and the results can't be changed. */
  clearing:
    "It's off now. Hub couldn't delete what it read yet, and keeps trying. If Hub closes before that works, turn it off again next time.",
};
/** The address as text to copy, never a link. */
export const pullAddress = (repo: string, number: number) =>
  `https://github.com/${repo}/pull/${number}`;

type Delivery = {
  by?: string;
  at: number;
  text: string;
  candidate?: string;
  /** Still what the owner has: not sent back or picked up again since. */
  stands: boolean;
};
/** The latest review of each item asked about: what it said, by whom, and the commit it delivered. */
function deliveries(p: Project, ids: ReadonlySet<string>) {
  const out = new Map<string, Delivery>();
  for (const { work: w, agent, at } of p.history) {
    if (!w || !("item" in w) || !ids.has(w.item.id)) continue;
    if (w.type === "review") {
      const by = plainLine(agent ?? "", 80);
      const { candidate: _named, criteria = [], ...said } = w.raise?.verify ?? {};
      out.set(w.item.id, {
        ...(by ? { by } : {}),
        at: Date.parse(at),
        // Its evidence first, so its links are taken before any the summary mentions.
        text: [said.evidence, ...criteria.map((c) => c.evidence), ...Object.values(said), w.note]
          .filter(Boolean)
          .join("\n"),
        candidate: w.item.candidate,
        stands: true,
      });
    } else if (w.item.stage !== "Review" && w.item.stage !== "Done") {
      const last = out.get(w.item.id);
      if (last) last.stands = false;
    }
  }
  return out;
}

/** The numbers of those that were open when Hub last read them. */
export const openPulls = (rows: readonly PullRow[]) =>
  rows.flatMap(({ number, pull }) =>
    pull?.state === "open" || pull?.state === "draft" ? [number] : [],
  );

/**
 * The pull requests of these items: those a delivered review links, then those
 * that name an item, or an agent's task under it (B59), newest first. A linked
 * number GitHub has nothing for comes last.
 */
export function pullRows(p: Project, itemIds: readonly string[], saved?: SavedPulls) {
  const repo = linkedRepo(p);
  const kept = saved && repo && sameRepo(saved.repo, repo) ? saved : undefined;
  const asked = new Set(itemIds);
  const items = new Map<string, Item>();
  for (const { work: w } of p.history) if (w && "item" in w) items.set(w.item.id, w.item);
  const agent = agentTasks(p);
  const under = (id: string, on: ReadonlySet<string>) => {
    const item = items.get(id);
    return on.has(id) || (!!item && on.has(ownerOf(item, items, agent).id));
  };
  const naming = (on: ReadonlySet<string>) =>
    (kept?.pulls ?? [])
      .filter((pull) => pull.items.some((id) => under(id, on)))
      .sort((a, b) => b.number - a.number);
  const known = new Map((kept?.pulls ?? []).map((pull) => [pull.number, pull]));
  const rows = new Map<number, PullRow>();
  const changed = new Set<number>();
  let elsewhere = false;
  let linked = false;
  for (const [id, d] of deliveries(p, asked)) {
    const links = pullLinks(d.text, repo);
    linked ||= links.numbers.length > 0 || (!repo && links.elsewhere);
    elsewhere ||= !!repo && links.elsewhere;
    for (const number of links.numbers)
      if (!rows.has(number)) rows.set(number, { number, linked: d.by ? { by: d.by } : {} });
    // The commit is compared with what the review links, or else the newest that names the item.
    const candidate = d.candidate?.toLowerCase() ?? "";
    if (!d.stands || !commit.test(candidate)) continue;
    const tied = links.numbers.length
      ? links.numbers.flatMap((number) => known.get(number) ?? [])
      : naming(new Set([id])).slice(0, 1);
    if (tied.some((pull) => pull.sha === candidate)) continue;
    // One closed before the review was sent can't have changed since: the review names another
    // commit, such as the one merging made. The two times come from two clocks.
    for (const pull of tied)
      if (!(pull.closedAt && pull.closedAt <= d.at + pullLimits.clockMs)) changed.add(pull.number);
  }
  for (const { number } of naming(asked)) if (!rows.has(number)) rows.set(number, { number });
  const missing = new Set(kept?.missing);
  const all = [...rows.values()].map((row): PullRow => {
    const pull = known.get(row.number);
    return {
      ...row,
      ...(pull ? { pull } : missing.has(row.number) ? { missing: true as const } : {}),
      ...(changed.has(row.number) ? { changed: true as const } : {}),
    };
  });
  const rank = (row: PullRow) => (row.missing ? 2 : row.linked ? 0 : 1);
  all.sort((a, b) => rank(a) - rank(b) || b.number - a.number);
  return {
    rows: all.slice(0, pullLimits.shown),
    more: Math.max(0, all.length - pullLimits.shown),
    linked,
    elsewhere,
  };
}
