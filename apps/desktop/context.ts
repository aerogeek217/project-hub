import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import type { Project } from "../../packages/contracts";
import {
  type ContextResult,
  type ContextSettings,
  type ContextState,
  contextRequest,
  contextSettings,
  type DroppedNote,
} from "../../packages/contracts/context";
import type { WorkInput } from "../../packages/contracts/work";
import {
  type ContextLists,
  contextPages,
  noteIn,
  noteTarget,
  noteWork,
  syncedService,
} from "../../packages/core/context";
import { folderKey } from "../../packages/core/keys";
import { SyncClosed } from "../../packages/core/syncing";
import { localDay } from "../../packages/core/work";
import {
  type Manifest,
  moveBack,
  moveToDone,
  noteStamp,
  readNotes,
  writeContext,
} from "../../packages/platform/contextFolder";

const manifestFile = z.strictObject({
  folder: z.string(),
  files: z.record(z.string(), z.string()),
});
/** Notes the owner made something of, so that Undo brings the file back after a restart too (B166). */
const answeredFile = z
  .strictObject({
    id: z.string(),
    projectId: z.string(),
    from: z.string(),
    to: z.string(),
    stamp: z.string(),
    event: z.int().positive(),
    // The time of that entry: another one can have its number once a backup was restored.
    at: z.string(),
  })
  .array();
const answeredMost = 200;
const askedFile = z.record(z.string(), z.uuid());
function read<T>(file: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    return existsSync(file) ? schema.parse(JSON.parse(readFileSync(file, "utf8"))) : fallback;
  } catch {
    return fallback;
  }
}
function save(file: string, value: unknown) {
  const temp = `${file}.${randomUUID()}`;
  writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  renameSync(temp, file);
}

/** The entry that a note made, and when. */
type Recorded = { event: number; at: string };
export type ContextOptions = {
  profile: string;
  home: string;
  /** The default folder's name in the home folder; a named profile gets its own (ADR 0045). */
  name?: string;
  projects(): Project[];
  /** The owner's own lists: the order, the names and what agents leave alone go by them (B154). */
  lists?(): ContextLists;
  /** Changes whenever any project changes; cheap to compute. */
  fingerprint(): string;
  /** The system folder picker. */
  pick?(): Promise<string | null>;
  /**
   * Record an accepted note as the owner, through the ordinary work commands
   * with a revision check. Throws when the catalog refuses it, and gives the entry it made.
   * With the same `requestId` it's recorded once, however often it's sent (B106).
   */
  record?(projectId: string, action: WorkInput, requestId: string): Recorded | Promise<Recorded>;
  readOnly?: boolean;
  now?: () => Date;
  everyMs?: number;
  /** How often the handoffs folders are listed while a window is open. */
  notesEveryMs?: number;
};

/**
 * Keeps the context folder current (ADR 0037): a few seconds after a catalog
 * change, at startup and on request. Off by default. Hub never reads its pages
 * back, and never includes harness sessions.
 */
