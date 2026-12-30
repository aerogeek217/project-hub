import { basename } from "node:path";
import type { Project, Result } from "../../packages/contracts";
import { report } from "../../packages/contracts/discovery";
import { type Location, LocationError } from "../../packages/contracts/locations";
import {
  type ChosenFolder,
  type FolderProblem,
  folderProblem,
  type ProjectsResult,
  projectsRequest,
} from "../../packages/contracts/projects";
import { Conflict, storageWhy } from "../../packages/core";
import { linkIt } from "../../packages/core/agentLinks";
import { PrefixTaken } from "../../packages/core/keys";
import { signalsIn } from "../../packages/core/projectFolder";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import type { openCatalog } from "../../packages/sqlite";
import { inspectTask } from "./discovery";

/** What came of saving a project's own fields, for the window or an agent. */
/** `agent` made the change. One that adds a project hears how to link its folder (PH-186). */
export function saveReply(save: () => Project, agent?: string): Result & { says?: string } {
  try {
    const project = save();
    const bare = agent && project.revision === 1 && !project.locations.length;
    return { ok: true, project, ...(bare ? { says: linkIt } : {}) };
  } catch (error) {
    const reason =
      error instanceof Conflict ? "conflict" : error instanceof PrefixTaken ? "taken" : "storage";
    return { ok: false, reason, ...(reason === "storage" ? storageWhy(error) : {}) };
  }
}
const problemOf = (error: unknown): FolderProblem => {
  const known = folderProblem.safeParse(error instanceof LocationError ? error.code : undefined);
  return known.success ? known.data : "inaccessible";
};

/**
 * What only the owner's window does with a whole project (B145, ADR 0072): start one from a folder,
 * take one out of Hub and put it back. The folder comes from the system's own window, and Hub only
 * reads it. The page gets the ID of what was read and gives that back, never a path. Both the choice
 * and Create project are the owner's, so nothing else asks them again.
 */
export function projectsDesk({
  store,
  inspect = inspectTask,
  changed = () => {},
}: {
  store: Pick<
    Awaited<ReturnType<typeof openCatalog>>,
    "holders" | "save" | "remove" | "putBack" | "removed" | "removedUses"
  >;
  inspect?: typeof inspectTask;
  /** A project went out of Hub, or came back. */
  changed?: (projectId: string, away: boolean) => void;
}) {
  /** The one that was chosen last, until its project is made or the owner is done with it. */
  let chosen: { location: Location; title: string; signals: ChosenFolder["signals"] } | undefined;
  let choosing = false;
  /** What made the last project here. When the page didn't hear of it, the same again gives the same. */
  let made: { requestId: string; folder: string } | undefined;
  /** The folder for the page, with who has it now. */
  function shown({ location, title, signals }: NonNullable<typeof chosen>): ChosenFolder {
    const all = store.holders(location);
    const there = all.filter(({ removed }) => !removed);
    return {
      ...{ id: location.id, path: location.path, title, signals },
      holders: there.length ? there : all,
    };
  }
  /** The folder with what is right in it. It stands without that, if Hub can't read so far. */
  async function look(root: string) {
    const location = await inspectLocation(root, "folder");
    const found = report.safeParse(await inspect({ kind: "scan", root, depth: 1 }).catch(() => {}));
    const rows = found.data?.directories ?? [];
    const own = rows[0]?.location;
    // The same one still, which is a Git repository when it has a whole one in it.
    const same = own?.device === location.device && own.fileId === location.fileId;
    return {
      location: same ? own : location,
      title: basename(root).trim().slice(0, 160) || "Project",
      signals: same ? signalsIn(rows) : [],
    };
  }
  async function answer(
    input: unknown,
    p: { authorize(): void; choose(): Promise<string | undefined> },
  ): Promise<ProjectsResult> {
    const cmd = projectsRequest.parse(input);
    if (cmd.type === "folder") {
      if (choosing) return { type: "cancelled" };
      choosing = true;
      try {
        const root = await p.choose();
        if (!root) return { type: "cancelled" };
        const found = await look(root);
        p.authorize();
        chosen = found;
        return { type: "folder", folder: shown(found) };
      } catch (error) {
        p.authorize();
        return { type: "problem", problem: problemOf(error) };
      } finally {
        choosing = false;
      }
    }
    if (cmd.type === "drop") {
      if (chosen?.location.id === cmd.folder) chosen = undefined;
      return { type: "dropped" };
    }
    if (cmd.type === "start") {
      const { requestId } = cmd.change;
      if (made?.requestId === requestId && made.folder === cmd.folder)
        return { type: "started", result: saveReply(() => store.save(cmd.change, cmd.jpeg)) };
      const at = chosen;
      if (at?.location.id !== cmd.folder) return { type: "problem", problem: "changed" };
      const now = await checkLocation(at.location);
      p.authorize();
      if (now !== "available") return { type: "problem", problem: now };
      const result = saveReply(() => store.save(cmd.change, cmd.jpeg, undefined, at.location));
      // Another project got the folder in the meantime, so the page says which.
      if (!result.ok && result.reason === "conflict") {
        const folder = shown(at);
        if (folder.holders.some(({ removed }) => !removed)) return { type: "folder", folder };
      }
      if (result.ok) {
        made = { requestId, folder: cmd.folder };
        if (chosen === at) chosen = undefined;
      }
      return { type: "started", result };
    }
    if (cmd.type === "removed")
      return {
        type: "removed",
        projects: store.removed().map(({ locations, ...row }) => ({
          ...row,
          folders: locations.map(({ path }) => path),
        })),
      };
    if (cmd.type === "uses") return { type: "uses", projects: store.removedUses() };
    try {
      if (cmd.type === "putBack") {
        const project = store.putBack(cmd.projectId);
        changed(project.id, false);
        const others = project.locations.flatMap((at) => store.holders(at));
        const also = new Map(
          others.flatMap(({ id, title, removed }) =>
            removed || id === project.id ? [] : [[id, title] as const],
          ),
        );
        return { type: "back", project, also: [...also.values()] };
      }
      store.remove(cmd.projectId);
      changed(cmd.projectId, true);
      return { type: "gone" };
    } catch (error) {
      if (error instanceof Conflict) return { type: "error", reason: "unknown" };
      return { type: "error", reason: "storage", ...storageWhy(error) };
    }
  }
  /** The folder the page has the ID of, until Hub forgets it. Only the window may name one, so no `client`. */
  const folder = (id: string, client?: string) =>
    client === undefined && chosen?.location.id === id ? chosen.location : undefined;
  return { answer, folder };
}
