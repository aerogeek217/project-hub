import { expect, test } from "vitest";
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
    "“Laptop” and “Desk” aren't confirmed on this computer, so a pause there doesn't stop agents here, and one here may not stop agents there. If you still use them, enter their codes here and this computer's code there, under Settings, Sync. Otherwise remove them here.";
  expect(await says(kitchen)).toEqual([undefined, here]);
  // Nothing is paused, so there is nothing to say on the others yet.
  for (const at of [desk, laptop]) expect(await says(at)).toEqual(quiet);

  pause(laptop, true);
  const there =
    "A pause on this computer doesn't reach “Kitchen”, so agents there may still be working. If you still use it, enter this computer's code there, under Settings, Sync. Otherwise remove it here.";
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
