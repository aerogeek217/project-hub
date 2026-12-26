import type { GithubKey, GithubStop, PullsResult } from "../contracts/pulls";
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
  "Copy the address and open it in your browser. GitHub shows a form that is already filled in.",
  `Check that the resource owner is ${account}.`,
  "Choose “Only select repositories” and pick the private ones you want to see in Hub.",
  "Check the permissions: pull requests, Actions and commit statuses, all set to read. Add nothing else.",
  "Click “Generate token” and copy the key.",
  "Come back here and press “Paste key”. Hub takes the key from the clipboard.",
];
/** What to know before making one. */
export const keyNotes = [
  "A key can't cover a repository you were only invited to. It has to be yours, or belong to an organization you are in.",
  "For an organization, one of its owners may have to approve the key first.",
  "If GitHub says the name is taken, change it. Any name will do.",
  "The key ends after 90 days. Hub says so a week before, if GitHub gives it the date.",
];

/** What a native prompt says, and its button beside Cancel. */
export type Prompt = { message: string; detail: string; yes: string };
const paragraphs = (...lines: string[]) => lines.join("\n\n");
/** A project by its title, which an agent can write: it can't end the quotation or start a line. */
const projectNamed = (title: string) => `“${quotable(title, 60)}”`;

export function allowPrompt(repo: string, title: string, keyed: boolean): Prompt {
  const learns =
    "GitHub learns which pull requests and commits Hub asks about, your internet address, the time, and that the program is Project Hub.";
  return {
    message: `Show pull requests from ${repo}?`,
    detail: paragraphs(
      `When you open a review or an issue in ${projectNamed(title)}, or press Refresh, Hub will read this repository's pull requests and their checks from GitHub. It never changes anything there.`,
      keyed
        ? `This repository is private, so Hub sends your saved GitHub key for ${accountOf(repo)} each time. ${learns} Hub sends no files or project details.`
        : `${learns} Hub sends no key, file or project details.`,
      "This is asked once for this project and repository. Turning it off, unlinking the repository or linking another ends it and deletes what was read.",
    ),
    yes: "Allow",
  };
}
export const linkPrompt = (repo: string, title: string): Prompt => ({
  message: `Link the private repository ${repo}?`,
  detail: paragraphs(
    `Hub asks GitHub for this repository once, with your saved key for ${accountOf(repo)}, and links it to ${projectNamed(title)}. Another repository linked to the project now is replaced, and Hub stops reading it.`,
    "Its name, main branch and numbers of stars and open issues are kept in the project's history, so they are also in backups, exports and what agents with full access can read.",
  ),
  yes: "Link",
});
export const savePrompt = (account: string): Prompt => ({
  message: `Save your GitHub key for ${account}?`,
  detail: paragraphs(
    `Hub reads pull requests and their checks from your private repositories under ${account} with it, and sends it only to GitHub.`,
    "Hub takes the key you copied, locks it away for your user account on this computer and then clears the clipboard. It never shows it again. Clipboard history or sync may still keep a copy.",
    "Hub can't tell whether a key can also change things on GitHub, so save only one that is set to read.",
    "Nothing is sent now. A key saved for this account before is replaced.",
  ),
  yes: "Save key",
});
export const removePrompt = (account: string): Prompt => ({
  message: `Remove your GitHub key for ${account}?`,
  detail: paragraphs(
    "Hub deletes the key, stops reading the private repositories it was for, and deletes the pull requests it read from them.",
    "The key still works until you delete it on GitHub too.",
  ),
  yes: "Remove key",
});

const dayOf = (at: number) => new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(at);
const timeOf = (at: number) => new Intl.DateTimeFormat("en-GB", { timeStyle: "short" }).format(at);
/** One line about a key. */
export function keyWords({ account, state, endsAt }: GithubKey) {
  const day = endsAt === undefined ? "soon" : `on ${dayOf(endsAt)}`;
  const again = "Make a new one and save it.";
  switch (state) {
    case "missing":
      return `No GitHub key is saved for ${account}.`;
    case "saved":
      return `Read with your GitHub key for ${account}.`;
    case "soon":
      return `Your GitHub key for ${account} ends ${day}. ${again}`;
    case "ended":
      return `Your GitHub key for ${account} has ended. ${again}`;
    case "refused":
      return `GitHub refused your key for ${account}. It may have ended or been deleted. ${again}`;
  }
}
/** Said after removing a key whose file can't be deleted just now. */
export const keyClearing =
  "Hub no longer uses the key you removed. It couldn't delete its file yet, and keeps trying. If Hub closes before that works, the key is back next time. Remove it again then.";
/** Why nothing came of saving a key or linking a repository. */
export const stopWords: Record<GithubStop, string> = {
  ...problemWords,
  cancelled: "Nothing was changed.",
  changed: "The project or its key changed meanwhile. Try again.",
  missing: "Save a GitHub key for this account first.",
  nokey: "There is no GitHub key on the clipboard. Copy the key and try again.",
  older:
    "The key you copied is of an older kind that can change things on GitHub, so Hub didn't take it. It is still on the clipboard. Make a new one.",
  unsealed: "This computer can't lock a key away safely, so Hub won't save one.",
  unsaved: "Hub couldn't save the key, which is still on the clipboard. Try again.",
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
  return endsAt === undefined ? "Saved" : `Saved, ends ${dayOf(endsAt)}`;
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
    return "GitHub didn't find this repository with your key. Check the name first. Then check on GitHub that the key covers it, that it can read pull requests, Actions and commit statuses, and that it has been approved.";
  if (stopped === "limited") return `${said} Try again in an hour.`;
  if (stopped === "blocked") return `${said} Try again in a few minutes.`;
  if (stopped === "denied") return `${keyedDenied} Check its name.`;
  if (stopped === "unsealed") return `${said} Public repositories work without one.`;
  return ["offline", "slow", "unreadable"].includes(stopped) ? `${said} Try again.` : said;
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
