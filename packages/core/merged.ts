import type { Project } from "../contracts";
import {
  type CommitRow,
  type CommitsResult,
  commitLimits,
  type FilesState,
  type FolderFacts,
  type Standing,
  type Unsure,
} from "../contracts/commits";
import type { Named } from "./commitNames";
import { formatKey, itemNumbers } from "./keys";
import { commitWords, folderWords, leftOut, noRemote } from "./mergedWords";
import { workspace } from "./work";

/**
 * What Hub says about the commit a finished issue was handed in with (B164, ADR 0081): whether it
 * is in the main branch, whether a remote has it, and whether files aren't committed. Hub only says
 * what Git's own files prove, and otherwise that it can't tell. Only the main branch of a remote on
 * another computer proves that something is in, and a folder without one never speaks for the others.
 */

/** What GitHub said of a commit, from a pull request that Hub read and kept. */
export type Pulled = {
  /** The last commit of the pull request. */
  id: string;
  merged: boolean;
  /** The branch it goes into, when Hub kept that. */
  into?: string;
};

type Facts = FolderFacts["commits"][number];
type One = { folder: FolderFacts; facts: Facts };
type Main = Pick<CommitRow, "main" | "why">;
/** What is known best first, so the folder that knows most speaks for them all. */
const order = ["in", "same", "undone", "part", "no", "unsure"] as const;
const rank = ({ main }: Main) => order.indexOf(main as (typeof order)[number]);

const stands = (standing: Standing, none: Unsure): Main => {
  switch (standing) {
    case "in":
    case "same":
    case "undone":
    case "part":
    case "no":
      return { main: standing };
    case "none":
      return { main: "unsure", why: none };
    default:
      return { main: "unsure", why: standing };
  }
};
/** Of two folders that say the same, the one that heard from the remote last. */
function best(found: readonly One[], says: (one: One) => Main) {
  const [first] = found
    .map((one) => ({ ...one, said: says(one) }))
    .sort((a, b) => rank(a.said) - rank(b.said) || (b.folder.heard ?? 0) - (a.folder.heard ?? 0));
  return first;
}
const onThis = ({ facts }: One) => stands(facts.here, "nameless");
const isIn = ({ main }: Main) => main === "in" || main === "same";

