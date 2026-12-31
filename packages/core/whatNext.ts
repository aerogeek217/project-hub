import type { Project } from "../contracts";
import { surfaceLabel } from "../contracts/harness";
import type { Item, ReviewSetting } from "../contracts/work";
import { workerName } from "./agentsPage";
import { type Check, deliveryOf, nameOf, needName, picturesIn, sentBy } from "./checks";
import { checksAgain, handedWords, leftOn, type OwnersNow, ownersNow } from "./coordinatorPage";
import { passesOn, waitsOn as waitsNow } from "./coordinators";
import { dayOf } from "./dates";
import { agentWait, reviewersOf, reviewText } from "./focus";
import type { SessionRow } from "./harness";
import type { InboxRow, Opens } from "./inboxPage";
import { heldByEpic, type Inactive, restsWith } from "./later";
import { awayWords, yoursWords } from "./levelPage";
import { claimWaits, heard, levelFor, noAgent, type Standard, whoAt } from "./levels";
import { hubNames, type Names } from "./names";
import { placeThen, type Rank } from "./next";
import { writesTo } from "./planPage";
import { isPlan, takesPlans } from "./plans";
import {
  agentMayClose,
  agentName,
  agentsFirst,
  didWork,
  filedAlone,
  isSpot,
  ledItself,
  listed,
  looksFirst,
  othersPart,
  ownersToClose,
  type Request,
} from "./requests";
import { type RequirementView, sameText, withChange } from "./requirements";
import { wholeOf } from "./rounds";
import { confirmSays, suggestionWords } from "./rulesPage";
import { waitsInTriage } from "./tiers";
import { type Away, awayOf, type There } from "./trail";
import { answered, ownerTriage, type TriageCall } from "./triage";
import { droppedAt, entriesWords, keptAt } from "./triagePage";
import { keptSince } from "./waits";
import { outcomeWords } from "./wakeUps";
import { checksLeft, staysWords } from "./wholeCheck";
import { blockedBy, reservedBy, sharing, workspace } from "./work";

/**
 * What the owner is looking at, in one line above its title, and what their answer does, in one
 * sentence beside it (B139, W26). Every place that shows either takes it from here. Who may start
 * or close what is decided elsewhere, and is asked there. A plan's sentence is in planPage.ts,
 * with the rest of what is said of plans.
 */

/** A line of Hub's, with the names in it that someone else gave, in their order. */
export type Told = { text: string; names: string[] };
export const told = (text: string, ...names: (string | undefined)[]): Told => ({
  text,
  names: names.flatMap((name) => name || []),
});
/** Two of them, one after the other. */
const both = (one: Told, two: Told | undefined): Told =>
  two ? { text: `${one.text} ${two.text}`, names: [...one.names, ...two.names] } : one;
/**
 * What finished work goes by besides the project, so that whoever asks says all of it (B138): how
 * much the owner checks at this moment, and who with full access Hub has heard from. `there` is
 * undefined while that isn't known.
 */
