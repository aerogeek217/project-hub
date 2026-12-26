import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { handIns } from "./handIns";
import { isAgentTask, setAside } from "./tiers";
import { workspace } from "./work";

/**
 * Which commit a finished issue was handed in with (B164, ADR 0081). An agent has a field for it,
 * and otherwise a line of the hand-in has to say it in one of a few fixed ways. Hub reads nothing
 * out of a sentence. Naming none is better than naming another one, since Hub then says so.
 */
export type Named = {
  item: string;
  /** As much of the ID as was written. */
  commit: string;
  /** When the work began. A commit from before that isn't the work's. */
  began?: number;
  /** The issue is in Review, so nobody should merge it yet. */
  waits?: true;
};

const id = "([0-9a-f]{7,40})";
/** A branch: one with a slash or a number as in "ph-12", or said to be one. */
const own = String.raw`(?:(?:the\s+)?(?:local\s+)?branch\s+[\w./+-]*[\w+-]|(?:[\w.+-]+\/)+[\w.+-]*[\w+-]|[a-z][\w.]*-\d(?:[\w.-]*[\w-])?)`;
const branch = `(?:${own}|main|master|develop|trunk)`;
const at = String.raw`(?:\s+on\s+${branch}|\s*,\s*${branch}|\s*\(${branch}\))?`;
const word = String.raw`commit\s*:?\s*`;
/** Where only a version is asked for: one commit, and at most the branch it is on. */
const alone = [
  String.raw`^(?:${word})?${id}${at}\.?$`,
  String.raw`^${branch}(?:\s*[@:,]\s*|\s+at\s+|\s+)(?:${word})?${id}\.?$`,
  String.raw`^${branch}\s*\((?:${word})?${id}\)\.?$`,
].map((form) => new RegExp(form, "iu"));
/** The end of the line or of the sentence. */
const end = String.raw`(?:[.;](?=\s|$)|$)`;
/** Where the branch is, as agents add it. */
const where = String.raw`(?:\s+(?:in|of)\s+(?:the\s+)?(?:repo|repository|folder|project)(?:\s+at\s+\S+?)?)?`;
/** What may stand at the start of a line in a longer text. */
const said = [
  String.raw`^commit\s*:\s*${id}${at}${end}`,
  String.raw`^commit\s+${id}\.?$`,
  // Only on a branch of the work's own: "commit X on main" may be what it started from.
  String.raw`^commit\s+${id}\s+on\s+${own}${where}${end}`,
  String.raw`^(?:committed|delivered)\s+(?:as|in)\s+(?:commit\s+)?${id}${at}${where}${end}`,
  String.raw`^pull\s+request\s+\S+\s*[,(]?\s*(?:at\s+)?commit\s*:?\s*${id}\)?${end}`,
].map((form) => new RegExp(form, "iu"));

