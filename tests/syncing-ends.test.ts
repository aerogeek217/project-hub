import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { evaluationRoot, pictureDesk } from "../apps/desktop/evaluation";
import type { SyncReply } from "../packages/contracts/syncing";
import { syncFailed, waitsWords } from "../packages/core/syncPrompts";
import { newComputerKey } from "../packages/platform/signing";
import { png } from "./fixtures/pictures";
import {
  brokenConnection,
  computerOn,
  newServer,
  type On,
  pairs,
  refusedConnection,
  two,
} from "./fixtures/syncDesk";
import { countsOn, removes } from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * Where a copy, a move or a question used to lead nowhere: an answer that got lost, another server, a
 * full disk, half a copy (B106). Each ends in something that works, or in words that say what to do.
 */
const comment = (id: string, note: string) => ({ type: "comment", id, note });
const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
const looks = async (...all: On[]) => {
  for (let n = 0; n < 3; n++) for (const at of all) await at.desk.look();
};
const start = (projectId: string, computers: string[] = []) => ({
  ...{ type: "start" as const, projectId, computers, cloudWork: false },
});
const bring = (projectId: string) => ({ type: "bring" as const, projectId });
const settle = (projectId: string) => ({ type: "settle" as const, projectId });
const stop = (projectId: string) => ({ type: "stop" as const, projectId });
const others = async (at: On) => (await at.asks({ type: "status" })).status.others;
const textOf = (reply: SyncReply) => (reply.ok ? undefined : reply.text);
const ends = (request: Request, end: string) => new URL(request.url).pathname.endsWith(end);
const newer = (at: On) => at.net.sent.filter((one) => one.includes("/newer")).length;
const hereOnly = "Keep it here only";
const elsewhere = () => newServer("https://other.example");
/** The request gets there, its answer doesn't, and from then on there's no connection. */
const loses = (at: On, end: string) => {
  at.net.after = (request) => {
    if (!ends(request, end)) return;
    at.net.down = true;
    throw brokenConnection();
  };
};
/** The laptop had it to itself and changed it, and so did the desk, which took it back. */
async function apart() {
  const it = await two();
  const { desk, laptop, id, item } = it;
  good(await laptop.desk.copying.away(id, true));
  await looks(desk);
  await laptop.does(id, comment(item, "Laptop's"));
  good(await desk.desk.copying.takeBack(id));
  await desk.does(id, comment(item, "Desk's"));
  await looks(laptop);
  expect(laptop.mode(id)).toBe("stopped");
  return it;
}

test("a project on its way back can't be changed here until Hub knows whether it got there", async () => {
  const { desk, laptop, id, item } = await two();
  good(await laptop.desk.copying.away(id, true));
  await looks(desk);
  await laptop.does(id, comment(item, "Alone"));
  loses(laptop, "/moves");
  good(await laptop.asks(start(id), "Start syncing"));
  await laptop.desk.copying.goesOn(id);
  await laptop.desk.look();
  const wrote = await laptop.does(id, comment(item, "On the laptop")).then(
    () => "saved",
    () => "refused",
  );
  // For everybody else it's back, and they go on with it.
  await looks(desk);
  await desk.does(id, comment(item, "On the desk"));
  laptop.net.after = undefined;
  laptop.net.down = false;
  await looks(laptop, desk);
  expect([wrote, laptop.mode(id), laptop.why(id)?.doubt]).toEqual(["refused", "on", undefined]);
  expect(notes(laptop, id)).toEqual(["Alone", "On the desk"]);
});

test("a first copy that got there syncs, also where the answer was lost and then the connection", async () => {
  const { desk } = await two();
  const { id } = desk.project("Glass sailing", "GL");
  loses(desk, "/copied");
  good(await desk.asks(start(id), "Start syncing"));
  await desk.desk.copying.goesOn(id);
  await desk.desk.look();
  desk.net.after = undefined;
  desk.net.down = false;
  await looks(desk);
  // Nobody else has ever seen this project.
  expect([desk.mode(id), await desk.shows(id)]).toEqual(["on", { is: "current" }]);
});

