import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { limits, rows } from "../../apps/server/limits";
import { Damaged, entryIn, type Head, Log } from "../../apps/server/log";
import { inLine } from "../../packages/core/light";
import { chained } from "../../packages/platform/signing";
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
    let head = log.begin(48);
    head = log.take(head, packed(texts.slice(0, 90)));
    head = log.take(head, packed(texts.slice(90)));
    expect(head).toMatchObject({ revision: 151, chain: chainOf(texts), whole: false });
    expect(plain(log.read(head))).toEqual(plain(asRead(texts)));
    // Another process that knows nothing of the first.
    let after = 0;
    let got: string[] = [];
    for (;;) {
      const page = log.after(log.head() as Head, after, 1);
      if (!page) break;
      const lines = gunzipSync(page.packed).toString().split("\n").slice(0, -1);
      expect(lines).toHaveLength(page.last - page.first + 1);
      got = [...got.slice(0, page.first - 1), ...lines];
      expect(page.chain).toBe(chainOf(got));
      after = page.last;
    }
    expect(got).toEqual(texts);
    // Several rows in one are packed pieces in a row, and are unpacked in one go.
    const all = log.after(log.head() as Head, 0);
    expect(all).toMatchObject({ first: 1, last: 151 });
    expect(gunzipSync(all?.packed ?? "").toString()).toBe(`${texts.join("\n")}\n`);
    expect(log.after(log.head() as Head, 151)).toBeUndefined();
  });

  test("entries one by one give the same as all at once", () => {
    for (let i = 0; i < rows.history.entries + 5; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const [one, all] = [new Log(make()), new Log(make())];
    let head = one.begin(48);
    for (const text of texts) head = one.take(head, packed([text]));
    expect(head).toEqual(all.take(all.begin(48), packed(texts)));
    expect(plain(one.read(head))).toEqual(plain(all.read(head)));
    expect(Buffer.from(one.after(one.head() as Head, 0)?.packed ?? "").length).toBeGreaterThan(0);
    expect(gunzipSync(one.after(one.head() as Head, 0)?.packed ?? "")).toEqual(
      gunzipSync(all.after(all.head() as Head, 0)?.packed ?? ""),
    );
  });

  test("an entry that can't be part of a history here is refused, and nothing of its part stays", () => {
    from.issue("Door");
    const texts = from.texts();
    const second = JSON.parse(texts[1] ?? "");
    const log = new Log(make());
    const head = log.take(log.begin(48), packed(texts.slice(0, 1)));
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
      // The first of two would be there for whoever reads the text, and nobody would have checked it.
      [`{"actor":{"location":"/somewhere"},${(texts[1] ?? "").slice(1)}`, /as Hub writes it/],
      [` ${texts[1]}`, /as Hub writes it/],
      [
        JSON.stringify({
          ...second,
          work: { ...second.work, type: "comment", note: { start: "It", length: 9 } },
        }),
        /start of its note|isn't of a kind/,
      ],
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
        log.take(log.begin(48), packed([JSON.stringify({ ...first, ...where })])),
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
      const head = new Log(make(db)).begin(48);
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

  test("damage that the lines don't show is found where the history is used", () => {
    for (let i = 0; i < rows.history.entries + 9; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    from.issue("One more");
    const news = from.texts().slice(texts.length);
    const added = news.map((text) => ({ text, entry: entryIn(text, texts.length + 1) }));
    const other = Buffer.from(packed(texts.slice(0, 64).map((one) => one.replace("7", "8"))));
    const start = `UPDATE history SET packed=x'${other.toString("hex")}' WHERE first=1`;
    const end = "UPDATE history SET open=replace(open,'Issue 70','Issue 71')";
    // With each, what still works, since nothing of the damaged part is in it.
    const damages: [damage: string, works: ("read" | "add" | "end")[]][] = [
      [start, ["read", "add", "end"]],
      [end, ["read"]],
      ["UPDATE history SET chain='x' WHERE first>1", []],
      ['UPDATE meta SET value=replace(value,\'"chain":"\',\'"chain":"x\')', []],
      ["DELETE FROM history WHERE first>1", []],
      ["UPDATE history SET last=last-1 WHERE first=1", ["read"]],
      ["UPDATE history SET last=last+1,first=2 WHERE first=1", ["read"]],
      ["DELETE FROM meta", []],
      ["UPDATE meta SET value='{' WHERE name='head'", []],
    ];
    for (const [damage, works] of damages) {
      const db = new DatabaseSync(":memory:");
      const first = new Log(make(db));
      first.take(first.begin(48), packed(texts));
      db.exec(damage);
      // Once as after a start, and once by somebody who read it before.
      const all = () =>
        ["meta", "history", "state"].map((of) => db.prepare(`SELECT * FROM ${of}`).all());
      const was = plain(all());
      const uses = {
        read: (log: Log) => log.read(log.head() as Head),
        end: (log: Log) => log.after(log.head() as Head, 70),
        add: (log: Log) => log.add(log.head() as Head, added, () => {}),
      };
      for (const [name, use] of Object.entries(uses)) {
        const log = name === "add" ? first : new Log(make(db));
        if (works.includes(name as never))
          expect(() => use(log), `${damage} ${name}`).not.toThrow();
        else {
          expect(() => use(log), `${damage} ${name}`).toThrow(Damaged);
          expect(plain(all())).toEqual(was);
        }
      }
      expect(() => new Log(make(db)).after(new Log(make(db)).head() as Head, 0)).toThrow(Damaged);
    }
  });

  test("a line that is damaged while the project is in use never gets into the history", () => {
    const id = from.issue("Door");
    const long = `The hinge moves. ${"And the door shuts. ".repeat(40)}`;
    from.work(
      { type: "claim", id, note: long, worker: { kind: "Agent", name: "Builder" } },
      "g/s",
      "Builder",
    );
    const texts = from.texts();
    from.issue("One more");
    const news = from.texts().slice(texts.length);
    const added = news.map((text) => ({ text, entry: entryIn(text, texts.length + 1) }));
    for (const damage of [
      "UPDATE state SET lines=replace(lines,'Door','Doom')",
      "UPDATE state SET lines=replace(lines,'The hinge moves','The hinge burns')",
      "UPDATE state SET lines='{]'",
      "UPDATE state SET lines=''",
      "UPDATE state SET last=last-1",
      "DELETE FROM state",
    ]) {
      const db = new DatabaseSync(":memory:");
      const log = new Log(make(db), 0);
      const head = log.take(log.begin(48), packed(texts));
      const history = log.read(head);
      db.exec(damage);
      // The start of a note comes from the history then.
      expect(plain(history)).toEqual(plain(asRead(texts)));
      const next = log.add(head, added, () => {});
      const as = plain(asRead([...texts, ...news]));
      expect(plain(log.read(next))).toEqual(as);
      expect(plain(new Log(make(db)).read(next))).toEqual(as);
      expect(db.prepare("SELECT count(*) AS n FROM state WHERE lines LIKE '%Doom%'").get()).toEqual(
        {
          n: 0,
        },
      );
    }
  });

  test("no row gets larger than a host takes, however large its entries are", () => {
    const id = from.issue("Door");
    const note = "The hinge moves, and the door shuts. ".repeat(100);
    for (let i = 0; i < 150; i++) from.work({ type: "comment", id, note: `${i}. ${note}` });
    const db = new DatabaseSync(":memory:");
    const log = new Log(make(db));
    log.take(log.begin(48), packed(from.texts()));
    for (const [table, column] of [
      ["history", "open"],
      ["history", "packed"],
      ["state", "lines"],
    ]) {
      const [most] = db.prepare(`SELECT max(length(${column})) AS n FROM ${table}`).all();
      expect(Number(most?.n)).toBeLessThan(rows.state.bytes + 20_000);
    }
    const [fewest] = db.prepare("SELECT max(last-first+1) AS n FROM history").all();
    expect(Number(fewest?.n)).toBeLessThan(rows.history.entries + 1);
    const [state] = db.prepare("SELECT count(*) AS n FROM state").all();
    expect(Number(state?.n)).toBeGreaterThan(1);
  });

  test("two that write in turn each go by what the other wrote", () => {
    for (let i = 0; i < 6; i++) from.issue(`Issue ${i}`);
    const texts = from.texts();
    const store = make();
    const [one, other] = [new Log(store), new Log(store)];
    one.take(one.begin(48), packed(texts.slice(0, 2)));
    other.take(other.head() as Head, packed(texts.slice(2, 4)));
    one.take(one.head() as Head, packed(texts.slice(4)));
    for (const log of [one, other, new Log(store)])
      expect(plain(log.read(log.head() as Head))).toEqual(plain(asRead(texts)));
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
      const head = log.take(log.begin(48), packed(texts));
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
    const head = log.take(log.begin(48), packed(texts));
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
    const head = first.take(first.begin(48), packed(texts));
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
