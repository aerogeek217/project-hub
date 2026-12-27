import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { level } from "../../packages/contracts/server";
import { limits } from "./limits";
import type { Agent } from "./project";
import type { Storage } from "./storage";

/*
 * Who may come in (B102, ADR 0094): the keys of agents and the computers that are joined, in a store
 * apart from the projects, so that no copy of a project has access to anything in it. A key is
 * stored as its hash alone. Making and ending keys has no address yet, and neither has joining a
 * computer, so nobody comes in before B103 and B105 say how.
 */
const day = 24 * 60 * 60_000;
/** How long a key is good unless the owner says something else. */
export const keyLasts = 90 * day;
const keyPattern = /^hub_[A-Za-z0-9_-]{43}$/;
/** Whether a text can be a key at all, which is asked before anything is looked up. */
export const looksLikeKey = (text: string) => keyPattern.test(text);
export const hashOf = (key: string) => createHash("sha256").update(key).digest("base64url");
const projects = z.string().min(1).max(200).array().min(1).max(100);
export const newKey = z.strictObject({
  name: z.string().trim().min(1).max(50),
  level,
  projects,
  /** When it ends, in milliseconds. */
  ends: z.int().positive().optional(),
});
/** Why somebody doesn't come in, with the status of HTTP and after how many seconds to try again. */
export type Turned = { ok: false; status: 401 | 404 | 429; why: string; after?: number };
export type Entered = { ok: true; agent: Agent } | Turned;
export const accessWords = {
  unknown:
    "This key isn't valid. It may have ended or been revoked. Ask the owner for another one.",
  // The same for a project that isn't there and for one that the key isn't for.
  elsewhere: "There's no such project for this key.",
  minute: "That's too many calls in a minute. Wait a little, and send this again.",
  day: "This key has made all of its calls for today. It can go on after midnight UTC.",
} as const;
type Count = { since: number; minute: number; day: string; today: number; saved: number };
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);
/** A day's count is stored after so many calls, since each time costs a write. */
const saveAfter = 20;

export class AccessStore {
  readonly #at: Storage;
  readonly #counts = new Map<string, Count>();
  constructor(at: Storage) {
    this.#at = at;
    at.once(() => {
      at.run(
        "CREATE TABLE IF NOT EXISTS agent_key(hash TEXT PRIMARY KEY NOT NULL,id TEXT UNIQUE NOT NULL,name TEXT NOT NULL,level TEXT NOT NULL,projects TEXT NOT NULL,made INTEGER NOT NULL,ends INTEGER NOT NULL,ended INTEGER) WITHOUT ROWID",
      );
      at.run(
        "CREATE TABLE IF NOT EXISTS computer(id TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,publicKey TEXT NOT NULL,joined INTEGER NOT NULL,removed INTEGER) WITHOUT ROWID",
      );
      at.run(
        "CREATE TABLE IF NOT EXISTS calls(id TEXT NOT NULL,day TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(id,day)) WITHOUT ROWID",
      );
    });
  }

  /** Makes a key and gives it, once. Only its hash stays. */
  makeKey(input: z.infer<typeof newKey>, now: number): { id: string; key: string } {
    const { name, level, projects, ends = now + keyLasts } = newKey.parse(input);
    const key = `hub_${randomBytes(32).toString("base64url")}`;
    const id = randomUUID();
    this.#at.run(
      "INSERT INTO agent_key VALUES(?,?,?,?,?,?,?,NULL)",
      ...[hashOf(key), id, name, level, JSON.stringify(projects), now, ends],
    );
    return { id, key };
  }
  /** From the next call on, it is one that nobody knows. */
  endKey(id: string, now: number) {
    this.#at.run("UPDATE agent_key SET ended=? WHERE id=? AND ended IS NULL", now, id);
  }
  /**
   * Whether a key is good for a project, counted as a call with it. It is given as its hash, so that
   * the key itself goes no further than the entry.
   */
  enter(hash: string, projectId: string, now: number): Entered {
    const [row] = this.#at.run(
      "SELECT id,name,level,projects FROM agent_key WHERE hash=? AND ended IS NULL AND ends>?",
      hash,
      now,
    );
    if (!row) return { ok: false, status: 401, why: accessWords.unknown };
    const id = String(row.id);
    const count = this.#countOf(id, now);
    if (count.minute >= limits.minute) {
      const after = Math.max(1, Math.ceil((count.since + 60_000 - now) / 1000));
      return { ok: false, status: 429, why: accessWords.minute, after };
    }
    if (count.today >= limits.day) {
      const left = Date.parse(`${count.day}T00:00:00Z`) + day - now;
      return { ok: false, status: 429, why: accessWords.day, after: Math.ceil(left / 1000) };
    }
    count.minute++;
    count.today++;
    if (count.today - count.saved >= saveAfter) this.#save(id, count);
    if (!projects.parse(JSON.parse(String(row.projects))).includes(projectId))
      return { ok: false, status: 404, why: accessWords.elsewhere };
    return { ok: true, agent: { key: id, name: String(row.name), level: level.parse(row.level) } };
  }
  #countOf(id: string, now: number): Count {
    const today = dayOf(now);
    const had = this.#counts.get(id);
    if (had?.day === today) {
      if (now - had.since >= 60_000) Object.assign(had, { since: now, minute: 0 });
      return had;
    }
    const [row] = this.#at.run("SELECT count FROM calls WHERE id=? AND day=?", id, today);
    const saved = Number(row?.count ?? 0);
    // Nobody asks for those of last month.
    this.#at.run("DELETE FROM calls WHERE day<?", dayOf(now - 31 * day));
    const count = { since: now, minute: 0, day: today, today: saved, saved };
    this.#counts.set(id, count);
    return count;
  }
  #save(id: string, count: Count) {
    this.#at.run(
      "INSERT INTO calls VALUES(?,?,?) ON CONFLICT DO UPDATE SET count=excluded.count",
      ...[id, count.day, count.today],
    );
    count.saved = count.today;
  }
}
