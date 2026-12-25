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
import { handIns } from "./handIns";
import { formatKey, itemNumbers } from "./keys";
import { isAgentTask, setAside } from "./tiers";
import { workspace } from "./work";

/**
 * Which commit each finished issue delivered, and what Hub says about it (B164, ADR 0081): that it
 * isn't in the main branch, that no remote has it, or that files aren't committed. Hub only says
 * what Git's own files show, and otherwise that it can't tell. It never says that something was
 * merged: when nothing is wrong it says nothing.
 */

export type Named = {
  item: string;
  /** As much of the ID as was written. */
  commit: string;
  /** It can't be anything else, such as a date or a word. */
  sure: boolean;
};
/** IDs and digests of other things that hold what looks like a commit. */
const others =
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b(?:sha-?(?:224|256|384|512)|md5|blake\w*)\b[\s:=-]*[0-9a-f]+/giu;
const token = /(?<![\p{L}\p{N}_])(?:(?<=-)g)?([0-9a-f]{7,40})(?![\p{L}\p{N}_])/giu;
/** What stands before one when somebody says that it is a commit. */
const saysSo = /\bcommits?(?:\s+(?:id|sha))?[\s:/`'"([]*$/iu;

/** The one commit a text names. With `loose` a bare ID counts, as where only a version is asked for. */
export function commitIn(text: string, loose: boolean): Omit<Named, "item"> | undefined {
  const plain = text.replace(others, " ");
  const found = [...plain.matchAll(token)].flatMap((match) => {
    const commit = (match[1] ?? "").toLowerCase();
    const said = saysSo.test(plain.slice(Math.max(0, match.index - 24), match.index));
    const sure = said || commit.length === 40 || (/\d/.test(commit) && /[a-f]/.test(commit));
    return loose || said || commit.length === 40 ? [{ commit, sure }] : [];
  });
  const [longest] = found
    .filter(({ sure }) => sure || !found.some((other) => other.sure))
    .sort((a, b) => b.commit.length - a.commit.length);
  // Two that are different don't say which one was delivered.
  if (!longest || found.some(({ commit, sure }) => sure && !longest.commit.startsWith(commit)))
    return undefined;
  if (!longest.sure && found.some(({ commit }) => commit !== longest.commit)) return undefined;
  return longest;
}

/** The commit each finished issue delivered by its last hand-in, the newest first. */
export function namedCommits(p: Project, only?: string): Named[] {
  const { items } = workspace(p);
  const finished = [...items.values()].filter(
    (item) =>
      (item.stage === "Review" || item.stage === "Done") &&
      !setAside(item) &&
      // The page of an agent's task may say it too. The list is about the owner's work.
      (only === undefined ? !isAgentTask(p, item) : item.id === only),
  );
  const said = handIns(p, new Set(finished.map(({ id }) => id)));
  return finished
    .flatMap((item) => {
      const last = said.get(item.id);
      const commit =
        (item.candidate && commitIn(item.candidate, true)) ||
        (last?.stands && commitIn(last.text, false));
      return commit ? [{ named: { item: item.id, ...commit }, at: last?.at ?? 0 }] : [];
    })
    .sort((a, b) => b.at - a.at)
    .map(({ named }) => named);
}

/** What GitHub said of a commit, from a pull request that Hub read and kept. */
export type Pulled = {
  /** The last commit of the pull request. */
  id: string;
  merged: boolean;
  /** The branch it goes into, when Hub kept that. */
  into?: string;
};

type One = { folder: FolderFacts; facts: FolderFacts["commits"][number] };
const isIn = (standing: Standing) => standing === "in" || standing === "same";
const known = new Set<Standing>(["in", "same", "no", "moved", "none"]);

/** What one folder says of the main branch. */
function mainIn({
  folder,
  facts: { here, there },
}: One): Pick<CommitRow, "main" | "maybe" | "why"> {
  if (isIn(there)) return {};
  if (folder.remote && folder.main && there === "none") return { main: "unsure", why: "unfetched" };
  if (isIn(here)) {
    if (!folder.remote) return {};
    if (!known.has(there)) return { main: "unsure", why: there as Unsure };
    return { main: "here", ...(there === "moved" ? { maybe: true as const } : {}) };
  }
  const why = [there, here].find((standing) => !known.has(standing));
  if (why) return { main: "unsure", why: why as Unsure };
  if (here === "none" && there === "none") return { main: "unsure", why: "nameless" };
  return { main: "no", ...(here === "moved" || there === "moved" ? { maybe: true as const } : {}) };
}
const rank = (main: CommitRow["main"]) => ["here", "no", "unsure"].indexOf(main ?? "") + 1;

/** What the folders and the pull requests Hub already keeps say of one commit, when something is to say. */
export function commitRow(
  { item, commit, sure }: Named,
  folders: readonly FolderFacts[],
  pulls: readonly Pulled[] = [],
): CommitRow | undefined {
  const all = folders.map((folder) => {
    return { folder, facts: folder.commits.find(({ name }) => name === commit) };
  });
  const found = all.filter((one): one is One => !!one.facts?.id);
  const start = commit.slice(0, 7);
  if (!found.length) {
    const whys = all.map(({ folder, facts }) => facts?.why ?? folder.why ?? "broken");
    const why = whys.find((one) => one !== "gone") ?? whys[0];
    // Without a commit there is nothing to say, as for a word that only looks like one.
    if (!why || !sure) return undefined;
    const names = folders.flatMap(({ main }) => main ?? []);
    if (pulls.some((one) => one.id === commit && one.merged && names.includes(one.into ?? "")))
      return undefined;
    return { item, commit: why === "several" ? commit : start, main: "unsure", why };
  }
  // The folder that knows most of it speaks for them all, and of two that say the same the newer.
  const [best] = found
    .map((one) => ({ one, said: mainIn(one) }))
    .sort(
      (a, b) =>
        rank(a.said.main) - rank(b.said.main) ||
        (b.one.folder.heard ?? 0) - (a.one.folder.heard ?? 0),
    );
  if (!best) return undefined;
  const { folder, facts } = best.one;
  let { main, maybe, why } = best.said;
  const mine = pulls.filter(({ id }) => id === facts.id);
  const merged = mine.filter((pull) => pull.merged);
  if (folder.main && merged.some(({ into }) => into === folder.main)) main = undefined;
  // Hub read this one before it kept which branch it went into.
  else if (main === "no" && merged.some(({ into }) => !into)) maybe = true;
  if (!main) [maybe, why] = [undefined, undefined];

  const sent = found.map((one) => one.facts.pushed);
  const has = sent.includes(true) || mine.length > 0;
  const away = has
    ? undefined
    : found.every((one) => !one.folder.remote)
      ? ("alone" as const)
      : // What came into the main branch as another commit needs nothing sent.
        !main
        ? undefined
        : // Without the remote's main branch here, what else isn't here says little.
          why !== "unfetched" && sent.every((one) => one === false)
          ? ("remote" as const)
          : ("unsure" as const);

  const states = found.flatMap((one) => one.facts.files ?? []);
  const files = filesOf(states);
  if (!main && !away && !files) return undefined;
  return {
    item,
    commit: start,
    ...(main ? { main } : {}),
    ...(maybe ? { maybe } : {}),
    ...(why ? { why } : {}),
    ...(folder.main ? { branch: folder.main } : {}),
    ...(away ? { away } : {}),
    ...(files ? { files } : {}),
    ...(folder.remote ? { remote: folder.remote } : {}),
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

/** What Hub found for one issue, or with `whole` for all of a project's finished ones. */
export function commitsOf(
  named: readonly Named[],
  folders: readonly FolderFacts[],
  pulls: readonly Pulled[],
  whole: boolean,
): Omit<CommitsResult, "more"> {
  const rows = named.flatMap((one) => commitRow(one, folders, pulls) ?? []);
  // What only looks like a commit, and isn't one that a folder has, was never delivered.
  const has = ({ commit }: Named) =>
    folders.some(({ commits }) => commits.some(({ name, id }) => id && name === commit));
  const looked = named.filter((one) => one.sure || has(one)).length;
  if (!whole) return { looked, rows };
  const [why] = folders.flatMap((folder) => folder.why ?? []);
  if (why && folders.every((folder) => folder.why)) return { looked, rows: [], why };
  const [first, ...rest] = folders.flatMap(({ remote, heard }) =>
    remote ? [{ remote, heard }] : [],
  );
  if (first) {
    const all = [first, ...rest];
    const ages = all.flatMap(({ heard }) => heard ?? []);
    return {
      ...{ looked, rows },
      remote: rest.some(({ remote }) => remote !== first.remote) ? "several" : first.remote,
      // One that Hub can't tell the age of leaves it open for them all.
      ...(ages.length === all.length ? { heard: Math.min(...ages) } : {}),
    };
  }
  // It holds for every commit there, so the list says it once.
  const others = rows.flatMap(({ away, ...row }) => {
    const own = away && away !== "alone" ? { ...row, away } : row;
    return own.main || own.files || "away" in own ? [own] : [];
  });
  return { looked, rows: others, alone: true };
}

/** Whether Hub knows that something is missing. The other rows are those where it can't tell. */
export const surelyMissing = ({ main, maybe, away, files }: CommitRow) =>
  main === "here" ||
  (main === "no" && !maybe) ||
  away === "alone" ||
  files === "changed" ||
  files === "new" ||
  files === "both";

const remotes = { github: "GitHub", one: "the remote", several: "a remote" } as const;
/** Why Hub can't tell, as the first half of a sentence. Those about one commit are below. */
const unsureWords: Record<Exclude<Unsure, "gone" | "several" | "unfetched">, string> = {
  away: "This project's Git folder can't be reached now",
  format: "This Git folder is kept in a way that Hub can't read",
  broken: "Something in this Git folder can't be read",
  big: "This Git folder holds more than Hub can look through",
  moving: "This Git folder changed while Hub read it",
  shallow: "This Git folder doesn't have the whole history",
  nameless: "This Git folder doesn't say which branch is the main one",
};
/** Why nothing could be read, for the list as a whole. */
export const folderWords = (why: Unsure) =>
  why === "gone" || why === "several" || why === "unfetched"
    ? "Hub can't tell anything about these commits."
    : `${unsureWords[why]}, so Hub can't tell what was merged.`;

/** How old what Hub knows of the remote is. `ago` puts a moment in words, such as "3 days ago". */
export function heardWords(
  { remote, heard }: Pick<CommitRow, "remote" | "heard">,
  ago: (from: number) => string,
) {
  if (!remote) return undefined;
  return heard === undefined
    ? `Hub can't tell when this computer last heard from ${remotes[remote]}.`
    : `That's as of the last fetch or push, ${ago(heard)}.`;
}
/** What the list was made from: how many, when, and how old what Hub knows of the remote is. */
export function lookedWords(
  { looked, at, remote, heard }: CommitsResult,
  ago: (from: number) => string,
) {
  const many =
    looked === 1 ? "the commit of 1 finished issue" : `the commits of ${looked} finished issues`;
  const when = at === undefined ? "" : `, ${ago(at)}`;
  const first = `Hub looked at ${many}${when}.`;
  if (!remote) return first;
  return heard === undefined
    ? `${first} ${heardWords({ remote }, ago)}`
    : `${first} It knows ${remotes[remote]} as of the last fetch or push, ${ago(heard)}.`;
}
/** Hub looks at so many commits. The others are the ones handed in longest ago. */
export const leftOut = (n: number) =>
  `Hub left out ${n === 1 ? "1 issue that was" : `${n} issues that were`} handed in longest ago.`;
/** What Hub says of an issue's commit, in plain sentences. Without `ago` it leaves out how old it is. */
export function commitWords(row: CommitRow, ago?: (from: number) => string): string {
  const { commit, main, maybe, away, files, why } = row;
  const branch = row.branch ?? "the main branch";
  const there = remotes[row.remote ?? "one"];
  const says: string[] = [];
  /** The commit's name the first time, and "it" from then on. */
  const it = () => (says.length ? "it" : `commit ${commit}`);
  const unsure = `so Hub can't tell whether commit ${commit} is in ${branch}.`;
  if (main === "unsure")
    says.push(
      why === "gone"
        ? `Hub can't find commit ${commit} in this project's Git folder, so it can't tell whether it was merged.`
        : why === "several"
          ? `More than one commit starts with ${commit}, so Hub can't tell which one this is.`
          : why === "unfetched"
            ? `This Git folder doesn't have ${branch} as it is on ${there}, so Hub can't tell whether commit ${commit} is in it.`
            : `${unsureWords[why ?? "broken"]}, ${unsure}`,
    );
  else if (main === "here")
    says.push(
      `Commit ${commit} is in ${branch} on this computer, but not ${away === "remote" ? "" : `in ${branch} `}on ${there} yet.`,
    );
  else if (main === "no") says.push(`Commit ${commit} isn't in ${branch}.`);
  if (maybe) says.push("If it went in by a squash or a rebase, Hub can't tell.");
  if (away === "alone")
    says.push(
      `This Git folder has no remote, so as far as Hub knows ${it()} is only on this computer.`,
    );
  else if (away === "remote" && main !== "here") says.push(`No branch on ${there} has it.`);
  else if (away === "unsure" && main !== "unsure")
    says.push(`Hub can't tell whether ${there} has it.`);
  const age =
    ago && says.length && row.branch && why !== "unfetched" ? heardWords(row, ago) : undefined;
  if (age) says.push(age);
  const place = `the folder where ${it()} is checked out`;
  const The = `The${place.slice(3)}`;
  if (files === "unlinked")
    says.push(
      `${The} isn't linked to this project, so Hub can't tell whether everything there is committed.`,
    );
  else if (files === "unsure")
    says.push(`Hub can't tell whether everything is committed in ${place}.`);
  else if (files === "changed") says.push(`${The} has changes that aren't committed.`);
  else if (files === "new") says.push(`${The} has new files that aren't in Git.`);
  else if (files === "both")
    says.push(`${The} has changes that aren't committed, and new files that aren't in Git.`);
  return says.join(" ");
}

/**
 * The same list for an agent that may read the project: which issues, and what is missing. It holds
 * no path and no pull request.
 */
export function unmerged(p: Project, found: CommitsResult, offset: number) {
  const { items } = workspace(p);
  const numbers = itemNumbers(p);
  const rows = found.rows.slice(offset, offset + commitLimits.page);
  const notes = [
    found.none && "No Git folder is linked to this project.",
    found.why && folderWords(found.why),
    found.alone && aloneWords,
    found.more && leftOut(found.more),
  ].filter((note) => !!note);
  return {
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
export const aloneWords =
  "This Git folder has no remote, so as far as Hub knows its commits are only on this computer.";