/** Letters, digits and the plain signs in branch names, so none looks like a word of Hub's. */
const plainName = /^(?!\p{M})(?!.*\p{M}{4})[\p{L}\p{M}\p{N}\-._/+#@=,!&()]+$/u;
/** Characters that count as letters and show nothing. */
const blank = /[\p{Default_Ignorable_Code_Point}\u{13441}\u{13442}]/u;
const nameLength = 60;
/** A branch's name as Hub shows it, or nothing for one that would mislead. It is text from outside. */
export function shownBranch(name: string | undefined) {
  if (!name || !plainName.test(name) || blank.test(name)) return undefined;
  const all = [...name];
  return all.length > nameLength ? `${all.slice(0, nameLength - 1).join("")}…` : name;
}

/** What the folders and the pull requests Hub already keeps say of one issue's commit. */
export function commitRow(
  { item, commit }: Named,
  folders: readonly FolderFacts[],
  pulls: readonly Pulled[] = [],
): CommitRow {
  const all = folders.map((folder) => {
    return { folder, facts: folder.commits.find(({ name }) => name === commit) };
  });
  const found = all.filter((one): one is One => !!one.facts?.id);
  const lost = all.filter(({ facts }) => !facts?.id);
  const whyLost = lost.map(({ folder, facts }) => folder.why ?? facts?.why ?? "broken");
  /** Why a folder that doesn't say it has the commit may still have it. */
  const doubt = whyLost.find((why) => why !== "gone");
  const start = commit.slice(0, 7);
  if (!found.length) {
    const why = doubt ?? whyLost[0] ?? "broken";
    const away = folders.filter((one) => one.remote);
    const [{ main, remote, heard } = {} as Partial<FolderFacts>] = away;
    // The branch may be gone here, and the pull request still names its last commit.
    const fits = new Set(pulls.flatMap(({ id }) => (id.startsWith(commit) ? id : [])));
    const merged = pulls.some(
      ({ id, merged, into }) =>
        merged &&
        fits.size === 1 &&
        fits.has(id) &&
        !!into &&
        away.some(({ main }) => main === into),
    );
    const branch = shownBranch(main);
    return {
      ...{ item, commit: why === "several" ? commit : start },
      ...(why === "gone" && merged ? { main: "pull" as const } : { main: "unsure" as const, why }),
      ...(branch ? { branch } : {}),
      ...(remote ? { remote } : {}),
      ...(heard === undefined ? {} : { heard }),
    };
  }

  const sent = found.filter(({ folder }) => folder.remote);
  const there = best(sent, ({ facts }) => stands(facts.there, "unfetched"));
  const { folder, facts } = there ?? best(found, onThis) ?? (found[0] as One);
  // A branch of another name in another folder is none of its business.
  const here = best(
    found.filter((one) => one.folder.main === folder.main),
    onThis,
  )?.said ?? { main: "unsure", why: "nameless" };
  const mine = pulls.filter(({ id }) => id === facts.id);
  const merged = mine.some((pull) => pull.merged && !!folder.main && pull.into === folder.main);
  /** Without a remote in the folders that have it, another folder may have one. */
  const elsewhere =
    doubt ?? (lost.some((one) => one.folder.remote) ? ("apart" as const) : undefined);

  let said: Main;
  if (there) {
    said = there.said;
    if (merged && !isIn(said) && said.main !== "undone") said = { main: "pull" };
    else if (!isIn(said) && said.main !== "undone" && said.main !== "pull" && isIn(here))
      said = {
        main: here.main === "in" ? "here" : "sameHere",
        // Known to be missing there is all that is to say.
        ...(said.main === "unsure" && said.why ? { why: said.why } : {}),
      };
  } else if (isIn(here))
    said = {
      main: here.main === "in" ? "here" : "sameHere",
      ...(elsewhere ? { why: elsewhere } : {}),
    };
  // Not in the main branch here says little about the one of a folder that can't be asked.
  else said = elsewhere ? { main: "unsure", why: elsewhere } : here;
  const done = isIn(said) || said.main === "pull";
  const pushed = sent.map((one) => one.facts.pushed);
  const nowhere = !!sent.length && !mine.length && pushed.every((one) => one === false);
  // The commit itself is in the main branch here and in no branch there, whatever else is.
  if (said.main === "here" && nowhere && said.why !== "unfetched") said = { main: "here" };
  const away =
    done || pushed.includes(true) || mine.length
      ? undefined
      : !sent.length
        ? elsewhere
          ? ("unsure" as const)
          : ("alone" as const)
        : // Without the remote's main branch here, what else isn't here says little.
          said.why !== "unfetched" && nowhere
          ? ("remote" as const)
          : ("unsure" as const);
  // Once it is in, or can go no further, what waits there belongs to the next issue.
  const over = done || (away === "alone" && isIn(here));
  const files = over ? undefined : filesOf(found.flatMap((one) => one.facts.files ?? []));
  const branch = shownBranch(folder.main);
  return {
    item,
    commit: start,
    ...said,
    ...(branch ? { branch } : {}),
    ...(away ? { away } : {}),
    ...(files ? { files } : {}),
    ...(folder.remote ? { remote: folder.remote } : {}),
    ...(folder.near ? { near: folder.near } : {}),
    ...(folder.heard === undefined ? {} : { heard: folder.heard }),
  };
}
function filesOf(states: readonly FilesState[]): CommitRow["files"] {
  const has = (...which: FilesState[]) => states.some((state) => which.includes(state));
  if (has("both") || (has("changed") && has("new"))) return "both";
  if (has("changed")) return "changed";
  if (has("new")) return "new";
  if (has("unlinked")) return "unlinked";
  return states.some((state) => state !== "clean") ? "unsure" : undefined;
}

/** Whether something is missing, Hub can't tell, or nothing is left to say. */
export function rowKind({ main, why, files }: CommitRow): "missing" | "unsure" | "fine" {
  if (main === "in" || main === "same" || main === "pull") return "fine";
  if (files === "changed" || files === "new" || files === "both") return "missing";
  return why ? "unsure" : "missing";
}
const kinds = ["missing", "unsure"] as const;

/** What Hub found for all of a project's finished issues. `finished` is how many there are. */
export function commitsOf(
  named: readonly Named[],
  folders: readonly FolderFacts[],
  pulls: readonly Pulled[],
  finished: number,
): Omit<CommitsResult, "more"> {
  const about = { looked: named.length, finished };
  const [why] = folders.flatMap((folder) => folder.why ?? []);
  if (why && folders.every((folder) => folder.why)) return { ...about, rows: [], why };
  const [first, ...rest] = folders.flatMap(({ remote, heard }) =>
    remote ? [{ remote, heard }] : [],
  );
  const alone = !first && !why;
  // Without a remote that holds for every commit there, so the list says it once.
  const all = named.flatMap((one) => {
    const { away, ...row } = commitRow(one, folders, pulls);
    if (away !== "alone" || !alone) return away ? { ...row, away } : row;
    return row.main === "here" || row.main === "sameHere" ? [] : row;
  });
  const rows = kinds.flatMap((kind) => all.filter((row) => rowKind(row) === kind));
  if (!first)
    return {
      ...about,
      rows,
      ...(alone ? { alone: true as const } : {}),
      ...(alone && folders.some(({ near }) => near) ? { near: true as const } : {}),
    };
  const heard = [first, ...rest].flatMap((one) => one.heard ?? []);
  return {
    ...about,
    rows,
    remote: rest.some(({ remote }) => remote !== first.remote) ? "several" : first.remote,
    // One that Hub can't tell the age of leaves it open for them all.
    ...(heard.length === rest.length + 1 ? { heard: Math.min(...heard) } : {}),
  };
}

/**
 * The same list for an agent that may read the project: which issues, and what is missing. How many
 * Hub looked at always stands with it, since the others name no commit. It holds no path and no
 * pull request.
 */
export function unmerged(p: Project, found: CommitsResult, offset: number) {
  const { items } = workspace(p);
  const numbers = itemNumbers(p);
  const rows = found.rows.slice(offset, offset + commitLimits.page);
  const notes = [
    found.none && "No Git folder is linked to this project.",
    found.why && folderWords(found.why),
    found.alone && noRemote(found),
    found.more && leftOut(found.more),
  ].filter((note) => !!note);
  return {
    looked: found.looked,
    finished: found.finished,
    ...(notes.length ? { note: notes.join(" ") } : {}),
    // The last fetch or push, which what Hub says of the remote is as old as. Null is not known.
    ...(found.remote
      ? { remoteAsOf: found.heard === undefined ? null : new Date(found.heard).toISOString() }
      : {}),
    items: rows.flatMap((row) => {
      const item = items.get(row.item);
      return item
        ? [
            {
              id: item.id,
              key: formatKey(p.key, numbers.get(item.id), item.id),
              title: item.title,
              stage: item.stage,
              says: commitWords(row),
            },
          ]
        : [];
    }),
    next: offset + rows.length < found.rows.length ? offset + rows.length : null,
  };
}
