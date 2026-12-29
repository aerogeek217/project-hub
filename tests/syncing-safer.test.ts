import { describe, expect, test } from "vitest";
import type { Shared } from "../packages/contracts/sync";
import { computerOn, type On, pairs } from "./fixtures/syncDesk";
import {
  adds,
  confirms,
  countsOn,
  forges,
  limit,
  looks,
  losesPut,
  pause,
  removes,
  rounds,
  serverSays,
  setsLimit,
  shows,
  signsSettings,
  three,
  unsent,
} from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * Where nobody can tell what counted before a computer was removed, the safer side holds: a pause
 * and the stricter limit, until the owner says otherwise. Then that's what counts, whoever is on
 * again later. And no computer waits for ever for one that's off.
 */
const ends = ({ pause: { on, off } }: Shared) => ({ pause: { on: [], off: [...off, ...on] } });
const ends9 = (id: string) => (now: Shared) => ({ ...ends(now), ...setsLimit(id, 9)(now) });
const here = (...all: On[]) => all.map(({ own }) => [own.paused, own.returns]);
const each = (all: readonly On[], paused: boolean, returns: Record<string, number>) =>
  all.map(() => [paused, returns]);
const nothing = [[], undefined];
const complaints = (at: On) => [at.desk.trust.withheld(), at.desk.trouble()];

type All = Awaited<ReturnType<typeof three>>;
async function four() {
  const all = await three();
  const { server, desk, laptop, kitchen, id } = all;
  const office = await computerOn(server, "Office");
  await pairs(server, desk, office);
  good(await office.desk.copying.brings(id));
  await rounds(2, desk, laptop, kitchen, office);
  return { ...all, office };
}
/** The owner removes the laptop on the desk while that has no connection. */
async function removesOffline({ desk, laptop }: All, ...stay: On[]) {
  desk.net.down = true;
  const left = stay.map(({ me, name }) => ({ key: me.key, name }));
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
}
/** The removal gets to the server, and the desk is back. */
async function hears({ server, desk, laptop }: All) {
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
  desk.net.down = false;
  await desk.knows();
}
/** The desk lets the agents go on, and that's the last thing that the owner says. */
async function goesOn({ desk, id }: All, ...others: On[]) {
  pause(desk, false);
  limit(desk, id, 8);
  await rounds(2, desk, ...others);
  expect(here(desk)).toEqual([[false, { [id]: 8 }]]);
}

