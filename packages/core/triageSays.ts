import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { withKey } from "./index";
import { itemKeys } from "./keys";
import { levelOf, type Standard } from "./levels";
import { requirementKey, requirements } from "./requirements";
import { agentMade, takenIn, waitsInTriage } from "./tiers";
import {
  askerOf,
  forBegun,
  mergedInto,
  originOf,
  outOfPlan,
  ownersBug,
  reportedBy,
  sameAgent,
  type There,
  trailOf,
  type Untaken,
  waitsAbove,
  withAsker,
  withOwner,
} from "./trail";
import { agentTriage, decides, untakenWords, type WaitsFor } from "./triage";
import { openPackage } from "./workSession";

/*
 * What an agent is told about a report or an idea (H37, B64, ADR 0063): how it stands, and what
 * this agent can do about it now. `queue`, `inspect` and `list` all have it from here, so they
 * say the same. The rules are in triage.ts.
 */

type Items = ReadonlyMap<string, Item>;
const keyOf = (p: Project, id: string) => itemKeys(p).get(id) ?? id;
/**
 * The agent that reads. `full` is full access, and `there` who else with that Hub has heard from.
 * One that reads with full access is there itself.
 */
export type TriageReader = {
  agent: string;
  client: string;
  full: boolean;
  there?: There | undefined;
};

/**
 * What to do about an entry, for an agent that has never read the guide. Each names one call
 * that works for whoever is told it, and all are under 200 characters.
 */