test("the same where this computer's version took the place of the server's", async () => {
  const { laptop, id } = await apart();
  loses(laptop, "/copied");
  good(await laptop.asks(settle(id), "Use this computer's version"));
  await laptop.desk.copying.goesOn(id);
  await laptop.desk.look();
  laptop.net.after = undefined;
  laptop.net.down = false;
  await looks(laptop);
  expect([laptop.mode(id), laptop.why(id)?.doubt]).toEqual(["on", undefined]);
});

test("a computer that goes to another server can sync its projects there", async () => {
  const { desk, id } = await two();
  desk.leaves();
  good(await desk.asks(stop(id), hereOnly));
  await desk.moves(await elsewhere());
  await desk.desk.trusts.joins();
  await looks(desk);
  good(await desk.asks(start(id), "Start syncing"));
  await looks(desk);
  // It's the only computer there, and everything in the project was written on it.
  expect([desk.mode(id), desk.why(id)?.doubt]).toEqual(["on", undefined]);
});

test("the same where a third one that isn't there worked on the project", async () => {
  const { server, desk, laptop, id, item } = await two();
  // Only the laptop's owner typed the kitchen's code, so the desk knows it through the laptop alone.
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, laptop, kitchen);
  await looks(laptop, desk, kitchen);
  good(await kitchen.desk.copying.brings(id));
  await kitchen.does(id, comment(item, "From the kitchen"));
  await looks(desk, laptop);
  expect(notes(desk, id)).toEqual(["From the kitchen"]);
  const to = await elsewhere();
  for (const at of [desk, laptop]) at.leaves();
  good(await desk.asks(stop(id), hereOnly));
  good(await laptop.asks(stop(id), hereOnly));
  await desk.moves(to);
  await laptop.moves(to, newComputerKey());
  await pairs(to, desk, laptop);
  good(await desk.asks(start(id, [laptop.me.key]), "Start syncing"));
  await looks(desk, laptop);
  await desk.does(id, comment(item, "On the new server"));
  await looks(desk, laptop);
  const all = ["From the kitchen", "On the new server"];
  for (const at of [desk, laptop]) {
    expect([at.mode(id), at.why(id)?.doubt]).toEqual(["on", undefined]);
    expect(notes(at, id)).toEqual(all);
  }
});

test("another server hears of no project that doesn't sync there, also where a computer was removed before", async () => {
  const { server, desk, laptop, kitchen, id, item } = await three();
  const { id: stays } = desk.project("Hen house and run", "HH");
  await desk.syncs(stays);
  await laptop.does(id, comment(item, "From the laptop"));
  await rounds(1, laptop, desk, kitchen);
  await removes(server, desk, laptop, kitchen);
  await rounds(1, desk, kitchen);
  for (const at of [desk, kitchen]) {
    at.leaves();
    good(await at.asks(stop(id), hereOnly));
  }
  const other = await elsewhere();
  const sent = desk.net.bodies.length;
  await desk.moves(other);
  await kitchen.moves(other, newComputerKey());
  await pairs(other, desk, kitchen);
  await rounds(1, desk, kitchen);
  const said = () => desk.net.bodies.slice(sent).join("");
  // The owner's removal goes along, without the projects.
  expect(said()).toContain(laptop.me.key);
  expect([id, stays].filter((one) => said().includes(one))).toEqual([]);
  // What the laptop did before it was removed still counts once a project syncs there.
  good(await desk.asks(start(id, [kitchen.me.key]), "Start syncing"));
  await rounds(2, desk, kitchen);
  for (const at of [desk, kitchen]) {
    expect([at.mode(id), at.why(id)?.doubt]).toEqual(["on", undefined]);
    expect([notes(at, id), countsOn(at, laptop.me.key)]).toEqual([["From the laptop"], "removed"]);
    expect([at.desk.trouble(), at.failures]).toEqual([undefined, []]);
  }
  expect(said()).not.toContain(stays);
});

