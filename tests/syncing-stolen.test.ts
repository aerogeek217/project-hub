import { describe, expect, test } from "vitest";
import { limits } from "../apps/server/limits";
import type { Said, Shared } from "../packages/contracts/sync";
import { trustedBy } from "../packages/core/trust";
import { hashOf, newComputerKey } from "../packages/platform/signing";
import { computerOn, newServer, type On, pairs, two } from "./fixtures/syncDesk";
import {
  adds,
  confirms,
  countsOn,
  forges,
  is,
  limit,
  looks,
  losesAnswer,
  pause,
  removes,
  rounds,
  serverSays,
  setsLimit,
  signsSettings,
  theirs,
  three,
  unsent,
} from "./fixtures/syncShared";
import { type Cloud, good } from "./server/fixtures/cloud";

/*
 * Whoever has one of the owner's computers can sign anything with its key, and let in computers of
 * their own. None of that may outlive its removal, keep the removal from the others, or stop Hub.
 */
const at = Date.now();
const lets = (one: { me: { key: string }; name: string }): Said => ({
  ...{ kind: "trusts", about: one.me.key, name: one.name, at },
});
const madeUp = (more: Partial<Said> = {}): Said => ({
  ...{
    kind: "removes",
    about: newComputerKey().key,
    name: "Made up",
    at,
    counted: true,
    counts: {},
  },
  ...more,
});
/** The owner removes both on the desk, and the connection breaks before the others can hear of it. */
async function removesBoth(server: Cloud, desk: On, stolen: On, other: On, stays: On) {
  for (const { me } of [stolen, other])
    good(await server.signed("POST", "/v1/computers/remove", { key: me.key }, desk.me));
  desk.net.down = true;
  await desk.desk.trusts.removes(stolen.me.key, stolen.name, [
    { key: stays.me.key, name: stays.name },
  ]);
  desk.net.down = false;
  await desk.knows();
}
/** That somebody is out with settings that nobody has, so later than any that the owner makes. */
const veryLate = () => madeUp({ settings: { n: 1_000_000_000, hash: hashOf("nobody has these") } });

describe("what a computer changed that a stolen one had let in", () => {
  test.each([
    ["and nothing else", []],
    ["and settings that nobody has", [veryLate()]],
  ])(
    "is no end of a pause once the stolen one is removed (it named that one %s)",
    async (_, more) => {
      const { server, desk, laptop, kitchen } = await three();
      pause(desk, true);
      await looks(desk, laptop, kitchen);
      const one = await theirs(server, laptop);
      await forges(server, laptop, [lets(desk), lets(one), ...more]);
      await looks(desk, kitchen);
      const ends = ({ pause: { on, off } }: { pause: { on: string[]; off: string[] } }) => ({
        pause: { on: [], off: [...off, ...on] },
      });
      good(await signsSettings(server, one, ends));
      // The kitchen goes by that before it can know that the laptop is out.
      await looks(kitchen);
      expect(kitchen.own.paused).toBe(false);
      await removesBoth(server, desk, laptop, one, kitchen);
      await rounds(4, desk, kitchen);
      const { paused } = await serverSays(desk);
      expect([desk.own.paused, kitchen.own.paused, paused]).toEqual([true, true, true]);
      expect([await unsent(desk), await unsent(kitchen)]).toEqual([undefined, undefined]);
    },
  );

  test.each([
    ["and nothing else", []],
    ["and settings that nobody has", [veryLate()]],
  ])("is no limit any more either (it named that one %s)", async (_, more) => {
    const { server, desk, laptop, kitchen, id } = await three();
    limit(desk, id, 3);
    await looks(desk, laptop, kitchen);
    const one = await theirs(server, laptop);
    await forges(server, laptop, [lets(desk), lets(one), ...more]);
    await looks(desk, kitchen);
    good(await signsSettings(server, one, setsLimit(id, 9)));
    await looks(kitchen);
    expect(kitchen.own.returns).toEqual({ [id]: 9 });
    await removesBoth(server, desk, laptop, one, kitchen);
    await rounds(4, desk, kitchen);
    const all = [desk.own.returns, kitchen.own.returns, (await serverSays(desk)).returns];
    expect(all).toEqual([{ [id]: 3 }, { [id]: 3 }, { [id]: 3 }]);
    // And the owner's next one counts, also where it's not as strict.
    limit(desk, id, 5);
    await rounds(2, desk, kitchen);
    expect(kitchen.own.returns).toEqual({ [id]: 5 });
  });

  test("doesn't count again with the next one that the owner removes", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    limit(desk, id, 3);
    await looks(desk, laptop, kitchen);
    const one = await theirs(server, laptop);
    const phone = await theirs(server, desk, "Phone");
    await forges(server, laptop, [lets(desk), lets(one)]);
    await looks(desk, kitchen);
    good(await signsSettings(server, one, setsLimit(id, 9)));
    await looks(desk);
    await removesBoth(server, kitchen, laptop, one, desk);
    await looks(desk);
    // The desk went by those last. What it names with this removal are the last that count.
    await desk.desk.trusts.removes(phone.me.key, "Phone", []);
    await rounds(4, kitchen, desk);
    expect([desk.own.returns, kitchen.own.returns]).toEqual([{ [id]: 3 }, { [id]: 3 }]);
  });
});

