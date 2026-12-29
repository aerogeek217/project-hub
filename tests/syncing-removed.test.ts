import { expect, test } from "vitest";
import type { Said, Shared } from "../packages/contracts/sync";
import { setNow } from "../packages/core/latest";
import { markText, nothing, sayingText } from "../packages/core/synced";
import { hashOf, newComputerKey, signText } from "../packages/platform/signing";
import { computerOn, newServer, type On, pairs, two } from "./fixtures/syncDesk";
import {
  backup,
  comment,
  confirms,
  countsOn,
  forges,
  is,
  joins,
  limit,
  looks,
  notes,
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
 * A computer that is stolen or lost, and what whoever has it can still do once the owner removed it
 * on another one: to the pause, the limits, the lists of who counts, and to syncing as a whole (B106).
 */
const made = (n: number) => Array.from({ length: n }, () => newComputerKey().key);
const everywhere = (paused: boolean) => ({ desk: paused, kitchen: paused, server: paused });

test("a pause isn't lost where the owner removes the computer that has it while the server is away", async () => {
  const { server, desk, laptop, kitchen } = await three();
  pause(laptop, true);
  await looks(laptop);
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
  desk.net.down = true;
  const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
  desk.net.down = false;
  await rounds(2, desk, kitchen);
  const { paused } = await serverSays(desk);
  expect({ desk: desk.own.paused, kitchen: kitchen.own.paused, server: paused }).toEqual(
    everywhere(true),
  );
  // And the owner can let them go on again.
  pause(desk, false);
  await rounds(2, desk, kitchen);
  const now = (await serverSays(desk)).paused;
  expect({ desk: desk.own.paused, kitchen: kitchen.own.paused, server: now }).toEqual(
    everywhere(false),
  );
});

test("where two versions of a limit came apart the stricter one counts, however often it changed", async () => {
  for (const last of [8, null]) {
    const { server, desk, laptop, id } = await two();
    const puts = server.keeps("access");
    for (const n of [2, 3, 4, 5, last]) {
      limit(desk, id, n);
      await looks(desk);
    }
    // The server is put back to before all of that, and today the owner sets it on the laptop.
    puts();
    server.restart();
    for (const n of [6, 7, 1]) {
      limit(laptop, id, n);
      await looks(laptop);
    }
    await rounds(3, desk, laptop);
    expect([desk.own.returns, laptop.own.returns, (await serverSays(desk)).returns]).toEqual([
      ...[{ [id]: 1 }, { [id]: 1 }, { [id]: 1 }],
    ]);
  }
}, 30_000);

test("what a stolen computer said after the backup is asked about, not said again by the restored one", async () => {
  const { server, desk, laptop, id } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  await rounds(2, desk, laptop, kitchen);
  const dir = backup(laptop);
  // Whoever has the laptop lets in one of their own, and puts out one of the owner's.
  const theirs = await computerOn(server, "Theirs");
  await pairs(server, laptop, theirs);
  await laptop.desk.trusts.removes(kitchen.me.key, "Kitchen", []);
  await rounds(1, laptop, desk);
  const again = await computerOn(server, "Laptop", { dir });
  await joins(server, again, desk);
  await confirms(desk, again);
  await rounds(2, again, desk);
  const leaves = () =>
    desk.desk.trust
      .view("Desk", desk.me.key)
      ?.computers.find(({ key }) => key === laptop.me.key)
      ?.leaves.map(({ key, was }) => [key === theirs.me.key ? "theirs" : "kitchen", was])
      .sort();
  expect(leaves()).toEqual([
    ["kitchen", "removed"],
    ["theirs", "confirmed"],
  ]);
  await removes(server, desk, laptop, kitchen);
  await rounds(3, desk, again, kitchen);
  for (const at of [desk, again])
    expect([
      ...[laptop, theirs, kitchen, desk, again].map((one) => countsOn(at, one.me.key)),
    ]).toEqual([
      "removed",
      "unknown",
      "counts",
      ...(at === desk ? ["here", "counts"] : ["counts", "here"]),
    ]);
  expect([desk.mode(id), desk.desk.trouble(), again.desk.trouble()]).toEqual([
    ...["on", undefined, undefined],
  ]);
});

test("the same is asked on the restored computer itself", async () => {
  const { server, desk, laptop } = await two();
  await rounds(1, desk, laptop);
  const dir = backup(laptop);
  const theirs = await computerOn(server, "Theirs");
  await pairs(server, laptop, theirs);
  const again = await computerOn(server, "Laptop", { dir });
  await joins(server, again, desk);
  await confirms(desk, again);
  await rounds(2, again, desk);
  const one = again.desk.trust
    .view("Laptop", again.me.key)
    ?.computers.find(({ key }) => key === laptop.me.key);
  expect([one?.counts, one?.leaves]).toEqual([
    ...["counts", [{ key: theirs.me.key, was: "confirmed" }]],
  ]);
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, again.me));
  await again.desk.trusts.removes(laptop.me.key, "Laptop", []);
  await rounds(3, again, desk);
  for (const at of [again, desk])
    expect([countsOn(at, laptop.me.key), countsOn(at, theirs.me.key)]).toEqual([
      ...["removed", "unknown"],
    ]);
});

