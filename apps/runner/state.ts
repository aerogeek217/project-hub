import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { runReport } from "../../packages/contracts/runs";
import { services } from "./settings";

/**
 * What the runner remembers over a restart (B122): its runs, what it still has to finish, and
 * the worktrees it made. IDs, keys, paths and times only, never a title or a note (rule 9).
 */
const service = z.enum(services);
const item = { projectId: z.string(), id: z.string(), key: z.string() };
const run = z.strictObject({
  run: z.uuid(),
  role: z.enum(["worker", "reviewer", "coordinator"]),
  service,
  projectId: z.string(),
  /** The item. A coordinator's run has none. */
  id: z.string().optional(),
  key: z.string().optional(),
  /** The check a reviewer has to settle, if it has a request. */
  request: z.string().optional(),
  /** Tries that failed before this one. */
  tries: z.int().nonnegative(),
  /** When it was started, by the runner's clock. */
  at: z.number(),
  /** Its process, and when the system says that it began. Together they name one process. */
  pid: z.int().positive().optional(),
  began: z.number().optional(),
  /** The name it claimed the item under. */
  name: z.string().optional(),
  /** The program is over, and what came of it still has to be read from Hub. */
  over: z
    .strictObject({
      code: z.int().nullable(),
      failed: z.boolean().optional(),
      trouble: z.boolean().optional(),
      limit: z.strictObject({ until: z.number().optional(), hard: z.boolean() }).optional(),
    })
    .optional(),
  /** Why the runner stopped it, when it did. */
  stopped: z.enum(["silent", "taken", "held", "closed", "owner", "limit"]).optional(),
});
export type RunState = z.infer<typeof run>;
const again = z.strictObject({
  ...item,
  role: z.enum(["worker", "reviewer"]),
  tries: z.int().nonnegative(),
  after: z.number(),
  name: z.string().optional(),
  run: z.uuid().optional(),
  owes: z.uuid().optional(),
  tell: z.boolean().optional(),
  left: z.int().nonnegative().optional(),
});
const state = z.strictObject({
  version: z.literal(1),
  runs: run.array().default([]),
  again: again.array().default([]),
  /** Reports that Hub hasn't taken yet. */
  reports: z
    .strictObject({ grant: z.string(), at: z.number(), report: runReport })
    .array()
    .default([]),
  /** Until when a service rests, and why. */
  rests: z
    .partialRecord(
      service,
      z.strictObject({ until: z.number(), why: z.enum(["limit", "trouble"]) }),
    )
    .default({}),
  /** The last coordinator run, and the revision of each project after it. */
  groomed: z
    .strictObject({ at: z.number(), revisions: z.record(z.string(), z.number()) })
    .optional(),
  worktrees: z
    .strictObject({
      path: z.string(),
      folder: z.string(),
      base: z.string(),
      key: z.string(),
      id: z.string(),
      kind: z.enum(["work", "check"]),
      at: z.string().optional(),
    })
    .array()
    .default([]),
});
export type State = z.infer<typeof state>;
export const emptyState = (): State => state.parse({ version: 1 });

/** The state can't be used as it is. Its message is a whole sentence for the owner. */
export class StateError extends Error {}

const fileOf = (folder: string) => join(folder, "runner.json");
export function readState(folder: string): State {
  let text: string;
  try {
    text = readFileSync(fileOf(folder), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyState();
    throw new StateError(`The runner can't read ${fileOf(folder)}.`);
  }
  try {
    return state.parse(JSON.parse(text));
  } catch {
    // Starting without it could put a second run on an item, so the owner looks first.
    throw new StateError(
      `${fileOf(folder)} is damaged or from another version. Check that no agent of the runner still runs, then delete that file and start again.`,
    );
  }
}

/** Waits a moment without giving way, for the retries below. */
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Puts the whole state in place at once, so that a crash leaves the old one or the new one. */
export function writeState(folder: string, value: State) {
  const file = fileOf(folder);
  const temp = `${file}.tmp`;
  rmSync(temp, { force: true });
  const out = openSync(temp, "wx", 0o600);
  try {
    // Unlike writeSync, this doesn't stop halfway without an error when the disk gets full.
    writeFileSync(out, `${JSON.stringify(state.parse(value))}\n`);
    fsyncSync(out);
  } finally {
    closeSync(out);
  }
  for (let i = 0; ; i++) {
    try {
      return renameSync(temp, file);
    } catch (error) {
      // On Windows a virus scanner may hold the file for a moment.
      if (process.platform !== "win32" || i >= 10) throw error;
      pause(50);
    }
  }
}

const reasons: Record<string, string> = {
  ENOSPC: "the disk is full",
  EDQUOT: "the disk is full",
  EROFS: "the disk can only be read",
  EACCES: "it isn't allowed to",
  EPERM: "it isn't allowed to",
  ENOENT: "its folder is gone",
};
/** Why the state couldn't be written, for the owner. */
export function wroteNot(folder: string, error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code ?? "unknown";
  return `The runner can't write its file ${fileOf(folder)}, because ${reasons[code] ?? `of an error (${code})`}.`;
}

export function makeFolders(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  mkdirSync(join(folder, "logs"), { recursive: true, mode: 0o700 });
}

/**
 * Holds the state folder for this runner alone. The lock is the system's own, through SQLite, so
 * it ends with the process however that ends. Gives nothing when another runner has it.
 */
export function lockState(folder: string): { free: () => void } | undefined {
  const db = new DatabaseSync(join(folder, "lock.sqlite"));
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch {
    db.close();
    return undefined;
  }
  return { free: () => db.close() };
}

const logsKept = 50;
export const logOf = (folder: string, run: string) => join(folder, "logs", `${run}.jsonl`);
/** Deletes the oldest logs, but none of a run that still goes on. */
export function pruneLogs(folder: string, busy: ReadonlySet<string>) {
  const logs = join(folder, "logs");
  const all = readdirSync(logs)
    .filter((name) => /^[0-9a-f-]{36}\.jsonl$/.test(name))
    .map((name) => ({ name, at: statSync(join(logs, name)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  for (const { name } of all.slice(logsKept))
    if (!busy.has(name.slice(0, 36))) rmSync(join(logs, name), { force: true });
}
