import type { CommitRow, CommitsResult, Unsure } from "../contracts/commits";

/**
 * What Hub says of finished work in Git (B164, ADR 0081), for someone who may not know Git well.
 * Each says what is so, and in a few words what to do or that nothing has to be done. Nothing is
 * left to do only where Git or GitHub says so itself. What went in with other commits is known from
 * the files alone, and then Hub says when they went in. A branch's name is text from outside, so it
 * always stands in quotes that it can't hold itself.
 */
const remotes = { github: "GitHub", one: "the remote", several: "a remote" } as const;
type From = Pick<CommitRow, "remote" | "branch" | "source" | "repo">;
const branchOf = ({ branch }: Pick<From, "branch">) => (branch ? `“${branch}”` : "the main branch");
const remoteOf = ({ remote }: Pick<From, "remote">) => remotes[remote ?? "one"];
/** The repository this one was copied from, as people call it. */
const originalOf = ({ source }: From) =>
  `the original project${source?.repo ? ` (${source.repo})` : ""}`;
/** The main branch that counts, by where it is. With a second one it goes by the repository's name. */
function placeOf(from: From) {
  const { source, repo, remote } = from;
  if (source?.is === "in") return `${branchOf(from)} of ${originalOf(from)}`;
  if (source) return `${branchOf(from)} of ${repo ?? "this project's own repository"}`;
  return remote ? `${branchOf(from)} on ${remoteOf(from)}` : branchOf(from);
}
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How the page puts a moment and a folder. An agent gets plain dates, and no folder's name. */
export type Telling = {
  /** "3 days ago". Without it nothing is said of how old it all is. */
  ago?: (from: number) => string;
  day?: (at: number) => string;
  folder?: (id: string) => string | undefined;
};
const plainDay = (at: number) => new Date(at).toISOString().slice(0, 10);

/** Whether files wait to be committed. */
export const filesWait = ({ files }: Pick<CommitRow, "files">) =>
  files === "changed" || files === "new" || files === "both";
/** What to do, which in Review has to wait until the work is approved. */
const then = ({ waits }: CommitRow, text: string) =>
  waits ? `Once it's approved, ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;

/** Of whom a reason is told: one commit, or those in a list below it. */
type Who = { these: string; it: string; its: string; have: string; are: string; one: boolean };
const oneOf = (commit: string): Who => ({
  ...{ these: `commit ${commit}`, it: "it", its: "its", have: "has", are: "is", one: true },
});
const several: Who = {
  ...{ these: "these commits", it: "they", its: "their", have: "have", are: "are", one: false },
};

/** What helps after a hand-in without the work's own commit. Done, nobody hands in again. */
const again = (waits: boolean | undefined) =>
  waits ? " Tell the agent to commit its work and hand it in again." : "";
/**
 * Why Hub can't tell, and what helps. `over` adds when nothing is left to do, which holds for
 * nothing in Review and not beside files that wait to be committed.
 */
function reason(why: Unsure, who: Who, from: From, over: boolean, asks?: string, on = ""): string {
  const [branch, remote] = [placeOf(from), remoteOf(from)];
  const { these, it, its, have, are, one } = who;
  const merged = !over
    ? ""
    : one
      ? " If you merged it, there's nothing left to do."
      : " For the ones you merged, there's nothing left to do.";
  const unsure = `so Hub can't tell whether ${asks ?? `${these} ${are} in ${branch}`}.`;
  switch (why) {
    case "away":
      return `This project's Git folder can't be reached right now, ${unsure} Try again when the folder is available.`;
    case "failed":
      return `Hub couldn't read this project's Git folder just now, ${unsure} Try again later.`;
    case "format":
      return `This project's Git folder is in a format that Hub can't read, ${unsure}`;
    case "broken":
      return `Something in this project's Git folder can't be read, ${unsure}`;
    case "big":
      return `This project's Git folder is too big for Hub to read in time, ${unsure}`;
    case "moving":
      return `This project's Git folder changed while Hub was reading it, ${unsure} Refresh to look again.`;
    case "shallow":
      return `This project's Git folder doesn't have the full history, ${unsure} Fetch the full history so Hub can look again.`;
    case "nameless":
      return `This project's Git folder doesn't say which branch is the main one, ${unsure}`;
    case "unfetched":
      return `This computer hasn't fetched ${branchOf(from)} from ${remote} yet, ${unsure} Fetch once so Hub can look again.`;
    case "unplaced":
      return `This project's Git folder doesn't say where its remote is, ${unsure}`;
    case "apart":
      return `Hub found ${these} only in a folder without a remote, and can't tell whether ${it} went anywhere else.`;
    case "gone":
      return `Hub can't find ${these} on this computer. ${capital(it)} may be on another one, or ${
        one ? "its branch was deleted after it was" : "their branches were deleted after they were"
      } merged.${merged}`;
    case "several":
      return one
        ? `More than one commit starts with ${these.slice(7)}, so Hub can't tell which one this is. The full ID would settle it.`
        : "More than one commit starts with each of these IDs, so Hub can't tell which ones they are. The full IDs would settle it.";
    case "early":
      return one
        ? "The commit in the hand-in was there before the work began."
        : "The commits in these hand-ins were there before the work began, so Hub can't tell which ones have the work.";
    case "back":
      return `The files that ${these} changed went into ${branch}${on} exactly as committed. Since then, at least one of them has changed back, so Hub can't tell whether all of the work is still there.`;
    case "changed":
      return `${capital(branch)} has different versions of the files in ${these}, so Hub can't tell whether ${its} work went in.${merged}`;
    case "unseen":
      return `Hub didn't find anything from ${these} in ${branch} the way it was delivered. ${capital(it)} may be missing or may have gone in with changes, and Hub can't tell which.${merged}`;
    case "mixed":
      return `This project's Git folders don't agree about ${branch}, ${unsure} Fetch in each of them so Hub can look again.`;
    case "crossed":
      return `Hub can't make out where the work in ${these} began, so it can't tell whether ${it} went into ${branch}.`;
    case "empty":
      return `In the end, ${these} ${have === "has" ? "changes" : "change"} no files, so Hub can't tell whether ${it} went into ${branch}.`;
  }
}

