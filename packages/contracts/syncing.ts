import { z } from "zod";
import { computerKey } from "./computers";
import { projectId } from "./sync";

/*
 * What Hub's window asks of the desktop about the projects that sync (B106, PH-23, S04 to S06). Only
 * the window can, so no agent begins or ends syncing, moves a project or lets agents here take work
 * from the cloud. Main asks the owner in a native prompt before any of these sends, moves, replaces
 * or allows something.
 */

const text = z.string().min(1).max(2_000);
/** How far something is that isn't done. */
const percent = z.int().min(0).max(99);
/** How it stands with a project on this computer. */
export const syncState = z.discriminatedUnion("is", [
  /** It is on this computer alone: it never synced, or the owner moved it here. */
  z.strictObject({
    is: z.literal("off"),
    /** Why the last try to begin came to nothing, until the owner tries again. */
    failed: text.optional(),
    /** The owner wanted the server to keep nothing of it, and Hub couldn't delete it there yet. */
    kept: z.literal(true).optional(),
  }),
  /** Something is on its way, such as the first copy. That one says how far it is, once it takes long. */
  z.strictObject({ is: z.literal("sending"), percent: percent.optional() }),
  z.strictObject({ is: z.literal("current") }),
  /** The server doesn't answer, so the project can only be read. */
  z.strictObject({ is: z.literal("offline") }),
  /** The free limit for today is used up, until then. */
  z.strictObject({ is: z.literal("limit"), until: z.iso.datetime() }),
  /** The owner moved it to another computer for a while, by its name. */
  z.strictObject({ is: z.literal("away"), computer: z.string().min(1).max(200) }),
  /**
   * It can only be read for another reason, or something is missing in it, which the text says, with
   * what helps. `failing`: the server answers with errors, which says nothing good of any project.
   */
  z.strictObject({ is: z.literal("closed"), text, failing: z.literal(true).optional() }),
  /** Something doesn't fit, so Hub stopped it, and the owner has to say what to do. */
  z.strictObject({ is: z.literal("stopped"), text }),
]);
export type SyncState = z.infer<typeof syncState>;

const count = z.int().nonnegative();
/** What turning it on would do, for the window that asks before anything is sent. */
export const syncOffer = z.strictObject({
  issues: count,
  messages: count,
  pictures: count,
  /** How many texts seem to have a folder path or an address in them (S04). */
  places: count,
  /** The other computers that have joined. */
  computers: z.strictObject({ key: computerKey, name: z.string() }).array().max(500),
});
export type SyncOffer = z.infer<typeof syncOffer>;

const about = { projectId };
export const syncRequest = z.discriminatedUnion("type", [
  /** How it stands, as Hub heard last. This asks the server for nothing. */
  z.strictObject({ type: z.literal("status") }),
  /** Looks what would be sent, and sends nothing. */
  z.strictObject({ type: z.literal("offer"), ...about }),
  z.strictObject({
    ...{ type: z.literal("start"), ...about },
    /** The other computers that get a copy. */
    computers: computerKey.array().max(500),
    /** Whether agents on this computer do work from the cloud without asking first. */
    cloudWork: z.boolean(),
  }),
  /** The project is on this computer alone from now on. */
  z.strictObject({ type: z.literal("stop"), ...about }),
  /** The computer that has it to itself is lost. */
  z.strictObject({ type: z.literal("takeBack"), ...about }),
  /** What to do about one that stopped. */
  z.strictObject({ type: z.literal("settle"), ...about }),
  /** Gets a project that is on the owner's other computers and not here. */
  z.strictObject({ type: z.literal("bring"), ...about }),
  /** Agents here may do what was handed out in the cloud: this item, or all of the project. */
  z.strictObject({
    ...{ type: z.literal("allow"), ...about },
    /** `seen` is the project's revision that the owner has before them. What came later stays shut. */
    item: z.strictObject({ id: z.string().min(1).max(200), seen: z.int().positive() }).optional(),
  }),
  /** They ask first again. What was allowed as a single item stays so. */
  z.strictObject({ type: z.literal("askFirst"), ...about }),
  /** Which statuses, stages and types count, where this computer has others than the rest. */
  z.strictObject({ type: z.literal("lists") }),
  /** Hub needn't keep any more what a change was that never got to the server. */
  z.strictObject({ type: z.literal("forget"), unsaved: z.int().positive() }),
]);
export type SyncRequest = z.input<typeof syncRequest>;

/** How many changes that weren't saved the window shows at once. */
export const unsavedMost = 50;
/** A change that Hub sent to the server and that never got there. */
const unsaved = z.strictObject({
  ...{ id: z.int().positive(), projectId, title: z.string(), at: z.iso.datetime() },
  /** Who did what, as sentences. */
  says: z.string(),
  /** All that they typed in it. */
  text: z.string(),
  /** Nobody can say whether it was saved after all. */
  unsure: z.literal(true).optional(),
});
export type Unsaved = z.infer<typeof unsaved>;

export const syncStatus = z.strictObject({
  /** The projects here, as long as this computer is in a server or one of them syncs. */
  projects: z
    .strictObject({
      ...{ id: projectId, state: syncState },
      /** Agents here do work from the cloud in it without asking first. */
      cloudWork: z.boolean(),
      /** Another one than before: it was changed without an entry, so it has to be read anew. */
      mark: z.int().nonnegative(),
    })
    .array(),
  /** Those that the owner's other computers have, and that this one hasn't or has only by itself. */
  others: z
    .strictObject({
      ...{ id: projectId, title: z.string(), key: z.string().optional() },
      /** The one computer that has it to itself. */
      computer: z.string().optional(),
      /** That this computer has it too, by itself, or why it couldn't take it. */
      text: text.optional(),
      /** How far it is on its way here, once that takes long. */
      percent: percent.optional(),
    })
    .array(),
  /** The owner has to say which lists count before anything comes here (`lists`). */
  differs: z.boolean(),
  /** Projects here sync, and this computer is in no server any more. */
  out: z.boolean(),
  /**
   * The owner paused all agents here, or let them go on, and the server doesn't have that after the
   * last look at it. Or it answered and doesn't have the lists or limits that they changed here,
   * where `large` means that they're more than it takes.
   */
  unsent: z.enum(["paused", "resumed", "lists", "large", "alone"]).optional(),
  /**
   * The agents are paused because this computer still changed something that all of them share after
   * the owner had removed it, until the owner lets them go on.
   */
  held: z.string().optional(),
  /** The agents are paused here, and these computers don't take that from this one. */
  unreached: z.string().array().optional(),
  /** Computers in the server that aren't confirmed here, so nothing that is done on them counts. */
  unconfirmed: z.string().array().optional(),
  /** What was changed here and wasn't saved, latest first, until the owner has seen it. */
  unsaved: unsaved.array().max(unsavedMost).optional(),
});
export type SyncStatus = z.infer<typeof syncStatus>;
export const syncReply = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), status: syncStatus, offer: syncOffer.optional() }),
  z.strictObject({ ok: z.literal(false), text, status: syncStatus }),
]);
export type SyncReply = z.infer<typeof syncReply>;
