import { Bug, CornerDownRight, Flag, Layers, Lightbulb, SquareCheck } from "lucide-react";
import { useContext } from "react";
import { display } from "../../packages/contracts/preferences";
import type { IssueRow } from "../../packages/core/issuesPage";
import { Config } from "./Settings";

const signs = {
  task: SquareCheck,
  bug: Bug,
  idea: Lightbulb,
  epic: Layers,
  milestone: Flag,
  subtask: CornerDownRight,
};
/** The sign of an issue's type, which says the same in a word to who can't see it. */
export function IssueSign({ row }: { row: IssueRow }) {
  const { kinds } = useContext(Config);
  const Sign = signs[row.sign];
  const name = row.under
    ? "An agent's own issue"
    : row.sign === "bug"
      ? "Bug"
      : row.sign === "idea"
        ? "Idea"
        : display(kinds, row.kind);
  return (
    <span className="issue-sign" data-sign={row.sign} title={name}>
      <Sign size={16} aria-hidden="true" />
      <span className="sr-only">{name}</span>
    </span>
  );
}