describe("the removal of a stolen computer", () => {
  /** With this little in one answer, a computer has to ask for what each of the others said. */
  async function oneByOne<T>(run: () => Promise<T>): Promise<T> {
    const most = limits as { said: number };
    const had = most.said;
    most.said = 1;
    try {
      return await run();
    } finally {
      most.said = had;
    }
  }
  const asked = (at: On, from: number) =>
    at.net.sent.slice(from).filter((one) => one.startsWith("GET /v1/says?"));

  test("is what the others ask for first, however much it let others say", async () => {
    const { server, desk, laptop, kitchen } = await three();
    const more: On[] = [];
    for (const name of ["A", "B", "C"]) more.push(await theirs(server, laptop, name));
    await forges(server, laptop, [lets(desk), ...more.map(lets), madeUp()]);
    for (const one of more) await forges(server, one, [madeUp()]);
    await rounds(1, desk, kitchen);
    await removes(server, desk, laptop, kitchen);
    const from = kitchen.net.sent.length;
    await oneByOne(() => rounds(1, kitchen));
    // Of itself, and then of whom the owner confirmed on it. That one says that the laptop is out.
    const keys = asked(kitchen, from).map((one) =>
      new URLSearchParams(one.split("?")[1]).get("of"),
    );
    expect(keys).toEqual([kitchen.me.key, desk.me.key]);
    for (const one of more) expect(countsOn(kitchen, one.me.key)).not.toBe("counts");
    expect(kitchen.desk.trouble()).toBeUndefined();
  });

  test("goes out at once, whatever the server names or how long it takes", async () => {
    const { desk, laptop } = await two();
    await rounds(1, desk, laptop);
    // The same computer again and again, each time as if it had said nothing.
    desk.net.after = async (request, reply) => {
      if (!is(request, "GET", "/v1/says") || request.url.includes("?")) return undefined;
      const rest = Array.from({ length: 5_000 }, () => ({ key: laptop.me.key, size: 0 }));
      return Response.json({ ...(await reply.json()), rest });
    };
    const from = desk.net.sent.length;
    await rounds(1, desk);
    expect(asked(desk, from).length).toBeLessThan(2);
    desk.net.after = undefined;
    // Each answer comes just before Hub would stop waiting for it.
    desk.net.before = async () => {
      await new Promise((done) => setTimeout(done, 1_500));
      return undefined;
    };
    const began = performance.now();
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", []);
    expect(performance.now() - began).toBeLessThan(8_000);
    desk.net.before = undefined;
    expect(countsOn(desk, laptop.me.key)).toBe("removed");
  }, 30_000);

  test("doesn't bring another one back that the owner had removed before it", async () => {
    const { server, desk, laptop, kitchen } = await three();
    const [phone, tablet] = [await computerOn(server, "Phone"), await computerOn(server, "Tablet")];
    await pairs(server, desk, phone);
    await confirms(kitchen, phone);
    await pairs(server, desk, tablet);
    await rounds(1, desk, kitchen, laptop, tablet, phone);
    await removes(server, desk, phone, kitchen);
    await rounds(1, desk, kitchen);
    // The tablet is stolen too. It vouches for as many as there's room for, and the laptop puts them
    // out. So the desk has more to say than fits once it has taken that over.
    const all = Array.from({ length: 899 }, () => newComputerKey().key);
    const made = all.map((about) => lets({ me: { key: about }, name: "M" }));
    await forges(server, tablet, [lets(desk), ...made, madeUp({ about: phone.me.key })]);
    await forges(server, laptop, [lets(desk), ...all.map((about) => madeUp({ about }))]);
    await rounds(1, desk, kitchen);
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
    const stays = [kitchen, tablet].map((one) => ({ key: one.me.key, name: one.name }));
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    await forges(server, tablet, [lets(desk)]);
    await rounds(1, desk, kitchen);
    await removes(server, desk, tablet, kitchen);
    await rounds(2, desk, kitchen);
    for (const one of [desk, kitchen]) expect(countsOn(one, phone.me.key)).toBe("removed");
  }, 60_000);

  test("is quick, however many it says are out", async () => {
    const { server, desk, laptop, kitchen } = await three();
    const more: On[] = [];
    for (const name of ["A", "B", "C"]) more.push(await theirs(server, laptop, name));
    const some = (n: number) => Array.from({ length: n }, () => madeUp());
    for (const one of more) await forges(server, one, some(1_000));
    await forges(server, laptop, [...more.map(lets), ...some(990)]);
    await rounds(1, desk);
    const began = performance.now();
    const row = desk.desk.trust
      .view("Desk", desk.me.key)
      ?.computers.find(({ key }) => key === laptop.me.key);
    // Whom only the laptop had confirmed, and some of those that it put out.
    expect(row?.leaves.filter(({ was }) => was === "confirmed")).toHaveLength(3);
    await removes(server, desk, laptop, kitchen);
    expect(performance.now() - began).toBeLessThan(2_500);
    // The same with as many as the server takes, for whoever has to work out who counts.
    const by = Array.from({ length: 17 }, () => newComputerKey().key);
    const said = [
      ...by.map((about) => ({ ...lets({ me: { key: about }, name: "x" }), by: "laptop" })),
      ...by.flatMap((one) => some(1_000).map((it) => ({ ...it, by: one }))),
      { ...lets({ me: { key: "laptop" }, name: "x" }), by: "desk" },
    ];
    const then = performance.now();
    expect(trustedBy("desk", said).size).toBeGreaterThan(17_000);
    expect(performance.now() - then).toBeLessThan(1_000);
  }, 60_000);
});