export type Now = { standard: Standard; there: There | undefined };
const from = (who: string | undefined) => (who ? ` from ${who}` : "");
/** Several names, or how many there are. Undefined when Hub knows none. */
function several(names: readonly (string | undefined)[]) {
  const all = [...new Set(names.flatMap((name) => name ?? []))];
  return all.length > 2 ? `${all.length} agents` : listed(all) || undefined;
}
/** Who sent some work, as the owner reads it. Undefined for what they did themselves. */
export function senderOf(p: Project, r: Request) {
  const agent = deliveryOf(p, r)?.by.agent;
  if (agent) return agentName(agent);
  const { worker } = workspace(p).items.get(r.on) ?? {};
  if (worker?.kind !== "Human") return sentBy(p, r) ? agentName(sentBy(p, r) ?? "") : undefined;
  return workerName(worker) === "you" ? undefined : worker.name;
}
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Whether anybody ever began on some of this work, or on anything under it. */
function begunOn(p: Project, ids: readonly string[]) {
  const { items } = workspace(p);
  const begun = new Set<string>();
  for (const { is } of writesTo(p)) if (is.stage !== "To do") begun.add(is.id);
  const seen = new Set<string>();
  return [...begun].some((id) => {
    seen.clear();
    for (let at: string | null = id; at && !seen.has(at); at = items.get(at)?.parent ?? null) {
      if (ids.includes(at)) return true;
      seen.add(at);
    }
    return false;
  });
}
const lookOnly = "You can look, but you don't have to.";
const done = ({ kind }: Item) => told(`Everything in this ${kind.toLowerCase()} is done.`);
/** Finished work, with who sent it and the pictures that came with it. */
function finishedWork(r: Request | undefined, who: string | undefined, end: string) {
  const pictures = r && picturesIn([r]);
  return told(`Finished work${from(who)}${end}${pictures ? `, with ${pictures}` : ""}.`, who);
}
/** Why something is the owner's to check: in a few words for its row, and as the line says it. */
export type Comes = { note: string; says: Told };
const comes = (note: string, why: string, name: string): Comes => ({
  note,
  says: told(`It comes to you because ${why}.`, name),
});
function away(name: string, why: Away | undefined, { now }: Standard) {
  const words = awayWords(name, why, now);
  return comes(words, words, name);
}
const didIt = (name: string) => comes(`${name} did this itself`, `${name} did it itself`, name);
/** Whether everything in an epic or a milestone is done. */
export const allDone = (p: Project, item: Item) => wholeOf(p, item)?.open.length === 0;
/**
 * The same for work that was an agent's to check and is the owner's by now, as `ownersNow` gives it
 * (B138), and what an epic with everything done waits for, as `wholesLater` does.
 */
export function ownersWhy(
  { project: p, item, request, waits: { kind, name, away: why } }: Omit<OwnersNow, "id">,
  standard: Standard,
): Comes {
  const { items } = workspace(p);
  if (kind === "work") {
    const all = blockedBy(item, items);
    const first =
      all.length > 3 ? `${all.length} other issues` : listed(all.map((id) => nameOf(p, id)));
    const says = `It can't be finished before ${first} ${all.length === 1 ? "is" : "are"}.`;
    return { note: `Blocked by ${first}`, says: told(says) };
  }
  // Work they check themselves is theirs whether that agent is there or not (PH-86).
  if (item.ownerCheck)
    return { note: "Yours to review", says: told(yoursWords(p, item, standard)) };
  if (kind === "silent") return away(name, why, standard);
  if (kind === "ended")
    return comes("The work session ended", `the work session with ${name} has ended`, name);
  const agent = whoAt(p, item, items, standard, { agent: name, client: "" });
  if (!request && allDone(p, item)) {
    if (wholeOf(p, item)?.done.some(({ by }) => by?.agent === name) && !othersPart(p, item, agent))
      return comes(`${name} did this itself`, `${name} did the work in it itself`, name);
  } else {
    if (ledItself(p, item, name) || (!request && didWork(p, item, agent))) return didIt(name);
    const alone = filedAlone(p, item, agent);
    if (alone)
      return comes(
        `${name} ${alone} this itself`,
        `${name} ${alone} it itself and no other agent has worked on it`,
        name,
      );
  }
  return { note: "Yours to review", says: told(yoursWords(p, item, standard)) };
}
/**
 * The same for a check that was the owner's from the start, where they chose who finishes work: that
 * agent did it, left it to them, or isn't there to look at it. Undefined for one that comes to them
 * either way.
 */
