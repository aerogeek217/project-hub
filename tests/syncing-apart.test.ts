import { afterEach, describe, expect, test } from "vitest";
import { limits } from "../apps/server/limits";
import type { Said, Shared } from "../packages/contracts/sync";
import { setNow } from "../packages/core/latest";
import { computerOn, type On, refusedConnection, two } from "./fixtures/syncDesk";
import {
  adds,
  backup,
  comment,
  confirms,
  forges,
  is,
  limit,
  looks,
  notes,
  pause,
  removes,
  rounds,
  serverSays,
  setsLimit,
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
    good(await signsSettings(server, laptop, setsLimit(id, 9)));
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

  test("on two computers at once is the stricter one, also where the server was put back", async () => {
    const { server, desk, laptop, id } = await two();
    const puts = server.keeps("access");
    pause(desk, true);
    await looks(desk);
    puts();
    server.restart();
    // The laptop's come next there, with the same number as the desk's.
    limit(laptop, id, 2);
    await looks(laptop);
    limit(desk, id, 3);
    await rounds(3, desk, laptop);
    const all = [desk.own.returns, laptop.own.returns, (await serverSays(desk)).returns];
    expect(all).toEqual([{ [id]: 2 }, { [id]: 2 }, { [id]: 2 }]);
    expect(laptop.own.paused).toBe(true);
    // What the owner says after that counts, whichever it is.
    limit(desk, id, 3);
    await rounds(2, desk, laptop);
    expect([desk.own.returns, laptop.own.returns]).toEqual([{ [id]: 3 }, { [id]: 3 }]);
  });

  test("on a computer that another one gave copies to as well keeps both, once more and later", async () => {
    const { desk, laptop, id } = await two();
    const [a, b, c] = [desk.me.key, laptop.me.key, "c".repeat(43)] as const;
    const copies = (at: On, all: string[]) => at.desk.trust.wants({ copies: { [id]: all } });
    copies(desk, [a]);
    await looks(desk, laptop);
    laptop.net.down = true;
    copies(laptop, [a, b]);
    copies(desk, [a, c]);
    await looks(desk);
    laptop.net.down = false;
    await rounds(2, laptop, desk);
    expect((await serverSays(desk)).copies).toEqual({ [id]: [a, b, c].sort() });
    copies(desk, [a]);
    await rounds(2, desk, laptop);
    expect((await serverSays(laptop)).copies).toEqual({ [id]: [a] });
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
        const made = ids.map((id) => [id, setNow("made-up1", [laptop.me.key], undefined)]);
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

test.each([
  [9, 7, "lists"],
  // The stricter one holds, also from a computer that doesn't count there.
  [3, 3, undefined],
])(
  "two computers don't put their settings on top of each other for ever (%i)",
  async (to, at, no) => {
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
    limit(desk, id, to);
    await rounds(3, desk, kitchen);
    const { n } = await serverSays(desk);
    await rounds(5, desk, kitchen);
    expect((await serverSays(desk)).n).toBe(n);
    // The desk says so where the others don't go by what the owner changed there.
    expect([await unsent(desk), kitchen.own.returns]).toEqual([no, { [id]: at }]);
  },
);

test("what the owner changed on a computer before they confirmed it counts once they did", async () => {
  const { desk, laptop, kitchen, id, item } = await three();
  await laptop.rejoins(desk);
  await adds(laptop, "Waiting for parts");
  await looks(laptop);
  // The kitchen can't know yet whose that is, so it puts its own on top.
  await adds(kitchen, "Waiting for paint");
  await looks(kitchen);
  await rounds(3, laptop, kitchen);
  await confirms(desk, laptop);
  await rounds(3, desk, laptop, kitchen);
  for (const at of [desk, laptop, kitchen]) {
    expect([at.desk.trouble(), at.desk.trust.withheld()]).toEqual([undefined, []]);
    await at.does(id, comment(item, at.name));
    await rounds(1, desk, laptop, kitchen);
  }
  for (const at of [desk, laptop, kitchen])
    expect(notes(at, id)).toEqual(["Desk", "Laptop", "Kitchen"]);
});
