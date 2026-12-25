import { dirname, join, resolve } from "node:path";
import {
  type CommitFacts,
  type CommitsTask,
  commitsTask,
  type FilesState,
  type FolderFacts,
  type Standing,
  type Unsure,
} from "../contracts/commits";
import { type Location, LocationError } from "../contracts/locations";
import { samePath, within } from "../core/paths";
import { filesOf } from "./gitCheckout";
import { Budget, CantTell, Folder, Settings, whyOf } from "./gitFiles";
import { History, mainBranch, Refs, refName } from "./gitHistory";
import { Objects } from "./gitObjects";
import { inspectLocation } from "./locations";

/**
 * What a project's linked Git folders say about some commits (B164, ADR 0081): whether the main
 * branch has them, whether a branch of a remote does, and whether everything is committed where one
 * is checked out. It reads and never writes, runs no Git and asks no server.
 */
/** What a repository's format needs a reader to know that doesn't change what Hub reads of it. */
const known = new Set([
  "noop",
  "noop-v1",
  "partialclone",
  "worktreeconfig",
  "preciousobjects",
  "relativeworktrees",
]);
/** The settings of a repository, when it keeps its history the way Hub can read. */
export function settingsOf(git: Folder, own = "") {
  const text = git.read("config", 1024 * 1024)?.data.toString() ?? "";
  let settings = new Settings(text);
  if (settings.on("extensions.worktreeconfig", false)) {
    const more = git.read(`${own}config.worktree`, 1024 * 1024);
    if (more) settings = new Settings(`${text}\n${more.data.toString()}`);
  }
  for (const [name, value] of settings.extensions()) {
    const plain =
      known.has(name) ||
      (name === "objectformat" && value === "sha1") ||
      (name === "refstorage" && value === "files");
    if (!plain) throw new CantTell("format");
  }
  return settings;
}

/** The commit a folder is at, or nothing when it has none yet. */
export function headOf(git: Folder, refs: Refs, own = "") {
  const text = git.read(`${own}HEAD`, 1024)?.data.toString().trim();
  if (text === undefined) throw new CantTell("broken");
  if (/^[a-f0-9]{40}$/.test(text)) return { text, id: text };
  const name = /^ref:\s*(refs\/heads\/.+)$/.exec(text)?.[1];
  if (!name || !refName(name))
    throw new CantTell(/^[a-f0-9]{64}$/.test(text) ? "format" : "broken");
  return { text, id: refs.at(name), branch: name.slice(11) };
}

/** Whether the files in one folder are as the commit it is at has them. Read again once if it moved. */
export function uncommitted(
  git: Folder,
  objects: Objects,
  refs: Refs,
  folder: { path: string; device: bigint },
  /** The part of the Git folder that is this folder's alone, such as "worktrees/one/". */
  own = "",
): FilesState {
  for (let again = false; ; again = true) {
    try {
      const settings = settingsOf(git, own);
      if (settings.on("core.bare", false) && !own) throw new CantTell("format");
      if (settings.get("core.worktree") !== undefined) throw new CantTell("format");
      const { text, id } = headOf(git, refs, own);
      const tree = id && objects.commit(id)?.tree;
      if (!tree) throw new CantTell("broken");
      const part = own ? new Folder(join(git.path, own), git.device, git.budget) : git;
      const at = () => {
        const info = part.stat("index");
        return `${info?.ino}:${info?.size}:${info?.mtimeNs}`;
      };
      const index = at();
      const state = filesOf({ ...folder, own: part, shared: git, settings, tree });
      if (headOf(git, refs, own).text !== text || at() !== index) throw new CantTell("moving");
      return state;
    } catch (error) {
      if (again || whyOf(error) !== "moving") throw error;
    }
  }
}

type Checkout = { own: string; path?: string; id?: string };
/**
 * The folders Git has checked the repository out in. A working folder of its own is only looked
 * into inside a folder the owner linked, and only when its own file points back here.
 */
async function checkouts(
  { path, device }: { path: string; device: bigint },
  git: Folder,
  refs: Refs,
  linked: readonly Location[],
) {
  const all: Checkout[] = [];
  const settings = settingsOf(git);
  if (!settings.on("core.bare", false)) all.push({ own: "", path, id: headOf(git, refs).id });
  for (const { name, kind } of git.list("worktrees", 1000) ?? []) {
    if (kind !== "folder") continue;
    if (all.length > 200) throw new CantTell("big");
    const own = `worktrees/${name}/`;
    let id: string | undefined;
    try {
      ({ id } = headOf(git, refs, own));
    } catch {
      continue;
    }
    if (!id) continue;
    const to = git
      .read(`${own}gitdir`, 32 * 1024)
      ?.data.toString()
      .trim();
    if (!to) continue;
    const place = dirname(resolve(join(git.path, own), to));
    const { platform } = process;
    const mine = linked.find((l) => l.platform === platform && within(place, l.path, platform));
    if (!mine) {
      all.push({ own, id });
      continue;
    }
    try {
      // The folder it is in is still the one the owner linked, and no link leads out of that.
      await inspectLocation(mine.path, "folder", mine);
      const found = await inspectLocation(place, "folder");
      if (found.device !== String(device)) throw new CantTell("broken");
      const back = new Folder(place, device, git.budget).read(".git", 32 * 1024);
      const said = /^gitdir:\s*(.+?)\s*$/.exec(back?.data.toString() ?? "")?.[1];
      if (!said || !samePath(resolve(place, said), join(git.path, "worktrees", name), platform))
        throw new CantTell("broken");
      all.push({ own, path: place, id });
    } catch (error) {
      // Someone deleted the folder, so nothing in it waits to be committed.
      if (error instanceof LocationError && error.code === "missing") continue;
      all.push({ own, id });
    }
  }
  return all;
}

