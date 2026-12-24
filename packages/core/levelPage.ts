import type { Project, WorkResult } from "../contracts";
import type { Preferences } from "../contracts/preferences";
import { type Item, type ReviewLevel, type ReviewSetting, reviewLevels } from "../contracts/work";
import { ownerRows } from "./attention";
import type { LeftWhy, OwnersNow } from "./coordinatorPage";
import { coordinatorWait, holdWords } from "./focus";
import { itemKeys } from "./keys";
import {
  anyStandard,
  closesItself,
  heard,
  levelOf,
  levelsIn,
  levelWords,
  noAgent,
  type Standard,
  sameSetting,
  stricter,
  whoAt,
} from "./levels";
import { isPlan, takesPlans } from "./plans";
import {
  agentMayClose,
  forCoordinator,
  heldQuestion,
  isSpot,
  ledItself,
  listed,
  openOn,
  othersPart,
  ownersToClose,
  quoted,
  type Request,
  requests,
  withTheOwner,
} from "./requests";
import { lastPieceOf, requirementKey, requirements } from "./requirements";
import { wholeOf } from "./rounds";
import type { Sends } from "./sends";
import { agentTasks, takenIn } from "./tiers";
import type { There } from "./trail";
import { keptSince } from "./waits";
import { workspace } from "./work";

/**
 * What the screens say about how much the owner checks, and how a choice is saved
 * (B63, ADR 0044). The rules themselves are in levels.ts.
 */

/** What each level is, in the words the owner reads first. Its name stands small beside them. */
export const levelSays: Record<ReviewLevel, string> = {
  "hands-on": "You check everything",
  checkpoints: "You check finished work",
  delegated: "Your coordinator checks finished work",
};
/** The same inside a sentence. */
const saysIn = (level: ReviewLevel) =>
  `${levelSays[level].charAt(0).toLowerCase()}${levelSays[level].slice(1)}`;
/** What each level means for the owner, after that. */
export const levelMeans: Record<ReviewLevel, string> = {
  "hands-on":
    "Before an agent starts on one of your issues, it sends you a plan and waits for your go-ahead. None of your issues is finished until you've checked it, and you decide on everything agents report or suggest. Another agent can have a look first, but it can't answer for you.",
  checkpoints:
    "Your coordinator may close small things itself, and you can see which. It also finds the place for bugs you report, and it may drop what agents report or suggest. Nothing they suggest is built until you accept it.",
  delegated:
    "Your coordinator closes the work or sends it back. You can look at everything afterwards, and Hub picks about one in five of the closed issues for you to look at. Your coordinator also decides on bugs. Ideas worth building, new requirements and your own ideas still come to you.",
};
export const alwaysYours =
  "Whatever you choose, only you can decide on these: agents' questions, work they report a problem with, the last issue of a User requirement, changes to your requirements, anything that needs your permission, and what you marked “I check this myself”.";
/**
 * Said where the owner leaves work to a coordinator and none could come. `coordinator` is
 * whether an agent with full access is connected, and undefined while that isn't known.
 */
export const connectedLine = (levels: readonly ReviewLevel[], coordinator: boolean | undefined) =>
  coordinator === false && levels.includes("delegated")
    ? "No coordinator is connected now, so finished work comes to you."
    : undefined;
/** What following the other projects comes to, as the default is now. */
export const sameMeans = (standard: ReviewSetting | undefined) =>
  `At the moment, ${saysIn(standard?.level ?? "checkpoints")}.`;

/** Where the owner names nobody in Settings, as the first of the names to choose from (B138). */
export const anyLead = "Any agent with full access";
/** The same for a project, which then has the one of the others. */
export const sameLead = (standard: ReviewSetting | undefined) =>
  `Same as my other projects (${standard?.coordinator ?? anyLead.toLowerCase()})`;
/** The agents to choose from: those with full access, and the one that is chosen, also when it is gone. */
export const leadChoices = (leads: readonly string[] | undefined, chosen: string | undefined) =>
  [...new Set([...(leads ?? []), ...(chosen ? [chosen] : [])])].sort((a, b) => a.localeCompare(b));
/**
 * What naming one agent means, under the choice. `there` is who with full access Hub has heard
 * from, and undefined while that isn't known.
 */
export function leadWords(name: string | undefined, there: There | undefined) {
  if (name === undefined) return undefined;
  return there && !heard(there, name)
    ? `${name} isn't connected, so finished work comes to you.`
    : `Only ${name} may finish what other agents did. What ${name} did itself comes to you.`;
}
/** Said where there is nobody to choose. */
export const noLeads =
  "There's no agent to choose yet. Give one full access under Agent access, and its name shows here.";

/**
 * The levels a project and its areas have of their own, as the owner chose or is choosing them,
 * and the agent it names to coordinate, or none where it has the one of the other projects (B138).
 */
