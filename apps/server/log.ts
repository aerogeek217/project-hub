import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { z } from "zod";
import { event } from "../../packages/contracts";
import { copied, copyOf, home, type Written } from "../../packages/contracts/sync";
import { standing } from "../../packages/contracts/takenBack";
import { entryFrom, Unsound } from "../../packages/core/arriving";
import {
  type Entry,
  entryOf,
  inLine,
  type Line,
  lineOf,
  type Seen,
  same,
  seenNothing,
} from "../../packages/core/light";
import { chained } from "../../packages/platform/signing";
import { limits, recent, rows } from "./limits";
import type { Row, Storage } from "./storage";
import { weigh } from "./weigh";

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
  /** How many messages there are in its topics, and the chain of those (talk.ts). */
  said: z.int().nonnegative(),
  saidChain: z.string(),
  /** The computer that has the project to itself (B106), and how often that changed. */
  home: home.optional(),
  moves: z.int().nonnegative().optional(),
  /** Which copy it is, once it's complete, as the computer signed it that sent it. */
  copied: copied.optional(),
  /**
   * The complete copy that this one takes the place of once it's complete too, and how far the
   * owner's computer saw that. One that nobody can read any more has no number.
   */
  instead: z
    .strictObject({
      ...{ id: z.string(), n: z.int().positive().optional() },
      ...{ revision: z.int(), said: z.int() },
      /** The computer that had that one to itself, as the owner saw it. */
      home: z.string().optional(),
    })
    .optional(),
  /** How many bytes it has, and when its last part came, until it's complete. */
  bytes: z.int().optional(),
  came: z.number().optional(),
  /** Whether the first copy is complete. Until then nobody but the computer that sends it sees it. */
  whole: z.boolean(),
  /** In how many rows it is, so that it's known what reading it takes. */
  rows: z.strictObject({ history: z.int(), state: z.int() }).optional(),
  /**
   * About how many bytes of memory it takes while somebody works with it. That has every note as a
   * whole, since a search holds all of them for a moment.
   */
  weight: z.int().optional(),
});
export type Head = z.infer<typeof headIn>;
/** Every table of a copy, with those of talk.ts. */
const all = [
  ...["meta", "history", "state", "sent", "written"],
  ...["messages", "readers", "taken_back"],
] as const;
/** What was stored isn't there as it was written. Nothing is read from it then, and nothing added. */
export class Damaged extends Error {}
/** A part of a copy can't be taken, for a reason that whoever sent it is told. */
export const Refused = Unsound;

/** Of a stored text and what it's kept under, so that neither can have become another. */
export const sealOf = (under: string | number, text: string) =>
  createHash("sha256").update(`${under}\n`).update(text).digest("base64url");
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
/** The texts in a part of a first copy, one to a line. */
export function textsIn(packed: Uint8Array): string[] {
  let text: string;
  try {
    text = gunzipSync(packed, { maxOutputLength: limits.unpacked }).toString();
  } catch {
    throw new Refused("This part can't be unpacked, or is too large.");
  }
  const texts = linesOf(text);
  if (!texts.length || !text.endsWith("\n")) throw new Refused("This part has no whole entry.");
  return texts;
}

/** A row of the history with its entries as text. */
type Piece = { first: number; last: number; chain: string; text: string };
/** The row of lines that isn't full, without the end of its text. */
type Tail = { first: number; count: number; text: string };
const fullLines = (count: number, size: number) =>
  count >= rows.state.entries || size >= rows.state.bytes;

/** What each entry takes besides what its line says, most of it what the rules keep about it. */
const eachEntry = 200;
/** And what each item takes once, for all that the rules, the lists and the queue keep about it. */
const eachItem = 650;
/** What an entry with that line takes of the memory, and its note as a whole. */
function weightOf(line: Line, { work }: Pick<Entry, "work"> = {}): number {
  const { note } = (line.work ?? {}) as { note?: string | { start: string; length: number } };
  const all = eachEntry + weigh(line);
  if (typeof note !== "object") return all;
  const whole = work && "note" in work ? work.note : undefined;
  // The start is on the disk most of the time. Where nothing else is known, a letter that makes all
  // of it twice as long can be further on.
  return all - weigh(note.start) + (typeof whole === "string" ? weigh(whole) : 2 * note.length);
}

