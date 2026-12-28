import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { storageOf } from "../apps/server/node";
import { type Agent, ProjectStore } from "../apps/server/project";
import type { tools } from "../packages/contracts/clients";
import { format } from "../packages/contracts/format";
import type { Statement } from "../packages/contracts/sync";
import {
  after,
  arriving,
  Doubtful,
  type Got,
  type Here,
  soundMost,
} from "../packages/core/arriving";
import { nothing } from "../packages/core/synced";
import { trustedBy } from "../packages/core/trust";
import { chained, signedIt } from "../packages/platform/signing";
import {
  allNewer,
  computer,
  hub,
  idOf,
  onTop,
  sampleCopy,
  shared,
} from "./server/fixtures/computer";
import { type Original, original, packed } from "./server/fixtures/original";
import { ownerDoes } from "./server/fixtures/owner";

/*
 * What a computer takes from the server (B106, S08, ADR 0098). Here the server was taken over: it
 * gives whatever it likes, in the way that an honest one gives it. A computer either has the project
 * as it is, or takes nothing and says why.
 */
const [desk, laptop, tower, stranger] = [computer(), computer(), computer(), computer()];
const says = (kind: Statement["kind"], by: string, about: string, more: Partial<Statement> = {}) =>
  ({ kind, by, about, name: "x", at: 1, ...more }) as Statement;
const both = [says("trusts", tower.key, desk.key), says("trusts", tower.key, laptop.key)];
const agent = (name: string): Agent => ({
  ...{ key: idOf(name), name, level: "coordinate", shared: shared() },
});

let from: Original;
/** What an honest server gives of a project that two computers and an agent in the cloud wrote in. */
let good: Got;
let [door, roof] = ["", ""];
beforeAll(async () => {
  from = await original();
  door = from.issue("Door", { stage: "To do", description: "Hang the door." });
  roof = from.issue("Roof", { stage: "To do" });
  from.work({ type: "hold", id: roof, reason: "Not before spring" });
  const store = new ProjectStore(storageOf(new DatabaseSync(":memory:")), from.id);
  const texts = from.texts();
  store.copy(1, packed(texts), format);
  const wrote = JSON.stringify(desk.wrote(from.id, nothing, onTop(nothing, texts)));
  store.copy(1, packed([wrote]), format, "written");
  store.finish(desk.ends(from.id, texts), desk.key, hub);
  const calls = (operation: keyof typeof tools, payload: object) => {
    const expectedRevision = store.look()?.revision;
    const call = {
      ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation },
      payload: { expectedRevision, ...payload },
    };
    const session = "s1";
    expect(JSON.parse(store.ask(agent("Builder"), { session, call }))).toMatchObject({ ok: true });
  };
  const does = (by: typeof desk, action: object) =>
    expect(store.add(ownerDoes(by, allNewer(store), from.id, action).change, by.key)).toMatchObject(
      { ok: true },
    );
  calls("claim", { id: door });
  does(laptop, { type: "comment", id: roof, note: "It leaks." });
  calls("progress", { id: door, note: "The hinges are on." });
  does(desk, { type: "comment", id: door, note: "Good." });
  calls("review", {
    ...{ id: door, note: "It hangs.", evidence: "Commit abc1234", verification: "I shut it." },
    ...{ remaining: "Nothing.", test: "Shut the door.", expected: "It shuts.", release: true },
  });
  good = allNewer(store);
});
afterAll(() => from.close());

const here = (): Here => ({
  ...{ id: from.id, address: hub, had: undefined, from: nothing },
  chainsAt: ({ revision, said }) => (revision || said ? undefined : nothing),
});
const latest = Number.POSITIVE_INFINITY;
const takes = (got: Got, trusted = trustedBy(tower.key, both), more: Partial<Here> = {}) =>
  arriving({ ...here(), ...more }, got, { chained, signed: signedIt, trusted, format, latest });
/** Why it takes nothing, or that it takes all of it. */
function doubt(...of: Parameters<typeof takes>) {
  try {
    takes(...of);
    return "taken";
  } catch (error) {
    if (!(error instanceof Doubtful)) throw error;
    return error.doubt;
  }
}
/** The same texts with another one there. */
const other = (texts: readonly string[], n: number, text: string) =>
  texts.map((one, i) => (i === n ? text : one));
