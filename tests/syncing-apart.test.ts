import { afterEach, describe, expect, test } from "vitest";
import { limits } from "../apps/server/limits";
import type { Said, Shared } from "../packages/contracts/sync";
import { computerOn, type On, refusedConnection, two } from "./fixtures/syncDesk";
import {
  adds,
  backup,
  forges,
  is,
  limit,
  looks,
  pause,
  removes,
  rounds,
  serverSays,
  signsSettings,
  three,
  unsent,
} from "./fixtures/syncShared";
import { type Cloud, good } from "./server/fixtures/cloud";

/*
 * Two versions of what all of the owner's computers share, neither of which came after the other:
 * where a server was put back, a computer had no connection, or somebody who was removed made one.
 */
describe("what the owner set for a project", () => {
  test.each([1, 25])(
    "%i times since counts, where the other version still has the old one",
    async (times) => {
      const { server, desk, laptop, id } = await two();
      limit(desk, id, 1);
      await looks(desk, laptop);
      const puts = server.keeps("access");
      // The laptop is off meanwhile. After that the server is put back to before all of it.
      for (let i = 1; i <= times; i++) {
        limit(desk, id, i % 2 ? 5 : 4);
        await looks(desk);
      }
      puts();
      server.restart();
      // The first thing that anybody changes there isn't the limit.
      await adds(laptop, "Waiting for parts");
      await looks(laptop);
      await rounds(3, desk, laptop);
      const all = [desk.own.returns, laptop.own.returns, (await serverSays(desk)).returns];
      expect(all).toEqual([{ [id]: 5 }, { [id]: 5 }, { [id]: 5 }]);
    },
  );

  test.each([1, 21])(
    "%i times since keeps out a computer that they took off the list",
    async (times) => {
      const { server, desk, laptop, id } = await two();
      const both = [desk.me.key, laptop.me.key].sort();
      const copies = (all: string[]) => desk.desk.trust.wants({ copies: { [id]: all } });
      copies(both);
      await looks(desk, laptop);
      const puts = server.keeps("access");
      for (let i = 1; i <= times; i++) {
        copies(i === times ? [desk.me.key] : i % 2 ? [laptop.me.key] : both);
        await looks(desk);
      }
      puts();
      server.restart();
      await adds(laptop, "Waiting for parts");
      await looks(laptop);
      await rounds(3, desk, laptop);
      expect((await serverSays(desk)).copies).toEqual({ [id]: [desk.me.key] });
    },
  );

  test("after a stolen computer was gone counts, also once the server was put back", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    limit(desk, id, 3);
    await looks(desk, laptop, kitchen);
    const { n } = await serverSays(desk);
    good(await signsSettings(server, laptop, () => ({ returns: { [id]: { n: n + 1, to: 9 } } })));
    await looks(desk, kitchen);
    await removes(server, desk, laptop, kitchen);
    await rounds(2, desk, kitchen);
    const puts = server.keeps("access");
    desk.net.down = true;
    await adds(kitchen, "Waiting for parts");
    await looks(kitchen);
    puts();
    server.restart();
    desk.net.down = false;
    limit(desk, id, 2);
    await looks(desk);
    await rounds(3, kitchen, desk);
    expect([desk.own.returns, kitchen.own.returns]).toEqual([{ [id]: 2 }, { [id]: 2 }]);
  });

  test("before a backup, and that was on its way then, doesn't come back with it", async () => {
    const { server, desk, laptop, id } = await two();
    laptop.net.down = true;
    limit(laptop, id, 9);
    await looks(laptop);
    const dir = backup(laptop);
    laptop.net.down = false;
    for (const n of [9, 2]) {
      if (n === 2) limit(laptop, id, n);
      await looks(laptop, desk);
      expect(desk.own.returns).toEqual({ [id]: n });
    }
    laptop.desk.stop();
    const again = await computerOn(server, "Laptop", { dir, me: laptop.me });
    await again.knows();
    again.own.returns = { [id]: 9 };
    await rounds(3, again, desk);
    expect([desk.own.returns, again.own.returns]).toEqual([{ [id]: 2 }, { [id]: 2 }]);
  });

  test("on two computers at once is the stricter one of both", async () => {
    for (const [first, second] of [
      [1, 8],
      [8, 1],
    ] as const) {
      const { desk, laptop, id } = await two();
      limit(desk, id, 4);
      await looks(desk, laptop);
      laptop.net.down = true;
      limit(laptop, id, second);
      limit(desk, id, first);
      await looks(desk);
      laptop.net.down = false;
      await rounds(2, laptop, desk);
      expect([desk.own.returns, laptop.own.returns]).toEqual([{ [id]: 1 }, { [id]: 1 }]);
      // What they set next counts, whichever it is.
      limit(laptop, id, 6);
      await rounds(2, laptop, desk);
      expect([desk.own.returns, laptop.own.returns]).toEqual([{ [id]: 6 }, { [id]: 6 }]);
    }
  });

  test.each(["the answer is lost", "it's on its way"])(
    "twice on one computer is what they set last (%s)",
    async (how) => {
      const { desk, laptop, id } = await two();
      limit(desk, id, 1);
      const later = () => limit(desk, id, 5);
      desk.net.after = (request) => {
        if (!is(request, "PUT", "/v1/settings") && !is(request, "POST", "/v1/settings"))
          return undefined;
        desk.net.after = undefined;
        later();
        if (how === "the answer is lost") throw refusedConnection();
        return undefined;
      };
      await looks(desk);
      expect(desk.net.after).toBeUndefined();
      await rounds(2, desk, laptop);
      expect([desk.own.returns, laptop.own.returns]).toEqual([{ [id]: 5 }, { [id]: 5 }]);
    },
  );
});