export type Chosen = {
  own: ReviewLevel | null;
  areas: Readonly<Record<string, ReviewLevel>>;
  coordinator?: string | undefined;
};
export function chosenIn(p: Project): Chosen {
  const { own, areas, coordinator } = levelsIn(p);
  return {
    own: own?.level ?? null,
    areas: Object.fromEntries([...areas].map(([id, set]) => [id, set.level])),
    ...(coordinator === undefined ? {} : { coordinator }),
  };
}
/** The same with another agent named, or none. */
export const leadIn = ({ own, areas }: Chosen, coordinator: string | undefined): Chosen => ({
  ...{ own, areas },
  ...(coordinator === undefined ? {} : { coordinator }),
});
/** The agent that holds for a project where the owner named one, there or for every project. */
export const leading = ({ coordinator }: Chosen, standard: ReviewSetting | undefined) =>
  coordinator ?? standard?.coordinator;
/** Whether agents may finish anything here, so that it matters which one. */
export const leadCounts = (c: Chosen, standard: ReviewSetting | undefined) =>
  [applying(c, standard), ...Object.values(c.areas)].some((level) => level !== "hands-on");
const levelAt = (c: Chosen, area?: string) =>
  area === undefined ? c.own : (c.areas[area] ?? null);
/** The same with one level changed: the project's, or an area's. */
export function setIn(c: Chosen, area: string | undefined, level: ReviewLevel | null): Chosen {
  if (area === undefined) return { ...c, own: level };
  const { [area]: _was, ...areas } = c.areas;
  return { ...c, areas: level ? { ...areas, [area]: level } : areas };
}
/** Where two choices differ, the project first. */
function differing(a: Chosen, b: Chosen): (string | undefined)[] {
  const areas = new Set([...Object.keys(a.areas), ...Object.keys(b.areas)]);
  return [undefined, ...areas].filter((area) => levelAt(a, area) !== levelAt(b, area));
}
export const sameChosen = (a: Chosen, b: Chosen) =>
  a.coordinator === b.coordinator && !differing(a, b).length;
/** The level that holds for a project where no area has its own. */
export const applying = ({ own }: Chosen, standard: ReviewSetting | undefined): ReviewLevel =>
  own ?? standard?.level ?? "checkpoints";

/** What an area can have its own level for: a top-level epic the owner has taken in, as in `levelWrong`. */
const isArea = (item: Item | undefined) => item?.kind === "Epic" && !item.parent && takenIn(item);
/**
 * Someone else's text for inside a sentence, such as an area's title. Two characters set it apart,
 * as `bdi` does on a page, so one written from right to left never turns the words around it. Any
 * of that kind within it go, or they would end it early.
 */
const apart = (text: string) => `\u2068${text.replace(/[\u2066-\u2069]/g, "")}\u2069`;
const titleOf = (p: Project, area: string) =>
  apart(workspace(p).items.get(area)?.title ?? "An epic");
export type AreaChoice = {
  id: string;
  title: string;
  /** It is no area any more, but still has a level, which can only be taken away. */
  gone?: true;
};
/** The areas the dialog lists, in the order of the map. Two of a name are told apart by their keys. */
export function areaChoices(p: Project, { areas }: Chosen): AreaChoice[] {
  const { items } = workspace(p);
  const list = [...items.values()].filter((item) => isArea(item) || areas[item.id]);
  const keys = itemKeys(p);
  return list.map((item) => {
    const twin = list.some((one) => one !== item && one.title === item.title);
    const title = twin ? `${item.title} (${keys.get(item.id) ?? item.id.slice(0, 8)})` : item.title;
    return { id: item.id, title, ...(isArea(item) ? {} : { gone: true as const }) };
  });
}
/** Choices for what stopped being an area since: none of them can be saved. */
const lost = (p: Project, was: Chosen, next: Chosen) =>
  differing(was, next).filter(
    (area): area is string =>
      area !== undefined && !!levelAt(next, area) && !isArea(workspace(p).items.get(area)),
  );
/** What of a choice can still be saved. */
export const settable = (p: Project, was: Chosen, next: Chosen): Chosen =>
  lost(p, was, next).reduce((c, area) => setIn(c, area, levelAt(was, area)), next);
export function lostWords(p: Project, was: Chosen, next: Chosen) {
  const titles = lost(p, was, next).map((area) => titleOf(p, area));
  if (!titles.length) return undefined;
  return titles.length === 1
    ? `${titles[0]} isn't an epic of this project any more, so it can't have its own setting.`
    : `${listed(titles)} aren't epics of this project any more, so they can't have their own settings.`;
}