export function contextFolder(o: ContextOptions) {
  const now = o.now ?? (() => new Date());
  const settingsFile = join(o.profile, "context-v1.json");
  const manifestPath = join(o.profile, "context-manifest-v1.json");
  const fallback: ContextSettings = {
    enabled: false,
    folder: join(o.home, o.name ?? "Project Hub"),
    excluded: [],
  };
  let settings = o.readOnly ? fallback : read(settingsFile, contextSettings, fallback);
  let manifest = read(manifestPath, manifestFile, { folder: "", files: {} as Manifest });
  let edited: string[] = [];
  let writtenAt: number | undefined;
  let problem: string | undefined;
  let last = "";
  let timer: NodeJS.Timeout | undefined;
  let queue: Promise<void> = Promise.resolve();
  let notesTimer: NodeJS.Timeout | undefined;
  /** Notes waiting in the inbox, by ID, with where and what they were when read. */
  const drops = new Map<string, DroppedNote & { path: string; stamp: string }>();
  /** What the owner answered, for Undo: where its file is, and what it was recorded as. */
  const answeredPath = join(o.profile, "context-answered-v1.json");
  const answered = new Map<
    string,
    { projectId: string; from: string; to: string; stamp: string; event?: number; at?: string }
  >((o.readOnly ? [] : read(answeredPath, answeredFile, [])).map(({ id, ...one }) => [id, one]));
  /** One that was only dismissed has its Undo in the bar, which is gone after a restart anyway. */
  function keepAnswered() {
    const kept = [...answered].flatMap(([id, { event, at, ...one }]) =>
      event === undefined || at === undefined ? [] : [{ id, ...one, event, at }],
    );
    try {
      save(answeredPath, kept.slice(-answeredMost));
    } catch {
      // Then Undo still puts the issue away, and only the file stays in done/ after a restart.
    }
  }
  /** The request of a note that was accepted while nobody knows whether it was recorded, by its ID. */
  const askedPath = join(o.profile, "context-asked-v1.json");
  const asked = new Map(Object.entries(o.readOnly ? {} : read(askedPath, askedFile, {})));
  /** The ID it was sent under before, also from before a restart. Otherwise it could count twice. */
  function requestOf(id: string) {
    const known = asked.get(id);
    if (known) return known;
    const made = randomUUID();
    asked.set(id, made);
    keepAsked();
    return made;
  }
  function keepAsked() {
    try {
      save(askedPath, Object.fromEntries([...asked].slice(-answeredMost)));
    } catch {
      // Then it's only known until Hub closes.
    }
  }
  let skipped: { projectId: string; path: string }[] = [];
  /**
   * What is still in Hub of these. A project can go out of it between two looks at the disk, also
   * from another window, and nothing of it is shown or moved from then on (B145).
   */
  function here<T extends { projectId: string }>(all: T[]) {
    if (!all.length) return all;
    const ids = new Set(o.projects().map(({ id }) => id));
    return all.filter(({ projectId }) => ids.has(projectId));
  }

  const state = (): ContextState => {
    const synced = syncedService(settings.folder);
    return {
      enabled: settings.enabled,
      folder: settings.folder,
      excluded: [...settings.excluded],
      ...(synced ? { synced } : {}),
      ...(writtenAt !== undefined ? { writtenAt } : {}),
      edited: [...edited],
      ...(problem ? { problem } : {}),
      drops: here([...drops.values()])
        .sort((a, b) => a.receivedAt - b.receivedAt)
        .map(({ path: _p, stamp: _s, ...d }) => d),
      skipped: here(skipped).map(({ path }) => path),
    };
  };

  /** List every included project's handoffs folder (ADR 0037, B43). */
  async function scan() {
    if (!settings.enabled || o.readOnly) return;
    const seen = new Set<string>();
    const left: typeof skipped = [];
    const excluded = new Set(settings.excluded);
    for (const p of o.projects()) {
      if (excluded.has(p.id)) continue;
      const rel = `projects/${folderKey(p)}/handoffs`;
      let found: Awaited<ReturnType<typeof readNotes>>;
      try {
        found = await readNotes(join(settings.folder, "projects", folderKey(p), "handoffs"));
      } catch {
        continue;
      }
      left.push(...found.skipped.map((n) => ({ projectId: p.id, path: `${rel}/${n}` })));
      for (const note of found.notes) {
        const id = createHash("sha256")
          .update(`${p.id}\n${note.name}\n${note.stamp}`)
          .digest("hex")
          .slice(0, 32);
        seen.add(id);
        if (drops.has(id)) continue;
        const target = noteTarget(p, note.name, note.text);
        drops.set(id, {
          id,
          projectId: p.id,
          project: p.title,
          ...(target ? { itemId: target.itemId, ...(target.key ? { key: target.key } : {}) } : {}),
          file: note.name,
          text: note.text,
          size: note.size,
          receivedAt: now().getTime(),
          path: note.path,
          stamp: note.stamp,
        });
      }
    }
    for (const id of drops.keys()) if (!seen.has(id)) drops.delete(id);
    skipped = left.sort((a, b) => (a.path < b.path ? -1 : 1));
  }
  type Handled = Pick<ContextResult, "outcome" | "event">;
  async function handle(id: string, accept: boolean): Promise<Handled> {
    const drop = drops.get(id);
    const gone: Handled = { outcome: "gone" };
    if (!drop) return gone;
    // The file must still be the one the owner read.
    if ((await noteStamp(drop.path)) !== drop.stamp) {
      drops.delete(id);
      return gone;
    }
    if (!here([drop]).length) return gone;
    let recorded: Recorded | undefined;
    if (accept) {
      if (!o.record) return { outcome: "failed" };
      try {
        recorded = await o.record(drop.projectId, noteWork(drop, drop.itemId), requestOf(id));
      } catch (error) {
        const isUnsure = error instanceof SyncClosed && error.closed === "unsure";
        return { outcome: isUnsure ? "unsure" : "failed" };
      }
    }
    if (asked.delete(id)) keepAsked();
    drops.delete(id);
    try {
      const to = await moveToDone(drop.path, id.slice(0, 8));
      const { projectId, path: from, stamp } = drop;
      answered.set(id, { projectId, from, to, stamp, ...recorded });
      if (accept) keepAnswered();
    } catch {
      // Recorded but not moved: it stays out of the inbox until its file changes.
      problem = "Hub couldn't move a note you've answered to done/. Move it there yourself.";
    }
    return {
      outcome: accept ? "accepted" : "dismissed",
      ...(recorded ? { event: recorded.event } : {}),
    };
  }
  /** Puts the file of an answered note back where it was, so that the next look finds it again. */
  async function back(id: string): Promise<Handled> {
    const one = answered.get(id);
    answered.delete(id);
    if (one?.event !== undefined) keepAnswered();
    try {
      if (one && (await noteStamp(one.to)) === one.stamp && (await moveBack(one.to, one.from))) {
        await scan();
        return { outcome: "back" };
      }
    } catch {}
    return { outcome: "gone" };
  }

  async function write(force: boolean) {
    if (!settings.enabled || o.readOnly) return;
    const at = now();
    const mark = `${o.fingerprint()}\n${localDay(at)}\n${settings.folder}\n${settings.excluded.join(",")}`;
    if (!force && mark === last) return;
    try {
      const before = manifest.folder === settings.folder ? manifest.files : {};
      const pages = contextPages(o.projects(), {
        now: at,
        excluded: new Set(settings.excluded),
        lists: o.lists?.(),
      });
      const result = await writeContext(settings.folder, pages, before);
      manifest = { folder: settings.folder, files: result.manifest };
      save(manifestPath, manifest);
      edited = result.edited;
      writtenAt = at.getTime();
      problem = undefined;
      last = mark;
    } catch {
      problem =
        "Hub couldn't write the context folder. Check that it's still there and is an ordinary folder.";
    }
  }
  /** Writes run one after another, each reading the catalog when it starts. */
  function sync(force = false) {
    const run = queue.then(() => write(force));
    queue = run.catch(() => {});
    return run;
  }
  function schedule() {
    clearInterval(timer);
    clearInterval(notesTimer);
    timer = undefined;
    notesTimer = undefined;
    if (!settings.enabled || o.readOnly) {
      drops.clear();
      skipped = [];
      return;
    }
    void sync(true).then(scan);
    timer = setInterval(() => void sync(), o.everyMs ?? 5000);
    timer.unref?.();
    notesTimer = setInterval(() => void scan(), o.notesEveryMs ?? 30_000);
    notesTimer.unref?.();
  }
  function store(next: ContextSettings) {
    settings = next;
    save(settingsFile, settings);
  }

  return {
    start: schedule,
    stop() {
      clearInterval(timer);
      clearInterval(notesTimer);
      timer = undefined;
      notesTimer = undefined;
    },
    sync,
    scan,
    state,
    /**
     * The owner took back an answer, in any window. Was that a note, its file goes back, so that it
     * waits in the Inbox again. It says whether it does, and nothing of any other answer.
     */
    async undone(projectId: string, event: number): Promise<"back" | "left" | undefined> {
      const p = o.projects().find((one) => one.id === projectId);
      const entry = p?.history.find(({ revision }) => revision === event);
      const isIt = entry && noteIn(entry);
      if (!isIt) return undefined;
      for (const [id, one] of answered)
        if (one.projectId === projectId && one.event === event && one.at === entry.at)
          await back(id);
      // Another note can have its name by now, and then the file stays in done/.
      return [...drops.values()].some((d) => d.projectId === projectId && isIt(d))
        ? "back"
        : "left";
    },
    async request(input: unknown): Promise<ContextResult> {
      const parsed = contextRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const cmd = parsed.data;
      if (cmd.type === "status") return { state: state() };
      if (o.readOnly) throw Error("Unavailable");
      if (cmd.type === "choose") {
        const chosen = (await o.pick?.()) ?? null;
        return { state: state(), ...(chosen ? { chosen } : {}) };
      }
      if (cmd.type === "configure") {
        if (!isAbsolute(cmd.folder)) throw Error("Choose a full path");
        const moved = cmd.folder !== settings.folder;
        store({ ...settings, enabled: cmd.enabled, folder: cmd.folder });
        if (moved) edited = [];
        if (cmd.enabled) await sync(true);
        schedule();
        return { state: state() };
      }
      if (cmd.type === "accept" || cmd.type === "dismiss") {
        const handled = await handle(cmd.id, cmd.type === "accept");
        return { state: state(), ...handled };
      }
      if (cmd.type === "back") {
        // One that was recorded goes back with its entry, or it would count twice.
        const taken = answered.get(cmd.id)?.event === undefined;
        const handled: Handled = taken ? await back(cmd.id) : { outcome: "gone" };
        return { state: state(), ...handled };
      }
      if (cmd.type === "exclude") {
        const rest = settings.excluded.filter((id) => id !== cmd.projectId);
        store({ ...settings, excluded: cmd.excluded ? [...rest, cmd.projectId] : rest });
      }
      await sync(true);
      await scan();
      return { state: state() };
    },
  };
}