test("a computer with a thousand made-up removals can still be removed, and so can the next one", async () => {
  const { server, desk, laptop, kitchen, id, item } = await three();
  const one = { kind: "removes" as const, name: "Made up", at: Date.now(), counted: true as const };
  await forges(
    server,
    laptop,
    made(1_000).map((about): Said => ({ ...one, about })),
  );
  // And it says that it goes by settings which nobody has.
  const settings = { n: 9_999, hash: hashOf("made up") };
  const false_ = { key: laptop.me.key, at: Date.now() + 60 * 60_000, projects: {}, settings };
  const mark = { ...false_, signature: signText(laptop.me, markText(server.address, false_)) };
  good(await server.signed("POST", "/v1/news", { mark }, laptop.me));
  await rounds(2, desk, kitchen);
  // The server doesn't have them either, so it doesn't pass that on.
  for (const at of [desk, kitchen]) expect(await at.shows(id)).toMatchObject({ is: "current" });
  // One that somebody took over can.
  for (const { net } of [desk, kitchen])
    net.after = async ({ url, method }, reply) => {
      if (method !== "GET" || new URL(url).pathname !== "/v1/says") return undefined;
      const said = await reply.json();
      const marks = [...said.marks.filter((one: { key: string }) => one.key !== mark.key), mark];
      return Response.json({ ...said, marks });
    };
  await rounds(2, desk, kitchen);
  for (const at of [desk, kitchen]) expect(await at.shows(id)).toMatchObject({ is: "closed" });
  await removes(server, desk, laptop, kitchen);
  await rounds(2, desk, kitchen);
  expect([countsOn(desk, laptop.me.key), countsOn(kitchen, laptop.me.key)]).toEqual([
    ...["removed", "removed"],
  ]);
  await desk.does(id, comment(item, "Still mine"));
  await rounds(1, kitchen);
  expect(notes(kitchen, id)).toEqual(["Still mine"]);
  await removes(server, desk, kitchen, laptop);
  expect([countsOn(desk, kitchen.me.key), desk.failures]).toEqual(["removed", []]);
}, 30_000);

test("a third computer doesn't pass over a pause while two others have removed each other", async () => {
  const { server, desk, laptop, kitchen } = await three();
  const one = { kind: "removes" as const, name: "Desk", at: Date.now(), counted: true as const };
  await forges(server, laptop, [{ ...one, about: desk.me.key }]);
  await removes(server, desk, laptop, kitchen);
  await looks(desk);
  pause(desk, true);
  await looks(desk);
  expect((await serverSays(desk)).paused).toBe(true);
  await rounds(4, kitchen, desk);
  expect(countsOn(kitchen, laptop.me.key)).toBe("disputed");
  const { paused } = await serverSays(desk);
  expect({ desk: desk.own.paused, kitchen: kitchen.own.paused, server: paused }).toEqual(
    everywhere(true),
  );
});

/** The laptop's key, once its owner removed it on the desk and paused all agents there. */
async function removedAndPaused(
  does: (all: Awaited<ReturnType<typeof three>>) => Promise<unknown>,
) {
  const all = await three();
  const { server, desk, laptop, kitchen } = all;
  await does(all);
  await rounds(1, desk, kitchen);
  await removes(server, desk, laptop, kitchen);
  await looks(desk);
  pause(desk, true);
  await rounds(2, desk, kitchen);
  const { paused } = await serverSays(desk);
  return { ...all, all: { desk: desk.own.paused, kitchen: kitchen.own.paused, server: paused } };
}

