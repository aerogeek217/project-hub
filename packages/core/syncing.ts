import type { Doubt } from "./arriving";

/*
 * How a project that syncs stands on this computer, and why a write to it isn't made there and then
 * (B106, PH-23, ADR 0098). The server has the last word: a change counts once the server has it.
 */

export const modes = ["on", "first", "here", "away", "stopped"] as const;
/**
 * `on`: a change goes to the server first. `first`: its first copy is on the way there. `here`: it's
 * on this computer alone, as after it was moved here. `away`: it's on another one alone. `stopped`:
 * something doesn't fit, and the owner has to say what to do. Only the first three can be changed.
 */
export type Mode = (typeof modes)[number];
/**
 * What else can stop a project: the server doesn't take it, keeps something of it to itself, or gave
 * it to another computer while this one had it alone. That can be what this computer was before it
 * joined again (`former`). Or the server says that this one has it alone, and nobody here asked for
 * that (`here`). Or it got an issue prefix on another one that another project here has.
 */
export const others = ["refused", "withheld", "taken", "former", "here", "named"] as const;
/** Why a project stopped, and what it was about. */
export type Stopped = {
  doubt: Doubt | (typeof others)[number];
  at: string;
  revision?: number | undefined;
  said?: number | undefined;
  /** The computer in question. */
  key?: string | undefined;
  /** What the server said, where it did. */
  why?: string | undefined;
  /** The issue prefix in question. */
  prefix?: string | undefined;
};

/**
 * Whether a project goes on by itself here, so that whatever the server at that address has of it is
 * another version, which the owner can take. One that was moved here isn't: the server knows of that,
 * and what it has is the beginning of the one here. One that another computer had to itself is, once
 * this computer has left the server where that was so.
 */
export const isApart = (
  one: { mode: Mode; of: { address: string } } & {
    [flag in "home" | "back" | "ending" | "emptying"]?: unknown;
  },
  address: string,
): boolean => {
  const isElsewhere = one.of.address !== address;
  if (one.mode === "away") return isElsewhere;
  const isAlone = one.mode === "here" && !one.back && !one.ending;
  return isAlone && (isElsewhere || (!one.home && !one.emptying));
};

/** A change of this project waits for the server's answer, so nothing else changes in it until then. */
export class Waiting extends Error {
  constructor(readonly projectId: string) {
    super("A change of this project still waits for the server");
  }
}
/** What is here of a project isn't the beginning of what the server has. The owner picks one. */
export class Apart extends Error {
  constructor(
    readonly projectId: string,
    /** Up to where the two are the same. */
    readonly same: { revision: number; said: number },
  ) {
    super("The project here and the one on the server went apart");
  }
}
/** Why a project that syncs can only be read here, or can't be taken out of Hub. */
export type Closed =
  | "away"
  | "stopped"
  | "offline"
  /** The server's limit for today is used up, which goes by by itself. */
  | "today"
  /** The server has no more room for this one project, which doesn't. */
  | "full"
  | "unsure"
  | "out"
  | "clock"
  | "older"
  /** It keeps back what another of the owner's computers signed for all of them. */
  | "withheld"
  /** It answers with an error of its own where it's asked what is new. */
  | "server"
  /** Something went wrong here while it was asked, which nobody expects. */
  | "fault"
  | "refused"
  | "synced"
  | "shared";
const readOnly = "You can read this project, but not change it";
/** What the owner is told. */
export const closedWords: Record<Closed, string> = {
  away: "For now, this project is only on another computer, so you can only read it here.",
  stopped: `Hub stopped syncing this project because something doesn't add up. ${readOnly} until you've decided what to do.`,
  offline: `Hub can't reach your server. ${readOnly} until the connection is back.`,
  today: `Your server has reached its limit for today. ${readOnly} until syncing continues. Nothing is lost.`,
  full: `This project has used up all the space your server has for one project. ${readOnly} until you move it to this computer.`,
  unsure:
    "Hub sent this to your server and got no answer, so it can't tell yet whether it was saved. Hub keeps checking. Look again in a moment before you try once more.",
  out: `This computer is no longer connected to the server that this project syncs with. ${readOnly} until you connect it again or stop syncing the project.`,
  clock: `This computer's clock is wrong, so your server didn't accept the change. ${readOnly} until the clock is right.`,
  older: `Your server has an older version of Hub than this computer. ${readOnly} until the server is updated.`,
  withheld: `Your server isn't passing on a change from one of your computers, so Hub won't accept anything from it for now. ${readOnly} until that change arrives.`,
  server:
    "Your server only answers with an error, so changes made elsewhere may be missing here, including Pause all agents. Hub keeps trying.",
  fault:
    "Something went wrong in Hub while it was checking your server, so changes made elsewhere may be missing here. Hub keeps trying.",
  refused: "Your server didn't accept this change, so nothing was saved.",
  synced:
    "This project syncs. Turn off Sync at the top of its page first, and then remove it from Hub.",
  shared:
    "This project syncs, so its topics can't be shared with another project. Start a topic in that project instead.",
};
const reads = "You can read it, but not change it";
/** What agents are told, who can't do anything about most of it. */
export const closedToAgents: Record<Closed, string> = {
  away: `This project is only on another computer of the owner's for now. ${reads} until the owner moves it back.`,
  stopped: `Hub stopped syncing this project because something doesn't fit. ${reads} until the owner has decided what to do.`,
  offline: `Hub can't reach the owner's server. ${reads} until the connection is back. Try again later.`,
  today: `Today's limit on the owner's server is used up. ${reads} until it goes on. Try again later.`,
  full: `This project takes all the room that the owner's server has for one. ${reads}. Tell the owner.`,
  unsure:
    "Hub sent this to the owner's server and got no answer, so nobody knows yet whether it was saved. Send the same request with the same requestId again in a moment, and Hub tells you.",
  out: `This computer is no longer connected to the owner's server that this project syncs with. ${reads}. Tell the owner.`,
  clock: `This computer's clock is wrong, so the owner's server didn't take the change. Tell the owner.`,
  older: `The owner's server is older than Hub on this computer. ${reads} until it's updated. Tell the owner.`,
  withheld: `The owner's server keeps back something that one of their computers told it. ${reads}. Tell the owner.`,
  server:
    "The owner's server answers with an error and gives Hub nothing new, so what others changed may be missing here. Hub keeps trying. Tell the owner if it stays like that.",
  fault:
    "Something went wrong in Hub while it was asking the owner's server, so what others changed may be missing here. Hub keeps trying. Tell the owner if it stays like that.",
  refused: "The owner's server didn't take this change, so nothing was saved. Tell the owner.",
  synced:
    "This project syncs, so only the owner can take it out of Hub, once it's on this computer alone.",
  shared: closedWords.shared,
};
/** Which of these an error says that came from the desktop, where only its text comes along. */
export const closedSaid = (error: unknown): string | undefined =>
  Object.values(closedWords).find((words) => String(error).includes(words));
/**
 * Does something that may write, and gives what came of it once that counts. Where a project syncs,
 * its change goes to the server first, so `run` can be called again on what is there by then
 * (ADR 0099). It has to do everything at once, and nothing that can't be done twice.
 */
export type Through = <T>(run: () => T) => Promise<T>;
/** As long as nothing syncs, everything is saved there and then. */
export const atOnce: Through = async (run) => run();
export class SyncClosed extends Error {
  constructor(
    readonly projectId: string,
    readonly closed: Closed,
    options?: ErrorOptions,
  ) {
    super(closedWords[closed], options);
  }
  get forAgents() {
    return closedToAgents[this.closed];
  }
}