export const triageSays = {
  report:
    "Someone reported this. Check that it's real without claiming it. Then use triage: accept it, merge it into work that covers it, park it or drop it, and say why in note.",
  idea: "An agent suggests this. Use triage to merge, park or drop it, and say why in note. If it's worth building, the owner decides, so pass accept and leave: true.",
  bug: "The owner reported this bug. Find the work it belongs to, then use triage: accept it with under, merge it if that work covers it, or accept it alone if nothing fits. Say why in note.",
  /** The first two where the owner accepts what agents report themselves. */
  reportHere:
    "Someone reported this. Check that it's real without claiming it. If it should be done, use triage with accept and leave: true. Else merge it, park it or drop it. Say why in note.",
  /** In Hands-on, where a coordinator settles none. `pass` goes after what it is. */
  reportYours: "Someone reported this. Check that it's real without claiming it.",
  ideaYours: "An agent suggests this.",
  pass: "The owner decides here and doesn't see it yet. If they should, use triage with leave: true and say why in note. Else say with an outcome what you'd do.",
  own: "This was reported from your session. If a helper of yours reported it, check it, then use triage with doneBy. If you reported it yourself and no other agent will look, pass leave: true.",
  ownIdea:
    "This was suggested from your session. If a helper of yours suggested it, use triage with doneBy: merge, park or drop it, or pass leave: true if the owner should see it. Another agent sorts your own.",
  /** Its own while nobody else could sort it, so that the owner has it. */
  ownAlone:
    "This was reported from your session and waits for the owner. If a helper of yours reported it, check it, then use triage with doneBy. If it is no longer needed, take it back with drop.",
  /** The first two in Hands-on, where nobody but the owner settles one. */
  ownYours:
    "This was reported from your session, and the owner decides here but doesn't see it yet. If it's real, use triage with leave: true and say why in note. If a helper reported it, add doneBy.",
  ownIdeaYours:
    "This was suggested from your session. If a helper of yours suggested it and the owner should see it, use triage with doneBy and leave: true. Another agent sorts your own.",
  /** After the words for a report, for the coordinator of a package it could join: one or a few (B138). */
  joins: (key: string) =>
    `If it belongs under ${key}, which you coordinate now, you may accept it there yourself, with under: ${key}.`,
  joinsOne: (key: string) =>
    `If it belongs under an issue you coordinate now, such as ${key}, you may accept it there yourself: name that issue in under.`,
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
    "You reported this, and it waits for the owner, so don't start on it. If it is no longer needed, take it back with triage and drop, and say why in note.",
  withdrawAgents:
    "You reported this, and it waits for another agent with full access, so don't start on it. If it is no longer needed, take it back with triage and drop, and say why in note.",
  parked: "This is parked as an idea, so nobody works on it.",
  dropped: "This was dropped from triage, so nobody works on it.",
  /** After the words for an entry under something nobody works on, where this agent decides. */
  first: (key: string) =>
    `${key} above this is in triage too. Accept that first, or accept this under other work.`,
  elsewhere: (key: string) =>
    `${key} above this isn't planned, so accept this only under other work.`,
  /** After either, by whether this agent can put it back. */
  back: "If something has changed, restore it with triage and back, and say in note what.",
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
  /** Whom it waits for. Nobody, for an idea while no agent with full access is there (B129). */
  decides?: WaitsFor;
  /** The key of the work or the requirement it went into. */
  into?: string;
};
export function standingOf(
  p: Project,
  item: Item,
  items: Items,
  standard: Standard,
  there: There | undefined,
): Standing | undefined {
  // Most of a project is planned, and `list` asks this of every item.
  if (takenIn(item) || !outOfPlan(p, item)) return undefined;
  if (waitsInTriage(item)) {
    const who = decides(p, item, items, standard, there);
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

/**
 * What an agent with a key for the cloud reads of its own instead: a helper's work counts as the
 * agent's there, so it can't sort that (B105).
 */
const keySays: Partial<Record<keyof typeof triageSays, string>> = {
  own: "This was reported by you or with your key. Another agent sorts it. If the owner should know of it now, use triage with leave: true. If it is no longer needed, take it back with drop.",
  ownIdea:
    "This was suggested by you or with your key, so another agent sorts it. If it is no longer needed, take it back with triage and drop.",
  ownAlone:
    "This was reported by you or with your key and waits for the owner. If it is no longer needed, take it back with drop.",
  ownYours:
    "This was reported by you or with your key, and the owner decides here but doesn't see it yet. If it's real, use triage with leave: true and say why in note.",
  ownIdeaYours: "This was suggested by you or with your key, so another agent sorts it.",
};

/** The same with what it is and who reported it, for an agent that can write. */
export type Entry = Standing & {
  origin: "report" | "idea";
  /** The agent that reported it, or Owner. */
  by: string;
  /** It came from this agent's own session, or under its name where no session is known. */
  own?: true;
  /** What this agent can do about it. */
  says: string;
};
export function entryOf(
  p: Project,
  item: Item,
  items: Items,
  standard: Standard,
  reader: TriageReader,
): Entry | undefined {
  const { agent, client, full } = reader;
  const stands = standingOf(p, item, items, standard, withAsker(reader.there, reader));
  if (!stands) return undefined;
  const { level } = levelOf(p, item, items, standard);
  const by = trailOf(p, item.id)?.by;
  const own = sameAgent(by, askerOf(reader));
  /** By how the level tells agents apart, which goes for accepting it and for taking it back. */
  const strictly = reportedBy(p, item, {
    agent,
    client,
    level,
  });
  /** What the coordinator of a package reads besides, of a report that could join it (B138). */
  const joins = () => {
    const work = openPackage(p, standard.now);
    if (!full || stands.decides !== "coordinator" || work?.coordinator !== agent) return undefined;
    if (work.level !== "delegated" || (originOf(item) === "idea" && !ownersBug(p, item)))
      return undefined;
    const here = levelOf(p, item, items, standard);
    const outside = here.level !== "delegated" || here.coordinator !== agent;
    const [key = "", ...more] = work.items.map((id) => keyOf(p, id));
    return outside ? triageSays[more.length ? "joinsOne" : "joins"](key) : undefined;
  };
  /** What it reads of its own. */
  const mine = (what: "own" | "ownIdea" | "ownAlone" | "ownYours" | "ownIdeaYours") =>
    (withKey(client) && keySays[what]) || triageSays[what];
  const says = () => {
    if (stands.state === "merged") return triageSays.merged(stands.into ?? "");
    if (stands.state === "requirement") return triageSays.requirement(stands.into ?? "");
    if (stands.state !== "waiting") {
      const back = { outcome: "back", note: "-" } as const;
      const can = agentTriage(p, item, back, reader, items, standard).does === "settle";
      return `${triageSays[stands.state]} ${can ? triageSays.back : triageSays.again}`;
    }
    const agents = stands.decides !== "owner";
    if (agents && full) {
      const bug = ownersBug(p, item);
      const idea = originOf(item) === "idea";
      if (own && level === "hands-on") return mine(idea ? "ownIdeaYours" : "ownYours");
      if (own && idea) return mine("ownIdea");
      if (!own && !bug && level === "hands-on")
        return `${triageSays[idea ? "ideaYours" : "reportYours"]} ${triageSays.pass}`;
      if (!own && !bug && idea) return triageSays.idea;
      if (!own && !bug && (level === "checkpoints" || strictly)) return triageSays.reportHere;
      const what = bug
        ? `${triageSays.bug} ${triageSays.unsureBug}`
        : `${triageSays.report} ${triageSays.unsure}`;
      // Accepted where it is, nobody could work on it.
      const parent = item.parent ? items.get(item.parent) : undefined;
      const at = parent && waitsAbove(p, parent, items);
      const place = at && triageSays[waitsInTriage(at) ? "first" : "elsewhere"](keyOf(p, at.id));
      return [own ? mine("own") : what, place].filter(Boolean).join(" ");
    }
    // Its own it can take back, but not in Hands-on, nor once it is with the owner.
    if (strictly && level !== "hands-on" && !withOwner(p, item)) {
      if (full) return mine("ownAlone");
      return agents ? triageSays.withdrawAgents : triageSays.withdraw;
    }
    return agents ? triageSays.adviseAgents : triageSays.advise;
  };
  return {
    ...stands,
    origin: originOf(item),
    by: by ? (by.agent ?? "Agent") : "Owner",
    ...(own ? { own: true as const } : {}),
    says: [says(), joins()].filter(Boolean).join(" "),
  };
}

/**
 * Whether an agent has said all it can about an entry: in Hands-on a coordinator settles none, so
 * once it has said what it would do, the entry leaves its queue until the text changes (B129). So
 * it does for other sessions of its name, unless it was only the author that said something.
 */
export function saidAll(
  p: Project,
  item: Item,
  items: Items,
  standard: Standard,
  reader: Pick<TriageReader, "agent" | "client">,
) {
  if (levelOf(p, item, items, standard).level !== "hands-on") return false;
  const { by, advice = [] } = trailOf(p, item.id) ?? {};
  return advice.some(
    (one) =>
      sameAgent(one.by, askerOf(reader)) ||
      (one.by.agent === reader.agent && !sameAgent(by, one.by)),
  );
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
  standard: Standard,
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
