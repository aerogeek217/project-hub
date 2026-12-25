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
  /** The repository it was read from, as in "me/app". */
  repo: string;
  /** The branch it goes into, when Hub kept that. */
  into?: string;
};

type Facts = FolderFacts["commits"][number];
type One = { folder: FolderFacts; facts: Facts };
type Main = Pick<CommitRow, "main" | "why">;
/** One remote's main branch, as a folder last heard about it. */
type Branch = Pick<FolderFacts, "main" | "address" | "repo" | "heard">;
type Said = One & { said: Main; branch: Branch; came?: number | undefined };
/** What is known best first. */
const order = ["in", "same", "pull", "undone", "part", "no", "unsure"] as const;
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
const isIn = ({ main }: Main) => main === "in" || main === "same" || main === "pull";
const heardAt = ({ branch }: { branch: Branch }) => branch.heard ?? -1;
const latest = (a: { branch: Branch }, b: { branch: Branch }) => heardAt(b) - heardAt(a);
/** Of some answers the one that knows most, and of two that say the same the one that heard last. */
const best = (found: readonly Said[]) =>
  [...found].sort((a, b) => rank(a.said) - rank(b.said) || latest(a, b))[0];
/** The main branches a folder knows of: the project's own, and that of the repository it came from. */
const branchesOf = (folder: FolderFacts): Branch[] => [
  ...(folder.remote ? [folder] : []),
  ...(folder.source ? [folder.source] : []),
];
/** Whether a pull request into this very branch of this very repository was merged. */
const mergedInto = ({ address, main }: Branch, pulls: readonly Pulled[]) =>
  pulls.some(
    ({ merged, repo, into }) =>
      merged && !!into && into === main && address === `github.com/${repo.toLowerCase()}`,
  );
/**
 * What the remotes' main branches say, one answer for each remote. `lost` are the folders that
 * don't have the commit.
 */
