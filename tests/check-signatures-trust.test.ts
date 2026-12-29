import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { AccessStore } from "../apps/server/access";
import { settingsChain } from "../apps/server/desk";
import { storageOf } from "../apps/server/node";
import type { Reached, Saying, Statement } from "../packages/contracts/sync";
import { nothing, writtenText } from "../packages/core/synced";
import { distrusted, heard, saidIn, trustedBy, withheld } from "../packages/core/trust";
import {
  chained,
  codeFor,
  hashOf,
  newComputerKey,
  signedIt,
  signText,
} from "../packages/platform/signing";
import { type Computer, computer, hub, onTop, sampleCopy } from "./server/fixtures/computer";

/*
 * What an agent that didn't build the method for signatures found in it (B106, ADR 0098), on whose
 * signature counts. Each test was written for how it was and now says how it is.
 */
const at = (revision: number, said = 0): Reached => ({
  ...{ revision, said },
  chain: revision ? chained("", `entry ${revision}`) : "",
  saidChain: said ? chained("", `message ${said}`) : "",
});
const chainsAt = ({ revision, said }: Pick<Reached, "revision" | "said">) => at(revision, said);
const says = (kind: Statement["kind"], by: string, about: string, more: Partial<Statement> = {}) =>
  ({ kind, by, about, name: about, at: 1, ...more }) as Statement;
const shuffles = <T>(all: readonly T[]): T[][] =>
  all.length < 2
    ? [[...all]]
    : all.flatMap((one, i) =>
        shuffles([...all.slice(0, i), ...all.slice(i + 1)]).map((rest) => [one, ...rest]),
      );
const told = (me: string, all: readonly Statement[]) =>
  JSON.stringify(
    [...trustedBy(me, all)].map(([key, { until }]) => [key, until ?? "always"]).sort(),
  );
const counts = (who: ReturnType<typeof trustedBy>, key: string, revision: number) =>
  distrusted(who, "shed", { key, to: { revision, said: 0 } }, chainsAt) ?? "counts";

describe("T1 a stranger that a stolen computer lets in after it was removed", () => {
  // Desk let in laptop and tower. Laptop was stolen, and tower removed it.
  const all = [
    says("trusts", "desk", "laptop"),
    says("trusts", "desk", "tower"),
    says("removes", "tower", "laptop", { counts: { shed: at(5) } }),
    says("trusts", "laptop", "stranger"),
  ];
  test("T1a, T1b counts in no order in which the server can give it", () => {
    const orders = shuffles(all);
    expect(orders.filter((one) => trustedBy("desk", one).has("stranger"))).toEqual([]);
    expect(new Set(orders.map((one) => told("desk", one))).size).toBe(1);
    expect(counts(trustedBy("desk", all), "stranger", 9999)).toBe("unknown");
  });
  test("T1c nor with keys that sort that way", () => {
    const four = [
      ...[says("trusts", "1-desk", "2-laptop"), says("trusts", "1-desk", "3-phone")],
      ...[says("trusts", "2-laptop", "stranger"), says("trusts", "3-phone", "4-tower")],
      says("removes", "4-tower", "2-laptop", { counts: { shed: at(5) } }),
    ];
    for (const one of shuffles(four)) {
      const who = trustedBy("1-desk", one);
      expect(who.get("2-laptop")?.until).toBeDefined();
      expect(who.has("stranger")).toBe(false);
    }
  });
});

/** What a computer says of the others, as the list with that number. */
const list = (by: string, n: number, ...all: Statement[]): Saying =>
  ({ by, n, at: n, all, signature: "" }) as Saying;
test("T2 a removed computer removes nobody on a computer that knows of it", () => {
  const before = [
    list("tower", 1, says("trusts", "tower", "desk")),
    list("desk", 2, says("trusts", "desk", "laptop"), says("removes", "desk", "laptop")),
    list("laptop", 1),
  ];
  // Weeks later, with the key of the stolen one.
  const later = list("laptop", 2, says("removes", "laptop", "desk", { at: 999 }));
  for (const came of shuffles([...before, later])) {
    const now = saidIn(heard("tower", before, came));
    expect(counts(trustedBy("tower", now), "desk", 3)).toBe("counts");
  }
  // On the one that removed it that needs no memory, since its own word comes first.
  const all = [...before.slice(1), later];
  expect(counts(trustedBy("desk", saidIn(all)), "desk", 3)).toBe("counts");
});

