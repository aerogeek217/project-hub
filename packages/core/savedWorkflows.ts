import type { PlanningEntry } from "../contracts/planning";
import type { RuleDocument } from "../contracts/rules";
import { withoutHidden } from "./hiddenText";
import { type Definition, definitions, wroteWords } from "./planning";
import { quoted } from "./requests";

/**
 * The workflows and skills that were saved, as the page "How agents work" shows them (B156, P01).
 * They stay in the journal of ideas, where an agent can write as well. So they are never among the
 * owner's rules or documents, and each version says who wrote it. Pure.
 */

/** "2" for the version that is stored as 2.0.0. */
export const shortVersion = ({ version }: Pick<Definition, "version">) =>
  version.replace(/\.0\.0$/, "");
export const workflowRow = (id: string) => `workflow:${id}`;

export type SavedWorkflow = {
  series: string;
  /** The oldest first. */
  versions: Definition[];
  latest: Definition;
};
/** Workflows first and then skills, each with the newest first. */
export function savedWorkflows(entries: readonly PlanningEntry[]): SavedWorkflow[] {
  const bySeries = new Map<string, Definition[]>();
  for (const one of definitions([...entries]))
    bySeries.set(one.series, [...(bySeries.get(one.series) ?? []), one]);
  const all = [...bySeries].flatMap(([series, versions]) => {
    const latest = versions.at(-1);
    return latest ? [{ series, versions, latest }] : [];
  });
  const newest = all.sort((a, b) => b.latest.at.localeCompare(a.latest.at));
  return ["Workflow", "Skill"].flatMap((kind) => newest.filter((one) => one.latest.kind === kind));
}
/** The one a version is of, by the ID of that version. */
export const savedWith = (all: readonly SavedWorkflow[], id: string) =>
  all.find(({ versions }) => versions.some((one) => one.id === id));

/** The row of the first one on the page, if there is any. */
export function firstSaved(entries: readonly PlanningEntry[]) {
  const [first] = savedWorkflows(entries);
  return first && workflowRow(first.latest.id);
}

const nameOf = (by: NonNullable<Definition["by"]>) => withoutHidden(wroteWords(by) ?? "");
/** Who wrote a version, where Hub knows it. `name` is the agent's, to stand apart from Hub's words. */
export function versionBy({ by }: Pick<Definition, "by">): { says: string; name?: string } {
  if (!by) return { says: "Hub doesn't know who wrote this version" };
  if (by.actor === "Owner") return { says: "You wrote this version" };
  const name = nameOf(by);
  return { says: `The agent ${name} wrote this version`, name };
}

/** The same beside its number, in the list of versions. */
export function versionLabel(one: Definition) {
  const { by } = one;
  const who = !by
    ? "Hub doesn't know by whom"
    : by.actor === "Owner"
      ? "by you"
      : `by the agent ${nameOf(by)}`;
  return `${shortVersion(one)}, ${who}`;
}

const stepText = (one: Definition, skills: ReadonlyMap<string, Definition>, level: string) =>
  one.content.steps.flatMap((step, i) => {
    const skill = step.skillId ? skills.get(step.skillId) : undefined;
    return [
      `${level} Step ${i + 1}`,
      step.instruction,
      `**What shows that it's done:** ${step.evidence}`,
      ...(step.gate ? ["**Stop here until the owner has approved this step.**"] : []),
      ...(skill ? [`**How:** see ${quoted(skill.content.title)} below.`] : []),
    ];
  });
/**
 * A saved version as the start of a document. The skills its steps use stand below them, since an
 * agent that reads the document can't open those. It says nothing on when to read it, which is for
 * the owner to write.
 */
export function asDocument(one: Definition, all: readonly Definition[]): RuleDocument {
  const byId = new Map(all.map((each) => [each.id, each]));
  const used = new Set(one.content.steps.flatMap(({ skillId }) => (skillId ? [skillId] : [])));
  const skills = [...used].flatMap((id) => byId.get(id) ?? []);
  const parts = [
    one.content.purpose,
    ...stepText(one, byId, "##"),
    ...skills.flatMap((skill) => [
      `## ${withoutHidden(skill.content.title)}`,
      skill.content.purpose,
      ...stepText(skill, byId, "###"),
    ]),
  ];
  return { title: one.content.title, when: "", body: parts.join("\n\n") };
}
