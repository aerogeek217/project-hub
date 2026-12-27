import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { AccessStore } from "../apps/server/access";
import { deskWords } from "../apps/server/desk";
import { storageOf } from "../apps/server/node";
import type { Reached, Statement } from "../packages/contracts/sync";
import { markText, nothing, statementText, writtenText } from "../packages/core/synced";
import { countsFrom, trustedBy } from "../packages/core/trust";
import { chained, codeFor, newComputerKey, signedIt, signText } from "../packages/platform/signing";
import { type Computer, computer, onTop } from "./server/fixtures/computer";

/* Check of B106's method at 8914fefd. Each test says what happens today, so it passes today. */
const at = (revision: number, said = 0): Reached => ({
  ...{ revision, said },
  chain: revision ? chained("", `entry ${revision}`) : "",
  saidChain: said ? chained("", `message ${said}`) : "",
});
const says = (kind: Statement["kind"], by: string, about: string, more: Partial<Statement> = {}) =>
  ({ kind, by, about, name: about, at: 1, signature: "", ...more }) as Statement;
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

describe("T1 who counts", () => {
  // Desk let in laptop and tower. Laptop was stolen, and tower removed it. Then laptop's key lets in a stranger.
  const all = [
    says("trusts", "desk", "laptop"),
    says("trusts", "desk", "tower"),
    says("removes", "tower", "laptop", { counts: { shed: at(5) }, vouched: [] }),
    says("trusts", "laptop", "stranger"),
  ];
  test("T1a depends on the order in which the server gives the statements", () => {
    const [good, bad] = [
      [all[0], all[1], all[2], all[3]] as Statement[],
      [all[0], all[3], all[1], all[2]] as Statement[],
    ];
    expect(trustedBy("desk", good).has("stranger")).toBe(false);
    const who = trustedBy("desk", bad);
    expect(who.get("stranger")).toEqual({ name: "stranger" });
    // Without any limit: whatever the stranger signs counts for good, on desk.
    expect(countsFrom(who, "shed", { key: "stranger", to: { revision: 9999, said: 0 } })).toBe(
      true,
    );
  });
  test("T1b how many orders let the stranger in", () => {
    const orders = shuffles(all);
    const lets = orders.filter((one) => trustedBy("desk", one).has("stranger"));
    console.log(`T1b: ${lets.length} of ${orders.length} orders let the stranger in`);
    expect(new Set(orders.map((one) => told("desk", one))).size).toBeGreaterThan(1);
  });
});

test("T1c the order of an honest server lets one in too, since it goes by the letters of the keys", () => {
  // Desk let in laptop and phone, and phone let in tower. The stolen laptop lets in a stranger while it
  // still can. The owner removes laptop on tower, and says that the stranger isn't theirs.
  const all = [
    ...[says("trusts", "1-desk", "2-laptop"), says("trusts", "1-desk", "3-phone")],
    ...[says("trusts", "2-laptop", "stranger"), says("trusts", "3-phone", "4-tower")],
    says("removes", "4-tower", "2-laptop", { counts: { shed: at(5) }, vouched: [] }),
  ];
  // As `Desk.said` reads them: PRIMARY KEY(saidBy,about,kind) WITHOUT ROWID.
  const sorted = [...all].sort((a, b) =>
    a.by + a.about + a.kind < b.by + b.about + b.kind ? -1 : 1,
  );
  const who = trustedBy("1-desk", sorted);
  expect(who.get("2-laptop")?.until).toBeDefined();
  expect(who.get("stranger")).toEqual({ name: "stranger" });
});

test("T2 a removed computer goes on removing others, on a third one", () => {
  const before = [
    says("trusts", "tower", "desk"),
    says("trusts", "desk", "laptop"),
    says("removes", "desk", "laptop", { counts: { shed: at(5) }, vouched: [] }),
  ];
  const wrote = (who: ReturnType<typeof trustedBy>) =>
    countsFrom(who, "shed", { key: "desk", to: { revision: 3, said: 0 } });
  expect(wrote(trustedBy("tower", before))).toBe(true);
  // Weeks later, with the key of the stolen one. Nothing desk ever signed counts on tower any more.
  const later = [...before, says("removes", "laptop", "desk", { at: 999, counts: {} })];
  for (const order of shuffles(later)) expect(wrote(trustedBy("tower", order))).toBe(false);
});