/** The requests that agents sent to a copy that another one took the place of. */
const tableBefore =
  "CREATE TABLE IF NOT EXISTS before(request TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID";

export class Log {
  readonly #at: Storage;
  /** What the lines up to that chain say, for the next one. Gone after a write that failed. */
  #seen: { seen: Seen; chain: string; weight: number } | undefined;
  /** The row of the state that a note's start was last read from. */
  #near:
    | { first: number; last: number; lines: { work?: { note?: { start?: string } } }[] }
    | undefined;
  /** Of so many entries, the newest, the notes are kept in memory. */
  readonly #recent: number;
  /** Is told how many rows are read next, where that can be many. */
  readonly #expects: (rows: number) => void;
  /** Its tables are there. */
  #there = false;
  /** What its tables begin with, while it's beside the copy that it takes the place of. */
  readonly #in: string;
  constructor(at: Storage, keep = recent, expects: (rows: number) => void = () => {}, beside = "") {
    this.#at = at;
    this.#recent = keep;
    this.#expects = expects;
    this.#in = beside;
  }

  /**
   * How far it is, or nothing where no copy ever began. It leaves no table behind to say so. Its row
   * is written with the tables, so where they are and it isn't, something is lost.
   */
  head(): Head | undefined {
    this.#there ||= this.#isThere(`${this.#in}meta`);
    if (!this.#there) return undefined;
    const { data } = headIn.safeParse(this.meta("head"));
    if (!data) throw new Damaged("Another version wrote how far it is");
    return data;
  }
  /** What was kept under that name, once it's what was written. */
  meta(name: string): unknown {
    const value = this.metaIf(name);
    if (value === undefined) throw new Damaged(`Its ${name} is gone`);
    return value;
  }
  /** The same, or nothing where nothing was ever kept under it. */
  metaIf(name: string): unknown {
    const [row] = this.#at.run(`SELECT value,digest FROM ${this.#in}meta WHERE name=?`, name);
    if (!row) return undefined;
    const value = String(row.value);
    if (sealOf(name, value) !== row.digest) throw new Damaged(`Its ${name} isn't as written`);
    return jsonOf(value);
  }
  setMeta(name: string, is: unknown) {
    const value = JSON.stringify(is);
    this.#at.run(
      `INSERT INTO ${this.#in}meta VALUES(?,?,?) ON CONFLICT DO UPDATE SET
       value=excluded.value,digest=excluded.digest`,
      ...[name, value, sealOf(name, value)],
    );
  }

