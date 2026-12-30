import type { Project } from "../contracts";
import type { DiscussionEntry } from "../contracts/discussions";
import { textLimits } from "../contracts/requests";
import { workEvent } from "../contracts/work";
import { withKey } from "./index";

/*
 * What an entry says outside of the computer it was written on (B106, ADR 0098). The catalog has it
 * as it was written. Two things in it are nobody else's business, so each has another text in its
 * place wherever it goes: a whole path in one of the fields that name a build, a version or what
 * work writes, and the ID of the access that an agent came with. The computer keeps what each stands
 * for, and puts that back where it finds one of its own again, for example in an item that another
 * computer changed since. So an agent keeps its claim, and the owner finds the path where it was.
 *
 * What people and agents write as text goes as they wrote it.
 */
type Entry = Project["history"][number];

/** What a computer keeps for this. Each gives the same for the same, whenever it's asked. */
export type Keeps = {
  /** The random ID that stands for an access. */
  alias(access: string): string;
  /** A short name for a text that has a path in it. */
  token(text: string): string;
  /** The folders of this computer that Hub knows: the home folder and those that projects link to. */
  folders: readonly string[];
};
/** The way back. What isn't known here stays as it came. */
export type Known = {
  access(alias: string): string | undefined;
  text(token: string): string | undefined;
  /** What goes in its place once it's sent again. */
  keeps: Keeps;
};

/** What stands in place of a path. A token is letters and digits, so that no contract refuses it. */
export const leftOut = (token: string) => `a path on another computer, left out by Hub (${token})`;
const placeholder = /a path on another computer, left out by Hub \(([0-9a-z]{8,32})\)$/;
/**
 * Where a whole path begins in a line. It's one of a disk, with or without a slash behind it, a
 * share, the home folder or a file address, one that starts with a name which the computer fills in
 * with a folder, or a slash that nothing is in front of, which leaves the addresses of websites alone.
 */
const begins = new RegExp(
  [
    String.raw`file:[\\/]|~[\\/]|\\\\[^\\\s]|(?<![\p{L}\p{N}:/])//(?=[^\s/])`,
    String.raw`(?<![\p{L}\p{N}])[a-z]:(?:[\\/]|(?=[^\s\\/:][^\\/:]*[\\/]))|^[a-z]:(?=\S)`,
    // As a prompt of Windows, PowerShell and other shells write them. A folder of the project can be
    // called `$id`, so without `env:` only the names count that a system gives its own folders.
    String.raw`%[a-z_][\w()]*%(?=[\\/])|\$\{?env:[\w()]+\}?(?=["']?[\\/])`,
    String.raw`(?<![\p{L}\p{N}\\/])\$\{?(?:HOME|USERPROFILE|(?:LOCAL)?APPDATA|TE?MP|TMPDIR|(?:OLD)?PWD|ONEDRIVE)\}?(?=["']?[\\/])`,
    String.raw`(?<![\p{L}\p{N}\\/.~@_\-)\]%$])[\\/](?=[^\s\\/])`,
  ].join("|"),
  "iu",
);
/**
 * The same behind what may stand in front of a slash elsewhere: an address that opens a file on this
 * computer, as editors have, one of a local server that names a file, and a version with a folder.
 */
const behind = [
  /[a-z][a-z0-9+.-]*:\/\/file\/\S/iu,
  /(?<=\/@fs\/)\S/u,
  /(?<=[@_\-)\]])\/(?:(?:mnt\/|cygdrive\/)?[a-z]\/)?(?:Users|Volumes|private|var\/folders)\/\S/u,
];
/**
 * The same without the slash in front, which older versions of Hub took away from what work writes. A
 * shell on Windows writes a disk as a folder.
 */
const tidied =
  /^(?:(?:mnt|cygdrive)[\\/][a-z]|(?:[a-z][\\/])?(?:Users|Volumes|private[\\/](?:var|tmp)|var[\\/]folders))[\\/]./i;
