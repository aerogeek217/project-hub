import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { workerName } from "./agentsPage";
import { type ItemEntry, idleWords, letGo, ownEntries, putBack, ranOut } from "./assignments";
import { landed } from "./blockers";
import { agentReviews, nameOf, requestRowId, sentBy } from "./checks";
import { atTime, lately } from "./dates";
import type { InboxRow, Opens } from "./inboxPage";
import { claimed } from "./issuePanel";
import { heldByEpic, type Inactive, restsWith } from "./later";
import { yoursWords } from "./levelPage";
import { claimWaits, planOn } from "./levels";
import { hubNames, type Names } from "./names";
import { agentName, heldQuestion, isCheck, listed, openOn } from "./requests";
import { requirements } from "./requirements";
import { agentTasks, takenIn, waitsInTriage } from "./tiers";
import { ownersAway } from "./trail";
import { decidedWords, type EntryRow, linksStop, placeStops } from "./triagePage";
import { awayWhy, putAway } from "./undo";
import { keepsSays, readyWords, wakeSays, wakeWords } from "./wakePage";
import {
  allDone,
  asksIn,
  cameWhy,
  checkerNow,
  type Now,
  ownersAfter,
  ownersWhy,
  senderOf,
  type Told,
  told,
} from "./whatNext";
import { blockedBy, reservedBy, sentBack, sharing, workAbove, workspace } from "./work";

/**
 * Where an issue stands and who has to act, in one sentence with a color (B181, W30, ADR 0088). The
 * panel and the Inbox take it from here, so an issue says the same wherever it is open. The status
 * itself stands beside it. What an answer does is said by the answer, in whatNext.ts.
 */

/** Yellow, blue, gray, green and red, in that order. */
export type Tone = "you" | "agent" | "idle" | "done" | "stuck";
/** What the owner can do about it right there, when that is no answer. */
export type Act = "unhold" | "takeOver" | "goOn" | "stop" | "checkSelf" | "ready";
export type Stands = {
  tone: Tone;
  /** Whose turn it is, in a word or two. */
  turn: string;
  says: Told;
  /** Why it comes to them, or what the sentence leaves out. */
  more?: Told | undefined;
  act?: Act;
  /** The issues that the sentence is about, by their IDs, so that it can lead to them. */
  leads?: readonly string[];
  /** What of its troubles the sentence tells already, so that no line below says it again. */
  about?: About;
};
export type About =
  "hold" | "blocked" | "claim" | "back" | "taken" | "plan" | "away" | "again" | "read";
/** What decides who can start on it. `names` and `inactive` are from the owner's own lists (B154). */
export type StandsNow = Now & { inactive?: Inactive; names?: Names };

const nothing = "and you have nothing to do.";
/** The same where something else on the issue waits for the owner, so that they do have something to do. */
export const besides = (is: Stands): Stands => ({
  ...is,
  says: { ...is.says, text: is.says.text.replace(`, ${nothing}`, ".") },
});
const yours = "Your turn";
const withWhom = (name: string) => `With ${name}`;
const you = (says: Told, more?: Told): Stands => ({
  tone: "you",
  turn: yours,
  says,
  ...(more ? { more } : {}),
});
const agent = (name: string, says: Told): Stands => ({ tone: "agent", turn: withWhom(name), says });
const idle = (says: Told, turn = "Not started"): Stands => ({ tone: "idle", turn, says });

/** For as long as the owner's answer is on its way and can still be taken back (B60). */
export const answeredNow = idle(told("You answered this."), "Answered");

/** The row that says who has to act on an issue, before any other that is about it as well. */
const first: Partial<Record<Opens["pane"], number>> = {
  ...{ decide: 0, plan: 1, verify: 2, review: 2, entry: 3, handoff: 4, discuss: 5 },
  ...{ wake: 4, agents: 6, spot: 7 },
};
/**
 * The rows of the Inbox that one issue has to show, the most urgent first (B181). A piece of whole
 * requirements stands for itself here, and so does each report of several in one row. What is no
 * answer about the issue, such as a session, isn't among them.
 */