  /** In how many rows it is. One from before that was kept is counted once more each time. */
  rowsOf({ rows }: Head) {
    const count = (table: string) =>
      Number(this.#at.run(`SELECT COUNT(*) AS n FROM ${this.#in}${table}`)[0]?.n ?? 0);
    return rows ?? { history: count("history"), state: count("state") };
  }
  /** What it takes of the memory while it's there. */
  get weight(): number {
    return this.#seen?.weight ?? 0;
  }
  /** Every entry, from the lines. Nobody may change one, since what didn't change is shared. */
  read(head: Head): Entry[] {
    this.#ends(head);
    return this.#lines(head) ?? this.#again(head);
  }
  /** The history has to end where the head says, and with that chain. */
  #ends({ revision, chain }: Head) {
    const [row] = this.#at.run(
      `SELECT last,chain FROM ${this.#in}history ORDER BY first DESC LIMIT 1`,
    );
    if (Number(row?.last ?? 0) !== revision || String(row?.chain ?? "") !== chain)
      throw new Damaged("The history doesn't end where it should");
  }
  /** Undefined where the lines aren't what was written. */
  #lines(head: Head): Entry[] | undefined {
    const seen = seenNothing();
    let weight = 0;
    const history: Entry[] = [];
    while (history.length < head.revision) {
      const first = history.length + 1;
      const [row] = this.#at.run(
        `SELECT last,lines,digest FROM ${this.#in}state WHERE first=?`,
        first,
      );
      const lines = String(row?.lines);
      const read = row && sealOf(first, lines) === row.digest ? jsonOf(lines) : undefined;
      if (!Array.isArray(read)) return undefined;
      for (const line of read) {
        const revision = history.length + 1;
        const items = seen.items.size;
        const entry = entryOf(line, revision, seen);
        weight += weightOf(line) + eachItem * (seen.items.size - items);
        const { work } = entry;
        // The entry was made for this line, so nobody else has it yet.
        if (revision <= head.revision - this.#recent && work && "note" in work)
          work.note = this.#far(revision, work.note);
        history.push(entry);
      }
      if (history.length !== row?.last) return undefined;
    }
    if (history.length !== head.revision) return undefined;
    // What it knew as it wrote them is closer than what the lines alone say.
    this.#seen = { seen, chain: head.chain, weight: head.weight ?? weight };
    return standing(history);
  }
  /** What stays in memory of an old entry's note, once that is only the start of it. */
  #far<T>(revision: number, note: T): T {
    if (!note || typeof note !== "object" || note instanceof FarNote) return note;
    const { length } = note as T & { length: number };
    return new FarNote((at) => this.#startOf(at), revision, length) as T;
  }
  /**
   * The same history with no more of its notes than reading it would give. Entries that were written
   * since have all of theirs.
   */
  slims(history: Entry[]): Entry[] {
    return history.map((entry) => {
      const { revision, undone } = entry;
      const work = undone ? undefined : inLine(entry).work;
      const had = entry.work && "note" in entry.work ? entry.work.note : undefined;
      if (!work || !("note" in work)) return entry;
      const old = revision <= history.length - this.#recent;
      const note = old ? this.#far(revision, work.note) : work.note;
      return note === had ? entry : ({ ...entry, work: { ...work, note } } as Entry);
    });
  }
  /** The lines worked out anew from the history, which has to be what the chain says. */
  #again(head: Head): Entry[] {
    this.#seen = undefined;
    this.#near = undefined;
    this.#at.once(() => {
      this.#at.run(`DELETE FROM ${this.#in}state`);
      const seen = seenNothing();
      let revision = 0;
      let chain = "";
      let row: Piece | undefined;
      while (revision < head.revision) {
        row = this.#row(revision + 1, row);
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
   * Writes entries behind the others. What else belongs to the same write, `beside` does, and gives
   * what else is new in the head. When it throws, nothing of all that is there, and the project has
   * to be read again.
   */
  add(
    head: Head,
    added: readonly { entry: Entry; text: string }[],
    beside: (head: Head) => Partial<Head> | undefined,
  ): Head {
    // Something was only said, or the project moved.
    if (!added.length)
      return this.#at.once(() => {
        this.same(head);
        const now = { ...head, ...beside(head) };
        this.setMeta("head", now);
        return now;
      });
    // Another one can have written since, and what this one has in mind is of an earlier state.
    if (this.#seen?.chain !== head.chain) this.read(head);
    // The lines are read as a project is first asked for. What became of them since shows here.
    let tail = this.#tail(head.revision);
    if (!tail) {
      this.#again(head);
      tail = this.#tail(head.revision);
    }
    const { seen, weight = 0 } = this.#seen ?? {};
    if (!seen || !tail) throw Error("The project has to be read first");
    this.#seen = undefined;
    const next = this.#at.once(() => {
      // Nobody else writes here. If somebody did, what is in memory isn't what is stored.
      this.same(head);
      const had = this.rowsOf(head);
      const { chain, more: history } = this.#putTexts(added, head);
      const lines = this.#putLines(
        added.map(({ entry }) => entry),
        seen,
        head.revision,
        tail,
      );
      const rows = { history: had.history + history, state: had.state + lines.more };
      const revision = head.revision + added.length;
      const after = { ...head, revision, chain, rows, weight: weight + lines.weight };
      const now = { ...after, ...beside(after) };
      this.setMeta("head", now);
      return now;
    });
    this.#seen = { seen, chain: next.chain, weight: next.weight };
    return next;
  }
  /** Throws where the project isn't as it was when somebody read that head. */
  same(head: Head) {
    const now = this.head();
    if (now?.revision !== head.revision || now.chain !== head.chain || now.said !== head.said)
      throw Error("Somebody else wrote to this project");
  }
  /** Keeps what a computer signed: from where to where it wrote that. */
  signs({ from, to, key, format, of, signature }: Written) {
    this.#at.run(
      `INSERT INTO ${this.#in}written VALUES(?,?,?,?,?,?,?,?,?)`,
      ...[to[0] + to[1], ...from, ...to, key, format, of ? JSON.stringify(of) : null, signature],
    );
  }
  /** The last of those, and how many there are. */
  lastSigned(): { count: number; to: Written["to"] } {
    const [row] = this.#at.run(
      `SELECT toRevision,toSaid FROM ${this.#in}written ORDER BY place DESC LIMIT 1`,
    );
    const [all] = this.#at.run(`SELECT COUNT(*) AS n FROM ${this.#in}written`);
    return { count: Number(all?.n), to: [Number(row?.toRevision ?? 0), Number(row?.toSaid ?? 0)] };
  }
  /** Before they are sent once more. */
  unsigned() {
    this.#at.run(`DELETE FROM ${this.#in}written`);
  }
  /** What computers signed that ends after that many entries and messages, in order. */
  signed(after: number, most: number): Written[] {
    return this.#at
      .run(`SELECT * FROM ${this.#in}written WHERE place>? ORDER BY place LIMIT ?`, after, most)
      .map((row) => ({
        from: [Number(row.fromRevision), Number(row.fromSaid)],
        to: [Number(row.toRevision), Number(row.toSaid)],
        ...{ key: String(row.key), format: Number(row.format), signature: String(row.signature) },
        ...(row.copy === null ? {} : { of: copyOf.parse(jsonOf(String(row.copy))) }),
      }));
  }
  /** The texts of the entries after that one, as they came. It has one row at a time in memory. */
  *texts(head: Head, after: number): Generator<string> {
    let row: Piece | undefined;
    for (let at = after; at < head.revision; at = row.last) {
      const next = this.#row(at + 1, row);
      if (!next || (next.last >= head.revision && next.chain !== head.chain))
        throw new Damaged("The end of the history is missing");
      yield* linesOf(next.text).slice(at + 1 - next.first);
      row = next;
    }
  }
  /** Gives the chain after them, and how many rows they began. */
  #putTexts(added: readonly { text: string }[], head: Head) {
    this.#ends(head);
    let more = 0;
    let { chain } = head;
    const [last] = this.#at.run(
      `SELECT first,last,chain,open,packed FROM ${this.#in}history ORDER BY first DESC LIMIT 1`,
    );
    // A row that isn't full goes on, once it's what was written.
    const had = last && last.open !== null ? this.#checked(last) : undefined;
    let first = had?.first ?? head.revision + 1;
    let texts = had ? linesOf(had.text) : [];
    let size = had ? bytes(had.text) : 0;
    const put = (full: boolean) => {
      const text = `${texts.join("\n")}\n`;
      this.#at.run(
        `INSERT INTO ${this.#in}history VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET
         last=excluded.last,chain=excluded.chain,open=excluded.open,packed=excluded.packed`,
        first,
        first + texts.length - 1,
        chain,
        full ? null : text,
        full ? gzipSync(text) : null,
      );
      if (first !== had?.first) more++;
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
    return { chain, more };
  }
  /**
   * The row of lines that the next one goes into, without the end of its text, so that what is in it
   * isn't read and written again. Undefined where the last one isn't what was written.
   */
  #tail(revision: number): Tail | undefined {
    const [had] = this.#at.run(
      `SELECT first,last,lines,digest FROM ${this.#in}state ORDER BY first DESC LIMIT 1`,
    );
    const [first, last, lines] = [Number(had?.first ?? 1), Number(had?.last ?? 0), had?.lines];
    if (last !== revision) return undefined;
    if (had && sealOf(first, String(lines)) !== had.digest) return undefined;
    const count = last - first + 1;
    return had && !fullLines(count, bytes(String(lines)))
      ? { first, count, text: String(lines).slice(0, -1) }
      : { first: revision + 1, count: 0, text: "" };
  }
  /** Gives how many rows they began, and what they take of the memory. */
  #putLines(entries: readonly Entry[], seen: Seen, revision: number, tail: Tail) {
    let weight = 0;
    let { first, count, text } = tail;
    let size = bytes(text);
    let more = 0;
    const put = () => {
      const lines = `${text}]`;
      this.#at.run(
        `INSERT INTO ${this.#in}state VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET
         last=excluded.last,lines=excluded.lines,digest=excluded.digest`,
        first,
        first + count - 1,
        lines,
        sealOf(first, lines),
      );
      if (first !== tail.first || !tail.count) more++;
    };
    // Each line is read back before it counts, on what was read back before it.
    const reads: Seen = { fields: seen.fields, items: new Map(seen.items) };
    for (const [i, entry] of entries.entries()) {
      const items = seen.items.size;
      const made = lineOf(entry, seen);
      const line = JSON.stringify(made);
      weight += weightOf(made, entry) + eachItem * (seen.items.size - items);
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
    return { more, weight };
  }

  /**
   * The row of the history that has an entry, as text, once it's what was written. `had` is one that
   * was read before, which saves another look when it's the one right in front.
   */
  #row(revision: number, had?: Piece): Piece | undefined {
    const [row] = this.#at.run(
      `SELECT first,last,chain,open,packed FROM ${this.#in}history WHERE first<=? ORDER BY first DESC LIMIT 1`,
      revision,
    );
    if (row && Number(row.last) >= revision) return this.#checked(row, had);
    if (this.#at.run(`SELECT 1 FROM ${this.#in}history WHERE first>? LIMIT 1`, revision).length)
      throw new Damaged("A part of the history is missing");
    return undefined;
  }
  #checked({ open, packed, ...row }: Row, had?: Pick<Piece, "last" | "chain">): Piece {
    const [first, last, chain] = [Number(row.first), Number(row.last), String(row.chain)];
    const [before] =
      had?.last === first - 1
        ? [had]
        : this.#at.run(
            `SELECT last,chain FROM ${this.#in}history WHERE first<? ORDER BY first DESC LIMIT 1`,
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
  /** The whole notes of these entries. One that has none, or that never was, isn't in it. */
  notes(revisions: readonly number[]): Map<number, string> {
    const out = new Map<number, string>();
    const head = this.head();
    if (head) this.#ends(head);
    // A row takes a look at the one in front of it too, unless that was read just before.
    const most = head ? this.rowsOf(head).history + 1 : 0;
    this.#expects(Math.min(2 * revisions.length, most));
    let row: Piece | undefined;
    let texts: string[] = [];
    for (const revision of [...revisions].sort((a, b) => a - b)) {
      if (!row || revision > row.last) {
        row = this.#row(revision, row);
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
        `SELECT first,lines,digest FROM ${this.#in}state WHERE first<=? ORDER BY first DESC LIMIT 1`,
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
      `SELECT chain FROM ${this.#in}history WHERE first<? ORDER BY first DESC LIMIT 1`,
      row.first,
    );
    return after.reduce(chained, String(before?.chain ?? ""));
  }
  /** The project's fields after its last entry, without reading the others. */
  fieldsAt({ revision }: Head): Entry["after"] | undefined {
    const row = this.#row(revision);
    const text = row && linesOf(row.text)[revision - row.first];
    return text ? event.parse(JSON.parse(text)).after : undefined;
  }
  /** Lets go of everything it has in memory. */
  forget() {
    this.#seen = undefined;
    this.#near = undefined;
  }
  /** Lets go of what was only kept for one call. */
  rest() {
    this.#near = undefined;
  }

  /** Begins a copy, in place of one that was never finished. */
  begin(format: number, instead?: Head["instead"]): Head {
    const rows = { history: 0, state: 0 };
    const none = { revision: 0, chain: "", said: 0, saidChain: "" };
    const more = instead ? { instead } : {};
    const head: Head = { tables, format, ...none, whole: false, rows, weight: 0, ...more };
    this.#at.once(() => {
      this.#at.run(tableBefore);
      this.#empty(this.#in);
      this.#at.run(
        `CREATE TABLE ${this.#in}meta(name TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL,digest TEXT NOT NULL) WITHOUT ROWID`,
      );
      this.#at.run(
        `CREATE TABLE ${this.#in}history(first INTEGER PRIMARY KEY,last INTEGER NOT NULL,chain TEXT NOT NULL,open TEXT,packed BLOB)`,
      );
      this.#at.run(
        `CREATE TABLE ${this.#in}state(first INTEGER PRIMARY KEY,last INTEGER NOT NULL,lines TEXT NOT NULL,digest TEXT NOT NULL)`,
      );
      // The request that each write came with, so that one sent again counts once.
      this.#at.run(
        `CREATE TABLE ${this.#in}sent(request TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,digest TEXT NOT NULL,seal TEXT NOT NULL) WITHOUT ROWID`,
      );
      // What computers wrote and signed. The rest is from agents with a key. By the entries and
      // messages that there are once each of them ends.
      this.#at.run(
        `CREATE TABLE ${this.#in}written(place INTEGER PRIMARY KEY,fromRevision INTEGER NOT NULL,fromSaid INTEGER NOT NULL,toRevision INTEGER NOT NULL,toSaid INTEGER NOT NULL,key TEXT NOT NULL,format INTEGER NOT NULL,copy TEXT,signature TEXT NOT NULL)`,
      );
      this.setMeta("head", head);
    });
    this.#seen = { seen: seenNothing(), chain: head.chain, weight: 0 };
    this.#near = undefined;
    return head;
  }
  /**
   * This copy takes the place of the complete one beside it, all at once. The requests that agents
   * sent to that one stay known, so that none of them counts again. Within `once`.
   */
  takesOver() {
    if (this.#isThere("sent"))
      this.#at.run("INSERT OR IGNORE INTO before SELECT request FROM sent");
    this.#empty("");
    for (const table of all)
      if (this.#isThere(this.#in + table))
        this.#at.run(`ALTER TABLE ${this.#in}${table} RENAME TO ${table}`);
    this.#there = false;
    this.forget();
  }
  /** Nothing of a copy that takes the place of another one is there any more. That one stays. */
  drops() {
    this.#at.once(() => this.#empty(this.#in));
    this.#there = false;
    this.#seen = undefined;
  }
  /** Whether an agent sent this to a copy that another one took the place of. */
  sentBefore(request: string): boolean {
    return this.#at.run("SELECT 1 FROM before WHERE request=?", request).length > 0;
  }
  /** Lets go of all of it. For a copy that can't be finished, the requests from before stay known. */
  drop(all: boolean) {
    const before =
      all || !this.#isThere("before") ? [] : this.#at.run("SELECT request FROM before");
    this.#at.empties();
    if (before.length)
      this.#at.once(() => {
        this.#at.run(tableBefore);
        for (const { request } of before)
          this.#at.run("INSERT INTO before VALUES(?)", request ?? "");
      });
    this.#there = false;
    this.#seen = undefined;
  }
  #isThere(table: string) {
    const sql = "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?";
    return this.#at.run(sql, table).length > 0;
  }
  #empty(beside: string) {
    for (const table of all) this.#at.run(`DROP TABLE IF EXISTS ${beside}${table}`);
  }
  /** Whether the whole history is what was written, each row of it. It reads one at a time. */
  sound(head: Head): boolean {
    try {
      let row: Piece | undefined;
      for (let at = 0; at < head.revision; at = row.last) {
        row = this.#row(at + 1, row);
        if (row?.first !== at + 1) return false;
      }
      this.#ends(head);
      return true;
    } catch (error) {
      if (error instanceof Damaged) return false;
      throw error;
    }
  }
  /** The next entries of a first copy, packed. */
  take(head: Head, packed: Uint8Array): Head {
    return this.add(head, this.entriesIn(packed, head.revision + 1), () => {});
  }
  /** What such a part has in it, from that entry on, or why it can't be taken. */
  entriesIn(packed: Uint8Array, from: number) {
    return textsIn(packed).map((text, i) => ({ text, entry: entryFrom(text, from + i) }));
  }
}