export function cameWhy(p: Project, item: Item, r: Request, { standard, there }: Now) {
  const who = whoAt(p, item, workspace(p).items, standard, noAgent);
  // What waited for them when a work session ended stays theirs because of who coordinated that.
  const since = keptSince(p, item, standard.now);
  const name = since?.theirs ? since.coordinator : who.closer;
  if (name === undefined || r.kind !== "verify" || r.resolution || isSpot(r)) return undefined;
  // One that was asked to check it and left it to them says so with the check itself.
  if (handedWords(p, r)) return undefined;
  // An epic with everything done, which that agent sent on to them.
  if (r.raise.handed === "left" && r.by.agent === name)
    return { note: `${name} left this to you`, says: told(`${name} left it to you.`, name) };
  if (ledItself(p, item, name)) return didIt(name);
  const might = agentsFirst(who) && there !== undefined && !heard(there, name);
  return might && agentMayClose(p, item, { ...who, agent: name }, { claimed: false }).ok
    ? away(name, awayOf(there, name), standard)
    : undefined;
}
/** Which agent looks at some work by now, and what comes after that. Undefined where that is the owner. */
export function checkerNow(p: Project, item: Item, { standard, there }: Now) {
  const waits = waitsNow(p, item, workspace(p).items, standard, there);
  if (waits?.kind !== "coordinator" && waits?.kind !== "reviewer") return undefined;
  const { kind, name } = waits;
  if (kind === "coordinator") return { name };
  const who = whoAt(p, item, workspace(p).items, standard, { agent: name, client: "" });
  if (ownersAfter(p, item, name, { standard, there })) return { name, after: null };
  // Whether it goes on from there isn't known while Hub doesn't know who is there.
  if (there === undefined || who.closer === undefined) return { name };
  return { name, after: passesOn(p, item, who, there) ? who.closer : null };
}
/**
 * Who has to review finished work that an agent is to look at, in the few words of a list. It goes by
 * what the page of the issue goes by, so that the two say the same (PH-118).
 */
export function reviewNote(
  p: Project,
  item: Item,
  now: Now,
): { text: string; wait?: true; stuck?: true } {
  const { standard, there } = now;
  const by = { standard: standard.review, now: standard.now };
  // One that is limited to a project or to reading can't review for the whole of it.
  const full = there?.some((one) => !("limited" in one));
  const why = leftOn(p, item, { ...by, coordinator: full })?.why;
  if (why === "yours" || ownersNow([p], { ...by, there }).some((one) => one.item.id === item.id))
    return { text: "Waiting for you", wait: true };
  const next = checkerNow(p, item, now);
  if (why === "late" && next)
    return { text: `${next.name} has had this for over a day`, stuck: true };
  if (why && why !== "held" && !next)
    return { text: "No agent has picked up the review", stuck: true };
  return { text: next ? agentWait(next.name) : reviewText(item) };
}
/**
 * Whether work that names an agent to check it comes to the owner after that, where they chose nobody
 * to close it and that agent may not either.
 */
export function ownersAfter(p: Project, item: Item, name: string, { standard }: Now) {
  const who = whoAt(p, item, workspace(p).items, standard, { agent: name, client: "" });
  if (who.closer !== undefined || agentMayClose(p, item, who, { claimed: false }).ok) return false;
  return !looksFirst(item, who) || ownersToClose(p, item);
}
/** The line for one request, wherever that shows: a plan, a question, or finished work. */
export function requestIs(p: Project, r: Request, now: Now): Told {
  const who = r.by.agent ? agentName(r.by.agent) : undefined;
  if (isPlan(r)) {
    const built = begunOn(p, [r.on]) ? "" : " Nothing is built yet.";
    return told(`A plan${from(who)} to approve.${built}`, who);
  }
  if (r.kind === "decide") return told(`A question from ${who ?? "an agent"}.`, who);
  if (isSpot(r)) return told(`Already closed by ${who ?? "an agent"}. ${lookOnly}`, who);
  const item = workspace(p).items.get(r.on);
  return both(
    finishedWork(r, senderOf(p, r), " to review"),
    item && cameWhy(p, item, r, now)?.says,
  );
}
/** The line for whole requirements that are ready to check. */
export function checkIs(p: Project, { requests, requirements: { length: needs } }: Check): Told {
  const what = needs === 1 ? "A finished requirement" : `${needs} finished requirements`;
  const names = requests.map((one) => senderOf(p, one));
  const pictures = picturesIn(requests);
  const pieces = `${count(requests.length, "issue")}${from(several(names))}`;
  return told(
    `${what} to review, with ${pieces}${pictures ? ` and ${pictures}` : ""}.`,
    ...(new Set(names).size > 2 ? [] : new Set(names)),
  );
}
/** The line for a requirement an agent suggests, or for a change to one. */
export function proposalIs(p: Project, view: RequirementView, who: string): Told {
  const by = agentName(who);
  if (view.record.state !== "proposed") return told(`A change to a requirement, from ${by}.`, by);
  const now = begunOn(p, view.work) ? "" : " Nobody works on it yet.";
  return told(`The wording of a new requirement, from ${by}.${now}`, by);
}
/** Who checks finished work, and who after that where the owner chose that agent. */
function checksIt({ name, after }: { name: string; after?: string | null }) {
  if (after === undefined) return told(`${name} will review it.`, name);
  if (after === null) return told(`${name} will review it, and then it comes to you.`, name);
  return told(`${name} will review it, and ${after} after that.`, name, after);
}
/**
 * What it is that waits, whoever it is from: a plan, finished work, the wording of a requirement.
 * `shown` is the check as the owner has it open, when that isn't the one there is by now.
 */
