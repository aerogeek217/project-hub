import { randomUUID } from "node:crypto";
import { type AgentKey, isWithin, type NewKey, plainName } from "../../packages/contracts/keys";
import { keyMark } from "../../packages/core";
import { computerWords } from "./computers";
import { limits } from "./limits";
import type { Agent } from "./project";
import type { Storage } from "./storage";

/*
 * The keys of agents (B105, ADR 0096), in the store for access. A key is stored as its hash, so
 * nobody can take one from here. Only a joined computer makes or ends one, after its owner said yes
 * there, and every computer that is joined sees them all.
 */
export const keyWords = {
  unknown:
    "This key isn't valid. It may have ended or been revoked. Ask the owner for another one.",
  // The same for a project that isn't there and for one that the key isn't for.
  elsewhere: "There's no such project for this key.",
  address:
    "This key works only from the addresses that the owner chose for it, and this call came from another one. Tell the owner.",
  minute: "That's too many calls in a minute. Wait a little, and send this again.",
  day: "This key has made all of its calls for today. It can go on after midnight UTC.",
  named:
    "An agent with that name has a key already. Give this one another name, or end the other key first.",
  over: "That key has ended. Make another one.",
  many: "A hundred keys are in use, and that's the most. End one first.",
  often: "Twenty keys were made within a day, and that's the most. Wait a day.",
  ends: "A key ends within a year.",
  projects: "One of these projects isn't on the server.",
  gone: "There's no such key, or it isn't in use any more.",
} as const;
type Why = "removed" | "named" | "over" | "many" | "often" | "ends" | "projects" | "gone";
type No = { ok: false; reason: Why; why: string };
const no = (reason: Why): No => ({
  ...{ ok: false, reason },
  why: reason === "removed" ? computerWords.removed : keyWords[reason],
});
/** Why somebody doesn't come in, with the status of HTTP and after how many seconds to try again. */
export type Turned = { ok: false; status: 401 | 403 | 404 | 429; why: string; after?: number };
/** Who came in, and the projects that the key is for. */
export type Entered = { ok: true; agent: Agent & { projects: string[] } } | Turned;

/** So many are in force at a time. */
export const mostKeys = 100;
/** So many are made in a day, so that none can hide behind hundreds. */
export const mostMade = 20;
/** So many that are over stay in the list, the newest. */
export const mostOver = 100;
const day = 24 * 60 * 60_000;
export const longest = 366 * day;
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);
const list = (json: unknown) => JSON.parse(String(json)) as string[];

export class Keys {
  readonly #at: Storage;
  readonly #isIn: (computer: string) => boolean;
  constructor(at: Storage, isIn: (computer: string) => boolean) {
    this.#at = at;
    this.#isIn = isIn;
    at.once(() => {
      at.run(
        "CREATE TABLE IF NOT EXISTS agent_key(hash TEXT PRIMARY KEY NOT NULL,id TEXT UNIQUE NOT NULL,name TEXT NOT NULL,level TEXT NOT NULL,projects TEXT NOT NULL,addresses TEXT,made INTEGER NOT NULL,madeBy TEXT NOT NULL,ends INTEGER NOT NULL,ended INTEGER,endedBy TEXT) WITHOUT ROWID",
      );
      at.run(
        "CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY NOT NULL,day TEXT NOT NULL,today INTEGER NOT NULL,since INTEGER NOT NULL,minute INTEGER NOT NULL) WITHOUT ROWID",
      );
      at.run(
        "CREATE TABLE IF NOT EXISTS project(id TEXT PRIMARY KEY NOT NULL,at INTEGER NOT NULL) WITHOUT ROWID",
      );
    });
  }

  /** A project's first copy is complete, so keys can be made for it. */
  arrived(project: string, now: number) {
    this.#at.run("INSERT OR IGNORE INTO project VALUES(?,?)", project, now);
  }
  projects(): string[] {
    return this.#at.run("SELECT id FROM project ORDER BY id").map(({ id }) => String(id));
  }

