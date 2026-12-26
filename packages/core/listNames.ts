import {
  type Definition,
  display,
  type Group,
  keys,
  type Preferences,
} from "../contracts/preferences";
import { typeName } from "./typeName";

/**
 * What Hub makes of its own entries in the lists in Settings, and the names it needs for itself
 * (B154, ADR 0078). Hub goes by the ID of an entry and never by its name, so renaming one is safe.
 * A name that says something else than Hub does with the entry isn't.
 */
const uses: Partial<Record<Group, Record<string, string>>> = {
  kinds: {
    Epic: "A larger piece of work with issues under it.",
    Milestone: "A date or goal that issues lead up to.",
    Issue: "One piece of work. A new issue starts as this.",
    Subtask: "A step in another issue.",
  },
  stages: {
    "To do": "Nobody has started on it.",
    Doing: "Somebody is working on it.",
    Review: "The work is finished and has to be reviewed.",
    Done: "It's reviewed and closed.",
  },
  lanes: {
    Now: "The epics you want worked on first.",
    Next: "The epics you want worked on after that.",
    Later: "Epics that can wait. Agents leave the issues in them alone.",
  },
};

/** What an entry of Hub's own does, or undefined for one of the owner's. */
export const roleOf = (group: Group, id: string): string | undefined => uses[group]?.[id];
/** What Hub does with an entry the owner added, where it does anything. */
export function worksLike(group: Group, { semantic }: Definition, p: Preferences) {
  if (group === "lanes")
    return `Agents can work on the issues in these epics, as under ${display(p.lanes, "Next")}.`;
  if (group !== "kinds" && group !== "stages") return undefined;
  const like = p[group].find(({ id }) => id === semantic);
  return (
    like &&
    `Works like ${group === "kinds" ? typeName(p.kinds, like) : display(p.stages, like.id)}.`
  );
}

type Taken = {
  names: string[] /** Whose name it is, by meaning or ID. */;
  of?: string;
  is: string;
};
const taken: Partial<Record<Group, Taken[]>> = {
  kinds: [
    { names: ["epic", "epics"], of: "Epic", is: "larger pieces of work" },
    { names: ["milestone", "milestones"], of: "Milestone", is: "milestones" },
    { names: ["issue", "issues", "task", "tasks"], of: "Issue", is: "single pieces of work" },
    { names: ["subtask", "subtasks"], of: "Subtask", is: "the steps in an issue" },
    { names: ["bug", "bugs"], is: "problems that somebody reported" },
    { names: ["idea", "ideas"], is: "ideas that you haven't decided on" },
  ],
  stages: [
    { names: ["to do", "todo"], of: "To do", is: "issues nobody has started on" },
    { names: ["in progress", "doing"], of: "Doing", is: "issues somebody is working on" },
    { names: ["review"], of: "Review", is: "finished work that has to be reviewed" },
    { names: ["done"], of: "Done", is: "issues that are closed" },
  ],
  lanes: [
    { names: ["now"], of: "Now", is: "the epics you want worked on first" },
    { names: ["next"], of: "Next", is: "the epics that come after those" },
    { names: ["later"], of: "Later", is: "epics that can wait" },
    { names: ["done"], is: "epics that are closed" },
    { names: ["idea", "ideas"], is: "ideas that you haven't decided on" },
  ],
};

/** Why an entry can't have its name, where Hub uses that name for something else. */
export function clash(
  group: Group,
  { id, name, semantic }: Pick<Definition, "id" | "name" | "semantic">,
): string | undefined {
  const said = name.trim().toLowerCase();
  const one = taken[group]?.find(({ names }) => names.includes(said));
  if (!one || one.of === (semantic ?? id)) return undefined;
  return `Hub uses the name “${name.trim()}” for ${one.is}. Choose another name.`;
}

/**
 * The first new name in the lists that Hub uses for something else. A name from before this rule
 * stays, so that nobody has to rename it to save something else.
 */
export function newClash(current: Preferences, next: Pick<Preferences, Group>): string | undefined {
  for (const group of keys)
    for (const row of next[group]) {
      const why = clash(group, row);
      if (why && current[group].find(({ id }) => id === row.id)?.name !== row.name) return why;
    }
  return undefined;
}