export function whatItIs(opens: Opens, now: Now, shown?: Check): Told {
  switch (opens.pane) {
    case "approve": {
      const who = agentName(opens.request.agent);
      return told(`${who} wants to do something that needs your permission.`, who);
    }
    case "session": {
      const { harness } = opens.row;
      return told(`A session in ${harness} is waiting for you.`, harness);
    }
    case "plan":
    case "decide":
    case "spot": {
      const { request, project: p } = opens.row;
      return request ? requestIs(p, request, now) : told("A question from an agent.");
    }
    case "discuss": {
      const { event, who, item } = opens.waiting;
      const on = opens.key ? ` on ${opens.key}` : "";
      const where = item ? on : " in Messages";
      if (event.startsWith("reopened@"))
        return told(`${who} reopened what you asked${where}.`, who);
      if (event.startsWith("outcome@")) return told(`${who} answered what you asked${where}.`, who);
      return told(
        asksIn(event) ? `A question from ${who}${where}.` : `A message from ${who}${on}.`,
        who,
      );
    }
    case "verify": {
      const { project: p, request } = opens.row;
      const check = shown ?? opens.row.check;
      const [r] = check?.requests ?? (request ? [request] : []);
      if (check?.requirements.length) return checkIs(p, check);
      return r ? requestIs(p, r, now) : finishedWork(r, undefined, " to review");
    }
    // Nobody asked for this check, so all Hub has is who worked on it.
    case "review": {
      const { requester, project: p, item, waits } = opens.row;
      const who = requester && requester !== "Owner" ? agentName(requester) : undefined;
      if (!item || !waits) return finishedWork(undefined, who, " to review");
      const { says } = ownersWhy({ ...opens.row, item, reviewer: "", waits }, now.standard);
      return both(allDone(p, item) ? done(item) : finishedWork(undefined, who, " to review"), says);
    }
    // Another agent has it, unless nobody comes for it or it is the owner's to check by now.
    case "agents": {
      const { row, why, waits } = opens;
      const { project: p, item, request: r, requester } = row;
      const who = r ? senderOf(p, r) : requester ? agentName(requester) : undefined;
      if (waits) {
        const { says } = ownersWhy({ ...row, waits }, now.standard);
        const whole = waits.kind === "work" || (!r && allDone(p, item));
        return both(whole ? done(item) : finishedWork(r, who, " to review"), says);
      }
      const next = checkerNow(p, item, now);
      if (why === "held" || (next && item.hold)) return finishedWork(r, who, ", on hold");
      if (why && !next) return finishedWork(r, who, " to review");
      return both(
        finishedWork(r, who, ""),
        !next
          ? told(lookOnly)
          : why === "late"
            ? told(`${next.name} hasn't reviewed it for over a day.`, next.name)
            : checksIt(next),
      );
    }
    case "entry": {
      const { item, mine, origin, who } = opens.row;
      const by = who ? agentName(who) : "an agent";
      const how =
        item.stage === "To do"
          ? ", not planned yet"
          : item.stage === "Done"
            ? ", done already"
            : "";
      if (mine) return told(`${origin === "idea" ? "Your idea" : "A new bug you reported"}${how}.`);
      return told(`${origin === "idea" ? "An idea" : "A new bug"} from ${by}${how}.`, by);
    }
    case "group":
      return told(`${entriesWords(opens.row.entries)} to look at, not planned yet.`);
    case "ideas":
      return told("Ideas you kept, for another look.");
    case "proposal": {
      const { view, project: p, who } = opens.row;
      return proposalIs(p, view, who);
    }
    case "rules": {
      const { one, state } = opens;
      return one ? told(suggestionWords(one, state).says, one.by) : told(confirmSays(state));
    }
    case "handoff": {
      const { requester, item } = opens.row;
      const by = requester ? agentName(requester) : undefined;
      const to = item?.worker ? workerName(item.worker) : "you";
      return told(`Work ${by ?? "someone"} handed to ${to}.`, by, to === "you" ? undefined : to);
    }
    case "wake": {
      const { from, over } = opens.row.wait;
      const by = agentName(from.name);
      const ended = over && outcomeWords(over);
      const now = over ? "ready to continue" : "to continue later";
      return told(`Work ${by} stopped, ${ended ? `and the wait ${ended}` : now}.`, by);
    }
    case "revisit": {
      const { revisitDate } = opens.row.project;
      // At noon, so no time zone moves it to another day.
      const day = revisitDate && dayOf(`${revisitDate}T12:00:00`);
      return told(`A reminder you set${day ? ` for ${day}` : ""}.`);
    }
  }
}
/**
 * The same above the title of one issue in its panel, from the rows of its project. Undefined when
 * nothing about it waits. A piece of a whole requirement is finished work by itself there.
 */