/** Why nothing could be read, for the list as a whole. */
export const folderWords = (why: Unsure) => reason(why, several, {}, true);
/** Something is still to be done with it. */
const open = (row: CommitRow) => !!row.waits || !!row.later || filesWait(row);
/** The same reason for several rows of a list, which stands once above them. */
export function groupWords(rows: readonly CommitRow[], why: Unsure) {
  const [first, ...rest] = rows;
  const same = first && rest.every((row) => branchOf(row) === branchOf(first));
  const from = {
    ...(same && first.branch ? { branch: first.branch } : {}),
    ...(first?.remote ? { remote: first.remote } : {}),
  };
  return reason(why, several, from, !rows.some(open));
}

/** That a project's folder has no remote, once for all of its commits. */
export const noRemote = ({ near }: Pick<CommitRow, "near">, commits = "its commits are") =>
  `${
    near
      ? "The only remote of this project's Git folder is another folder on this computer"
      : "This project's Git folder has no remote, such as GitHub"
  }, so as far as Hub knows ${commits} only on this computer.`;

/** How old what Hub knows of the remote is. `ago` puts a moment in words, such as "3 days ago". */
function heardWords(row: Pick<CommitRow, "remote" | "heard">, ago: (from: number) => string) {
  if (!row.remote) return undefined;
  return row.heard === undefined
    ? `Hub can't tell when the last fetch or push was.`
    : `That's as of the last fetch or push, ${ago(row.heard)}.`;
}
/** Hub looks at so many commits. The others are the ones handed in longest ago. */
export const leftOut = (n: number) =>
  `Hub left out the ${n === 1 ? "issue that was" : `${n} issues that were`} handed in longest ago.`;
/** What the list was made from: how many issues, when, and how old what Hub knows is. */
export function lookedWords(
  { looked, finished, more, at, remote, heard }: CommitsResult,
  ago: (from: number) => string,
) {
  const without = finished - looked - more;
  const says = [
    `Hub looked at ${looked} of ${finished} finished ${finished === 1 ? "issue" : "issues"}${at === undefined ? "" : `, ${ago(at)}`}.`,
  ];
  if (without > 0)
    says.push(
      without === 1 && !more
        ? "The other one doesn't say clearly which commit has the work."
        : `${more ? "Another" : "The other"} ${without} ${without === 1 ? "doesn't" : "don't"} say clearly which commit has the work.`,
    );
  if (more) says.push(leftOut(more));
  if (remote)
    says.push(
      heard === undefined
        ? `Hub can't tell when the last fetch or push was.`
        : `Hub's information about ${remotes[remote]} is from the last fetch or push, ${ago(heard)}.`,
    );
  return says.join(" ");
}

const onlyHere = ({ near }: CommitRow) =>
  near
    ? "the only remote is another folder on this computer"
    : "this project's Git folder has no remote";
