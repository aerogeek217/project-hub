import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { asksFor, lastOnceSent, passesOn } from "./coordinators";
import { itemKeys } from "./keys";
import { awaySays, closesItself, heard, type Standard, whoAt } from "./levels";
import { namedItself } from "./naming";
import {
  ledItself,
  listed,
  problemOpen,
  reportedOn,
  reviewerOf,
  type Who,
  withTheOwner,
} from "./requests";
import { agentTasks, ownerOf, setAside, takenIn } from "./tiers";
import type { There } from "./trail";

/**
 * Who will check some work once it is finished, and why (B155), in the replies to what files it,
 * claims it and reads it. An agent learns it before the work starts, while someone can still
 * change it, and doesn't have to know the rules for that. Where it goes is `asksFor`, which a
 * review goes by as well, so this never says anything else than what happens. What an agent finds
 * out while it works, such as a failed test, can still take it to the owner. Pure.
 */

type Now = { standard: Standard; there: There | undefined };

/** Why some work is only the owner's to finish, whoever looks at it before. */
function ownersOwn(p: Project, item: Item, who: Who) {
  const { reviewer } = item;
  if (who.level === "hands-on") return "they review everything here";
  if (item.ownerCheck) return "they want to review it themselves";
  if (reviewer?.kind === "Human")
    return reviewer.name === "Owner"
      ? "they are named to review it"
      : `it names ${reviewer.name} to review it`;
  const last = lastOnceSent(p, item, who);
  if (last.length) return `it may be the last piece of ${listed(last)}`;
  if (reportedOn(p, item.id).tasks.length) return "a step of it reported a problem";
  if (problemOpen(p, item, who))
    return "a problem was reported on it, and they haven't answered that yet";
  return withTheOwner(p, item, who) ? "it's with them already" : undefined;
}

/** What comes after the agent that the work names to look at it first. */
function afterNamed(p: Project, item: Item, who: Who, name: string, there: Now["there"]) {
  const { closer, level } = who;
  const own = ownersOwn(p, item, who);
  const away = !heard(there, name) && awaySays([name], there);
  const then = away ? `, but ${away}` : "";
  if (own) return `${then}. Then the owner reviews it, because ${own}`;
  if (closer !== undefined && closer !== name) {
    // What that agent does itself the owner closes, whoever looked at it before.
    const others = closer !== who.agent && passesOn(p, item, { ...who, agent: name }, there);
    const next = others ? `${closer}, who coordinates here` : "the owner";
    return away
      ? `${then}, so ${next} can review it instead`
      : `, and then to ${next}${next === "the owner" ? "" : lead(closer, level)}`;
  }
  if (closer !== undefined) return `${then}. Only ${name} or the owner closes it`;
  if (level === "delegated")
    return away ? `${then}, so another agent can review it instead` : `. ${name} can close it`;
  return away
    ? `${then}, so the owner can review it instead`
    : `. ${name} closes it if it's small and internal, and passes the rest on to the owner`;
}
/** What the agent the owner chose does with it. */
const lead = (name: string, level: Who["level"]) =>
  level === "delegated"
    ? `. ${name} can close it`
    : `. ${name} closes it if it's small and internal, and passes the rest on to the owner`;

/** Where finished work goes when `who` does it, from "to" on and without a full stop. */
function goesTo(p: Project, item: Item, who: Who, there: Now["there"]): string {
  const { closer, level } = who;
  const named = reviewerOf(item);
  // A name that whoever does the work gave itself is taken off as soon as it begins.
  const chose = namedItself(p, item, who);
  const was: Item = chose ? { ...item, reviewer: null } : item;
  const asked = asksFor(p, { was, is: { ...was, stage: "Review" } }, who, {
    concerns: undefined,
    // One that has been quiet for hours still has its access, and the work waits for it.
    connected: !!there?.some((one) => !("limited" in one)),
    there,
  });
  if (asked?.kind === "Agent")
    return `to ${asked.name}, who is named to review it${afterNamed(p, was, who, asked.name, there)}`;
  /** Why the agent it names isn't asked. */
  const not =
    named === undefined
      ? undefined
      : chose
        ? "whoever does the work can't choose who reviews it"
        : `${named} is named to review it and works on it too`;
  if (asked) {
    const why = not && named !== closer ? `, because ${not}` : "";
    return closer === undefined
      ? `to any other agent with full access${why || ", because agents review each other's work here"}`
      : `to ${closer}, who coordinates here${why}${lead(closer, level)}`;
  }
  const own = ownersOwn(p, was, who);
  if (own) return `to the owner, because ${own}`;
  const whole = item.kind === "Epic" || item.kind === "Milestone";
  const did = closer !== undefined && ledItself(p, item, closer);
  if (whole && closer !== undefined && !did && heard(there, closer))
    return `to ${closer}, who coordinates here, to review as a whole once everything under it is done. ${closer} closes it or leaves it to the owner`;
  if (whole && closer === undefined) return "to the owner to review as a whole";
  if (closer !== undefined && (closer === who.agent || did))
    return `to the owner, because ${closer} coordinates here and nobody closes their own work`;
  if (closer !== undefined && level !== "hands-on")
    return `to the owner for now, because ${closer} coordinates here, but ${awaySays([closer], there)}`;
  if (level === "delegated")
    return "to the owner for now, because no agent with full access is connected";
  return `to the owner, because ${not ?? "no reviewer is named"}`;
}

/**
 * Who checks this work once it is finished, in a sentence or two. `caller` is the agent that asks.
 * While nobody works on it, it is told as well what changes if it does the work itself. Undefined
 * for what is Done, put away or already in Review, where `requests` says who has it.
 */
export function whoChecks(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  { standard, there }: Now,
  caller: Pick<Who, "agent" | "client">,
): string | undefined {
  if (item.stage === "Done" || item.stage === "Review" || setAside(item)) return undefined;
  const steps = agentTasks(p);
  if (steps.has(item.id)) {
    const on = ownerOf(item, items, steps);
    const key = itemKeys(p).get(on.id);
    return on.id === item.id || !key
      ? undefined
      : `Nobody reviews a step on its own: handing it in closes it, and ${key} above it is what gets reviewed.`;
  }
  if (closesItself(p, item, items, standard))
    return "Nobody reviews this again: it fixes what a review found, so handing it in closes it, unless you report a concern.";
  const as = (who: Pick<Who, "agent" | "client">) =>
    goesTo(p, item, whoAt(p, item, items, standard, who), there);
  const { worker, lease } = item;
  const goes = worker
    ? as({ agent: worker.name, client: lease?.client ?? "" })
    : as({ agent: "", client: "" });
  const when = takenIn(item) ? "Goes" : "Once it's accepted and done, it goes";
  const whole = item.kind === "Epic" || item.kind === "Milestone";
  const yours = worker || whole ? goes : as(caller);
  const also = yours === goes ? "" : ` If you do it yourself, it goes ${yours}.`;
  return `${when} ${goes}.${also}`;
}