/** The button in a project's Details: "You check finished work, except in 2 epics". */
export function checksLabel(p: Project, standard: ReviewSetting | undefined) {
  const chosen = chosenIn(p);
  const level = applying(chosen, standard);
  const n = Object.values(chosen.areas).filter((own) => own !== level).length;
  return `${levelSays[level]}${n ? `, except in ${n} ${n === 1 ? "epic" : "epics"}` : ""}`;
}
/** The line under an area on the map, when it has a level of its own. */
export function areaLine(p: Project, area: string) {
  const own = levelsIn(p).areas.get(area);
  return own && levelSays[own.level];
}
/** Areas named in one line of Settings before they are counted. */
const areasShown = 3;
/** The projects with a level or a coordinator of their own, or an area with a level, for Settings. */
export function ownSettings(projects: readonly Project[]) {
  return projects.flatMap((p) => {
    const { own, areas, coordinator } = chosenIn(p);
    const parts = reviewLevels.flatMap((level) => {
      const at = Object.keys(areas).filter((area) => areas[area] === level);
      if (!at.length) return [];
      const named =
        at.length > areasShown ? `${at.length} epics` : listed(at.map((a) => titleOf(p, a)));
      return [`${own ? saysIn(level) : levelSays[level]} in ${named}`];
    });
    if (own) parts.unshift(levelSays[own]);
    if (coordinator !== undefined) parts.push(`${apart(coordinator)} coordinates`);
    return parts.length ? [{ id: p.id, title: p.title, text: parts.join(", ") }] : [];
  });
}

/**
 * A stand-in for the project with other levels, so that a choice is judged by the same
 * rule as every write. It goes by an ID of its own: what Hub works out of a project is
 * kept by its ID, and a choice nobody saved must never answer for the project.
 */
function asIf(p: Project, chosen: Chosen): Project {
  const last = p.history.at(-1);
  if (!last) return p;
  const entry = (work: {
    level: ReviewLevel | null;
    capability?: string;
    coordinator?: string;
  }) => ({
    ...last,
    actor: "Owner" as const,
    work: { type: "level" as const, ...work },
  });
  // The work of an open session keeps what was chosen for that (B138).
  const { coordinator } = chosen;
  return {
    ...p,
    id: `${p.id}:${JSON.stringify(chosen)}`,
    history: [
      ...p.history.filter(({ work }) => work?.type === "session"),
      ...(chosen.own || coordinator
        ? [entry({ level: chosen.own, ...(coordinator ? { coordinator } : {}) })]
        : []),
      ...Object.entries(chosen.areas).map(([capability, level]) => entry({ level, capability })),
    ],
  };
}
/**
 * Whether agents can't close all of this work, though they may close each piece as it is now:
 * closing the others would leave one as the last piece of a user requirement (`lastPieceOf`).
 */
function oneStays(p: Project, open: Item[], items: ReadonlyMap<string, Item>) {
  const ids = new Set(open.map((item) => item.id));
  return [...requirements(p).values()].some(
    ({ record, work, byAgent }) =>
      record.for === "user" &&
      record.state === "accepted" &&
      work.some((id) => ids.has(id)) &&
      work.every((id) => ids.has(id) || items.get(id)?.stage === "Done" || byAgent.includes(id)),
  );
}
/**
 * What a choice means for the work that waits for the owner now, the same work Needs
 * you lists, and for work agents have started or want to start. Undefined when it
 * changes nothing for any of it.
 */
export function waitingLine(
  p: Project,
  next: Chosen,
  standard: ReviewSetting | undefined,
  now: Date,
) {
  const then = asIf(p, next);
  const goesBy = { review: standard, now: now.getTime() };
  const said = [
    checksLine(p, next, goesBy),
    leavingLine(leavingIn(p, goesBy, then, goesBy), leading(next, standard)),
    ...plansLines(p, next, goesBy),
  ];
  return said.filter((line) => line !== undefined).join(" ") || undefined;
}
/**
 * Finished work that waits for a coordinator where the owner checks more from now on: whether one
 * may still close it, by the project and the default as they will be once this is saved.
 */
type Leaving = { closable: boolean };
function leavingIn(p: Project, was: Standard, then: Project, standard: Standard): Leaving[] {
  const { items } = workspace(p);
  return [...items.values()].flatMap((item) => {
    if (item.stage !== "Review" || !openOn(p, item).some(forCoordinator)) return [];
    const who = whoAt(then, item, items, standard, noAgent);
    const { level } = who;
    if (level === "delegated" || level === levelOf(p, item, items, was).level) return [];
    const own = who.closer !== undefined && ledItself(p, item, who.closer);
    const theirs = item.hold || ownersToClose(p, item) || own || !!withTheOwner(p, item, who);
    return [{ closable: level === "checkpoints" && !theirs }];
  });
}
/**
 * What becomes of it. It stays with coordinators, or the one the owner names, and the Inbox shows
 * it to the owner until one has settled it.
 */
