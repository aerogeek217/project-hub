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
/** What else can stop a project: the server doesn't take it, or keeps something of it to itself. */
export const others = ["refused", "withheld"] as const;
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
  | "full"
  | "unsure"
  | "out"
  | "clock"
  | "older"
  | "refused"
  | "synced"
  | "shared";
const readOnly = "You can read this project, but not change it";
/** What the owner is told. */
export const closedWords: Record<Closed, string> = {
  away: "This project is only on another computer for now. Here you can only read it.",
  stopped: `Hub stopped syncing this project because something doesn't fit. ${readOnly} until you've decided what to do.`,
  offline: `Hub can't reach your server. ${readOnly} until the connection is back.`,
  full: `Today's limit on your server is used up. ${readOnly} until it goes on. Nothing is lost.`,
  unsure:
    "Hub sent this to your server and got no answer, so it can't say yet whether it was saved. Hub keeps asking. Please look again in a moment before you do it once more.",
  out: `This computer is no longer connected to your server. ${readOnly} until you connect it again or stop syncing the project.`,
  clock: `This computer's clock is wrong, so your server didn't take the change. ${readOnly} until the clock is right.`,
  older: `Your server is older than Hub on this computer. ${readOnly} until the server is updated.`,
  refused: "Your server didn't take this change, so nothing was saved.",
  synced: "This project syncs. Move it to this computer first, and then remove it from Hub.",
  shared:
    "This project syncs, so its topics can't be shared with another project. Start a topic in that project instead.",
};
const reads = "You can read it, but not change it";
/** What agents are told, who can't do anything about most of it. */
const agentWords: Record<Closed, string> = {
  away: `This project is only on another computer of the owner's for now. ${reads} until the owner moves it back.`,
  stopped: `Hub stopped syncing this project because something doesn't fit. ${reads} until the owner has decided what to do.`,
  offline: `Hub can't reach the owner's server. ${reads} until the connection is back. Try again later.`,
  full: `Today's limit on the owner's server is used up. ${reads} until it goes on. Try again later.`,
  unsure:
    "Hub sent this to the owner's server and got no answer, so nobody knows yet whether it was saved. Send the same request with the same requestId again in a moment, and Hub tells you.",
  out: `This computer is no longer connected to the owner's server. ${reads}. Tell the owner.`,
  clock: `This computer's clock is wrong, so the owner's server didn't take the change. Tell the owner.`,
  older: `The owner's server is older than Hub on this computer. ${reads} until it's updated. Tell the owner.`,
  refused: "The owner's server didn't take this change, so nothing was saved. Tell the owner.",
  synced:
    "This project syncs, so only the owner can take it out of Hub, once it's on this computer alone.",
  shared: closedWords.shared,
};
export class SyncClosed extends Error {
  constructor(
    readonly projectId: string,
    readonly closed: Closed,
    options?: ErrorOptions,
  ) {
    super(closedWords[closed], options);
  }
  get forAgents() {
    return agentWords[this.closed];
  }
}