describe("what the owner says after late settings stays, whoever is on again later", () => {
  test("the one that put its own on top of them", async () => {
    const all = await four();
    const { server, desk, laptop, kitchen, office, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen, office);
    office.net.down = true;
    await removesOffline(all, kitchen, office);
    good(await signsSettings(server, laptop, ends9(id)));
    await looks(kitchen);
    await adds(kitchen, "In oil");
    await rounds(1, kitchen);
    kitchen.net.down = true;
    await hears(all);
    await rounds(3, desk);
    expect(here(desk)).toEqual([[true, { [id]: 3 }]]);
    await goesOn(all);
    for (const back of [kitchen, office]) {
      back.net.down = false;
      await rounds(4, back, desk);
      expect(here(back, desk)).toEqual(each([back, desk], false, { [id]: 8 }));
    }
  });

  test("one that never saw them, where they ended nothing", async () => {
    const all = await four();
    const { server, desk, laptop, kitchen, office, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen, office);
    kitchen.net.down = true;
    await removesOffline(all, kitchen, office);
    good(await signsSettings(server, laptop, () => ({})));
    await looks(office);
    await adds(office, "In oil");
    await rounds(1, office);
    office.net.down = true;
    await hears(all);
    await rounds(3, desk);
    await goesOn(all);
    for (const back of [kitchen, office]) {
      back.net.down = false;
      await rounds(4, back, desk);
      expect(here(back, desk)).toEqual(each([back, desk], false, { [id]: 8 }));
    }
  });

  test("something made up from before the removal doesn't change that", async () => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen);
    kitchen.net.down = true;
    const one = { n: 1_000_000, hash: `${"B".repeat(42)}A` };
    const made = { joined: [one], after: [{ ...one, by: laptop.me.key }] };
    good(await signsSettings(server, laptop, () => made));
    await rounds(2, desk);
    await removes(server, desk, laptop, kitchen);
    await rounds(2, desk);
    await goesOn(all);
    for (const name of ["In oil", "In paint"]) {
      await adds(desk, name);
      await rounds(1, desk);
    }
    kitchen.net.down = false;
    await rounds(4, kitchen, desk);
    expect(here(kitchen, desk)).toEqual(each([kitchen, desk], false, { [id]: 8 }));
  });

  test("the server was put back, and the owner sold the laptop", async () => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen);
    const puts = server.keeps("access");
    kitchen.net.down = true;
    for (const name of ["In oil", "In paint", "In glue", "In wax"]) {
      await adds(laptop, name);
      await looks(laptop, desk);
    }
    desk.net.down = true;
    puts();
    server.restart();
    kitchen.net.down = false;
    await adds(kitchen, "Waiting");
    await rounds(1, kitchen);
    kitchen.net.down = true;
    desk.net.down = false;
    await rounds(2, desk, laptop);
    const it = await desk.desk.server();
    if (it && desk.desk.trust.difference()) await desk.desk.trust.chooses(it, "ours");
    await rounds(2, desk, laptop);
    laptop.net.down = true;
    await removes(server, desk, laptop, kitchen);
    await rounds(1, desk);
    await goesOn(all);
    kitchen.net.down = false;
    await rounds(5, kitchen, desk);
    expect(here(kitchen, desk)).toEqual(each([kitchen, desk], false, { [id]: 8 }));
  });
});

describe("several late ones, each taken by the kitchen", () => {
  test.each([2, 3, 4, 7])("%i of them, and the owner had paused there", async (count) => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    await adds(desk, "Waiting");
    await rounds(2, desk, laptop, kitchen);
    await removesOffline(all, kitchen);
    limit(kitchen, id, 3);
    pause(kitchen, true);
    await rounds(1, kitchen);
    for (let i = 0; i < count; i++) {
      good(await signsSettings(server, laptop, i ? () => ({}) : ends9(id)));
      await rounds(1, kitchen);
    }
    expect(here(kitchen)).toEqual([[false, { [id]: 9 }]]);
    await adds(kitchen, "In oil");
    await rounds(1, kitchen);
    await hears(all);
    await rounds(8, desk, kitchen);
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 3 }));
  });

  test("after ordinary days, and the desk is off again at once", async () => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    const [day, three_] = [24 * 60 * 60_000, [desk, laptop, kitchen]];
    limit(desk, id, 9);
    await rounds(1, ...three_);
    for (const name of ["Monday", "Thursday", "Sunday"]) {
      for (const one of three_) one.later(3 * day);
      await adds(desk, name);
      await rounds(1, ...three_);
    }
    limit(desk, id, 3);
    await rounds(1, ...three_);
    pause(desk, true);
    await rounds(2, ...three_);
    await removesOffline(all, kitchen);
    for (let i = 0; i < 4; i++) {
      good(await signsSettings(server, laptop, i ? () => ({}) : ends9(id)));
      await rounds(1, kitchen);
    }
    // The kitchen hears of the removal, and has nothing else of the desk's.
    await hears(all);
    await looks(desk);
    desk.net.down = true;
    expect((await serverSays(kitchen)).key).toBe(laptop.me.key);
    await rounds(6, kitchen);
    expect(here(kitchen)).toEqual([[true, { [id]: 3 }]]);
    desk.net.down = false;
    await rounds(6, desk, kitchen);
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 3 }));
  });
});