function leavingLine(leaves: Leaving[], name = "a coordinator") {
  const n = leaves.length;
  if (!n) return undefined;
  const closable = leaves.filter((one) => one.closable).length;
  if (n === 1)
    return `1 finished issue is waiting for ${name}, who ${
      closable
        ? "can still close it if it's small, or leave it to you"
        : "can't close it any more, only send it back or leave it to you"
    }. Until then you can see it in the Inbox.`;
  return `${n} finished issues are waiting for ${name}, who ${
    closable
      ? `can still close ${closable === n ? "small ones" : "some of them"} and leave the rest to you`
      : "can't close them any more, only send them back or leave them to you"
  }. Until then you can see them in the Inbox.`;
}
/** The same in Settings, for every project that goes by the default, when that changes. */
export function defaultLine(
  projects: readonly Project[],
  was: ReviewSetting | undefined,
  level: ReviewLevel,
  now: number,
  coordinator = was?.coordinator,
) {
  const then = { review: { level, ...(coordinator === undefined ? {} : { coordinator }) }, now };
  return leavingLine(
    projects.flatMap((p) => leavingIn(p, { review: was, now }, p, then)),
    // One name is only right when every one of these projects goes by it.
    projects.some((p) => levelsIn(p).coordinator !== undefined) ? undefined : coordinator,
  );
}
/** What a choice changes about plans (B63): what goes on without one, and who no longer waits for an answer. */
function plansLines(p: Project, next: Chosen, standard: Standard) {
  const { items } = workspace(p);
  const agent = agentTasks(p);
  const then = asIf(p, next);
  const strict = (of: Project, item: Item) =>
    levelOf(of, item, items, standard).level === "hands-on";
  const started = [...items.values()].some(
    (item) =>
      (item.stage === "Doing" || item.stage === "Review") &&
      takesPlans(item) &&
      !agent.has(item.id) &&
      strict(then, item) &&
      !strict(p, item),
  );
  const plans = [...requests(p).values()].filter((r) => {
    const item = items.get(r.on);
    return isPlan(r) && !r.resolution && item && strict(p, item) && !strict(then, item);
  }).length;
  return [
    ...(started ? ["Agents go on with what they've started, without a plan."] : []),
    ...(plans
      ? [
          plans > 1
            ? `The ${plans} plans waiting for you stay in the Inbox, but agents can start without your answer.`
            : "The plan waiting for you stays in the Inbox, but an agent can start without your answer.",
        ]
      : []),
  ];
}
/**
 * What waits for the owner to check all stays with them, so what differs is who may close
 * it first. It never says more than agents could close, and gives a number only where that
 * is how many.
 */
