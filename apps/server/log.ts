import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { event } from "../../packages/contracts";
import { standing } from "../../packages/contracts/takenBack";
import {
  type Entry,
  entryOf,
  inLine,
  lineOf,
  type Seen,
  same,
  seenNothing,
} from "../../packages/core/light";
import { limits, recent, rows } from "./limits";
import type { Storage } from "./storage";

/*
 * One project's history on the server (B102, ADR 0094), in two tables beside each other. `history`
 * has every entry as the text it came with, packed, for the computers and for notes that are asked
 * for whole. `state` has the short lines of B160, from which the project is read. The lines can be
 * worked out from the history again, so the history alone counts.
 *
 * The chain is a hash over all entries up to one, each on top of the one before. Two that have the
 * same number of entries and the same chain have the same history.
 */
const tables = 1;
export type Head = {
  tables: typeof tables;
  /** The newest kind of entry in it, as a catalog's format number (contracts, format.ts). */
  format: number;
  revision: number;
  chain: string;
  /** Whether the first copy is complete. Until then nobody but the computer that sends it sees it. */
  whole: boolean;
};
/** What was stored isn't there as it was written. Nothing is read from it then, and nothing added. */
export class Damaged extends Error {}
/** A part of a copy can't be taken, for a reason that whoever sent it is told. */
export class Refused extends Error {}

const base64 = (hash: ReturnType<typeof createHash>) => hash.digest("base64url");
export const chained = (chain: string, text: string) =>
  base64(createHash("sha256").update(chain).update("\n").update(text));
const digestOf = (first: number, lines: string) =>
  base64(createHash("sha256").update(`${first}\n`).update(lines));
const bytes = (text: string) => Buffer.byteLength(text);
const textOf = (packed: Uint8Array) => gunzipSync(packed).toString();
/** Entries as text, one to a line, and each line with its end, so that packed pieces can be joined. */
const linesOf = (text: string) => text.split("\n").slice(0, -1);

/**
 * The start of an old entry's note, which is read again when a rule asks for it. Agents' reports are
 * most of a long history and their notes most of its text, and hardly any of them is asked for.
 */
class FarNote {
  readonly #read: (revision: number) => string;
  readonly #revision: number;
  readonly length: number;
  constructor(read: (revision: number) => string, revision: number, length: number) {
    this.#read = read;
    this.#revision = revision;
    this.length = length;
  }
  get start() {
    return this.#read(this.#revision);
  }
  toJSON() {
    return { start: this.start, length: this.length };
  }
}
/** Whether everything in `raw` is in what the contract made of it, which may add what was left out. */
const keeps = (raw: unknown, read: unknown): boolean =>
  raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? Object.entries(raw).every(([key, value]) =>
        keeps(value, (read as Record<string, unknown> | undefined)?.[key]),
      )
    : Array.isArray(raw)
      ? Array.isArray(read) && raw.length === read.length && raw.every((v, i) => keeps(v, read[i]))
      : same(raw, read);
/** An entry that came from a computer, or why it can't be one of a history here. */
export function entryIn(text: string, revision: number): Entry {
  const no = (why: string) => new Refused(`Entry ${revision} ${why}`);
  if (bytes(text) > limits.entry) throw no("is too large.");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw no("isn't JSON.");
  }
  const { success, data: entry } = event.safeParse(raw);
  if (!success || !keeps(raw, entry)) throw no("isn't of a kind that this server knows.");
  if (entry.revision !== revision) throw no("isn't the next one.");
  // Those belong to a computer (ADR 0092), and what was taken back is worked out here.
  if (entry.location || entry.launch) throw no("says where something is on a computer.");
  if (entry.undone) throw no("has what is only worked out as it is read.");
  return entry;
}

/** A row of the history with its entries as text. */
type Piece = { first: number; last: number; chain: string; text: string };