export function rowsOf(rows: readonly InboxRow[], item: string): InboxRow[] {
  const own = rows.flatMap((row): InboxRow[] => {
    const { opens } = row;
    if (opens.pane === "group") {
      const entry = opens.row.entries.find((one) => one.item.id === item);
      return entry
        ? [{ ...row, id: entry.id, itemId: item, opens: { pane: "entry", row: entry } }]
        : [];
    }
    if (opens.pane === "verify" && opens.row.check?.requirements.length) {
      const { row: whole } = opens;
      const request = whole.check?.requests.find((one) => one.on === item);
      const is = request && workspace(whole.project).items.get(item);
      if (!request || !is || !whole.check) return [];
      const check = { ...whole.check, requests: [request], requirements: [], closes: [] };
      return [
        {
          ...row,
          itemId: item,
          opens: { pane: "verify", row: { ...whole, item: is, request, check } },
        },
      ];
    }
    return row.itemId === item && first[opens.pane] !== undefined ? [row] : [];
  });
  /** What only has to be read comes after what asks. */
  const place = ({ opens, look }: InboxRow) =>
    (look ? 20 : 0) +
    (first[opens.pane] ?? 9) +
    (opens.pane === "discuss" ? (asksIn(opens.waiting.event) ? -3 : 0) : 0);
  return own.sort((a, b) => place(a) - place(b));
}

/**
 * Finished work that is on hold waits for nobody, so it has no row. The page of an issue shows what
 * was done all the same, by the row that it had before and has again once it is off hold (B181). It
 * can go back, and nobody approves it until then. Work that was moved to Review by hand has no
 * request to go by.
 */
export function heldRow(p: Project, item: Item): InboxRow | undefined {
  if (!item.hold || item.stage !== "Review") return undefined;
  const request = openOn(p, item).find(isCheck);
  const id = requestRowId(p, request?.id ?? item.id);
  const requester = request ? sentBy(p, request) : (item.worker?.name ?? null);
  const { title } = item;
  const agents = agentReviews([p]).find((one) => one.id === id);
  const about = { id, project: p, item, title, requester, since: request?.at ?? null, line: "" };
  const check = request && { requests: [request], requirements: [], closes: [] };
  return {
    ...{ id, title, word: "Review", stops: false, who: requester, look: true },
    since: request ? Date.parse(request.at) : null,
    ...{ projectId: p.id, project: p.title, itemId: item.id },
    opens: agents
      ? { pane: "agents", row: agents }
      : request && check
        ? { pane: "verify", row: { ...about, kind: "verify", request, check } }
        : { pane: "review", row: { ...about, kind: "review" } },
  };
}
/** What an issue has to show, with the finished work on hold after all that waits. */
export function withHeld(rows: readonly InboxRow[], p: Project, item: Item): readonly InboxRow[] {
  const held = heldRow(p, item);
  return held && !rows.some(({ id }) => id === held.id) ? [...rows, held] : rows;
}