function checksLine(p: Project, next: Chosen, standard: Standard) {
  const { items } = workspace(p);
  const ids = ownerRows([p], new Date(standard.now)).flatMap((row) =>
    row.check
      ? row.check.requests.map((r) => r.on)
      : row.kind === "review" && row.item
        ? [row.item.id]
        : [],
  );
  const waiting = [...new Set(ids)].flatMap((id) => items.get(id) ?? []);
  const then = asIf(p, next);
  const level = (of: Project, item: Item) => levelOf(of, item, items, standard).level;
  if (waiting.every((item) => level(p, item) === level(then, item))) return undefined;
  // Nobody closes work on hold, nor what is with the owner already where that stays with them. The
  // one agent they name closes nothing that it did itself (B138).
  const theirs = (item: Item) => {
    const who = whoAt(then, item, items, standard, noAgent);
    const own = who.closer !== undefined && ledItself(p, item, who.closer);
    return own || !!withTheOwner(p, item, who);
  };
  const lead = leading(next, standard.review);
  const other = lead ?? "another agent";
  const open = waiting.filter(
    (item) =>
      !item.hold && !ownersToClose(p, item) && !theirs(item) && level(then, item) !== "hands-on",
  );
  const any = open.filter((item) => level(then, item) === "delegated").length;
  const small = open.length - any;
  const n = waiting.length;
  if (n === 1)
    return `The issue waiting for your check stays with you, ${
      any
        ? `but ${other} can close it first`
        : small
          ? `but ${other} can close it first if it's small`
          : "and no agent can close it"
    }.`;
  const stay = `The ${n} issues waiting for your check stay with you`;
  if (!any && !small) return `${stay}, and no agent can close them.`;
  const which = oneStays(p, open, items)
    ? `${open.length === 2 ? "one" : "some"} of them`
    : any === n
      ? "them"
      : small === n
        ? "small ones"
        : small
          ? "some of them"
          : `${any} of them`;
  return `${stay}, but ${other} can close ${which} first.`;
}
/**
 * Once any part of a project is Delegated, agents' closes everywhere in it may be picked
 * (`pickable`). Only said where agents close anything outside that part.
 */
export function mixedLine(chosen: Chosen, standard: ReviewSetting | undefined) {
  const held = [applying(chosen, standard), ...Object.values(chosen.areas)];
  return held.includes("delegated") && held.includes("checkpoints")
    ? "Your coordinator checks part of this project, so Hub also picks some of what agents close in the rest of it for you to look at."
    : undefined;
}
const monthMs = 30 * 24 * 60 * 60_000;
/**
 * What agents closed in the last 30 days without the owner's check, each piece once, and
 * what the owner did about it since: something to choose a level by (ADR 0044). "Looked
 * at" is only what they answered, since Hub can't tell what they read.
 */
export function closedLine(p: Project, now: number) {
  const known = requests(p);
  const pieces = new Map<string, "closed" | "looked" | "back">();
  const stages = new Map<string, Item["stage"]>();
  for (const { work: w, actor, at } of p.history) {
    if (!w || !("item" in w)) continue;
    const { id, stage } = w.item;
    const was = stages.get(id);
    stages.set(id, stage);
    const time = Date.parse(at);
    if (w.unchecked && time > now - monthMs && time <= now) {
      if (!pieces.has(id)) pieces.set(id, "closed");
    } else if (actor === "Owner" && pieces.has(id)) {
      const passed = w.resolve?.some((r) => r.outcome === "passed" && known.get(r.id)?.raise.spot);
      if (was === "Done" && stage !== "Done") pieces.set(id, "back");
      else if (passed && pieces.get(id) === "closed") pieces.set(id, "looked");
    }
  }
  const n = pieces.size;
  if (!n) return undefined;
  const closed = `In the last 30 days, agents closed ${n} ${n === 1 ? "issue" : "issues"} without your check.`;
  const back = [...pieces.values()].filter((what) => what === "back").length;
  const looked = back + [...pieces.values()].filter((what) => what === "looked").length;
  if (!looked) return closed;
  const which = n === 1 ? "it" : looked;
  if (looked === 1) return `${closed} You looked at ${which}${back ? " and sent it back" : ""}.`;
  return `${closed} You looked at ${which} and sent ${back || "none"} back.`;
}

/**
 * Under "I check this myself": who may close this piece of work as things stand.
 * Undefined where that tick says it already, and for anything but open work of the
 * owner's: an area, an idea or an agent's own step.
 */
export function itemLine(p: Project, item: Item, items: Map<string, Item>, standard: Standard) {
  if ((item.kind !== "Issue" && item.kind !== "Subtask") || !takenIn(item)) return undefined;
  if (item.stage === "Done" || item.ownerCheck || agentTasks(p).has(item.id)) return undefined;
  if (item.hold) return "Nobody can finish this while it's on hold.";
  const last = lastPieceOf(p, item.id).map((view) => requirementKey(p, view));
  if (last.length)
    return `Only you can finish this, since it may be the last issue for ${listed(last)}.`;
  if (ownersToClose(p, item))
    return "Only you can finish this, since an agent reported a problem with it.";
  if (closesItself(p, item, items, standard)) return "This closes once an agent says it's fixed.";
  const { level, coordinator } = levelOf(p, item, items, standard);
  if (level === "hands-on") return "Only you can finish issues here.";
  if (staysTheirs(p, item, standard)) return withOwner(item);
  const small = level === "delegated" ? "" : " if it's small";
  if (coordinator === undefined) return `Another agent may close this${small}.`;
  return ledItself(p, item, coordinator)
    ? `${coordinator} did this, so only you can finish it.`
    : `${coordinator} may finish this${small}.`;
}

/** Whether no agent closes it because it is with the owner already, or names a person. */
function staysTheirs(p: Project, item: Item, standard: Standard) {
  return !!withTheOwner(p, item, whoAt(p, item, workspace(p).items, standard, noAgent));
}
/** Why, in the owner's words. */
const withOwner = ({ reviewer }: Item) =>
  reviewer?.kind === "Human"
    ? `Only you can finish this, since ${apart(reviewer.name)} is named to check it.`
    : "Only you can finish this, since it came to you to check and you haven't answered yet.";

/** What holds work that waits for a coordinator: the reason, or the question the owner has to answer. */
export function heldLine(p: Project, item: Item) {
  if (!item.hold) return undefined;
  const question = heldQuestion(p, item);
  return question ? `On hold until you answer ${quoted(question)}` : `${holdWords}: ${item.hold}`;
}
/**
 * The row of work that waits for a coordinator, among agents' reviews: how it stands with that.
 * Short enough for a narrow window to show all of it, but for a long reason.
 */
export function waitLine(
  p: Project,
  item: Item,
  why: LeftWhy | undefined,
  standard: Standard = anyStandard,
) {
  if (why === "yours") return `Yours to check${item.hold ? ", but on hold" : ""}`;
  if (why === "nobody") return "No coordinator is connected";
  if (why === "late") return "Not checked for over a day";
  const { coordinator } = levelOf(p, item, workspace(p).items, standard);
  return heldLine(p, item) ?? (coordinator ? `Waiting for ${coordinator}` : coordinatorWait);
}
/**
 * Who checks work that waits for a coordinator, and what the owner can do, on its own page. `why`
 * is what `leftWaiting` says of it: undefined while there is nothing for the owner to do. `there`
 * is whether an agent that could check it is connected, undefined while that isn't known. What
 * holds it stands above this, in `heldLine`.
 */
export function waitWords(
  p: Project,
  item: Item,
  standard: Standard,
  why: LeftWhy | undefined,
  there?: boolean,
) {
  if (item.hold) {
    const until = item.heldFor ? "before you've answered the question" : "while it's on hold";
    return `${why === "yours" ? `${yoursWords(p, item, standard)} You can't` : "Nobody can"} approve this ${until}, but you can send it back.`;
  }
  const answer = "Approve it or send it back.";
  if (why === "late")
    return `No coordinator has checked this for over a day, so have a look yourself. ${answer}`;
  if (why === "nobody")
    return `No coordinator is connected, so this is yours to check for now. ${answer}`;
  if (why === "yours") return `${yoursWords(p, item, standard)} ${answer}`;
  const { coordinator } = levelOf(p, item, workspace(p).items, standard);
  const who = there
    ? `${coordinator ?? "Your coordinator"} will check this.`
    : `This is waiting for ${coordinator ?? "a coordinator"} to check it.`;
  return `${who} You can also approve it or send it back yourself.`;
}
/**
 * Why work that was an agent's to check is the owner's by now (B138): a few words for its row in
 * the Inbox, and whole sentences for what opens. `ownersNow` gives such work.
 */
export function ownersWords(
  { project: p, item, request, waits: { kind, name } }: OwnersNow,
  standard: Standard,
) {
  const whole = request ? undefined : wholeOf(p, item);
  const did = whole?.done.some(({ by }) => by?.agent === name);
  const own = whole
    ? did && !othersPart(p, item, { agent: name, client: "" })
    : ledItself(p, item, name);
  const done = whole ? `Everything in this ${item.kind.toLowerCase()} is done. ` : "";
  const does = whole ? "Open it, and set it to done if it's right." : "Approve it or send it back.";
  if (kind === "silent")
    return {
      note: `${name} isn't connected`,
      says: `${done}${name} isn't connected, so this is yours to check. ${does}`,
    };
  if (kind === "ended")
    return {
      note: "The work session ended",
      says: `${done}The work session with ${name} has ended, so this is yours to check. ${does}`,
    };
  const why = !whole
    ? yoursWords(p, item, standard)
    : own
      ? `${name} did the work itself, so only you can finish it.`
      : "Only you can finish it.";
  return {
    note: own ? `${name} did this itself` : "Yours to check",
    says: `${done}${why} ${does}`,
  };
}
/**
 * The same for a check that was the owner's from the start, where they chose who finishes work: that
 * agent did it, or isn't there to look at it. Undefined for one that comes to them either way.
 */
