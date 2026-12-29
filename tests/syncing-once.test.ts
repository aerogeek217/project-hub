import { describe, expect, test } from "vitest";
import type { Shared } from "../packages/contracts/sync";
import { unsentNote } from "../packages/core/cloudSays";
import { computerOn, type On, pairs } from "./fixtures/syncDesk";
import {
  adds,
  comment,
  forges,
  limit,
  looks,
  losesPut,
  pause,
  rounds,
  serverSays,
  setsLimit,
  signsSettings,
  theirs,
  three,
} from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * Another computer put its settings on top of some that a removed one signed too late. What those
 * changed nobody can tell. So the agents wait once until the owner lets them go on, whatever it was,
 * and what the owner says then counts on every computer (ADR 0098).
 */
const ends = ({ pause: { on, off } }: Shared) => ({ pause: { on: [], off: [...off, ...on] } });
const nothing = () => ({});
const here = (...all: On[]) => all.map(({ own }) => [own.paused, own.returns]);
const each = (all: readonly On[], paused: boolean, returns: Record<string, number>) =>
  all.map(() => [paused, returns]);
const day = 24 * 60 * 60_000;

type All = Awaited<ReturnType<typeof four>>;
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
async function removesOffline({ desk, laptop, kitchen, office }: All, ...more: On[]) {
  desk.net.down = true;
  const left = [kitchen, office, ...more].map(({ me, name }) => ({ key: me.key, name }));
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
}
/** They remove it as usual, and then the server is put back to its backup from before that. */
async function removedThenPutBack(all: All) {
  const { server, desk, laptop, kitchen, office } = all;
  const puts = server.keeps("access");
  for (const one of [laptop, kitchen, office]) one.net.down = true;
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
  await removesOffline(all);
  desk.net.down = false;
  await rounds(1, desk);
  desk.net.down = true;
  puts();
  server.restart();
  for (const one of [laptop, kitchen, office]) one.net.down = false;
}
async function deskIsBack({ server, desk, laptop }: Pick<All, "server" | "desk" | "laptop">) {
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
  desk.net.down = false;
  await desk.knows();
}
/** A computer goes by what the laptop signed, and puts its own on top. */
async function putsOnTop(at: On, name = "In oil") {
  await rounds(1, at);
  await adds(at, name);
  await rounds(1, at);
}

