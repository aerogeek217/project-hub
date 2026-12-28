import type { JoinedComputer, SignedHead } from "../../packages/contracts/computers";
import { clockOff, readCode, type Sending } from "../../packages/core/computers";
import { codeFor, signedBy } from "../../packages/platform/signing";
import type { Storage } from "./storage";

/*
 * The computers that are joined (B103, ADR 0095), in the store for access. A computer is known by its
 * public key and signs each request. The first one comes in because its code is in the settings of
 * the host. Each other one waits until a joined computer lets it in. A code in the settings works
 * once, and a key that was removed never comes back.
 */
export const computerWords = {
  unknown: "Only a computer that has joined this server can do that.",
  removed: "This computer was removed from the server.",
  clock: "The clock of this computer is more than five minutes off.",
  repeated: "The server has had this very message before. It didn't count again.",
  gone: "No such computer is joined.",
  before: "This computer was removed before. It has to leave and join again, with a new code.",
  many: "Twenty computers are joined, and that's the most. Remove one first.",
  crowded:
    "Too many computers are asking to join right now. This one can ask again in a few minutes.",
  often: "Twenty computers were let in within a day, and that's the most. Wait a day.",
} as const;
export type NotSigned = {
  ok: false;
  reason: "unauthorized" | "removed" | "clock" | "repeated" | "crowded";
  why: string;
  now?: number;
};
const refused = (reason: NotSigned["reason"], why: string, more: { now?: number } = {}) =>
  ({ ok: false, reason, why, ...more }) as const;
/** How long a computer that asked to join is known without asking again, and how many at a time. */
const waits = { for: 2 * 60_000, most: 500 };
/**
 * So many can be joined when another one is let in, and so many are let in within a day. The second
 * keeps somebody who has a joined computer from letting in and removing so many that nobody can
 * see any more which ones they were.
 */
export const mostComputers = 20;
/** So many that were removed stay in the list, the newest. */
export const mostRemoved = 100;
const day = 24 * 60 * 60_000;
/** How long the server knows what was sent once: longer than its clock is likely to be off. */
const knows = 60 * 60_000;

export class Computers {
  readonly #at: Storage;
  /** The code that the owner put in the settings of the host, or nothing when there is none. */
  readonly #setup: string | undefined;
  /**
   * Who asked to join, in memory only: anybody can ask, and a stranger makes the server write nothing.
   * A computer asks again while its owner is waiting, so forgetting one loses nothing.
   */
  readonly #waiting = new Map<string, { name: string; at: number }>();
  /** When what was sent once was last cleaned up. */
  #cleaned = 0;
  constructor(at: Storage, setup?: string) {
    this.#at = at;
    this.#setup = readCode(setup ?? "");
    at.once(() => {
      at.run(
        "CREATE TABLE IF NOT EXISTS computer(key TEXT PRIMARY KEY NOT NULL,name TEXT NOT NULL,joined INTEGER NOT NULL,joinedBy TEXT,removed INTEGER,removedBy TEXT) WITHOUT ROWID",
      );
      at.run(
        "CREATE TABLE IF NOT EXISTS once(key TEXT NOT NULL,once TEXT NOT NULL,time INTEGER NOT NULL,PRIMARY KEY(key,once)) WITHOUT ROWID",
      );
    });
  }