const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** Where one of this computer's folders is in a text, however it's written there. */
function searchFor(folder: string): RegExp | undefined {
  const all = folder.split(/[\\/]+/).filter((part) => part && part !== "." && part !== "?");
  const disk = /^[a-z]:$/i.test(all[0] ?? "") ? all.shift()?.slice(0, 1) : undefined;
  if (!all.length) return undefined;
  const names = all.map((part) => {
    const inLink = encodeURIComponent(part);
    return inLink === part ? escaped(part) : `(?:${escaped(part)}|${escaped(inLink)})`;
  });
  const drive = disk && `(?:(?:mnt[\\\\/]+|cygdrive[\\\\/]+)?${disk}:?[\\\\/]+)`;
  // A folder of the repository can be called the same. So one on a disk of Windows counts only behind
  // that disk, unless it's among those of the people who use the computer, and a single name never
  // counts by itself.
  const counts = all.length > 1 && (!drive || /^users$/i.test(all[0] ?? ""));
  const front = counts ? drive && `${drive}?` : (drive ?? "^[\\\\/]*");
  const text = `(?<![\\p{L}\\p{N}])[\\\\/]*${front ?? ""}${names.join("[\\\\/]+")}(?![\\p{L}\\p{N}_-])`;
  return new RegExp(text, "iu");
}
const searches = new Map<string, readonly RegExp[]>();
/** With the folders that it is in on its disk, since what else is in those is on this computer too. */
function folderIn(folder: string): readonly RegExp[] {
  const known = searches.get(folder);
  if (known) return known;
  const parts = /^[a-z]:[\\/]/i.test(folder) ? folder.split(/[\\/]+/).filter(Boolean) : [];
  const above = parts.slice(2).map((_, i) => parts.slice(0, i + 2).join("/"));
  const all = [folder, ...above].flatMap((one) => searchFor(one) ?? []);
  searches.set(folder, all);
  return all;
}
/** Where a whole path begins in one of those fields, or undefined where there is none. */
export function pathIn(text: string, folders: readonly string[] = []): number | undefined {
  if (tidied.test(text)) return 0;
  const all = [begins, ...behind, ...folders.flatMap(folderIn)];
  const found = all.map((one) => text.search(one)).filter((at) => at >= 0);
  return found.length ? Math.min(...found) : undefined;
}
/** Whether something in a text looks like a folder or an address, for the owner to look at first. */
export const namesPlace = (text: string) =>
  begins.test(text) || /\b[a-z][a-z0-9+.-]*:\/\/\S|\b[\w.+-]+@[\w-]+\.\w{2,}/i.test(text);
/** How many texts look like that in what is sent, each counted once however often it was saved. */
export function placesIn(sent: Iterable<string>): number {
  const texts = new Set<string>();
  const look = (value: unknown) => {
    if (typeof value === "string") texts.add(value);
    else if (value && typeof value === "object") for (const one of Object.values(value)) look(one);
  };
  for (const one of sent) look(JSON.parse(one));
  return [...texts].filter(namesPlace).length;
}

/** The most that these fields hold, so that what stands in for a path always fits. */
const most = (key: string) => (key === "build" ? textLimits.build : 200);
function without(text: string, key: string, keeps: Keeps): string {
  // One that came from another computer already stands for something there. What is in front of it
  // is looked at all the same.
  const at = pathIn(text.slice(0, placeholder.exec(text)?.index), keeps.folders);
  if (at === undefined) return text;
  const said = `${text.slice(0, at)}${leftOut(keeps.token(text.slice(at)))}`;
  return said.length <= most(key) ? said : leftOut(keeps.token(text));
}
/**
 * Whoever wrote it can have put something in front of what stands for a path. It's only put back
 * where the same would stand for it again, or the path would go out with the next change.
 */
function withIt(text: string, key: string, known: Known): string {
  const found = placeholder.exec(text);
  const kept = found && known.text(String(found[1]));
  if (!found || kept === undefined) return text;
  const whole = text.slice(0, found.index) + kept;
  return without(whole, key, known.keeps) === text ? whole : text;
}
/** What holds a claim: the ID of an access and then the session, unless it's the owner or a key. */
function holder(client: string, id: (access: string) => string | undefined): string {
  const [access = "", ...rest] = client.split("/");
  if (access === "owner" || access === "desktop-owner" || withKey(access)) return client;
  return [id(access) ?? access, ...rest].join("/");
}
/** `its` is what the same text is in another copy, where there is one to compare with. */
type Does = {
  path(text: string, key: string, its?: unknown): string;
  client(client: string, its?: unknown): string;
};
/**
 * The same as another copy has it, and what is known of what stands for something there. Two versions
 * of Hub don't take the same texts for a path, and this one knows other folders than it did (B218).
 */
export type Like = { its: unknown; known: Known };
/**
 * Whether it's the same text in another copy: as it was written, or with what stands here for exactly
 * the rest of it.
 */