describe("whatever late settings say, the agents wait and the stricter limit holds", () => {
  const ways: [string, (id: string, now: Shared) => Partial<Shared>][] = [
    ["they end the pause", (_, now) => ends(now)],
    ["they leave the pause out", (_, { pause: { off } }) => ({ pause: { on: [], off } })],
    [
      "they have another limit under the same ID",
      (id, { returns }) => ({
        returns: { [id]: { on: [{ id: returns?.[id]?.on[0]?.id ?? "", to: 9 }], off: [] } },
      }),
    ],
    ["they leave the limit out", () => ({ returns: {} })],
    [
      "they have another limit that knows of no other",
      (id) => ({ returns: { [id]: { on: [{ id: "abcdefgh", to: 9 }], off: [] } } }),
    ],
  ];
  test.each(ways)("%s", async (_, make) => {
    const all = await four();
    const { server, desk, laptop, kitchen, office, id } = all;
    limit(desk, id, 3);
    pause(desk, true);
    await rounds(2, desk, laptop, kitchen, office);
    office.net.down = true;
    await removesOffline(all);
    good(await signsSettings(server, laptop, (now) => make(id, now)));
    await putsOnTop(kitchen);
    kitchen.net.down = true;
    await deskIsBack(all);
    await rounds(3, desk);
    expect(here(desk)).toEqual([[true, { [id]: 3 }]]);
    office.net.down = false;
    await rounds(4, office, desk);
    kitchen.net.down = false;
    await rounds(4, kitchen, office, desk);
    const others = [kitchen, office, desk];
    expect(here(...others)).toEqual(each(others, true, { [id]: 3 }));
  });

  test("also after the server was put back, and with the laptop's Hub as it is", async () => {
    const all = await four();
    const { desk, laptop, kitchen, office, id } = all;
    limit(desk, id, 7);
    await rounds(2, desk, laptop, kitchen, office);
    await removedThenPutBack(all);
    limit(office, id, 4);
    await rounds(1, office, laptop);
    limit(laptop, id, 9);
    await rounds(1, laptop);
    await putsOnTop(kitchen);
    await deskIsBack(all);
    await rounds(5, desk, office, kitchen);
    const others = [desk, office, kitchen];
    expect(here(...others)).toEqual(each(others, true, { [id]: 4 }));
  });

  test("where two computers knew of different limits, the stricter one holds", async () => {
    const all = await four();
    const { desk, laptop, kitchen, office, id } = all;
    limit(desk, id, 7);
    await rounds(2, desk, laptop, kitchen, office);
    await removedThenPutBack(all);
    limit(office, id, 4);
    await rounds(1, office, laptop);
    limit(laptop, id, 9);
    await rounds(1, laptop);
    await putsOnTop(kitchen);
    await rounds(1, office);
    for (const one of [kitchen, office]) one.net.down = true;
    await deskIsBack(all);
    await rounds(2, desk);
    for (const one of [office, kitchen]) {
      one.net.down = false;
      await rounds(4, one, desk);
    }
    const others = [office, kitchen, desk];
    expect(here(...others)).toEqual(each(others, true, { [id]: 4 }));
  });

  test("of two removed computers, each of which signed in another version", async () => {
    const all = await four();
    const { server, desk, laptop, kitchen, office, id } = all;
    const tablet = await theirs(server, laptop, "Tablet");
    const lets = ({ me, name }: On) => ({ about: me.key, name, at: Date.now() });
    const trusts = [desk, tablet].map((one) => ({ kind: "trusts" as const, ...lets(one) }));
    await forges(server, laptop, trusts);
    limit(desk, id, 3);
    await rounds(3, desk, laptop, kitchen, office);
    const base = server.keeps("access");
    await removesOffline(all);
    const left = [kitchen, office].map(({ me, name }) => ({ key: me.key, name }));
    await desk.desk.trusts.removes(tablet.me.key, "Tablet", left);
    good(await signsSettings(server, tablet, setsLimit(id, 9)));
    await putsOnTop(kitchen);
    kitchen.net.down = true;
    base();
    server.restart();
    good(await signsSettings(server, laptop, nothing));
    await putsOnTop(office, "In wax");
    office.net.down = true;
    await deskIsBack(all);
    await rounds(3, desk);
    expect(here(desk)).toEqual([[true, { [id]: 3 }]]);
    kitchen.net.down = false;
    await rounds(3, kitchen);
    await rounds(3, desk);
    expect(here(desk)).toEqual([[true, { [id]: 3 }]]);
  });

  test.each([false, true])(
    "they stay named in what comes after (passed over: %s)",
    async (isOver) => {
      const all = await four();
      const { server, desk, laptop, kitchen, office, id } = all;
      const garage = await computerOn(server, "Garage");
      await pairs(server, desk, garage);
      good(await garage.desk.copying.brings(id));
      await rounds(2, desk, laptop, kitchen, office, garage);
      await removesOffline(all, garage);
      kitchen.net.down = true;
      pause(garage, true);
      limit(garage, id, 3);
      await rounds(1, garage);
      garage.net.down = true;
      good(
        await signsSettings(server, laptop, (now) => ({ ...ends(now), ...setsLimit(id, 9)(now) })),
      );
      await putsOnTop(office);
      office.net.down = true;
      desk.net.down = false;
      await rounds(1, desk);
      if (isOver) {
        await adds(desk, "In paint");
        await rounds(1, desk);
        good(await signsSettings(server, laptop, nothing));
        await adds(kitchen, "In wax");
        kitchen.net.down = false;
        await rounds(1, kitchen);
      }
      await deskIsBack(all);
      await rounds(3, desk);
      garage.net.down = false;
      await rounds(4, garage, desk);
      expect(here(garage, desk)).toEqual(each([garage, desk], true, { [id]: 3 }));
    },
  );

  test("where it's too long ago to know what counted before, the owner is asked as well", async () => {
    const all = await four();
    const { server, desk, laptop, kitchen, id } = all;
    limit(desk, id, 9);
    await rounds(2, desk, laptop, kitchen);
    await removedThenPutBack(all);
    limit(kitchen, id, 3);
    pause(kitchen, true);
    await rounds(1, kitchen);
    good(
      await signsSettings(server, laptop, (now) => ({ ...ends(now), ...setsLimit(id, 9)(now) })),
    );
    await rounds(1, kitchen);
    for (let i = 0; i < 3; i++) {
      for (const one of [desk, laptop, kitchen]) one.later(3 * day);
      good(await signsSettings(server, laptop, nothing));
      await rounds(1, kitchen);
    }
    expect(kitchen.own.paused).toBe(false);
    await deskIsBack(all);
    await rounds(6, desk, kitchen);
    expect([desk.own.paused, kitchen.own.paused]).toEqual([true, true]);
  });
});

