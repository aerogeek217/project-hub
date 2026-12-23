import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
import { itemKeys } from "./keys";
import { levelOf, partDelegated } from "./levels";
import { requirementKey, requirements } from "./requirements";
import { agentMade, takenIn, waitsInTriage } from "./tiers";
import {
  forBegun,
  mergedInto,
  originOf,
  outOfPlan,
  ownersBug,
  reportedBy,
  trailOf,
  type Untaken,
  waitsAbove,
  withOwner,
} from "./trail";
import { agentTriage, decides, untakenWords } from "./triage";

/*
 * What an agent is told about a report or an idea (H37, B64, ADR 0063): how it stands, and what
 * this agent can do about it now. `queue`, `inspect` and `list` all have it from here, so they
 * say the same. The rules are in triage.ts.
 */

type Items = ReadonlyMap<string, Item>;
const keyOf = (p: Project, id: string) => itemKeys(p).get(id) ?? id;
/**
 * The agent that reads. `full` is full access, and `connected` whether any agent with that is
 * there to decide. One that reads with full access is there itself.
 */
export type TriageReader = { agent: string; client: string; full: boolean; connected?: boolean };

/**
 * What to do about an entry, for an agent that has never read the guide. Each names one call
 * that works for whoever is told it, and all are under 200 characters.
 */
export const triageSays = {
  report:
    "Somebody reported this. Check that it's real without claiming it. Then use triage: accept it, merge it into work that covers it, park it or drop it, and say why in note.",
  idea: "An agent suggests this. Use triage to merge, park or drop it, and say why in note. If it's worth building, the owner decides, so pass accept and leave: true.",
  bug: "The owner reported this bug. Find the work it belongs to, then use triage: accept it with under, merge it if that work covers it, or accept it alone if nothing fits. Say why in note.",
  own: "This was reported from your session. If a helper of yours reported it, check it, then use triage with doneBy. If you reported it yourself and no other agent will look, pass leave: true.",
  /** Goes after the words for a report. */
  unsure:
    "If accepting it would change what the product must do, or you can't tell, pass leave: true and say why.",
  /** Goes after the words for the owner's bug, which no agent parks or drops. */
  unsureBug: "If it should go, or you can't tell, pass leave: true and say why.",
  /** For whoever doesn't decide on it: the first is for what waits for the owner. */
  advise:
    "This is in triage and waits for the owner. If you know what should happen with it, use triage with an outcome and a note. The owner sees that as your advice.",
  adviseAgents:
    "This is in triage and waits for an agent with full access. If you know what should happen with it, use triage with an outcome and a note. Hub keeps that as advice.",
  /** For whoever reported it, where that agent can take it back. */
  withdraw:
    "You reported this, and it waits for the owner, so don't start on it. If it isn't needed any more, take it back with triage and drop, and say why in note.",
  withdrawAgents:
    "You reported this, and it waits for another agent with full access, so don't start on it. If it isn't needed any more, take it back with triage and drop, and say why in note.",
  parked: "This is parked for later, so nobody works on it now.",
  dropped: "This was dropped from triage, so nobody works on it.",
  /** After the words for an entry under something nobody works on, where this agent decides. */
  first: (key: string) =>
    `${key} above this is in triage too. Accept that first, or accept this under other work.`,
  elsewhere: (key: string) =>
    `${key} above this was put away, so accept this only under other work.`,
  /** After either, by whether this agent can put it back. */
  back: "If something has changed, put it back with triage and back, and say in note what.",
  again: "If something has changed, report it again with issue and say what.",
  merged: (key: string) =>
    `This was merged into ${key}, so nobody works on it here. Read ${key} with inspect.`,
  requirement: (key: string) =>
    `The owner made this requirement ${key}, so nobody works on it here. Read that with requirements.`,
  under: (key: string) => `Read ${key} with inspect.`,
} as const;

/** How an item stands with triage, or undefined for planned work. No free text: any grant reads it. */
export type Standing = {
  state: "waiting" | "parked" | "merged" | "dropped" | "requirement";
  /** Whom it waits for. */
  decides?: "owner" | "coordinator";
  /** The key of the work or the requirement it went into. */
  into?: string;
};
export function standingOf(
  p: Project,
  item: Item,
  items: Items,
  standard: ReviewSetting | undefined,
  connected: boolean,
): Standing | undefined {
  // Most of a project is planned, and `list` asks this of every item.
  if (takenIn(item) || !outOfPlan(p, item)) return undefined;
  if (waitsInTriage(item)) {
    const who = decides(p, item, items, standard, connected);
    return { state: "waiting", ...(who ? { decides: who } : {}) };
  }
  if (item.suggestion === "parked") return { state: "parked" };
  if (!item.into) return { state: "dropped" };
  const { type, id } = item.into;
  if (type === "item") return { state: "merged", into: keyOf(p, id) };
  const view = requirements(p).get(id);
  return { state: "requirement", into: view ? requirementKey(p, view) : id };
}