/** What waits for an answer, or for someone's check. */
function waitsWith(opens: Opens, now: StandsNow): Stands | undefined {
  switch (opens.pane) {
    case "verify":
    case "review": {
      const { project: p, item, requester, waits } = opens.row;
      const r = opens.row.check?.requests[0] ?? opens.row.request;
      const by = r
        ? senderOf(p, r)
        : requester && requester !== "Owner"
          ? agentName(requester)
          : undefined;
      const why =
        item &&
        (r
          ? cameWhy(p, item, r, now)
          : waits && ownersWhy({ ...opens.row, item, reviewer: "", waits }, now.standard));
      return you(
        !r && item && allDone(p, item) ? everything(item) : finished(p, item, by, forYou),
        why?.says,
      );
    }
    case "agents":
      return withAgents(opens, now);
    case "spot": {
      const { project: p, request: r } = opens.row;
      const by = r.by.agent ? agentName(r.by.agent) : "An agent";
      const word = workspace(p).items.get(r.on)?.stage === "Done" ? "closed" : "finished";
      return {
        tone: "done",
        turn: "Finished",
        says: told(`${by} ${word} this already, and you can look but don't have to.`, by),
      };
    }
    case "plan": {
      const { project: p, item, request } = opens.row;
      const by = askerOf(request?.by.agent);
      // What else it waits for stands below this, but for where it is, which only this says.
      const rests = item && resting(p, item, now);
      const waits = rests || item?.hold || (item && blockedBy(item, workspace(p).items).length);
      return waits
        ? you(
            told(`${by} sent you a plan, and you have to answer it.`, by),
            rests ? told(rests) : undefined,
          )
        : you(told(`${by} sent you a plan, and work starts once you approve it.`, by));
    }
    case "decide": {
      const { request: r, blocks } = opens.row;
      const by = askerOf(r?.by.agent);
      return you(
        told(
          `${by} asked you a question, and ${blocks ? "this waits for your answer" : "you have to answer it"}.`,
          by,
        ),
      );
    }
    case "discuss": {
      const { event, who } = opens.waiting;
      if (asksIn(event))
        return you(told(`${who} asked you something here, and you have to answer it.`, who));
      // The strip has the button that clears it. What it asks, if anything, only they can tell (B184).
      const says = event.startsWith("reopened@")
        ? `${who} reopened what you asked.`
        : event.startsWith("outcome@")
          ? `${who} answered what you asked.`
          : `${who} wrote to you.`;
      return {
        ...you(told(`${says} Reply or mark it as read.`, who)),
        turn: "New message",
        about: "read",
      };
    }
    case "entry":
      return entry(opens.row);
    case "handoff": {
      const { requester, item } = opens.row;
      const by = requester ? agentName(requester) : "Someone";
      const to = item?.worker ? workerName(item.worker) : "you";
      return to === "you"
        ? {
            ...you(told(`${by} handed this to you, and it's yours to continue.`, by)),
            act: "goOn",
          }
        : {
            // Only the owner sees Hub, so whoever it is hears of it from them.
            ...you(told(`${by} handed this to ${to}, who hears of it only from you.`, by, to)),
            act: "takeOver",
          };
    }
    case "wake":
      return wakes(opens.row.project, opens.row.item, now);
    default:
      return undefined;
  }
}
/** Released work that waits for something, or that can go on by now (B182). */
function wakes(p: Project, item: Item, now: StandsNow): Stands | undefined {
  const waits = wakeSays(p, item, now);
  if (!waits) return undefined;
  const { agent: by, over, says, more } = waits;
  return {
    tone: by === undefined ? "you" : over ? "agent" : "idle",
    turn: over ? readyWords : wakeWords,
    ...{ says, more, act: over ? "takeOver" : "ready" },
  };
}
const askerOf = (name: string | undefined) => (name ? agentName(name) : "An agent");
/**
 * How it came to be in Review: who finished it, unless the owner put it there themselves, also what
 * an agent only let go of. `and` is what comes of it.
 */
function finished(p: Project, item: Item | undefined, by: string | undefined, and: string) {
  const mine = item?.stage === "Review" && ownersReview(p, item);
  const name = mine || by === "you" ? undefined : by;
  const how = mine ? "You put this in Review" : name ? `${name} finished this` : "This is finished";
  return told(`${how}, ${and}`, name);
}
/**
 * Whether the owner's change of the status put it in Review, and nobody handed it in. Back from Done
 * it is as it was before that.
 */
function ownersReview(p: Project, item: Item) {
  let came: ItemEntry | undefined;
  for (const entry of [...ownEntries(p, item.id)].reverse()) {
    const { stage } = entry.work.item;
    if (stage === "Review") came = entry;
    else if (stage !== "Done") break;
  }
  return came?.actor === "Owner" && (came.work.type === "edit" || came.work.type === "create");
}
const forYou = "and you have to review it.";
const everything = ({ kind }: Item) =>
  told(`Everything in this ${kind.toLowerCase()} is done, and you have to review it.`);