test("but nobody who is on that server counts by that", async () => {
  const { server, desk, laptop, id, item } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, laptop, kitchen);
  await looks(laptop, desk, kitchen);
  good(await kitchen.desk.copying.brings(id));
  await kitchen.does(id, comment(item, "From the kitchen"));
  await looks(desk);
  const to = await elsewhere();
  desk.leaves();
  good(await desk.asks(stop(id), hereOnly));
  await desk.moves(to);
  // The kitchen joined there with the key that it had, and the owner hasn't typed its code yet.
  good(await to.joins(kitchen.me, "Kitchen"));
  const next = { key: kitchen.me.key, name: "Kitchen" };
  good(await to.signed("POST", "/v1/computers/approve", next, desk.me));
  await kitchen.moves(to, kitchen.me);
  for (const one of [desk, kitchen]) await one.knows();
  await desk.desk.trusts.joins();
  good(await desk.asks(start(id), "Start syncing"));
  await looks(desk);
  const counts = () =>
    desk.desk.trust.view("Desk", desk.me.key)?.computers.find(({ key }) => key === kitchen.me.key)
      ?.counts;
  expect([counts(), desk.mode(id), desk.why(id)?.doubt]).toEqual(["unknown", "stopped", "unknown"]);
  // Hub says that its code is needed, and that's all it takes.
  await desk.desk.trusts.lets(kitchen.me.key, "Kitchen");
  await looks(desk);
  expect([counts(), desk.mode(id)]).toEqual(["counts", "on"]);
});

test("the pictures go to the other server too, without a restart of Hub", async () => {
  const { desk, laptop, id } = await two();
  const root = evaluationRoot(desk.dir, "Project Hub");
  const { request } = pictureDesk({ root, catalog: desk.store, through: desk.desk.through });
  const [picture, bug] = [png(0x40), crypto.randomUUID()];
  const digest = createHash("sha256").update(picture).digest("hex");
  const report = { id: bug, projectId: id, title: "It sticks", description: "" };
  await request({ type: "report", ...report, pictures: [picture] });
  const kept = { projectId: id, request: bug, image: 0, digest };
  await request({ type: "keep", id: crypto.randomUUID(), ...kept });
  await looks(desk, laptop);
  expect(!!laptop.store.picture(digest)).toBe(true);
  // In the app one desk goes on all the while, whatever server this computer is in.
  const same = laptop.desk;
  same.stop = () => {};
  laptop.leaves();
  await same.look();
  good(await same.copying.settles.alone(id));
  const to = await elsewhere();
  await laptop.moves(to);
  await same.trusts.joins();
  await same.look();
  good(await same.copying.start(id, { address: to.address }));
  for (let n = 0; n < 6; n++) await same.look();
  expect([laptop.mode(id), to.pictures(id).get(digest).ok]).toEqual(["on", true]);
});

test.each([true, false])(
  "what the other computer syncs with the new server can be had here (chosen there: %s)",
  async (isChosen) => {
    const { desk, laptop, id } = await two();
    good(await desk.desk.copying.away(id, true));
    await looks(laptop);
    const to = await elsewhere();
    for (const at of [desk, laptop]) at.leaves();
    await desk.moves(to);
    await laptop.moves(to, newComputerKey());
    await pairs(to, desk, laptop);
    good(await desk.asks(start(id, isChosen ? [laptop.me.key] : []), "Start syncing"));
    await looks(desk, laptop);
    await looks(desk, laptop);
    expect(desk.mode(id)).toBe("on");
    if (!isChosen) {
      // The desk has started to sync, so to say that again would lead nowhere.
      expect(await laptop.shows(id)).toEqual({ is: "closed", text: syncFailed.comesFrom });
      expect(await others(laptop)).toMatchObject([{ id }]);
      good(await laptop.asks(bring(id)));
      await looks(laptop);
    }
    // Nothing was changed here since, so there was nothing to ask.
    expect(laptop.asked).toEqual([]);
    expect(await laptop.shows(id)).toEqual({ is: "current" });
  },
);

