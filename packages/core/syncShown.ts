import { atTime } from "./dates";
import { listed } from "./requests";

/**
 * What the top of a project shows of sync and what the owner can do there (PH-23, B203). This is all
 * the window knows of it: whatever really syncs gives a `ProjectSync` for each project, and only then
 * does the switch show. Nothing gives one yet (B106).
 */

/** How it stands with a project on this computer. */
export type SyncState =
  /** It is on this computer alone: it never synced, or the owner moved it here. */
  | { is: "off" }
  /** Something is on its way, such as the first copy. */
  | { is: "sending" }
  | { is: "current" }
  /** The server doesn't answer, so the project can only be read. */
  | { is: "offline" }
  /** The free limit for today is used up, until then. */
  | { is: "limit"; until: string }
  /** The owner moved it to another computer for a while, by its name. */
  | { is: "away"; computer: string };

/** What turning it on would do, for the window that asks before anything is sent. */
export type SyncOffer = {
  issues: number;
  messages: number;
  pictures: number;
  /** How many texts seem to have a folder path or an address in them (S04). */
  places: number;
  /** The other computers that have joined. */
  computers: readonly { key: string; name: string }[];
};
/** What the owner chose there. */
export type SyncChoice = {
  /** The keys of the other computers that get a copy. */
  computers: readonly string[];
  /** Whether agents on this computer may do work that comes from the cloud without asking first. */
  cloudWork: boolean;
};
export type SyncDone = { ok: true } | { ok: false; text: string };

export type SyncActions = {
  /** Looks what would be sent, and sends nothing. The text says why it can't be turned on now. */
  offer: () => Promise<{ ok: true; offer: SyncOffer } | { ok: false; text: string }>;
  /** The owner pressed Start syncing. */
  start: (choice: SyncChoice) => Promise<SyncDone>;
  /**
   * The owner turned the switch off. The window asks nothing about that, so what they have to be
   * asked, such as what the server keeps (S06), comes in here. A no there is `ok`.
   */
  stop: () => Promise<SyncDone>;
  /** They pressed "I no longer have it…" about the computer it was moved to. It asks here too. */
  takeBack: () => Promise<SyncDone>;
};
export type ProjectSync = { state: SyncState; actions: SyncActions };
/** Who knows how each project syncs. Undefined for one means that nothing of it shows. */
export type SyncDesk = {
  /** The same object until something about the project changes. */
  of: (projectId: string) => ProjectSync | undefined;
  /** Calls `heard` whenever something changed. It gives back what ends that. */
  watch: (heard: () => void) => () => void;
};

/** The line under the menu, for when something isn't as usual. */
export type SyncLine = {
  tone: "wait" | "calm";
  title: string;
  text: string;
  /** What the button in it says, which takes the project back. */
  takeBack?: string;
};
export type SyncWords = {
  /** Whether the switch is on. */
  on: boolean;
  /** Whether it can be pressed now. Where not, the line says why. */
  can: boolean;
  /** The few words beside it. */
  beside?: string;
  line?: SyncLine;
};
export function syncWords(state: SyncState, now = Date.now()): SyncWords {
  switch (state.is) {
    case "off":
      return { on: false, can: true };
    case "sending":
      return { on: true, can: true, beside: "Syncing…" };
    case "current":
      return { on: true, can: true, beside: "Up to date" };
    case "offline":
      return {
        ...{ on: true, can: false, beside: "No connection" },
        line: {
          tone: "wait",
          title: "Hub can't reach your server.",
          text: "You can read this project, but not change it until the connection is back.",
        },
      };
    case "limit":
      return {
        ...{ on: true, can: false, beside: "Sync paused" },
        line: {
          tone: "wait",
          title: "Today's free limit on Cloudflare is used up.",
          text: `Syncing goes on ${atTime(state.until, { now })}. Nothing is lost.`,
        },
      };
    case "away":
      return {
        ...{ on: false, can: false, beside: `Only on ${state.computer}` },
        line: {
          tone: "calm",
          title: `This project is on ${state.computer} for now.`,
          text: `Here you can only read it. To change it here too, start syncing on ${state.computer}.`,
          takeBack: "I no longer have it…",
        },
      };
  }
}

const some = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
/** "2 issues, 14 messages, 3 pictures and the whole history" */
export const sentWords = ({ issues, messages, pictures }: SyncOffer) =>
  listed([
    ...some(issues, "issue"),
    ...some(messages, "message"),
    ...some(pictures, "picture"),
    "the whole history",
  ]);
export const staysWords = "your files, your code and where your folders are";
/** People write in their own words, so these go along. The owner may want to look first (S04). */
export const placesWords = ({ places }: SyncOffer) =>
  places
    ? `${places === 1 ? "1 text seems" : `${places} texts seem`} to have a folder path or an address in ${places === 1 ? "it" : "them"}.`
    : undefined;