export function cameWords(
  p: Project,
  item: Item,
  r: Request,
  standard: Standard,
  there: There | undefined,
) {
  const who = whoAt(p, item, workspace(p).items, standard, noAgent);
  const { level } = who;
  // What waited for them when a work session ended stays theirs because of who coordinated that.
  const since = keptSince(p, item, standard.now);
  const name = since?.theirs ? since.coordinator : who.closer;
  if (name === undefined || r.kind !== "verify" || r.resolution || isSpot(r)) return undefined;
  if (ledItself(p, item, name))
    return {
      note: `${name} did this itself`,
      says: `${name} did this, so only you can finish it.`,
    };
  const might = level === "delegated" && there !== undefined && !heard(there, name);
  if (!might || !agentMayClose(p, item, { ...who, agent: name }, { claimed: false }).ok)
    return undefined;
  return {
    note: `${name} isn't connected`,
    says: `${name} isn't connected, so this came to you.`,
  };
}
/** Why it is the owner's to check by now. */
function yoursWords(p: Project, item: Item, standard: Standard) {
  if (item.ownerCheck) return "You said you'd check this yourself.";
  // An idea that was put away can wait here too, and is as much theirs as the rest.
  const { hold: _hold, suggestion: _idea, ...plain } = item;
  const { items } = workspace(p);
  const { level, coordinator } = levelOf(p, item, items, standard);
  const own = coordinator !== undefined && ledItself(p, item, coordinator);
  const free = level === "checkpoints" && !own && !staysTheirs(p, item, standard);
  return free && !ownersToClose(p, item)
    ? `You check finished work here now, but ${coordinator ?? "a coordinator"} may still close this if it's small.`
    : (itemLine(p, plain, items, standard) ?? "This is yours to check now.");
}

