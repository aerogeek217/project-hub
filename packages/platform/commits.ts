import { dirname, join, resolve } from "node:path";
import {
  type CommitFacts,
  type CommitsTask,
  commitsTask,
  type FilesState,
  type FolderFacts,
  type Unsure,
  unsure,
} from "../contracts/commits";
import { type Location, LocationError } from "../contracts/locations";
import { samePath, within } from "../core/paths";
import { filesOf } from "./gitCheckout";
import { Budget, CantTell, Folder, linesOf, Settings, whyOf } from "./gitFiles";
import {
  History,
  mainBranch,
  mainOf,
  pointer,
  Refs,
  remoteOf,
  type Whereabouts,
  whereabouts,
} from "./gitHistory";
import { Objects } from "./gitObjects";
import { type Found, Work } from "./gitWork";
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
  let settings = new Settings(text, git.budget);
  if (settings.on("extensions.worktreeconfig", false)) {
    const more = git.read(`${own}config.worktree`, 1024 * 1024);
    if (more) settings = new Settings(`${text}\n${more.data.toString()}`, git.budget);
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
  const text = git.read(`${own}HEAD`, 4096)?.data.toString();
  const { id, to } = pointer(text ?? "");
  if (text !== undefined && id) return { text, id };
  if (text === undefined || !to?.startsWith("refs/heads/")) throw new CantTell("broken");
  return { text, id: refs.at(to), branch: to.slice(11) };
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

type Checkout = { own: string; path?: string; id?: string; branch?: string | undefined };
/**
 * The folders Git has checked the repository out in. A working folder of its own is only looked
 * into inside a folder the owner linked, and only when its own file points back here. One without
 * an ID can't be read, so it may be at any commit.
 */
async function checkouts(
  { path, device }: { path: string; device: bigint },
  git: Folder,
  refs: Refs,
  linked: readonly Location[],
) {
  const all: Checkout[] = [];
  /** The commit one is at. Without any yet there is nothing in it to say something about. */
  const add = (checkout: Pick<Checkout, "own" | "path">) => {
    try {
      const { id, branch } = headOf(git, refs, checkout.own);
      if (id) all.push({ ...checkout, id, branch });
    } catch {
      all.push({ own: checkout.own });
    }
  };
  if (!settingsOf(git).on("core.bare", false)) add({ own: "", path });
  for (const { name, kind } of git.list("worktrees", 1000) ?? []) {
    if (kind !== "folder") continue;
    if (all.length > 200) throw new CantTell("big");
    const own = `worktrees/${name}/`;
    let place: string;
    try {
      const to = git.read(`${own}gitdir`, 32 * 1024)?.data.toString();
      // Without this file it is none of Git's.
      if (to === undefined) continue;
      place = dirname(resolve(join(git.path, own), to.trim()));
    } catch {
      all.push({ own });
      continue;
    }
    const { platform } = process;
    const mine = linked.find((l) => l.platform === platform && within(place, l.path, platform));
    if (!mine) {
      add({ own });
      continue;
    }
    try {
      // The folder it is in is still the one the owner linked, and no link leads out of that.
      await inspectLocation(mine.path, "folder", mine);
      const found = await inspectLocation(place, "folder");
      if (found.device !== String(device)) throw new CantTell("broken");
      const back = new Folder(place, device, git.budget).read(".git", 32 * 1024)?.data.toString();
      const said = back?.startsWith("gitdir:") ? back.slice(7).trim() : "";
      if (!said || !samePath(resolve(place, said), join(git.path, "worktrees", name), platform))
        throw new CantTell("broken");
      add({ own, path: place });
    } catch (error) {
      // Someone deleted the folder, so nothing in it waits to be committed.
      if (error instanceof LocationError && error.code === "missing") continue;
      add({ own });
    }
  }
  return all;
}

/** The parts of a remote's address, without the user's name or a key that may stand in it. */
function parts(url: string) {
  const plain = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const [, host = "", port = "", path = ""] =
    /^(?:[^/]*@)?(\[[^\]/]*\]|[^/:]*)(?::(\d+)(?=\/|$))?[:/]*(.*)$/s.exec(plain) ?? [];
  const place = host.toLowerCase().replace(/^ssh\.(?=github\.com$)/, "");
  const usual = ["", "22", "80", "443", "9418"].includes(port) ? "" : `:${port}`;
  const rest = path
    .replace(/[?#].*$/s, "")
    .replace(/[/\\]+$/, "")
    .replace(/\.git$/i, "");
  return { place: `${place}${usual}`, rest };
}
/** A remote's address without what differs between two ways to write the same one. */
export function address(url: string) {
  const { place, rest } = parts(url);
  // GitHub makes no difference between large and small letters in it.
  return `${place}/${place === "github.com" ? rest.toLowerCase() : rest}`;
}
/** What a repository is called there, as in "me/app", when that is plain letters. */
export const repositoryOf = (url: string) =>
  /(?:^|\/)([\w.-]{1,100}\/[\w.-]{1,100})$/.exec(parts(url).rest)?.[1];
export const onGitHub = (url: string) => address(url).startsWith("github.com/");

/** No line about a branch in FETCH_HEAD is longer, and Git writes one for each it fetched. */
const heardLine = 4096;
const heardBytes = 4 * 1024 * 1024;
/** Whether what the last fetch wrote down is about this branch, from this address. */
export function heardAbout(text: string, branch: string, url: string, budget: Budget) {
  for (const line of linesOf(text)) {
    budget.check();
    // An ID, whether it is to be merged, and "branch 'main' of example.com:demo/app".
    const said = line.length > heardLine ? "" : line.slice(line.indexOf("\t", 41) + 1);
    const end = said.lastIndexOf("' of ");
    if (!said.startsWith("branch '") || end < 0) continue;
    if (said.slice(8, end) === branch && address(said.slice(end + 5)) === url) return true;
  }
  return false;
}
/**
 * When this computer last heard from the remote about its main branch. A fetch writes down what it
 * found, and Git keeps when a branch of a remote last moved here. A fetch that failed, or that was
 * for another branch or from another address, says nothing.
 */
function heardOf(
  git: Folder,
  url: string,
  { remote, name }: { remote: string; name: string },
  now: number,
) {
  const times: number[] = [];
  const trees = (git.list("worktrees", 1000) ?? []).filter(({ kind }) => kind === "folder");
  // The newest first, since the first one about it is enough.
  const files = ["", ...trees.map((tree) => `worktrees/${tree.name}/`)]
    .flatMap((own) => {
      const info = git.stat(`${own}FETCH_HEAD`);
      return info?.isFile() && info.size <= heardBytes ? [{ own, at: Number(info.mtimeMs) }] : [];
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  for (const { own, at } of url ? files : []) {
    const text = git.read(`${own}FETCH_HEAD`, heardBytes)?.data.toString() ?? "";
    if (!heardAbout(text, name, address(url), git.budget)) continue;
    times.push(at);
    break;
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
    /** Every remote, and whether it is on another computer. Only that proves that anything is. */
    const places = new Map<string, Whereabouts>();
    for (const [name, url] of settings.remotes) places.set(name, whereabouts(url));
    for (const name of remotes.keys()) {
      const remote = remoteOf(name, settings.remotes.keys());
      if (!places.has(remote)) places.set(remote, "unknown");
    }
    const which = (place: Whereabouts) =>
      [...places].flatMap(([name, is]) => (is === place ? [name] : []));
    const main = mainBranch(refs, remotes, places);
    const place = main.remote === undefined ? undefined : places.get(main.remote);
    const asked = names.map((name): Asked => {
      try {
        return { name, id: objects.resolve(name) };
      } catch (error) {
        return { name, why: whyOf(error) };
      }
    });
    const ids = asked.flatMap(({ id }) => id ?? []);
    const work = new Work(objects, history, new Set(ids), budget.part(0.6));
    // It keeps some of its history in another folder. Hub doesn't go there.
    const shared = !!git.stat("objects/info/alternates");
    const missing = (why: Unsure): Unsure =>
      shared && ["gone", "broken", "shallow"].includes(why) ? "format" : why;
    /** Two that are at the same commits are asked once, as the main branch here and there often are. */
    const asking = new Map<string, Branches>();
    const branches = (tips: Iterable<string>, whole: boolean) => {
      const about = [whole, ...[...tips].sort()].join(" ");
      const one = asking.get(about) ?? new Branches({ history, objects, work }, tips, whole, ids);
      asking.set(about, one);
      return one;
    };
    const mine = main.name && refs.at(`refs/heads/${main.name}`);
    const theirs = place === "away" && main.name && remotes.get(`${main.remote}/${main.name}`);
    /** The repository this one was copied from, as "upstream" says, when its main branch is known. */
    const from = main.remote !== "upstream" && places.get("upstream") === "away";
    const source = from ? mainOf(refs, remotes, "upstream") : undefined;
    const theirsFrom = source && remotes.get(`upstream/${source}`);
    const here = branches(mine ? [mine] : [], true);
    const there = branches(theirs ? [theirs] : [], true);
    const sent = [...remotes].flatMap(([name, at]) =>
      places.get(remoteOf(name, settings.remotes.keys())) === "away" ? [at] : [],
    );
    const pushed = branches(new Set(sent), !refs.damaged);
    const unknown = which("unknown").length > 0 || (settings.included && !which("away").length);
    const files = await filesAt({ path: folder.path, device }, git, objects, refs, linked, ids);
    const ask = (side: Branches, id: string): Found => {
      const found = side.standing(id);
      const why = unsure.safeParse(found.is);
      return why.success ? { ...found, is: missing(why.data) } : found;
    };
    const commits = asked.map(({ name, id, why }): CommitFacts => {
      if (!id) {
        const unsure = missing(why ?? "gone");
        return { name, why: unsure, here: unsure, there: unsure, pushed: unsure };
      }
      const state = files(id);
      const aside = files(id, main.name);
      const has = pushed.has(id);
      const nameless: Found = { is: "nameless" };
      const on = main.name ? ask(here, id) : nameless;
      const far: Found = !main.name
        ? nameless
        : place !== "away" && unknown
          ? { is: "unplaced" }
          : ask(there, id);
      const at = (objects.commit(id)?.at ?? 0) * 1000;
      return {
        name,
        id,
        ...(at > 0 ? { at } : {}),
        here: on.is,
        there: far.is,
        ...(on.at === undefined ? {} : { cameHere: on.at }),
        ...(far.at === undefined ? {} : { cameThere: far.at }),
        pushed: !has && unknown ? "unplaced" : typeof has === "string" ? missing(has) : has,
        ...(state ? { files: state } : {}),
        ...(aside ? { aside } : {}),
      };
    });
    // The project's own main branch comes first, should the time run out.
    if (theirsFrom) {
      const side = branches([theirsFrom], true);
      for (const one of commits) {
        if (!one.id) continue;
        const { is, at } = ask(side, one.id);
        one.inSource = is;
        if (at !== undefined) one.cameSource = at;
      }
    }
    const urls = which("away").map((name) => settings.remotes.get(name) ?? "");
    /** Where a remote's main branch is, and when this computer last heard about it. */
    const about = (remote: string, name: string) => {
      const url = settings.remotes.get(remote) ?? "";
      const [at, repo] = [address(url), repositoryOf(url)];
      const heard = heardOf(git, url, { remote, name }, now);
      return {
        ...(url && at.length <= 2048 ? { address: at } : {}),
        ...(repo ? { repo } : {}),
        ...(heard === undefined ? {} : { heard: Math.floor(heard) }),
      };
    };
    const remote = urls.length
      ? urls.every(onGitHub)
        ? "github"
        : urls.length > 1
          ? "several"
          : "one"
      : unknown
        ? "one"
        : undefined;
    return {
      id: folder.id,
      ...(main.name ? { main: main.name } : {}),
      ...(place === "away" && main.remote && main.name ? about(main.remote, main.name) : {}),
      ...(source && theirsFrom ? { source: { main: source, ...about("upstream", source) } } : {}),
      ...(remote ? { remote } : which("near").length ? { near: true as const } : {}),
      commits,
    };
  } catch (error) {
    return nothing(whyOf(error));
  } finally {
    objects.close();
  }
}

type Read = { history: History; objects: Objects; work: Work };
/** Some branches, asked about commits one after the other. */
class Branches {
  private readonly inside: ReadonlySet<string>;
  private readonly tips: string[] = [];
  private why: Unsure | undefined;
  private readonly met = new Map<string, boolean | Unsure>();
  private readonly stands = new Map<string, Found>();
  constructor(
    private readonly from: Read,
    tips: Iterable<string>,
    whole: boolean,
    ids: readonly string[],
  ) {
    if (!whole) this.why = "broken";
    let inside: ReadonlySet<string> = new Set();
    try {
      for (const tip of tips) {
        const at = from.objects.meant(tip);
        if (at) this.tips.push(at);
        else this.why = "broken";
      }
      if (ids.length && this.tips.length) inside = from.history.found(this.tips, ids);
    } catch (error) {
      this.why = whyOf(error);
    }
    this.inside = inside;
  }
  private meet(id: string) {
    const meeting = this.from.history.meet(this.tips, id);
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
  standing(id: string): Found {
    const stands = this.stands.get(id) ?? this.stand(id);
    this.stands.set(id, stands);
    return stands;
  }
  private stand(id: string): Found {
    const [tip] = this.tips;
    if (this.inside.has(id)) return { is: "in" };
    if (!tip) return { is: this.why ?? "none" };
    try {
      const meeting = this.meet(id);
      if (meeting.inside) return { is: "in" };
      const treeOf = (name: string) => this.from.objects.commit(name)?.tree;
      if (this.from.history.still(tip, meeting))
        return { is: treeOf(id) === treeOf(tip) ? "empty" : "no" };
      const why = meeting.why ?? meeting.askedCut;
      return why ? { is: why } : this.from.work.standing(id, tip, meeting);
    } catch (error) {
      return { is: whyOf(error) };
    }
  }
}

/**
 * Whether all is committed where each of these commits is checked out, or only where that isn't on
 * the branch `but`.
 */
async function filesAt(
  folder: { path: string; device: bigint },
  git: Folder,
  objects: Objects,
  refs: Refs,
  linked: readonly Location[],
  ids: readonly string[],
): Promise<(id: string, but?: string) => FilesState | undefined> {
  const states: { id: string; branch: string | undefined; state: FilesState }[] = [];
  let all: Checkout[];
  try {
    all = await checkouts(folder, git, refs, linked);
  } catch (error) {
    const why = whyOf(error);
    return () => why;
  }
  for (const { own, path, id, branch } of all) {
    if (!id || !ids.includes(id)) continue;
    let state: FilesState = "unlinked";
    if (path !== undefined)
      try {
        state = uncommitted(git, objects, refs, { path, device: folder.device }, own);
      } catch (error) {
        state = whyOf(error);
      }
    states.push({ id, branch, state });
  }
  /** One that can't be read may be at any of them. */
  const lost: FilesState[] = all.some(({ id }) => !id) ? ["broken"] : [];
  return (id, but) => {
    const found = [
      ...states
        .filter((one) => one.id === id && (but === undefined || one.branch !== but))
        .map(({ state }) => state),
      ...lost,
    ];
    if (!found.length) return undefined;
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
  for (const [i, folder] of folders.entries()) {
    // One that takes long leaves the others their share.
    const share = budget.part(1 / (folders.length - i));
    all.push(await readFolder(folder, { linked, names }, share, now));
  }
  return all;
}