test("one that took them itself, and then those of an honest one on top, goes back as well", async () => {
  const all = await four();
  const { server, desk, laptop, kitchen, office, id } = all;
  limit(desk, id, 3);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen, office);
  await removesOffline(all, kitchen, office);
  good(await signsSettings(server, laptop, ends9(id)));
  await looks(kitchen, office);
  await adds(kitchen, "In oil");
  await rounds(1, kitchen);
  await looks(office);
  expect(here(office)).toEqual([[false, { [id]: 9 }]]);
  kitchen.net.down = true;
  await hears(all);
  await losesPut(desk);
  await rounds(6, office);
  expect(countsOn(office, laptop.me.key)).toBe("removed");
  expect(here(office)).toEqual([[true, { [id]: 3 }]]);
});

test("many made-up ones to come after don't hide a late one", async () => {
  const all = await three();
  const { server, desk, laptop, kitchen, id } = all;
  limit(desk, id, 3);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen);
  const hash = `${"A".repeat(42)}A`;
  const after = Array.from({ length: 40 }, (_, i) => ({ n: 1_000_000 + i, hash }));
  const by = laptop.me.key;
  good(await signsSettings(server, laptop, () => ({ after: after.map((it) => ({ ...it, by })) })));
  await rounds(2, desk, kitchen);
  await adds(desk, "In paint");
  await rounds(2, desk, kitchen);
  await removesOffline(all, kitchen);
  good(await signsSettings(server, laptop, ends9(id)));
  await looks(kitchen);
  await adds(kitchen, "In oil");
  await rounds(1, kitchen);
  kitchen.net.down = true;
  await hears(all);
  await rounds(5, desk);
  expect(here(desk)).toEqual([[true, { [id]: 3 }]]);
});

describe("a number alone doesn't say what came before a removal", () => {
  test("after the server was put back, a late one can have a lower one", async () => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen);
    const puts = server.keeps("access");
    kitchen.net.down = true;
    for (const name of ["In glue", "In wax"]) {
      await adds(desk, name);
      await looks(desk);
    }
    await removes(server, desk, laptop, kitchen);
    await rounds(1, desk);
    desk.net.down = true;
    puts();
    server.restart();
    good(await signsSettings(server, laptop, ends9(id)));
    kitchen.net.down = false;
    await rounds(1, kitchen);
    await adds(kitchen, "In oil");
    await rounds(1, kitchen);
    expect(here(kitchen)).toEqual([[false, { [id]: 9 }]]);
    await hears(all);
    await rounds(6, desk, kitchen);
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 3 }));
  });

  /** Only the kitchen has what the owner did last on the laptop, and the server was put back. */
  async function onlyKitchen(does: (laptop: On, id: string) => void) {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 9);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen);
    const puts = server.keeps("access");
    desk.net.down = true;
    does(laptop, id);
    await looks(laptop, kitchen);
    for (const name of ["In oil", "In paint"]) {
      await adds(laptop, name);
      await looks(laptop, kitchen);
    }
    kitchen.net.down = true;
    laptop.net.down = true;
    puts();
    server.restart();
    desk.net.down = false;
    await adds(desk, "Waiting");
    await rounds(1, desk);
    await removes(server, desk, laptop, kitchen);
    await rounds(1, desk);
    kitchen.net.down = false;
    await rounds(5, kitchen, desk);
    return all;
  }
  test("a stricter limit that the owner set on the laptop before it broke stays", async () => {
    const { desk, kitchen, id } = await onlyKitchen((laptop, it) => limit(laptop, it, 2));
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 2 }));
    limit(desk, id, 5);
    await rounds(4, desk, kitchen);
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 5 }));
  });
  test("a pause that they ended there holds, and they only have to end it once more", async () => {
    const { desk, kitchen, id } = await onlyKitchen((laptop) => pause(laptop, false));
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 9 }));
    pause(desk, false);
    await rounds(4, desk, kitchen);
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], false, { [id]: 9 }));
  });
});

