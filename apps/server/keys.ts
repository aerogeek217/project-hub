import { randomUUID } from "node:crypto";
import type { News } from "../../packages/contracts/desk";
import { type AgentKey, isWithin, type NewKey, plainName } from "../../packages/contracts/keys";
import { keyMark } from "../../packages/core";
import { isPaused } from "../../packages/core/pauses";
import { misleads } from "../../packages/core/requests";
import { computerWords } from "./computers";
import { Days, sum, type Wait } from "./days";
import type { Desk } from "./desk";
import { type Cost, prices } from "./limits";
import type { Agent } from "./project";
import type { Row, Storage } from "./storage";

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
  atOnce:
    "Too many calls are under way at once. Wait for the answers to some of them, and send this again.",
  minute: "That's too many calls in a minute. Wait a little, and send this again.",
  day: "This key has used up its share of what the server can do in a day. It can go on after midnight UTC, also with reading.",
  all: "All keys together have used up their share of what the server can do in a day. This one can go on after midnight UTC, also with reading. The rest of the day is kept for the owner's computers.",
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
/** A key can go on. `paused`: only to look, since the owner has paused all agents. */
export type Good = { ok: true; paused?: true };
/** Why somebody doesn't come in, with the status of HTTP and after how many seconds to try again. */
export type Turned = { ok: false; status: 401 | 403 | 404 | 429; why: string; after?: number };
/** For whoever has too many calls under way, at the way in and in front of a project. */
export const tooMany: Turned = { ok: false, status: 429, why: keyWords.atOnce, after: 1 };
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
type Known = { id: string; made: number };
/** In the order in which they were made. */
const inOrder = (a: Known, b: Known) => a.made - b.made || (a.id < b.id ? -1 : 1);
const waits = ({ why, after }: Wait): Turned => ({
  ...{ ok: false, status: 429, why: keyWords[why], after },
});
const list = (json: unknown) => JSON.parse(String(json)) as string[];