test("a limit with as much in it as fits keeps no pause and no later limit away", async () => {
  const it = await removedAndPaused(async ({ server, laptop, id }) => {
    const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID().slice(0, 8));
    const full = (n: number) => {
      const one = { on: ids(n).map((id) => ({ id, to: 9 })), off: ids(n) };
      return () => ({ returns: { [id]: one } });
    };
    expect(await signsSettings(server, laptop, full(21))).toMatchObject({ ok: false });
    good(await signsSettings(server, laptop, full(20)));
    await looks(laptop);
  });
  expect(it.all).toEqual(everywhere(true));
  limit(it.desk, it.id, 2);
  await rounds(2, it.desk, it.kitchen);
  expect([it.kitchen.own.returns, await unsent(it.desk)]).toEqual([{ [it.id]: 2 }, undefined]);
});

const manyTags = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    ...{ id: `t${i}`.padEnd(60, "x"), name: `T${i}`, color: "#336699" },
  }));
/** Lists of the owner's with so many letters more in them. */
const longLists = (lists: Shared["lists"], long: number) => {
  const tag = (i: number) => ({ id: `t${i}`, name: `T${i}`, color: "#336699" });
  const [each, rest] = [Math.floor(long / 10_000) - 50, long % 10_000];
  const of = (i: number) => {
    const one = tag(i);
    return { ...one, id: one.id.padEnd(each + (i < rest ? 1 : 0), "x") };
  };
  const all = Array.from({ length: 10_000 }, (_, i) => of(i));
  return { ...lists, tags: all.slice(0, 5_000), categories: all.slice(5_000) };
};
/** Fills the settings with the key of a computer until the server takes no more. */
async function fills(server: Cloud, at: On) {
  let [least, most] = [500_000, 1_200_000];
  while (most - least > 20) {
    const long = Math.floor((least + most) / 2);
    const make = ({ lists }: Shared) => ({ lists: longLists(lists, long) });
    if ((await signsSettings(server, at, make)).ok) least = long;
    else most = long;
  }
  return least;
}

test("settings that a stolen computer filled up have room for a pause", async () => {
  let took = 0;
  const it = await removedAndPaused(async ({ server, laptop }) => {
    took = await fills(server, laptop);
  });
  expect(took).toBeGreaterThan(600_000);
  expect(it.all).toEqual(everywhere(true));
}, 60_000);

test("so do settings with made-up projects, and what is made up goes once there's no room", async () => {
  const it = await removedAndPaused(async ({ server, laptop }) => {
    const key = made(1)[0] ?? "";
    for (const some of [6_000, 5_500, 5_000, 4_500, 4_000, 3_500, 3_000]) {
      const all = Object.fromEntries(
        Array.from({ length: some }, (_, i) => [
          `made-up-${i}`.padEnd(100, "x"),
          setNow("made-up1", [key], undefined),
        ]),
      );
      const make = ({ copies }: Shared) => ({ copies: { ...copies, ...all } });
      const reply = await signsSettings(server, laptop, make);
      if (reply.ok) break;
    }
  });
  expect(it.all).toEqual(everywhere(true));
  // More of what the owner has than fits beside that.
  await it.desk.desk.through(() => {
    const now = it.desk.store.preferences();
    return it.desk.store.configure({ ...now, tags: manyTags(3_000) }, undefined);
  });
  limit(it.desk, it.id, 2);
  await rounds(2, it.desk, it.kitchen);
  expect([it.kitchen.own.returns, await unsent(it.desk)]).toEqual([{ [it.id]: 2 }, undefined]);
  const { copies } = await serverSays(it.desk);
  expect(Object.keys(copies).filter((id) => id.startsWith("made-"))).toEqual([]);
}, 30_000);

/** Projects that are nowhere, as many as fit into all that a computer can say at once. */
const madeUp = <T>(one: T) => {
  const n = Math.floor(999_400 / (JSON.stringify(one).length + 154));
  return Object.fromEntries(
    Array.from({ length: n }, (_, i) => [`made-${i}`.padEnd(150, "x"), one]),
  );
};

test("a removal by a stolen computer that fills a whole list keeps no later one away", async () => {
  const { server, desk, laptop, kitchen } = await three();
  const counts = madeUp({ ...nothing });
  const one = { kind: "removes" as const, name: "Made up", at: Date.now(), counted: true as const };
  await forges(server, laptop, [{ ...one, about: made(1)[0] ?? "", counts }]);
  await rounds(1, desk, kitchen);
  await removes(server, desk, laptop, kitchen);
  await rounds(1, desk, kitchen);
  const next = await computerOn(server, "Next");
  await pairs(server, desk, next);
  await rounds(1, desk, kitchen);
  expect({
    laptop: [countsOn(desk, laptop.me.key), countsOn(kitchen, laptop.me.key)],
    next: [next.desk.trouble(), countsOn(kitchen, next.me.key)],
    failures: desk.failures,
  }).toEqual({ laptop: ["removed", "removed"], next: [undefined, "counts"], failures: [] });
}, 30_000);