test("T2b of two that removed each other neither counts, whichever is heard first", () => {
  const before = [
    list("tower", 1, says("trusts", "tower", "desk")),
    list("desk", 1, says("trusts", "desk", "laptop"), says("trusts", "desk", "phone")),
  ];
  // A newer list takes the place of the one before, so it no longer says that desk let laptop in.
  const removes = { counts: { shed: at(5) }, counted: true } as const;
  const desk = list(
    "desk",
    2,
    says("removes", "desk", "laptop", removes),
    says("trusts", "desk", "phone"),
  );
  const laptop = list("laptop", 1, says("removes", "laptop", "desk", removes));
  const ends = (...rounds: Saying[][]) => {
    const now = rounds.reduce((known, came) => heard("tower", known, came), before);
    return told("tower", saidIn(now));
  };
  const both = ends([desk, laptop]);
  const who = trustedBy("tower", saidIn(heard("tower", before, [laptop, desk])));
  expect(["desk", "laptop", "phone"].map((key) => counts(who, key, 5))).toEqual([
    ...["counts", "counts", "unknown"],
  ]);
  expect(["desk", "laptop"].map((key) => counts(who, key, 6))).toEqual(["removed", "removed"]);
  expect([ends([laptop, desk]), ends([laptop], [desk]), ends([laptop], [laptop, desk])]).toEqual([
    ...[both, both, both],
  ]);
  // One that knew of the first removal before the other one was said stays with it.
  expect(ends([desk], [laptop])).toBe(ends([desk]));
  // A key that nobody but the server ever spoke of puts nobody out, also once it was removed.
  const { counted: _, ...stranger } = removes;
  const other = list("desk", 2, says("removes", "desk", "laptop", stranger));
  const now = trustedBy("tower", saidIn(heard("tower", before, [other, laptop])));
  expect(counts(now, "desk", 99)).toBe("counts");
});

test("T3 what a removed computer signs of another past doesn't count", () => {
  const [desk, laptop] = [computer(), computer()];
  const real = ["1", "2", "3", "4", "5"].map((n) => `{"real":${n}}`);
  const end = onTop(nothing, real);
  const who = trustedBy(desk.key, [
    says("trusts", desk.key, laptop.key),
    says("removes", desk.key, laptop.key, { counts: { shed: end } }),
  ]);
  const third = onTop(nothing, real.slice(0, 3));
  const forged = ['{"forged":4}', '{"forged":5}'];
  for (const n of [1, 2]) {
    const { to, signature, format } = laptop.adds("shed", third, forged.slice(0, n));
    // The signature is right.
    const text = writtenText({ address: hub, id: sampleCopy, n: 1 }, "shed", third, to, format);
    expect(signedIt(laptop.key, text, signature)).toBe(true);
    // Where the project goes on from there, it isn't the one that laptop was removed from.
    const there = (is: Pick<Reached, "revision">) =>
      is.revision > 3 + n ? undefined : onTop(third, forged.slice(0, is.revision - 3));
    expect(distrusted(who, "shed", { key: laptop.key, to }, there)).toBe(
      n === 1 ? "behind" : "changed",
    );
  }
  const was = (is: Pick<Reached, "revision">) => onTop(nothing, real.slice(0, is.revision));
  expect(distrusted(who, "shed", { key: laptop.key, to: end }, was)).toBeUndefined();
});

test("T4 of what two say of one, the least of each number counts, with its chain", () => {
  const all = [
    says("trusts", "desk", "laptop"),
    says("trusts", "desk", "tower"),
    says("removes", "desk", "laptop", { counts: { shed: at(9, 1) } }),
    says("removes", "tower", "laptop", { counts: { shed: at(3, 5) } }),
  ];
  for (const one of shuffles(all))
    expect(trustedBy("desk", one).get("laptop")?.until).toEqual({ shed: at(3, 1) });
});

