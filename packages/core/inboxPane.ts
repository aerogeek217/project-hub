import type { InboxRow } from "./inboxPage";
import { stopsAll } from "./rulesPage";

/** What the pane of the Inbox says around what is open (B126, W22). Pure, and only for reading. */

/** Who stands still until the owner answers, for the end of the answer bar. Nothing when nobody does. */
export function stopWords({ opens, stops, who, look }: InboxRow): { text: string; wait: boolean } {
  if (!stops) return { text: "", wait: false };
  const asks = who ?? "An agent";
  switch (opens.pane) {
    case "session":
      return { text: "This session can't continue until you answer.", wait: true };
    case "approve":
    case "decide":
      return { text: `${asks} can't continue until you answer.`, wait: true };
    case "rules":
      return {
        text: `Agents will ask before every change${stopsAll(opens.state) ? "" : " there"} until you confirm these rules.`,
        wait: true,
      };
    // What approving it does says already who starts then (B139).
    case "plan":
      return { text: "", wait: false };
    // Whoever sent it has gone on. What comes after it hasn't.
    // What an agent answers is no wait for the owner, so it says so without amber.
    default:
      return { text: "Other work is waiting for this.", wait: !look };
  }
}

const bullet = /^[-*\u2022\u2013]\s+(?=\S)/;
const numbered = /^\(?\d{1,3}[.)]\s+(?=\S)/;
export type Steps = {
  /** What stands before the first step. */
  intro: string;
  steps: string[];
};
/**
 * What an agent wrote about how to try some work, as steps to tick. Where it marks them with
 * numbers or dashes, those begin a step and any other line goes on with the last one. Else each
 * line is a step. A number stays, since a later step can name it. Nothing else is taken away.
 */
export function stepsOf(text: string): Steps {
  const lines = text.split(/\r?\n/).flatMap((line) => line.trim() || []);
  const marked = (line: string) => bullet.test(line) || numbered.test(line);
  if (!lines.some(marked)) return { intro: "", steps: lines };
  const intro: string[] = [];
  const steps: string[] = [];
  for (const line of lines) {
    if (marked(line)) steps.push(line.replace(bullet, ""));
    else if (steps.length) steps.push(`${steps.pop()}\n${line}`);
    else intro.push(line);
  }
  return { intro: intro.join("\n"), steps };
}

/** What says that none did, so that "0 failed" is no failure. The 0 of "Node 24.0 failed" says nothing. */
const none =
  /(?:(?<![\d.,])0|\b(?:no|none|zero|without(?: any)?|nothing))(?:\s+(?:of|the|these|them|tests?|checks?|were|was|have|has|had))*\s+(?:fail\w*|skip\w*)|\b(?:did|do|does)(?:\s+not|n['\u2019]t)\s+(?:fail|skip)\b|\b(?:fail\w*|skip\w*)\s*[:=]\s*(?:0(?![\d.,]*\d)|none\b)/gi;
const badly = new RegExp(
  [
    String.raw`\b(?:fail(?:s|ed|ing|ures?)?|skip(?:s|ped|ping)?|flaky)\b`,
    // "Not run", "untested", "haven't run", "did not pass".
    String.raw`(?:\b(?:not|never|un)|n['\u2019]t)[ -]?(?:been )?(?:run|ran|test(?:ed)?|check(?:ed)?|pass(?:ed)?)\b`,
    String.raw`\bnot (?:all|every)\b.*\bpass`,
    String.raw`\b(?:no|none of the) (?:\w+ ){0,2}?(?:tests?|checks?) (?:(?:was|were|has been|have been) )?(?:run|ran|passed)\b`,
  ].join("|"),
  "i",
);
const longest = 200;
/**
 * The lines in which an agent says that a test failed, was skipped or didn't run, as it wrote
 * them. They can change the owner's answer, so they stand in view and not in the fold. It goes by
 * a few words, so a line it doesn't know stays with the rest of what the agent wrote.
 */
export function testsToTell(...texts: (string | undefined)[]): string[] {
  const lines = texts.flatMap((text) => (text ?? "").split(/\r?\n|(?<=[.;])\s+/));
  const told = lines
    .map((line) => line.trim().replace(bullet, ""))
    .filter((line) => badly.test(line.replace(none, "")))
    .map((line) =>
      line.length > longest ? `${line.slice(0, longest - 1).trimEnd()}\u2026` : line,
    );
  return [...new Set(told)];
}

/**
 * What comes after one in a list the owner goes through, or before it when none does. What isn't
 * `there` any more, such as one answered together with it, is passed over.
 */
export function nearIn<T>(
  list: readonly T[],
  at: number,
  there: (one: T) => boolean = () => true,
): T | undefined {
  if (at < 0) return undefined;
  return list.slice(at + 1).find(there) ?? list.slice(0, at).reverse().find(there);
}
