import type { GithubKey, GithubStop, PullsResult } from "../contracts/pulls";
import { fullDay, timeOf } from "./dates";
import { problemWords, pullWords, quotable } from "./pulls";

/**
 * Everything the owner reads about reading GitHub and the GitHub key, in one
 * place (B67). Plain and short: none of it needs GitHub's documentation. The
 * prompts are native, and the rest is for the window.
 */

/** The account or organization a repository belongs to. A key covers one. */
export const accountOf = (repo: string) => (repo.split("/")[0] ?? "").toLowerCase();

/** The longest name GitHub's form takes for a key. */
const keyNameMax = 40;
/**
 * GitHub's form for a new key, filled in: text to copy, never a link Hub opens.
 * The account and the month tell one key from the next in GitHub's own list.
 */
export function keyAddress(account: string, now: Date) {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const room = keyNameMax - `Project Hub  ${month}`.length;
  const fields = new URLSearchParams({
    name: `Project Hub ${account.slice(0, room)} ${month}`,
    description: "Lets Project Hub show pull requests and their checks",
    target_name: account,
    expires_in: "90",
    pull_requests: "read",
    actions: "read",
    statuses: "read",
  });
  return `https://github.com/settings/personal-access-tokens/new?${fields}`;
}
/** How to make a key, step by step, beside `keyAddress`. */
export const keySteps = (account: string) => [
  "Copy the address and open it in your browser. GitHub shows a form that's already filled in.",
  `Check that the resource owner is ${account}.`,
  "Choose “Only select repositories” and pick the private ones you want to see in Hub.",
  "Check that pull requests, Actions and commit statuses are set to read, and don't add any other permissions.",
  "Click “Generate token” and copy the key.",
  "Come back here and press “Paste key”. Hub takes the key from the clipboard.",
];
/** What to know before making one. */
export const keyNotes = [
  "A key doesn't work for a repository you were only invited to. The repository has to be yours or belong to an organization you're in.",
  "For an organization, one of its owners may have to approve the key first.",
  "If GitHub says the name is taken, change it. Any name will do.",
  "The key expires after 90 days. Hub reminds you a week before, if GitHub gives it the date.",
];

/** What a native prompt says, and its button beside Cancel. */
export type Prompt = { message: string; detail: string; yes: string };
const paragraphs = (...lines: string[]) => lines.join("\n\n");
/** A project by its title, which an agent can write: it can't end the quotation or start a line. */
const projectNamed = (title: string) => `“${quotable(title, 60)}”`;

export function allowPrompt(repo: string, title: string, keyed: boolean): Prompt {
  const learns =
    "GitHub can see which pull requests and commits Hub asks for, your internet address, the time, and that the program is Project Hub.";
  return {
    message: `Show pull requests from ${repo}?`,
    detail: paragraphs(
      `When you open a review or an issue in ${projectNamed(title)}, or press Refresh, Hub will read this repository's pull requests and their checks from GitHub. It never changes anything there.`,
      keyed
        ? `This repository is private, so Hub sends your saved GitHub key for ${accountOf(repo)} each time. ${learns} Hub sends no files or project details.`
        : `${learns} Hub sends no key, file or project details.`,
      "You only have to allow this once for this project and repository. If you turn it off, unlink the repository or link another one, Hub stops and deletes what it read.",
    ),
    yes: "Allow",
  };
}
export const linkPrompt = (repo: string, title: string): Prompt => ({
  message: `Link the private repository ${repo}?`,
  detail: paragraphs(
    `Hub asks GitHub for this repository once, with your saved key for ${accountOf(repo)}, and links it to ${projectNamed(title)}. If the project already has a linked repository, this one replaces it and Hub stops reading the old one.`,
    "The project's history keeps its name, main branch and number of stars and open issues. That means they're also in backups and exports, and agents with full access can read them.",
  ),
  yes: "Link",
});
export const savePrompt = (account: string): Prompt => ({
  message: `Save your GitHub key for ${account}?`,
  detail: paragraphs(
    `Hub uses the key to read pull requests and their checks from your private repositories under ${account}, and sends it only to GitHub.`,
    "Hub encrypts the key you copied for your user account on this computer, then clears the clipboard. You won't be able to see the key in Hub again. Clipboard history or sync may still have a copy.",
    "Hub can't tell whether a key can also change things on GitHub, so only save one that's set to read.",
    "Nothing is sent now. If you already saved a key for this account, this one replaces it.",
  ),
  yes: "Save key",
});
export const removePrompt = (account: string): Prompt => ({
  message: `Remove your GitHub key for ${account}?`,
  detail: paragraphs(
    "Hub deletes the key, stops reading the private repositories it was for, and deletes the pull requests it read from them.",
    "The key itself still works until you delete it on GitHub.",
  ),
  yes: "Remove key",
});

/** One line about a key. */
export function keyWords({ account, state, endsAt }: GithubKey) {
  const day = endsAt === undefined ? "soon" : `on ${fullDay(endsAt)}`;
  const again = "Make a new one and save it.";
  switch (state) {
    case "missing":
      return `No GitHub key is saved for ${account}.`;
    case "saved":
      return `Read with your GitHub key for ${account}.`;
    case "soon":
      return `Your GitHub key for ${account} expires ${day}. ${again}`;
    case "ended":
      return `Your GitHub key for ${account} has expired. ${again}`;
    case "refused":
      return `GitHub refused your key for ${account}. It may have expired or been deleted. ${again}`;
  }
}
/** Said after removing a key whose file can't be deleted just now. */
export const keyClearing =
  "Hub no longer uses the key you removed, but it hasn't been able to delete the key's file yet. It will keep trying. If Hub closes before that works, the key will be back next time, so remove it again then.";
