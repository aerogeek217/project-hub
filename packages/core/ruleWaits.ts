import type { Project } from "../contracts";
import type { RuleSuggested, RulesState } from "../contracts/rules";
import { suggestionWords, toConfirm, unconfirmed } from "./rulesPage";

/**
 * What of the owner's rules for agents waits for them (B156): what an agent suggests, and rules that
 * came with a restored backup and count for nobody yet. One list for the Inbox and every number.
 */
export type RuleWait = {
  id: string;
  title: string;
  /** Null for what concerns every project. */
  project: Project | null;
  who: string | null;
  since: number | null;
  /** The suggestion, or nothing for rules to confirm. */
  one?: RuleSuggested;
};
const restoredId = "rules:restored";
export const ruleWaitId = (suggestion: string) => `rules:${suggestion}`;

export function ruleWaits(
  state: RulesState | undefined,
  projects: ReadonlyMap<string, Project>,
): RuleWait[] {
  if (!state) return [];
  const confirm: RuleWait[] = toConfirm(state)
    ? [
        {
          id: restoredId,
          title: !unconfirmed(state)
            ? "Your messages for agents came with a restored backup"
            : state.texts.some(({ waits }) => waits)
              ? "Your rules for agents came with a restored backup"
              : "Some of your rules for agents are missing",
          ...{ project: null, who: null, since: null },
        },
      ]
    : [];
  return [
    ...confirm,
    ...state.suggestions.flatMap((one): RuleWait[] => {
      const { about, by, at, id } = one;
      const project = about.kind === "project" ? projects.get(about.project) : null;
      // Nothing is said of a project that is out of Hub.
      if (project === undefined) return [];
      const { row } = suggestionWords(one, state, project?.title);
      return [{ id: ruleWaitId(id), title: row, project, who: by, since: Date.parse(at), one }];
    }),
  ];
}