describe("a pause of the owner's", () => {
  test("outlives as many as a removed computer can name, once those end", async () => {
    const { server, desk, laptop, kitchen } = await three();
    desk.net.down = true;
    pause(desk, true);
    await looks(desk);
    const on = Array.from({ length: 20 }, () => crypto.randomUUID());
    good(await signsSettings(server, laptop, () => ({ pause: { on, off: [] } })));
    await looks(kitchen);
    await removes(server, desk, laptop, kitchen);
    desk.net.down = false;
    await looks(desk);
    // The kitchen ends all that it knows of. It hasn't heard of the desk's yet.
    pause(kitchen, false);
    await rounds(4, kitchen, desk);
    const { paused } = await serverSays(desk);
    expect([desk.own.paused, kitchen.own.paused, paused]).toEqual([true, true, true]);
    expect(await unsent(desk)).toBeUndefined();
  });

  const [most, had] = [limits as { lists: number }, limits.lists];
  afterEach(() => {
    most.lists = had;
  });
  /** Whoever has the laptop fills the settings with projects that nobody has. */
  async function fills(server: Cloud, laptop: On) {
    most.lists = 6_000;
    let from = 0;
    for (let step = 32; step; step = Math.floor(step / 2)) {
      const more = ({ copies }: Shared) => {
        const ids = Array.from({ length: step }, (_, i) => `made-up-${from + i}`.padEnd(40, "x"));
        const made = ids.map((id) => [id, { n: 1, to: [laptop.me.key] }]);
        return { copies: { ...copies, ...Object.fromEntries(made) } };
      };
      while ((await signsSettings(server, laptop, more)).ok) from += step;
    }
    expect(from).toBeGreaterThan(20);
  }

  test("gets to the server on top of full settings that a removed computer made", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    await fills(server, laptop);
    await rounds(1, desk);
    // It signs once more, and the desk hasn't heard of that yet.
    good(await signsSettings(server, laptop, ({ lists }) => ({ lists: { ...lists } })));
    desk.net.down = true;
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", [
      { key: kitchen.me.key, name: "Kitchen" },
    ]);
    limit(desk, id, 2);
    desk.net.down = false;
    await rounds(3, desk);
    pause(desk, true);
    await rounds(3, desk);
    const { paused, returns } = await serverSays(desk);
    expect([paused, returns, await unsent(desk)]).toEqual([true, { [id]: 2 }, undefined]);
  });

  test("gets to the others where the server was put back, though the settings are full", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    await fills(server, laptop);
    await rounds(1, desk, kitchen);
    await removes(server, desk, laptop, kitchen);
    await rounds(2, desk, kitchen);
    const puts = server.keeps("access");
    limit(desk, id, 2);
    pause(desk, true);
    await looks(desk);
    expect((await serverSays(desk)).paused).toBe(true);
    puts();
    server.restart();
    pause(kitchen, true);
    await looks(kitchen);
    pause(kitchen, false);
    await looks(kitchen);
    await rounds(4, desk, kitchen);
    const { paused } = await serverSays(desk);
    expect([desk.own.paused, kitchen.own.paused, paused]).toEqual([true, true, true]);
    expect(await unsent(desk)).toBeUndefined();
  });

  test("does so also where the owner's lists themselves leave no room for both", async () => {
    const { server, desk, laptop, id } = await two();
    await rounds(1, desk, laptop);
    const puts = server.keeps("access");
    limit(desk, id, 2);
    pause(desk, true);
    await looks(desk);
    puts();
    server.restart();
    await adds(laptop, "Waiting for parts");
    await looks(laptop);
    // Just what the server has now fits, and not one letter more.
    const { lists, returns, copies } = await serverSays(laptop);
    most.lists = new TextEncoder().encode(JSON.stringify({ lists, returns, copies })).length;
    await rounds(2, desk, laptop);
    expect([(await serverSays(desk)).paused, laptop.own.paused]).toEqual([true, true]);
    expect(await unsent(desk)).toBe("large");
  });
});

test("two computers don't put their settings on top of each other for ever", async () => {
  const { server, desk, laptop, kitchen, id } = await three();
  const one = { name: "x", at: Date.now() };
  const all: Said[] = [
    { ...one, kind: "trusts", about: kitchen.me.key },
    { ...one, kind: "removes", about: desk.me.key, counted: true, counts: {} },
  ];
  await forges(server, laptop, all);
  await looks(kitchen);
  limit(kitchen, id, 7);
  await looks(kitchen);
  // The owner removes the laptop, and the desk never hears that this one put it out itself. So it
  // believes that it counts on the kitchen.
  desk.net.before = (request) => {
    if (is(request, "GET", "/v1/says")) throw refusedConnection();
    return undefined;
  };
  await removes(server, desk, laptop, kitchen);
  desk.net.before = undefined;
  limit(desk, id, 3);
  await rounds(3, desk, kitchen);
  const { n } = await serverSays(desk);
  await rounds(5, desk, kitchen);
  expect((await serverSays(desk)).n).toBe(n);
  // The desk says that the others don't go by what the owner changed there.
  expect(await unsent(desk)).toBe("lists");
});