/** Finished work that an agent is to check, unless nobody comes for it or it is the owner's by now. */
function withAgents(
  { row, why, waits }: Extract<Opens, { pane: "agents" }>,
  now: StandsNow,
): Stands | undefined {
  const { project: p, item, request: r, requester } = row;
  const by = r ? senderOf(p, r) : requester ? agentName(requester) : undefined;
  const whole = !r && allDone(p, item);
  if (waits) {
    const { says } = ownersWhy({ ...row, waits }, now.standard);
    if (waits.kind === "work")
      return idle(
        told(
          `Everything in this ${item.kind.toLowerCase()} is done, but other work comes first, ${nothing}`,
        ),
        "Waiting",
      );
    return you(whole ? everything(item) : finished(p, item, by, forYou), says);
  }
  if (item.hold) return undefined;
  const next = checkerNow(p, item, now);
  // What the owner put there themselves is nobody's finished work.
  const of = by && !ownersReview(p, item) ? by : undefined;
  const what = of ? `what ${of} finished` : "this";
  if (why === "late" && next)
    return {
      ...{ tone: "stuck", turn: "Stuck" },
      says: told(
        `${next.name} hasn't reviewed this for over a day, but you can do it instead.`,
        next.name,
      ),
    };
  // It waits for nobody else, so that is no trouble.
  if (why === "yours")
    return you(
      whole ? everything(item) : finished(p, item, by, forYou),
      told(yoursWords(p, item, now.standard)),
    );
  if (why && !next)
    return {
      ...{ tone: "stuck", turn: "Stuck" },
      says: finished(p, item, by, "but no agent has come to review it, so you can do it."),
    };
  const name = next?.name ?? (row.reviewer ? agentName(row.reviewer) : undefined);
  if (!name)
    return {
      ...agent("agents", told(`An agent reviews ${what}, ${nothing}`, of)),
      act: "checkSelf",
    };
  // Nobody was chosen to close it, and the agent it names only looks first.
  const first = !next && !!r && name !== "a coordinator" && ownersAfter(p, item, name, now);
  const after = first ? null : next?.after;
  // "a coordinator" stands for whoever that is, and can start the sentence.
  const starts = (who: string) => `${who.charAt(0).toUpperCase()}${who.slice(1)}`;
  const at = name === "a coordinator" ? starts(name) : name;
  return {
    ...agent(name, told(`${at} reviews ${what}, ${nothing}`, at, of)),
    ...(after === null
      ? { more: told("After that it comes to you.") }
      : after
        ? { more: told(`${after} looks at it after that.`, after) }
        : {}),
    act: "checkSelf",
  };
}

/** A new bug or an idea, and who decides on it. */
function entry({ mine, origin, who, waits, item }: EntryRow): Stands {
  const idea = origin === "idea";
  const by = who ? agentName(who) : "An agent";
  const what = mine
    ? told(idea ? "This is your idea" : "You reported this bug")
    : told(idea ? `${by} had this idea` : `${by} found this bug`, by);
  const and = (text: string, ...names: string[]): Told => ({
    text: `${what.text}, ${text}`,
    names: [...what.names, ...names],
  });
  if (waits === "coordinator")
    return {
      ...{ tone: "agent", turn: "With your coordinator" },
      says: and("your coordinator decides on it first, and you have nothing to do."),
      more: told("You can also decide yourself."),
    };
  if (waits === "nobody")
    return idle(and("nobody has decided on it yet, and you can do that."), "New");
  if (item.stage === "Done" || item.stage === "Review")
    return you(and("the work on it is done already, and you decide whether it counts."));
  return you(and(`and you decide whether agents ${idea ? "build" : "fix"} it.`));
}

/** An agent or a person by name, or the owner. */
const nameFor = (who: Item["worker"]) => (who ? workerName(who) : undefined);
const several = (p: Project, ids: readonly string[]) =>
  ids.length > 3 ? `${ids.length} other issues` : listed(ids.map((id) => nameOf(p, id)));
const are = (ids: readonly string[]) => (ids.length === 1 ? "is" : "are");