export function waitsOn(
  rows: readonly Pick<InboxRow, "opens" | "itemId">[],
  item: string,
  now: Now,
) {
  for (const { opens, itemId } of rows) {
    if (opens.pane === "group") {
      const row = opens.row.entries.find((one) => one.item.id === item);
      if (row) return whatItIs({ pane: "entry", row }, now);
    }
    const piece =
      opens.pane === "verify" && opens.row.check?.requests.find((one) => one.on === item);
    if (piece) return requestIs(opens.row.project, piece, now);
    // Where a session or an approval belongs to an issue, that is no answer about the issue.
    if (itemId === item && opens.pane === "discuss")
      // The issue is the one they are looking at.
      return whatItIs({ pane: opens.pane, waiting: opens.waiting }, now);
    if (itemId === item && opens.pane !== "session" && opens.pane !== "approve")
      return whatItIs(opens, now);
  }
  return undefined;
}
/** Whether what waits in Messages is a question, by the event that put it there. */
export const asksIn = (event: string) => /^(?:question|decision)@/.test(event);

/** ", and so is the bug SY-9" or ", and so are 4 bugs": what one answer closes besides the work. */
function andBugs(p: Project, bugs: readonly Item[]) {
  if (!bugs.length) return "";
  if (bugs.length > 3) return `, and so are ${bugs.length} bugs`;
  const names = listed(bugs.map(({ id }) => nameOf(p, id)));
  return bugs.length === 1 ? `, and so is the bug ${names}` : `, and so are the bugs ${names}`;
}
/** What approving leaves as it is: Hub never merges a pull request. `n` is how many are open. */
const stayOpen = (n: number, whose: string) =>
  !n
    ? ""
    : n === 1
      ? ` ${whose} pull request stays open until someone merges it.`
      : ` ${whose} ${n} pull requests stay open until someone merges them.`;
/**
 * Approving finished work by itself, also in a coordinator's place. `bugs` are those that are
 * ticked to close with it, and `pulls` how many of its pull requests are open. It is no check of a
 * requirement it finishes, so that one still asks. With `now` it says which agent needn't look any
 * more, where the owner chose who checks it (B138).
 */
