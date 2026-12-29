import { describe, expect, test } from "vitest";
import { settingsChain } from "../apps/desktop/trusting";
import type { Shared } from "../packages/contracts/sync";
import { chainOf } from "../packages/core/trust";
import { computerOn, type On, pairs } from "./fixtures/syncDesk";
import {
  adds,
  confirms,
  countsOn,
  limit,
  pause,
  rounds,
  setsLimit,
  signsSettings,
  three,
} from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * A removal names the settings that whoever made it had gone by until then (ADR 0098). So what the
 * owner did before it counts, whoever let that computer in and wherever a server was put back. And
 * none counts that a removed computer only talked of.
 */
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
const ends = ({ pause: { on, off } }: Shared) => ({ pause: { on: [], off: [...off, ...on] } });
const takesOut = async ({ server, desk, laptop }: Pick<All, "server" | "desk" | "laptop">) =>
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
async function removesIt(all: All) {
  const { desk, laptop, kitchen, office } = all;
  await takesOut(all);
  const left = [kitchen, office].map(({ me, name }) => ({ key: me.key, name }));
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
}
async function chooses(...all: On[]) {
  for (const at of all) {
    const it = await at.desk.server();
    if (it && at.desk.trust.difference()) await at.desk.trust.chooses(it, "ours");
  }
}
const waits = (...all: On[]) => all.map((at) => [at.own.paused, at.desk.trust.heldBy()]);
const here = (id: string, ...all: On[]) => all.map(({ own }) => [own.paused, own.returns[id]]);
const each = <T>(all: readonly On[], one: T) => all.map(() => one);

describe("no agent waits after an ordinary removal", () => {
  test.each(["goes with it", "stays", "is removed too"])(
    "where one that the laptop had let in %s",
    async (what) => {
      const all = await three();
      const { server, desk, laptop, kitchen, id } = all;
      const tablet = await computerOn(server, "Tablet");
      await pairs(server, laptop, tablet);
      good(await tablet.desk.copying.brings(id));
      for (const at of [desk, kitchen]) await at.knows();
      await rounds(2, desk, laptop, kitchen, tablet);
      limit(tablet, id, 4);
      await rounds(2, tablet, desk, laptop, kitchen);
      limit(desk, id, 9);
      await adds(desk, "In oil");
      await rounds(2, desk, laptop, kitchen, tablet);
      for (const one of [laptop, tablet]) one.net.down = true;
      await takesOut(all);
      const its = ({ me, name }: On) => ({ key: me.key, name });
      const left = what === "stays" ? [kitchen, tablet] : [kitchen];
      await desk.desk.trusts.removes(laptop.me.key, "Laptop", left.map(its));
      if (what === "is removed too")
        await desk.desk.trusts.removes(tablet.me.key, "Tablet", [its(kitchen)]);
      await rounds(3, desk, kitchen);
      expect(waits(desk, kitchen)).toEqual(each([desk, kitchen], [false, undefined]));
      expect(here(id, desk, kitchen)).toEqual(each([desk, kitchen], [false, 9]));
    },
  );

  test.each([1, 3])(
    "also where the server is put back to %i changes before it",
    async (more) => {
      const all = await four();
      const { server, desk, laptop, kitchen, office, id } = all;
      office.net.down = true;
      limit(laptop, id, 5);
      await rounds(1, laptop, desk);
      await adds(desk, "In between");
      await rounds(1, desk, laptop);
      const puts = server.keeps("access");
      limit(desk, id, 9);
      for (let i = 0; i < more; i++) {
        const at = i % 2 ? laptop : desk;
        await adds(at, `More ${i}`);
        await rounds(1, laptop, desk);
      }
      for (const one of [laptop, kitchen]) one.net.down = true;
      await removesIt(all);
      await rounds(1, desk);
      desk.net.down = true;
      puts();
      server.restart();
      office.net.down = false;
      await rounds(1, office);
      await adds(office, "Waiting");
      await rounds(1, office);
      desk.net.down = false;
      await takesOut(all);
      await desk.knows();
      await rounds(4, desk, office);
      await chooses(desk, office);
      kitchen.net.down = false;
      await rounds(3, kitchen, desk, office);
      await chooses(desk, office, kitchen);
      await rounds(2, kitchen, desk, office);
      const others = [desk, office, kitchen];
      expect(waits(...others)).toEqual(each(others, [false, undefined]));
      expect(here(id, ...others)).toEqual(each(others, [false, 9]));
    },
    15_000,
  );
});

