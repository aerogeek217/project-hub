import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { MoveResult, Project } from "../../packages/contracts";
import { moveCommand, notice, type Place, places } from "../../packages/contracts/moves";
import { storageWhy } from "../../packages/core";
import { duplicate } from "../../packages/core/locations";
import { isVolumeRoot, overlaps, systemRoots, within } from "../../packages/core/paths";
import { titled } from "../../packages/core/pulls";
import { atOnce, SyncClosed, type Through } from "../../packages/core/syncing";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import { availableSpace, MoveFailure, moveFolder, unused } from "../../packages/platform/moves";
import type { openCatalog } from "../../packages/sqlite";
import { readWatches } from "./discovery";
import { saveSetting } from "./housekeeping";

interface Prompts {
  authorize(): void;
  choose(): Promise<string | undefined>;
  confirm(title: string, detail: string): Promise<boolean>;
}
const platform = process.platform;
/** `child` is `parent` or inside it, by this platform's comparison rules (ADR 0034). */
const under = (parent: string, child: string) => within(child, parent, platform);
const overlap = (a: string, b: string) => overlaps(a, b, platform);
export function moveSession(
  store: Awaited<ReturnType<typeof openCatalog>>,
  profile: string,
  through: Through = atOnce,
  /** Whether this project can be changed now. It throws where not. */
  ready: (projectId: string) => Promise<void> = async () => {},
) {
  const file = join(profile, "destinations-v1.json");
  const journal = join(profile, "pending-move-v1.json");
  const read = () => (existsSync(file) ? places.parse(JSON.parse(readFileSync(file, "utf8"))) : []);
  const pending = () => {
    if (!existsSync(journal)) return undefined;
    const note = notice.parse(JSON.parse(readFileSync(journal, "utf8")));
    // The server took the link after Hub had given up waiting, and the folder was already there.
    const isDone =
      store.wasMade(note.id) && existsSync(note.destination) && !existsSync(note.source);
    if (!isDone) return note;
    unlinkSync(journal);
    return undefined;
  };
  let busy = false;
  return async (input: unknown, p: Prompts): Promise<MoveResult> => {
    const parsed = moveCommand.safeParse(input);
    if (!parsed.success) return { kind: "error", reason: "invalid" };
    const cmd = parsed.data;
    if (busy && cmd.action !== "list") return { kind: "error", reason: "busy" };
    if (cmd.action !== "list") busy = true;
    let moved: Project | undefined;
    let started = false;
    try {
      const all = read();
      const list = async (): Promise<MoveResult> => ({
        kind: "places",
        notice: pending(),
        places: await Promise.all(
          all.map(async (place) => ({
            ...place,
            free: await availableSpace(place.location).catch(() => null),
          })),
        ),
      });
      if (cmd.action === "list") return await list();
      if (cmd.action === "dismiss") {
        if (pending()?.id !== cmd.id) throw new MoveFailure("changed");
        p.authorize();
        unlinkSync(journal);
        return await list();
      }
      if (cmd.action === "add" || cmd.action === "edit") {
        const prefs = store.preferences();
        if (cmd.statuses.some((id) => !prefs.statuses.some((row) => row.id === id)))
          throw new MoveFailure("invalid");
        const prior = cmd.action === "edit" ? all.find((x) => x.location.id === cmd.id) : undefined;
        if (cmd.action === "edit" && !prior) throw new MoveFailure("changed");
        if (
          all.some((x) => x !== prior && x.name.toLowerCase() === cmd.name.toLowerCase()) ||
          (!prior && all.length >= 64)
        )
          throw new MoveFailure("duplicate");
        let location = prior?.location;
        if (!location) {
          const path = await p.choose();
          if (!path) throw new MoveFailure("cancelled");
          if (under(profile, path)) throw new MoveFailure("unsafe");
          const selected = await inspectLocation(path, "folder");
          if (all.some((x) => duplicate(x.location, selected))) throw new MoveFailure("duplicate");
          location = { ...selected, kind: "folder" };
        }
        const setting: Place = { name: cmd.name, statuses: [...new Set(cmd.statuses)], location };
        if (prior) all[all.indexOf(prior)] = setting;
        else all.push(setting);
        p.authorize();
        saveSetting(file, places.parse(all));
        return await list();
      }
      const place = all.find((x) => x.location.id === cmd.id);
      if (!place) throw new MoveFailure("changed");
      if (cmd.action === "remove") {
        all.splice(all.indexOf(place), 1);
        p.authorize();
        saveSetting(file, all);
        return await list();
      }
      if (pending()) throw new MoveFailure("recovery");
      const project = store.get(cmd.projectId);
      const source = project?.locations.find((x) => x.id === cmd.locationId);
      if (!project || !source || project.revision !== cmd.expectedRevision)
        throw new MoveFailure("changed");
      const root = place.location;
      const destination = join(root.path, basename(source.path));
      const note = { id: randomUUID(), source: source.path, destination };
      const check = () => {
        p.authorize();
        if (
          !isDeepStrictEqual(read(), all) ||
          store.get(cmd.projectId)?.revision !== cmd.expectedRevision
        )
          throw new MoveFailure("changed");
        if (
          !source ||
          isVolumeRoot(source.path, platform) ||
          under(source.path, homedir()) ||
          overlap(source.path, profile) ||
          overlap(destination, profile) ||
          overlap(source.path, destination) ||
          systemRoots(platform, process.env).some(
            (path) => overlap(path, source.path) || overlap(path, destination),
          )
        )
          throw new MoveFailure("unsafe");
        const protectedRoots = [...all, ...readWatches(join(profile, "watch-v1.json"))];
        if (
          protectedRoots.some(
            (r) => under(source.path, r.location.path) || under(destination, r.location.path),
          ) ||
          store
            .locationList()
            .some(
              (other) =>
                other.id !== source.id &&
                (duplicate(other, source) ||
                  overlap(other.path, source.path) ||
                  overlap(other.path, destination)),
            )
        )
          throw new MoveFailure("overlap");
      };
      check();
      if (
        (await checkLocation(source)) !== "available" ||
        (await checkLocation(root)) !== "available"
      )
        throw new MoveFailure("unavailable");
      await unused(destination);
      if (
        !(await p.confirm(
          "Move this project folder?",
          [
            "From",
            source.path,
            "",
            "To",
            destination,
            "",
            source.device === root.device
              ? "Hub renames the folder and changes the project's link to it."
              : "Hub copies the folder to the other disk, checks that every file is the same, changes the project's link and then deletes the original files. Permissions and other things that a disk keeps about files may be different after that.",
            "",
            // Only the owner reads this question, also when an agent asked for the move (B145).
            ...store
              .removed()
              .filter(({ locations }) => locations.some((r) => overlap(r.path, source.path)))
              .flatMap(({ title }) => [
                `${titled(title)}, which you removed from Hub, has a folder there too. If you restore it, show Hub where that folder is by then.`,
                "",
              ]),
            "Close your editors and stop any sync first, and make a backup of your own. The project's other links and its status stay as they are.",
          ].join("\n"),
        ))
      )
        throw new MoveFailure("cancelled");
      // The server has to take the new link once the folder is there, so it's asked before that.
      await ready(cmd.projectId);
      check();
      await moveFolder(source, root, {
        begin() {
          check();
          writeFileSync(journal, JSON.stringify(note), { mode: 0o600, flag: "wx", flush: true });
          started = true;
        },
        async commit(next) {
          const { projectId, expectedRevision, locationId } = cmd;
          const link = { action: "relink", projectId, expectedRevision, locationId };
          moved = await through(() => store.setLocation(link, next, note.id, check));
        },
        unsure: (error) => error instanceof SyncClosed && error.closed === "unsure",
        finish() {
          unlinkSync(journal);
          started = false;
        },
      });
      if (!moved) throw new MoveFailure("storage");
      return { kind: "moved", project: moved, cleanupPending: false };
    } catch (error) {
      if (moved) return { kind: "moved", project: moved, cleanupPending: true };
      return {
        kind: "error",
        reason: started ? "recovery" : error instanceof MoveFailure ? error.reason : "storage",
        ...(started ? {} : storageWhy(error)),
      };
    } finally {
      if (cmd.action !== "list") busy = false;
    }
  };
}
