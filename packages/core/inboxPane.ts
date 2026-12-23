import type { InboxRow } from "./inboxPage";

/** What the pane of the Inbox says around what is open (B126, W22). Pure, and only for reading. */

/** Who stands still until the owner answers, for the end of the answer bar, and whether anyone does. */
export function stopWords({ opens, stops, who }: InboxRow): { text: string; wait: boolean } {
  if (!stops) return { text: "Nobody is stopped by this", wait: false };
  const asks = who ?? "An agent";
  switch (opens.pane) {
    case "session":
      return { text: "This session is stopped until you answer it", wait: true };
    case "approve":
    case "decide":
      return { text: `${asks} is stopped until you answer`, wait: true };
    // It hasn't begun, so nothing of it stands still yet.
    case "plan":
      return { text: `${asks} can't start until you answer`, wait: true };
    // Whoever sent it has gone on. What comes after it hasn't.
    default:
      return { text: "Other work waits for this", wait: true };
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

/** What says that none did, so that "0 failed" is no failure. */
const none =
  /\b(?:0|no|none|zero|without(?: any)?|nothing)(?:\s+(?:tests?|checks?|were|was|have|has|of them))*\s+(?:fail\w*|skip\w*)|\b(?:fail\w*|skip\w*)\s*[:=]\s*(?:0\b|none\b)/gi;
const badly =
  /\b(?:fail(?:s|ed|ing|ures?)?|skip(?:s|ped|ping)?|(?:not|never|n't|un)[ -]?(?:run|tested|checked)|didn['\u2019]t (?:run|pass)|couldn['\u2019]t (?:run|test|check)|flaky)\b/i;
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

/** What comes after one in a list the owner goes through, or before it when it was the last. */
export function nearIn<T>(list: readonly T[], at: number): T | undefined {
  return at < 0 ? undefined : (list[at + 1] ?? list[at - 1]);
}