/** The same with other entries, and with an end and a chain that fit them. */
const withThem = (entries: string[], more: Partial<Got> = {}): Got => {
  const at = onTop(nothing, entries, more.messages ?? good.messages);
  return { ...good, entries, at, ...more };
};
type Raw = Record<string, unknown> & { work: Record<string, unknown> & { item: object } };
const raw = (n: number) => JSON.parse(good.entries.at(n) ?? "") as Raw;
/** One more entry at the end that nobody signed. */
const adds = (fields: object) => {
  const { after: is } = raw(-1);
  const revision = good.entries.length + 1;
  const at = new Date().toISOString();
  const key = { actor: "Agent", agent: "Builder", session: "s1", key: idOf("Builder") };
  const one = { ...key, at, revision, before: is, after: is, ...fields };
  return withThem([...good.entries, JSON.stringify(one)]);
};
/** An item as the last entry about it left it. */
const item = (id: string) => {
  const all = good.entries.map((text) => JSON.parse(text)).filter((e) => e.work?.item?.id === id);
  return { ...all.at(-1)?.work.item, revision: good.entries.length + 1 };
};

test("what an honest server gives is taken whole, and in parts", () => {
  const all = takes(good);
  expect(all.entries).toHaveLength(good.entries.length);
  expect(good.written.map(({ key }) => key)).toEqual([desk.key, laptop.key, desk.key]);
  // From where the first copy ends, with that as what is here.
  const first = good.copy.to.revision;
  const had = after(from.id, undefined, all.entries.slice(0, first));
  const rest: Got = {
    ...{ ...good, entries: good.entries.slice(first) },
    written: good.written.filter((one) => one.from[0] >= first),
  };
  const chainsAt: Here["chainsAt"] = ({ revision }) =>
    onTop(nothing, good.entries.slice(0, revision));
  const more = { had, from: good.copy.to, chainsAt, copied: good.copy };
  expect(takes(rest, undefined, more).entries).toEqual(all.entries.slice(first));
  // It's judged by what is here: that begins otherwise than the first of these does.
  const unlike = had && {
    ...had,
    history: had.history.map((e) => ({ ...e, after: { ...e.after, title: "Other" } })),
  };
  expect(doubt(rest, undefined, { ...more, had: unlike })).not.toBe("taken");
});

test("what is here can end in the middle of what was signed as one, as after a backup", () => {
  const { entries } = takes(good);
  const first = good.copy.to.revision;
  for (const n of [1, first - 1]) {
    const texts = good.entries.slice(0, n);
    const chainsAt: Here["chainsAt"] = ({ revision }) => onTop(nothing, texts.slice(0, revision));
    const more = {
      ...{ had: after(from.id, undefined, entries.slice(0, n)), chainsAt },
      ...{ from: onTop(nothing, texts, []), copied: good.copy },
    };
    const rest: Got = { ...good, entries: good.entries.slice(n) };
    expect(takes(rest, undefined, more).entries).toEqual(entries.slice(n));
    // It still says all that is in it, so nothing before or after that point can be another.
    const others = other(good.entries, 0, (good.entries[0] ?? "").replace("Garden", "Kitchen"));
    const unlike: Here["chainsAt"] = ({ revision }) => onTop(nothing, others.slice(0, revision));
    const start = onTop(nothing, others.slice(0, n), []);
    const at = onTop(start, rest.entries, good.messages);
    expect(doubt({ ...rest, at }, undefined, { ...more, chainsAt: unlike, from: start })).toBe(
      "changed",
    );
    // Only the first one can begin before that, and it has to go on from there.
    const [one, two, three] = good.written;
    if (!one || !two || !three) throw Error();
    expect(doubt({ ...rest, written: [one, one, two, three] }, undefined, more)).toBe("changed");
    const short = { ...one, to: [n - 1, 0] as [number, number] };
    expect(doubt({ ...rest, written: [short, two, three] }, undefined, more)).toBe("changed");
  }
});

