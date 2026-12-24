import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import type { Item, Participant } from "../contracts/work";
import { requests } from "./requests";
import { facts, tasksOf } from "./rollup";
import { perProject, takenIn } from "./tiers";
import { workspace } from "./work";

/** What the issue panel shows of an item beside its own fields (B127, W21). Pure. */

/** A bug somebody reported or a check found, in triage as well. */
export const isBug = (item: Item) => item.origin === "report" || item.found !== undefined;
/** What an issue's type is called. A bug is one whatever type it is stored as. */
export const typeName = (item: Item, kinds: Definition[]) =>
  isBug(item) ? "Bug" : display(kinds, item.kindId ?? item.kind);

/** Bugs by the work a check found them in, wherever they were moved to since. */
const foundIn = perProject((p) => {
  const asked = requests(p);
  const by = new Map<string, Item[]>();
  for (const item of workspace(p).items.values()) {
    const on = item.found && asked.get(item.found)?.on;
    if (on) by.set(on, [...(by.get(on) ?? []), item]);
  }
  return by;
});
/** What is still open comes first. */
const openFirst = (rows: Item[]) => [
  ...rows.filter((i) => i.stage !== "Done"),
  ...rows.filter((i) => i.stage === "Done"),
];
/**
 * The bugs under an item, the owner's work in it, and what agents broke it into. Something that
 * was merged or dropped is in none of them, and an idea is no work until it is planned.
 */
export function partsOf(p: Project, item: Item) {
  const { children, agent } = facts(p);
  const under = (children.get(item.id) ?? []).filter((i) => !agent.has(i.id));
  const bugs = new Set([...under.filter(isBug), ...(foundIn(p).get(item.id) ?? [])]);
  const steps = tasksOf(p, item);
  return {
    bugs: openFirst([...bugs].filter((i) => i.suggestion !== "dismissed")),
    issues: openFirst(under.filter((i) => !isBug(i) && takenIn(i))),
    steps: openFirst(steps),
    done: steps.filter((i) => i.stage === "Done").length,
  };
}

/** What a person or an agent goes by in a list to choose from. */
export const personId = ({ kind, name }: Participant) => `${kind}:${name}`;
/** The name Hub gives the owner in a claim. */
export const owner: Participant = { kind: "Human", name: "Owner" };
/** Everyone the project's work names, by name, without the owner. */
export const people = perProject((p): Participant[] => {
  const named = new Map<string, Participant>();
  for (const item of workspace(p).items.values())
    for (const who of [item.assignee, item.worker, item.reviewer])
      if (who && personId(who) !== personId(owner)) named.set(personId(who), who);
  return [...named.values()].sort((a, b) => a.name.localeCompare(b.name));
});
/** Whether somebody has it now. A claim runs out by itself. */
export const claimed = ({ lease }: Item, now: number) => !!lease && Date.parse(lease.until) > now;
/** Whose work it is: whoever works on it, or else whom it is for. */
export const holderOf = (item: Item) => item.worker ?? item.assignee;
/** The fields that give it to somebody. A claim keeps its worker, so only the rest changes under one. */
export const givenTo = (item: Item, who: Participant | null, now: number) => ({
  assignee: who,
  ...(item.worker && !claimed(item, now) ? { worker: who } : {}),
});

/** The epics some work can go in: planned ones, and never itself. */
export const epicsFor = (p: Project, item?: Item) =>
  [...workspace(p).items.values()].filter(
    (i) => i.kind === "Epic" && takenIn(i) && i.id !== item?.id,
  );
