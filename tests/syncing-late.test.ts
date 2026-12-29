import { beforeEach, describe, expect, test } from "vitest";
import type { Said, Shared } from "../packages/contracts/sync";
import { newComputerKey } from "../packages/platform/signing";
import { computerOn, type On, pairs } from "./fixtures/syncDesk";
import {
  adds,
  forges,
  limit,
  looks,
  losesPut,
  pause,
  removes,
  rounds,
  serverSays,
  setsLimit,
  signsSettings,
  theirs,
  three,
} from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * The owner removed a computer, and another one took its settings before it heard of that. So those
 * were signed too late, and nothing of them may stay: what counted before does again, with what the
 * owner changed since. That holds whatever is in them, however many computers signed after each
 * other, and whoever of the owner's computers is on.
 */
const lets = (one: { me: { key: string }; name: string }): Said => ({
  ...{ kind: "trusts", about: one.me.key, name: one.name, at: Date.now() },
});
const ends = ({ pause: { on, off } }: Shared) => ({ pause: { on: [], off: [...off, ...on] } });
const names = (at: On) => at.store.preferences().statuses.map(({ name }) => name);
const ends9 = (id: string) => (now: Shared) => ({ ...ends(now), ...setsLimit(id, 9)(now) });

let all: Awaited<ReturnType<typeof three>>;
beforeEach(async () => {
  all = await three();
});
/** The owner removes the laptop on the desk, and it signs before the kitchen can hear of it. */
type Way = "the desk had no connection" | "the server was put back";
async function removesFirst(way: Way) {
  const { server, desk, laptop, kitchen } = all;
  if (way === "the desk had no connection") {
    desk.net.down = true;
    const left = [{ key: kitchen.me.key, name: "Kitchen" }];
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
    return;
  }
  const puts = server.keeps("access");
  kitchen.net.down = true;
  await removes(server, desk, laptop, kitchen);
  await rounds(1, desk);
  puts();
  server.restart();
  kitchen.net.down = false;
}
/** The removal gets to the server, and the desk is back. */
async function hears(...gone: On[]) {
  const { server, desk, laptop } = all;
  for (const { me } of [laptop, ...gone])
    good(await server.signed("POST", "/v1/computers/remove", { key: me.key }, desk.me));
  desk.net.down = false;
  await desk.knows();
}
const ways: Way[] = ["the desk had no connection", "the server was put back"];
const both = () => [all.desk, all.kitchen];

describe("what is in them doesn't matter", () => {
  /** What else is in them, so that the kitchen signs its own on top without the owner. */
  const pauseId = "6f1d2f0e-6c0b-4d0e-9a39-0d6b8f1f0c11";
  const more: Record<string, (id: string, now: Shared) => Partial<Shared>> = {
    "nothing else": () => ({}),
    "the same change twice": (id, { returns }) => ({
      returns: { [id]: { on: returns?.[id]?.on ?? [], off: ["abcdefgh", "abcdefgh"] } },
    }),
    "no limit": () => ({ returns: {} }),
    "a pause that is on and over": (_, { pause: { on, off } }) => ({
      pause: { on: [pauseId], off: [...off, ...on, pauseId] },
    }),
    "a status less": (_, { lists }) => ({
      lists: { ...lists, statuses: lists.statuses.slice(1) },
    }),
  };
  test.each(ways.flatMap((way) => Object.keys(more).map((what) => [way, what] as const)))(
    "%s, and they end a pause with %s",
    async (way, what) => {
      const { server, desk, laptop, kitchen, id } = all;
      limit(desk, id, 3);
      pause(desk, true);
      await rounds(1, desk, laptop, kitchen);
      const had = names(desk);
      await removesFirst(way);
      good(
        await signsSettings(server, laptop, (now) => ({ ...ends(now), ...more[what]?.(id, now) })),
      );
      await looks(kitchen);
      await hears();
      await rounds(6, desk, kitchen);
      expect(both().map(({ own }) => own.paused)).toEqual([true, true]);
      expect(both().map(({ own }) => own.returns)).toEqual([{ [id]: 3 }, { [id]: 3 }]);
      expect(both().map(names)).toEqual([had, had]);
      expect((await serverSays(desk)).paused).toBe(true);
    },
  );

  test.each(ways)(
    "%s, and a limit is stricter: it stays until the owner takes it out",
    async (way) => {
      const { server, desk, laptop, kitchen, id } = all;
      await rounds(1, desk, kitchen);
      await removesFirst(way);
      good(await signsSettings(server, laptop, setsLimit(id, 1)));
      await looks(kitchen);
      expect(kitchen.own.returns).toEqual({ [id]: 1 });
      good(await signsSettings(server, laptop, () => ({ returns: {} })));
      await looks(kitchen);
      await hears();
      await rounds(4, desk, kitchen);
      const each = async () => [...both().map(({ own }) => own), await serverSays(desk)];
      const there = async () => (await each()).map(({ returns }) => returns);
      expect(await there()).toEqual([{ [id]: 1 }, { [id]: 1 }, { [id]: 1 }]);
      limit(desk, id, null);
      await rounds(4, desk, kitchen);
      expect(await there()).toEqual([{}, {}, {}]);
    },
  );

  test("limits for projects that nobody has don't stay either", async () => {
    const { server, desk, laptop, kitchen } = all;
    await removesFirst("the desk had no connection");
    const made = Array.from({ length: 200 }, () => crypto.randomUUID());
    const one = { on: [{ id: "abcdefgh", to: 1 }], off: [] };
    const returns = Object.fromEntries(made.map((id) => [id, one]));
    good(await signsSettings(server, laptop, () => ({ returns })));
    await looks(kitchen);
    good(await signsSettings(server, laptop, () => ({ returns: {} })));
    await looks(kitchen);
    await hears();
    await rounds(4, desk, kitchen);
    expect(both().map(({ own }) => own.returns)).toEqual([{}, {}]);
  });
});

