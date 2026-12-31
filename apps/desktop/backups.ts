import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, realpath, rm, stat, statfs } from "node:fs/promises";
import { basename, isAbsolute, join, relative } from "node:path";
import { z } from "zod";
import {
  type BackupFolder,
  type BackupReply,
  type BackupState,
  backupRequest,
} from "../../packages/contracts/backups";
import { syncedService } from "../../packages/core/syncFolder";
import {
  backupRoot,
  backupsIn,
  copyBackup,
  hasToday,
  onlyBackups,
  saveBackup,
} from "../../packages/sqlite/recovery";

const fileName = "backups-v1.json";
/** What Hub makes in a folder that has other things in it. */
const ownFolder = "Project Hub backups";
const kept = z.strictObject({
  format: z.literal(1),
  folder: z.string().min(1).max(1000).refine(isAbsolute).optional(),
  /** Folders from before, which can still have some. */
  earlier: z.array(z.string().min(1).max(1000).refine(isAbsolute)).max(5),
  /** The last one couldn't go to that folder. It says so until one does, also after a restart. */
  elsewhere: z.literal(true).optional(),
  /** The last daily one of this computer, since another one can use the same folder. */
  daily: z.string().max(100).optional(),
});
type Kept = z.infer<typeof kept>;

/**
 * Where the backups go, and what there is of them (B227, PH-158). The owner picks the folder in the
 * system's own window. It belongs to this computer, so it's in no project and nothing syncs it.
 * One that isn't there takes nothing away: that backup goes to the usual place, and Hub says so.
 */
