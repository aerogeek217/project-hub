import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { z } from "zod";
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
import { limits, nested, recent, rows } from "./limits";
import type { Row, Storage } from "./storage";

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
const headIn = z.strictObject({
  tables: z.literal(tables),
  /** The newest kind of entry in it, as a catalog's format number (contracts, format.ts). */
  format: z.int().positive(),
  revision: z.int().nonnegative(),
  chain: z.string(),
  /** Whether the first copy is complete. Until then nobody but the computer that sends it sees it. */
  whole: z.boolean(),
});
export type Head = z.infer<typeof headIn>;
/** What was stored isn't there as it was written. Nothing is read from it then, and nothing added. */
export class Damaged extends Error {}
/** A part of a copy can't be taken, for a reason that whoever sent it is told. */
export class Refused extends Error {}

const base64 = (hash: ReturnType<typeof createHash>) => hash.digest("base64url");
export const chained = (chain: string, text: string) =>
  base64(createHash("sha256").update(chain).update("\n").update(text));
/** Of a stored text and what it's kept under, so that neither can have become another. */
export const sealOf = (under: string | number, text: string) =>
  base64(createHash("sha256").update(`${under}\n`).update(text));
/** What a stored text says, or undefined where it isn't JSON or isn't there. */
export const jsonOf = (text: string | undefined): unknown => {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};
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
/**
 * Whether everything in `raw` is in what the contract made of it. That may add what was left out, and
 * leaves out spaces around a text, as it does when a computer reads the same entry.
 */
const keeps = (raw: unknown, read: unknown): boolean =>
  raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? Object.entries(raw).every(([key, value]) =>
        keeps(value, (read as Record<string, unknown> | undefined)?.[key]),
      )
    : Array.isArray(raw)
      ? Array.isArray(read) && raw.length === read.length && raw.every((v, i) => keeps(v, read[i]))
      : typeof raw === "string" && typeof read === "string"
        ? raw.trim() === read.trim()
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
  // A field that is there twice would hide the first one from every check below.
  if (nested(raw, limits.deep)) throw no("is nested too deep.");
  if (JSON.stringify(raw) !== text) throw no("isn't written as Hub writes it.");
  const { success, data: entry } = event.safeParse(raw);
  if (!success || !keeps(raw, entry)) throw no("isn't of a kind that this server knows.");
  if (entry.revision !== revision) throw no("isn't the next one.");
  // Those belong to a computer (ADR 0092), and what was taken back is worked out here.
  if (entry.location || entry.launch) throw no("says where something is on a computer.");
  if (entry.work && "note" in entry.work && typeof entry.work.note === "object")
    throw no("has only the start of its note.");
  if (entry.undone) throw no("has what is only worked out as it is read.");
  return entry;
}

/** A row of the history with its entries as text. */
type Piece = { first: number; last: number; chain: string; text: string };
/** The row of lines that isn't full, without the end of its text. */
type Tail = { first: number; count: number; text: string };
const fullLines = (count: number, size: number) =>
  count >= rows.state.entries || size >= rows.state.bytes;

export class Log {
  readonly #at: Storage;
  /** What the lines up to that chain say, for the next one. Gone after a write that failed. */
  #seen: { seen: Seen; chain: string } | undefined;
  /** The row of the state that a note's start was last read from. */
  #near:
    | { first: number; last: number; lines: { work?: { note?: { start?: string } } }[] }
    | undefined;
  /** Of so many entries, the newest, the notes are kept in memory. */
  readonly #recent: number;
  constructor(at: Storage, keep = recent) {
    this.#at = at;
    this.#recent = keep;
  }