test("T3 up to its last place a removed computer can sign another past", () => {
  const [desk, laptop] = [computer(), computer()];
  const real = ["1", "2", "3", "4", "5"].map((n) => `{"real":${n}}`);
  const end = onTop(nothing, real);
  const removed = {
    ...says("removes", desk.key, laptop.key, { counts: { shed: end }, vouched: [] }),
  };
  const who = trustedBy(desk.key, [says("trusts", desk.key, laptop.key), removed]);
  // After it was removed: another fourth entry, on top of the real third one.
  const third = onTop(nothing, real.slice(0, 3));
  const forged = laptop.adds("shed", third, ['{"forged":4}']);
  expect(signedIt(laptop.key, writtenText("shed", third, forged.to), forged.signature)).toBe(true);
  expect(forged.to.chain).not.toBe(onTop(nothing, real.slice(0, 4)).chain);
  expect(countsFrom(who, "shed", { key: laptop.key, to: forged.to })).toBe(true);
  // Even where the one that was removed has the very revision with another chain.
  const fifth = laptop.adds("shed", third, ['{"forged":4}', '{"forged":5}']);
  expect(fifth.to.revision).toBe(end.revision);
  expect(fifth.to.chain).not.toBe(end.chain);
  expect(countsFrom(who, "shed", { key: laptop.key, to: fifth.to })).toBe(true);
});

test("T4 what two say of one: 'the least' can raise the number of messages", () => {
  const all = [
    says("trusts", "desk", "laptop"),
    says("trusts", "desk", "tower"),
    says("removes", "desk", "laptop", { counts: { shed: at(9, 1) } }),
    says("removes", "tower", "laptop", { counts: { shed: at(3, 5) } }),
  ];
  const until = trustedBy("desk", all).get("laptop")?.until?.shed;
  expect(until).toMatchObject({ revision: 3, said: 5 });
});

describe("T5 the server's list of statements", () => {
  const address = "https://hub.example";
  const open = () => {
    const [desk, laptop] = [computer(), computer()];
    const store = new AccessStore(storageOf(new DatabaseSync(":memory:")), codeFor(desk.key));
    const { computers, desk: board } = store;
    const now = Date.now();
    const sending = { method: "POST", address, path: "/v1/computers" };
    const head = (one: typeof desk) => {
      const part = { key: one.key, time: now, once: "A".repeat(22), digest: "A".repeat(43) };
      const text = [
        "hub-signed-1",
        "POST",
        address,
        sending.path,
        part.key,
        part.time,
        part.once,
        part.digest,
      ];
      return { ...part, signature: signText(one, text.join("\n")) };
    };
    expect(computers.join(head(desk), sending, "Desk", now)).toMatchObject({
      ok: true,
      waiting: false,
    });
    expect(computers.join(head(laptop), sending, "Laptop", now)).toMatchObject({ waiting: true });
    expect(computers.approve(laptop.key, "Laptop", desk.key, now)).toMatchObject({ ok: true });
    return { computers, board, desk, laptop, now };
  };
  test("T5a is full for good after one computer filled it, so nobody can be removed or let in by word", () => {
    const { computers, board, desk, laptop, now } = open();
    // Laptop is stolen, and still joined. About keys that nobody has: that isn't checked.
    let sent = 0;
    for (; ; sent++) {
      const one = laptop.says(address, { kind: "trusts", about: newComputerKey().key, name: "x" });
      if (!board.says(one, laptop.key, address).ok) break;
    }
    console.log(`T5a: ${sent} statements of one computer were taken`);
    expect(computers.remove(laptop.key, desk.key, now)).toEqual({ ok: true });
    const removes = desk.says(address, {
      kind: "removes",
      about: laptop.key,
      name: "Laptop",
      counts: {},
    });
    expect(board.says(removes, desk.key, address)).toMatchObject({
      ...{ ok: false, reason: "many", why: deskWords.many },
    });
    const lets = desk.says(address, { kind: "trusts", about: newComputerKey().key, name: "New" });
    expect(board.says(lets, desk.key, address)).toMatchObject({ ok: false, reason: "many" });
  });
  test("T5c the same on a real store, with keys that sort that way", () => {
    const address = "https://hub.example";
    const keys = Array.from({ length: 4 }, () => computer()).sort((a, b) =>
      a.key < b.key ? -1 : 1,
    );
    const [desk, laptop, phone, tower] = keys as [Computer, Computer, Computer, Computer];
    const stranger = computer();
    const store = new AccessStore(storageOf(new DatabaseSync(":memory:")), codeFor(desk.key));
    const now = Date.now();
    const head = { key: desk.key, time: now, once: "A".repeat(22), digest: "A".repeat(43) };
    const text = [
      "hub-signed-1",
      "POST",
      address,
      "/v1/computers",
      head.key,
      head.time,
      head.once,
      head.digest,
    ];
    const sending = { method: "POST", address, path: "/v1/computers" };
    store.computers.join(
      { ...head, signature: signText(desk, text.join("\n")) },
      sending,
      "Desk",
      now,
    );
    for (const [who, by] of [
      [laptop, desk],
      [phone, desk],
      [tower, phone],
      [stranger, laptop],
    ] as const) {
      expect(store.computers.approve(who.key, "x", by.key, now)).toEqual({ ok: true });
      const word = by.says(address, { kind: "trusts", about: who.key, name: "x" });
      expect(store.desk.says(word, by.key, address)).toEqual({ ok: true });
    }
    const out = tower.says(address, {
      kind: "removes",
      about: laptop.key,
      name: "x",
      counts: {},
      vouched: [],
    });
    expect(store.desk.says(out, tower.key, address)).toEqual({ ok: true });
    const who = trustedBy(desk.key, store.desk.said().statements);
    expect(who.get(laptop.key)?.until).toEqual({});
    expect(who.get(stranger.key)).toEqual({ name: "x" });
  });
  test("T5b a removal that is held back shows nowhere: no mark and no change says how many there are", () => {
    const { board, desk, laptop } = open();
    const trusts = desk.says(address, { kind: "trusts", about: laptop.key, name: "Laptop" });
    const removes = desk.says(address, {
      kind: "removes",
      about: laptop.key,
      name: "Laptop",
      counts: {},
    });
    const projects = { shed: at(5) };
    const mark = desk.marks(address, projects, 1_000);
    expect(board.says(trusts, desk.key, address)).toEqual({ ok: true });
    const before = JSON.stringify(mark);
    expect(board.says(removes, desk.key, address)).toEqual({ ok: true });
    // A mark from after the removal says the same as one from before but for the time.
    expect(JSON.stringify(desk.marks(address, projects, 1_000))).toBe(before);
    expect(markText(address, { key: desk.key, at: 1_000, projects })).not.toContain(laptop.key);
    // So a server that leaves the removal out gives a third computer all that is signed and fits.
    const who = trustedBy(desk.key, [trusts]);
    expect(countsFrom(who, "shed", { key: laptop.key, to: at(6) })).toBe(true);
    // Nor does the word that lets one in say where the projects were, though the contract has room.
    expect(statementText(address, trusts)).toContain("null,null");
  });
});