describe("T5 what each computer says of the others, on the server", () => {
  /** The first computer of a new server, and a second one that it let in. */
  const open = (one = computer(), other = computer()) => {
    const store = new AccessStore(storageOf(new DatabaseSync(":memory:")), codeFor(one.key));
    const { computers, desk: board } = store;
    const now = Date.now();
    const sending = { method: "POST", address: hub, path: "/v1/computers" };
    const head = (by: Computer) => {
      const part = { key: by.key, time: now, once: "A".repeat(22), digest: "A".repeat(43) };
      const { time, once, digest } = part;
      const text = ["hub-signed-1", "POST", hub, sending.path, by.key, time, once, digest];
      return { ...part, signature: signText(by, text.join("\n")) };
    };
    expect(computers.join(head(one), sending, "Desk", now)).toMatchObject({ waiting: false });
    expect(computers.join(head(other), sending, "Laptop", now)).toMatchObject({ waiting: true });
    expect(computers.approve(other.key, "Laptop", one.key, now)).toMatchObject({ ok: true });
    return { computers, board, desk: one, laptop: other, now };
  };
  test("T5a one computer can't take the room of another, so a removal always gets in", () => {
    const { computers, board, desk, laptop, now } = open();
    // Laptop is stolen, and still joined. It writes as much as it can.
    const of = (n: number) =>
      Array.from({ length: n }, () => ({ kind: "trusts" as const, about: newComputerKey().key }));
    for (const n of [1, 2, 3])
      expect(board.says(laptop.says(hub, n, ...of(1000)), laptop.key, hub)).toEqual({ ok: true });
    expect(board.said().lists.map(({ by, all }) => [by, all.length])).toEqual([[laptop.key, 1000]]);
    const removes = { kind: "removes" as const, about: laptop.key, counts: {} };
    expect(board.says(desk.says(hub, 1, removes), desk.key, hub)).toEqual({ ok: true });
    expect(computers.remove(laptop.key, desk.key, now)).toEqual({ ok: true });
    // From then on it says nothing any more, and what it said stands for others to see.
    const more = laptop.says(hub, 9, { ...removes, about: desk.key });
    expect(board.says(more, laptop.key, hub)).toMatchObject({ ok: false, reason: "removed" });
    const lets = { kind: "trusts" as const, about: newComputerKey().key };
    expect(board.says(desk.says(hub, 2, removes, lets), desk.key, hub)).toEqual({ ok: true });
  });
  test("T5b a removal that is held back shows, since each computer says which list it had last", () => {
    const { board, desk, laptop } = open();
    const trusts = { kind: "trusts" as const, about: laptop.key };
    const first = desk.says(hub, 1, trusts);
    const second = desk.says(hub, 2, trusts, { kind: "removes", about: laptop.key, counts: {} });
    for (const one of [first, second]) expect(board.says(one, desk.key, hub)).toEqual({ ok: true });
    const saying = ({ signature: _, ...one }: Saying) => hashOf(JSON.stringify(one));
    const mark = desk.marks(hub, { shed: at(5) }, 1_000, {
      says: { n: 2, hash: saying(second) },
    });
    // A server that leaves the removal out gives what is signed and fits, and yet it shows.
    const tower = "tower";
    const given = (lists: Saying[]) =>
      withheld(
        { lists, marks: [mark], settings: undefined },
        trustedBy(tower, [says("trusts", tower, desk.key), ...saidIn(lists)]),
        { saying, settings: settingsChain },
      );
    expect(given([first])).toEqual([{ by: desk.key, what: "says" }]);
    expect(given([])).toEqual([{ by: desk.key, what: "says" }]);
    expect(given([second])).toEqual([]);
  });
  test("T5c the stranger stays out on a real store too, with keys that sort that way", () => {
    const keys = Array.from({ length: 4 }, () => computer()).sort((a, b) =>
      a.key < b.key ? -1 : 1,
    );
    const [desk, laptop, phone, tower] = keys as [Computer, Computer, Computer, Computer];
    const stranger = computer();
    const { computers, board, now } = open(desk, laptop);
    const lets = (about: string) => ({ kind: "trusts" as const, about });
    for (const [who, by] of [
      [phone, desk],
      [tower, phone],
      [stranger, laptop],
    ] as const)
      expect(computers.approve(who.key, "x", by.key, now)).toEqual({ ok: true });
    for (const [by, ...all] of [
      [desk, lets(laptop.key), lets(phone.key)],
      [phone, lets(tower.key)],
      [laptop, lets(stranger.key)],
      [tower, { kind: "removes" as const, about: laptop.key, counts: {} }],
    ] as const)
      expect(board.says(by.says(hub, 1, ...all), by.key, hub)).toEqual({ ok: true });
    const who = trustedBy(desk.key, saidIn(board.said().lists));
    expect(who.get(laptop.key)?.until).toEqual({});
    expect([who.has(stranger.key), who.has(tower.key)]).toEqual([false, true]);
  });
});