/** What became of the issue that another one was merged into, and of the one that went into. */
function went(p: Project, id: string, at: string) {
  const to = workspace(p).items.get(at);
  const also = at === id ? "" : `which went into ${nameOf(p, at)}`;
  const and = (words: string) => (also ? `${also}, ${words}` : words);
  if (!to || (takenIn(to) && to.stage !== "Done")) return `${and("and the work goes on there")}.`;
  if (to.stage === "Done") return `${and("and that is done")}.`;
  if (to.into) return `${and("which is a requirement now")}.`;
  if (to.suggestion === "parked") return `${and("which is kept for later")}.`;
  if (waitsInTriage(to)) return `${and("which nobody has decided on yet")}.`;
  return `${and("which won't be done")}.`;
}
/** What was decided about something that isn't in the plan. */
function decided(p: Project, item: Item): Stands {
  if (waitsInTriage(item))
    return idle(told("Nobody has decided on this yet, and you can do that."), "New");
  const { by, said, outcome } = decidedWords(p, item.id) ?? {};
  if (item.suggestion === "parked")
    return idle(
      told(`${by ?? "You"} kept this for later, so nobody works on it.`, by),
      "Not started",
    );
  if (item.into?.type === "item") {
    const { id } = item.into;
    const at = landed(id, workspace(p).items);
    return {
      ...idle(told(`This went into ${nameOf(p, id)}, ${went(p, id, at)}`), "Closed"),
      leads: at === id ? [id] : [id, at],
    };
  }
  if (item.into) {
    const state = requirements(p).get(item.into.id)?.record.state;
    const rests =
      state === "dropped"
        ? "but that was dropped"
        : state === "deferred"
          ? "but that is kept for later"
          : "and the work goes on for that";
    return idle(told(`This is a requirement now, ${rests}.`), "Closed");
  }
  // It went with an answer they took back, was decided in triage, or was put away by hand since.
  const goes = (why: string) => `${why}, so nobody works on it.`;
  if (putAway(p).has(item.id)) return idle(told(goes(awayWhy.slice(0, -1))), "Closed");
  if (outcome === "drop" && said) return idle(told(goes(said), by), "Closed");
  const mine = ownersAway(p, item.id);
  return idle(told(goes(mine ? "You decided not to do this" : "This won't be done")), "Closed");
}
/** Work on hold. Finished work waits like that too, and says so (B181). */
function held(p: Project, item: Item): Stands {
  const question = item.heldFor && heldQuestion(p, item);
  const done = (and: string) => finished(p, item, nameFor(item.worker), and);
  const says =
    item.stage === "Review"
      ? done(
          question
            ? "but it's on hold until a question about it is answered."
            : "but it's on hold, so nobody reviews it until you take it off hold.",
        )
      : told(
          question
            ? "This is on hold until a question about it is answered."
            : "This is on hold, so nobody works on it until you take it off hold.",
        );
  return {
    ...idle(says, "On hold"),
    about: "hold",
    ...(question ? {} : { more: told(`Why: ${item.hold}`), act: "unhold" as const }),
  };
}

/** Who opened it again after it was done, and when. Undefined where that wasn't the last of it. */
function reopened(p: Project, id: string) {
  let done = false;
  let at: Project["history"][number] | undefined;
  for (const entry of p.history) {
    const { work } = entry;
    if (!work || !("item" in work) || work.item.id !== id) continue;
    const is = work.item.stage === "Done";
    if (is) at = undefined;
    else if (done) at = entry;
    done = is;
  }
  return at;
}
/** Who closed it and when, by the entry that did. */
function closed(p: Project, item: Item, now: number): Stands {
  let at: Project["history"][number] | undefined;
  for (const entry of p.history) {
    const { work } = entry;
    if (!work || !("item" in work) || work.item.id !== item.id) continue;
    if (work.item.stage !== "Done") at = undefined;
    else at ??= entry;
  }
  const by = at?.actor === "Agent" ? agentName(at.agent ?? "An agent") : "You";
  const answers = at?.work?.type === "close" || at?.work?.type === "answer";
  const did = by !== "You" ? "closed this" : answers ? "approved this" : "marked this as done";
  return {
    ...{ tone: "done", turn: "Finished" },
    says: told(
      `${by} ${did}${at ? ` ${atTime(at.at, { now })}` : ""}, and nobody has to do anything.`,
      by === "You" ? undefined : by,
    ),
  };
}
/** Work that someone has, or had until just now. */
function begun(p: Project, item: Item, now: number): Stands | undefined {
  const name = nameFor(item.worker);
  const back = sentBack(p, item.id);
  if (claimed(item, now)) {
    if (name === "you") {
      const until = item.lease ? lately(item.lease.until, { now }) : "you stop";
      return {
        ...you(
          told(`You're working on this until ${until}, and agents leave it alone until then.`),
        ),
        act: "stop",
      };
    }
    const who = name ?? "Someone";
    const keeps = keepsSays(who, item, now);
    if (keeps) return { ...agent(who, keeps.says), more: keeps.more };
    const by =
      back && (back.entry.actor === "Owner" ? "you" : agentName(back.entry.agent ?? "an agent"));
    if (by)
      return {
        ...agent(
          who,
          told(
            `${who} is fixing what ${by} sent back, ${nothing}`,
            who,
            by === "you" ? undefined : by,
          ),
        ),
        about: "back",
      };
    return agent(who, told(`${who} is working on this, ${nothing}`, who));
  }
  const stopped = ranOut(p, item, now);
  if (stopped) {
    if (name === "you")
      return {
        ...you(
          told(
            `Your half hour for this ended ${atTime(stopped.at, { now })}, and you can continue.`,
          ),
        ),
        ...{ act: "goOn", about: "claim" },
      };
    const who = name ?? "Someone";
    return {
      ...{ tone: "stuck", turn: "Stuck", act: "takeOver", about: "claim" },
      says: told(
        `${who} went quiet ${agoWords(now - stopped.heard)}, and you can reassign this.`,
        who,
      ),
    };
  }
  return undefined;
}
/** How long ago, in words that go into a sentence. */
function agoWords(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "a day ago" : `${days} days ago`;
}