function isLike(text: string, its: unknown, known: Known): its is string {
  if (typeof its !== "string") return false;
  if (its === text) return true;
  const found = placeholder.exec(its);
  const kept = found && known.text(String(found[1]));
  return !!found && kept !== undefined && text === its.slice(0, found.index) + kept;
}

/** The fields that name a build, a version or what work writes, wherever in an entry they are. */
const paths = new Set(["build", "candidate", "resources"]);
/** Those of a retest that was moved from one version to another. */
const versions = new Set(["from", "to", "was"]);
/** The same value where nothing in it changes, so that a long history takes no more memory. */
function changed(value: unknown, key: string, inside: string, does: Does, its?: unknown): unknown {
  if (typeof value === "string") {
    if (paths.has(key) || (inside === "retest" && versions.has(key)))
      return does.path(value, key, its);
    if (key === "grant" || (inside === "lease" && key === "client")) return does.client(value, its);
    return value;
  }
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const others = Array.isArray(its) ? its : [];
    const all = value.map((one, i) => changed(one, key, inside, does, others[i]));
    return all.some((one, i) => one !== value[i]) ? all : value;
  }
  const others = its && typeof its === "object" ? (its as Record<string, unknown>) : {};
  const all = Object.entries(value).map(
    ([name, one]) => [name, one, changed(one, name, key, does, others[name])] as const,
  );
  if (all.every(([, was, is]) => was === is)) return value;
  return Object.fromEntries(all.map(([name, , is]) => [name, is]));
}
const does = {
  out: (keeps: Keeps, known?: Known): Does => ({
    path: (text, key, its) => (known && isLike(text, its, known) ? its : without(text, key, keeps)),
    client: (client) => holder(client, keeps.alias),
  }),
  back: (known: Known): Does => ({
    path: (text, key) => withIt(text, key, known),
    client: (client) => holder(client, known.access),
  }),
};
/** An entry of a project's history, or what is stored of one, as it goes to others. */
export function outside<T extends Pick<Entry, "work">>(entry: T, keeps: Keeps, like?: Like): T {
  const its = (like?.its as Pick<Entry, "work"> | undefined)?.work;
  const work = changed(entry.work, "work", "", does.out(keeps, like?.known), its) as T["work"];
  return work === entry.work ? entry : { ...entry, work };
}
/**
 * The same entry as this computer has it. Whoever wrote it can have put something around what stands
 * for a path, so that the path has no room there or isn't one that the field takes. Then it stays as
 * it came, or nothing could read the entry.
 */
export function inside<T extends Pick<Entry, "work">>(entry: T, known: Known): T {
  const work = changed(entry.work, "work", "", does.back(known)) as T["work"];
  if (work === entry.work || !workEvent.safeParse(work).success) return entry;
  return { ...entry, work };
}
/** A part of an entry, such as an item, as it went to others. */
export const partOutside = <T extends object>(part: T, keeps: Keeps, like?: Like): T =>
  changed(part, "", "", does.out(keeps, like?.known), like?.its) as T;
/** The same for what is said in a topic. */
export const talkOutside = (entry: DiscussionEntry, keeps: Keeps, like?: Like) =>
  partOutside(entry, keeps, like);
export const talkInside = (entry: DiscussionEntry, known: Known) =>
  changed(entry, "", "", does.back(known)) as DiscussionEntry;

/** What stands for an access, by its ID, and the paths, by what stands for them. */
export type StandIns = { aliases: Map<string, string>; paths: Map<string, string> };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/**
 * Adds what stands for the accesses and paths of `mine` in `its`, the same as another copy has it. A
 * text that nothing could take for a path has nothing standing for it, so that is another text.
 */
export function learnsFrom(mine: object | undefined, its: unknown, signs: StandIns) {
  const learns: Does = {
    path(text, _key, its) {
      const found = typeof its === "string" && placeholder.exec(its);
      if (!found) return text;
      const [front, rest] = [found.input.slice(0, found.index), text.slice(found.index)];
      const token = String(found[1]);
      if (text === front + rest && /[\\/:]/.test(rest) && !signs.paths.has(token))
        signs.paths.set(token, rest);
      return text;
    },
    client(client, its) {
      const access = client.split("/", 1).join();
      const alias = typeof its === "string" ? its.split("/", 1).join() : "";
      const same = client.slice(access.length) === String(its).slice(alias.length);
      if (holder(client, () => "") !== client && uuid.test(alias) && same)
        if (!signs.aliases.has(access)) signs.aliases.set(access, alias);
      return client;
    },
  };
  changed(mine, "", "", learns, its);
}
