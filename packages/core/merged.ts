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
import { commitWords, filesWait, folderWords, leftOut, noRemote } from "./mergedWords";
import { workspace } from "./work";

/**
 * What Hub says about the commit a finished issue was handed in with (B164, ADR 0081): whether it
 * is in the main branch, whether a remote has it, and whether files aren't committed. Hub only says
 * what Git's own files prove, and otherwise that it can't tell. Only the main branch of a remote on
 * another computer proves that something is in, and a folder without one never speaks for the others.
 * Of the folders with the same remote, the one that heard from it last speaks.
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
type Said = One & { said: Main };
/** What is known best first. */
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
const isIn = ({ main }: Main) => main === "in" || main === "same";
const heardAt = ({ folder }: { folder: FolderFacts }) => folder.heard ?? -1;
const latest = (a: { folder: FolderFacts }, b: { folder: FolderFacts }) => heardAt(b) - heardAt(a);
/** Of some folders the one that knows most, and of two that say the same the one that heard last. */
const best = (found: readonly Said[]) =>
  [...found].sort((a, b) => rank(a.said) - rank(b.said) || latest(a, b))[0];
/**
 * What the remotes' main branches say, one answer for each remote. `lost` are the folders that
 * don't have the commit.
 */
function remotesSay(sent: readonly One[], lost: readonly { folder: FolderFacts }[]): Said[] {
  const remotes = new Map<string, Said[]>();
  for (const one of sent) {
    const about = one.folder.address ?? one.folder.id;
    const said = stands(one.facts.there, "unfetched");
    remotes.set(about, [...(remotes.get(about) ?? []), { ...one, said }]);
  }
  return [...remotes].flatMap(([about, all]) => {
    // One that never heard of the main branch there has nothing to say beside one that did.
    const heard = all.filter(({ facts }) => facts.there !== "none");
    const [first, ...rest] = (heard.length ? heard : all).sort(latest);
    if (!first) return [];
    // Which of them heard last isn't known, or the last one doesn't have the commit any more.
    const mixed =
      rest.some((one) => heardAt(one) === heardAt(first) && one.said.main !== first.said.main) ||
      (first.said.main === "in" &&
        lost.some((one) => one.folder.address === about && heardAt(one) > heardAt(first)));
    return mixed ? { ...first, said: { main: "unsure" as const, why: "mixed" as const } } : first;
  });
}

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
  { item, commit, waits }: Named,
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
    const [{ main, remote, upstream, heard } = {} as Partial<FolderFacts>] = away;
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
      ...(waits ? { waits } : {}),
      ...(why === "gone" && merged ? { main: "pull" as const } : { main: "unsure" as const, why }),
      ...(branch ? { branch } : {}),
      ...(remote ? { remote } : {}),
      ...(upstream ? { upstream } : {}),
      ...(heard === undefined ? {} : { heard }),
    };
  }

  const sent = found.filter(({ folder }) => folder.remote);
  const remotes = remotesSay(sent, lost);
  const there = best(remotes);
  const onThis = found.map((one) => ({ ...one, said: stands(one.facts.here, "nameless") }));
  const { folder, facts } = there ?? best(onThis) ?? (found[0] as One);
  const here = best(
    onThis.filter(
      (one) =>
        // A branch of another name in another folder is none of its business.
        one.folder.main === folder.main &&
        // And one that only is as the remote was before proves nothing now.
        (one.folder === folder ||
          !there ||
          isIn(there.said) ||
          !isIn(stands(one.facts.there, "gone"))),
    ),
  );
  const near = here?.said ?? { main: "unsure", why: "nameless" };
  const mine = pulls.filter(({ id }) => id === facts.id);
  const merged = mine.some((pull) => pull.merged && !!folder.main && pull.into === folder.main);
  /** Without a remote in the folders that have it, another folder may have one. */
  const elsewhere =
    doubt ?? (lost.some((one) => one.folder.remote) ? ("apart" as const) : undefined);

  let said: Main;
  if (there) {
    said = there.said;
    if (merged && !isIn(said) && said.main !== "undone") said = { main: "pull" };
    else if (
      !isIn(said) &&
      said.main !== "undone" &&
      said.main !== "pull" &&
      isIn(near) &&
      // What is in a fork's main branch doesn't go into the other one by a push.
      !(folder.upstream && said.main !== "unsure")
    )
      said = {
        main: near.main === "in" ? "here" : "sameHere",
        // Known to be missing there is all that is to say.
        ...(said.main === "unsure" && said.why ? { why: said.why } : {}),
      };
  } else if (isIn(near))
    said = {
      main: near.main === "in" ? "here" : "sameHere",
      ...(elsewhere ? { why: elsewhere } : {}),
    };
  // Not in the main branch here says little about the one of a folder that can't be asked.
  else said = elsewhere ? { main: "unsure", why: elsewhere } : near;
  const done = isIn(said) || said.main === "pull";
  /** Another remote whose main branch doesn't have it, or may not. */
  const others = isIn(said)
    ? remotes.filter((one) => !isIn(one.said) && !!one.folder.address && !!folder.address)
    : [];
  const other = others.find((one) => one.said.main !== "unsure") ?? others[0];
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
  // What waits in the main branch's own folder belongs to later work, once the issue is done.
  const states = found.flatMap((one) => (waits ? one.facts.files : one.facts.aside) ?? []);
  const files = filesOf(states);
  const later =
    !filesWait({ files }) &&
    filesWait({ files: filesOf(found.flatMap(({ facts }) => facts.files ?? [])) });
  // And where nothing can be told of the files, that is only worth a word while it isn't in.
  const over = done || (away === "alone" && isIn(near));
  const came =
    said.main === "same" || said.main === "undone"
      ? (facts.cameThere ?? facts.cameHere)
      : said.main === "sameHere"
        ? here?.facts.cameHere
        : undefined;
  const branch = shownBranch(folder.main);
  const otherBranch = shownBranch(other?.folder.main);
  const heard = other ? Math.min(heardAt(other), heardAt({ folder })) : heardAt({ folder });
  return {
    item,
    commit: start,
    ...said,
    ...(branch ? { branch } : {}),
    ...(came ? { came } : {}),
    ...(waits ? { waits } : {}),
    ...(other
      ? {
          folder: folder.id,
          other: {
            folder: other.folder.id,
            ...(otherBranch ? { branch: otherBranch } : {}),
            // A pull request that went in may have gone into this one since it was fetched.
            main: other.said.main === "unsure" || merged ? ("unsure" as const) : ("no" as const),
          },
        }
      : {}),
    ...(away ? { away } : {}),
    ...(files && !(over && (files === "unlinked" || files === "unsure")) ? { files } : {}),
    ...(later ? { later } : {}),
    ...(folder.remote ? { remote: folder.remote } : {}),
    ...(folder.upstream ? { upstream: folder.upstream } : {}),
    ...(folder.near ? { near: folder.near } : {}),
    ...(heard < 0 ? {} : { heard }),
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
export function rowKind(row: CommitRow): "missing" | "unsure" | "fine" {
  const { main, why, other } = row;
  if (filesWait(row) || other?.main === "no") return "missing";
  if (main === "in" || main === "same" || main === "pull") return other ? "unsure" : "fine";
  return why ? "unsure" : "missing";
}
/** The list's order. Of what Hub can't tell, the likeliest to be missing comes first. */
const kinds: ((row: CommitRow) => boolean)[] = [
  (row) => rowKind(row) === "missing",
  (row) => rowKind(row) === "unsure" && row.why === "unseen",
  (row) => rowKind(row) === "unsure" && row.why !== "unseen",
];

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
    return (row.main === "here" || row.main === "sameHere") && !filesWait(row) ? [] : row;
  });
  const rows = kinds.flatMap((kind) => all.filter(kind));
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
 * Hub looked at always stands with it, since the others name no commit clearly. It holds no path and no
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
