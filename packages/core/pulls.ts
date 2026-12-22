import { z } from "zod";
import type { Project } from "../contracts";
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
  let link: { repo: string; since: number } | undefined;
  for (const { github, revision } of p.history) {
    if (github === undefined) continue;
    const since = github && link && sameRepo(link.repo, github.repo) ? link.since : revision;
    link = github ? { repo: github.repo, since } : undefined;
  }
  return link;
}
export const linkedRepo = (p: Project) => repositoryLink(p)?.repo;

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
 * a public repository, and undefined when it does not read as documented. The
 * description is used here to match and goes no further.
 */
export function readPull(
  data: unknown,
  repo: string,
  names: ItemNamer,
  at: number,
): SavedPull | "denied" | undefined {
  const parsed = answer.safeParse(data);
  if (!parsed.success) return undefined;
  const { number, title, body, state, draft, merged_at, closed_at, user, head, base } = parsed.data;
  if (!sameRepo(base.repo.full_name, repo) || base.repo.private) return "denied";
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
/**
 * A commit's check runs and commit statuses, from GitHub's two answers. Leave
 * one out when it was not read: the summary is then partial, or undefined when
 * neither was. With no statuses GitHub calls a commit pending, so they are
 * counted here one by one instead. When GitHub's own word for them all does not
 * fit what it lists, something is missing, and the summary is partial.
 */
export function readChecks(
  sha: string,
  answers: { runs?: unknown; status?: unknown },
  at: number,
): PullChecks | undefined {
  const read = {
    runs: runsAnswer.safeParse(answers.runs).data,
    status: statusAnswer.safeParse(answers.status).data,
  };
  // Another commit's answer is no answer.
  const runs = read.runs?.check_runs.every((r) => r.head_sha === sha) ? read.runs : undefined;
  const status = read.status?.sha === sha ? read.status : undefined;
  if (!runs && !status) return undefined;
  /** What a run says once it ended, or `pending`. Nothing when Hub does not know its status. */
  const saidBy = (run: { status: string; conclusion?: string | null }) => {
    if (run.status === "completed") return run.conclusion ?? "";
    if (waiting.has(run.status)) return "pending";
    return ended.has(run.status) ? run.status : "";
  };
  const each = [
    ...(runs?.check_runs ?? []).map((run) => ({ name: run.name, said: saidBy(run) })),
    ...(status?.statuses ?? []).map((s) => ({ name: s.context, said: s.state })),
  ];
  const states = status?.statuses.map((s) => s.state) ?? [];
  const fits =
    status?.state === "success" ||
    (status?.state === "pending"
      ? !states.length || states.includes("pending")
      : status?.state === "failure" && states.some((state) => ended.has(state)));
  const sum = { passed: 0, skipped: 0, neutral: 0, running: 0, failed: 0 };
  const failing = new Map<string, PullChecks["failing"][number]>();
  let partial =
    !runs ||
    !status ||
    !fits ||
    runs.total_count > runs.check_runs.length ||
    status.total_count > status.statuses.length;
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
  if (!checks || verdict === "unread") return say("Checks not read");
  if (verdict === "partial") return say("Some checks not read");
  if (verdict === "running") return say("Checks still running");
  if (verdict === "none") return say("No checks");
  if (verdict === "failed") {
    const some = checks.failing.some((f) => f.how === "failed");
    const text = some ? "Checks failed" : "Checks did not pass";
    return say(`${text} (${checks.failed})`, checks.failing);
  }
  const rest = [
    ...(checks.skipped ? [`${checks.skipped} skipped`] : []),
    ...(checks.neutral ? [`${checks.neutral} neutral`] : []),
  ];
  const lead = verdict === "passed" ? `Checks passed (${checks.passed})` : "No check passed";
  return say([lead, ...rest].join(", "));
}
/**
 * The same as one line of plain text, for a place that can't set names apart.
 * Each name stands in quotation marks and holds none itself, so it can't end
 * early and pass for Hub's words.
 */
export function checkLine(checks: PullChecks | undefined) {
  const { text, failing } = checkWords(checks);
  const names = failing.map(({ name, how }) => {
    const quoted = `“${name.replace(/\p{Quotation_Mark}/gu, "'")}”`;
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
};
export const pullWords = {
  none: "No pull request linked.",
  elsewhere: "Links to another repository, not checked",
  fork: "From a fork",
  changed: "Changed since this was sent to you",
  missing: "GitHub has no pull request with this number",
  unread: "Not read yet",
};
export const linkedWords = (by: string | undefined) => (by ? `Linked by ${by}` : "Linked");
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
      const { candidate: _named, ...said } = w.raise?.verify ?? {};
      out.set(w.item.id, {
        ...(by ? { by } : {}),
        at: Date.parse(at),
        // Its evidence first, so its links are taken before any the summary mentions.
        text: [said.evidence, ...Object.values(said), w.note].filter(Boolean).join("\n"),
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