test("nor after a computer joined again, whose last change a server that was put back lost", async () => {
  const { server, desk, laptop, kitchen, id } = await three();
  const puts = server.keeps("access");
  pause(kitchen, true);
  limit(laptop, id, 8);
  await rounds(1, kitchen, laptop);
  puts();
  server.restart();
  // Another one is the first to change something, and the kitchen puts both together.
  await adds(desk, "In oil");
  await rounds(1, desk, kitchen);
  await kitchen.rejoins(laptop);
  for (const at of [desk, laptop]) await at.knows();
  await confirms(laptop, kitchen);
  // The laptop puts both together before the kitchen has said up to where its old key counts.
  await rounds(1, laptop);
  await rounds(3, kitchen, laptop, desk);
  expect(waits(desk, laptop, kitchen)).toEqual([1, 2, 3].map(() => [true, undefined]));
  pause(kitchen, false);
  await rounds(2, kitchen, laptop, desk);
  expect(here(id, desk, laptop, kitchen)).toEqual([1, 2, 3].map(() => [false, 8]));
});

describe("after the server was put back by more than one change", () => {
  async function late(back: number) {
    const all = await four();
    const { server, desk, laptop, kitchen, office } = all;
    const puts = server.keeps("access");
    office.net.down = true;
    for (let i = 0; i < back; i++) {
      await adds(desk, `More ${i}`);
      await rounds(1, desk, laptop);
    }
    await removesIt(all);
    await rounds(1, desk);
    desk.net.down = true;
    puts();
    server.restart();
    good(await signsSettings(server, laptop, () => ({})));
    await rounds(1, kitchen);
    await adds(kitchen, "On top");
    await rounds(1, kitchen);
    await takesOut(all);
    desk.net.down = false;
    await desk.knows();
    await rounds(3, desk, kitchen);
    return all;
  }
  test("Hub still says why the agents wait", async () => {
    const { desk, kitchen } = await late(3);
    expect(waits(desk, kitchen)).toEqual(each([desk, kitchen], [true, "Laptop"]));
  });
  test("that is over for good once the owner says so", async () => {
    const { desk, kitchen, office } = await late(2);
    pause(desk, false);
    await rounds(1, desk);
    for (let i = 0; i < 210; i++) {
      pause(desk, true);
      pause(desk, false);
    }
    await rounds(3, desk, kitchen);
    office.net.down = false;
    await rounds(3, office, desk, kitchen);
    const others = [desk, kitchen, office];
    expect(waits(...others)).toEqual(each(others, [false, undefined]));
  });
});

test.each([0, 1])("settings that a computer only talked of don't count (%i more)", async (more) => {
  const all = await four();
  const { server, desk, laptop, kitchen, office, id } = all;
  limit(desk, id, 3);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen, office);
  office.net.down = true;
  // It signs some that it shows to nobody, and says of others that they have those in them.
  const early = server.keeps("access");
  good(await signsSettings(server, laptop, (now) => ({ ...ends(now), ...setsLimit(id, 9)(now) })));
  const hidden = server.about().settled();
  if (!hidden) throw Error("There are none");
  const its = { n: hidden.settings.settings.n, hash: chainOf(hidden.settings, settingsChain) };
  early();
  server.restart();
  good(await signsSettings(server, laptop, () => ({ joined: [its] })));
  await rounds(2, desk, kitchen);
  for (let i = 0; i < more; i++) await adds(desk, "In oil");
  await rounds(2, desk, kitchen);
  await removesIt(all);
  await rounds(2, desk, kitchen);
  // The server is put back, it gets the hidden ones, and the office goes by those.
  for (const one of [desk, kitchen]) one.net.down = true;
  early();
  server.restart();
  const it = await laptop.desk.server();
  await it?.sets({ ...hidden, passed: [...hidden.passed] });
  office.net.down = false;
  await rounds(1, office);
  await adds(office, "Waiting");
  await rounds(1, office);
  expect(here(id, office)).toEqual([[false, 9]]);
  await takesOut(all);
  desk.net.down = false;
  await desk.knows();
  await rounds(3, desk, office);
  kitchen.net.down = false;
  await rounds(3, kitchen, desk, office);
  const others = [desk, office, kitchen];
  expect(here(id, ...others)).toEqual(each(others, [true, 3]));
});

