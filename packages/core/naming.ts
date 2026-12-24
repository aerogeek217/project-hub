import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { closerWords, didWork, isItself, ledItself, type Who, workedAs } from "./requests";
import type { Party } from "./rounds";
import { perProject } from "./tiers";

/**
 * Who may say which agent checks some work (B155, ADR 0068): the owner, or an agent that
 * coordinates, and never the one that does the work. Where the owner chose who coordinates, it is
 * that agent alone. Every way to set a reviewer goes through `namingWrong`, and one that was named
 * by whoever does the work after all is taken off by `namedItself`, so a name is never a way for an
 * agent to choose who looks at its own work, nor to keep work from the owner.
 */

const of = ({ reviewer }: Pick<Item, "reviewer">) =>
  reviewer ? `${reviewer.kind} ${reviewer.name}` : "";
/** Who last changed the reviewer of each item. An agent, or the owner, for whom there is no name. */
const setters = perProject((p): ReadonlyMap<string, Party> => {
  const by = new Map<string, Party>();
  const was = new Map<string, string>();
  for (const { work, agent, session } of p.history) {
    if (!work || !("item" in work)) continue;
    const { id } = work.item;
    const now = of(work.item);
    if (now !== (was.get(id) ?? "")) by.set(id, { agent, session });
    was.set(id, now);
  }
  return by;
});

export const namingWords = {
  person: (name: string) =>
    `This names ${name} to check it, so only the owner changes that. Leave the reviewer as it is.`,
  owners: (name: string) =>
    `The owner chose ${name} to check this, so only they change that. Leave the reviewer as it is.`,
  /** Where the owner chose who coordinates, for every other agent. */
  lead: (closer: string) =>
    `Only ${closer} or the owner says who checks work here. Leave the reviewer as it is, and out of what you file.`,
  worker:
    "Whoever does the work can't choose who checks it. Leave the reviewer as it is. An agent that coordinates, or the owner, can change it.",
  works: (name: string) =>
    `${name} works on this itself, so it can't check it. Name an agent with another name, or nobody.`,
};

/**
 * Why an agent may not change who checks some work to what `is` says, or undefined when it may.
 * `was` is the work before the write, and undefined for what it files. `starts` says that the same
 * write begins the work, and `holds` that this agent has it. An agent that is named may always take
 * itself off, since the work then goes to whoever has it without a name. In Review one that checks
 * it may take off another too, which leaves the work to the owner.
 */
export function namingWrong(
  p: Project,
  { was, is }: { was: Item | undefined; is: Item },
  who: Who,
  { starts, holds }: { starts: boolean; holds: boolean },
): string | undefined {
  if (of(is) === (was ? of(was) : "")) return undefined;
  const { closer, agent } = who;
  const had = was?.reviewer;
  if (had?.kind === "Agent" && had.name === agent && !is.reviewer) return undefined;
  if (had?.kind === "Human") return namingWords.person(had.name);
  if (closer !== undefined && closer !== agent) return namingWords.lead(closer);
  // The one the owner chose claims work to give it out, and that alone isn't doing it.
  const did = !!was && (closer === undefined ? didWork(p, was, who) : ledItself(p, was, closer));
  if (starts || holds || did) return namingWords.worker;
  const { reviewer, worker } = is;
  if (!reviewer && was?.stage === "Review" && is.stage === "Review") return undefined;
  if (was && had && setters(p).get(was.id)?.agent === undefined)
    return namingWords.owners(had.name);
  if (reviewer?.kind !== "Agent") return undefined;
  const works = was ? workedAs(p, was, reviewer.name, who) : worker?.name === reviewer.name;
  return works ? namingWords.works(reviewer.name) : undefined;
}

/** Whether an agent that begins or delivers some work is the one that said which agent checks it. */
export function namedItself(p: Project, item: Item, who: Who) {
  const by = item.reviewer?.kind === "Agent" ? setters(p).get(item.id) : undefined;
  return by?.agent !== undefined && isItself(item, by, who);
}

/** Why an agent that isn't the one the owner chose can't ask another to look first there. */
export const askWrong = ({ closer, agent }: Pick<Who, "closer" | "agent">) =>
  closer === undefined || closer === agent ? undefined : closerWords.ask(closer);