/** Why nothing came of saving a key or linking a repository. */
export const stopWords: Record<GithubStop, string> = {
  ...problemWords,
  cancelled: "Nothing was changed.",
  changed: "The project or its key has changed. Try again.",
  missing: "Save a GitHub key for this account first.",
  nokey: "There's no GitHub key on the clipboard. Copy the key and try again.",
  older:
    "The key you copied is an older type that can change things on GitHub, so Hub didn't save it. It's still on the clipboard. Make a new one.",
  unsealed: "This computer can't store a key securely, so Hub won't save one.",
  unsaved: "Hub couldn't save the key. It's still on the clipboard, so try again.",
  uncleared:
    "The key is saved, but Hub couldn't clear the clipboard. Copy something else, so the key isn't left there.",
};

/**
 * A key in the list of keys, in a few words: its account stands beside them. Only
 * one with a file is in that list, so a missing one is there and can't be read.
 */
export function keyState({ state, endsAt }: GithubKey) {
  if (state === "missing") return "Can't be read";
  if (state === "ended") return "Has ended";
  if (state === "refused") return "Refused by GitHub";
  return endsAt === undefined ? "Saved" : `Saved, ends ${fullDay(endsAt)}`;
}
/** Where setting up a private repository goes on after something stopped it. */
export function setupStep(stopped: GithubStop): "key" | "link" | "public" | "none" {
  if (stopped === "unsealed") return "none";
  if (stopped === "public") return "public";
  const key = ["missing", "nokey", "older", "unsaved", "classic", "refused", "locked"];
  return key.includes(stopped) ? "key" : "link";
}
/** The same when Hub asked with a key, which a private repository needs anyway. */
const keyedDenied = "GitHub won't show this repository. It may have been renamed or deleted.";
/** The same line while setting up, with what to do when it isn't on screen already. */
export function setupWords(stopped: GithubStop) {
  const said = stopWords[stopped];
  // GitHub answers the same for a name that doesn't exist and one the key can't see.
  if (stopped === "reach")
    return "GitHub didn't find this repository with your key. Check the name first. Then make sure on GitHub that the key covers this repository, can read pull requests, Actions and commit statuses, and has been approved.";
  if (stopped === "limited") return `${said} Try again in an hour.`;
  if (stopped === "blocked") return `${said} Try again in a few minutes.`;
  if (stopped === "denied") return `${keyedDenied} Check its name.`;
  if (stopped === "unsealed") return `${said} Public repositories work without one.`;
  return ["offline", "slow", "unreadable"].includes(stopped) ? `${said} Try again.` : said;
}

/** What an agent hears when GitHub gave nothing for its project's repository, with a key or without (PH-186). */
export function linkStopped(why: Exclude<GithubStop, "changed">, repo: string) {
  const account = accountOf(repo);
  if (why === "missing")
    return `GitHub doesn't show ${repo}. It's private, or it was renamed or deleted, and Hub has no key for ${account}. If it's private, the owner can add one: in the project's Details, open Git and GitHub, then choose Private repository. Nothing was linked.`;
  const later = why === "limited" || why === "offline" || why === "slow";
  return `${later ? `${stopWords[why]} Try again later.` : `${setupWords(why)} Tell the owner.`} Nothing was linked.`;
}

/**
 * The way on from a notice: allow reading, link a repository, fix the key, renew
 * one that still works, or set the repository up as private.
 */
export type PullsNext = "allow" | "link" | "key" | "renew" | "private";
/** The project's key is one GitHub can't be asked with. */
const useless = ({ key }: PullsResult) =>
  !!key && ["missing", "ended", "refused"].includes(key.state);
/**
 * The one line above the pull requests of some work, with the way on when there
 * is one, so a key or a failure is said once and not on every row. Undefined when
 * all is well, and for a project the owner has not set up unless an agent linked
 * a pull request.
 */
export function pullsNotice(r: PullsResult): { text?: string; next?: PullsNext } | undefined {
  const { access, key, linked, problem, stopped } = r;
  if (access === "unlinked") return linked ? { next: "link" } : undefined;
  if (access === "off") {
    if (stopped === "public")
      return {
        text: "This repository is public now, so Hub can read it without a key.",
        next: "allow",
      };
    if (!linked) return undefined;
    return key && useless(r) ? { text: keyWords(key), next: "key" } : { next: "allow" };
  }
  if (key && useless(r)) return { text: keyWords(key), next: "key" };
  if (problem) {
    const { reason, until } = problem;
    const text = problemWords[reason];
    if (until !== undefined) return { text: `${text} Try again after ${timeOf(until)}.` };
    if (reason === "denied") return key ? { text: keyedDenied } : { text, next: "private" };
    return ["refused", "reach", "classic", "locked"].includes(reason)
      ? { text, next: "key" }
      : { text };
  }
  return key?.state === "soon" ? { text: keyWords(key), next: "renew" } : undefined;
}
/** The last read fell short, so what shows may be old. */
export const fellShort = (r: PullsResult) => !!r.problem || !!r.stopped || useless(r);
/** Said on a check with no pull request to show. Never "none" while Hub has not been able to look. */
export function noPulls(r: PullsResult) {
  if (r.access !== "on" || r.rows.length) return undefined;
  if (r.elsewhere) return pullWords.elsewhere;
  if (fellShort(r)) return undefined;
  return r.at === undefined ? pullWords.unread : pullWords.none;
}