describe("a computer that went by late ones is off", () => {
  test.each(["a computer that was off", "a new computer"])("%s can go on", async (which) => {
    const all = await four();
    const { server, desk, laptop, kitchen, office, id } = all;
    await rounds(2, desk, laptop, kitchen, office);
    office.net.down = true;
    await removesOffline(all, kitchen, office);
    good(await signsSettings(server, laptop, setsLimit(id, 5)));
    await rounds(2, kitchen);
    kitchen.net.down = true;
    await hears(all);
    await rounds(3, desk);
    let next = office;
    if (which === "a new computer") {
      next = await computerOn(server, "Tower");
      await pairs(server, desk, next);
      await rounds(2, desk, next);
      good(await next.desk.copying.brings(id));
    } else office.net.down = false;
    await rounds(4, next, desk);
    expect(complaints(next)).toEqual(nothing);
    expect(await shows(next, id)).toEqual(["current", undefined]);
  });

  test("what the owner sets elsewhere waits a few minutes for it, and no longer", async () => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    await rounds(2, desk, laptop, kitchen);
    await removesOffline(all, kitchen);
    good(await signsSettings(server, laptop, setsLimit(id, 5)));
    await rounds(2, kitchen);
    kitchen.net.down = true;
    good(await signsSettings(server, laptop, setsLimit(id, 9)));
    await hears(all);
    limit(desk, id, 2);
    await looks(desk);
    expect((await serverSays(desk)).returns).toEqual({ [id]: 9 });
    desk.later(11 * 60_000);
    await looks(desk, desk);
    expect((await serverSays(desk)).returns).toEqual({ [id]: 2 });
    expect([await unsent(desk), ...complaints(desk)]).toEqual([undefined, ...nothing]);
  });

  test("and what the owner did on that one isn't lost", async () => {
    const all = await three();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    await rounds(2, desk, laptop, kitchen);
    await removesOffline(all, kitchen);
    await adds(kitchen, "In oil");
    pause(kitchen, true);
    await rounds(2, kitchen);
    kitchen.net.down = true;
    good(await signsSettings(server, laptop, ends9(id)));
    await hears(all);
    await adds(desk, "In paint");
    await rounds(4, desk);
    kitchen.net.down = false;
    await rounds(6, kitchen, desk);
    expect(here(desk, kitchen)).toEqual(each([desk, kitchen], true, { [id]: 3 }));
    // The lists are different ones now, so Hub asks there, and nothing is gone until the owner says.
    const names = (at: On) => at.store.preferences().statuses.map(({ name }) => name);
    expect(names(kitchen)).toContain("In oil");
    expect(kitchen.desk.trust.difference()?.why).toBe("apart");
    const it = await kitchen.desk.server();
    if (it) await kitchen.desk.trust.chooses(it, "ours");
    await rounds(3, kitchen, desk);
    expect([names(desk).includes("In oil"), ...here(desk)]).toEqual([true, [true, { [id]: 3 }]]);
  });
});

test("two that removed each other, where an old one was removed long before", async () => {
  const { server, desk, laptop, kitchen, id } = await three();
  await confirms(kitchen, laptop);
  await confirms(laptop, kitchen);
  const tablet = await computerOn(server, "Tablet");
  await pairs(server, desk, tablet);
  limit(desk, id, 7);
  await rounds(2, desk, laptop, kitchen, tablet);
  await removes(server, kitchen, tablet, desk);
  for (const one of [desk, laptop, kitchen]) await one.knows();
  for (const to of [9, 3]) {
    limit(desk, id, to);
    await rounds(2, desk, laptop, kitchen);
  }
  expect(kitchen.own.returns).toEqual({ [id]: 3 });
  kitchen.net.down = true;
  const said = await (await laptop.desk.server())?.said();
  if (!said || "reason" in said) throw Error("No list");
  const its = said.lists.find(({ by }) => by === laptop.me.key)?.all ?? [];
  const removal = { kind: "removes" as const, about: desk.me.key, name: "Desk", at: Date.now() };
  const others = its.filter(({ about }) => about !== desk.me.key);
  await forges(server, laptop, [...others, { ...removal, counted: true }]);
  await removesOffline({ server, desk, laptop, kitchen, id } as All, kitchen);
  desk.net.down = false;
  await rounds(1, desk);
  kitchen.net.down = false;
  await rounds(6, kitchen, desk);
  expect(kitchen.own.returns).toEqual({ [id]: 3 });
});
