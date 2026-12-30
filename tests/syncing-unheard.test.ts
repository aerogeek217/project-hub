import { expect, test } from "vitest";
import { canStillRemove, rowsOf } from "../apps/web/trustShown";
import { unconfirmedNote, unreachedNote } from "../packages/core/cloudSays";
import { computerOn, type On, two } from "./fixtures/syncDesk";
import { confirms, looks, pause, removes, rounds, three } from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * One of the owner's computers doesn't go by another one of theirs, as after a third one that
 * vouched for it joined again with a new code. Hub says so on both (B210, B106, S07).
 */
const statusOf = async (at: On) => (await at.asks({ type: "status" })).status;
const says = async (at: On) => {
  const status = await statusOf(at);
  return [unreachedNote(status), unconfirmedNote(status)];
};
const quiet = [undefined, undefined];

test("a pause that doesn't reach a computer says so, until the code is entered there", async () => {
  const { desk, laptop, kitchen } = await three();
  const all = [desk, laptop, kitchen];
  // The laptop and the kitchen never confirmed each other: the desk vouches for both.
  pause(laptop, true);
  await rounds(2, ...all);
  expect(all.map(({ own }) => own.paused)).toEqual([true, true, true]);
  for (const at of all) expect(await says(at)).toEqual(quiet);
  pause(laptop, false);
  await rounds(2, ...all);

  // The desk is set up again, and the owner enters its code on the laptop alone.
  await desk.rejoins(laptop);
  await looks(desk);
  await confirms(laptop, desk);
  for (const at of all) await at.knows();
  await rounds(3, ...all);
  const here =
    "You haven't confirmed “Laptop” and “Desk” on this computer yet, so pausing agents on one may not stop them on the others. Enter their codes here and this computer's code on each of them, in Settings under Sync, or remove any you no longer use. Read each code on the screen of the computer it belongs to.";
  expect(await says(kitchen)).toEqual([undefined, here]);
  // Nothing is paused, so there is nothing to say on the others yet.
  for (const at of [desk, laptop]) expect(await says(at)).toEqual(quiet);

  pause(laptop, true);
  const there =
    "You haven't confirmed this computer on “Kitchen” yet, so pausing here won't stop the agents there. Enter this computer's code there, in Settings under Sync, or remove “Kitchen” if you no longer use it.";
  await looks(laptop);
  expect(await says(laptop)).toEqual([there, undefined]);
  await rounds(2, ...all);
  expect(all.map(({ own }) => own.paused)).toEqual([true, true, false]);
  for (const at of [desk, laptop]) expect(await says(at)).toEqual([there, undefined]);

  await confirms(kitchen, laptop);
  await looks(kitchen);
  expect(await says(kitchen)).toEqual(quiet);
  expect(kitchen.own.paused).toBe(true);
  // The window hears that the note is over there as well, once that computer has looked.
  laptop.later(11 * 60_000);
  laptop.own.news = 0;
  await looks(laptop);
  expect(await says(laptop)).toEqual(quiet);
  expect(laptop.own.news).toBeGreaterThan(0);
  await rounds(1, ...all);
  for (const at of all) expect(await says(at)).toEqual(quiet);
});

test("nothing is said where the owner entered the codes on each of them", async () => {
  const { desk, laptop, kitchen } = await three();
  const all = [desk, laptop, kitchen];
  const vouched = (at: On, of: On) =>
    at.desk.trust.view(at.name, at.me.key)?.computers.find(({ key }) => key === of.me.key);
  expect(vouched(laptop, kitchen)).toMatchObject({ confirmedThis: false, throughOther: true });
  await confirms(laptop, kitchen);
  await confirms(kitchen, laptop);
  await rounds(2, ...all);
  expect(vouched(laptop, kitchen)).toMatchObject({ confirmedThis: true });
  expect(vouched(laptop, kitchen)).not.toHaveProperty("throughOther");
  await desk.rejoins(laptop);
  await looks(desk);
  await confirms(laptop, desk);
  for (const at of all) await at.knows();
  await rounds(3, ...all);
  pause(laptop, true);
  await rounds(2, ...all);
  expect(all.map(({ own }) => own.paused)).toEqual([true, true, true]);
  for (const at of all) expect(await says(at)).toEqual(quiet);
});

