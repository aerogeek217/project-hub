import type { SyncOffer, SyncState, Unsaved } from "../contracts/syncing";
import { atTime } from "./dates";
import { listed } from "./requests";

/**
 * What the top of a project shows of sync and what the owner can do there (PH-23, B203). This is all
 * the window knows of it: whatever really syncs gives a `ProjectSync` for each project, and only then
 * does the switch show. In the app that is `syncing.ts`, which asks the desktop (B106).
 */

export type { SyncOffer, SyncState };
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
  /** They want to say what to do about a project that Hub stopped. It asks here as well. */
  settle: () => Promise<SyncDone>;
  /** They don't need the text of a change that wasn't saved any more. It asks here too. */
  forget: (unsaved: number) => Promise<SyncDone>;
};
export type ProjectSync = {
  state: SyncState;
  /** What was changed here and never got to the server, latest first. */
  unsaved?: readonly Unsaved[];
  actions: SyncActions;
};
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
  /** What the button in it says, and what that does. */
  button?: { does: "takeBack" | "settle"; text: string };
};
/** What the owner can do where no connection will ever come back. */
export const goneForGood =
  "If that server is gone for good, open Settings, then Sync, and choose Leave the server. Then you can turn off Sync here, and the project continues on this computer only.";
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
      if (state.kept)
        return {
          ...{ on: false, can: true, beside: "Not synced" },
          line: {
            tone: "calm",
            title: "Your server still has this project.",
            text: "You've kept it on this computer only, so Hub will delete it from your server as soon as it can.",
          },
        };
      if (state.failed === undefined) return { on: false, can: true };
      return {
        ...{ on: false, can: true, beside: "Not synced" },
        line: { tone: "wait", title: "Syncing stopped before it was done.", text: state.failed },
      };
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
          text: `You can read this project, but not change it until the connection is back. ${goneForGood}`,
        },
      };
    case "limit":
      return {
        ...{ on: true, can: false, beside: "Sync paused" },
        line: {
          tone: "wait",
          title: "You've reached today's free limit on Cloudflare.",
          text: `Syncing continues ${atTime(state.until, { now })}. Nothing is lost.`,
        },
      };
    case "closed":
      return {
        ...{ on: true, can: true, beside: "Sync paused" },
        line: { tone: "wait", title: "Hub can't sync this project right now.", text: state.text },
      };
    case "stopped":
      return {
        ...{ on: true, can: false, beside: "Sync stopped" },
        line: {
          tone: "wait",
          title: "Hub stopped syncing this project.",
          text: `${state.text} You can read this project, but not change it until you've decided what to do.`,
          button: { does: "settle", text: "Decide what to do…" },
        },
      };
    case "away":
      return {
        ...{ on: false, can: false, beside: `Only on ${state.computer}` },
        line: {
          tone: "calm",
          title: `This project is on ${state.computer} for now.`,
          text: `You can only read it here. To change it here too, start syncing it on ${state.computer}.`,
          button: { does: "takeBack", text: "I no longer have it…" },
        },
      };
  }
}

/**
 * How it stands with a project, in the few words its card on Projects has room for (B235). What isn't
 * as usual, or needs the owner, has the tone of the line that says more of it in the Details. What
 * syncs has a color, and what doesn't is gray (PH-192).
 */
export function syncShort({
  state,
  unsaved = [],
}: Pick<ProjectSync, "state" | "unsaved">): Pick<SyncLine, "tone"> & { text: string; on: boolean } {
  const { beside = "Not synced", line, on } = syncWords(state);
  const tone = line?.tone ?? "calm";
  if (tone === "calm" && unsaved.length)
    return { tone: "wait", text: some(unsaved.length, "unsaved change").join(), on };
  if (state.is === "current") return { tone, text: "Synced", on };
  const far = state.is === "sending" && state.percent !== undefined && ` ${state.percent}%`;
  return { tone, text: `${beside}${far || ""}`, on };
}

/** So many lines of changes that weren't saved stand at the top of a project at a time. */
export const unsavedShown = 3;
export const moreUnsaved = (more: number) =>
  `${more} more ${more === 1 ? "change wasn't" : "changes weren't"} saved. You'll see ${more === 1 ? "it" : "them"} here once you've removed these.`;
/** What a line says of a change that wasn't saved, above what they wrote in it. */
export const unsavedWords = ({ says, at, unsure }: Unsaved, now = Date.now()) => ({
  title: unsure ? "This may not have been saved." : "This wasn't saved.",
  text: `${says} That was ${atTime(at, { now })}, ${
    unsure
      ? "and your server didn't answer before the project moved to another computer. Look there before you do it again."
      : "and it never got to your server. Do it again if it's still needed."
  }`,
});

const some = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
/**
 * "2 issues, 14 messages, 3 pictures (covers and the ones you kept) and the whole history". Every
 * other picture stays in a folder of the computer it was added on (B218).
 */
export const sentWords = ({ issues, messages, pictures }: SyncOffer) =>
  listed([
    ...some(issues, "issue"),
    ...some(messages, "message"),
    ...some(pictures, "picture").map(
      (all) =>
        `${all} (${pictures === 1 ? "a cover or one you kept" : "covers and the ones you kept"})`,
    ),
    "the whole history",
  ]);
/** What goes along that nobody would think of when they read that. */
export const alongWords = ({ pictures }: Pick<SyncOffer, "pictures">) =>
  `Older versions of your texts are sent too, and so are all your lists in Settings${
    pictures ? " and anything hidden in older pictures, such as where a photo was taken" : ""
  }.`;
export const staysWords =
  "your files, your code, the location of your folders and any pictures you haven't kept";
/** People write in their own words, so these go along. The owner may want to look first (S04). */
export const placesWords = ({ places }: SyncOffer) =>
  places
    ? `${places === 1 ? "1 text seems" : `${places} texts seem`} to have a folder path or an address in ${places === 1 ? "it" : "them"}.`
    : undefined;
