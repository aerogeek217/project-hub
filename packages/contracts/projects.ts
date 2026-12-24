import { z } from "zod";
import { signal } from "./discovery";
import { change, project, result } from "./index";
import { availability } from "./locations";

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
  z.strictObject({ type: z.literal("removed") }),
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
  /** The folder can't be used, or not any more. Nothing was saved. */
  z.strictObject({ type: z.literal("problem"), problem: folderProblem }),
  z.strictObject({ type: z.literal("started"), result }),
  z.strictObject({ type: z.literal("removed"), projects: removedProject.array() }),
  /** It is out of Hub, or it was already. */
  z.strictObject({ type: z.literal("gone") }),
  z.strictObject({ type: z.literal("back"), project }),
  z.strictObject({ type: z.literal("error"), reason: z.enum(["unknown", "storage"]) }),
]);
export type ProjectsResult = z.infer<typeof projectsResult>;
