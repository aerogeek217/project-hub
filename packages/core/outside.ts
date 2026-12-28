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
  /** The folders of this computer that a path can begin with, such as the home folder. */
  folders: readonly string[];
};
/** The way back. What isn't known here stays as it came. */
export type Known = {
  access(alias: string): string | undefined;
  text(token: string): string | undefined;
};

/** What stands in place of a path. A token is letters and digits, so that no contract refuses it. */
export const leftOut = (token: string) => `a path on another computer, left out by Hub (${token})`;
const placeholder = /a path on another computer, left out by Hub \(([0-9a-z]{8,32})\)$/;
/**
 * Where a whole path begins in a line. It's one of a disk, a share, the home folder or a file
 * address, or a slash that nothing is in front of, which leaves the addresses of websites alone.
 */
const begins =
  /file:\/\/|~[\\/]|(?<![\p{L}\p{N}])[a-z]:(?:\\|\/(?!\/))|\\\\[^\\\s]|(?<![\p{L}\p{N}:/])\/\/(?=[^\s/])|(?<![\p{L}\p{N}/.~@_\-)\]])\/(?=[^\s/])/iu;
/** The same without the slash in front, which Hub takes away from what work writes. */
const tidied = /^(?:Users|Volumes|private\/(?:var|tmp)|var\/folders)\/./i;
const tidy = (path: string) =>
  path
    .replaceAll("\\", "/")
    .split("/")
    .filter((part) => part && part !== ".")
    .join("/")
    .toLowerCase();
/** Where a whole path begins in one of those fields, or undefined where there is none. */
export function pathIn(text: string, folders: readonly string[] = []): number | undefined {
  const at = text.search(begins);
  if (at >= 0) return at;
  const plain = tidy(text);
  const inside = folders.some((folder) => {
    const from = tidy(folder);
    return from !== "" && (plain === from || plain.startsWith(`${from}/`));
  });
  return tidied.test(text) || inside ? 0 : undefined;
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
  const at = pathIn(text, keeps.folders);
  // One that came from another computer already stands for something there.
  if (at === undefined || placeholder.test(text)) return text;
  const said = `${text.slice(0, at)}${leftOut(keeps.token(text.slice(at)))}`;
  return said.length <= most(key) ? said : leftOut(keeps.token(text));
}
function withIt(text: string, known: Known): string {
  const found = placeholder.exec(text);
  const kept = found && known.text(String(found[1]));
  return found && kept !== undefined ? text.slice(0, found.index) + kept : text;
}
/** What holds a claim: the ID of an access and then the session, unless it's the owner or a key. */
function holder(client: string, id: (access: string) => string | undefined): string {
  const [access = "", ...rest] = client.split("/");
  if (access === "owner" || access === "desktop-owner" || withKey(access)) return client;
  return [id(access) ?? access, ...rest].join("/");
}
type Does = { path(text: string, key: string): string; client(client: string): string };

/** The fields that name a build, a version or what work writes, wherever in an entry they are. */
const paths = new Set(["build", "candidate", "resources"]);
/** Those of a retest that was moved from one version to another. */
const versions = new Set(["from", "to", "was"]);
/** The same value where nothing in it changes, so that a long history takes no more memory. */
function changed(value: unknown, key: string, inside: string, does: Does): unknown {
  if (typeof value === "string") {
    if (paths.has(key) || (inside === "retest" && versions.has(key))) return does.path(value, key);
    if (key === "grant" || (inside === "lease" && key === "client")) return does.client(value);
    return value;
  }
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const all = value.map((one) => changed(one, key, inside, does));
    return all.some((one, i) => one !== value[i]) ? all : value;
  }
  const all = Object.entries(value).map(
    ([name, one]) => [name, one, changed(one, name, key, does)] as const,
  );
  if (all.every(([, was, is]) => was === is)) return value;
  return Object.fromEntries(all.map(([name, , is]) => [name, is]));
}
const does = {
  out: (keeps: Keeps): Does => ({
    path: (text, key) => without(text, key, keeps),
    client: (client) => holder(client, keeps.alias),
  }),
  back: (known: Known): Does => ({
    path: (text) => withIt(text, known),
    client: (client) => holder(client, known.access),
  }),
};
/** An entry of a project's history, or what is stored of one, as it goes to others. */
export function outside<T extends Pick<Entry, "work">>(entry: T, keeps: Keeps): T {
  const work = changed(entry.work, "work", "", does.out(keeps)) as T["work"];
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
/** The same for what is said in a topic. */
export const talkOutside = (entry: DiscussionEntry, keeps: Keeps) =>
  changed(entry, "", "", does.out(keeps)) as DiscussionEntry;
export const talkInside = (entry: DiscussionEntry, known: Known) =>
  changed(entry, "", "", does.back(known)) as DiscussionEntry;