function remotesSay(sent: readonly One[], lost: readonly FolderFacts[], pulls: readonly Pulled[]) {
  const remotes = new Map<string, Said[]>();
  for (const { folder, facts } of sent)
    for (const branch of branchesOf(folder)) {
      const own = branch === folder;
      const is = (own ? facts.there : facts.inSource) ?? "none";
      const came = own ? (facts.cameThere ?? facts.cameHere) : facts.cameSource;
      const about = branch.address ?? `${folder.id} ${own}`;
      const said = { folder, facts, branch, came, said: stands(is, "unfetched") };
      remotes.set(about, [...(remotes.get(about) ?? []), said]);
    }
  return [...remotes].flatMap(([about, all]): Said[] => {
    // One that never heard of the main branch there has nothing to say beside one that did.
    const heard = all.filter(({ said }) => said.why !== "unfetched");
    const [first, ...rest] = (heard.length ? heard : all).sort(latest);
    if (!first) return [];
    // Which of them heard last isn't known, or the last one doesn't have the commit any more.
    const mixed =
      rest.some((one) => heardAt(one) === heardAt(first) && one.said.main !== first.said.main) ||
      (first.said.main === "in" &&
        lost
          .flatMap(branchesOf)
          .some((branch) => branch.address === about && heardAt({ branch }) > heardAt(first)));
    const said: Main = mixed ? { main: "unsure", why: "mixed" } : first.said;
    // It may have gone in there since this computer last heard.
    return isIn(said) || said.main === "undone" || !mergedInto(first.branch, pulls)
      ? [{ ...first, said }]
      : [{ ...first, said: { main: "pull" } }];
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

/** A commit this much older than the work isn't the work's. Two clocks are never quite the same. */
const earlyMs = 5 * 60_000;

/** What the folders and the pull requests Hub already keeps say of one issue's commit. */
export function commitRow(
  { item, commit, began, waits }: Named,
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
  const review = waits ? { waits } : {};
  if (!found.length) {
    const why = doubt ?? whyLost[0] ?? "broken";
    // The branch may be gone here, and the pull request still names its last commit.
    const fits = pulls.filter(({ id }) => id.startsWith(commit));
    const one = new Set(fits.map(({ id }) => id)).size === 1 ? fits : [];
    const known = folders.flatMap((folder) =>
      branchesOf(folder).map((branch) => ({ folder, branch })),
    );
    const merged = why === "gone" && known.find(({ branch }) => mergedInto(branch, one));
    const { folder, branch: about } = merged || known[0] || {};
    const from = folder?.source;
    const branch = shownBranch(about?.main);
    return {
      ...{ item, commit: why === "several" ? commit : start },
      ...review,
      ...(merged ? { main: "pull" as const } : { main: "unsure" as const, why }),
      ...(branch ? { branch } : {}),
      ...(merged && from ? sourceOf(from, about === from ? "in" : "unsure", folder) : {}),
      ...(folder?.remote ? { remote: folder.remote } : {}),
      ...(about?.heard === undefined ? {} : { heard: about.heard }),
    };
  }
  // What waits in the main branch's own folder belongs to later work, once the issue is done.
  const files = filesOf(found.flatMap(({ facts }) => (waits ? facts.files : facts.aside) ?? []));
  if (found.some(({ facts }) => began && facts.at && facts.at < began - earlyMs))
    return {
      ...{ item, commit: start, ...review, main: "unsure", why: "early" },
      ...(files && filesWait({ files }) ? { files } : {}),
    };

  const sent = found.filter(({ folder }) => folder.remote);
  const mine = pulls.filter(({ id }) => found.some(({ facts }) => facts.id === id));
  const remotes = remotesSay(
    sent,
    lost.map(({ folder }) => folder),
    mine,
  );
  /** The repositories that others were copied from. Where only those have an answer, they count. */
  const sources = new Set(folders.flatMap(({ source }) => source?.address ?? []));
  const isSource = ({ folder, branch }: Said) =>
    branch === folder.source || sources.has(branch.address ?? "");
  const owned = remotes.filter((one) => !isSource(one));
  const ours = owned.length ? owned : remotes;
  const source = owned.length ? best(remotes.filter(isSource)) : undefined;
  const there = best(ours);
  const onThis = found.map(
    (one): Said => ({
      ...{ ...one, branch: one.folder, came: one.facts.cameHere },
      said: stands(one.facts.here, "nameless"),
    }),
  );
  const { folder } = there ?? best(onThis) ?? (found[0] as One);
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
  /** Without a remote in the folders that have it, another folder may have one. */
  const elsewhere =
    doubt ?? (lost.some((one) => one.folder.remote) ? ("apart" as const) : undefined);

  /** Only the repository that this one was copied from has it. */
  const only = there && source && !isIn(there.said) && isIn(source.said) ? source : undefined;
  const answer = only ?? there;
  let said: Main;
  if (answer) {
    said = answer.said;
    if (!isIn(said) && said.main !== "undone" && isIn(near))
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
  const done = isIn(said);
  /** Another remote whose main branch doesn't have it, or may not. */
  const others =
    done && !only
      ? ours.filter((one) => !isIn(one.said) && !!one.branch.address && !!there?.branch.address)
      : [];
  const other = others.find((one) => one.said.main !== "unsure") ?? others[0];
  /** The one this came from, where that may not have what the project's own has. */
  const lacks = done && !only && source && !isIn(source.said) ? source : undefined;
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
  const later =
    !filesWait({ files }) &&
    filesWait({ files: filesOf(found.flatMap(({ facts }) => facts.files ?? [])) });
  // Where nothing can be told of the files, that is only worth a word while it isn't in.
  const over = done || (away === "alone" && isIn(near));
  const came =
    said.main === "sameHere"
      ? here?.came
      : said.main === "same" || said.main === "undone" || said.why === "back"
        ? (answer ?? here)?.came
        : undefined;
  const branch = shownBranch((only?.branch ?? folder).main);
  const otherBranch = shownBranch(other?.branch.main);
  const heard = Math.min(
    ...[answer ?? { branch: folder }, other, lacks].flatMap((one) => (one ? heardAt(one) : [])),
  );
  return {
    item,
    commit: start,
    ...said,
    ...(branch ? { branch } : {}),
    ...(came ? { came } : {}),
    ...review,
    ...(other
      ? {
          folder: folder.id,
          other: {
            folder: other.folder.id,
            ...(otherBranch ? { branch: otherBranch } : {}),
            main: other.said.main === "unsure" ? ("unsure" as const) : ("no" as const),
          },
        }
      : {}),
    ...(only ? sourceOf(only.branch, "in") : {}),
    ...(lacks
      ? sourceOf(lacks.branch, lacks.said.main === "unsure" ? "unsure" : "no", folder)
      : {}),
    ...(away ? { away } : {}),
    ...(files && !(over && files === "unsure") ? { files } : {}),
    ...(later ? { later } : {}),
    ...(folder.remote ? { remote: folder.remote } : {}),
    ...(folder.near ? { near: folder.near } : {}),
    ...(heard < 0 ? {} : { heard }),
  };
}
/** What a row says of the repository that this one was copied from. */
const sourceOf = (
  { repo }: Branch,
  is: "in" | "no" | "unsure",
  own?: Branch,
): Pick<CommitRow, "source" | "repo"> => ({
  source: { ...(repo ? { repo } : {}), is },
  ...(is !== "in" && own?.repo ? { repo: own.repo } : {}),
});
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
  const { why, other, source } = row;
  if (filesWait(row) || other?.main === "no") return "missing";
  if (isIn(row)) return other || (source && source.is !== "in") ? "unsure" : "fine";
  return why ? "unsure" : "missing";
}
/**
 * The list's order. Of what Hub can't tell, the likeliest to be missing comes first, and what only
 * the repository this one came from lacks comes last, since that may be all of it.
 */
const place = (row: CommitRow) =>
  rowKind(row) === "missing" ? 0 : row.why === "unseen" ? 1 : row.why || row.other ? 2 : 3;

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
  const rows = all.filter((row) => rowKind(row) !== "fine").sort((a, b) => place(a) - place(b));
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
