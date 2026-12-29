import { describe, expect, test } from "vitest";
import { computerOn, type On, two } from "./fixtures/syncDesk";
import {
  adds,
  backup,
  confirms,
  limit,
  looks,
  losesAnswer,
  pause,
  removes,
  rounds,
  serverSays,
  three,
  unsent,
} from "./fixtures/syncShared";
import type { Cloud } from "./server/fixtures/cloud";
import { good } from "./server/fixtures/cloud";

/*
 * What the owner changes last counts, wherever they do it. A computer can have had no connection
 * then, an answer can be lost, and the server can be put back to an earlier point. So each change
 * says which ones were known where the owner made it.
 */
const limitsAt = (...all: On[]) => all.map((at) => at.own.returns);
const same = (all: readonly On[], id: string, to: number) => all.map(() => ({ [id]: to }));
const names = (at: On) => at.store.preferences().statuses.map(({ name }) => name);
const copies = (at: On, id: string, to: string[]) =>
  at.desk.trust.wants({ copies: { [id]: [...to].sort() } });
const goesBack = (server: Cloud, puts: () => void) => {
  puts();
  server.restart();
};
describe("a limit that the owner set", () => {
  test("without a connection isn't stronger than a stricter one that was set meanwhile", async () => {
    const { server, desk, laptop, id } = await two();
    const [a, b] = ["a", "b"].map((one) => `${one.repeat(42)}A`) as [string, string];
    limit(desk, id, 5);
    copies(desk, id, [desk.me.key]);
    await looks(desk, laptop);
    const puts = server.keeps("access");
    laptop.net.down = true;
    await adds(desk, "Waiting for paint");
    await looks(desk);
    desk.net.down = true;
    limit(desk, id, 8);
    copies(desk, id, [desk.me.key, a]);
    goesBack(server, puts);
    laptop.net.down = false;
    limit(laptop, id, 2);
    copies(laptop, id, [desk.me.key, b]);
    await looks(laptop);
    desk.net.down = false;
    await rounds(3, desk, laptop);
    expect(limitsAt(desk, laptop)).toEqual(same([desk, laptop], id, 2));
    expect((await serverSays(desk)).copies).toEqual({ [id]: [desk.me.key, a, b].sort() });
  });

  test("last outlives the ones before it, where another computer still goes by one of those", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    const all = [desk, laptop, kitchen];
    limit(desk, id, 4);
    await looks(...all);
    const puts = server.keeps("access");
    kitchen.net.down = true;
    limit(desk, id, 2);
    await looks(desk, laptop);
    laptop.net.down = true;
    limit(desk, id, 7);
    await looks(desk);
    desk.net.down = true;
    goesBack(server, puts);
    kitchen.net.down = false;
    await adds(kitchen, "Waiting for parts");
    await looks(kitchen);
    laptop.net.down = false;
    await looks(laptop);
    desk.net.down = false;
    await rounds(4, ...all);
    expect(limitsAt(...all)).toEqual(same(all, id, 7));
  });

  test.each([
    ["is as good as the stricter one, where neither knew of the other", 8, 2, false],
    ["counts, where they had seen the stricter one", 2, 8, true],
  ])("after many other changes %s", async (_, first, second, hasSeen) => {
    const { server, desk, laptop, kitchen, id } = await three();
    const all = [desk, laptop, kitchen];
    limit(desk, id, 4);
    await looks(...all);
    const puts = server.keeps("access");
    kitchen.net.down = true;
    if (hasSeen) limit(desk, id, first);
    for (const name of ["One", "Two", "Three"]) {
      await adds(desk, name);
      await looks(desk, laptop);
    }
    desk.net.down = true;
    laptop.net.down = true;
    goesBack(server, puts);
    limit(laptop, id, hasSeen ? second : first);
    kitchen.net.down = false;
    if (!hasSeen) limit(kitchen, id, second);
    for (const name of ["Four", "Five", "Six"]) {
      await adds(kitchen, name);
      await looks(kitchen);
    }
    desk.net.down = false;
    await looks(desk);
    laptop.net.down = false;
    await rounds(4, ...all);
    expect(limitsAt(...all)).toEqual(same(all, id, second));
  });

  test("isn't forgotten because a stricter one was there already", async () => {
    const { desk, laptop, id } = await two();
    desk.net.down = true;
    limit(laptop, id, 1);
    await looks(laptop);
    laptop.net.down = true;
    limit(laptop, id, 9);
    limit(desk, id, 5);
    desk.net.down = false;
    await looks(desk);
    laptop.net.down = false;
    await rounds(3, laptop, desk);
    // The laptop's 9 took the place of its 1. The desk's 5 knew of neither.
    expect(limitsAt(desk, laptop)).toEqual(same([desk, laptop], id, 5));
  });

  test.each(["with nothing in between", "after a restart", "after another computer's change"])(
    "counts, though the answer to the one before was lost (%s)",
    async (how) => {
      const { desk, laptop, id } = await two();
      limit(desk, id, 4);
      await looks(desk, laptop);
      limit(desk, id, 1);
      await losesAnswer(desk);
      limit(desk, id, 5);
      if (how === "after a restart") desk.restarts();
      if (how === "after another computer's change") {
        await looks(laptop);
        await adds(laptop, "Waiting for parts");
        await looks(laptop);
      }
      desk.net.down = false;
      await rounds(3, desk, laptop);
      expect(limitsAt(desk, laptop)).toEqual(same([desk, laptop], id, 5));
    },
  );

  test("on another computer counts, though this one never heard that its own got there", async () => {
    const { desk, laptop, id } = await two();
    limit(desk, id, 6);
    await losesAnswer(desk);
    await looks(laptop);
    limit(laptop, id, 9);
    await looks(laptop);
    desk.net.down = false;
    await rounds(3, desk, laptop);
    expect(limitsAt(desk, laptop)).toEqual(same([desk, laptop], id, 9));
  });

  test("before a backup, and that was on its way then, doesn't come back as the stricter one", async () => {
    const { server, desk, laptop, id } = await two();
    laptop.net.down = true;
    limit(laptop, id, 2);
    await looks(laptop);
    const dir = backup(laptop);
    laptop.net.down = false;
    await looks(laptop, desk);
    limit(laptop, id, 9);
    await looks(laptop, desk);
    laptop.desk.stop();
    const again = await computerOn(server, "Laptop", { dir, me: laptop.me });
    await again.knows();
    again.own.returns = { [id]: 2 };
    await rounds(3, again, desk);
    expect(limitsAt(again, desk)).toEqual(same([again, desk], id, 9));
  });

  test("gets to the computer that had the project to itself, once that goes on with the others", async () => {
    const { desk, laptop, id } = await two();
    good(await laptop.desk.copying.away(id, true));
    await looks(laptop, desk);
    good(await desk.desk.copying.takeBack(id));
    limit(desk, id, 2);
    await looks(desk, laptop);
    expect(laptop.mode(id)).toBe("stopped");
    good(await laptop.desk.copying.settles.theirs(id));
    await rounds(3, laptop, desk);
    expect(laptop.mode(id)).toBe("on");
    expect(limitsAt(desk, laptop)).toEqual(same([desk, laptop], id, 2));
  });
});