test("a copy that breaks here isn't downloaded at each look, and keeps no other project waiting", async () => {
  const { desk, laptop } = await two();
  const { id } = desk.project("Glass sailing", "GL");
  await desk.syncs(id);
  desk.desk.wants({ copies: { [id]: [desk.me.key, laptop.me.key] } });
  await looks(desk);
  const { arrive } = laptop.sync;
  laptop.sync.arrive = (...of) => {
    if (of[0] === id) throw Error("database or disk is full");
    return arrive(...of);
  };
  const mine = laptop.project("Mine alone", "MI");
  laptop.net.before = (request) => {
    if (ends(request, "/copied")) throw brokenConnection();
  };
  good(await laptop.desk.copying.start(mine.id, { address: laptop.address }));
  await laptop.desk.copying.goesOn(mine.id);
  laptop.net.before = undefined;
  const from = newer(laptop);
  for (let n = 0; n < 6; n++) await laptop.desk.look();
  const [one] = await others(laptop);
  expect({
    downloads: newer(laptop) - from,
    says: one?.text !== undefined,
    mine: laptop.mode(mine.id),
  }).toEqual({ downloads: 1, says: true, mine: "on" });
});

test.each([
  ["older", "that a newer Hub wrote in", "Update Hub on this computer"],
  ["damaged", "that is damaged on the server", syncFailed.damaged],
])("%s: a project %s says so, and isn't asked for at each look", async (reason, _, words) => {
  const { desk, laptop } = await two();
  const { id } = desk.project("Glass sailing", "GL");
  await desk.syncs(id);
  desk.desk.wants({ copies: { [id]: [desk.me.key, laptop.me.key] } });
  await looks(desk);
  const from = newer(laptop);
  laptop.net.before = (request) =>
    request.url.includes("/newer")
      ? Response.json({ ok: false, reason, why: "Not to be read here" }, { status: 409 })
      : undefined;
  for (let n = 0; n < 6; n++) await laptop.desk.look();
  const asked = newer(laptop) - from;
  const [one] = await others(laptop);
  const text = textOf(await laptop.asks(bring(id)));
  const says = expect.stringContaining(words);
  expect({ asked, one: one?.text, text }).toEqual({ asked: 1, one: says, text: says });
});

test("a project of which the server doesn't give what is new isn't up to date", async () => {
  const { desk, laptop, id, item } = await two();
  laptop.net.before = (request) =>
    request.url.includes("/newer")
      ? Response.json({ ok: false, reason: "limited" }, { status: 429 })
      : undefined;
  await desk.does(id, comment(item, "New"));
  await looks(laptop);
  // The list of projects says that there is more.
  const there = laptop.desk.last()?.projects.find((one) => one.id === id)?.at.revision;
  expect(there).toBeGreaterThan(laptop.at(id).revision);
  expect(await laptop.shows(id)).toEqual({ is: "closed", text: syncFailed.late });
  laptop.net.before = undefined;
  await looks(laptop);
  expect(await laptop.shows(id)).toEqual({ is: "current" });
});

test("a first copy that can't go on says why, and not Syncing for ever", async () => {
  const { laptop } = await two();
  const { id } = laptop.project("Glass sailing", "GL");
  laptop.net.before = (request) => {
    if (ends(request, "/copy")) throw brokenConnection();
  };
  good(await laptop.asks(start(id), "Start syncing"));
  await laptop.desk.copying.goesOn(id);
  // The clock of this computer is wrong, and the server takes nothing from it.
  laptop.net.before = () => Response.json({ ok: false, reason: "clock" }, { status: 401 });
  await looks(laptop);
  expect(laptop.desk.trouble()).toEqual({ why: "clock", until: undefined });
  expect(await laptop.shows(id)).toEqual({ is: "closed", text: waitsWords("clock") });
});

test("Get a copy of a project that the owner took out of Hub here says that first", async () => {
  const { desk, laptop, id, item } = await two();
  good(await laptop.desk.copying.settles.alone(id));
  await laptop.does(id, comment(item, "Only here"));
  await desk.does(id, comment(item, "On the desk"));
  laptop.store.remove(id);
  await looks(desk, laptop);
  expect(await others(laptop)).toMatchObject([{ id }]);
  // They have just pressed that, and Hub asked nothing.
  const reply = await laptop.asks(bring(id), "Use the server's version");
  expect(laptop.asked).toEqual([]);
  expect(textOf(reply)).toBe(syncFailed.removed);
});

