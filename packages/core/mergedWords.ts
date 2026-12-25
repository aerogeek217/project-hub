import type { CommitRow, CommitsResult, Unsure } from "../contracts/commits";

/**
 * What Hub says of finished work in Git (B164, ADR 0081), for somebody who may not know Git well.
 * Each says what is so, and in a few words what to do or that nothing has to be done. A branch's
 * name is text from outside, so it always stands in quotes that it can't hold itself.
 */
const remotes = { github: "GitHub", one: "the remote", several: "a remote" } as const;
type From = Pick<CommitRow, "remote" | "branch">;
const branchOf = ({ branch }: From) => (branch ? `“${branch}”` : "the main branch");
const remoteOf = ({ remote }: From) => remotes[remote ?? "one"];
/** The main branch that counts, by where it is. */
const placeOf = (from: From) =>
  from.remote ? `${branchOf(from)} on ${remoteOf(from)}` : branchOf(from);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Of whom a reason is told: one commit, or those in a list below it. */
type Who = { these: string; it: string; its: string; have: string; are: string; one: boolean };
const oneOf = (commit: string): Who => ({
  ...{ these: `commit ${commit}`, it: "it", its: "its", have: "has", are: "is", one: true },
});
const several: Who = {
  ...{ these: "these commits", it: "they", its: "their", have: "have", are: "are", one: false },
};

/** Why Hub can't tell, and what helps. */
function reason(why: Unsure, who: Who, from: From, asks?: string): string {
  const [branch, remote] = [placeOf(from), remoteOf(from)];
  const { these, it, its, have, are, one } = who;
  const unsure = `so Hub can't tell whether ${asks ?? `${these} ${are} in ${branch}`}.`;
  switch (why) {
    case "away":
      return `This project's Git folder can't be reached now, ${unsure} Hub looks again once it can be.`;
    case "failed":
      return `Hub couldn't look into this project's Git folder just now, ${unsure} Try again later.`;
    case "format":
      return `This project's Git folder is kept in a way that Hub can't read, ${unsure}`;
    case "broken":
      return `Something in this project's Git folder can't be read, ${unsure}`;
    case "big":
      return `This project's Git folder holds more than Hub can look through in time, ${unsure}`;
    case "moving":
      return `This project's Git folder changed while Hub read it, ${unsure} Refresh looks again.`;
    case "shallow":
      return `This project's Git folder doesn't have the whole history, ${unsure} Fetch all of it once, so that Hub can look again.`;
    case "nameless":
      return `This project's Git folder doesn't say which branch is the main one, ${unsure}`;
    case "unfetched":
      return `This computer hasn't heard from ${remote} about ${branchOf(from)} yet, ${unsure} Fetch once, so that Hub can look again.`;
    case "unplaced":
      return `This project's Git folder doesn't say where its remote is, ${unsure}`;
    case "apart":
      return `Only a folder without a remote has ${these}, so Hub can't tell whether ${it} went anywhere else.`;
    case "gone":
      return one
        ? `Hub can't find ${these} on this computer. It may be on another one, or its branch was deleted after it was merged. If you merged it, nothing is left to do.`
        : `Hub can't find these commits on this computer. They may be on another one, or their branches were deleted after they were merged. For what you merged, nothing is left to do.`;
    case "several":
      return one
        ? `More than one commit starts with ${these.slice(7)}, so Hub can't tell which one this is. The whole ID would say it.`
        : "More than one commit starts with each of these IDs, so Hub can't tell which ones they are. The whole ID would say it.";
    case "changed":
      return one
        ? `${capital(branch)} has other versions of the files that ${these} changed, so Hub can't tell whether ${its} work went in. If you merged it, nothing is left to do.`
        : `${capital(branch)} has other versions of the files that these commits changed, so Hub can't tell whether their work went in. For what you merged, nothing is left to do.`;
    case "crossed":
      return `Hub can't make out where the work of ${these} began, so it can't tell whether ${it} went into ${branch}.`;
    case "empty":
      return `${capital(these)} ${have === "has" ? "changes" : "change"} no files, so Hub can't tell whether ${it} went into ${branch}.`;
  }
}

/** Why nothing could be read, for the list as a whole. */
export const folderWords = (why: Unsure) => reason(why, several, {});
/** The same reason for several rows of a list, which stands once above them. */
export function groupWords(rows: readonly CommitRow[], why: Unsure) {
  const [first, ...rest] = rows;
  const same = first && rest.every((row) => row.branch === first.branch);
  return reason(why, several, {
    ...(same && first.branch ? { branch: first.branch } : {}),
    ...(first?.remote ? { remote: first.remote } : {}),
  });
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
    ? `Hub can't tell when this computer last heard from ${remoteOf(row)}.`
    : `That's as of the last fetch or push, ${ago(row.heard)}.`;
}
/** Hub looks at so many commits. The others are the ones handed in longest ago. */
export const leftOut = (n: number) =>
  `Hub left out ${n === 1 ? "1 issue that was" : `${n} issues that were`} handed in longest ago.`;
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
      without === 1
        ? "The other one names no commit."
        : `${more ? `Another ${without}` : `The other ${without}`} name no commit.`,
    );
  if (more) says.push(leftOut(more));
  if (remote)
    says.push(
      heard === undefined
        ? `Hub can't tell when this computer last heard from ${remotes[remote]}.`
        : `What it knows of ${remotes[remote]} is from the last fetch or push, ${ago(heard)}.`,
    );
  return says.join(" ");
}