describe("two computers that were removed signed after each other", () => {
  test.each(ways)("%s, and a limit goes back to the owner's", async (way) => {
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    await looks(desk, laptop, kitchen);
    const one = await theirs(server, laptop);
    await forges(server, laptop, [lets(desk), lets(one)]);
    await rounds(1, desk, kitchen);
    await removesFirst(way);
    good(await signsSettings(server, laptop, setsLimit(id, 9)));
    await looks(kitchen);
    good(await signsSettings(server, one, () => ({})));
    await looks(kitchen);
    expect(kitchen.own.returns).toEqual({ [id]: 9 });
    await hears(one);
    await rounds(4, desk, kitchen);
    expect(both().map(({ own }) => own.returns)).toEqual([{ [id]: 3 }, { [id]: 3 }]);
  });

  test("a pause counts again that only the kitchen knew of", async () => {
    const { server, desk, laptop, kitchen } = all;
    const one = await theirs(server, laptop);
    await forges(server, laptop, [lets(desk), lets(one)]);
    await looks(desk, kitchen);
    await removesFirst("the desk had no connection");
    pause(kitchen, true);
    await looks(kitchen);
    good(await signsSettings(server, laptop, ends));
    await looks(kitchen);
    good(await signsSettings(server, one, () => ({})));
    await looks(kitchen);
    expect(kitchen.own.paused).toBe(false);
    await hears(one);
    await rounds(4, desk, kitchen);
    expect(both().map(({ own }) => own.paused)).toEqual([true, true]);
  });
});

describe("one of the owner's computers is off afterwards", () => {
  test.each(ways)("%s, and the desk goes on while the kitchen is off", async (way) => {
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen);
    await removesFirst(way);
    good(await signsSettings(server, laptop, ends9(id)));
    // It took them, and said so to the others.
    await rounds(2, kitchen);
    kitchen.net.down = true;
    await hears();
    await rounds(4, desk);
    const says = async () => {
      const { paused, returns } = await serverSays(desk);
      return { paused, returns, trouble: desk.desk.trouble() };
    };
    expect(await says()).toEqual({ paused: true, returns: { [id]: 3 }, trouble: undefined });
    limit(desk, id, 2);
    await rounds(2, desk);
    expect(await says()).toEqual({ paused: true, returns: { [id]: 2 }, trouble: undefined });
    kitchen.net.down = false;
    await rounds(4, kitchen, desk);
    expect(both().map(({ own }) => [own.paused, own.returns])).toEqual([
      ...[
        [true, { [id]: 2 }],
        [true, { [id]: 2 }],
      ],
    ]);
  });
  /** The desk told the server of the removal, and lost the connection before it gave the settings. */
  async function onlyTheKitchen() {
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 3);
    await rounds(2, desk, laptop, kitchen);
    await removesFirst("the desk had no connection");
    good(await signsSettings(server, laptop, setsLimit(id, 9)));
    await rounds(2, kitchen);
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
    desk.net.down = false;
    await losesPut(desk);
    await rounds(2, kitchen);
    expect(kitchen.own.returns).toEqual({ [id]: 3 });
  }
  test("and what the owner changes on the kitchen gets to the server", async () => {
    await onlyTheKitchen();
    const { kitchen, id } = all;
    pause(kitchen, true);
    limit(kitchen, id, 2);
    await rounds(4, kitchen);
    const { paused, returns } = await serverSays(kitchen);
    expect({ paused, returns }).toEqual({ paused: true, returns: { [id]: 2 } });
  });

  test("and nothing of them counts again once the owner removes the desk as well", async () => {
    await onlyTheKitchen();
    const { server, desk, kitchen, id } = all;
    await removes(server, kitchen, desk, kitchen);
    await kitchen.knows();
    await rounds(4, kitchen);
    expect([kitchen.own.returns, (await serverSays(kitchen)).returns]).toEqual([
      ...[{ [id]: 3 }, { [id]: 3 }],
    ]);
  });
});

