import type { LocationError } from "../contracts/locations";
import type { GithubStop } from "../contracts/pulls";
import { setupWords } from "./githubKey";
import { problemWords, titled } from "./pulls";
import { listed, quoted } from "./requests";

/*
 * What Hub tells an agent that links its project's folder and GitHub repository by itself (PH-186,
 * ADR 0207), and what it asks the owner where the agent may not. Agents read the first, so it says
 * what to do next. A path is only ever the one that the agent sent.
 */
const nothing = "Nothing was linked.";
export const linkWords = {
  kind: `Hub links a folder by its path only if it's a Git repository, so send kind git. For any other folder leave path out, and the owner chooses it. ${nothing}`,
  worktree: `This is a Git worktree or a submodule. Send the main folder of the repository, the one with a .git folder of its own. ${nothing}`,
  drive: `That's a whole drive. Send the main folder of the project's Git repository. ${nothing}`,
  home: `That's the owner's home folder, or a folder above it. Send the main folder of the project's Git repository. ${nothing}`,
  hub: `Hub keeps its own data there. Send the main folder of the project's Git repository. ${nothing}`,
  moved: `The project links this folder already, but it has moved or been replaced since. Send relink with its locationId, and the owner chooses the folder. ${nothing}`,
  changed: `The project's folders, repository or title have changed since the revision you sent. Read the project again, then send this with its new revision. ${nothing}`,
  noFolder: `This project has no Git repository linked. Send attach with kind git and the path of its main folder first. ${nothing}`,
  unread: `Hub couldn't read the project's Git folder. Check with checkLocations that it's there. ${nothing}`,
  noGithub: `Hub can't read an address on GitHub in the project's Git folder. It takes the remote named origin, written as https://github.com/owner/name or git@github.com:owner/name. If the repository is on GitHub all the same, tell the owner, who can link it by its name. ${nothing}`,
  unsure: `Hub couldn't make sure that this folder is outside its own data. Try again later, and tell the owner if it stays that way. ${nothing}`,
  often: `Agents have asked GitHub for many repositories in the last hour, so Hub waits. Try again in an hour. ${nothing}`,
} as const;

/** For an agent that has just added a project. */
export const linkIt =
  "Does this project have a Git repository on this computer? Link it with manageLocation: first attach with kind git and the path of its main folder, then github if it's on GitHub. Hub doesn't ask the owner for either.";

/** Why a folder can't be linked, by what looking at it found. */
export const folderWords: Record<Exclude<LocationError["code"], "available">, string> = {
  missing: `There's no folder at this path. Send the full path. ${nothing}`,
  offline: `The drive of this path isn't connected. ${nothing}`,
  changed: `This isn't a folder, or it has just changed. ${nothing}`,
  inaccessible: `Hub can't open this folder. ${nothing}`,
  unsafe: `Send a full path on this computer. Hub can't use symbolic links, junctions or network shares. ${nothing}`,
  "invalid-git": `This isn't the main folder of a Git repository, the one with a .git folder of its own. ${nothing}`,
  duplicate: `Another project in Hub has this folder. ${nothing}`,
  limit: `The project has 64 folders and repositories, and can't have more. ${nothing}`,
};
export const heldBy = (titles: readonly string[]) =>
  `${listed(titles.map((title) => quoted(title, 60)))} in Hub ${titles.length > 1 ? "have" : "has"} this folder already. Ask the owner if this project should have it too. ${nothing}`;

/** What GitHub calls the repositories of a project's folders, and whether one couldn't be read. */
export type Found = { names: readonly string[]; unread: boolean };
/**
 * After a folder is linked, or when it was already: what the agent can do about GitHub. `github` is
 * how the project stands there. It says only what the action `github` would really do.
 */
export function folderSaid(
  now: "linked" | "already",
  { names, unread }: Found,
  github: "linked" | "unlinked" | "never",
) {
  const next = () => {
    const [repo, ...more] = names;
    if (github === "linked") return "";
    if (unread)
      return " Hub couldn't read all of the project's Git folders, so leave its GitHub repository to the owner.";
    if (!repo) return " It has no address on GitHub that Hub can read, so there's no more to link.";
    if (more.length) return ` ${several(names)}`;
    if (github === "unlinked")
      return " The owner unlinked this project from GitHub, so link that again only if they ask you to.";
    return ` It belongs to ${repo} on GitHub. Link that too: send manageLocation with the action github.`;
  };
  return `${now === "linked" ? "The folder is linked." : "This folder was linked already."}${next()}`;
}
const several = (names: readonly string[]) =>
  `The project's folders belong to more than one repository on GitHub: ${listed([...names])}. The owner chooses which one Hub shows, under Git and GitHub in the project's Details.`;
export const repositorySaid = (now: "linked" | "already", repo: string) =>
  now === "linked"
    ? `${repo} is linked. Hub shows its pull requests once the owner has allowed that for this project.`
    : `${repo} was linked already.`;

export const otherLinked = (linked: string) =>
  `This project is linked to ${linked} on GitHub, and only the owner changes that. If it's wrong, tell them. ${nothing}`;
export const severalFound = (names: readonly string[]) => `${several(names)} ${nothing}`;
/** Why GitHub gave nothing for a repository, asked with a key or without one. */
export function repositoryStopped(why: GithubStop, repo: string) {
  const account = repo.split("/")[0] ?? "";
  if (why === "missing")
    return `GitHub doesn't show ${repo}. It's private, or it was renamed or deleted, and Hub has no key for ${account}. If it's private, the owner can add one: in the project's Details, open Git and GitHub, then choose Private repository. ${nothing}`;
  if (why === "changed") return linkWords.changed;
  if (why === "limited" || why === "offline" || why === "slow")
    return `${problemWords[why]} Try again later. ${nothing}`;
  return `${setupWords(why)} Tell the owner. ${nothing}`;
}

const untouchedFiles = "Linking doesn't copy or change anything in this folder.";
/** What the owner is asked when a folder or repository was unlinked before, or a removed project had it. */
export const againPrompt = {
  folder: (title: string, path: string) =>
    [
      `Link this Git repository to ${titled(title)} again?`,
      `${path}\n\nYou unlinked this folder before, so Hub asks first. ${untouchedFiles}`,
    ] as const,
  /** `removed` are the titles of projects that the owner took out of Hub, which still have the folder. */
  removed: (title: string, path: string, removed: readonly string[]) =>
    [
      `Link this Git repository to ${titled(title)}?`,
      `${path}\n\nYou removed ${listed(removed.map((one) => quoted(one, 60)))} from Hub, but ${removed.length > 1 ? "they're" : "it's"} still linked to this folder, so Hub asks first. You can bring back a project you removed: open Projects, press the three dots and choose Removed projects. ${untouchedFiles}`,
    ] as const,
  repository: (title: string, repo: string) =>
    [
      `Link ${repo} to ${titled(title)}?`,
      `You unlinked this project from GitHub before, so Hub asks first. Hub reads ${repo} from api.github.com once, with your saved key if it's private. It sends no files.`,
    ] as const,
};