/** What was merged into some work, by key, for whoever does or checks it. */
export const mergedKeys = (p: Project, item: Item, items: Items) =>
  mergedInto(item.id, items).map((one) => keyOf(p, one.id));

/** The same with what it is and who reported it, for an agent that can write. */
export type Entry = Standing & {
  origin: "report" | "idea";
  /** The agent that reported it, or Owner. */
  by: string;
  /** It came from this agent's own session, or under its name where agents go by that. */
  own?: true;
  /** What this agent can do about it. */
  says: string;
};
export function entryOf(
  p: Project,
  item: Item,
  items: Items,
  standard: ReviewSetting | undefined,
  reader: TriageReader,
): Entry | undefined {
  const { agent, client, full } = reader;
  const stands = standingOf(p, item, items, standard, full || !!reader.connected);
  if (!stands) return undefined;
  const { level } = levelOf(p, item, items, standard);
  const own = reportedBy(p, item, { agent, client, level, shared: partDelegated(p, standard) });
  const by = trailOf(p, item.id)?.by;
  const says = () => {
    if (stands.state === "merged") return triageSays.merged(stands.into ?? "");
    if (stands.state === "requirement") return triageSays.requirement(stands.into ?? "");
    if (stands.state !== "waiting") {
      const back = { outcome: "back", note: "-" } as const;
      const can = agentTriage(p, item, back, reader, items, standard).does === "settle";
      return `${triageSays[stands.state]} ${can ? triageSays.back : triageSays.again}`;
    }
    const agents = stands.decides === "coordinator";
    if (agents && full) {
      const bug = ownersBug(p, item);
      if (!own && !bug && originOf(item) === "idea") return triageSays.idea;
      const what = bug
        ? `${triageSays.bug} ${triageSays.unsureBug}`
        : `${triageSays.report} ${triageSays.unsure}`;
      // Accepted where it is, nobody could work on it.
      const parent = item.parent ? items.get(item.parent) : undefined;
      const at = parent && waitsAbove(p, parent, items);
      const place = at && triageSays[waitsInTriage(at) ? "first" : "elsewhere"](keyOf(p, at.id));
      return [own ? triageSays.own : what, place].filter(Boolean).join(" ");
    }
    // Its own it can take back, but not in Hands-on, nor once it is with the owner.
    if (own && level !== "hands-on" && !withOwner(p, item))
      return agents ? triageSays.withdrawAgents : triageSays.withdraw;
    return agents ? triageSays.adviseAgents : triageSays.advise;
  };
  return {
    ...stands,
    origin: originOf(item),
    by: by ? (by.agent ?? "Agent") : "Owner",
    ...(own ? { own: true as const } : {}),
    says: says(),
  };
}

/** Work an agent had begun on before B64, which it can still finish. */
const begunIn = ({ stage }: Item) => stage === "Doing" || stage === "Review";
/**
 * What an agent is told of an item because of triage, which comes before what the level says of
 * the work in it: nobody works on an entry, or on anything under one. Undefined for all other
 * work, and for what was begun before that rule, unless this agent decides on it.
 */
export function triageFirst(
  p: Project,
  item: Item,
  items: Items,
  standard: ReviewSetting | undefined,
  reader: TriageReader,
) {
  const entry = entryOf(p, item, items, standard, reader);
  if (entry) {
    const waits = entry.state === "waiting" && entry.decides === "coordinator" && reader.full;
    return begunIn(item) && !waits ? undefined : entry.says;
  }
  const at = waitsAbove(p, item, items);
  if (!at || begunIn(item) || item.stage === "Done") return undefined;
  if (forBegun(item, { items, made: (i) => agentMade(p).has(i.id) })) return undefined;
  const untaken: Untaken = { item, at, added: false };
  const words = untakenWords(p, untaken);
  return at.id === item.id ? words : `${words} ${triageSays.under(keyOf(p, at.id))}`;
}