describe("what the owner says then counts, whoever is on again later", () => {
  test.each(["a pause that was over", "a limit that was taken out", "a limit that was set again"])(
    "%s doesn't come back",
    async (what) => {
      const all = await four();
      const { laptop, desk, kitchen, office, id } = all;
      limit(desk, id, 2);
      pause(desk, true);
      await rounds(2, desk, laptop, kitchen, office);
      office.net.down = true;
      pause(desk, false);
      if (what === "a limit that was taken out") limit(desk, id, null);
      if (what === "a limit that was set again") limit(desk, id, 6);
      await rounds(2, desk, laptop, kitchen);
      const { returns } = desk.own;
      await removesOffline(all);
      // The laptop is an honest one here: the owner only added a status on it.
      await adds(laptop, "In wax");
      await rounds(1, laptop);
      await putsOnTop(kitchen);
      kitchen.net.down = true;
      await deskIsBack(all);
      await rounds(3, desk);
      expect(here(desk)).toEqual([[true, returns]]);
      pause(desk, false);
      await rounds(2, desk);
      for (const back of [office, kitchen]) {
        back.net.down = false;
        await rounds(4, back, desk);
        expect(here(back, desk)).toEqual(each([back, desk], false, returns));
      }
    },
  );

  test("a pause and a limit that they had set on top of the late ones", async () => {
    const all = await four();
    const { desk, laptop, kitchen, office, id } = all;
    await removedThenPutBack(all);
    await adds(laptop, "In wax");
    await rounds(1, laptop, kitchen);
    pause(kitchen, true);
    limit(kitchen, id, 4);
    await rounds(1, kitchen);
    for (const one of [kitchen, office]) one.net.down = true;
    await deskIsBack(all);
    await rounds(3, desk);
    expect(here(desk)).toEqual([[true, { [id]: 4 }]]);
    limit(desk, id, 8);
    pause(desk, false);
    await rounds(3, desk);
    for (const back of [kitchen, office]) {
      back.net.down = false;
      await rounds(4, back, desk);
      expect(here(back, desk)).toEqual(each([back, desk], false, { [id]: 8 }));
    }
  });

  test("a limit that they set before they let the agents go on", async () => {
    const all = await four();
    const { server, desk, laptop, kitchen, office, id } = all;
    limit(desk, id, 3);
    await rounds(2, desk, laptop, kitchen, office);
    office.net.down = true;
    await removesOffline(all);
    good(await signsSettings(server, laptop, setsLimit(id, 9)));
    await putsOnTop(kitchen);
    kitchen.net.down = true;
    await deskIsBack(all);
    await rounds(3, desk);
    limit(desk, id, 8);
    await rounds(2, desk);
    office.net.down = false;
    await rounds(3, office, desk);
    expect(here(office, desk)).toEqual(each([office, desk], true, { [id]: 8 }));
  });

  test("also after hundreds of other pauses", async () => {
    const all = await four();
    const { server, desk, laptop, kitchen, office } = all;
    office.net.down = true;
    await removesOffline(all);
    good(await signsSettings(server, laptop, nothing));
    await putsOnTop(kitchen);
    await deskIsBack(all);
    await rounds(3, desk);
    pause(desk, false);
    await looks(desk);
    for (let i = 0; i < 210; i++) {
      pause(desk, true);
      pause(desk, false);
    }
    await rounds(2, desk, kitchen);
    office.net.down = false;
    await rounds(3, office, desk, kitchen);
    const others = [desk, kitchen, office];
    expect(here(...others)).toEqual(each(others, false, {}));
  });
});