  /**
   * How far it is, or nothing where no copy ever began. It leaves no table behind to say so. Its row
   * is written with the tables, so where they are and it isn't, something is lost.
   */
  head(): Head | undefined {
    const has = this.#at.run("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'");
    if (!has.length) return undefined;
    const { data } = headIn.safeParse(this.meta("head"));
    if (!data) throw new Damaged("Another version wrote how far it is");
    return data;
  }
  /** What was kept under that name, once it's what was written. */
  meta(name: string): unknown {
    const [row] = this.#at.run("SELECT value,digest FROM meta WHERE name=?", name);
    const value = String(row?.value);
    if (!row || sealOf(name, value) !== row.digest) throw new Damaged(`Its ${name} is gone`);
    return jsonOf(value);
  }
  setMeta(name: string, is: unknown) {
    const value = JSON.stringify(is);
    this.#at.run(
      `INSERT INTO meta VALUES(?,?,?) ON CONFLICT DO UPDATE SET
       value=excluded.value,digest=excluded.digest`,
      ...[name, value, sealOf(name, value)],
    );
  }

  /** Every entry, from the lines. Nobody may change one, since what didn't change is shared. */
  read(head: Head): Entry[] {
    this.#ends(head);
    return this.#lines(head) ?? this.#again(head);
  }
  /** The history has to end where the head says, and with that chain. */
  #ends({ revision, chain }: Head) {
    const [row] = this.#at.run("SELECT last,chain FROM history ORDER BY first DESC LIMIT 1");
    if (Number(row?.last ?? 0) !== revision || String(row?.chain ?? "") !== chain)
      throw new Damaged("The history doesn't end where it should");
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
      const read = row && sealOf(first, lines) === row.digest ? jsonOf(lines) : undefined;
      if (!Array.isArray(read)) return undefined;
      for (const line of read) {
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
      if (history.length !== row?.last) return undefined;
    }
    if (history.length !== head.revision) return undefined;
    this.#seen = { seen, chain: head.chain };
    return standing(history);
  }
  /** The lines worked out anew from the history, which has to be what the chain says. */
  #again(head: Head): Entry[] {
    this.#seen = undefined;
    this.#near = undefined;
    this.#at.once(() => {
      this.#at.run("DELETE FROM state");
      const seen = seenNothing();
      let revision = 0;
      let chain = "";
      while (revision < head.revision) {
        const row = this.#row(revision + 1);
        if (row?.first !== revision + 1) throw new Damaged("A part of the history is missing");
        const entries = linesOf(row.text).map((text) => event.parse(JSON.parse(text)) as Entry);
        const tail = this.#tail(revision);
        if (!tail) throw Error("The state isn't what was just written");
        this.#putLines(entries, seen, revision, tail);
        ({ last: revision, chain } = row);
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
    // Another one can have written since, and what this one has in mind is of an earlier state.
    if (this.#seen?.chain !== head.chain) this.read(head);
    // The lines are read as a project is first asked for. What became of them since shows here.
    let tail = this.#tail(head.revision);
    if (!tail) {
      this.#again(head);
      tail = this.#tail(head.revision);
    }
    const seen = this.#seen?.seen;
    if (!seen || !tail) throw Error("The project has to be read first");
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
        tail,
      );
      const after = { ...head, revision: head.revision + added.length, chain };
      this.setMeta("head", after);
      beside();
      return after;
    });
    this.#seen = { seen, chain: next.chain };
    return next;
  }
  #putTexts(added: readonly { text: string }[], head: Head) {
    this.#ends(head);
    let { chain } = head;
    const [last] = this.#at.run(
      "SELECT first,last,chain,open,packed FROM history ORDER BY first DESC LIMIT 1",
    );
    // A row that isn't full goes on, once it's what was written.
    const had = last && last.open !== null ? this.#checked(last) : undefined;
    let first = had?.first ?? head.revision + 1;
    let texts = had ? linesOf(had.text) : [];
    let size = had ? bytes(had.text) : 0;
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
  /**
   * The row of lines that the next one goes into, without the end of its text, so that what is in it
   * isn't read and written again. Undefined where the last one isn't what was written.
   */
  #tail(revision: number): Tail | undefined {
    const [had] = this.#at.run(
      "SELECT first,last,lines,digest FROM state ORDER BY first DESC LIMIT 1",
    );
    const [first, last, lines] = [Number(had?.first ?? 1), Number(had?.last ?? 0), had?.lines];
    if (last !== revision) return undefined;
    if (had && sealOf(first, String(lines)) !== had.digest) return undefined;
    const count = last - first + 1;
    return had && !fullLines(count, bytes(String(lines)))
      ? { first, count, text: String(lines).slice(0, -1) }
      : { first: revision + 1, count: 0, text: "" };
  }
  #putLines(entries: readonly Entry[], seen: Seen, revision: number, tail: Tail) {
    let { first, count, text } = tail;
    let size = bytes(text);
    const put = () => {
      const lines = `${text}]`;
      this.#at.run(
        `INSERT INTO state VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET
         last=excluded.last,lines=excluded.lines,digest=excluded.digest`,
        first,
        first + count - 1,
        lines,
        sealOf(first, lines),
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
      if (!fullLines(count, size + 1)) continue;
      put();
      first += count;
      text = "";
      count = 0;
      size = 0;
    }
    if (count) put();
  }

  /** The row of the history that has an entry, as text, once it's what was written. */
  #row(revision: number): Piece | undefined {
    const [row] = this.#at.run(
      "SELECT first,last,chain,open,packed FROM history WHERE first<=? ORDER BY first DESC LIMIT 1",
      revision,
    );
    if (row && Number(row.last) >= revision) return this.#checked(row);
    if (this.#at.run("SELECT 1 FROM history WHERE first>? LIMIT 1", revision).length)
      throw new Damaged("A part of the history is missing");
    return undefined;
  }
  #checked({ open, packed, ...row }: Row): Piece {
    const [first, last, chain] = [Number(row.first), Number(row.last), String(row.chain)];
    const [before] = this.#at.run(
      "SELECT last,chain FROM history WHERE first<? ORDER BY first DESC LIMIT 1",
      first,
    );
    let text: string;
    try {
      text = packed instanceof Uint8Array ? textOf(packed) : String(open);
    } catch {
      throw new Damaged("A part of the history can't be read");
    }
    const texts = linesOf(text);
    if (
      Number(before?.last ?? 0) !== first - 1 ||
      texts.length !== last - first + 1 ||
      texts.reduce(chained, String(before?.chain ?? "")) !== chain
    )
      throw new Damaged("The history isn't what was written");
    return { first, last, chain, text };
  }
  /**
   * What comes after an entry, packed, up to about `most` bytes, and never less than one row. It can
   * begin earlier, with the row that has the next one. Undefined where nothing comes after it.
   */
  after(head: Head, revision: number, most = 1_000_000) {
    const out: Uint8Array[] = [];
    let size = 0;
    let first: number | undefined;
    let reached = { last: revision, chain: "" };
    while (size < most && reached.last < head.revision) {
      const [row] = this.#at.run(
        "SELECT first,last,chain,open,packed FROM history WHERE first<=? ORDER BY first DESC LIMIT 1",
        reached.last + 1,
      );
      if (!row || Number(row.last) <= reached.last)
        throw new Damaged("A part of the history is missing");
      const { text, ...piece } = this.#checked(row);
      const packed = row.packed instanceof Uint8Array ? row.packed : gzipSync(text);
      if (out.length && size + packed.length > most) break;
      first ??= piece.first;
      out.push(packed);
      size += packed.length;
      reached = { last: piece.last, chain: piece.chain };
      if (piece.last === head.revision && piece.chain !== head.chain)
        throw new Damaged("The history doesn't end where it should");
    }
    return first === undefined ? undefined : { first, ...reached, packed: joined(out, size) };
  }
  /** The whole notes of these entries. One that has none, or that never was, isn't in it. */
  notes(revisions: readonly number[]): Map<number, string> {
    const out = new Map<number, string>();
    const head = this.head();
    if (head) this.#ends(head);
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
        "SELECT first,lines,digest FROM state WHERE first<=? ORDER BY first DESC LIMIT 1",
        revision,
      );
      const [first, text] = [Number(row?.first), String(row?.lines)];
      const lines = row && sealOf(first, text) === row.digest ? JSON.parse(text) : [];
      if (first + lines.length <= revision) return this.#startIn(revision);
      this.#near = { first, last: first + lines.length - 1, lines };
    }
    return (
      this.#near.lines[revision - this.#near.first]?.work?.note?.start ?? this.#startIn(revision)
    );
  }
  /** The same from the history, where the line isn't what was written. */
  #startIn(revision: number): string {
    const row = this.#row(revision);
    const text = row && linesOf(row.text)[revision - row.first];
    const { work } = text ? inLine(event.parse(JSON.parse(text)) as Entry) : {};
    const note = work && "note" in work ? work.note : undefined;
    if (typeof note !== "object") throw new Damaged("The note isn't there");
    return note.start;
  }
  /** The chain up to an entry, which says whether a history was the same until there. */
  chainAt(revision: number): string | undefined {
    const row = this.#row(revision);
    if (!row) return undefined;
    const after = linesOf(row.text).slice(0, revision - row.first + 1);
    const [before] = this.#at.run(
      "SELECT chain FROM history WHERE first<? ORDER BY first DESC LIMIT 1",
      row.first,
    );
    return after.reduce(chained, String(before?.chain ?? ""));
  }
  /** The project's short name after its last entry, without reading the others. */
  keyAt({ revision }: Head): string | undefined {
    const row = this.#row(revision);
    const text = row && linesOf(row.text)[revision - row.first];
    return text ? (event.parse(JSON.parse(text)).after.key ?? undefined) : undefined;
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
        "CREATE TABLE meta(name TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL,digest TEXT NOT NULL) WITHOUT ROWID",
      );
      this.#at.run(
        "CREATE TABLE history(first INTEGER PRIMARY KEY,last INTEGER NOT NULL,chain TEXT NOT NULL,open TEXT,packed BLOB)",
      );
      this.#at.run(
        "CREATE TABLE state(first INTEGER PRIMARY KEY,last INTEGER NOT NULL,lines TEXT NOT NULL,digest TEXT NOT NULL)",
      );
      // The request that each write came with, so that one sent again counts once.
      this.#at.run(
        "CREATE TABLE sent(request TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL,seal TEXT NOT NULL) WITHOUT ROWID",
      );
      this.setMeta("head", head);
    });
    this.#seen = { seen: seenNothing(), chain: head.chain };
    this.#near = undefined;
    return head;
  }
  /** Whether the whole history is what was written, each row of it. It reads one at a time. */
  sound(head: Head): boolean {
    try {
      for (let at = 0; at < head.revision; ) {
        const row = this.#row(at + 1);
        if (row?.first !== at + 1) return false;
        at = row.last;
      }
      this.#ends(head);
      return true;
    } catch (error) {
      if (error instanceof Damaged) return false;
      throw error;
    }
  }
  /** The next entries of a first copy, packed as `after` gives them. */
  take(head: Head, packed: Uint8Array): Head {
    return this.add(head, this.entriesIn(packed, head.revision + 1), () => {});
  }
  /** What such a part has in it, from that entry on, or why it can't be taken. */
  entriesIn(packed: Uint8Array, from: number) {
    let text: string;
    try {
      text = gunzipSync(packed, { maxOutputLength: limits.unpacked }).toString();
    } catch {
      throw new Refused("This part can't be unpacked, or is too large.");
    }
    const texts = linesOf(text);
    if (!texts.length || !text.endsWith("\n")) throw new Refused("This part has no whole entry.");
    return texts.map((text, i) => ({ text, entry: entryIn(text, from + i) }));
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
