import type { Project } from "../../packages/contracts";
import { type CrewInput, type CrewRow, crew } from "../../packages/core/crew";

const day = 86_400_000;
/** An agent as the list of Agents has it at a moment, from what the projects say alone. */
export function crewRow(
  projects: readonly Project[],
  name: string,
  now: number,
  more: Partial<CrewInput> = {},
): CrewRow | undefined {
  const rows = crew({ projects, told: [], now, today: now - day, ...more });
  return rows.find((row) => row.name === name);
}
/** The titles of what it has, or what comes next, in their order. */
export const titles = (works: CrewRow["works"] = []) => works.map(({ item }) => item.title);