  /**
   * Takes in a key that a computer made. The same one again, since an answer was lost, is that one.
   * One that replaces another ends that one, so the two are never both good.
   */
  make(key: NewKey, by: string, now: number): { ok: true; id: string } | No {
    const { hash, name, level, projects, addresses, ends, replaces } = key;
    if (!this.#isIn(by)) return no("removed");
    const [had] = this.#at.run("SELECT id,ended FROM agent_key WHERE hash=?", hash);
    if (had) return had.ended === null ? { ok: true, id: String(had.id) } : no("over");
    if (ends <= now || ends > now + longest) return no("ends");
    const known = new Set(this.projects());
    if (projects.some((id) => !known.has(id))) return no("projects");
    const all = this.#inForce(now);
    const inForce = all.filter((one) => one.id !== replaces);
    if (replaces !== undefined && inForce.length === all.length) return no("gone");
    // Hub goes by the name: whoever has it did what is under it, and reviews none of that.
    if (inForce.some((one) => plainName(String(one.name)) === plainName(name))) return no("named");
    if (inForce.length >= mostKeys) return no("many");
    const [today] = this.#at.run("SELECT COUNT(*) AS n FROM agent_key WHERE made>?", now - day);
    if (Number(today?.n) >= mostMade) return no("often");
    const id = `${keyMark}${randomUUID()}`;
    const about = [name, level, JSON.stringify(projects)];
    const only = addresses ? JSON.stringify(addresses) : null;
    this.#at.once(() => {
      if (replaces !== undefined) this.#over(replaces, by, now);
      this.#at.run(
        "INSERT INTO agent_key VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)",
        ...[hash, id, ...about, only, now, by, ends],
      );
    });
    return { ok: true, id };
  }
  /** From the next call on, it is one that nobody knows. */
  end(id: string, by: string, now: number): { ok: true } | No {
    if (!this.#isIn(by)) return no("removed");
    if (!this.#at.run("SELECT 1 FROM agent_key WHERE id=?", id).length) return no("gone");
    this.#over(id, by, now);
    return { ok: true };
  }
  #over(id: string, by: string, now: number) {
    this.#at.run(
      "UPDATE agent_key SET ended=?,endedBy=? WHERE id=? AND ended IS NULL",
      ...[now, by, id],
    );
  }
  /** Whether a key that came in is still good. It isn't counted as another call. */
  holds(id: string, now: number): boolean {
    const sql = "SELECT 1 FROM agent_key WHERE id=? AND ended IS NULL AND ends>?";
    return this.#at.run(sql, id, now).length > 0;
  }
  #inForce(now: number) {
    return this.#at.run(
      "SELECT agent_key.id,name,level,projects,made,since FROM agent_key LEFT JOIN calls ON calls.id=agent_key.id WHERE ended IS NULL AND ends>? ORDER BY made,agent_key.id",
      now,
    );
  }
  /** All that are in force, and the newest of those that are over, so that none goes unseen. */
  list(now: number): AgentKey[] {
    return this.#at
      .run(
        `SELECT agent_key.*,since FROM agent_key LEFT JOIN calls ON calls.id=agent_key.id
         WHERE (ended IS NULL AND ends>?) OR hash IN (SELECT hash FROM agent_key
         WHERE ended IS NOT NULL OR ends<=? ORDER BY COALESCE(ended,ends) DESC,hash LIMIT ?)
         ORDER BY made,agent_key.id`,
        ...[now, now, mostOver],
      )
      .map((row) => ({
        ...{ id: String(row.id), name: String(row.name), level: row.level as AgentKey["level"] },
        ...{ projects: list(row.projects), ends: Number(row.ends) },
        ...(row.addresses === null ? {} : { addresses: list(row.addresses) }),
        ...{ made: Number(row.made), by: String(row.madeBy) },
        ...(row.ended === null ? {} : { ended: Number(row.ended) }),
        ...(row.endedBy === null ? {} : { endedBy: String(row.endedBy) }),
        ...(row.since === null ? {} : { last: Number(row.since) }),
      }));
  }

  /**
   * Whether a key is good, for that project if one is named, counted as a call with it. It is given
   * as its hash, so that the key itself goes no further than the entry. `from` is the address the
   * call came from, where the host says it.
   */
  enter(hash: string, project: string | null, from: string | null, now: number): Entered {
    const [row] = this.#at.run(
      "SELECT id,name,level,projects,addresses,made,ends FROM agent_key WHERE hash=? AND ended IS NULL AND ends>?",
      hash,
      now,
    );
    if (!row) return { ok: false, status: 401, why: keyWords.unknown };
    // It isn't counted, so nobody elsewhere can use up the calls of whoever has it rightly.
    if (row.addresses !== null && !isWithin(from ?? undefined, list(row.addresses)))
      return { ok: false, status: 403, why: keyWords.address };
    const id = String(row.id);
    const count = this.#countOf(id, now);
    if (count.minute >= limits.minute) {
      const after = Math.max(1, Math.ceil((count.since + 60_000 - now) / 1000));
      return { ok: false, status: 429, why: keyWords.minute, after };
    }
    if (count.today >= limits.day) {
      const left = Date.parse(`${count.day}T00:00:00Z`) + day - now;
      return { ok: false, status: 429, why: keyWords.day, after: Math.ceil(left / 1000) };
    }
    // Every call is stored. A host lets go of this after a few quiet seconds, and with it of
    // whatever it only had in memory, so a count kept there would begin anew each time.
    this.#at.run(
      `INSERT INTO calls VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET
       day=excluded.day,today=excluded.today,since=excluded.since,minute=excluded.minute`,
      ...[id, count.day, count.today + 1, count.since, count.minute + 1],
    );
    const projects = list(row.projects);
    if (project !== null && !projects.includes(project))
      return { ok: false, status: 404, why: keyWords.elsewhere };
    const agent = { key: id, name: String(row.name), level: row.level as Agent["level"] };
    // The others with a key for one of these projects, so that the rules know who is there.
    const crew = this.#inForce(now).flatMap((one) => {
      const shared = list(one.projects).filter((id) => projects.includes(id));
      if (!shared.length) return [];
      const last = one.since === null ? undefined : Number(one.since);
      return [
        {
          ...{ key: String(one.id), name: String(one.name) },
          ...{ level: one.level as Agent["level"], projects: shared },
          ...{ made: Number(one.made), ...(last === undefined ? {} : { last }) },
        },
      ];
    });
    const [made, ends] = [Number(row.made), Number(row.ends)];
    return { ok: true, agent: { ...agent, made, ends, projects, crew } };
  }
  /** The calls with a key so far, in this minute and today. */
  #countOf(id: string, now: number) {
    const [had] = this.#at.run("SELECT day,today,since,minute FROM calls WHERE id=?", id);
    const [today, since] = [dayOf(now), Number(had?.since ?? 0)];
    const same = had && now >= since && now - since < 60_000;
    return {
      ...{ day: today, today: had?.day === today ? Number(had.today) : 0 },
      ...(same ? { since, minute: Number(had.minute) } : { since: now, minute: 0 }),
    };
  }
}