export class Log {
  readonly #at: Storage;
  /** What the lines so far say, for the next one. Gone after a write that failed. */
  #seen: Seen | undefined;
  /** The row of the state that a note's start was last read from. */
  #near:
    | { first: number; last: number; lines: { work: { note: { start: string } } }[] }
    | undefined;
  /** Of so many entries, the newest, the notes are kept in memory. */
  readonly #recent: number;
  constructor(at: Storage, keep = recent) {
    this.#at = at;
    this.#recent = keep;
  }

  /** How far it is, or nothing where no copy ever began. It leaves no table behind to say so. */
  head(): Head | undefined {
    const has = this.#at.run("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'");
    const text = has.length ? this.meta("head") : undefined;
    if (text === undefined) return undefined;
    const head = JSON.parse(text) as Head;
    if (head.tables !== tables) throw new Damaged("Another version of the server wrote this");
    return head;
  }
  meta(name: string): string | undefined {
    const [row] = this.#at.run("SELECT value FROM meta WHERE name=?", name);
    return row && String(row.value);
  }
  setMeta(name: string, value: string) {
    this.#at.run(
      "INSERT INTO meta VALUES(?,?) ON CONFLICT DO UPDATE SET value=excluded.value",
      name,
      value,
    );
  }

  /** Every entry, from the lines. Nobody may change one, since what didn't change is shared. */
  read(head: Head): Entry[] {
    return this.#lines(head) ?? this.#again(head);
  }
  /** Undefined where the lines aren't what was written. */
  #lines(head: Head): Entry[] | undefined {
    const seen = seenNothing();
    const history: Entry[] = [];
    const start = (revision: number) => this.#startOf(revision);
    while (history.length < head.revision) {
      const first = history.length + 1;
      const [row] = this.#at.run("SELECT last,lines,digest FROM state WHERE first=?", first);
      const lines = String(row?.lines);
      if (!row || digestOf(first, lines) !== row.digest) return undefined;
      for (const line of JSON.parse(lines)) {
        const revision = history.length + 1;
        const entry = entryOf(line, revision, seen);
        const { work } = entry;
        if (revision <= head.revision - this.#recent && work && "note" in work) {
          const { note } = work;
          // The entry was made for this line, so nobody else has it yet.
          if (typeof note === "object")
            work.note = new FarNote(start, revision, note.length) as typeof note;
        }
        history.push(entry);
      }
      if (history.length !== row.last) return undefined;
    }
    if (history.length !== head.revision) return undefined;
    this.#seen = seen;
    return standing(history);
  }
  /** The lines worked out anew from the history, which has to be what the chain says. */
  #again(head: Head): Entry[] {
    this.#seen = undefined;
    this.#near = undefined;
    this.#at.once(() => {
      this.#at.run("DELETE FROM state");
      const seen = seenNothing();
      let chain = "";
      let revision = 0;
      while (revision < head.revision) {
        const row = this.#row(revision + 1);
        const texts = row?.first === revision + 1 ? linesOf(row.text) : [];
        if (!texts.length) throw new Damaged("A part of the history is missing");
        const entries = texts.map((text) => {
          chain = chained(chain, text);
          return event.parse(JSON.parse(text)) as Entry;
        });
        if (chain !== row?.chain) throw new Damaged("The history isn't what was written");
        this.#putLines(entries, seen, revision);
        revision += texts.length;
      }
      if (revision !== head.revision || chain !== head.chain)
        throw new Damaged("The history isn't what was written");
    });
    const read = this.#lines(head);
    if (!read) throw new Damaged("The state can't be written");
    return read;
  }

  /**
   * Writes entries behind the others. What else belongs to the same write, `beside` does. When it
   * throws, nothing of all that is there, and the project has to be read again.
   */
  add(head: Head, added: readonly { entry: Entry; text: string }[], beside: () => void): Head {
    if (!this.#seen) this.read(head);
    const seen = this.#seen;
    if (!seen) throw Error("The project has to be read first");
    this.#seen = undefined;
    const next = this.#at.once(() => {
      // Nobody else writes here. If somebody did, what is in memory isn't what is stored.
      const now = this.head();
      if (now?.revision !== head.revision || now.chain !== head.chain)
        throw Error("Somebody else wrote to this project");
      const chain = this.#putTexts(added, head);
      this.#putLines(
        added.map(({ entry }) => entry),
        seen,
        head.revision,
      );
      const after = { ...head, revision: head.revision + added.length, chain };
      this.setMeta("head", JSON.stringify(after));
      beside();
      return after;
    });
    this.#seen = seen;
    return next;
  }
  #putTexts(added: readonly { text: string }[], { revision, chain }: Head) {
    const [had] = this.#at.run(
      "SELECT first,open FROM history WHERE open IS NOT NULL ORDER BY first DESC LIMIT 1",
    );
    let first = had ? Number(had.first) : revision + 1;
    let texts = had ? linesOf(String(had.open)) : [];
    let size = had ? bytes(String(had.open)) : 0;
    const put = (full: boolean) => {
      const text = `${texts.join("\n")}\n`;
      this.#at.run(
        `INSERT INTO history VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET
         last=excluded.last,chain=excluded.chain,open=excluded.open,packed=excluded.packed`,
        first,
        first + texts.length - 1,
        chain,
        full ? null : text,
        full ? gzipSync(text) : null,
      );
      first += texts.length;
      texts = [];
      size = 0;
    };
    for (const { text } of added) {
      chain = chained(chain, text);
      texts.push(text);
      size += bytes(text) + 1;
      if (texts.length >= rows.history.entries || size >= rows.history.bytes) put(true);
    }
    if (texts.length) put(false);
    return chain;
  }
  #putLines(entries: readonly Entry[], seen: Seen, revision: number) {
    const full = (count: number, size: number) =>
      count >= rows.state.entries || size >= rows.state.bytes;
    const [had] = this.#at.run("SELECT first,last,lines FROM state ORDER BY first DESC LIMIT 1");
    const goesOn = had && !full(Number(had.last) - Number(had.first) + 1, bytes(String(had.lines)));
    let first = goesOn ? Number(had.first) : revision + 1;
    // The text of the row without its end, so that what is in it isn't read and written again.
    let text = goesOn ? String(had.lines).slice(0, -1) : "";
    let count = goesOn ? Number(had.last) - first + 1 : 0;
    let size = bytes(text);
    const put = () => {
      const lines = `${text}]`;
      this.#at.run(
        `INSERT INTO state VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET
         last=excluded.last,lines=excluded.lines,digest=excluded.digest`,
        first,
        first + count - 1,
        lines,
        digestOf(first, lines),
      );
    };
    // Each line is read back before it counts, on what was read back before it.
    const reads: Seen = { fields: seen.fields, items: new Map(seen.items) };
    for (const [i, entry] of entries.entries()) {
      const line = JSON.stringify(lineOf(entry, seen));
      if (!same(entryOf(JSON.parse(line), revision + 1 + i, reads), inLine(entry)))
        throw Error("The line doesn't give its entry");
      text += `${count ? ",\n" : "["}${line}`;
      count++;
      size += bytes(line) + 2;
      if (!full(count, size + 1)) continue;
      put();
      first += count;
      text = "";
      count = 0;
      size = 0;
    }
    if (count) put();
  }

  /** The row of the history that has an entry, as text. */
  #row(revision: number): Piece | undefined {
    const [row] = this.#at.run(
      "SELECT first,last,chain,open,packed FROM history WHERE first<=? ORDER BY first DESC LIMIT 1",
      revision,
    );
    if (!row || Number(row.last) < revision) return undefined;
    const { first, last, chain, open, packed } = row;
    let text: string;
    try {
      text = packed instanceof Uint8Array ? textOf(packed) : String(open);
    } catch {
      throw new Damaged("A part of the history can't be read");
    }
    return { first: Number(first), last: Number(last), chain: String(chain), text };
  }
  /**
   * What comes after an entry, packed, up to about `most` bytes, and never less than one row. It can
   * begin earlier, with the row that has the next one. Undefined where nothing comes after it.
   */
  after(revision: number, most = 1_000_000) {
    const out: Uint8Array[] = [];
    let size = 0;
    let first: number | undefined;
    let reached = { last: revision, chain: "" };
    while (size < most) {
      const [row] = this.#at.run(
        "SELECT first,last,chain,open,packed FROM history WHERE first<=? ORDER BY first DESC LIMIT 1",
        reached.last + 1,
      );
      if (!row || Number(row.last) <= reached.last) break;
      const packed = row.packed instanceof Uint8Array ? row.packed : gzipSync(String(row.open));
      if (out.length && size + packed.length > most) break;
      first ??= Number(row.first);
      out.push(packed);
      size += packed.length;
      reached = { last: Number(row.last), chain: String(row.chain) };
    }
    return first === undefined ? undefined : { first, ...reached, packed: joined(out, size) };
  }
  /** The whole notes of these entries. One that has none, or that isn't there, isn't in it. */
  notes(revisions: readonly number[]): Map<number, string> {
    const out = new Map<number, string>();
    let row: Piece | undefined;
    let texts: string[] = [];
    for (const revision of [...revisions].sort((a, b) => a - b)) {
      if (!row || revision > row.last) {
        row = this.#row(revision);
        texts = row ? linesOf(row.text) : [];
      }
      const text = row && texts[revision - row.first];
      const note = text === undefined ? undefined : JSON.parse(text).work?.note;
      if (typeof note === "string") out.set(revision, note);
    }
    return out;
  }
  #startOf(revision: number): string {
    if (!this.#near || revision < this.#near.first || revision > this.#near.last) {
      const [row] = this.#at.run(
        "SELECT first,last,lines FROM state WHERE first<=? ORDER BY first DESC LIMIT 1",
        revision,
      );
      if (!row || Number(row.last) < revision) throw new Damaged("A part of the state is missing");
      const { first, last, lines } = row;
      this.#near = {
        first: Number(first),
        last: Number(last),
        lines: JSON.parse(String(lines)),
      };
    }
    const start = this.#near.lines[revision - this.#near.first]?.work.note.start;
    if (start === undefined) throw new Damaged("The state isn't what was written");
    return start;
  }
  /** Lets go of what was only kept for one call. */
  rest() {
    this.#near = undefined;
  }

  /** Begins a first copy, in place of one that was never finished. */
  begin(format: number): Head {
    const head: Head = { tables, format, revision: 0, chain: "", whole: false };
    this.#at.once(() => {
      for (const table of ["meta", "history", "state", "sent"])
        this.#at.run(`DROP TABLE IF EXISTS ${table}`);
      this.#at.run(
        "CREATE TABLE meta(name TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL) WITHOUT ROWID",
      );
      this.#at.run(
        "CREATE TABLE history(first INTEGER PRIMARY KEY,last INTEGER NOT NULL,chain TEXT NOT NULL,open TEXT,packed BLOB)",
      );
      this.#at.run(
        "CREATE TABLE state(first INTEGER PRIMARY KEY,last INTEGER NOT NULL,lines TEXT NOT NULL,digest TEXT NOT NULL)",
      );
      // The request that each write came with, so that one sent again counts once.
      this.#at.run(
        "CREATE TABLE sent(request TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL) WITHOUT ROWID",
      );
      this.setMeta("head", JSON.stringify(head));
    });
    this.#seen = seenNothing();
    this.#near = undefined;
    return head;
  }
  /** The next entries of a first copy, packed as `after` gives them. */
  take(head: Head, packed: Uint8Array): Head {
    let text: string;
    try {
      text = gunzipSync(packed, { maxOutputLength: limits.unpacked }).toString();
    } catch {
      throw new Refused("This part can't be unpacked, or is too large.");
    }
    const texts = linesOf(text);
    if (!texts.length || !text.endsWith("\n")) throw new Refused("This part has no whole entry.");
    const added = texts.map((one, i) => ({
      text: one,
      entry: entryIn(one, head.revision + 1 + i),
    }));
    return this.add(head, added, () => {});
  }
}
function joined(all: readonly Uint8Array[], size: number) {
  const [only] = all;
  if (only && all.length === 1) return only;
  const out = new Uint8Array(size);
  let at = 0;
  for (const one of all) {
    out.set(one, at);
    at += one.length;
  }
  return out;
}