/** A remote's address without what differs between two ways to write the same one. */
const address = (url: string) =>
  url
    .replace(/^[a-z+]+:\/\//i, "")
    .replace(/^[^/@]*@/, "")
    .replace(/[/\\]+$/, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
export const onGitHub = (url: string) => /^(?:ssh\.)?github\.com(?::\d+)?[:/]/.test(address(url));

/**
 * When this computer last heard from the remote about its main branch. A fetch writes down what it
 * found, and Git keeps when a branch of a remote last moved here. A fetch that failed, or that was
 * for another branch, says nothing.
 */
function heardOf(
  git: Folder,
  settings: Settings,
  { remote, name }: { remote: string; name: string },
  now: number,
) {
  const times: number[] = [];
  const url = address(settings.remotes.get(remote) ?? "");
  const alone = settings.remotes.size < 2;
  const trees = (git.list("worktrees", 1000) ?? []).filter(({ kind }) => kind === "folder");
  for (const own of ["", ...trees.map((tree) => `worktrees/${tree.name}/`)]) {
    const file = git.read(`${own}FETCH_HEAD`, 8 * 1024 * 1024);
    const about = file?.data
      .toString()
      .split("\n")
      .some((line) => {
        const said = /^[a-f0-9]{40}\t[^\t]*\tbranch '(.+)' of (.+)$/.exec(line);
        return said?.[1] === name && (alone || address(said[2] ?? "") === url);
      });
    if (file && about) times.push(Number(file.info.mtimeMs));
  }
  const log = (branch: string, which: RegExp) => {
    const text = git.tail(`logs/refs/remotes/${remote}/${branch}`, 8192)?.toString() ?? "";
    const last = text.trimEnd().split("\n").at(-1) ?? "";
    const said = /> (\d{1,12}) [+-]\d{4}(?:\t(.*))?$/.exec(last);
    if (said && which.test(said[2] ?? "")) times.push(Number(said[1]) * 1000);
  };
  log(name, /^/);
  log("HEAD", /^(?:clone|fetch)/);
  const last = Math.max(...times);
  // A time to come is a wrong clock, which says nothing.
  return last > 0 && last <= now + 60_000 ? Math.min(last, now) : undefined;
}

type Asked = { name: string; id?: string; why?: Unsure };

/** What one linked folder says about the commits. */
async function readFolder(
  folder: Location,
  { linked, names }: Pick<CommitsTask, "linked" | "names">,
  budget: Budget,
  now: number,
): Promise<FolderFacts> {
  const nothing = (why: Unsure): FolderFacts => ({ id: folder.id, why, commits: [] });
  let device: bigint;
  try {
    if (folder.kind !== "git" || folder.platform !== process.platform) return nothing("away");
    device = BigInt((await inspectLocation(folder.path, "git", folder)).device);
  } catch {
    return nothing("away");
  }
  const git = new Folder(join(folder.path, ".git"), device, budget);
  const objects = new Objects(git);
  try {
    const settings = settingsOf(git);
    const refs = new Refs(git);
    const history = new History(git, objects);
    const remotes = refs.remotes();
    const main = mainBranch(refs, remotes, settings);
    const asked = names.map((name): Asked => {
      try {
        return { name, id: objects.resolve(name) };
      } catch (error) {
        return { name, why: whyOf(error) };
      }
    });
    const ids = asked.flatMap(({ id }) => id ?? []);
    /** Two that are at the same commits are asked once, as the main branch here and there often are. */
    const asking = new Map<string, Branches>();
    const branches = (tips: Iterable<string>, whole: boolean) => {
      const about = [whole, ...[...tips].sort()].join(" ");
      const one = asking.get(about) ?? new Branches(history, objects, tips, whole, ids);
      asking.set(about, one);
      return one;
    };
    const mine = main.name && refs.at(`refs/heads/${main.name}`);
    const theirs = main.name && remotes.get(`${main.remote}/${main.name}`);
    const here = branches(mine ? [mine] : [], true);
    const there = branches(theirs ? [theirs] : [], true);
    const pushed = branches(new Set(remotes.values()), !refs.damaged);
    const files = await filesAt({ path: folder.path, device }, git, objects, refs, linked, ids);
    const commits = asked.map(({ name, id, why }): CommitFacts => {
      if (!id) {
        const unsure = why ?? "gone";
        return { name, why: unsure, here: unsure, there: unsure, pushed: unsure };
      }
      const state = files(id);
      return {
        name,
        id,
        here: main.name ? here.standing(id) : "nameless",
        there: main.name ? there.standing(id) : "nameless",
        pushed: pushed.has(id),
        ...(state ? { files: state } : {}),
      };
    });
    const urls = [...settings.remotes.values()];
    const some = urls.length > 0 || remotes.size > 0 || settings.included;
    const heard =
      main.remote !== undefined && main.name !== undefined
        ? heardOf(git, settings, { remote: main.remote, name: main.name }, now)
        : undefined;
    return {
      id: folder.id,
      ...(main.name ? { main: main.name } : {}),
      ...(some
        ? {
            remote:
              urls.length && urls.every(onGitHub) ? "github" : urls.length > 1 ? "several" : "one",
          }
        : {}),
      ...(heard === undefined ? {} : { heard: Math.floor(heard) }),
      commits,
    };
  } catch (error) {
    return nothing(whyOf(error));
  } finally {
    objects.close();
  }
}

/** Some branches, asked about commits one after the other. */
class Branches {
  private readonly inside: ReadonlySet<string>;
  private readonly tips: string[] = [];
  private why: Unsure | undefined;
  private readonly met = new Map<string, boolean | Unsure>();
  private readonly stands = new Map<string, Standing>();
  constructor(
    private readonly history: History,
    objects: Objects,
    tips: Iterable<string>,
    whole: boolean,
    ids: readonly string[],
  ) {
    if (!whole) this.why = "broken";
    let inside: ReadonlySet<string> = new Set();
    try {
      for (const tip of tips) {
        const at = objects.meant(tip);
        if (at) this.tips.push(at);
        else this.why = "broken";
      }
      if (ids.length && this.tips.length) inside = history.found(this.tips, ids);
    } catch (error) {
      this.why = whyOf(error);
    }
    this.inside = inside;
  }
  private meet(id: string) {
    const meeting = this.history.meet(this.tips, id);
    const why = meeting.cut ?? this.why;
    this.met.set(id, meeting.inside || (why ?? false));
    return { ...meeting, why };
  }
  has(id: string): boolean | Unsure {
    const met = this.met.get(id);
    if (met !== undefined) return met;
    if (this.inside.has(id)) return true;
    try {
      const { inside, why } = this.meet(id);
      return inside || (why ?? false);
    } catch (error) {
      return whyOf(error);
    }
  }
  standing(id: string): Standing {
    const stands = this.stands.get(id) ?? this.stand(id);
    this.stands.set(id, stands);
    return stands;
  }
  private stand(id: string): Standing {
    const [tip] = this.tips;
    if (this.inside.has(id)) return "in";
    if (!tip) return this.why ?? "none";
    try {
      const meeting = this.meet(id);
      if (meeting.inside) return "in";
      if (this.history.sameFiles(id, meeting)) return "same";
      if (this.history.still(tip, meeting)) return "no";
      return meeting.why ?? "moved";
    } catch (error) {
      return whyOf(error);
    }
  }
}

/** Whether all is committed where each of these commits is checked out. */
async function filesAt(
  folder: { path: string; device: bigint },
  git: Folder,
  objects: Objects,
  refs: Refs,
  linked: readonly Location[],
  ids: readonly string[],
): Promise<(id: string) => FilesState | undefined> {
  const states = new Map<string, FilesState[]>();
  let all: Checkout[];
  try {
    all = await checkouts(folder, git, refs, linked);
  } catch (error) {
    const why = whyOf(error);
    return () => why;
  }
  for (const { own, path, id } of all) {
    if (!id || !ids.includes(id)) continue;
    let state: FilesState = "unlinked";
    if (path !== undefined)
      try {
        state = uncommitted(git, objects, refs, { path, device: folder.device }, own);
      } catch (error) {
        state = whyOf(error);
      }
    states.set(id, [...(states.get(id) ?? []), state]);
  }
  return (id) => {
    const found = states.get(id);
    if (!found) return undefined;
    const has = (...which: FilesState[]) => found.some((state) => which.includes(state));
    if (has("both") || (has("changed") && has("new"))) return "both";
    if (has("changed")) return "changed";
    if (has("new")) return "new";
    return found.find((state) => state !== "clean") ?? "clean";
  };
}

/** What each of a project's Git folders says. It never throws: what can't be read says why. */
export async function readCommits(input: unknown, now = Date.now()): Promise<FolderFacts[]> {
  const { folders, linked, names, milliseconds } = commitsTask.parse(input);
  const budget = new Budget(milliseconds);
  const all: FolderFacts[] = [];
  for (const folder of folders) all.push(await readFolder(folder, { linked, names }, budget, now));
  return all;
}