  #row(key: string) {
    const [row] = this.#at.run("SELECT name,removed FROM computer WHERE key=?", key);
    return row;
  }
  /** Whether it's joined now. What it sent can have been on its way for as long as it liked. */
  isIn(key: string): boolean {
    return this.#row(key)?.removed === null;
  }
  /**
   * Whether a joined computer sent this, now, for the first time. Everybody else gets the same
   * answer, also one that signs badly with the key of a computer that is there.
   */
  signed(head: SignedHead, sending: Sending, now: number): { ok: true; name: string } | NotSigned {
    const row = this.#row(head.key);
    if (!row || !signedBy(head, sending)) return refused("unauthorized", computerWords.unknown);
    if (row.removed !== null) return refused("removed", computerWords.removed);
    if (Math.abs(now - head.time) > clockOff) return refused("clock", computerWords.clock, { now });
    const isNew = this.#at.once(() => {
      if (now - this.#cleaned > knows) {
        // One this old is refused for its time.
        this.#at.run("DELETE FROM once WHERE time<?", now - knows);
        this.#cleaned = now;
      }
      const [had] = this.#at.run(
        "SELECT 1 AS had FROM once WHERE key=? AND once=?",
        ...[head.key, head.once],
      );
      if (!had) this.#at.run("INSERT INTO once VALUES(?,?,?)", head.key, head.once, head.time);
      return !had;
    });
    return isNew
      ? { ok: true, name: String(row.name) }
      : refused("repeated", computerWords.repeated);
  }

  /**
   * A computer asks to join, signed with the key that it wants to join with. It is in at once when the
   * settings of the host have its code, and otherwise it waits. It asks again until it is in.
   */
  join(
    head: SignedHead,
    sending: Sending,
    name: string,
    now: number,
  ): { ok: true; waiting: boolean } | NotSigned {
    if (!signedBy(head, sending)) return refused("unauthorized", computerWords.unknown);
    const { key } = head;
    const row = this.#row(key);
    if (row?.removed != null) return refused("removed", computerWords.removed);
    if (row) return { ok: true, waiting: false };
    if (Math.abs(now - head.time) > clockOff) return refused("clock", computerWords.clock, { now });
    if (this.#setup && codeFor(key) === this.#setup && !this.#isUsed(this.#setup)) {
      this.#add(key, name, null, now);
      return { ok: true, waiting: false };
    }
    this.#forget(now);
    // Anybody can ask, so whoever is waiting keeps their turn, and it's the new one that is refused.
    if (!this.#waiting.has(key) && this.#waiting.size >= waits.most)
      return refused("crowded", computerWords.crowded);
    this.#waiting.delete(key);
    this.#waiting.set(key, { name, at: now });
    return { ok: true, waiting: true };
  }
  /** Whether a computer came in with that code before, also when it's gone since. */
  #isUsed(code: string): boolean {
    return this.#at
      .run("SELECT key FROM computer")
      .some(({ key }) => codeFor(String(key)) === code);
  }
  #forget(now: number) {
    for (const [key, { at }] of this.#waiting) {
      if (now - at <= waits.for) break;
      this.#waiting.delete(key);
    }
  }
  /** The computer that asks to join and shows this code. */
  waiting(code: string, now: number): { key: string; name: string } | undefined {
    this.#forget(now);
    const wanted = readCode(code);
    for (const [key, { name }] of wanted ? this.#waiting : [])
      if (codeFor(key) === wanted) return { key, name };
    return undefined;
  }
  /** A joined computer lets another one in. */
  approve(key: string, name: string, by: string, now: number): { ok: true } | Kept {
    if (!this.isIn(by)) return { ok: false, reason: "removed", why: computerWords.removed };
    const row = this.#row(key);
    if (row?.removed != null) return { ok: false, reason: "before", why: computerWords.before };
    if (row) return { ok: true };
    const [count] = this.#at.run("SELECT COUNT(*) AS n FROM computer WHERE removed IS NULL");
    if (Number(count?.n) >= mostComputers)
      return { ok: false, reason: "many", why: computerWords.many };
    const [today] = this.#at.run(
      "SELECT COUNT(*) AS n FROM computer WHERE joinedBy IS NOT NULL AND joined>?",
      now - day,
    );
    if (Number(today?.n) >= mostComputers)
      return { ok: false, reason: "often", why: computerWords.often };
    this.#add(key, name, by, now);
    return { ok: true };
  }
  #add(key: string, name: string, by: string | null, now: number) {
    const called = this.#free(name);
    this.#at.run("INSERT INTO computer VALUES(?,?,?,?,NULL,NULL)", key, called, now, by);
    this.#waiting.delete(key);
  }
  /**
   * The name, with a number when a joined computer has it, so that nobody removes the wrong one. A
   * page shows several spaces as one, so they are one.
   */
  #free(name: string): string {
    const plain = (text: string) => text.normalize("NFKC").toLowerCase();
    const has = this.#at.run("SELECT name FROM computer WHERE removed IS NULL");
    const taken = new Set(has.map((row) => plain(String(row.name))));
    for (let n = 1; ; n++) {
      const more = n === 1 ? "" : ` (${n})`;
      const letters = [...name.replace(/\s+/g, " ")];
      while (letters.join("").length > 60 - more.length) letters.pop();
      const called = letters.join("").trimEnd() + more;
      if (!taken.has(plain(called))) return called;
    }
  }
  /** From its next request on, it gets and sends nothing. It can be the one that asks. */
  remove(key: string, by: string, now: number): { ok: true } | Kept {
    if (!this.isIn(by)) return { ok: false, reason: "removed", why: computerWords.removed };
    const row = this.#row(key);
    if (!row) return { ok: false, reason: "gone", why: computerWords.gone };
    if (row.removed === null)
      this.#at.run("UPDATE computer SET removed=?,removedBy=? WHERE key=?", now, by, key);
    return { ok: true };
  }
  /** All that are joined and the newest of those that were, so that one the owner didn't let in shows. */
  list(): JoinedComputer[] {
    return this.#at
      .run(
        `SELECT key,name,joined,joinedBy,removed,removedBy FROM computer WHERE removed IS NULL OR key IN
         (SELECT key FROM computer WHERE removed IS NOT NULL ORDER BY removed DESC,key LIMIT ?)
         ORDER BY joined,key`,
        mostRemoved,
      )
      .map(({ key, name, joined, joinedBy, removed, removedBy }) => ({
        ...{ key: String(key), name: String(name), joined: Number(joined) },
        ...(joinedBy === null ? {} : { by: String(joinedBy) }),
        ...(removed === null ? {} : { removed: Number(removed) }),
        ...(removedBy === null ? {} : { removedBy: String(removedBy) }),
      }));
  }
}
type Kept = { ok: false; reason: "removed" | "gone" | "many" | "often" | "before"; why: string };