test("one that couldn't come while it was out of Hub comes once it's back", async () => {
  const { desk, laptop, id } = await two();
  for (const at of [laptop, desk]) {
    at.leaves();
    good(await at.asks(stop(id), hereOnly));
  }
  const to = await elsewhere();
  await desk.moves(to);
  await laptop.moves(to, newComputerKey());
  await pairs(to, desk, laptop);
  laptop.store.remove(id);
  good(await desk.asks(start(id, [laptop.me.key]), "Start syncing"));
  await looks(desk, laptop);
  await looks(desk, laptop);
  expect([desk.mode(id), laptop.mode(id)]).toEqual(["on", "here"]);
  laptop.store.putBack(id);
  await looks(laptop);
  expect(laptop.mode(id)).toBe("on");
});

test("a change without an answer is still there once the project goes on here", async () => {
  const { laptop, id, item } = await two();
  laptop.net.before = (request) => {
    if (ends(request, "/changes")) throw brokenConnection();
  };
  await expect(laptop.does(id, comment(item, "What the owner wrote"))).rejects.toMatchObject({
    closed: "unsure",
  });
  laptop.net.before = undefined;
  laptop.leaves();
  await looks(laptop);
  expect(laptop.sync.waiting()).toEqual([id]);
  good(await laptop.asks(stop(id), hereOnly));
  expect(notes(laptop, id)).toEqual(["What the owner wrote"]);
});

test("the question before a project goes back says who gets it", async () => {
  const { desk, laptop, id, item } = await two();
  good(await laptop.asks(stop(id), "Keep a copy to read"));
  await looks(desk);
  await laptop.does(id, comment(item, "Written alone"));
  good(await laptop.asks(start(id), "Start syncing"));
  await looks(laptop, desk);
  expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["Written alone"]]);
  expect(laptop.asked.at(-1)?.detail).toContain("Desk");
  expect(laptop.asked.at(-1)?.detail).not.toContain("None of your other computers gets a copy.");
});

test("Check again says that the server has nothing of it, not that it can't be reached", async () => {
  const { server, desk, id } = await two();
  server.storage(id).empties();
  server.restart();
  desk.later(31 * 60_000);
  await looks(desk);
  expect(desk.why(id)?.doubt).toBe("behind");
  const reply = await desk.asks(settle(id), "Check again");
  expect(textOf(reply)).toBe(syncFailed.missing);
});

test("a computer that has nothing of a project isn't told that it has more than the server", async () => {
  const { server, desk, id, item } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  good(await kitchen.desk.copying.brings(id));
  await kitchen.does(id, comment(item, "One"));
  const back = server.keeps(id);
  await kitchen.does(id, comment(item, "Two"));
  await looks(desk);
  await desk.desk.trusts.removes(kitchen.me.key, "Kitchen", []);
  await looks(desk);
  back();
  server.cold();
  const tower = await computerOn(server, "Tower");
  await pairs(server, desk, tower);
  const text = textOf(await tower.asks(bring(id)));
  expect(tower.mode(id)).toBeUndefined();
  expect(text).not.toContain("Your server has less of it than this computer");
});

test("half a copy of a computer that is gone doesn't keep the one that has the project from syncing", async () => {
  const { desk, laptop, id, item } = await two();
  good(await laptop.asks(stop(id), "Delete it from the server"));
  await laptop.does(id, comment(item, "Alone"));
  await looks(desk);
  desk.net.before = (request) => {
    if (!ends(request, "/copied")) return;
    desk.net.down = true;
    throw brokenConnection();
  };
  good(await desk.asks({ type: "takeBack", projectId: id }, "Take it back"));
  await desk.desk.copying.goesOn(id);
  expect(desk.mode(id)).toBe("first");
  // The desk never comes back. The laptop had the project to itself, with all that's new in it.
  good(await laptop.asks(start(id), "Start syncing"));
  await looks(laptop);
  expect([laptop.mode(id), laptop.why(id)?.doubt]).toEqual(["on", undefined]);
});

