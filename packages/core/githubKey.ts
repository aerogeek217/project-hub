import type { GithubKey, GithubStop } from "../contracts/pulls";
import { problemWords } from "./pulls";

/**
 * Everything the owner reads about reading GitHub and the GitHub key, in one
 * place (B67). Plain and short: none of it needs GitHub's documentation. The
 * prompts are native, and the rest is for the window.
 */

/** The account or organization a repository belongs to. A key covers one. */
export const accountOf = (repo: string) => (repo.split("/")[0] ?? "").toLowerCase();

/** GitHub's form for a new key, filled in: text to copy, never a link Hub opens. */
export function keyAddress(account: string) {
  const fields = new URLSearchParams({
    name: "Project Hub",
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
  "Come back here and save it.",
];
/** What to know before making one. */
export const keyNotes = [
  "For an organization, one of its owners may have to approve the key first.",
  "The key ends after 90 days. Hub tells you a week before.",
];

/** What a native prompt says, and its button beside Cancel. */
export type Prompt = { message: string; detail: string; yes: string };
const paragraphs = (...lines: string[]) => lines.join("\n\n");
const plain = (title: string) => title.replace(/[\p{Cc}\p{Cf}]/gu, " ");

export function allowPrompt(repo: string, title: string, keyed: boolean): Prompt {
  const learns =
    "GitHub learns which pull requests and commits Hub asks about, your internet address, the time, and that the program is Project Hub.";
  return {
    message: `Show pull requests from ${repo}?`,
    detail: paragraphs(
      `When you open a check or an issue in “${plain(title)}”, or press Refresh, Hub will read this repository's pull requests and their checks from GitHub. It never changes anything there.`,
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
    `Hub asks GitHub for this repository once, with your saved key for ${accountOf(repo)}, and links it to “${plain(title)}”.`,
    "Its name, main branch and numbers of stars and open issues are kept in the project's history, so they are also in backups, exports and what agents with full access can read.",
  ),
  yes: "Link",
});
export const savePrompt = (account: string): Prompt => ({
  message: `Save your GitHub key for ${account}?`,
  detail: paragraphs(
    "Hub takes the key you copied, clears the clipboard, and locks the key away for your user account on this computer. It never shows it again. Clipboard history or sync may still keep a copy.",
    "Hub can't tell whether a key can also change things on GitHub, so save only one that is set to read.",
    "Nothing is sent now. A key saved for this account before is replaced.",
  ),
  yes: "Save key",
});
export const removePrompt = (account: string): Prompt => ({
  message: `Remove your GitHub key for ${account}?`,
  detail: paragraphs(
    "Hub deletes the key, stops reading the private repositories it was for, and deletes what it read from them.",
    "The key still works until you delete it on GitHub too.",
  ),
  yes: "Remove key",
});

/** One line about a key. */
export function keyWords({ account, state, endsAt }: GithubKey) {
  const day =
    endsAt === undefined
      ? "soon"
      : `on ${new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(endsAt)}`;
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
/** Why nothing came of saving a key or linking a repository. */
export const stopWords: Record<GithubStop, string> = {
  ...problemWords,
  cancelled: "Nothing was changed.",
  changed: "The project changed meanwhile. Try again.",
  missing: "Save a GitHub key for this account first.",
  nokey: "There is no GitHub key on the clipboard. Copy the key and try again.",
  unsealed: "This computer can't lock a key away safely, so Hub won't save one.",
};