export class Keys {
  readonly #at: Storage;
  readonly #isIn: (computer: string) => boolean;
  readonly #desk: Desk;
  readonly #days: Days;
  /**
   * Every key that isn't ended, once somebody asked. Each call needs all of them, and nobody else
   * writes them.
   */
  #open: (Row & Known & { ends: number })[] | undefined;
  /** The rows that were read as the host started this, which the next call pays for. */
  #began: number;
  /** `began` is how many rows had been read before the host started all this. */
  constructor(at: Storage, isIn: (computer: string) => boolean, desk: Desk, began = at.used.read) {
    this.#at = at;
    this.#isIn = isIn;
    this.#desk = desk;
    at.once(() => {
      at.run(
        "CREATE TABLE IF NOT EXISTS agent_key(hash TEXT PRIMARY KEY NOT NULL,id TEXT UNIQUE NOT NULL,name TEXT NOT NULL,level TEXT NOT NULL,projects TEXT NOT NULL,addresses TEXT,made INTEGER NOT NULL,madeBy TEXT NOT NULL,ends INTEGER NOT NULL,ended INTEGER,endedBy TEXT) WITHOUT ROWID",
      );
      // Each call asks for all that are in force, and those that are over stay for good.
      at.run("CREATE INDEX IF NOT EXISTS agent_key_ends ON agent_key(ended,ends)");
    });
    this.#days = new Days(at);
    this.#began = at.used.read - began;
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
    const known = new Set(this.#desk.projects());
    if (projects.some((id) => !known.has(id))) return no("projects");
    const all = this.#inForce(now);
    const inForce = all.filter((one) => one.id !== replaces);
    if (replaces !== undefined && inForce.length === all.length) return no("gone");
    // Other agents read the name as it is, so none is called what the owner or Hub is.
    if (misleads(name)) return no("named");
    // Hub goes by the name: whoever has it did what is under it, and reviews none of that.
    if (inForce.some((one) => plainName(String(one.name)) === plainName(name))) return no("named");
    if (inForce.length >= mostKeys) return no("many");
    const [today] = this.#at.run("SELECT COUNT(*) AS n FROM agent_key WHERE made>?", now - day);
    if (Number(today?.n) >= mostMade) return no("often");
    const id = `${keyMark}${randomUUID()}`;
    const about = [name, level, JSON.stringify(projects)];
    const only = addresses ? JSON.stringify(addresses) : null;
    // An agent that ran out of its day doesn't get another one with another key.
    const listed = this.list(now);
    const named = listed.filter((one) => plainName(one.name) === plainName(name));
    const before = replaces ?? named.sort((a, b) => a.made - b.made).at(-1)?.id;
    this.#open = undefined;
    this.#at.once(() => {
      this.#days.begins(id, before, new Set(listed.map((one) => one.id)));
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
  /**
   * A project was deleted here, so no key is for it any more, also when it comes back one day. One
   * that was for nothing else has ended.
   */
  loses(project: string, by: string, now: number) {
    this.#at.once(() => {
      for (const { id, projects } of this.#at.run(
        "SELECT id,projects FROM agent_key WHERE ended IS NULL",
      )) {
        const all = list(projects);
        const rest = all.filter((one) => one !== project);
        if (rest.length === all.length) continue;
        this.#open = undefined;
        // The list still says what an ended one was for.
        if (!rest.length) this.#over(String(id), by, now);
        else {
          const sql = "UPDATE agent_key SET projects=? WHERE id=?";
          this.#at.run(sql, JSON.stringify(rest), String(id));
        }
      }
    });
  }
  #over(id: string, by: string, now: number) {
    this.#open = undefined;
    this.#at.run(
      "UPDATE agent_key SET ended=?,endedBy=? WHERE id=? AND ended IS NULL",
      ...[now, by, id],
    );
  }
  /**
   * Takes from the day what a call needs beyond what it paid as it came in, before that runs. It
   * looks at the key anew too: whoever has it can hold back the rest of a call for minutes. It says
   * as well whether the owner has paused all agents by now.
   */
  spend(id: string, cost: Cost, now: number): Good | Turned {
    const before = this.#at.used.read;
    const sql = "SELECT 1 FROM agent_key WHERE id=? AND ended IS NULL AND ends>?";
    if (!this.#at.run(sql, id, now).length)
      return { ok: false, status: 401, why: keyWords.unknown };
    const wait = this.#days.takes(id, this.#and(cost, before), now);
    if (wait) return waits(wait);
    return { ok: true, ...(isPaused(this.#desk.settings()?.pause) ? { paused: true } : {}) };
  }
  /** With the rows that this store itself read since then, and the one with the day, read twice. */
  #and(cost: Cost, before: number): Cost {
    const read = this.#at.used.read - before + this.#began + 2;
    this.#began = 0;
    return sum(cost, { requests: 0, read, written: 0, bytes: 0 });
  }
  #inForce(now: number) {
    this.#open ??= this.#at
      .run(
        "SELECT id,name,level,projects,made,ends FROM agent_key WHERE ended IS NULL AND ends>?",
        now,
      )
      .map((row) => ({
        ...(row as Row & Known),
        ...{ id: String(row.id), made: Number(row.made), ends: Number(row.ends) },
      }))
      .sort(inOrder);
    return this.#open.filter(({ ends }) => ends > now);
  }
  /** All that are in force, and the newest of those that are over, so that none goes unseen. */
  list(now: number): AgentKey[] {
    const some = (where: string, ...of: number[]) =>
      this.#at.run(`SELECT * FROM agent_key WHERE ${where}`, ...of);
    const over = [
      ...some("ended>0 ORDER BY ended DESC LIMIT ?", mostOver),
      ...some("ended IS NULL AND ends<=? ORDER BY ends DESC LIMIT ?", now, mostOver),
    ].sort((a, b) => Number(b.ended ?? b.ends) - Number(a.ended ?? a.ends));
    const heard = this.#days.heard();
    return [...some("ended IS NULL AND ends>?", now), ...over.slice(0, mostOver)]
      .map((row) => ({ ...row, id: String(row.id), made: Number(row.made) }) as Row & Known)
      .sort(inOrder)
      .map((row) => {
        const last = heard.get(row.id);
        return {
          ...{ id: row.id, name: String(row.name), level: row.level as AgentKey["level"] },
          ...{ projects: list(row.projects), ends: Number(row.ends) },
          ...(row.addresses === null ? {} : { addresses: list(row.addresses) }),
          ...{ made: row.made, by: String(row.madeBy) },
          ...(row.ended === null ? {} : { ended: Number(row.ended) }),
          ...(row.endedBy === null ? {} : { endedBy: String(row.endedBy) }),
          ...(last === undefined ? {} : { last: Math.max(last, row.made) }),
        };
      });
  }

  /** The keys in force, as the owner's computers know them to see who is there. */
  there(now: number): News["agents"] {
    const heard = this.#days.heard();
    return this.#inForce(now).map((one) => {
      const last = heard.get(one.id);
      return {
        ...{ id: one.id, name: String(one.name), level: one.level as Agent["level"] },
        ...{ projects: list(one.projects), made: one.made },
        ...(last === undefined ? {} : { last: Math.max(last, one.made) }),
      };
    });
  }

  /**
   * Whether a key is good, for that project if one is named. The call is counted, and pays for a look
   * before anything else runs, so calls side by side each find what is left. It is given as its hash,
   * so that the key itself goes no further than the entry. `from` is the address the call came from,
   * where the host says it.
   */
  enter(hash: string, project: string | null, from: string | null, now: number): Entered {
    const before = this.#at.used.read;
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
    const over = this.#days.over(id, prices.look, now);
    if (over) return waits(over);
    const inForce = this.#inForce(now);
    const wait = this.#days.takes(id, this.#and(prices.look, before), now, true);
    if (wait) return waits(wait);
    const heard = this.#days.heard();
    const projects = list(row.projects);
    if (project !== null && !projects.includes(project))
      return { ok: false, status: 404, why: keyWords.elsewhere };
    const agent = { key: id, name: String(row.name), level: row.level as Agent["level"] };
    // The others with a key for one of these projects, so that the rules know who is there.
    const crew = inForce.flatMap((one) => {
      const shared = list(one.projects).filter((id) => projects.includes(id));
      if (!shared.length) return [];
      const last = heard.get(one.id);
      return [
        {
          ...{ key: one.id, name: String(one.name) },
          ...{ level: one.level as Agent["level"], projects: shared },
          ...{ made: one.made },
          // Its last minute can have begun with the key that it took the place of.
          ...(last === undefined ? {} : { last: Math.max(last, one.made) }),
        },
      ];
    });
    const [made, ends] = [Number(row.made), Number(row.ends)];
    const all = [...crew, ...this.#desk.crew(projects)];
    const [settings, rules] = [this.#desk.settings(), this.#desk.ruled(projects)];
    const { lists, returns, pause } = settings ?? {};
    const shared = lists && pause && { lists, returns, pause };
    return { ok: true, agent: { ...agent, made, ends, projects, crew: all, shared, rules } };
  }
}
