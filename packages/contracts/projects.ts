import { z } from "zod";
import { signal } from "./discovery";
import { change, project, result } from "./index";
import { availability } from "./locations";
import type { Group } from "./preferences";

/*
 * What only the owner's window does with a whole project: start one from a folder, take one out of
 * Hub and put it back (B145, W27, ADR 0072). It has a channel of its own, and none of it is a
 * client method or in `discover`, so no agent can ask for it or hear of a removed project.
 */

const title = z.string().min(1).max(160);
const path = z.string().min(1).max(32767);
/** A project that has a folder. `removed` is when it was taken out of Hub, if it was. */
const holder = z.strictObject({
  id: z.string().min(1),
  title,
  removed: z.iso.datetime().optional(),
});
export type Holder = z.infer<typeof holder>;
export const removedProject = z.strictObject({
  id: z.string().min(1),
  title,
  key: z.string().optional(),
  /** When it was taken out of Hub. */
  at: z.iso.datetime(),
  folders: path.array().max(64),
  issues: z.int().nonnegative(),
});
export type RemovedProject = z.infer<typeof removedProject>;

/** The definitions that can't go while a project uses them, in the order Settings has them. */
export const lasting = [
  "categories",
  "tags",
  "kinds",
  "stages",
  "lanes",
] as const satisfies Group[];
export type Lasting = (typeof lasting)[number];
/** What a removed project still uses of the definitions in Settings (B145). */
const uses = z.strictObject({
  title,
  uses: z.record(z.enum(lasting), z.string().array()),
  /** The priorities of issues an agent was working on, which it still counts as until its time is up. */
  held: z.string().array(),
});
export type RemovedUses = z.infer<typeof uses>;

export const projectsRequest = z.discriminatedUnion("type", [
  /** The owner chooses a folder in the system's own window, and Hub looks at it. */
  z.strictObject({ type: z.literal("folder") }),
  /**
   * Creates a project with everything the owner typed and with the folder of that ID, which is what
   * Hub read last. Never a path: Hub only takes a folder that the owner chose in its own window.
   */
  z.strictObject({
    type: z.literal("start"),
    folder: z.uuid(),
    change: change.refine((c) => c.id === undefined, "A new project has no ID yet"),
    jpeg: z.string().max(700_000).optional(),
  }),
  /** The owner doesn't want that folder after all, or left the form. Hub forgets it. */
  z.strictObject({ type: z.literal("drop"), folder: z.uuid() }),
  z.strictObject({ type: z.literal("removed") }),
  /** What removed projects still use, for Settings. */
  z.strictObject({ type: z.literal("uses") }),
  z.strictObject({ type: z.enum(["remove", "putBack"]), projectId: z.string().min(1).max(200) }),
]);
export type ProjectsRequest = z.infer<typeof projectsRequest>;

export const chosenFolder = z.strictObject({
  id: z.uuid(),
  path,
  /** What the folder is called, which a project can start with as its title. */
  title,
  /** What Hub recognises in it, as in the search for projects. */
  signals: signal.array(),
  /** The projects that have this folder: any that are in Hub, or else the removed ones. */
  holders: holder.array(),
});
export type ChosenFolder = z.infer<typeof chosenFolder>;
export const folderProblem = availability.exclude(["available"]);
export type FolderProblem = z.infer<typeof folderProblem>;

export const projectsResult = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("folder"), folder: chosenFolder }),
  z.strictObject({ type: z.literal("cancelled") }),
  /** The folder can no longer be used, or not. Nothing was saved. */
  z.strictObject({ type: z.literal("problem"), problem: folderProblem }),
  z.strictObject({ type: z.literal("started"), result }),
  z.strictObject({ type: z.literal("removed"), projects: removedProject.array() }),
  /** It is out of Hub, or it was already. */
  z.strictObject({ type: z.literal("gone") }),
  /** `also` has the titles of others in Hub that have its folder by now. */
  z.strictObject({ type: z.literal("back"), project, also: title.array() }),
  z.strictObject({ type: z.literal("dropped") }),
  z.strictObject({ type: z.literal("uses"), projects: uses.array() }),
  z.strictObject({
    type: z.literal("error"),
    reason: z.enum(["unknown", "storage"]),
    why: z.string().optional(),
  }),
]);
export type ProjectsResult = z.infer<typeof projectsResult>;