test("a computer that joined and isn't confirmed yet is named, and one that was removed isn't", async () => {
  const { server, desk, laptop, kitchen } = await three();
  await desk.rejoins(laptop);
  await looks(desk);
  for (const at of [desk, laptop, kitchen]) await at.knows();
  await rounds(2, laptop, kitchen);
  expect((await statusOf(laptop)).unconfirmed).toEqual(["Desk"]);
  await confirms(laptop, desk);
  await looks(laptop);
  expect((await statusOf(laptop)).unconfirmed).toBeUndefined();
  pause(laptop, true);
  await rounds(2, laptop, kitchen);
  expect((await statusOf(laptop)).unreached).toEqual(["Kitchen"]);
  await removes(server, laptop, kitchen, desk);
  await laptop.knows();
  await looks(laptop);
  expect(await statusOf(laptop)).not.toHaveProperty("unreached");
});

test("a computer on which nothing syncs any more still says whom its pause doesn't reach", async () => {
  const { desk, laptop, kitchen, id } = await three();
  const all = [desk, laptop, kitchen];
  await desk.rejoins(laptop);
  await looks(desk);
  await confirms(laptop, desk);
  for (const at of all) await at.knows();
  await rounds(3, ...all);
  await laptop.asks({ type: "stop", projectId: id }, () => laptop.asked.at(-1)?.answers[0]);
  expect(await laptop.shows(id)).toMatchObject({ is: "off" });
  await rounds(2, ...all);
  pause(laptop, true);
  await rounds(2, ...all);
  // Its pause goes to the others all the same.
  expect(all.map(({ own }) => own.paused)).toEqual([true, true, false]);
  expect((await statusOf(laptop)).unreached).toEqual(["Kitchen"]);
  expect((await statusOf(kitchen)).unconfirmed).toEqual(["Laptop", "Desk"]);
});

test("the window hears once a computer that it read as not confirmed turns out to be", async () => {
  const { server, desk, laptop } = await two();
  await rounds(2, desk, laptop);
  const tower = await computerOn(server, "Tower");
  good(await server.joins(tower.me, tower.name));
  const lets = { key: tower.me.key, name: "Tower" };
  good(await server.signed("POST", "/v1/computers/approve", lets, desk.me));
  await desk.knows();
  await confirms(desk, tower);
  // Settings asks the server who is in, before the laptop has looked at what the desk says of it.
  await laptop.knows();
  expect((await statusOf(laptop)).unconfirmed).toEqual(["Tower"]);
  laptop.own.news = 0;
  await looks(laptop);
  expect(laptop.own.news).toBeGreaterThan(0);
  expect(await says(laptop)).toEqual(quiet);
});

