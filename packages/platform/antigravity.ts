import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AntigravityKind,
  type AntigravityRecord,
  antigravityEvent,
  antigravityRecord,
  antigravitySilentMs,
} from "../core/antigravity";

/**
 * The folder in Hub's profile where Antigravity's hooks leave what they saw (ADR 0073). Hub makes it
 * when the owner turns this on and takes it away when they turn it off, and without it a hook writes
 * nothing. Each conversation has at most one small file of each kind, which is replaced whole, so
 * that two hooks at once can't spoil each other's.
 */
export const eventInputLimit = 4 * 1024 * 1024;
export const eventsMost = 200;
export const eventsForMs = 24 * 3_600_000;
const recordLimit = 8 * 1024;

const fileName = /^([0-9a-f]{32})\.(start|turn|stop|helper)(\.json|\.[0-9a-f]{8}\.tmp)$/;
const nameOf = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 32);
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/** Hub's own files there, or null when there is no such folder. A link to one isn't one. */
async function filesIn(dir: string) {
  try {
    if (!(await lstat(dir)).isDirectory()) return null;
    return (await readdir(dir)).filter((name) => fileName.test(name));
  } catch {
    return null;
  }
}
async function readRecord(dir: string, name: string): Promise<AntigravityRecord | null> {
  const [, hash, kind] = fileName.exec(name) ?? [];
  try {
    const file = await open(join(dir, name), flags);
    try {
      const st = await file.stat();
      if (!st.isFile() || st.size > recordLimit) return null;
      const raw: unknown = JSON.parse(await file.readFile("utf8"));
      const record = antigravityRecord(raw, kind as AntigravityKind);
      return record && nameOf(record.id) === hash ? record : null;
    } finally {
      await file.close();
    }
  } catch {
    // It isn't there, or isn't one of Hub's.
    return null;
  }
}
/** Takes away what is older than a day, and the oldest once there are too many. */
async function tidy(dir: string, now: number, files: string[]) {
  const found = await Promise.all(
    files.map(async (name) => ({
      name,
      at: await lstat(join(dir, name)).then(
        (st) => st.mtimeMs,
        () => 0,
      ),
    })),
  );
  found.sort((a, b) => b.at - a.at);
  const old = (at: number, n: number) => n >= eventsMost || at < now - eventsForMs;
  await Promise.all(
    found.map(({ name, at }, n) => old(at, n) && unlink(join(dir, name)).catch(() => {})),
  );
  return found.filter(({ at }, n) => !old(at, n)).map(({ name }) => name);
}

/** Notes what a hook was told. Throws when it can't, which the hook keeps to itself. */
export async function noteEvent(input: string, dir: string, now = Date.now()) {
  const event = antigravityEvent(JSON.parse(input));
  const files = event && (await filesIn(dir));
  if (!event || !files) return;
  const { kind, ...rest } = event;
  const file = (one: AntigravityKind) => `${nameOf(event.id)}.${one}.json`;
  const own = file(kind);
  const record = { ...rest, at: now, ...(kind === "turn" ? { since: now } : {}) };
  if (kind === "turn") {
    // It has worked since the first call of the model after it started or last came to rest.
    const [had, stop, start] = await Promise.all(
      [own, file("stop"), file("start")].map((one) => readRecord(dir, one)),
    );
    const last = Math.max(had?.at ?? 0, stop?.busy ? stop.at : 0);
    const rest = Math.max(stop && !stop.busy ? stop.at : 0, start?.at ?? 0);
    if (had && had.at > rest && Math.abs(now - last) < antigravitySilentMs)
      record.since = had.since ?? had.at;
  }
  const temp = join(dir, own.replace(/json$/, `${randomBytes(4).toString("hex")}.tmp`));
  try {
    await writeFile(temp, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    for (let tries = 0; ; tries++)
      try {
        await rename(temp, join(dir, own));
        break;
      } catch (error) {
        // Windows refuses it for as long as Hub has the old one open.
        if (tries >= 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
  if (kind === "start" || files.length >= eventsMost) await tidy(dir, now, [...files, own]);
}

/** Everything that was noted lately. Hub also keeps the folder small while no hook runs. */
export async function readEvents(dir: string, now = Date.now()): Promise<AntigravityRecord[]> {
  const files = await tidy(dir, now, (await filesIn(dir)) ?? []);
  const records = await Promise.all(
    files.filter((name) => name.endsWith(".json")).map((name) => readRecord(dir, name)),
  );
  return records.filter((record) => record !== null);
}