export function checkNext(
  p: Project,
  on: string,
  bugs: readonly Item[] = [],
  pulls = 0,
  now?: Now,
): Told {
  const item = workspace(p).items.get(on);
  const { name } = (now && item && checkerNow(p, item, now)) ?? {};
  const free = name ? `, and ${name} doesn't have to review it` : "";
  const views = checksLeft(p, on);
  const needs = `${listed(views.map((view) => needName(p, view)))} still ${views.length === 1 ? "needs" : "need"}`;
  return told(
    `If you approve, ${nameOf(p, on)} is done${andBugs(p, bugs)}${free}.${stayOpen(pulls, "Its")}${views.length ? ` ${needs} your review after that.` : ""}`,
    name,
  );
}
/** The same for work an agent closed. Whatever the owner does but send it back, it stays closed. */
export const spotNext = (p: Project, on: string, bugs: readonly Item[] = []): Told =>
  told(
    `${nameOf(p, on)} stays closed, whether you say it looks good or do nothing.${
      bugs.length
        ? ` If it looks good, ${bugs.length === 1 ? `the bug ${nameOf(p, bugs[0]?.id ?? "")} is` : `${bugs.length} bugs are`} done too.`
        : ""
    }`,
  );
/**
 * Sending work back. `bug` is whether that files one. With `now` it says who checks it the next time,
 * where the owner chose that (B138).
 */
export function backNext(p: Project, item: Item, bug: boolean, now?: Now): Told {
  const to = item.worker ? workerName(item.worker) : undefined;
  const rest = bug ? ", and Hub adds a bug for it" : "";
  return both(
    told(`${nameOf(p, item.id)} goes back${to ? ` to ${to}` : ""}${rest}.`, to),
    now && againSays(checksAgain(p, item, now.standard, now.there), now.there),
  );
}
function againSays(again: ReturnType<typeof checksAgain>, there: There | undefined) {
  if (!again) return undefined;
  if (again.by === "owner") return told("You review it again when it's done.");
  const { name } = again;
  if (again.by === "reviewer")
    return again.after
      ? told(`${name} reviews it next time, and ${again.after} after that.`, name, again.after)
      : told(`${name} reviews it next time, and then it comes to you.`, name);
  if (!again.away) return told(`${name} reviews it next time.`, name);
  const why = awayOf(there, name);
  const back = !why
    ? "it's connected"
    : "since" in why
      ? "Hub has heard from it again"
      : "it has full access";
  return told(`${name} reviews it next time if ${back} by then. If not, it comes to you.`, name);
}
/** Approving whole requirements, with every piece of the check and the bugs that close with it. */
export function wholeNext(p: Project, check: Check, bugs: readonly Item[], pulls = 0): Told {
  const { requests, requirements } = check;
  const over = new Set([...requests.map(({ on }) => on), ...bugs.map(({ id }) => id)]);
  const ids = requirements.map((view) => view.record.id);
  const isMet = (id: string) => !staysWords(p, [id], over).length;
  const met = requirements.filter((view) => isMet(view.record.id));
  const [first, ...more] = requests;
  const pieces = more.length ? `these ${requests.length} issues` : first && nameOf(p, first.on);
  const does = [
    met.length &&
      `${listed(met.map((view) => needName(p, view)))} ${met.length === 1 ? "is" : "are"} met`,
    pieces && `${pieces} ${more.length ? "are" : "is"} done${andBugs(p, bugs)}`,
  ].filter(Boolean);
  const left = staysWords(p, ids, over);
  const stay = stayOpen(pulls, more.length ? "Their" : "Its");
  return told([`If you approve, ${does.join(" and ")}.${stay}`, ...left].join(" "));
}

/** Answering a question, or dismissing it, which needs no more than a press (B149). */
export function decideNext(r: Request): Told {
  const who = r.by.agent ? agentName(r.by.agent) : "The agent";
  return told(
    `${who} gets your answer, and Hub keeps it in Docs. If you dismiss the question, the agent hears that instead.`,
    who,
  );
}
/**
 * What allowing does, which is never the last word, and what denying does. The agent waits for it
 * and goes on at once, so neither can be undone, and that is said before (B166).
 */
export function allowNext(agent: string, deny = false): Told {
  const who = agentName(agent);
  return deny
    ? told(
        `If you deny it, nothing runs. ${who} is told, with your comment if you add one. You can't undo that.`,
        who,
      )
    : told(
        "If you allow it, Hub asks you again in a separate window. Nothing runs before that. You can't undo either answer.",
      );
}
/** Where an agent needs a folder or a program that only the owner can choose (PH-183). */
export const chooseNext = () =>
  told(
    "A separate window opens where you choose it. If you close that window without choosing, the request stays here.",
  );