/** The names beside which the Sync page has a button to remove them. */
function removable(at: On): string[] {
  const { name, me, address } = at;
  const trust = at.desk.trust.view(name, me.key);
  const base = { state: "joined" as const, address, name, key: me.key, fresh: [] };
  const none = { agents: [], freshAgents: [], projects: [] };
  const rows = rowsOf({
    ...base,
    ...none,
    computers: [...at.computers()],
    ...(trust && { trust }),
  });
  const inside = rows.inside.filter(({ key }) => key !== me.key);
  const all = [...inside, ...rows.out.filter(canStillRemove)].map((one) => one.name);
  return [...new Set(all)].sort();
}
test("whoever a note asks to remove can be removed, also once it left by itself (PH-174)", async () => {
  const { server, desk, laptop, kitchen } = await three();
  const all = [desk, laptop, kitchen];
  // The kitchen knew both only through the desk's old key.
  await desk.rejoins(laptop);
  await looks(desk);
  await confirms(laptop, desk);
  for (const at of all) await at.knows();
  await rounds(3, ...all);
  expect((await statusOf(kitchen)).unconfirmed).toEqual(["Laptop", "Desk"]);
  // The laptop leaves the server, and nobody else said that it's out.
  good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, laptop.me));
  await kitchen.knows();
  await looks(kitchen);
  expect((await statusOf(kitchen)).unconfirmed?.sort()).toEqual(["Desk", "Laptop"]);
  expect(removable(kitchen)).toEqual(["Desk", "Laptop"]);
  // Whatever the server lists.
  const listed = kitchen.computers();
  kitchen.lists(listed.filter(({ key }) => key !== laptop.me.key));
  expect((await statusOf(kitchen)).unconfirmed?.sort()).toEqual(["Desk", "Laptop"]);
  expect(removable(kitchen)).toEqual(["Desk", "Laptop"]);
  kitchen.lists(listed);

  await kitchen.desk.trusts.removes(laptop.me.key, laptop.name, []);
  await looks(kitchen);
  expect((await statusOf(kitchen)).unconfirmed).toEqual(["Desk"]);
  expect(removable(kitchen)).not.toContain("Laptop");
  await confirms(kitchen, desk);
  await looks(kitchen);
  expect(await says(kitchen)).toEqual(quiet);
});

test("what the server says of who is in doesn't take the note away", async () => {
  const { server, desk, laptop, kitchen } = await three();
  await desk.rejoins(laptop);
  await looks(desk);
  await confirms(laptop, desk);
  for (const at of [desk, laptop, kitchen]) await at.knows();
  await rounds(3, desk, laptop, kitchen);
  pause(laptop, true);
  await rounds(2, desk, laptop, kitchen);
  type Listed = { key: string; name: string; removed?: number; removedBy?: string };
  /** The computers as the server lists them to that one, with something changed. */
  const listed = async (at: On, make: (one: Listed) => Listed[]) => {
    const { signed } = server;
    server.signed = async (...sent) => {
      const reply = await signed(...sent);
      reply.computers = (reply.computers as Listed[]).flatMap(make);
      return reply;
    };
    await at.knows();
    server.signed = signed;
    await looks(at);
    const { unreached, unconfirmed } = await statusOf(at);
    return { unreached, unconfirmed };
  };
  const removed = { removed: Date.now(), removedBy: laptop.me.key };
  const ways: ((name: string) => (one: Listed) => Listed[])[] = [
    (name) => (one) => (one.name === name ? [] : [one]),
    (name) => (one) => [one.name === name ? { ...one, ...removed } : one],
    (name) => (one) => [one.name === name ? { ...one, name: "Somebody" } : one],
  ];
  const [honest, there] = [await statusOf(laptop), (await statusOf(kitchen)).unconfirmed];
  expect([honest.unreached, there]).toEqual([["Kitchen"], ["Laptop", "Desk"]]);
  for (const way of ways) {
    expect(await listed(laptop, way("Kitchen"))).toEqual({ unreached: ["Kitchen"] });
    // The kitchen went by the laptop before, and has that in writing. The desk's new key is new.
    const { unconfirmed = [] } = await listed(kitchen, way("Laptop"));
    expect([...unconfirmed].sort()).toEqual(["Desk", "Laptop"]);
  }
  // With nobody else in the list, a computer still knows that nobody hears it.
  expect(await listed(laptop, (one) => (one.key === laptop.me.key ? [one] : []))).toEqual({
    unreached: ["Kitchen"],
  });
  // Once the owner removes it, that is signed, and the note is over whatever the server lists.
  await removes(server, laptop, kitchen, desk);
  expect(await listed(laptop, ({ removed: _, ...one }) => [one])).toEqual({});
});