test("what a computer signed can't be left out, changed, moved or put together otherwise", () => {
  const { entries, written } = good;
  const [first, second, third] = written as [
    (typeof written)[0],
    (typeof written)[0],
    (typeof written)[0],
  ];
  const without = (n: number) => entries.filter((_, i) => i !== n);
  const renumbered = (texts: string[]) =>
    texts.map((text, i) => JSON.stringify({ ...JSON.parse(text), revision: i + 1 }));
  const swaps = (was: string, is: string) => withThem(entries.map((text) => text.replace(was, is)));
  const tries: [string, Got, string][] = [
    ["an entry is missing", withThem(without(4)), "unsound"],
    ["and the others are numbered anew", withThem(renumbered(without(4))), "changed"],
    ["words before a signed one", swaps("The hinges", "The locks"), "changed"],
    ["words in a signed one", swaps("leaks", "burns"), "changed"],
    ["the chain is another", { ...good, at: { ...good.at, chain: chained("", "x") } }, "changed"],
    ["it goes further than it gives", { ...good, at: { ...good.at, revision: 99 } }, "changed"],
    ["a signature is left out", { ...good, written: [first, third] }, "strange"],
    ["all are", { ...good, written: [] }, "strange"],
    ["two are the other way round", { ...good, written: [first, third, second] }, "changed"],
    ["one comes twice", { ...good, written: [first, second, second, third] }, "changed"],
    [
      "one is said to be another's",
      { ...good, written: [first, { ...second, key: desk.key }, third] },
      "changed",
    ],
    [
      "one covers more than it did",
      { ...good, written: [first, { ...second, to: third.from }, third] },
      "changed",
    ],
    [
      "the copy is another",
      { ...good, copy: { ...good.copy, of: { ...good.copy.of, id: crypto.randomUUID() } } },
      "changed",
    ],
    [
      "it says it came with the copy",
      { ...good, written: [first, { ...second, of: good.copy.of }, third] },
      "changed",
    ],
  ];
  // What an agent in the cloud wrote is as the server says, until somebody signed on top of it.
  expect(tries.map(([name, got]) => [name, doubt(got)])).toEqual(
    tries.map(([name, , why]) => [name, why]),
  );
});

test("only what computers that count signed is taken, and only as far as they count", () => {
  const who = (...all: Statement[]) => trustedBy(tower.key, all);
  const [one, two] = both as [Statement, Statement];
  const removed = (counts: Statement["counts"]) =>
    who(...both, says("removes", tower.key, laptop.key, { counts }));
  const upTo = (n: number) => ({ [from.id]: onTop(nothing, good.entries.slice(0, n)) });
  const past = {
    [from.id]: { ...onTop(nothing, good.entries.slice(0, 7)), chain: chained("", "x") },
  };
  const tries: [string, ReturnType<typeof who>, string][] = [
    ["nobody was let in", who(), "unknown"],
    ["one of them wasn't", who(one), "unknown"],
    ["the one with the copy wasn't", who(two), "unknown"],
    ["one was removed after that", removed(upTo(8)), "taken"],
    ["right then", removed(upTo(6)), "taken"],
    ["before that", removed(upTo(5)), "removed"],
    ["with nothing that counts", removed({}), "removed"],
    ["from another past", removed(past), "changed"],
  ];
  expect(tries.map(([name, trusted]) => [name, doubt(good, trusted)])).toEqual(
    tries.map(([name, , why]) => [name, why]),
  );
  // It was removed later than this goes, so nobody can tell yet whether this is what it saw then.
  const { entries, written } = good;
  const short = { ...withThem(entries.slice(0, 6)), written: written.slice(0, 2) };
  expect(doubt(short, removed(upTo(8)))).toBe("behind");
  // A stranger signs well, and so does whoever has the key of one that was removed.
  const forged = entries.slice(0, 6);
  const start = onTop(nothing, entries.slice(0, 5));
  const by = stranger.wrote(from.id, start, onTop(nothing, forged), sampleCopy);
  expect(doubt({ ...withThem(forged), written: [...written.slice(0, 1), by] })).toBe("unknown");
});

test("what is newer than this Hub, or can't be read, is left", () => {
  const { entries } = good;
  const old = {
    chained,
    signed: signedIt,
    trusted: trustedBy(tower.key, both),
    format: format - 1,
    latest,
  };
  expect(() => arriving(here(), good, old)).toThrow("newer");
  const last = entries.length - 1;
  const deep = "[".repeat(50) + "]".repeat(50);
  for (const text of [
    ...["", "null", "{}", "{", '"text"', deep],
    ...[`{"a":"${"x".repeat(soundMost.bytes)}"}`, (entries[last] ?? "").replace(":", ": ")],
    (entries[last] ?? "").replace('{"', '{"location":{"action":"add"},"'),
  ])
    expect([text.slice(0, 20), doubt(withThem(other(entries, last, text)))]).toEqual([
      ...[text.slice(0, 20), "unsound"],
    ]);
  for (const text of [
    "",
    "[]",
    '["x",{}]',
    JSON.stringify([crypto.randomUUID(), { type: "share" }]),
  ])
    expect(doubt(withThem(entries, { messages: [text] }))).toBe("unsound");
});