/** Hub can't answer in a session, so this says where to. */
export function sessionNext({ session: s, harness }: SessionRow): Told {
  const place = [s.surface && `in ${surfaceLabel[s.surface]}`, s.machine && `on ${s.machine}`];
  const where = [harness, place.filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return told(`Answer in ${where}. Once it continues, you will no longer see it here.`, where);
}
/** A reply in Messages. It is never an approval, whatever it says. */
/** With nobody named it's for the topic as a whole. */
export const replyNext = ({ who }: { who: string | undefined }): Told =>
  told(
    `${who ?? "Everyone in this topic"} gets your reply. A reply doesn't approve any work.`,
    who,
  );
/** Work that was handed to a person. There is nothing to answer. */
export const handoffNext = (p: Project, on: string): Told =>
  told(`${nameOf(p, on)} leaves the Inbox once someone works on it or changes it.`);
export const revisitNext = ({ title }: Pick<Project, "title">): Told =>
  told(`${title} stays in the Inbox until you set another date.`, title);
/**
 * Work that waits for one agent's check. Who comes after that is in the line above its title, and so
 * is who has it where that isn't the agent the work names.
 */
export function reviewerNext(p: Project, on: string, reviewer: string): Told {
  const item = workspace(p).items.get(on);
  return !item || itNames(item, reviewer)
    ? told(
        `${agentWait(reviewer)}. If that takes too long, open ${nameOf(p, on)} and approve it or send it back yourself.`,
        reviewer,
      )
    : told(`Open ${nameOf(p, on)} if you want to approve it or send it back yourself.`);
}
/** The same in a few words, for its row. */
export const reviewerNote = (reviewer: string) => agentWait(reviewer);
/** Whether an agent is the one the work names, and does not have it in the place of that one. */
function itNames(item: Item, reviewer: string) {
  const names = reviewersOf(item);
  return !names.length || names.includes(reviewer);
}
/**
 * Work that is the owner's and has no check to answer (B138): an epic or a milestone with everything
 * done, which is finished where it stands. `later` is while other work comes before it.
 */
export const wholeSelf = (p: Project, on: string, later = false): Told =>
  told(
    later
      ? `Nobody has to do anything about ${nameOf(p, on)} until then.`
      : `Open ${nameOf(p, on)}, and set it to done if it's right.`,
  );

/**
 * Accepting a new requirement or a change to one. `same` is whether the owner says that only the
 * wording changes, so that their check still counts, and `nothing` that it says all of it already.
 */
export function proposalNext(
  p: Project,
  view: RequirementView,
  { same = false, nothing = false } = {},
): Told {
  const { record, work } = view;
  const key = needName(p, view);
  if (record.state === "proposed") {
    const there =
      work.length === 1
        ? `${nameOf(p, work[0] ?? "")} is for it already.`
        : work.length
          ? `${work.length} issues are for it already.`
          : "Nobody starts before there's an issue for it.";
    return told(`If you approve it, ${key} counts as agreed. ${there}`);
  }
  if (nothing) return told(`If you keep the current text, nothing about ${key} changes.`);
  const again = !!view.checked && !same && !sameText(record, withChange(view));
  return told(
    `If you approve it, ${key} changes as shown.${again ? " You have to review it again then." : ""}`,
  );
}

/** What a no to a suggestion does (B231). `text` is what stays as it is, or nothing for a new one. */
export const declineNext = (by: string, isNew: boolean): Told => {
  const who = agentName(by);
  return told(
    `${isNew ? "Nothing is added." : "The text stays as it is."} ${who} hears about it, with your reason if you give one, and can suggest something better.`,
    who,
  );
};
/** What an idea is while it is an epic with nothing in it, said before the owner makes it one. */
export const noIssuesYet = "Nobody works on it until it has issues.";
/** The statuses of projects that agents leave alone, and what the owner calls the columns. */
type OwnLists = { inactive?: Inactive; names?: Names };
/** Who can start on some work once an answer has left it like this. Undefined when Hub can't tell. */
function whoStarts(
  p: Project,
  then: Item,
  review: ReviewSetting | undefined,
  now: Date,
  { inactive, names = hubNames }: OwnLists,
) {
  const standard = { review, now: now.getTime() };
  const items = new Map(workspace(p).items).set(then.id, then);
  if (!takesPlans(then) || then.stage !== "To do") return undefined;
  if (then.hold) return "Nobody starts on it while it's on hold.";
  const rests = restsWith(p, then, items, { inactive });
  if (rests) return `Agents leave this project alone while it's ${rests}.`;
  const later = heldByEpic(p, then, items, { now: now.getTime() });
  if (later)
    return `${nameOf(p, later.id)} is under ${names.Later}, so agents leave this alone until you move it to ${names.Now} or ${names.Next}.`;
  const first = blockedBy(then, items);
  if (first.length)
    return `Nobody starts on it until ${
      first.length > 3
        ? `the ${first.length} issues that block it are`
        : `${listed(first.map((id) => nameOf(p, id)))} ${first.length === 1 ? "is" : "are"}`
    } done.`;
  if (reservedBy(then, items, sharing(p, now.getTime())).length) return undefined;
  return claimWaits(p, then, items, standard)
    ? "An agent has to send you a plan first."
    : levelFor(p, then, items, standard) && "Agents can start on it then.";
}
/** A place in a list, as it is said: first, 2nd, 3rd, 11th. */
export function nth(n: number) {
  if (n === 1) return "first";
  const last = n % 100 > 10 && n % 100 < 14 ? 0 : n % 10;
  return `${n}${["th", "st", "nd", "rd"][last] ?? "th"}`;
}
/**
 * What an answer to a new bug or an idea does with it. A yes says where it stands in the backlog
 * then, with the priority and the epic the owner chose, and who can start on it (B153).
 * `own` has what the owner calls things, and which projects agents leave alone (B154).
 */
export function entryNext(
  p: Project,
  item: Item,
  call: Pick<TriageCall, "outcome" | "into" | "under" | "kind" | "priority">,
  standard: ReviewSetting | undefined,
  rank: Rank,
  now: Date,
  own: OwnLists = {},
): Told {
  const { items } = workspace(p);
  const name = nameOf(p, item.id);
  const open = call.outcome === "merge" && call.into === undefined;
  const why = open ? undefined : ownerTriage(p, item, call, items, now)?.why;
  if (why) return told(why);
  switch (call.outcome) {
    case "accept": {
      // The owner answers what they read, and what comes of it goes by how it is now, such as on hold.
      const then = answered(p, items.get(item.id) ?? item, call);
      if (then.kind === "Epic") return told(noIssuesYet);
      const at = placeThen(p, then, rank, now.getTime());
      const place = at === undefined ? "" : `It'll be ${nth(at)} in the backlog.`;
      const who = whoStarts(p, then, standard, now, own) ?? "";
      return told([place, who].filter(Boolean).join(" ") || "It'll be part of the plan as it is.");
    }
    case "merge": {
      const into = call.into === undefined ? undefined : items.get(call.into);
      if (!into)
        return told(`If you merge this, ${name} becomes part of the issue you choose here.`);
      const other = nameOf(p, into.id);
      return told(
        `If you merge this, ${name} becomes part of ${other}. ${
          waitsInTriage(into)
            ? `${other} is still waiting for an answer itself.`
            : `Whoever works on ${other} sees it too.`
        }`,
      );
    }
    case "park":
      return told(`If you keep this for later, nobody works on ${name}. ${keptAt}`);
    default:
      return told(`If you say no to this, nobody works on ${name}. ${droppedAt}`);
  }
}
/**
 * How the owner says no to what an agent suggests, and who can see that. `reasons` is whether they
 * can say why right there.
 */
export function otherAnswer(by: string, reporter: string | undefined, reasons = true): Told {
  const names = [...new Set([by, ...(reporter ? [reporter] : [])])].map(agentName);
  return told(
    `Not what you want? Choose another answer. ${listed(names)} can see what you chose${reasons ? ", and why if you add a reason" : ""}.`,
    ...names,
  );
}