test("Hub says why the agents wait, until the owner lets them go on", async () => {
  const all = await four();
  const { server, desk, laptop, kitchen } = all;
  await removesOffline(all);
  good(await signsSettings(server, laptop, nothing));
  await putsOnTop(kitchen);
  await deskIsBack(all);
  await rounds(3, desk, kitchen);
  const held = [desk, kitchen].map((at) => at.desk.trust.heldBy());
  expect([held, desk.own.paused]).toEqual([["Laptop", "Laptop"], true]);
  const status = { projects: [], others: [], differs: false, out: false };
  expect(unsentNote({ ...status, held: "Laptop" })).toContain("“Laptop”");
  expect(unsentNote(status)).toBeUndefined();
  pause(desk, false);
  await rounds(2, desk, kitchen);
  expect([desk, kitchen].map((at) => at.desk.trust.heldBy())).toEqual([undefined, undefined]);
  // A pause of the owner's has nothing to do with that.
  pause(kitchen, true);
  await rounds(1, kitchen, desk);
  expect([desk.own.paused, desk.desk.trust.heldBy()]).toEqual([true, undefined]);
});

test("limits of many projects that a removed computer made up come to an end", async () => {
  const all = await four();
  const { server, desk, laptop, kitchen } = all;
  const made = Array.from({ length: 250 }, (_, i) => [
    crypto.randomUUID(),
    { on: [{ id: `abcd${1000 + i}`, to: 1 }], off: [] },
  ]);
  good(await signsSettings(server, laptop, () => ({ returns: Object.fromEntries(made) })));
  await rounds(2, desk, kitchen);
  await removedThenPutBack(all);
  good(await signsSettings(server, laptop, nothing));
  await putsOnTop(kitchen);
  await deskIsBack(all);
  await rounds(6, desk, kitchen);
  pause(desk, false);
  await rounds(4, desk, kitchen);
  const { n } = await serverSays(desk);
  await rounds(3, desk, kitchen);
  expect([(await serverSays(desk)).n, desk.own.paused, kitchen.own.paused]).toEqual([
    n,
    false,
    false,
  ]);
});

describe("what the owner did on a computer before they removed it", () => {
  test.each([0, 2])(
    "counts, also after the server was put back (%i more changes)",
    async (more) => {
      const all = await four();
      const { server, desk, laptop, kitchen, office, id } = all;
      limit(desk, id, 3);
      pause(desk, true);
      await rounds(2, desk, laptop, kitchen, office);
      const puts = server.keeps("access");
      office.net.down = true;
      pause(laptop, false);
      limit(laptop, id, 9);
      await rounds(1, laptop, kitchen, desk);
      kitchen.net.down = true;
      for (let i = 0; i < more; i++) {
        await adds(laptop, `In oil ${i}`);
        await rounds(1, laptop, desk);
      }
      // The server is put back, and the office is the first to change something.
      for (const one of [laptop, desk]) one.net.down = true;
      puts();
      server.restart();
      office.net.down = false;
      await putsOnTop(office, "Waiting");
      desk.net.down = false;
      await rounds(2, desk, office);
      for (const at of [desk, office]) {
        const it = await at.desk.server();
        if (it && at.desk.trust.difference()) await at.desk.trust.chooses(it, "ours");
        await rounds(1, desk, office);
      }
      await rounds(2, desk, office);
      good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
      const left = [kitchen, office].map(({ me, name }) => ({ key: me.key, name }));
      await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
      await rounds(2, desk, office);
      kitchen.net.down = false;
      await rounds(4, kitchen, desk, office);
      const others = [kitchen, desk, office];
      expect(here(...others)).toEqual(each(others, false, { [id]: 9 }));
    },
  );
});

test("nobody is shut out by what a computer says that is off, after the server was put back", async () => {
  const { server, desk, laptop, kitchen, id, item } = await three();
  const puts = server.keeps("access");
  for (const one of [kitchen, laptop]) one.net.down = true;
  await adds(desk, "In oil");
  await rounds(1, desk);
  puts();
  server.restart();
  // It says how far it is, and its connection breaks before it gives the server its settings again.
  await losesPut(desk);
  kitchen.net.down = false;
  await rounds(3, kitchen);
  expect([kitchen.desk.trouble(), kitchen.desk.trust.withheld()]).toEqual([undefined, []]);
  await kitchen.does(id, comment(item, "Still mine"));
  // Once it's on again it says so anew.
  desk.net.down = false;
  await rounds(2, desk, kitchen);
  const { statuses } = kitchen.store.preferences();
  expect(statuses.map(({ name }) => name)).toContain("In oil");
});