/** Lets the agents go on, whoever paused them. */
const ends = ({ pause: { on, off } }: Shared) => ({ pause: { on: [], off: [...off, ...on] } });

/*
 * The owner removed it on the desk, and another computer takes something of it before it hears of
 * that. Once it does, nothing of that counts there, and what counted before does again.
 */
describe("what another computer took before it heard of a removal", () => {
  /** The server was put back to before the removal, as the kitchen has a connection again. */
  async function takesOne(make: (id: string, now: Shared) => Partial<Shared>, more = 0, to = 3) {
    const { server, desk, laptop, kitchen, id } = await three();
    limit(desk, id, 3);
    pause(desk, true);
    await looks(desk, laptop, kitchen);
    const puts = server.keeps("access");
    kitchen.net.down = true;
    for (let i = 0; i < more; i++) {
      await adds(desk, `More ${i}`);
      await looks(desk);
    }
    await removes(server, desk, laptop, kitchen);
    await rounds(1, desk);
    puts();
    server.restart();
    good(await signsSettings(server, laptop, (now) => make(id, now)));
    kitchen.net.down = false;
    await looks(kitchen);
    const took = { paused: kitchen.own.paused, limit: kitchen.own.returns[id] };
    await rounds(4, desk, kitchen);
    for (const at of [desk, kitchen]) {
      expect(countsOn(at, laptop.me.key)).toBe("removed");
      expect([at.own.paused, at.own.returns]).toEqual([true, { [id]: to }]);
    }
    // What the owner says after that counts, also where it's not as strict.
    limit(desk, id, 5);
    await rounds(2, desk, kitchen);
    expect(kitchen.own.returns).toEqual({ [id]: 5 });
    return took;
  }
  test.each([
    [0, 9, 3],
    [2, 9, 3],
    // It can be what the owner set on that computer before they removed it.
    [0, 1, 1],
    [2, 1, 1],
  ])("is no limit any more, but for a stricter one (%i later ones, %i)", async (more, to, then) => {
    const { limit: took } = await takesOne((id, now) => setsLimit(id, to)(now), more, then);
    expect(took).toBe(to);
  });
  test.each([0, 2])("ends no pause (the removal names %i later settings)", async (more) => {
    expect((await takesOne((_, now) => ends(now), more)).paused).toBe(false);
  });

  test.each(["before", "after"])(
    "ends no pause that only that computer knew of (it was made %s the removal)",
    async (when) => {
      const { server, desk, laptop, kitchen } = await three();
      desk.net.down = true;
      const removesIt = () =>
        desk.desk.trusts.removes(laptop.me.key, "Laptop", [
          { key: kitchen.me.key, name: "Kitchen" },
        ]);
      if (when === "after") await removesIt();
      pause(kitchen, true);
      await looks(kitchen);
      good(await signsSettings(server, laptop, ends));
      await looks(kitchen);
      expect(kitchen.own.paused).toBe(false);
      good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
      if (when === "before") await removesIt();
      desk.net.down = false;
      await rounds(4, desk, kitchen);
      expect([desk.own.paused, kitchen.own.paused]).toEqual([true, true]);
    },
  );

  /*
   * The first one got there, but the kitchen never heard so. Then the laptop signed on top of it,
   * and the kitchen went by that.
   */
  test.each(["once", "twice"])(
    "doesn't take along what the owner had changed there (%s)",
    async (often) => {
      const { server, desk, laptop, kitchen, id } = await three();
      pause(desk, true);
      await looks(desk, laptop, kitchen);
      desk.net.down = true;
      const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
      await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
      const changes = async (to: number) => {
        limit(kitchen, id, to);
        kitchen.desk.trust.wants({ copies: { [id]: [desk.me.key] } });
        if (to === 4) pause(kitchen, false);
        await losesAnswer(kitchen);
        good(await signsSettings(server, laptop, () => ({})));
        kitchen.net.down = false;
        await looks(kitchen);
        expect([(await serverSays(kitchen)).key, await unsent(kitchen)]).toEqual([
          ...[laptop.me.key, undefined],
        ]);
      };
      await changes(4);
      if (often === "twice") await changes(6);
      good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
      desk.net.down = false;
      await rounds(4, desk, kitchen);
      for (const at of [desk, kitchen]) {
        expect([at.own.returns, at.own.paused]).toEqual([
          { [id]: often === "twice" ? 6 : 4 },
          false,
        ]);
        expect(at.desk.trust.copiesOf(id)).toEqual([desk.me.key]);
      }
    },
  );

  test("a limit where the owner never set one stays until they take it out", async () => {
    const { server, desk, laptop, kitchen, id } = await three();
    const puts = server.keeps("access");
    await removes(server, desk, laptop, kitchen);
    await rounds(1, desk);
    kitchen.net.down = true;
    puts();
    server.restart();
    good(await signsSettings(server, laptop, setsLimit(id, 1)));
    kitchen.net.down = false;
    await looks(kitchen);
    expect(kitchen.own.returns).toEqual({ [id]: 1 });
    await rounds(4, desk, kitchen);
    const each = async () =>
      [desk.own, kitchen.own, await serverSays(desk)].map((it) => it.returns);
    expect(await each()).toEqual([{ [id]: 1 }, { [id]: 1 }, { [id]: 1 }]);
    limit(desk, id, null);
    await rounds(4, desk, kitchen);
    expect(await each()).toEqual([{}, {}, {}]);
  });
});

