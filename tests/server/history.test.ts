import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { limits, rows } from "../../apps/server/limits";
import { chained, Damaged, entryIn, Log } from "../../apps/server/log";
import { inLine } from "../../packages/core/light";
import { chainOf, type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** A project's history on the server: what is stored, how it is read and what damage does (B102). */
let from: Original;
beforeEach(async () => {
  from = await original();
});
afterEach(() => from.close());
const asRead = (texts: readonly string[]) => texts.map((text, i) => inLine(entryIn(text, i + 1)));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

describe.each(parts)("over %s", (_, make) => {
  test("a history that was taken is read as it came, and given as it came", () => {
    for (let i = 0; i < 150; i++)
      from.issue(`Issue ${i}`, { description: `Words ${i} `.repeat(20) });
    const texts = from.texts();
    const log = new Log(make());
    let head = log.begin(47);
    head = log.take(head, packed(texts.slice(0, 90)));
    head = log.take(head, packed(texts.slice(90)));
    expect(head).toMatchObject({ revision: 151, chain: chainOf(texts), whole: false });
    expect(plain(log.read(head))).toEqual(plain(asRead(texts)));
    // Another process that knows nothing of the first.
    let after = 0;
    let got: string[] = [];
    for (;;) {
      const page = log.after(after, 1);
      if (!page) break;
      const lines = gunzipSync(page.packed).toString().split("\n").slice(0, -1);
      expect(lines).toHaveLength(page.last - page.first + 1);
      got = [...got.slice(0, page.first - 1), ...lines];
      expect(page.chain).toBe(chainOf(got));
      after = page.last;
    }
    expect(got).toEqual(texts);
    // Several rows in one are packed pieces in a row, and are unpacked in one go.
    const all = log.after(0);
    expect(all).toMatchObject({ first: 1, last: 151 });
    expect(gunzipSync(all?.packed ?? "").toString()).toBe(`${texts.join("\n")}\n`);
    expect(log.after(151)).toBeUndefined();
  });

  test("entries one by one give the same as all at once", () => {
    for (let i = 0; i < rows.history.entries + 5; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const [one, all] = [new Log(make()), new Log(make())];
    let head = one.begin(47);
    for (const text of texts) head = one.take(head, packed([text]));
    expect(head).toEqual(all.take(all.begin(47), packed(texts)));
    expect(plain(one.read(head))).toEqual(plain(all.read(head)));
    expect(Buffer.from(one.after(0)?.packed ?? "").length).toBeGreaterThan(0);
    expect(gunzipSync(one.after(0)?.packed ?? "")).toEqual(gunzipSync(all.after(0)?.packed ?? ""));
  });

  test("an entry that can't be part of a history here is refused, and nothing of its part stays", () => {
    from.issue("Door");
    const texts = from.texts();
    const second = JSON.parse(texts[1] ?? "");
    const log = new Log(make());
    const head = log.take(log.begin(47), packed(texts.slice(0, 1)));
    const wrong: [string, RegExp][] = [
      ["{", /isn't JSON/],
      ["[]", /isn't of a kind/],
      [JSON.stringify({ ...second, later: true }), /isn't of a kind/],
      [
        JSON.stringify({
          ...second,
          work: { ...second.work, item: { ...second.work.item, x: 1 } },
        }),
        /isn't of a kind/,
      ],
      [JSON.stringify({ ...second, revision: 3 }), /isn't the next one/],
      [
        JSON.stringify({ ...second, undone: { by: 3, work: second.work } }),
        /only worked out|isn't of/,
      ],
      [JSON.stringify({ ...second, actor: "x".repeat(limits.entry) }), /too large/],
    ];
    for (const [text, why] of wrong) expect(() => log.take(head, packed([text]))).toThrow(why);
    expect(() => log.take(head, gzipSync(texts[1] ?? ""))).toThrow(/no whole entry/);
    expect(() => log.take(head, gzipSync(""))).toThrow(/no whole entry/);
    expect(() => log.take(head, Buffer.from("no"))).toThrow(/can't be unpacked/);
    expect(() => log.take(head, gzipSync(Buffer.alloc(limits.unpacked + 1, " ")))).toThrow(
      /too large/,
    );
    expect(log.head()).toEqual(head);
    expect(log.take(head, packed(texts.slice(1))).chain).toBe(chainOf(texts));
  });

  test("an entry that says where something is on a computer is refused", async () => {
    const texts = from.texts();
    const first = JSON.parse(texts[0] ?? "");
    for (const where of [{ location: { before: null, after: null } }, { launch: {} }]) {
      const log = new Log(make());
      expect(() =>
        log.take(log.begin(47), packed([JSON.stringify({ ...first, ...where })])),
      ).toThrow(/on a computer|isn't of a kind/);
    }
  });

  test("lines that aren't as they were written are made again from the history", () => {
    for (let i = 0; i < 40; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const damages = [
      "UPDATE state SET lines=replace(lines,'Issue 7','Issue 8')",
      "UPDATE state SET digest=''",
      "UPDATE state SET lines=''",
      "UPDATE state SET last=last-1",
      "DELETE FROM state",
    ];
    for (const damage of damages) {
      const db = new DatabaseSync(":memory:");
      const head = new Log(make(db)).begin(47);
      const log = new Log(make(db));
      const full = log.take(head, packed(texts));
      const as = plain(log.read(full));
      db.exec(damage);
      const again = new Log(make(db));
      expect(plain(again.read(full))).toEqual(as);
      // They are on the disk again, so the next one doesn't have to.
      db.exec("UPDATE history SET open=NULL,packed=NULL");
      expect(plain(new Log(make(db)).read(full))).toEqual(as);
    }
  });

  test("a history that isn't as it was written is never served, nor added to", () => {
    for (let i = 0; i < rows.history.entries + 9; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const damages = [
      "UPDATE history SET open=replace(open,'Issue 7','Issue 8')",
      "UPDATE history SET open='' WHERE open IS NOT NULL",
      "UPDATE history SET packed=x'00' WHERE packed IS NOT NULL",
      "UPDATE history SET chain='' WHERE first=1",
      "DELETE FROM history WHERE first=1",
      "DELETE FROM history WHERE first>1",
      "UPDATE history SET first=first+1 WHERE first>1",
    ];
    for (const damage of damages) {
      const db = new DatabaseSync(":memory:");
      const log = new Log(make(db));
      const head = log.take(log.begin(47), packed(texts));
      db.exec(damage);
      db.exec("DELETE FROM state");
      expect(() => new Log(make(db)).read(head), damage).toThrow(Damaged);
      // Nothing was changed by trying.
      expect(new Log(make(db)).head()).toEqual(head);
    }
  });

  test("a write that fails in the middle leaves everything as it was", () => {
    from.issue("Door");
    const texts = from.texts();
    from.issue("Window");
    const [next = ""] = from.texts().slice(2);
    const db = new DatabaseSync(":memory:");
    const log = new Log(make(db));
    const head = log.take(log.begin(47), packed(texts));
    const all = () =>
      ["meta", "history", "state"].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
    const was = plain(all());
    const added = [{ text: next, entry: entryIn(next, 3) }];
    const fail = () => {
      throw Error("The disk is full");
    };
    expect(() => log.add(head, added, fail)).toThrow("The disk is full");
    expect(plain(all())).toEqual(was);
    // It reads again what it had in mind, and goes on.
    const after = log.add(head, added, () => {});
    expect(plain(log.read(after))).toEqual(plain(asRead([...texts, next])));
    // Somebody who still has the state before it can't write over it.
    const other = new Log(make(db));
    expect(() => other.add(head, added, () => {})).toThrow();
    expect(log.head()).toEqual(after);
  });

  test("the notes of old entries stay on the disk, and are read when a rule asks", () => {
    const id = from.issue("Door");
    const long = (n: number) =>
      `Report ${n}. ${"The hinge moves, and the door shuts. ".repeat(40)}`;
    from.work(
      { type: "claim", id, note: long(0), worker: { kind: "Agent", name: "Builder" } },
      "g/s",
      "Builder",
    );
    for (let n = 1; n < 30; n++)
      from.work({ type: "progress", id, note: long(n) }, "g/s", "Builder");
    const texts = from.texts();
    const store = make();
    const first = new Log(store);
    const head = first.take(first.begin(47), packed(texts));
    // The newest ten are in memory, and the others aren't.
    const log = new Log(store, 10);
    const history = log.read(head);
    const before = store.used.read;
    const noteOf = (n: number) =>
      (history[n + 2] as { work: { note: { start: string; length: number } } }).work.note;
    for (const n of [29, 25, 20]) expect(long(n).startsWith(noteOf(n).start)).toBe(true);
    expect(store.used.read).toBe(before);
    for (const n of [0, 1, 19]) {
      expect(noteOf(n).length).toBe(long(n).trim().length);
      expect(noteOf(n).start.length).toBeGreaterThan(50);
      expect(long(n).startsWith(noteOf(n).start)).toBe(true);
    }
    // One row has all of them, and it is read once until the call is over.
    expect(store.used.read).toBe(before + 1);
    log.rest();
    expect(plain(history)).toEqual(plain(asRead(texts)));
    expect(store.used.read).toBe(before + 2);
    expect(log.notes([3, 22, 2]).get(22)).toBe(long(19).trim());
    expect([...log.notes([3, 22, 2, 999]).keys()]).toEqual([3, 22]);
  });

  test("nothing is written by looking at a project that was never there", () => {
    const db = new DatabaseSync(":memory:");
    expect(new Log(make(db)).head()).toBeUndefined();
    expect(db.prepare("SELECT count(*) AS n FROM sqlite_master").get()).toEqual({ n: 0 });
  });
});

test("the chain tells apart histories that differ anywhere, or only in how they are cut", () => {
  const some = [["a", "b"], ["ab"], ["b", "a"], ["a"], ["a", "b", ""], ["a\nb"]].map((texts) =>
    texts.reduce(chained, ""),
  );
  expect(new Set(some).size).toBe(some.length);
});