test("a list that the owner changed isn't lost with the answer, where it has to come together", async () => {
  const { server, desk, laptop } = await two();
  await looks(desk, laptop);
  const puts = server.keeps("access");
  laptop.net.down = true;
  await desk.desk.through(() => {
    const now = desk.store.preferences();
    const next = (name: string) => (name === "Planned" ? "Next up" : name);
    const statuses = now.statuses.map((one) => ({ ...one, name: next(one.name) }));
    return desk.store.configure({ ...now, statuses }, undefined);
  });
  await looks(desk);
  goesBack(server, puts);
  laptop.net.down = false;
  await adds(laptop, "Waiting for parts");
  await looks(laptop);
  await losesAnswer(desk);
  desk.restarts();
  desk.net.down = false;
  await rounds(3, desk, laptop);
  // Nobody can tell which of the two lists came last, so Hub asks.
  expect(names(desk)).toContain("Next up");
  const asks = desk.desk.trust.difference();
  expect(asks?.theirs.statuses.map(({ name }) => name)).toContain("Waiting for parts");
});

test("a pause counts on a computer that the owner hasn't confirmed on the one where they pause", async () => {
  const { server, desk, laptop } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  good(await server.joins(kitchen.me, "Kitchen"));
  const next = { key: kitchen.me.key, name: "Kitchen" };
  good(await server.signed("POST", "/v1/computers/approve", next, desk.me));
  for (const one of [desk, laptop, kitchen]) await one.knows();
  await looks(kitchen);
  await confirms(kitchen, desk);
  await confirms(kitchen, laptop);
  await rounds(1, desk, laptop, kitchen);
  await adds(kitchen, "Waiting for paint");
  await looks(kitchen);
  await adds(desk, "Waiting for parts");
  await looks(desk);
  await rounds(3, kitchen, desk, laptop);
  expect(await unsent(kitchen)).toBe("lists");
  for (const paused of [true, false]) {
    pause(desk, paused);
    await rounds(3, desk, laptop, kitchen);
    expect([laptop.own.paused, kitchen.own.paused]).toEqual([paused, paused]);
  }
  await confirms(laptop, kitchen);
  await rounds(3, desk, laptop, kitchen);
  expect([await unsent(kitchen), kitchen.desk.trouble()]).toEqual([undefined, undefined]);
});