describe("the owner's other computers go on", () => {
  /** Everything is as it should be on both, and the agents wait. */
  async function areFine(...all: On[]) {
    for (const at of all) {
      expect([at.desk.trouble(), await unsent(at)]).toEqual([undefined, undefined]);
      expect(at.own.paused).toBe(true);
    }
  }
  test("after a removed one signed twice, and the server passed that on", async () => {
    const { server, desk, laptop, kitchen } = await three();
    pause(desk, true);
    desk.net.down = true;
    const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    desk.net.down = false;
    await looks(desk);
    good(await signsSettings(server, laptop, () => ({})));
    await looks(kitchen);
    await looks(kitchen);
    good(await signsSettings(server, laptop, () => ({ pause: { on: [], off: [] } })));
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
    await rounds(6, desk, kitchen);
    await areFine(desk, kitchen);
    expect((await serverSays(desk)).paused).toBe(true);
  });

  test("where one had to pass over the other's more than once, for a removed one on top", async () => {
    const { server, desk, laptop, kitchen } = await three();
    const puts = server.keeps("access");
    await removes(server, desk, laptop, kitchen);
    await rounds(2, desk, kitchen);
    puts();
    server.restart();
    const brings = () => ({ pause: { on: [crypto.randomUUID()], off: [] } });
    for (let i = 0; i < 2; i++) {
      pause(kitchen, !kitchen.own.paused);
      await looks(kitchen);
      good(await signsSettings(server, laptop, brings));
      await looks(desk, kitchen);
    }
    await rounds(4, desk, kitchen);
    await areFine(desk, kitchen);
  });
});

