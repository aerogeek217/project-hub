import type { Project } from "../contracts";
import type { AgentAccess, AgentRow } from "./agentsPage";
import { listed, quoted } from "./requests";

/* What the owner reads before a project goes out of Hub, and after (B145, W27). */

export const titled = ({ title }: Pick<Project, "title">) => quoted(title, 60);
/** An agent that holds work there, by the name the owner reads, and one with access to it alone. */
export type Leaves = { agents: string[]; works: string[]; alone: string[] };
export function leavesBehind(
  { id }: Pick<Project, "id">,
  rows: readonly AgentRow[],
  access: AgentAccess | undefined,
): Leaves {
  const here = rows.flatMap(({ name, works }) =>
    works.filter((w) => w.project.id === id).map(({ key = "" }) => ({ name, key })),
  );
  const only = (access ?? []).filter(({ scope }) => scope?.projectId === id);
  return {
    agents: [...new Set(here.map(({ name }) => name))],
    works: [...new Set(here.flatMap(({ key }) => key || []))],
    alone: [...new Set(only.map(({ name }) => name))],
  };
}
/** The question, what comes of it, and what it means for the agents there, each with their names. */
export function removalWords(p: Pick<Project, "title" | "locations">, l: Leaves) {
  const files =
    p.locations.length > 1
      ? "Its folders and files stay where they are."
      : p.locations.length
        ? "Its folder and files stay where they are."
        : "Nothing on your disk changes.";
  const agents: { text: string; names: string[] }[] = [];
  if (l.agents.length) {
    const many = l.agents.length > 1 ? "are" : "is";
    const on = l.works.length > 3 ? `${l.works.length} issues in it` : listed(l.works);
    agents.push({
      text: `${listed(l.agents)} ${many} working on ${on || "something in it"}, and won't be able to report back to Hub.`,
      names: l.agents,
    });
  }
  if (l.alone.length)
    agents.push({
      text: `${listed(l.alone)} ${l.alone.length > 1 ? "have" : "has"} access to this project only, and that access ends.`,
      names: l.alone,
    });
  return {
    ask: `Remove ${titled(p)} from Hub?`,
    what: `You and your agents will no longer see its issues, requirements and messages. ${files}`,
    back: "Nothing is deleted, and you can restore the project at any time: open Projects, press the three dots and choose Removed projects.",
    agents,
  };
}
export const removedWords = (p: Pick<Project, "title" | "locations">) =>
  `You removed ${titled(p)} from Hub. ${p.locations.length ? "Its files weren't touched." : "You can still restore it."}`;
/** `also` has the titles of others that have its folder by now. */
export const backWords = (p: Pick<Project, "title">, also: readonly string[] = []) =>
  [
    `${titled(p)} is back in Hub.`,
    ...(also.length
      ? [
          `${listed(also.map((title) => titled({ title })))} ${also.length > 1 ? "have" : "has"} this folder too.`,
        ]
      : []),
  ].join(" ");
/** An answer there couldn't be saved, and nobody would come back to it with the project gone. */
export const answerFirst = (p: Pick<Project, "title">) =>
  `${titled(p)} wasn't removed, because one of your answers there couldn't be saved. Take care of that first, then try again.`;
export const notRemoved = (p: Pick<Project, "title">) =>
  `Hub couldn't remove ${titled(p)}. Try again.`;
export const notBack = (title: string) => `Hub couldn't restore ${titled({ title })}. Try again.`;

/** What a removed project had: "SYN, 12 issues". */
export const hadWords = ({ key, issues }: { key?: string | undefined; issues: number }) =>
  [key, issues === 1 ? "1 issue" : `${issues || "no"} issues`].filter(Boolean).join(", ");