test("T6 made-up statements say the same in every order, and nobody is in by a removed one", () => {
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const names = ["a", "b", "c", "d", "e"] as const;
  const name = () => names[next(names.length)] ?? "a";
  let [differs, wrong, removed] = [0, 0, 0];
  for (let i = 0; i < 2_000; i++) {
    const all = Array.from({ length: 5 }, () => {
      const kind = next(3) ? ("trusts" as const) : ("removes" as const);
      return says(kind, name(), name(), kind === "removes" ? { counts: {} } : {});
    }).filter(({ by, about }) => by !== about);
    if (new Set(shuffles(all).map((one) => told("a", one))).size > 1) differs++;
    // Whoever is in has somebody that is in, and that let it in.
    const who = trustedBy("a", all);
    for (const [key, { until }] of who) {
      if (until) removed++;
      const by = all.filter(({ kind, about }) => kind === "trusts" && about === key);
      const lets = by.some((one) => !!who.get(one.by) && !who.get(one.by)?.until);
      if (key !== "a" && !until && !lets) wrong++;
    }
  }
  expect([differs, wrong]).toEqual([0, 0]);
  expect(removed).toBeGreaterThan(100);
});
test("T7 two that remove each other are both out in every order, and this one stays in", () => {
  const all = [
    ...[says("trusts", "desk", "laptop"), says("trusts", "desk", "tower")],
    says("removes", "laptop", "tower", { counts: { shed: at(5) } }),
    says("removes", "tower", "laptop", { counts: { shed: at(4) } }),
  ];
  expect(new Set(shuffles(all).map((one) => told("desk", one))).size).toBe(1);
  // Trust that goes in a circle ends, and brings in nobody from outside of it.
  const circle = [
    says("trusts", "desk", "laptop"),
    says("trusts", "laptop", "desk"),
    says("trusts", "x", "y"),
    says("trusts", "y", "x"),
  ];
  for (const one of shuffles(circle))
    expect([...trustedBy("desk", one).keys()].sort()).toEqual(["desk", "laptop"]);
});
test("T8 two that removed each other are out on a third one, until the owner says which it is", () => {
  const all = [
    ...[says("trusts", "tower", "desk"), says("trusts", "desk", "laptop")],
    says("trusts", "desk", "phone"),
    says("removes", "desk", "laptop", { counts: { shed: at(5) } }),
    says("removes", "laptop", "desk", { counts: {} }),
  ];
  // Then what desk let in is out as well.
  const on = (more: Statement[]) =>
    shuffles([...all, ...more]).map((one) => {
      const who = trustedBy("tower", one);
      return ["desk", "laptop", "phone"].map((key) => counts(who, key, 3));
    });
  for (const one of on([])) expect(one).toEqual(["removed", "counts", "unknown"]);
  // Laptop was the stolen one, and the owner says so on this one as well.
  for (const one of on([says("removes", "tower", "laptop", { counts: { shed: at(5) } })]))
    expect(one).toEqual(["counts", "counts", "counts"]);
});