/** What there is to say of the main branch, and what to do about it. */
function mainWords(row: CommitRow, tell: Telling): string[] {
  const { commit, main, why, away, came } = row;
  const [branch, there] = [branchOf(row), remoteOf(row)];
  const known = `so as far as Hub knows it's only on this computer`;
  const over =
    filesWait(row) || row.later || row.files || row.source
      ? []
      : [row.waits ? "There's nothing left to push or merge." : "There's nothing left to do."];
  const on = came ? ` on ${(tell.day ?? plainDay)(came)}` : "";
  const went = (where: string) =>
    `The files that commit ${commit} changed went into ${where}${on} exactly as committed`;
  /** What the files alone don't show. */
  const later =
    main === "same" || main === "sameHere"
      ? ["Hub can't tell whether someone took them out later."]
      : [];
  switch (main) {
    case "in":
    case "same":
    case "pull": {
      const is =
        main === "in"
          ? `Commit ${commit} is in ${placeOf(row)}`
          : main === "same"
            ? went(placeOf(row))
            : `GitHub said that the pull request with commit ${commit} was merged into ${row.source ? placeOf(row) : branch}`;
      if (row.other) return [...otherWords(row, is, row.other, tell), ...later];
      if (row.source?.is === "no") {
        const not = { in: "not in", same: "not into", pull: "it isn't in" }[main];
        return [`${is}, but ${not} ${originalOf(row)}.`, ...later];
      }
      if (row.source?.is === "unsure")
        return [`${is}. Hub can't tell whether it's also in ${originalOf(row)}.`, ...later];
      return [`${is}.`, ...(main === "same" ? later : over)];
    }
    case "here":
    case "sameHere": {
      const is =
        main === "here"
          ? `Commit ${commit} is in ${branch} on this computer`
          : went(`${branch} on this computer`);
      if (away === "alone")
        return [
          `${is}, and ${onlyHere(row)}.`,
          "As far as Hub knows, it isn't anywhere else.",
          then(row, "Push it to a service such as GitHub to keep a copy elsewhere."),
          ...later,
        ];
      if (why === "unfetched")
        return [
          `${is}. This computer hasn't fetched ${branch} from ${there} yet, so Hub can't tell whether it's there too.`,
          "Fetch once so Hub can look again.",
          ...later,
        ];
      if (why)
        return [
          `${is}.`,
          reason(why, oneOf(commit), row, !open(row), "it went anywhere else"),
          ...later,
        ];
      return [`${is}, but not on ${there} yet.`, then(row, `Push ${branch}.`), ...later];
    }
    case "no":
      if (away === "alone")
        return [
          `Commit ${commit} isn't in ${branch} yet, and ${onlyHere(row)}, ${known}.`,
          then(row, "Merge it."),
        ];
      if (away === "remote")
        return [
          `Commit ${commit} isn't in ${branch} yet, and no branch on ${there} has it.`,
          then(row, "Push it and merge it."),
        ];
      return away === "unsure"
        ? [
            `Commit ${commit} isn't in ${branch} yet, and Hub can't tell whether ${there} has it.`,
            then(row, "Push it and merge it."),
          ]
        : [`Commit ${commit} isn't in ${branch} yet.`, then(row, "Merge it.")];
    case "part":
      return [
        `${capital(branch)} doesn't have everything that commit ${commit} changed, so it's only partly merged, or not at all.`,
        then(row, "Merge it, unless something was left out on purpose."),
      ];
    case "undone":
      return [
        `What commit ${commit} changed went into ${placeOf(row)}${on} and was taken out again.`,
        ...(open(row) ? [] : ["If that was on purpose, there's nothing left to do."]),
      ];
    case "unsure":
      return [
        `${reason(why ?? "broken", oneOf(commit), row, !open(row), undefined, on)}${why === "early" ? again(row.waits) : ""}`,
      ];
  }
}
/** For two folders of a project with different remotes, of which only one has the work. */
function otherWords(
  row: CommitRow,
  is: string,
  other: NonNullable<CommitRow["other"]>,
  { folder }: Telling,
): string[] {
  const [one, two] = [row.folder && folder?.(row.folder), folder?.(other.folder)];
  const named = one && two;
  return [
    `For ${named ? `the folder “${one}”` : "one of this project's Git folders"}, ${is.replace(/^[CT]/, (letter) => letter.toLowerCase())}.`,
    `For ${named ? `“${two}”` : "another one"}, which has a different remote, ${
      other.main === "no"
        ? `it's only partly in ${branchOf(other)}, or not at all`
        : "Hub can't tell"
    }.`,
    ...(other.main === "no"
      ? [then(row, "Merge it there too, if this project's work belongs there.")]
      : []),
  ];
}
/** What only another sentence says, for a commit of which the first ones don't speak of that. */
function awayWords({ main, away, why, ...row }: CommitRow) {
  if (main !== "unsure" && main !== "part" && main !== "undone") return undefined;
  if (away === "alone") return noRemote(row, "it's");
  return away === "remote" && why !== "gone"
    ? `No branch on ${remoteOf(row)} has the commit itself.`
    : undefined;
}
/** What waits where it is checked out, which may be more of the same work. */
function filesWords({ files }: CommitRow) {
  const place = "the folder where the commit is checked out";
  switch (files) {
    case "changed":
      return `${capital(place)} has uncommitted changes. Commit any that belong to this issue.`;
    case "new":
      return `${capital(place)} has new files that aren't in Git. Add any that belong to this issue.`;
    case "both":
      return `${capital(place)} has changes and new files that aren't committed. Commit any that belong to this issue.`;
    case "unlinked":
      return `${capital(place)} isn't linked to this project, so Hub can't tell whether everything there is committed.`;
    case "unsure":
      return `Hub can't tell whether everything is committed in ${place}.`;
    default:
      return undefined;
  }
}