describe("a computer that joins again with a new key", () => {
  test.each(["looks first", "joins at once"])(
    "doesn't say again what somebody else said with its old one (it %s)",
    async (how) => {
      const { server, desk, laptop } = await two();
      await rounds(1, desk, laptop);
      const one = await theirs(server, laptop);
      await forges(server, laptop, [lets(desk), lets(one)]);
      if (how === "looks first") await looks(laptop);
      const old = laptop.me.key;
      await laptop.rejoins(desk);
      await looks(laptop);
      await confirms(desk, laptop);
      await confirms(laptop, desk);
      await rounds(3, laptop, desk);
      const reply = await (await laptop.desk.server())?.said();
      if (!reply || "reason" in reply) throw Error("No list");
      const mine = reply.lists.find(({ by }) => by === laptop.me.key)?.all ?? [];
      expect(mine.map(({ kind, about }) => [kind, about])).not.toContainEqual([
        ...["trusts", one.me.key],
      ]);
      // The old one stays in the list until the owner removes it there, and then Hub asks about that.
      const row = () =>
        desk.desk.trust.view("Desk", desk.me.key)?.computers.find(({ key }) => key === old);
      expect(row()?.leaves).toEqual([{ key: one.me.key, was: "confirmed" }]);
      await desk.desk.trusts.removes(old, "Laptop", []);
      await rounds(2, desk, laptop);
      for (const it of [desk, laptop]) {
        expect([countsOn(it, old), countsOn(it, one.me.key)]).toEqual(["removed", "unknown"]);
        expect(it.desk.trouble()).toBeUndefined();
      }
    },
  );

  test("says again what the owner said on it since, also of somebody the server had named", async () => {
    const { server, desk, laptop, kitchen } = await three();
    await forges(server, laptop, [lets(desk), lets(kitchen)]);
    await looks(laptop);
    await confirms(laptop, kitchen);
    await laptop.rejoins(desk);
    await looks(laptop);
    expect(countsOn(laptop, kitchen.me.key)).toBe("counts");
  });

  test("says again whom the owner confirmed on it, though the server had named that one", async () => {
    const { server, desk, laptop } = await two();
    const phone = await computerOn(server, "Phone");
    good(await server.joins(phone.me, "Phone"));
    const next = { key: phone.me.key, name: "Phone" };
    good(await server.signed("POST", "/v1/computers/approve", next, desk.me));
    for (const at of [desk, laptop, phone]) await at.knows();
    await rounds(1, desk, laptop);
    // Somebody said so with the laptop's key, and then the owner compared the code there.
    await forges(server, laptop, [lets(desk), lets(phone)]);
    await looks(laptop);
    await confirms(laptop, phone);
    const old = laptop.me.key;
    await laptop.rejoins(desk);
    await looks(laptop);
    await confirms(desk, laptop);
    await confirms(laptop, desk);
    await rounds(3, laptop, desk);
    const all = laptop.desk.trust.view("Laptop", laptop.me.key)?.computers;
    // So Hub has nothing to ask about it there, once the old key is out.
    expect(all?.find(({ key }) => key === old)?.leaves).toEqual([]);
  });
});

describe("the only computer that is left", () => {
  const alone = (at: On) => at.desk.trust.view(at.name, at.me.key)?.alone;
  test("isn't asked which other one is the owner's once those are removed", async () => {
    const { server, desk, laptop } = await two();
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", []);
    await desk.knows();
    await rounds(1, desk);
    expect([alone(desk), countsOn(desk, laptop.me.key)]).toEqual([false, "removed"]);
  });

  test("nor after it left the server and joined again", async () => {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    await desk.syncs(desk.project("Garden shed", "GS").id);
    // Somebody has to let it in again, and is removed after that.
    const other = await theirs(server, desk, "Other");
    await desk.rejoins(other);
    expect(alone(desk)).toBe(true);
    good(await server.signed("POST", "/v1/computers/remove", { key: other.me.key }, desk.me));
    await desk.knows();
    await rounds(2, desk);
    expect(alone(desk)).toBe(false);
  });
});
