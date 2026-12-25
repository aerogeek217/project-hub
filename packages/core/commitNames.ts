import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { handIns } from "./handIns";
import { isAgentTask, setAside } from "./tiers";
import { workspace } from "./work";

/**
 * Which commit a finished issue was handed in with (B164, ADR 0081). An agent has a field for it,
 * and otherwise it has to stand in the hand-in as what was delivered. Naming none is better than
 * naming another one, since Hub then says that this issue names no commit.
 */
export type Named = {
  item: string;
  /** As much of the ID as was written. */
  commit: string;
};
/** IDs and digests of other things that hold what looks like a commit. */
const others =
  /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b(?:sha-?(?:224|256|384|512)|md5|blake\w*)\b[\s:=-]*[0-9a-f]+/giu;
const token = /(?<=^|[^\p{L}\p{N}_]|-\d{1,6}-g)[0-9a-f]{7,40}(?![\p{L}\p{N}_])/giu;
/**
 * What may stand around one for it to be a word of its own. A part of a branch's or an image's
 * name isn't, and `x@1a2b3c4`, what `git describe` writes and a link to a commit are.
 */
const startsWell =
  /(?:^|[\s([{<>|*"'`“‘,;=@+]|-\d{1,6}-g|\/(?:commits?|tree)\/|\b(?:commit|sha1?|hash|id|head|rev|revision|git):)$/iu;
const endsWell = /^(?:$|[\s)\]}<>|*"'`”’,;:!?#]|\.(?!\w)|-dirty\b|\/(?:checks|files)\b)/iu;
/** A range, or a commit counted from this one. */
const inRange = (before: string, after: string) =>
  /[\p{L}\p{N}]\.{2,3}$/u.test(before) || /^(?:\.{2,3}[\p{L}\p{N}]|[~^])/u.test(after);

/** What stands right before one that is said to be a commit, also in bold, in code or in a link. */
const saysSo =
  /(?<![\p{L}\p{N}_])commit(?:s|ted\s+as)?(?:\s+(?:hash|id|sha-?1?))?(?:\s+(?:is|was))?[\s:=*_`'"“‘([<|>/–-]*$/iu;
/** Words before that, for what an agent did. "By commit X" or "since commit X" is about another. */
const leads =
  /(?:^|[,(:–-]|(?<![\p{L}\p{N}])(?:as|in|is|at|with|on|under|and|pushed|delivered|done))\s*(?:(?:the|this|one|a|single|my|its|final|new|last|latest|git)\s+)*$/iu;
/** Words in the same sentence that tell of another commit than the one that was handed in. */
const another =
  /(?<![\p{L}\p{N}])(?:revert|undo(?:es|ne|ing)|undid|regress|rebas|cherry|compared|parent|base[ds]?\b|previous|earlier|upstream|instead|another|other\b|versus|vs\b|merg|(?:main|master)\s+(?:is|was)\b|(?:introduced|brought|came|caused|broken?|broke)(?:\s+in)?\s+(?:in|by|with|as|at|on)\s*(?:the\s*)?$)/iu;
/** And in the same part of it. */
const about =
  /(?<![\p{L}\p{N}])(?:since|before|after|until|till|like|unlike|than|not|never|no|still|without|bugs?|errors?|faults?|found|reported|see|fixes|fixing|old|original|same|replac\w+|follow\w*|back)(?![\p{L}\p{N}])|n['’]t\b/iu;
const aboutNext = /(?:^|\s)(?:from|since|before|after|until|till|onto|of|by|than|to)\s*$/iu;
const thenSays =
  /^[\s)*"'`”’,]*(?:(?:which|that|it|and)\s+)*(?:broke|breaks|introduced|caused|brought|reverted|reverts|(?:is|was)\s+(?:the\s+)?(?:base|parent|old|previous|reverted|broken|wrong|gone))\b/iu;
const lastOf = (text: string, breaks: RegExp) => text.split(breaks).at(-1) ?? "";
/** The text before one without what marks a list, a quote or a table, and without a link's start. */
const bare = (text: string) =>
  text.replace(/https?:\/\/\S*$/iu, "").replace(/^[\s>#|*•-]+|(?<=\s|^)[*_`|[<]+$/gu, "");

type Mention = { commit: string; said: boolean; elsewhere: boolean };
function mentionsIn(text: string, loose: boolean): Mention[] | undefined {
  const plain = text.replace(others, " ");
  const found: Mention[] = [];
  for (const { 0: written, index } of plain.matchAll(token)) {
    const commit = written.toLowerCase();
    const before = plain.slice(Math.max(0, index - 300), index);
    const after = plain.slice(index + written.length, index + written.length + 80);
    if (inRange(before, after)) return undefined;
    if (!startsWell.test(before) || !endsWell.test(after)) continue;
    const label = saysSo.exec(before);
    const said = !!label;
    const whole = commit.length === 40 || said || text.trim() === written;
    // Seven letters may be a word, and in a longer text seven digits are a number of something.
    if (!whole && !(/[0-9]/.test(commit) && (loose || /[a-f]/.test(commit)))) continue;
    const sentence = bare(lastOf(before.slice(0, label?.index), /[\n\r;!?]|\.\s/u));
    const part = lastOf(sentence, /[,(:–]|\s-\s/u);
    const elsewhere =
      another.test(sentence) ||
      about.test(part) ||
      aboutNext.test(sentence) ||
      thenSays.test(after) ||
      (!loose && said && !leads.test(sentence));
    found.push({ commit, said, elsewhere });
  }
  return found;
}

/**
 * The one commit a text names. With `loose` the ID may stand by itself, as where only a version is
 * asked for. Two of them, a range, or words that speak of another commit name none.
 */
export function commitIn(text: string, loose: boolean): string | undefined {
  const found = mentionsIn(text, loose);
  if (!found?.length || found.some(({ elsewhere }) => elsewhere)) return undefined;
  const [longest = ""] = found.map(({ commit }) => commit).sort((a, b) => b.length - a.length);
  if (found.some(({ commit }) => !longest.startsWith(commit))) return undefined;
  if (loose) return longest;
  if (!found.some(({ said }) => said)) return undefined;
  return /[0-9]/.test(longest) && (/[a-f]/.test(longest) || longest.length === 40)
    ? longest
    : undefined;
}

/** A project's issues in Review and Done. An agent's own tasks aren't the owner's work. */
export const finishedIssues = (p: Project): Item[] =>
  [...workspace(p).items.values()].filter(
    (item) =>
      (item.stage === "Review" || item.stage === "Done") &&
      !setAside(item) &&
      !isAgentTask(p, item),
  );

/** The commit each finished issue was handed in with last, the newest hand-in first. */
export function namedCommits(p: Project, only?: string): Named[] {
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
      const candidate = last ? last.candidate : item.candidate;
      const commit =
        (candidate && commitIn(candidate, true)) || (last && commitIn(last.text, false));
      return commit ? [{ named: { item: item.id, commit }, at: last?.at ?? 0 }] : [];
    })
    .sort((a, b) => b.at - a.at)
    .map(({ named }) => named);
}