test("made-up settings don't put out late ones that others built on", async () => {
  const all = await four();
  const { server, desk, laptop, kitchen, office, id } = all;
  limit(desk, id, 3);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen, office);
  const puts = server.keeps("access");
  kitchen.net.down = true;
  await adds(desk, "More");
  await rounds(1, desk, office, laptop);
  office.net.down = true;
  await removesIt(all);
  await rounds(1, desk);
  desk.net.down = true;
  puts();
  server.restart();
  const joined = Array.from({ length: 40 }, (_, i) => ({
    n: 500 + i,
    hash: `${`${i + 10}`.repeat(21)}A`,
  }));
  const after = joined.map((one) => ({ ...one, by: office.me.key }));
  const made = (now: Shared) => ({ ...ends(now), ...setsLimit(id, 9)(now), joined, after });
  good(await signsSettings(server, laptop, made));
  kitchen.net.down = false;
  await rounds(1, kitchen);
  await adds(kitchen, "On top");
  await rounds(1, kitchen);
  // The server is put back once more, and the office is the first one there.
  kitchen.net.down = true;
  puts();
  server.restart();
  office.net.down = false;
  await rounds(1, office);
  kitchen.net.down = false;
  await rounds(2, kitchen, office);
  await chooses(kitchen, office);
  await rounds(1, kitchen, office);
  for (const [i, at] of [kitchen, office, kitchen, office].entries()) {
    await adds(at, `Next ${i}`);
    await rounds(1, at);
  }
  await takesOut(all);
  desk.net.down = false;
  await desk.knows();
  await rounds(4, desk, kitchen, office);
  const others = [desk, kitchen, office];
  expect(here(id, ...others)).toEqual(each(others, [true, 3]));
});

test.each([true, false])(
  "two that joined again and let each other in are for the owner to confirm (off: %s)",
  async (isOff) => {
    const { desk, laptop, kitchen } = await three();
    const on = isOff ? [] : [desk];
    desk.net.down = isOff;
    await kitchen.rejoins(laptop);
    await laptop.knows();
    await confirms(laptop, kitchen);
    await rounds(2, kitchen, laptop, ...on);
    await laptop.rejoins(kitchen);
    await kitchen.knows();
    await confirms(kitchen, laptop);
    await rounds(3, laptop, kitchen, ...on);
    desk.net.down = false;
    await desk.knows();
    await rounds(3, desk, kitchen, laptop);
    // The server gave all there is, so Hub doesn't say that it keeps something back.
    expect([desk.desk.trouble(), desk.desk.trust.withheld()]).toEqual([undefined, []]);
    expect([kitchen, laptop].map(({ me }) => countsOn(desk, me.key))).toEqual([
      "unknown",
      "unknown",
    ]);
    await adds(kitchen, "In oil");
    for (const one of [kitchen, laptop]) await confirms(desk, one);
    await rounds(3, kitchen, desk, laptop);
    expect([kitchen, laptop].map(({ me }) => countsOn(desk, me.key))).toEqual(["counts", "counts"]);
    expect(desk.store.preferences().statuses.map(({ name }) => name)).toContain("In oil");
  },
);