test("sixteen made-up computers that say as much as they can don't stop the owner's", async () => {
  const { server, desk, laptop, kitchen, id, item } = await three();
  const one = { kind: "removes" as const, name: "Made up", at: Date.now(), counted: true as const };
  const counts = madeUp({ ...nothing });
  const seen = { copy: crypto.randomUUID(), n: 1, at: { ...nothing } };
  const projects = madeUp(seen);
  const theirs = Array.from({ length: 16 }, (_, i) => ({ me: newComputerKey(), name: `T${i}` }));
  for (const { me, name } of theirs) {
    good(await server.joins(me, name));
    good(await server.signed("POST", "/v1/computers/approve", { key: me.key, name }, laptop.me));
    const list = {
      by: me.key,
      n: 1,
      at: Date.now(),
      all: [{ ...one, about: laptop.me.key, counts }],
    };
    const says = { ...list, signature: signText(me, sayingText(server.address, list)) };
    good(await server.signed("POST", "/v1/says", says, me));
    const far = { key: me.key, at: Date.now(), projects };
    const mark = { ...far, signature: signText(me, markText(server.address, far)) };
    good(await server.signed("POST", "/v1/news", { mark }, me));
  }
  const lets = { kind: "trusts" as const, at: Date.now() };
  await forges(
    server,
    laptop,
    theirs.map(({ me, name }) => ({ ...lets, about: me.key, name })),
  );
  await rounds(1, desk, kitchen);
  for (const { me } of theirs)
    good(await server.signed("POST", "/v1/computers/remove", { key: me.key }, desk.me));
  await removes(server, desk, laptop, kitchen);
  await rounds(2, desk, kitchen);
  await desk.does(id, comment(item, "Still mine"));
  await rounds(1, kitchen);
  expect({
    laptop: [countsOn(desk, laptop.me.key), countsOn(kitchen, laptop.me.key)],
    trouble: [desk.desk.trouble(), kitchen.desk.trouble()],
    notes: notes(kitchen, id),
  }).toEqual({
    ...{ laptop: ["removed", "removed"], trouble: [undefined, undefined] },
    notes: ["Still mine"],
  });
}, 60_000);

test("settings as large as the server takes them can be read by every computer", async () => {
  const { server, desk, laptop } = await two();
  await rounds(1, desk, laptop);
  expect(await fills(server, laptop)).toBeGreaterThan(600_000);
  await rounds(1, desk);
  expect([desk.desk.trouble(), desk.store.preferences().tags.length]).toEqual([undefined, 5_000]);
}, 60_000);

test("a project's limit and copies stay on the server that it syncs with", async () => {
  const { desk, laptop, id } = await two();
  desk.net.down = true;
  limit(desk, id, 2);
  desk.desk.trust.wants({ copies: { [id]: [desk.me.key, laptop.me.key] } });
  desk.net.down = false;
  const other = await newServer("https://other.example");
  await desk.moves(other);
  const sent = desk.net.bodies.length;
  await desk.syncs(desk.project("Hen house and run", "HH").id);
  pause(desk, true);
  await rounds(2, desk);
  const there = await serverSays(desk);
  expect([there.paused, JSON.stringify(there).includes(id)]).toEqual([true, false]);
  expect(desk.net.bodies.slice(sent).join("")).not.toContain(id);
});

test("Hub says so where the server never takes a stricter limit, as another one is always first", async () => {
  const { desk, laptop, id } = await two();
  await rounds(1, desk, laptop);
  limit(desk, id, 1);
  desk.net.before = (request) =>
    is(request, "PUT", "/v1/settings")
      ? Response.json(
          { ok: false, reason: "moved", why: "Another one was first." },
          { status: 409 },
        )
      : undefined;
  await looks(desk);
  expect(await unsent(desk)).toBe("lists");
  desk.net.before = undefined;
  await rounds(1, desk, laptop);
  expect([await unsent(desk), laptop.own.returns]).toEqual([undefined, { [id]: 1 }]);
});
