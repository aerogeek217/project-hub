import { type RuleText, ruleParts } from "../contracts/rules";
import { shownParts, type TextPart } from "./hiddenText";
import { type LineMark, lineChanges } from "./planChanges";
import { isSet, noRules } from "./rules";
import { partNames } from "./rulesText";

/**
 * Two texts of the owner's rules beside each other, part by part and line by line (B156). What is
 * hidden in a line stands in it by its name, and makes the line another one. Pure.
 */

export type RuleLine = { mark: LineMark; parts: TextPart[] };
export type RuleField = {
  name: string;
  label: string;
  /** Each side whole, with its lines that the other one lacks marked. */
  was: RuleLine[];
  is: RuleLine[];
  /** Only blank lines or spaces are different, which no line shows. */
  blank: boolean;
};
export type RuleChanges = {
  fields: RuleField[];
  /** The names of the parts that say the same. */
  same: string[];
  hidden: number;
};

/** The parts of a text in the order they are read, by the names the page gives them. */
export const fieldsOf = (text: RuleText) =>
  isSet(text)
    ? ruleParts.map((name) => ({ name, label: partNames[name], text: text[name] }))
    : ([
        { name: "title", label: "Title", text: text.title },
        { name: "when", label: "When to read it", text: text.when },
        { name: "body", label: "Text", text: text.body },
      ] as const);

/** Around the name of a hidden character while lines are compared. No text can have these two. */
const [from, to] = ["\uFDD0", "\uFDD1"];
const marked = (text: string) =>
  shownParts(text)
    .map((part) => ("text" in part ? part.text : `${from}${part.hidden}${to}`))
    .join("");
const partsOf = (line: string): TextPart[] =>
  line
    .split(/(\uFDD0[^\uFDD1]*\uFDD1)/)
    .filter(Boolean)
    .map((part) => (part.startsWith(from) ? { hidden: part.slice(1, -1) } : { text: part }));

export function ruleChanges(before: RuleText | undefined, after: RuleText): RuleChanges {
  const empty = isSet(after) ? noRules() : { title: "", when: "", body: "" };
  const was = fieldsOf(before ?? empty);
  const all = fieldsOf(after).map(({ name, label, text }, i): RuleField & { same: boolean } => {
    const old = was[i]?.text ?? "";
    const { lines, changes } = lineChanges(marked(old), marked(text));
    const side = (without: LineMark) =>
      lines
        .filter(({ mark }) => mark !== without)
        .map((line) => ({ mark: line.mark, parts: partsOf(line.text) }));
    const same = old === text;
    return { name, label, was: side("added"), is: side("taken"), blank: !same && !changes, same };
  });
  return {
    fields: all.filter(({ same }) => !same).map(({ same: _same, ...field }) => field),
    same: all.filter(({ same, is }) => same && is.length).map(({ label }) => label),
    hidden: all.reduce(
      (sum, { is }) =>
        sum + is.flatMap(({ parts }) => parts).filter((part) => "hidden" in part).length,
      0,
    ),
  };
}