const onlyHere = ({ near }: CommitRow) =>
  near ? "its remote is a folder on this computer" : "this project's Git folder has no remote";
/** What there is to say of the main branch, and what to do about it. */
function mainWords(row: CommitRow): string[] {
  const { commit, main, why, away } = row;
  const [branch, there] = [branchOf(row), remoteOf(row)];
  const known = `so as far as Hub knows it's only on this computer`;
  switch (main) {
    case "in":
      return [`Commit ${commit} is in ${branch} on ${there}.`, "Nothing is left to do."];
    case "same":
      return [
        `The files that commit ${commit} changed went into ${branch} on ${there} just as it had them.`,
        "Nothing is left to do.",
      ];
    case "pull":
      return [
        `GitHub said that the pull request with commit ${commit} was merged into ${branch}.`,
        "Nothing is left to do.",
      ];
    case "here":
    case "sameHere": {
      const is =
        main === "here"
          ? `Commit ${commit} is in ${branch} on this computer`
          : `The files that commit ${commit} changed went into ${branch} on this computer just as it had them`;
      if (away === "alone")
        return [
          `${is}, and ${onlyHere(row)}.`,
          "As far as Hub knows it's nowhere else. To have it elsewhere too, push it to a service such as GitHub.",
        ];
      if (why === "unfetched")
        return [
          `${is}. This computer hasn't heard from ${there} yet, so Hub can't tell whether it's there too.`,
          "Fetch once, so that Hub can look again.",
        ];
      if (why) return [`${is}.`, reason(why, oneOf(commit), row, "it went anywhere else")];
      return [`${is}, but not on ${there} yet.`, `Push ${branch}.`];
    }
    case "no":
      if (away === "alone")
        return [
          `Commit ${commit} isn't in ${branch} yet, and ${onlyHere(row)}, ${known}.`,
          "Merge it.",
        ];
      if (away === "remote")
        return [
          `Commit ${commit} isn't in ${branch} yet, and no branch on ${there} has it.`,
          "Push it and merge it.",
        ];
      return away === "unsure"
        ? [
            `Commit ${commit} isn't in ${branch} yet, and Hub can't tell whether ${there} has it.`,
            "Push it and merge it.",
          ]
        : [`Commit ${commit} isn't in ${branch} yet.`, "Merge it."];
    case "part":
      return [
        `${capital(branch)} doesn't have everything that commit ${commit} changed, so it isn't merged, or only in part.`,
        "Merge it, unless something was left out on purpose.",
      ];
    case "undone":
      return [
        `What commit ${commit} changed was in ${branch} and was taken out again.`,
        "If that was on purpose, nothing is left to do.",
      ];
    case "unsure":
      return [reason(why ?? "broken", oneOf(commit), row)];
  }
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
      return `${capital(place)} has changes that aren't committed. They may belong to this issue, so commit those that do.`;
    case "new":
      return `${capital(place)} has new files that aren't in Git. They may belong to this issue, so add those that do.`;
    case "both":
      return `${capital(place)} has changes and new files that aren't committed. They may belong to this issue, so commit those that do.`;
    case "unlinked":
      return `${capital(place)} isn't linked to this project, so Hub can't tell whether everything there is committed.`;
    case "unsure":
      return `Hub can't tell whether everything is committed in ${place}.`;
    default:
      return undefined;
  }
}

/** Everything Hub says of an issue's commit. Without `ago` it leaves out how old that is. */
export function commitWords(row: CommitRow, ago?: (from: number) => string): string {
  const old = ago && row.branch && row.why !== "unfetched" ? heardWords(row, ago) : undefined;
  return [...mainWords(row), awayWords(row), old, filesWords(row)].filter(Boolean).join(" ");
}
/** What a row under a reason that they all share still has to say for itself. */
export const ownWords = (row: CommitRow) =>
  [
    row.main === "here"
      ? `Commit ${row.commit} is in ${branchOf(row)} on this computer.`
      : row.main === "sameHere"
        ? `The files that commit ${row.commit} changed went into ${branchOf(row)} on this computer.`
        : `Commit ${row.commit}.`,
    ...[awayWords(row), filesWords(row)],
  ]
    .filter(Boolean)
    .join(" ");

/** The same in a few words, for the line on an issue, which has room for about forty letters. */
export function shortWords(row: CommitRow): string {
  const { main, away, files } = row;
  const there = remoteOf(row);
  const open = files === "changed" || files === "new" || files === "both";
  const also = open ? ", and files aren't committed" : "";
  switch (main) {
    case "in":
    case "same":
    case "pull":
      return "Nothing is missing";
    case "here":
    case "sameHere":
      if (away === "alone") return "Merged, but the folder has no remote";
      if (row.why) return also ? "Files aren't committed" : `Hub can't tell if it's on ${there}`;
      return also ? `Not on ${there}${also}` : `Merged here, but not on ${there} yet`;
    case "no":
      if (also) return `Not merged${also}`;
      if (away === "alone") return "Not merged, and the folder has no remote";
      return away === "remote" ? "Not merged or pushed" : "Not merged yet";
    case "part":
      return `Not fully merged${also}`;
    case "undone":
      return `Merged and taken out again${also}`;
    case "unsure":
      return also ? "Files aren't committed" : "Hub can't tell if it's merged";
  }
}