/** One way out for T1: work out who is in from the start again each time another removal counts. */
function inRounds(me: string, statements: readonly Statement[]) {
  const counts = new Set<Statement>();
  for (;;) {
    const all = new Set([me]);
    for (let more = true; more; ) {
      more = false;
      for (const one of statements) {
        if (one.kind !== "trusts" || !all.has(one.by) || all.has(one.about)) continue;
        const out = [...counts].filter(({ about }) => about === one.by && about !== me);
        if (out.some(({ vouched = [] }) => !vouched.includes(one.about))) continue;
        all.add(one.about);
        more = true;
      }
    }
    const more = statements.filter(
      (one) => one.kind === "removes" && all.has(one.by) && !counts.has(one),
    );
    if (!more.length) return all;
    for (const one of more) counts.add(one);
  }
}
test("T6 made-up statements in every order: today's rule against one that begins again", () => {
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  const names = ["a", "b", "c", "d", "e"] as const;
  const name = () => names[next(names.length)] ?? "a";
  let [differs, other] = [0, 0];
  const sets = 2_000;
  for (let i = 0; i < sets; i++) {
    const all = Array.from({ length: 5 }, () => {
      const kind = next(3) ? ("trusts" as const) : ("removes" as const);
      const vouched = kind === "removes" ? { vouched: next(2) ? [name()] : [], counts: {} } : {};
      return says(kind, name(), name(), vouched);
    }).filter(({ by, about }) => by !== about);
    const orders = shuffles(all);
    if (new Set(orders.map((one) => told("a", one))).size > 1) differs++;
    if (new Set(orders.map((one) => [...inRounds("a", one)].sort().join())).size > 1) other++;
  }
  console.log(
    `T6: of ${sets} sets, ${differs} depend on the order today, and ${other} with rounds`,
  );
  expect(differs).toBeGreaterThan(0);
  expect(other).toBe(0);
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
test("T8 on tower a later removal by the stolen one undoes the removal of nobody, but loses desk", () => {
  const all = [
    ...[
      says("trusts", "tower", "desk"),
      says("trusts", "desk", "laptop"),
      says("trusts", "desk", "phone"),
    ],
    says("removes", "desk", "laptop", { counts: { shed: at(5) }, vouched: [] }),
    says("removes", "laptop", "desk", { counts: {} }),
  ];
  // What desk let in is gone too, since the thief's word names nobody that stays. Or not, by the order.
  const phone = shuffles(all).filter((one) => trustedBy("tower", one).has("phone")).length;
  console.log(`T8: phone still counts on tower in ${phone} of 120 orders`);
});