/** Work that was sent back and that nobody has started on again. */
function toFix(item: Item, { actor, agent: name }: Project["history"][number]): Stands {
  const by = actor === "Owner" ? "You" : agentName(name ?? "An agent");
  const to = nameFor(item.worker ?? item.assignee);
  const named = by === "You" ? undefined : by;
  if (to === "you") return you(told(`${by} sent this back, and it's yours to fix.`, named));
  return to
    ? agent(to, told(`${by} sent this back, ${to} has to fix it, ${nothing}`, named, to))
    : idle(
        told(`${by} sent this back, and nobody has started on it again yet.`, named),
        "Unassigned",
      );
}

/**
 * Why agents leave it alone where it is, which an answer to it doesn't change: its project rests, or
 * its epic comes later. What a person has to do waits for neither.
 */
function resting(p: Project, item: Item, { standard, names = hubNames, inactive }: StandsNow) {
  if (forPerson(item)) return undefined;
  const { items } = workspace(p);
  const rests = restsWith(p, item, items, { inactive });
  if (rests)
    return `Agents leave this project alone while it's ${rests}, so nobody starts on this.`;
  const later = heldByEpic(p, item, items, { now: standard.now });
  return later
    ? `Agents leave this alone until you move ${nameOf(p, later.id)} to ${names.Now} or ${names.Next}.`
    : undefined;
}
/** The owner or someone else is to do it, who sends nobody a plan. */
const forPerson = ({ assignee }: Item) => !!assignee && assignee.kind !== "Agent";

/** What keeps anybody from starting, the first thing first, as after an answer in whatNext.ts. */
function cantStart(p: Project, item: Item, now: StandsNow): Stands | undefined {
  const { standard } = now;
  const { items } = workspace(p);
  const stopped = linksStop(p, item)[0] ?? placeStops(p, item);
  if (stopped)
    return {
      ...{ tone: "stuck", turn: "Stuck", about: "away", leads: [stopped.on] },
      says: told(stopped.until),
      more: told(stopped.why),
    };
  const rests = resting(p, item, now);
  if (rests) return idle(told(rests));
  // An agent's own part of what is on hold (B59).
  const held = agentTasks(p).has(item.id)
    ? workAbove(item, items).find((above) => above.hold && above.stage !== "Done")
    : undefined;
  if (held)
    return {
      ...idle(told(`This starts once you take ${nameOf(p, held.id)} off hold.`)),
      ...{ about: "blocked", leads: [held.id] },
    };
  const waits = blockedBy(item, items);
  if (waits.length)
    return {
      ...idle(told(`This starts when ${several(p, waits)} ${are(waits)} done, ${nothing}`)),
      ...{ about: "blocked", leads: waits },
    };
  const plan = forPerson(item) ? undefined : planOn(p, item, items, standard);
  if (plan?.state === "waiting") {
    const above = plan.on === item.id ? "" : ` for ${nameOf(p, plan.on)}`;
    return {
      ...you(told(`This starts once you've answered the plan${above}.`)),
      ...{ about: "plan", leads: [plan.on] },
    };
  }
  if (plan && plan.state !== "approved" && claimWaits(p, item, items, standard))
    return idle(told(`An agent has to send you a plan before it starts on this, ${nothing}`));
  const taken = [
    ...new Set(reservedBy(item, items, sharing(p, standard.now, true)).map(({ id }) => id)),
  ];
  if (taken.length)
    return {
      ...idle(
        told(
          `This starts when ${several(p, taken)} ${are(taken)} done, because they change the same files, ${nothing}`,
        ),
      ),
      ...{ about: "taken", leads: taken },
    };
  return undefined;
}