/** A link to a commit, on its own or behind the commit's own ID. */
const link = String.raw`https?:\/\/[^\s)\]>]+\/commits?\/([0-9a-f]{40})(?:\/(?:checks|files))?\/?(?:[?#][^\s)\]>]*)?`;
const links = new RegExp(`\\[[\`*]*([0-9a-f]{7,40})[\`*]*\\]\\(${link}\\)|${link}`, "giu");
/** A line without its list mark, bold, code and quotes, and with links as the commits they lead to. */
const plain = (line: string) =>
  line
    .replace(links, (all, short: string | undefined, long: string, other: string) =>
      other || long.toLowerCase().startsWith((short ?? "").toLowerCase()) ? other || long : all,
    )
    .replace(/^\s*(?:[-+•*]|\d{1,3}[.)])\s+/u, "")
    .replace(/[*_`"“”]+(?=[^\w]|$)|(?<=[^\w]|^)[*_`"“”]+/gu, "")
    .trim();

/** The plain ways to say that something isn't committed. "No uncommitted changes" says the opposite. */
const uncommitted =
  /(?<!\b(?:no|nothing|without|any)\s+)\buncommitted\b|(?:\bnot|n['’]t)\s+(?:yet\s+)?committed\b|\bdirty\b/iu;
const reverted = /\b(?:revert|roll(?:ed|s|ing)?\s+back|back(?:ed|s|ing)?\s+out)/iu;

/** Where a commit belongs, one ID in thirty has digits alone. Letters alone may be a word. */
const isCommit = (one: string) =>
  one.length === 40 || (/\d/.test(one) && !/^(?:19|20)\d{6,}$/.test(one));
/** Anywhere in a text, digits alone are more likely the number of something. */
const looksLike = (one: string) => isCommit(one) && /[a-f]/i.test(one);
/** The longest of several that are the same commit. */
function oneOf(all: readonly string[]) {
  const [longest, ...rest] = [...new Set(all)].sort((a, b) => b.length - a.length);
  return longest && rest.every((one) => longest.startsWith(one)) ? longest : undefined;
}
function found(line: string, forms: readonly RegExp[]) {
  for (const form of forms) {
    const commit = form.exec(line)?.[1]?.toLowerCase();
    if (commit && isCommit(commit)) return [commit];
  }
  return [];
}
const longest = 1000;
function namesIn(text: string) {
  const lines = text.split(/\r?\n/u);
  let code = false;
  return lines.flatMap((line, i) => {
    if (/^\s*(?:```|~~~)/u.test(line)) code = !code;
    // What a program printed names commits of all kinds, as Git's own list does.
    if (code || line.length > longest || /^\s*(?:Author|Merge|Date):/u.test(lines[i + 1] ?? ""))
      return [];
    return found(plain(line), said);
  });
}

/**
 * The one commit a text names. With `loose` it is the field for that, where the ID may stand by
 * itself. Two of them name none, nor does a text that says that something isn't committed or was
 * taken back.
 */
export function commitIn(text: string, loose: boolean): string | undefined {
  if (uncommitted.test(text)) return undefined;
  if (loose) return text.length > longest ? undefined : found(plain(text.trim()), alone)[0];
  return reverted.test(text) ? undefined : oneOf(namesIn(text));
}

type HandedIn = { candidate?: string | undefined; text?: string | undefined };
/** Which commit a hand-in delivered, or why Hub doesn't know when it seems to name some. */
function delivered({ candidate = "", text = "" }: HandedIn): {
  commit?: string;
  unclear?: "open" | "loose";
} {
  const all = `${candidate}\n${text}`;
  const field = commitIn(candidate, true);
  const lines = namesIn(text);
  const some = [...all.matchAll(/(?<![\w])[0-9a-f]{7,40}(?![\w])/giu)];
  if (!field && !lines.length && !some.some(([one]) => looksLike(one))) return {};
  if (uncommitted.test(all)) return { unclear: "open" };
  const start = field?.slice(0, 7) ?? "";
  // It may have been taken back in the same breath.
  const back = text.split("\n").some((line) => {
    return reverted.test(line) && line.toLowerCase().includes(start);
  });
  const commit = oneOf([...(field && !back ? [field] : []), ...(reverted.test(text) ? [] : lines)]);
  return commit && !(field && back) ? { commit } : { unclear: "loose" };
}

/** A project's issues in Review and Done. An agent's own tasks aren't the owner's work. */
export const finishedIssues = (p: Project): Item[] =>
  [...workspace(p).items.values()].filter(
    (item) =>
      (item.stage === "Review" || item.stage === "Done") &&
      !setAside(item) &&
      !isAgentTask(p, item),
  );

/** When an agent first claimed each of some issues, or it was started, or else when it was filed. */
function beginnings(p: Project, ids: ReadonlySet<string>) {
  const filed = new Map<string, number>();
  const begun = new Map<string, number>();
  for (const { work, at } of p.history) {
    if (!work || !("item" in work) || !ids.has(work.item.id)) continue;
    const { id, stage } = work.item;
    if (!filed.has(id)) filed.set(id, Date.parse(at));
    if (!begun.has(id) && (work.type === "claim" || stage === "Doing"))
      begun.set(id, Date.parse(at));
  }
  return (id: string) => begun.get(id) ?? filed.get(id);
}
/** What the last hand-in of each finished issue says of its commit, the newest first. */
function handedIn(p: Project, only?: string) {
  const one = only === undefined ? undefined : workspace(p).items.get(only);
  const finished =
    only === undefined
      ? finishedIssues(p)
      : one && (one.stage === "Review" || one.stage === "Done") && !setAside(one)
        ? [one]
        : [];
  const said = handIns(p, new Set(finished.map(({ id }) => id)));
  return finished
    .flatMap((item) => {
      const last = said.get(item.id);
      // Sent back, it isn't what the owner has, even if the issue is called done since.
      if (last && !last.stands) return [];
      return [{ item, at: last?.at ?? 0, ...delivered(last ?? { candidate: item.candidate }) }];
    })
    .sort((a, b) => b.at - a.at);
}
/** The commit each finished issue was handed in with last, the newest hand-in first. */
export function namedCommits(p: Project, only?: string): Named[] {
  const named = handedIn(p, only).filter(({ commit }) => commit);
  const began = beginnings(p, new Set(named.map(({ item }) => item.id)));
  return named.map(({ item, commit = "" }) => ({
    ...{ item: item.id, commit, began: began(item.id) ?? 0 },
    ...(item.stage === "Review" ? { waits: true as const } : {}),
  }));
}
/** Why Hub takes no commit from an issue's hand-in that seems to name one. */
export const unclearCommit = (p: Project, item: string) => handedIn(p, item)[0]?.unclear;