/** One write. With a coordinator, or `null` for the one of the other projects, it sets that too. */
export type LevelChange = {
  area?: string;
  level: ReviewLevel | null;
  coordinator?: string | null;
};
/**
 * The writes a choice takes, one for the project and one for each area. In an order that
 * never leaves any work where the owner checks less than both before and after them all,
 * since agents write in between and a later one may fail: the project first when it gets
 * stricter and last when it doesn't, and areas get a level before others lose theirs.
 * One inside another loses its own last, or its work would fall to the other's level
 * just before that goes too. An agent the owner names comes before anything else, and any agent
 * again after it, so with the project's level at the other end those are two writes (B138).
 */
export function changesIn(
  p: Project,
  was: Chosen,
  next: Chosen,
  standard: ReviewSetting | undefined,
): LevelChange[] {
  const all = differing(was, next);
  const areas = all.flatMap((area) =>
    area === undefined ? [] : { area, level: levelAt(next, area) },
  );
  const [from, to] = [applying(was, standard), applying(next, standard)];
  const strict = from !== to && stricter(from, to) === to;
  const named = leading(next, standard) !== undefined;
  const level = all.includes(undefined);
  const led = was.coordinator !== next.coordinator;
  const own = { level: next.own };
  const lead = led ? { coordinator: next.coordinator ?? null } : {};
  let first: LevelChange[] = [];
  let last: LevelChange[] = [];
  if (level && led && areas.length && named !== strict) {
    first = [named ? { level: was.own, ...lead } : own];
    last = [named ? own : { ...own, ...lead }];
  } else if (level || led) {
    if (level ? strict : named) first = [{ ...own, ...lead }];
    else last = [{ ...own, ...lead }];
  }
  const { items } = workspace(p);
  const depth = (area = "") => {
    const above = new Set([area]);
    for (let at = items.get(area)?.parent; at && !above.has(at); at = items.get(at)?.parent)
      above.add(at);
    return above.size;
  };
  return [
    ...first,
    ...areas.filter((change) => change.level),
    ...areas.filter((change) => !change.level).sort((a, b) => depth(a.area) - depth(b.area)),
    ...last,
  ];
}
/** A choice once one of its writes is saved. */
const withChange = (c: Chosen, { area, level, coordinator }: LevelChange) => {
  const next = setIn(c, area, level);
  return coordinator === undefined ? next : leadIn(next, coordinator ?? undefined);
};
/** Whether a project has what a write would set. */
const has = (c: Chosen, { area, level, coordinator }: LevelChange) =>
  levelAt(c, area) === level &&
  (coordinator === undefined || (c.coordinator ?? null) === coordinator);

/** Why Hub refused to change a level, for `saveLevels` to say with what was saved. */
export function levelRefusal({ reason, why }: Extract<WorkResult, { ok: false }>) {
  if (reason === "conflict") return movedOn;
  return why === levelWords.area ? gone : (why ?? "");
}
const movedOn = "The project changed just now.";
const gone = "Not an epic any more.";
export type LevelsSaved = {
  ok: boolean;
  /** The levels as they are now, as far as this save knows: what the rest of the choice differs from. */
  base: Chosen;
  /** What was saved and what wasn't, when something wasn't. */
  text?: string;
  /** How far it came, when some of it was saved before the rest failed: `text` without what to do now. */
  partly?: string;
};
/**
 * Saves a choice, each level in a write of its own, and stops at the first that fails.
 * A write goes out, or goes again on a newer project, only while the levels there are what
 * the owner chose from, so one another window set is never overwritten unseen.
 */
export async function saveLevels(
  p: Project,
  was: Chosen,
  next: Chosen,
  standard: ReviewSetting | undefined,
  send: Sends["send"],
): Promise<LevelsSaved> {
  let base = was;
  const changes = changesIn(p, was, next, standard);
  for (const [i, change] of changes.entries()) {
    const { area, level, coordinator } = change;
    const from = base;
    const to = withChange(base, change);
    const action = {
      ...{ type: "level" as const, level },
      ...(area ? { capability: area } : {}),
      ...(coordinator === undefined ? {} : { coordinator }),
    };
    const sent = await send(
      (now) => (has(chosenIn(now), change) ? undefined : { action }),
      (now) => sameChosen(chosenIn(now), from) || sameChosen(chosenIn(now), to),
    );
    /** Stops here, with what of the choice was saved by then. */
    const stop = (at: number, why: { text: string; unsure?: string }): LevelsSaved => {
      const names = changes.map((one) => {
        if (one.area) return titleOf(p, one.area);
        return one.coordinator !== undefined && one.level === was.own
          ? "the coordinator"
          : "the project";
      });
      const said = failedWords(names.slice(0, at), names[at] ?? "", names.slice(at + 1), why);
      return { ok: false, base, ...said };
    };
    if (!sent.ok) return stop(i, sent);
    base = to;
    // The page may have learned meanwhile of a level another window set.
    if (i + 1 < changes.length && !sameChosen(chosenIn(sent.project), base))
      return stop(i + 1, { text: movedOn });
  }
  return { ok: true, base };
}
function failedWords(
  saved: string[],
  failed: string,
  rest: string[],
  { text, unsure }: { text: string; unsure?: string },
): { text: string; partly?: string } {
  const say = (what: string, why = "") => ({
    text: [what, why, "Try again."].filter(Boolean).join(" "),
    ...(saved.length ? { partly: what } : {}),
  });
  if (unsure !== undefined) {
    if (!saved.length && !rest.length) return say("Hub couldn't confirm that this was saved.");
    const before = saved.length ? `Saved for ${listed(saved)}. ` : "";
    const after = rest.length ? `, and it isn't saved for ${listed(rest)} yet` : "";
    return say(`${before}Hub couldn't confirm it for ${failed}${after}.`);
  }
  const what = saved.length
    ? `Saved for ${listed(saved)}, but not for ${listed([failed, ...rest])}.`
    : "Nothing was saved.";
  return say(what, text === gone ? `${failed} isn't an epic of this project any more.` : text);
}