const is = (request: Request, method: string, end: string) =>
  request.method === method && new URL(request.url).pathname.endsWith(end);
const failsInside = () =>
  Response.json({ ok: false, reason: "internal", why: "It failed" }, { status: 500 });

/** Looks with eleven minutes between them, so that everything that is due goes out. */
const rounds = async (n: number, ...all: On[]) => {
  for (let i = 0; i < n; i++)
    for (const at of all) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
};
/** A server, a desk, a laptop and a kitchen, all with the same project. */
async function three() {
  const all = await two();
  const kitchen = await computerOn(all.server, "Kitchen");
  await pairs(all.server, all.desk, kitchen);
  good(await kitchen.desk.copying.brings(all.id));
  await rounds(2, all.desk, all.laptop, kitchen);
  return { ...all, kitchen };
}
test("a project taken back by a computer that joined again goes on everywhere", async () => {
  const { desk, laptop, kitchen, id, item } = await three();
  await laptop.does(id, comment(item, "On the laptop"));
  await rounds(1, desk, laptop, kitchen);
  good(await desk.asks({ type: "stop", projectId: id }, "Delete it from the server"));
  await rounds(1, desk, laptop, kitchen);
  await laptop.rejoins(desk);
  await desk.desk.trusts.lets(laptop.me.key, "Laptop");
  await kitchen.desk.trusts.lets(laptop.me.key, "Laptop");
  await rounds(2, laptop, desk, kitchen);
  good(await laptop.asks({ type: "takeBack", projectId: id }, "Take it back"));
  await rounds(3, laptop, kitchen);
  await rounds(3, desk, laptop, kitchen);
  expect([laptop.mode(id), kitchen.mode(id), desk.mode(id)]).toEqual(["on", "on", "stopped"]);
  await desk.asks({ type: "settle", projectId: id }, "Use the server's version");
  await rounds(3, desk, laptop, kitchen);
  expect(desk.mode(id)).toBe("on");
});

test("a computer that joins while a first copy is halfway can get the project", async () => {
  const { desk, laptop, id, item } = await two();
  await laptop.does(id, comment(item, "On the laptop"));
  await rounds(1, desk, laptop);
  const to = await newServer("https://other.example");
  for (const at of [desk, laptop]) {
    at.leaves();
    good(await at.asks({ type: "stop", projectId: id }, "Keep it here only"));
  }
  await desk.moves(to);
  await desk.desk.trusts.joins();
  await rounds(1, desk);
  desk.net.before = (request) => {
    if (is(request, "POST", "/copied")) throw brokenConnection();
  };
  good(await desk.asks(start(id), "Start syncing"));
  await rounds(1, desk);
  await laptop.moves(to, newComputerKey());
  await pairs(to, desk, laptop);
  await rounds(2, laptop, desk);
  desk.net.before = undefined;
  await rounds(2, desk, laptop);
  expect(desk.mode(id)).toBe("on");
  await laptop.asks({ type: "bring", projectId: id });
  await rounds(3, desk, laptop);
  expect(laptop.mode(id)).toBe("on");
});

test("a change that was out while the project left doesn't bar the way back", async () => {
  const { desk, laptop, id, item } = await two();
  await rounds(1, desk, laptop);
  good(await desk.asks({ type: "stop", projectId: id }, "Delete it from the server"));
  const gate = () => {
    let open = () => {};
    const wait = new Promise<void>((done) => {
      open = done;
    });
    return { open, wait };
  };
  const [news, change] = [gate(), gate()];
  const soon = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  laptop.net.before = async (request) => {
    if (is(request, "POST", "/v1/news")) await news.wait;
    if (!is(request, "POST", "/changes")) return;
    laptop.net.before = undefined;
    await change.wait;
    throw brokenConnection();
  };
  const look = laptop.desk.look();
  await soon(20);
  const wrote = laptop.does(id, comment(item, "Written on the laptop")).catch(() => undefined);
  await soon(20);
  news.open();
  await Promise.race([look, soon(300)]);
  change.open();
  await Promise.all([look, wrote]);
  laptop.restarts();
  await rounds(4, laptop);
  expect(laptop.mode(id)).toBe("away");
  // The desk is lost.
  const took = await laptop
    .asks({ type: "takeBack", projectId: id }, "Take it back")
    .then(({ ok }) => ok, String);
  expect([took, laptop.sync.waiting()]).toEqual([true, []]);
});