/**
 * Where an issue stands: whose turn it is and what they have to do, in one sentence. `row` is what
 * of it waits in the Inbox, the first that `rowsOf` gives.
 */
export function issueStands(p: Project, item: Item, now: StandsNow, row?: InboxRow): Stands {
  // Nobody checks what is on hold, so that comes first.
  const checks = row && ["verify", "review", "agents"].includes(row.opens.pane);
  const asks = row && !(item.hold && checks) ? waitsWith(row.opens, now) : undefined;
  if (asks && !(item.hold && asks.tone !== "you")) return asks;
  if (!takenIn(item)) return decided(p, item);
  const at = now.standard.now;
  if (item.stage === "Done") return closed(p, item, at);
  if (item.hold) return held(p, item);
  if (item.stage === "Review") {
    const by = nameFor(item.worker);
    return {
      ...{ tone: "agent", turn: "Waiting", act: "checkSelf" },
      says: finished(p, item, by, "and an agent has to review it."),
    };
  }
  const has = begun(p, item, at);
  if (has) return has;
  const waits = wakes(p, item, now);
  if (waits) return waits;
  const back = sentBack(p, item.id);
  if (back) return { ...toFix(item, back.entry), about: "back" };
  const stops = cantStart(p, item, now);
  if (stops) return stops;
  // Whoever put it back has it to do still, where it was given to them.
  if (putBack(p, item) && item.assignee) {
    const [had = "Someone", whose = "someone"] = [item.worker, item.assignee].map(nameFor);
    const stopped = `${had === "you" ? "You" : had} stopped working on this`;
    if (whose === "you") return you(told(`${stopped}, and it's still yours to do.`, had));
    const more = "and other agents leave it alone until you assign it to one of them";
    return idle(
      told(`${stopped}. It's still assigned to ${whose}, ${more}.`, had, whose),
      idleWords(item),
    );
  }
  const to = nameFor(
    item.assignee ?? (item.stage === "Doing" && !letGo(p, item, at) ? item.worker : null),
  );
  if (to === "you") return you(told("This is yours, and you haven't started on it yet."));
  if (to) return agent(to, told(`${to} has this but hasn't started on it yet, ${nothing}`, to));
  if (item.stage === "Doing") {
    // Whoever had it has let go of it, or it is there because the owner put it there.
    const had = nameFor(item.worker);
    const says =
      had === "you"
        ? told("You stopped working on this, and an agent can continue.")
        : had
          ? told(`${had} stopped working on this, and another agent can continue.`, had)
          : told("Nobody is working on this now, and an agent can continue.");
    return idle(says, idleWords(item));
  }
  // Not all of them come to the Inbox by themselves.
  if (allDone(p, item))
    return idle(
      told(`Everything in this ${item.kind.toLowerCase()} is done, and you can mark it as done.`),
      "Waiting",
    );
  const again = reopened(p, item.id);
  if (again) {
    const by = again.actor === "Agent" ? agentName(again.agent ?? "An agent") : undefined;
    const when = atTime(again.at, { now: at });
    return {
      ...idle(
        told(`${by ?? "You"} reopened this ${when}, and nobody has started on it since.`, by),
      ),
      about: "again",
    };
  }
  return idle(told(`Nobody has started on this yet, ${nothing}`));
}

/** What was written when it was sent back last, and how many times that was (B181). */
export function lastReturn(p: Project, item: string) {
  const back = p.history.flatMap(({ work, actor, agent: name, at }) =>
    work?.type === "return" && work.item.id === item
      ? [{ at, by: actor === "Owner" ? undefined : agentName(name ?? "An agent"), note: work.note }]
      : [],
  );
  const last = back.at(-1);
  return last && { ...last, times: back.length };
}
/** What whoever had it wrote last, also as they gave it on, since it was last sent back or finished (B181). */
export function lastReport(p: Project, item: string) {
  for (const { work, actor, agent: name, at, revision } of [...p.history].reverse()) {
    if (!work || !("item" in work) || work.item.id !== item) continue;
    if (work.type === "return" || work.type === "review") return undefined;
    if ((work.type === "progress" || work.type === "handoff") && work.note)
      return {
        at,
        by: actor === "Owner" ? undefined : agentName(name ?? "An agent"),
        revision,
        note: work.note,
      };
  }
  return undefined;
}