test.each(ways)("%s, and the kitchen puts its own on top before it hears of it", async (way) => {
  const { server, desk, laptop, kitchen, id } = all;
  limit(desk, id, 3);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen);
  await removesFirst(way);
  good(await signsSettings(server, laptop, ends9(id)));
  desk.net.down = true;
  await looks(kitchen);
  await adds(kitchen, "In oil");
  await rounds(1, kitchen);
  expect((await serverSays(kitchen)).key).toBe(kitchen.me.key);
  kitchen.net.down = true;
  await hears();
  // The desk sees that the kitchen's came after some that don't count, whatever the kitchen meant.
  await rounds(2, desk);
  expect([desk.own.paused, desk.own.returns]).toEqual([true, { [id]: 3 }]);
  const { paused, returns } = await serverSays(desk);
  expect({ paused, returns }).toEqual({ paused: true, returns: { [id]: 3 } });
  kitchen.net.down = false;
  await rounds(4, kitchen, desk);
  expect(both().map(({ own }) => [own.paused, own.returns])).toEqual([
    ...[
      [true, { [id]: 3 }],
      [true, { [id]: 3 }],
    ],
  ]);
  expect(both().map((it) => names(it).includes("In oil"))).toEqual([true, true]);
});

test("two of the owner's computers put theirs on top one after the other, and it still ends nothing", async () => {
  const { server, desk, laptop, kitchen, id } = all;
  const garage = await computerOn(server, "Garage");
  await pairs(server, desk, garage);
  await rounds(1, desk, laptop, kitchen, garage);
  good(await garage.desk.copying.brings(id));
  await rounds(1, desk, laptop, kitchen, garage);
  desk.net.down = true;
  const left = [kitchen, garage].map(({ me, name }) => ({ key: me.key, name }));
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
  // Only these two know of them, so the desk can't notice that they went.
  pause(kitchen, true);
  limit(kitchen, id, 3);
  await looks(kitchen, garage);
  good(await signsSettings(server, laptop, ends9(id)));
  for (const [i, it] of [kitchen, garage].entries()) {
    await looks(it);
    await adds(it, `In oil ${i}`);
    await looks(it);
    expect((await serverSays(it)).key).toBe(it.me.key);
  }
  await looks(kitchen);
  expect([kitchen.own.paused, garage.own.returns]).toEqual([false, { [id]: 9 }]);
  await hears();
  await rounds(5, desk, kitchen, garage);
  const here = () => [desk, kitchen, garage].map(({ own }) => [own.paused, own.returns[id]]);
  const each = (paused: boolean, to: number) => here().map(() => [paused, to]);
  expect(here()).toEqual(each(true, 3));
  // What the owner says after that holds, and isn't asked about again.
  pause(garage, false);
  limit(garage, id, 8);
  await rounds(6, garage, desk, kitchen);
  expect(here()).toEqual(each(false, 8));
});

describe("what the owner changed on the kitchen stays", () => {
  test.each([
    ["with it in them", () => ({})],
    [
      "without it",
      ({ lists }: Shared) => ({
        lists: { ...lists, statuses: lists.statuses.filter(({ name }) => name !== "In oil") },
      }),
    ],
  ])("a status that they signed on top of, %s", async (_, make) => {
    const { server, desk, laptop, kitchen } = all;
    await removesFirst("the desk had no connection");
    await adds(desk, "In paint");
    await adds(kitchen, "In oil");
    await rounds(1, kitchen);
    good(await signsSettings(server, laptop, make));
    await rounds(1, kitchen);
    await hears();
    await rounds(4, desk, kitchen);
    // Nobody can tell which lists are newer, so either both have it or Hub asks.
    const asks = both().some(({ desk: { trust } }) => trust.difference());
    expect(asks || both().every((it) => names(it).includes("In oil"))).toBe(true);
    expect(names(kitchen)).toContain("In oil");
  });
});

test("a computer can still get a project that five hundred made-up ones get", async () => {
  const { server, laptop, kitchen, id } = all;
  const to = Array.from({ length: 500 }, () => newComputerKey().key);
  const copies = { [id]: { on: [{ id: "abcdefgh", to }], off: [] } };
  good(await signsSettings(server, laptop, () => ({ copies })));
  await looks(kitchen);
  const had = kitchen.desk.trust.copiesOf(id) ?? [];
  expect(had).toHaveLength(500);
  kitchen.desk.wants({ copies: { [id]: [...had, kitchen.me.key] } });
  const now = kitchen.desk.trust.copiesOf(id) ?? [];
  expect([now.length, now.includes(kitchen.me.key)]).toEqual([500, true]);
});