test("a computer that missed the last change says that the project is on another one", async () => {
  const { desk, laptop, kitchen, id, item } = await three();
  await desk.does(id, comment(item, "New"));
  await rounds(1, desk, kitchen);
  good(await desk.asks({ type: "stop", projectId: id }, "Delete it from the server"));
  await rounds(4, laptop, desk, kitchen);
  await laptop.asks({ type: "settle", projectId: id }, "Check again");
  await rounds(2, laptop, desk, kitchen);
  expect([kitchen.mode(id), laptop.mode(id)]).toEqual(["away", "away"]);
});

test.each([
  ["POST", "/copied"],
  ["PUT", "/copy"],
])("a server that fails at %s %s each time is said", async (method, end) => {
  const { desk } = await two();
  const { id } = desk.project("Glass sailing", "GL");
  desk.net.before = (request) => (is(request, method, end) ? failsInside() : undefined);
  good(await desk.asks(start(id), "Start syncing"));
  await rounds(6, desk);
  expect(desk.net.sent.filter((one) => one.includes(end)).length).toBeGreaterThan(2);
  expect(await desk.shows(id)).toEqual({ is: "closed", text: syncFailed.fails });
  desk.net.before = undefined;
  await rounds(1, desk);
  expect(await desk.shows(id)).toEqual({ is: "current" });
});

test("a copy that goes on after its connection was gone is on its way again", async () => {
  const { desk } = await two();
  const { id } = desk.project("Glass sailing", "GL");
  let tries = 0;
  const shown: unknown[] = [];
  desk.net.before = async (request) => {
    if (!is(request, "PUT", "/copy")) return;
    tries++;
    if (tries < 3) throw refusedConnection();
    if (tries > 3) shown.push(await desk.shows(id));
  };
  good(await desk.asks(start(id), "Start syncing"));
  await rounds(4, desk);
  expect(shown.length).toBeGreaterThan(0);
  expect(shown).toEqual(shown.map(() => ({ is: "sending" })));
  expect(await desk.shows(id)).toEqual({ is: "current" });
});

test("a project with a change that the server fails to take isn't up to date", async () => {
  const { desk, id, item } = await two();
  desk.net.before = (request) => (is(request, "POST", "/changes") ? failsInside() : undefined);
  await desk.does(id, comment(item, "Waits")).catch(() => undefined);
  await rounds(6, desk);
  expect(desk.sync.waiting()).toEqual([id]);
  expect(await desk.shows(id)).toEqual({ is: "closed", text: syncFailed.fails });
  desk.net.before = undefined;
  await rounds(1, desk);
  expect([await desk.shows(id), notes(desk, id)]).toEqual([{ is: "current" }, ["Waits"]]);
});

test("a way back that got there without an answer doesn't stop the project", async () => {
  const { desk, laptop, id, item } = await two();
  good(await laptop.desk.copying.away(id, true));
  await rounds(1, desk);
  await laptop.does(id, comment(item, "Alone"));
  laptop.net.after = (request) => {
    if (!is(request, "POST", "/moves")) return;
    laptop.net.down = true;
    throw brokenConnection();
  };
  good(await laptop.asks(start(id), "Start syncing"));
  await laptop.desk.copying.goesOn(id);
  await rounds(1, desk);
  expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["Alone"]]);
  good(await desk.asks({ type: "stop", projectId: id }, "Keep a copy to read"));
  await rounds(1, desk);
  laptop.net.after = undefined;
  laptop.net.down = false;
  await rounds(3, laptop, desk);
  expect([laptop.mode(id), laptop.why(id)?.doubt]).toEqual(["away", undefined]);
});