/** Everything Hub says of an issue's commit. */
export function commitWords(row: CommitRow, tell: Telling = {}): string {
  // An agent's list says once how old it all is. What Hub knows of a second one may be older.
  const ago = tell.ago ?? (row.source && ((at: number) => `on ${plainDay(at)}`));
  const old = ago && row.branch && row.why !== "unfetched" ? heardWords(row, ago) : undefined;
  return [...mainWords(row, tell), awayWords(row), old, filesWords(row)].filter(Boolean).join(" ");
}
/** Of an issue whose hand-in names a commit in a way that Hub doesn't take. */
export const unclearWords = (why: "open" | "loose", waits = true) =>
  why === "open"
    ? `The hand-in mentions something that isn't committed, so Hub can't tell which commit has all of the work.${again(waits)}`
    : "The hand-in doesn't say clearly which single commit has the work, so Hub doesn't look for one. The agent should give only the commit's ID as the candidate, or “Commit: ID” on a separate line.";
/** What several rows share: only the repository that this one was copied from lacks them, or may. */
export function sourceWords(row: CommitRow, ago: (from: number) => string) {
  const is = `These are in ${placeOf(row)}`;
  return [
    row.source?.is === "no"
      ? `${is}, but not in ${originalOf(row)}.`
      : `${is}. Hub can't tell whether they're also in ${originalOf(row)}.`,
    heardWords(row, ago),
  ].join(" ");
}
/** What a row under a reason that they all share still has to say for itself. */
export const ownWords = (row: CommitRow, day: (at: number) => string = plainDay) =>
  [
    row.main === "here"
      ? `Commit ${row.commit} is in ${branchOf(row)} on this computer.`
      : row.main === "sameHere"
        ? `The files that commit ${row.commit} changed went into ${branchOf(row)} on this computer.`
        : `Commit ${row.commit}.`,
    row.why === "back" && row.came && `Its files went in on ${day(row.came)}.`,
    ...[awayWords(row), filesWords(row)],
  ]
    .filter(Boolean)
    .join(" ");

/** The same in a few words, for the line on an issue. */
const room = 44;
export function shortWords(row: CommitRow, day: (at: number) => string = plainDay): string {
  const { main, away, other, came } = row;
  const there = remoteOf(row);
  const also = filesWait(row) ? ", with uncommitted files" : "";
  const files = main === "same" || main === "sameHere";
  const on = came ? ` on ${day(came)}` : "";
  switch (main) {
    case "in":
    case "same":
    case "pull":
      if (also) return `${files ? "Went in" : "Merged"}, but with uncommitted files`;
      if (other)
        return other.main === "no"
          ? "In one main branch, but not in another"
          : "In one main branch, maybe not in another";
      if (row.source?.is === "in")
        return files
          ? "Its files went into the original project"
          : "In the original project's main branch";
      if (row.source)
        return row.source.is === "no"
          ? "In the main branch, not in the original"
          : "In the main branch, maybe not the original";
      if (files) {
        const long = `Its files went into ${branchOf(row)}${on}`;
        return [...long].length > room ? `Its files went in${on}` : long;
      }
      return row.later || row.files ? `In the main branch on ${there}` : "Nothing is missing";
    case "here":
    case "sameHere": {
      const is = files ? "Went in" : "Merged";
      if (row.why)
        return also ? "Some files aren't committed" : `Hub can't tell if it's on ${there}`;
      if (also) return `${is}${away === "alone" ? "" : " here"}, but with uncommitted files`;
      if (away === "alone") return `${is}, but the folder has no remote`;
      return `${is} here, but not on ${there} yet`;
    }
    case "no":
      if (also) return `Not merged${also}`;
      if (away === "alone") return "Not merged, and the folder has no remote";
      return away === "remote" ? "Not merged or pushed" : "Not merged yet";
    case "part":
      return `Not fully merged${also}`;
    case "undone":
      return also ? `Taken out${also}` : "Taken out again";
    case "unsure":
      if (also) return "Some files aren't committed";
      if (row.why === "early") return "Was there before the work began";
      return row.why === "back"
        ? "Went in, but at least one file changed back"
        : "Hub can't tell if it's merged";
  }
}