export function backupDesk({
  path,
  profile,
  differs,
  choose,
  open,
  waitMs = 5000,
}: {
  /** Hub's own file. The usual folder is beside it. */
  path: string;
  profile: string;
  differs: Parameters<typeof saveBackup>[2];
  /** The system's own window to pick a folder. */
  choose(): Promise<string | undefined>;
  /** Opens a folder. Says what went wrong, or nothing. */
  open(folder: string): Promise<string>;
  /** How long a disk may take to answer before it counts as away. */
  waitMs?: number;
}) {
  const usual = backupRoot(path);
  const file = join(profile, fileName);
  const idOf = (folder: string) => createHash("sha256").update(folder).digest("hex").slice(0, 16);
  const same = (a: string, b: string) => relative(a, b) === "";
  const within = (folder: string, root: string) => {
    const rest = relative(root, folder);
    return rest === "" || (!rest.startsWith("..") && !isAbsolute(rest));
  };

  let forgot = false;
  function load(): Kept {
    try {
      return kept.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch (error) {
      forgot = (error as NodeJS.ErrnoException).code !== "ENOENT";
      return { format: 1, earlier: [] };
    }
  }
  let set = load();
  /** A folder that waits for the owner's yes, for as long as the window is open. */
  let asked: { folder: string; service: string } | undefined;
  let copying: { done: number; of: number } | undefined;

  function use(folder: string | undefined) {
    const was = set.folder ?? usual;
    const now = folder ?? usual;
    const next: Kept = {
      format: 1,
      ...(folder ? { folder } : {}),
      earlier: [was, ...set.earlier]
        .filter((one) => !same(one, now) && !same(one, usual))
        .filter((one, i, all) => all.findIndex((other) => same(one, other)) === i)
        .slice(0, 5),
      ...(set.daily ? { daily: set.daily } : {}),
    };
    write(next);
    forgot = false;
  }
  function write(next: Kept) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" });
      renameSync(temp, file);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    set = next;
  }
  /** Where the last one went. The backup is made by then, so nothing here makes it fail. */
  function went(kind: "manual" | "daily", made: string, elsewhere: boolean) {
    const { elsewhere: was, ...rest } = set;
    const next: Kept = {
      ...rest,
      ...(elsewhere ? { elsewhere: true } : {}),
      ...(kind === "daily" ? { daily: basename(made) } : {}),
    };
    // What can't be read stays as it is until the owner has chosen again.
    if (forgot || (!!was === elsewhere && next.daily === set.daily)) return;
    try {
      write(next);
    } catch {
      set = next;
    }
  }
  /** A disk that is asleep or on the network can take long, and nobody waits for that. */
  async function isThere(folder: string) {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<false>((done) => {
      timer = setTimeout(done, waitMs, false);
    });
    const looked = stat(folder).then(
      (found) => found.isDirectory(),
      () => false,
    );
    try {
      return await Promise.race([looked, late]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function about(folder: string): Promise<BackupFolder & { names: string[] }> {
    const base = { id: idOf(folder), folder, usual: same(folder, usual), missing: 0 };
    const none = { ...base, away: false, backups: 0, bytes: 0, names: [] };
    // The usual one is made with the first backup.
    if (!(await isThere(folder))) return { ...none, away: !base.usual };
    const found = await backupsIn(folder).catch(() => undefined);
    if (!found) return { ...none, away: true };
    return {
      ...base,
      away: false,
      backups: found.length,
      bytes: found.reduce((sum, one) => sum + one.bytes, 0),
      names: found.map((one) => one.name),
      ...(found.length ? { last: Math.max(...found.map((one) => one.made)) } : {}),
    };
  }
  async function state(): Promise<BackupState> {
    const now = set.folder ?? usual;
    const others = [...(set.folder ? [usual] : []), ...set.earlier];
    const [to, ...rest] = await Promise.all([about(now), ...others.map(about)]);
    const has = new Set(to.names);
    const shown = ({ names, ...one }: typeof to) => ({
      ...one,
      missing: names.filter((name) => !has.has(name)).length,
    });
    return {
      folders: [shown(to), ...rest.filter((one) => one.backups > 0).map(shown)],
      ...(asked ? { asks: asked } : {}),
      ...(set.elsewhere ? { elsewhere: true } : {}),
      ...(forgot ? { forgot } : {}),
      ...(copying ? { copying } : {}),
    };
  }
  /** Saves one in the chosen folder, or in the usual one where that can't be done. */
  async function save(kind: "manual" | "daily", there?: boolean) {
    if (set.folder) {
      try {
        if (!(there ?? (await isThere(set.folder)))) throw Error("Folder unavailable");
        return went(kind, await saveBackup(path, kind, differs, set.folder), false);
      } catch {
        // The next line does it.
      }
      return went(kind, await saveBackup(path, kind, differs), true);
    }
    went(kind, await saveBackup(path, kind, differs), false);
  }
  /** What the owner picked, as the folder that backups go to. */
  async function placeIn(picked: string) {
    const real = await realpath(picked);
    if (same(real, usual) || same(picked, usual)) return usual;
    if (within(real, await realpath(profile))) return undefined;
    return onlyBackups(await readdir(real)) ? real : join(real, ownFolder);
  }
  /** Only trying it says whether Hub may write there. */
  async function tryIn(folder: string) {
    await rm(await mkdtemp(join(folder, ".partial-0-")), { recursive: true });
  }
  async function take(folder: string) {
    await mkdir(folder, { recursive: true });
    await tryIn(folder);
    use(folder);
  }
  async function copy(id: string): Promise<Partial<BackupReply>> {
    if (copying) return { problem: "busy" };
    copying = { done: 0, of: 0 };
    try {
      const { folders } = await state();
      const [to, ...rest] = folders;
      const from = rest.find((one) => one.id === id);
      if (!from || from.away || to.away) return { problem: "gone" };
      if (to.usual) mkdirSync(usual, { recursive: true });
      const [all, there] = await Promise.all([backupsIn(from.folder), backupsIn(to.folder)]);
      const has = new Set(there.map((one) => one.name));
      const missing = all.filter((one) => !has.has(one.name));
      const { bavail, bsize } = await statfs(to.folder);
      const needs = missing.reduce((sum, one) => sum + one.bytes, 0);
      if (needs > bavail * bsize) return { problem: "space" };
      copying = { done: 0, of: missing.length };
      let left = 0;
      for (const { name } of missing) {
        try {
          await copyBackup(from.folder, name, to.folder);
          copying = { ...copying, done: copying.done + 1 };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOSPC")
            return { problem: "space", copied: copying.done };
          // A damaged one keeps none of the others back, but a disk that is gone does.
          if (!(await isThere(from.folder))) throw error;
          await tryIn(to.folder);
          left++;
        }
      }
      return { copied: copying.done, ...(left ? { left } : {}) };
    } catch {
      return { problem: "failed", copied: copying.done };
    } finally {
      copying = undefined;
    }
  }
  async function act(input: unknown): Promise<Partial<BackupReply>> {
    const request = backupRequest.parse(input);
    switch (request.do) {
      case "look":
        return {};
      case "save":
        await save("manual");
        return { saved: true };
      case "choose": {
        const picked = await choose();
        if (!picked) return {};
        asked = undefined;
        const folder = await placeIn(picked);
        if (!folder) return { problem: "own" };
        if (same(folder, usual)) {
          use(undefined);
          return {};
        }
        const service = syncedService(folder);
        if (service) asked = { folder, service };
        else await take(folder);
        return {};
      }
      case "use": {
        const waits = asked;
        asked = undefined;
        if (waits) await take(waits.folder);
        return {};
      }
      case "cancel":
        asked = undefined;
        return {};
      case "usual":
        asked = undefined;
        use(undefined);
        return {};
      case "copy":
        return copy(request.id);
      case "open": {
        const { folders } = await state();
        const one = folders.find((each) => each.id === request.id);
        if (!one || !(await isThere(one.folder))) return { problem: "gone" };
        return (await open(one.folder)) ? { problem: "failed" } : {};
      }
    }
  }
  return {
    /** For the window. No agent gets here. */
    async request(input: unknown): Promise<BackupReply> {
      let came: Partial<BackupReply>;
      try {
        came = await act(input);
      } catch (error) {
        if (error instanceof z.ZodError) throw Error("Invalid request");
        came = { problem: "failed" };
      }
      return { ...(await state()), ...came };
    },
    save: () => save("manual"),
    /** Where backups are, for what Hub keeps to itself (PH-186). One that isn't there now is left out. */
    async places() {
      const all = [usual, ...(set.folder ? [set.folder] : []), ...set.earlier];
      const there = await Promise.all(all.map(isThere));
      return all.filter((_, i) => there[i]);
    },
    /** One a day, wherever the ones of today are. */
    async daily() {
      if (hasToday([usual])) return;
      const there = set.folder !== undefined && (await isThere(set.folder));
      // Another computer can keep its own there, and one of those isn't one of this Hub.
      const own = set.daily !== undefined && hasToday([set.folder ?? usual], set.daily);
      if (there && own) return;
      await save("daily", there);
    },
  };
}