describe("a project that was on one computer alone in between", () => {
  /** The desk has it to itself, the owner changes something, and it syncs again. */
  async function alone(server: Cloud, desk: On, others: On[], id: string, change: () => void) {
    good(await desk.desk.copying.away(id, true));
    await rounds(1, desk, ...others);
    change();
    // As the switch does it (syncSwitch.ts).
    good(await desk.desk.copying.start(id, { address: server.address }));
    desk.desk.wants({ returns: { [id]: desk.own.returns[id] ?? null } });
    await looks(desk);
    await desk.desk.copying.goesOn(id);
    await rounds(2, desk, ...others);
    expect(desk.mode(id)).toBe("on");
  }
  test.each([8, null])("has the owner's last limit, %s, and none from before", async (to) => {
    const { server, desk, laptop, kitchen, id } = await three();
    limit(kitchen, id, 3);
    await losesAnswer(kitchen);
    await rounds(1, desk, laptop);
    expect(desk.own.returns).toEqual({ [id]: 3 });
    await alone(server, desk, [laptop], id, () => limit(desk, id, to));
    kitchen.net.down = false;
    await rounds(4, kitchen, desk, laptop);
    const now = to === null ? {} : { [id]: to };
    expect(limitsAt(desk, laptop, kitchen)).toEqual([now, now, now]);
  });

  test("has it as well after the server was put back to before that", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    limit(desk, id, 3);
    await rounds(1, desk, laptop, kitchen);
    const puts = server.keeps("access");
    kitchen.net.down = true;
    await alone(server, desk, [laptop], id, () => limit(desk, id, 8));
    goesBack(server, puts);
    kitchen.net.down = false;
    await adds(kitchen, "Waiting for parts");
    await looks(kitchen);
    await rounds(4, desk, laptop, kitchen);
    expect(limitsAt(desk, laptop, kitchen)).toEqual(same([desk, laptop, kitchen], id, 8));
  });

  test("has it as well after another computer was put back to before that", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    kitchen.net.down = true;
    limit(kitchen, id, 3);
    await looks(kitchen);
    const dir = backup(kitchen);
    kitchen.net.down = false;
    await rounds(1, kitchen, desk, laptop);
    await alone(server, desk, [laptop, kitchen], id, () => limit(desk, id, 8));
    expect(kitchen.own.returns).toEqual({ [id]: 8 });
    kitchen.desk.stop();
    const again = await computerOn(server, "Kitchen", { dir, me: kitchen.me });
    await again.knows();
    again.own.returns = { [id]: 3 };
    await rounds(4, again, desk, laptop);
    expect(limitsAt(desk, laptop, again)).toEqual(same([desk, laptop, again], id, 8));
  });

  test("goes to those computers that the owner said last", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    copies(kitchen, id, [desk.me.key, laptop.me.key, kitchen.me.key]);
    await losesAnswer(kitchen);
    await rounds(1, desk, laptop);
    await alone(server, desk, [laptop], id, () => {});
    const to = [desk.me.key, kitchen.me.key].sort();
    copies(desk, id, to);
    await rounds(2, desk, laptop);
    kitchen.net.down = false;
    await rounds(4, kitchen, desk, laptop);
    expect(desk.desk.trust.copiesOf(id)).toEqual(to);
  });
});

describe("what the owner ended on a computer that isn't in it any more stays over", () => {
  test.each([
    ["was removed", 1],
    ["was removed", 2],
    ["joined again with a new key", 1],
    ["joined again with a new key", 2],
  ])("it %s, and another one was off all that time (%s)", async (how, turns) => {
    const { server, desk, laptop, kitchen, id } = await three();
    pause(desk, true);
    limit(desk, id, 3);
    await rounds(1, desk, laptop, kitchen);
    kitchen.net.down = true;
    pause(laptop, false);
    limit(laptop, id, 8);
    await looks(laptop);
    if (turns === 2)
      for (const it of [desk, laptop]) {
        await looks(it);
        await adds(it, `By ${it.name}`);
        await looks(it);
      }
    const others = how === "was removed" ? [desk] : [laptop, desk];
    if (how === "was removed") {
      await looks(desk);
      await removes(server, desk, laptop, kitchen);
    } else {
      await laptop.rejoins(desk);
      await rounds(1, laptop, desk);
      await confirms(desk, laptop);
      await confirms(laptop, desk);
    }
    await rounds(2, ...others);
    await adds(desk, "Later");
    await rounds(1, ...others);
    kitchen.net.down = false;
    await rounds(5, kitchen, ...others);
    const all = [kitchen, ...others];
    expect(all.map(({ own }) => own.paused)).toEqual(all.map(() => false));
    expect(limitsAt(...all)).toEqual(same(all, id, 8));
  });
});