describe("what says that a key wrote it", () => {
  test("is taken where a key can write that", () => {
    const on = (type: string, more: object = {}, id = roof, is: object = {}) =>
      adds({ work: { type, item: { ...item(id), ...is }, ...more } });
    expect(doubt(on("comment", { note: "I looked at it." }))).toBe("taken");
    expect(doubt(on("edit", {}, roof, { title: "The roof" }))).toBe("taken");
    // It can lie about what a key may do there, and that never opens anything (from-cloud.test.ts).
    expect(doubt(on("unhold", {}, roof, { hold: undefined }))).toBe("taken");
  });
  test("is refused where only the owner or a computer does that", () => {
    const mine = { kind: "Agent", name: "Builder" };
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const of = (type: string, more: object = {}, is: object = {}, id = roof) => ({
      work: { type, item: { ...item(id), ...is }, ...more },
    });
    const note = { note: "Good." };
    const { after: is } = raw(-1) as { after: object } & Raw;
    const open = JSON.parse(good.entries.at(-1) ?? "").work.raise?.id;
    expect(open).toBeTruthy();
    const settles = (outcome: string) => ({ resolve: [{ id: open, outcome }] });
    const tries: [string, object][] = [
      [
        "the owner says something",
        {
          ...of("comment", note),
          actor: "Owner",
          agent: undefined,
          session: undefined,
          key: undefined,
        },
      ],
      ["an agent on a computer does", { ...of("comment", note), key: undefined }],
      ["part of an answer", { ...of("comment", note), part: crypto.randomUUID() }],
      ["what is only on a computer", { ...of("comment", note), computer: true }],
      ["the project's title", { ...of("comment", note), after: { ...is, title: "Other" } }],
      ["a project that was another", { ...of("comment", note), before: { ...is, title: "Other" } }],
      ["nothing at all", { work: undefined }],
      ["the owner's check", of("verify", note)],
      ["the owner's approval of a plan", of("approve", note)],
      ["a level", { work: { type: "level", level: "delegated" } }],
      ["what has to be done first", { work: { type: "scope", required: false } }],
      ["a date to look again", { work: { type: "snooze", date: "2027-01-01" } }],
      ["taking something back", { work: { type: "undo", answer: 3, takes: [3] } }],
      [
        "a claim for somebody else",
        of(
          "claim",
          {},
          { stage: "Doing", worker: mine, lease: { client: "desk-access/s1", until } },
        ),
      ],
      [
        "a claim by another key",
        of(
          "claim",
          {},
          { stage: "Doing", worker: mine, lease: { client: `${idOf("Other")}/s1`, until } },
        ),
      ],
      ["the end of work that isn't its own to end", of("close", note, { stage: "Done" }, door)],
      [
        "an answer to nobody's question",
        of(
          "close",
          { ...note, unchecked: true, resolve: [{ id: crypto.randomUUID(), outcome: "approved" }] },
          { stage: "Done" },
          door,
        ),
      ],
      [
        "an outcome that a check has not",
        of("close", { ...note, unchecked: true, ...settles("answered") }, { stage: "Done" }, door),
      ],
    ];
    const all = tries.map(([name, fields]) => [name, doubt(adds(fields))]);
    // Some of these can't even be read as an entry, which is as good.
    expect(all.filter(([, why]) => why !== "strange" && why !== "unsound")).toEqual([]);
    expect(all.filter(([, why]) => why === "strange").length).toBeGreaterThan(12);
    // One in the middle is found as well, also where a computer took something back before.
    expect(doubt(adds(of("comment", note)))).toBe("taken");
  });
  test("is a message by that key, and not by the owner", () => {
    const by = { kind: "Agent", name: "Builder", grant: `${idOf("Builder")}/s1`, session: "s1" };
    const line = (who: object) =>
      JSON.stringify([
        crypto.randomUUID(),
        {
          ...{ id: crypto.randomUUID(), revision: 1, at: new Date().toISOString(), by: who },
          ...{ type: "start", kind: "update", subject: "The door", body: "It hangs." },
          ...{ to: null, audience: "project" },
        },
      ]);
    const got = (who: object) => doubt(withThem(good.entries, { messages: [line(who)] }));
    const said = [got(by), got({ kind: "Owner" }), got({ ...by, grant: "desk-access/s1" })];
    expect(said).toEqual(["taken", "strange", "strange"]);
  });
});

