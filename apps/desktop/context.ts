import { randomUUID } from "node:crypto";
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
} from "../../packages/contracts/context";
import { contextPages, syncedService } from "../../packages/core/context";
import { localDay } from "../../packages/core/work";
import { type Manifest, writeContext } from "../../packages/platform/contextFolder";

const manifestFile = z.strictObject({
  folder: z.string(),
  files: z.record(z.string(), z.string()),
});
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

export type ContextOptions = {
  profile: string;
  home: string;
  projects(): Project[];
  /** Changes whenever any project changes; cheap to compute. */
  fingerprint(): string;
  /** The system folder picker. */
  pick?(): Promise<string | null>;
  readOnly?: boolean;
  now?: () => Date;
  everyMs?: number;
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
    folder: join(o.home, "Project Hub"),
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
    };
  };

  async function write(force: boolean) {
    if (!settings.enabled || o.readOnly) return;
    const at = now();
    const mark = `${o.fingerprint()}\n${localDay(at)}\n${settings.folder}\n${settings.excluded.join(",")}`;
    if (!force && mark === last) return;
    try {
      const before = manifest.folder === settings.folder ? manifest.files : {};
      const pages = contextPages(o.projects(), { now: at, excluded: new Set(settings.excluded) });
      const result = await writeContext(settings.folder, pages, before);
      manifest = { folder: settings.folder, files: result.manifest };
      save(manifestPath, manifest);
      edited = result.edited;
      writtenAt = at.getTime();
      problem = undefined;
      last = mark;
    } catch {
      problem =
        "Hub could not write the context folder. Check that it exists and is a plain folder.";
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
    timer = undefined;
    if (!settings.enabled || o.readOnly) return;
    void sync(true);
    timer = setInterval(() => void sync(), o.everyMs ?? 5000);
    timer.unref?.();
  }
  function store(next: ContextSettings) {
    settings = next;
    save(settingsFile, settings);
  }

  return {
    start: schedule,
    stop() {
      clearInterval(timer);
      timer = undefined;
    },
    sync,
    state,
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
      if (cmd.type === "exclude") {
        const rest = settings.excluded.filter((id) => id !== cmd.projectId);
        store({ ...settings, excluded: cmd.excluded ? [...rest, cmd.projectId] : rest });
      }
      await sync(true);
      return { state: state() };
    },
  };
}