/** What changed about the levels elsewhere while the owner was choosing. */
export function movedWords(p: Project, was: Chosen, now: Chosen) {
  const parts = differing(was, now).map((area) => {
    const level = levelAt(now, area);
    if (area === undefined)
      return level
        ? `${saysIn(level)} in the project now`
        : "the project is the same as your other projects now";
    const title = titleOf(p, area);
    return level
      ? `${saysIn(level)} in ${title} now`
      : `${title} doesn't have its own setting any more`;
  });
  if (was.coordinator !== now.coordinator)
    parts.push(
      now.coordinator === undefined
        ? "the coordinator is the same as in your other projects now"
        : `${apart(now.coordinator)} is the coordinator now`,
    );
  const said = listed(parts);
  return `How much you check here changed while you had this open. ${said.charAt(0).toUpperCase()}${said.slice(1)}.`;
}
/** The owner's own choices on top of the levels as they are now. */
export const rebased = (was: Chosen, mine: Chosen, now: Chosen): Chosen =>
  leadIn(
    differing(was, mine).reduce((c, area) => setIn(c, area, levelAt(mine, area)), now),
    was.coordinator === mine.coordinator ? now.coordinator : mine.coordinator,
  );

/** Where the definitions are kept. Either can fail, and a refused write says no reason. */
export type DefinitionsDesk = {
  read: () => Promise<Preferences>;
  write: (p: Preferences) => Promise<Preferences>;
};
export type DefaultSaved =
  | { ok: true; stored: Preferences }
  /** With the definitions as they are now, when the default there isn't what the owner chose from. */
  | { ok: false; text: string; stored?: Preferences };
/**
 * Saves the default for every project without its own, and who coordinates those (B138), and nothing
 * else: it goes on top of the definitions as they are stored now. `was` is the default the owner
 * chose from, so one another window set is shown and never overwritten unseen. Without a
 * `coordinator` that stays as it was, and `null` is any agent with full access.
 */
export async function saveDefault(
  desk: DefinitionsDesk,
  was: ReviewSetting | undefined,
  level: ReviewLevel,
  coordinator: string | null = was?.coordinator ?? null,
): Promise<DefaultSaved> {
  const review: ReviewSetting = { level, ...(coordinator === null ? {} : { coordinator }) };
  const read = () => desk.read().catch(() => undefined);
  const elsewhere = (stored: Preferences): DefaultSaved => {
    const theirs = stored.review ?? { level: "checkpoints" as const };
    const says = (one: ReviewSetting) =>
      theirs.level === level ? (one.coordinator ?? anyLead) : levelSays[one.level];
    return {
      ok: false,
      stored,
      text: `Nothing was saved. This changed to “${says(theirs)}” in another window while you had it open. Save again to change it to “${says(review)}”.`,
    };
  };
  let stored = await read();
  if (!stored)
    return {
      ok: false,
      text: "Hub couldn't read your settings, so nothing was saved. Try again.",
    };
  // Once more when other definitions moved between the read and the write.
  for (let again = true; ; again = false) {
    if (sameSetting(stored.review, review)) return { ok: true, stored };
    if (!sameSetting(stored.review, was)) return elsewhere(stored);
    try {
      return { ok: true, stored: await desk.write({ ...stored, review }) };
    } catch {
      const now = await read();
      if (!now) return { ok: false, text: "Hub couldn't confirm that this was saved. Try again." };
      const moved = now.revision !== stored.revision;
      stored = now;
      // The answer was lost, or another window was first: the start of the loop tells which.
      if (moved && again) continue;
      if (sameSetting(stored.review, review)) return { ok: true, stored };
      return { ok: false, text: "Nothing was saved. Try again." };
    }
  }
}