test("what was signed for another copy of the project, or for another server, is no part of this one", () => {
  const { at, copy } = good;
  const had = after(from.id, undefined, takes(good).entries);
  const mine: Partial<Here> = {
    ...{ had, from: at, copied: copy },
    chainsAt: ({ revision }) => onTop(nothing, good.entries.slice(0, revision)),
  };
  const [text] = adds({
    work: { type: "comment", note: "Only there", item: item(door) },
  }).entries.slice(-1) as [string];
  const to = onTop(at, [text]);
  const { of } = copy;
  /** The laptop signs it for a copy, and the server says that it stands in one. */
  const got = (signedFor: typeof of, isIn: typeof copy, by: Partial<Got["written"][0]> = {}) => {
    const there = computer({ key: laptop.key, secret: laptop.secret }, signedFor.address);
    const written = [{ ...there.wrote(from.id, at, to, signedFor.id), ...by }];
    return doubt({ copy: isIn, at: to, entries: [text], messages: [], written }, undefined, mine);
  };
  expect(got(of, copy)).toBe("taken");
  const elsewhere = { ...of, address: "https://other.example", id: crypto.randomUUID() };
  const another = { ...of, id: crypto.randomUUID() };
  for (const signedFor of [elsewhere, another])
    for (const isIn of [copy, { ...copy, of: signedFor }, { ...copy, to }])
      expect(got(signedFor, isIn)).toBe("changed");
  expect(got(elsewhere, copy, { of: elsewhere })).toBe("changed");
  expect(got(elsewhere, { ...copy, to }, { of: elsewhere })).toBe("changed");
});

test("another copy takes the place of the one that is here only with a number of its own", () => {
  const { copy } = good;
  const had = after(from.id, undefined, takes(good).entries);
  const texts = good.entries;
  const mine: Partial<Here> = {
    ...{ had, from: good.at, copied: copy },
    chainsAt: ({ revision }) => onTop(nothing, texts.slice(0, revision)),
  };
  const next = (n: number, id = crypto.randomUUID() as string): Got => ({
    ...{ ...good, entries: [], messages: [], written: [] },
    copy: { ...copy, of: { ...copy.of, id, n } },
  });
  const { n, id } = copy.of;
  expect(doubt(next(n, id), undefined, mine)).toBe("taken");
  expect(doubt(next(n), undefined, mine)).toBe("changed");
  expect(doubt(next(n - 1), undefined, mine)).toBe("behind");
});

test("a kind of entry that only a newer Hub has says that this one is too old for it", () => {
  const at = good.entries.length + 1;
  const texts = adds({ work: { type: "teleport", id: door } }).entries;
  const signed = laptop.wrote(from.id, good.at, onTop(nothing, texts));
  const got = (more: object) =>
    withThem(texts, { written: [...good.written, { ...signed, ...more }] });
  expect(doubt(got({}))).toBe("unsound");
  const said = () => takes(got({ format: format + 1 }));
  expect(said).toThrow(expect.objectContaining({ doubt: "newer" }));
  expect(said).toThrow(expect.objectContaining({ about: { revision: at, key: laptop.key } }));
});

test("whatever is changed at random is noticed, or changes nothing", () => {
  let seed = 11;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const whole = takes(good);
  const last = good.written.at(-1)?.to[0] ?? 0;
  let noticed = 0;
  for (let i = 0; i < 400; i++) {
    const entries = [...good.entries];
    const written = good.written.map((one) => ({ ...one }));
    // Up to the last signature nothing can change, and what an honest server gives has nothing more.
    const n = next(last);
    const [does, one] = [next(5), written[next(written.length)]];
    if (does === 0) entries.splice(n, 1);
    else if (does === 1) entries.splice(n, 0, entries[next(entries.length)] ?? "");
    else if (does === 2) {
      const text = entries[n] ?? "";
      const at = next(text.length);
      entries[n] = `${text.slice(0, at)}${"abc019"[next(6)]}${text.slice(at + 1)}`;
    } else if (does === 3 && one) one[next(2) ? "from" : "to"] = [next(9), 0];
    else written.splice(next(written.length), 1);
    const got = withThem(entries, { written });
    if (doubt(got) !== "taken") noticed++;
    else expect(takes(got).entries).toEqual(whole.entries);
  }
  expect(noticed).toBeGreaterThan(300);
});
