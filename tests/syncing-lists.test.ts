import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { settingsChain } from "../apps/desktop/trusting";
import type { Saying } from "../packages/contracts/sync";
import { sayingText, sharedText } from "../packages/core/synced";
import { chainOf } from "../packages/core/trust";
import { newComputerKey, signText } from "../packages/platform/signing";
import {
  brokenConnection,
  computerOn,
  folder,
  limitsOf,
  newServer,
  type On,
  pairs,
  two,
} from "./fixtures/syncDesk";
import { type Cloud, good } from "./server/fixtures/cloud";
import { shared } from "./server/fixtures/computer";

/*
 * What all of the owner's computers share, with a server or a computer that can't be trusted, or one
 * that was put back to an earlier state: whom they trust, the pause, the limits and the copies (B106).
 */
const comment = (id: string, note: string) => ({ type: "comment", id, note });
const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
const serverSays = async (at: On) => {
  const reply = await (await at.desk.server())?.settings();
  if (!reply || "reason" in reply || !reply.settings) throw Error("It has none");
  const { settings, key } = reply.settings;
  return { ...settings, ...limitsOf(settings), paused: settings.pause.on.length > 0, key };
};
const pause = (at: On, paused: boolean) => {
  at.own.paused = paused;
  at.desk.trust.wants({ paused });
};
const limit = (at: On, id: string, n: number | null) => {
  const { [id]: _, ...rest } = at.own.returns;
  at.own.returns = n === null ? rest : { ...rest, [id]: n };
  at.desk.trust.wants({ returns: { [id]: n } });
};
const adds = (at: On, name: string) =>
  at.desk.through(() => {
    const now = at.store.preferences();
    const statuses = [...now.statuses, { id: crypto.randomUUID(), name, color: "#336699" }];
    return at.store.configure({ ...now, statuses }, undefined);
  });
const looks = async (...all: On[]) => {
  for (const at of all) await at.desk.look();
};
const rounds = async (n: number, ...all: On[]) => {
  for (let i = 0; i < n; i++)
    for (const at of all) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
};
async function joins(server: Cloud, at: On, by: On) {
  good(await server.joins(at.me, at.name));
  const next = { key: at.me.key, name: at.name };
  good(await server.signed("POST", "/v1/computers/approve", next, by.me));
  for (const one of [by, at]) await one.knows();
  await at.desk.trusts.joins();
  await looks(at);
}
const confirms = (at: On, other: On) => at.desk.trusts.lets(other.me.key, other.name);
const backup = (at: On) => {
  const dir = folder();
  const db = new DatabaseSync(at.path);
  db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
  db.close();
  copyFileSync(join(at.dir, "server.trust.json"), join(dir, "server.trust.json"));
  return dir;
};
const countsOn = (at: On, key: string) =>
  at.desk.trust.view(at.name, at.me.key)?.computers.find((one) => one.key === key)?.counts;
/** What Hub shows of a project and of the pause: nothing wrong is "current" and undefined. */
const shows = async (at: On, id: string) => [
  (await at.shows(id))?.is,
  (await at.asks({ type: "status" })).status.unsent,
];
/** An answer of the server's, with only what these tests change in it. */
type Said = {
  lists: { by: string; all: { counts?: Record<string, { decided?: number }> }[] }[];
  settings?: { settings: { n: number }; before: string };
};
/** What a server that was taken over makes of its answers to this computer. */
const tells = (at: On, path: string, method: string, make: (said: Said) => unknown) => {
  at.net.after = async (request, reply) => {
    if (new URL(request.url).pathname !== path || request.method !== method) return undefined;
    return Response.json(make(await reply.json()), { status: reply.status });
  };
};

test("when the owner picked a version is signed, so a server can't say it of a removed computer", async () => {
  const { server, desk, laptop, id, item } = await two();
  // A third one that doesn't have the project. It names what the server says of it.
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  await rounds(1, desk, laptop, kitchen);
  const stolen = laptop.me.key;
  await desk.desk.trusts.removes(stolen, "Laptop", [{ key: kitchen.me.key, name: "Kitchen" }]);
  // The server goes on taking what the stolen one writes.
  await laptop.does(id, comment(item, "Not the owner's"));
  // The owner removes it on the kitchen as well, before that one has heard of the first removal.
  const list = (await (await kitchen.desk.server())?.said()) as Said;
  tells(kitchen, "/v1/says", "GET", () => ({
    ...list,
    lists: list.lists.filter((one) => one.by !== desk.me.key),
  }));
  await kitchen.desk.trusts.removes(stolen, "Laptop", [{ key: desk.me.key, name: "Desk" }]);
  kitchen.net.after = undefined;
  tells(desk, "/v1/says", "GET", (said) => {
    for (const one of said.lists)
      if (one.by === kitchen.me.key)
        for (const about of one.all)
          if (about.counts?.[id]) about.counts[id].decided = 253_402_214_400_000;
    return said;
  });
  await rounds(3, desk);
  // Without that word of the server's it stops here, as it should.
  expect({ notes: notes(desk, id), mode: desk.mode(id) }).toMatchObject({ notes: [] });
});

test("settings that a removed computer signed after its removal count for nobody, whoever took them", async () => {
  const { server, desk, laptop } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen);
  const old = await (await kitchen.desk.server())?.said();
  const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
  // The server still takes what the removed one says, and keeps the removal from the kitchen.
  pause(laptop, false);
  await looks(laptop);
  tells(kitchen, "/v1/says", "GET", () => old);
  await looks(kitchen, kitchen);
  await rounds(1, desk);
  // The desk itself removed the laptop, and goes by what that one signed later.
  expect([countsOn(desk, laptop.me.key), desk.own.paused]).toEqual(["removed", true]);
});

test("nor where one that hadn't heard of the removal put them together with the owner's", async () => {
  const { server, desk, laptop } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen);
  expect([laptop.own.paused, kitchen.own.paused]).toEqual([true, true]);
  const old = await (await kitchen.desk.server())?.said();
  const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
  // The server takes what the removed one says, and keeps the removal from the kitchen for a while.
  pause(laptop, false);
  await looks(laptop);
  expect((await serverSays(desk)).key).toBe(laptop.me.key);
  tells(kitchen, "/v1/says", "GET", () => old);
  await looks(kitchen);
  await rounds(1, desk);
  expect([desk.own.paused, (await serverSays(desk)).paused]).toEqual([true, true]);
  kitchen.net.after = undefined;
  await rounds(3, kitchen, desk);
  expect(countsOn(kitchen, laptop.me.key)).toBe("removed");
  expect([desk.own.paused, (await serverSays(desk)).paused]).toEqual([true, true]);
});

test("one that only a stolen computer had let in is asked about, also after another one joined again", async () => {
  const { server, desk, laptop } = await two();
  // Whoever has the laptop lets in one of their own.
  const theirs = await computerOn(server, "Theirs");
  await pairs(server, laptop, theirs);
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  await rounds(2, desk, laptop, kitchen);
  const asks = () =>
    desk.desk.trust
      .view("Desk", desk.me.key)
      ?.computers.find(({ key }) => key === laptop.me.key)
      ?.leaves.map(({ key }) => key);
  expect(asks()).toEqual([theirs.me.key]);
  await kitchen.rejoins(desk);
  await looks(kitchen);
  await confirms(desk, kitchen);
  await rounds(2, desk, kitchen);
  // Nobody ever typed the code of theirs on the kitchen.
  const asked = asks();
  const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
  await rounds(2, desk, kitchen);
  const all = [asked, countsOn(desk, theirs.me.key), countsOn(kitchen, theirs.me.key)];
  expect(all).toEqual([[theirs.me.key], "unknown", "unknown"]);
});

test("a removed computer stays removed where the clock was ahead when the owner had confirmed it", async () => {
  const { server, desk, laptop } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  const day = 24 * 60 * 60_000;
  desk.later(day);
  await pairs(server, desk, kitchen);
  desk.later(-day);
  await rounds(1, desk, laptop, kitchen);
  const dir = backup(desk);
  await desk.desk.trusts.removes(kitchen.me.key, "Kitchen", []);
  await rounds(1, desk, laptop);
  expect([countsOn(desk, kitchen.me.key), countsOn(laptop, kitchen.me.key)]).toEqual([
    "removed",
    "removed",
  ]);
  // The files of the desk are put back from the backup.
  desk.desk.stop();
  const again = await computerOn(server, "Desk", { dir, me: desk.me });
  await again.knows();
  await rounds(3, again, laptop);
  expect([countsOn(again, kitchen.me.key), countsOn(laptop, kitchen.me.key)]).toEqual([
    "removed",
    "removed",
  ]);
});

test("what a computer wrote after its removal doesn't count where the server left out a message", async () => {
  const { server, desk, laptop, id, item, topic } = await two();
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, desk, kitchen);
  good(await kitchen.desk.copying.brings(id));
  await rounds(1, desk, laptop, kitchen);
  const old = await (await laptop.desk.server())?.said();
  const puts = server.keeps(id);
  // Without this line the laptop refuses the server's version below, as it should.
  await desk.tells(id, topic, { type: "reply", body: "Not that one" });
  const stays = [{ key: laptop.me.key, name: "Laptop" }];
  await desk.desk.trusts.removes(kitchen.me.key, "Kitchen", stays);
  // The server takes the message away again, and what the removed one writes in its place.
  puts();
  await kitchen.does(id, comment(item, "Not the owner's"));
  tells(laptop, "/v1/says", "GET", () => old);
  await rounds(1, laptop);
  laptop.net.after = undefined;
  await rounds(1, laptop);
  expect(laptop.why(id)?.doubt).toBe("removed");
  const settles = { type: "settle" as const, projectId: id };
  await laptop.asks(settles, "Use the server's version");
  await rounds(2, desk);
  await desk.asks(settles, "Use the server's version");
  await rounds(2, laptop, desk);
  expect([laptop.mode(id), notes(desk, id)]).toEqual(["stopped", []]);
});

test("a computer that isn't confirmed on the other one yet makes no settings without end", async () => {
  const { desk, laptop } = await two();
  pause(desk, true);
  await rounds(1, desk, laptop);
  // The laptop joins again. The owner hasn't typed its new code on the desk yet.
  await laptop.rejoins(desk);
  await rounds(1, laptop, desk);
  pause(laptop, false);
  await rounds(2, laptop, desk);
  const seen: number[] = [];
  for (let i = 0; i < 10; i++) {
    await rounds(1, laptop, desk);
    seen.push((await serverSays(desk)).n);
  }
  expect(new Set(seen).size).toBe(1);
});

test("a limit is still there after the server was put back to before its project moved", async () => {
  const { server, desk, laptop, id } = await two();
  limit(desk, id, 3);
  await rounds(1, desk, laptop);
  const all = [server.keeps("access"), server.keeps(id)];
  good(await desk.desk.copying.away(id, true));
  await rounds(2, desk);
  for (const puts of all) puts();
  server.restart();
  await rounds(2, desk);
  await adds(laptop, "In oil");
  await rounds(4, laptop, desk);
  expect([laptop.mode(id), laptop.own.returns, desk.own.returns]).toEqual([
    "on",
    { [id]: 3 },
    { [id]: 3 },
  ]);
});

test("a limit that the owner took out stays out after the server was put back", async () => {
  const { server, desk, laptop, id } = await two();
  limit(desk, id, 2);
  await rounds(1, desk, laptop);
  const puts = server.keeps("access");
  limit(desk, id, null);
  await looks(desk);
  expect((await serverSays(desk)).returns).toEqual({});
  puts();
  server.restart();
  await adds(laptop, "In oil");
  await looks(laptop);
  await rounds(4, desk, laptop);
  expect([desk.own.returns, (await serverSays(desk)).returns]).toEqual([{}, {}]);
});

test("the newer list of copies counts after the server was put back", async () => {
  const { server, desk, laptop, id } = await two();
  desk.desk.trust.wants({ copies: { [id]: [desk.me.key] } });
  await rounds(1, desk, laptop);
  const puts = server.keeps("access");
  // Something else that has nothing to do with copies.
  await adds(desk, "In paint");
  await looks(desk);
  puts();
  server.restart();
  const both = [desk.me.key, laptop.me.key];
  laptop.desk.trust.wants({ copies: { [id]: both } });
  await looks(laptop);
  await rounds(4, desk, laptop);
  expect((await serverSays(desk)).copies).toEqual({ [id]: both });
});

test("a server that leaves out what came before can't undo what the owner changed since", async () => {
  const { desk, laptop, id } = await two();
  limit(desk, id, 2);
  desk.desk.trust.wants({ copies: { [id]: [desk.me.key, laptop.me.key] } });
  await rounds(1, desk, laptop);
  expect(laptop.own.returns).toEqual({ [id]: 2 });
  limit(desk, id, null);
  desk.desk.trust.wants({ copies: { [id]: [desk.me.key] } });
  tells(laptop, "/v1/settings", "GET", (said) =>
    said.settings
      ? {
          ...said,
          passed: [],
          since: { n: said.settings.settings.n - 1, hash: said.settings.before },
        }
      : said,
  );
  await looks(desk);
  await adds(desk, "In paint");
  await looks(desk);
  const { n } = await serverSays(desk);
  // The laptop can't tell this from a server that was put back, so it keeps the limit that it has,
  // which is the stricter one. It changes nothing for the others by that.
  await rounds(10, laptop, desk);
  const now = await serverSays(desk);
  expect([now.returns, now.copies, desk.own.returns, now.n - n]).toEqual([
    ...[{}, { [id]: [desk.me.key] }, {}, 0],
  ]);
  expect(laptop.own.returns).toEqual({ [id]: 2 });
});

test("a limit leaves the shared settings with its project, also after the server was put back", async () => {
  const { server, desk, laptop, id } = await two();
  limit(desk, id, 3);
  await rounds(1, desk, laptop);
  const puts = server.keeps("access");
  good(await desk.desk.copying.away(id, true));
  await rounds(2, desk);
  expect((await serverSays(desk)).returns).toEqual({});
  puts();
  server.restart();
  await adds(laptop, "In oil");
  await looks(laptop);
  await rounds(8, desk, laptop);
  expect([desk.mode(id), laptop.mode(id), (await serverSays(desk)).returns]).toEqual([
    ...["here", "away", {}],
  ]);
});

test("thousands of tags get to the other computers, and so do the limits with them", async () => {
  const { desk, laptop, id } = await two();
  await rounds(1, desk, laptop);
  await desk.desk.through(() => {
    const now = desk.store.preferences();
    const tags = Array.from({ length: 5_000 }, (_, i) => {
      return { id: crypto.randomUUID(), name: `Tag ${i}`, color: "#336699" };
    });
    return desk.store.configure({ ...now, tags }, undefined);
  });
  limit(desk, id, 2);
  await rounds(3, desk, laptop);
  expect(laptop.store.preferences().tags).toHaveLength(5_000);
  expect(laptop.own.returns).toEqual({ [id]: 2 });
  expect(await shows(desk, id)).toEqual(["current", undefined]);
});

test("Hub says so where made-up settings with the highest number keep the owner's from the server", async () => {
  const { server, desk, laptop, id } = await two();
  await rounds(1, desk, laptop);
  const me = newComputerKey();
  const n = Number.MAX_SAFE_INTEGER - 500_000;
  const before = "A".repeat(43);
  const said = { settings: shared({ n }), before, key: me.key, at: Date.now() };
  const settings = { ...said, signature: signText(me, sharedText(server.address, said)) };
  const made = { settings, passed: [], since: { n: n - 1, hash: before } };
  const sql = "UPDATE shared SET what=? WHERE name='settings'";
  server.storage("access").run(sql, JSON.stringify(made));
  server.restart();
  limit(desk, id, 2);
  await rounds(5, desk, laptop);
  expect(laptop.own.returns).toEqual({});
  expect(await shows(desk, id)).toEqual(["current", "lists"]);
});

test("Hub says so where the server takes a pause and goes on giving the settings before", async () => {
  const { desk, laptop, id } = await two();
  await rounds(1, desk, laptop);
  desk.net.before = (request) =>
    request.method === "PUT" && request.url.endsWith("/v1/settings")
      ? Response.json({ ok: true })
      : undefined;
  pause(desk, true);
  // With each of these the server gives the settings from before once more.
  await rounds(10, desk);
  expect((await serverSays(desk)).paused).toBe(false);
  expect(await shows(desk, id)).toEqual(["current", "paused"]);
});

test("a pause that the owner ended stays ended once the next computer moves to the other server", async () => {
  const { desk, laptop } = await two();
  pause(desk, true);
  await rounds(1, desk, laptop);
  expect(laptop.own.paused).toBe(true);
  const other = await newServer("https://other.example");
  await desk.moves(other);
  await desk.desk.trusts.joins();
  await desk.syncs(desk.project("Boat", "BO").id);
  pause(desk, false);
  await rounds(1, desk);
  await laptop.moves(other, newComputerKey());
  await pairs(other, desk, laptop);
  await rounds(3, laptop, desk);
  expect([desk.own.paused, laptop.own.paused]).toEqual([false, false]);
});

test("whom only this computer had confirmed still counts once it joined again from an older backup", async () => {
  const { server, desk, laptop, id, item } = await two();
  await rounds(1, desk, laptop);
  const dir = backup(laptop);
  const kitchen = await computerOn(server, "Kitchen");
  await pairs(server, laptop, kitchen);
  await rounds(1, laptop, desk, kitchen);
  good(await kitchen.desk.copying.brings(id));
  await kitchen.does(id, comment(item, "From the kitchen"));
  await rounds(1, desk, laptop);
  expect([desk.mode(id), countsOn(desk, kitchen.me.key)]).toEqual(["on", "counts"]);
  laptop.leaves();
  const again = await computerOn(server, "Laptop", { dir });
  await joins(server, again, desk);
  await confirms(desk, again);
  await rounds(4, desk, again, kitchen);
  expect([desk.mode(id), desk.why(id)?.doubt, countsOn(desk, kitchen.me.key)]).toEqual([
    ...["on", undefined, "counts"],
  ]);
});

const is = (request: Request, method: string, end: string) =>
  request.method === method && new URL(request.url).pathname.endsWith(end);
const failsInside = () =>
  Response.json({ ok: false, reason: "internal", why: "It failed" }, { status: 500 });

const unsent = async (at: On) => (await at.asks({ type: "status" })).status.unsent;
/** A server, a desk, a laptop and a kitchen, all with the same project. */
async function three() {
  const all = await two();
  const kitchen = await computerOn(all.server, "Kitchen");
  await pairs(all.server, all.desk, kitchen);
  good(await kitchen.desk.copying.brings(all.id));
  await rounds(2, all.desk, all.laptop, kitchen);
  return { ...all, kitchen };
}
/** The owner removes one on another computer, as Settings does: from the server first. */
async function removes(server: Cloud, on: On, gone: On, stays: On) {
  good(await server.signed("POST", "/v1/computers/remove", { key: gone.me.key }, on.me));
  const left = [{ key: stays.me.key, name: stays.name }];
  await on.desk.trusts.removes(gone.me.key, gone.name, left);
}
/** What whoever has a computer's key signs of the others, on top of what it said last. */
async function forges(server: Cloud, at: On, all: Saying["all"]) {
  const it = await at.desk.server();
  const said = await it?.said();
  if (!it || !said || "reason" in said) throw Error("No list");
  const n = (said.lists.find(({ by }) => by === at.me.key)?.n ?? 0) + 1;
  const one = { by: at.me.key, n, at: Date.now(), all };
  const next: Saying = { ...one, signature: signText(at.me, sayingText(server.address, one)) };
  good(await it.says(next));
}

test("a pause from a computer that is then removed reaches the one that removed it", async () => {
  const { server, desk, laptop, kitchen } = await three();
  pause(laptop, true);
  await looks(laptop);
  await rounds(1, kitchen);
  await looks(kitchen);
  expect(kitchen.own.paused).toBe(true);
  // While the owner removes the laptop, the server can't give its settings.
  desk.net.before = (request) => (is(request, "GET", "/v1/settings") ? failsInside() : undefined);
  await removes(server, desk, laptop, kitchen);
  await looks(desk);
  desk.net.before = undefined;
  await rounds(6, desk, kitchen);
  expect({
    paused: [desk.own.paused, kitchen.own.paused],
    trouble: [desk.desk.trouble(), kitchen.desk.trouble()],
  }).toEqual({ paused: [true, true], trouble: [undefined, undefined] });
});

test("a limit from a computer that is then removed shuts no project", async () => {
  const { server, desk, laptop, kitchen, id } = await three();
  limit(laptop, id, 3);
  await looks(laptop);
  await rounds(1, kitchen);
  await looks(kitchen);
  desk.net.before = (request) => {
    if (is(request, "GET", "/v1/settings")) throw brokenConnection();
  };
  await removes(server, desk, laptop, kitchen);
  await looks(desk);
  desk.net.before = undefined;
  await rounds(6, desk, kitchen);
  // Hub says to make the same change on this computer.
  limit(desk, id, 3);
  await rounds(6, desk, kitchen);
  expect([desk.desk.trouble(), await unsent(desk)]).toEqual([undefined, undefined]);
});

test("a removed computer can't end the pause on one that heard of its removal late", async () => {
  const { desk, laptop, kitchen } = await three();
  pause(desk, true);
  await rounds(2, desk, laptop, kitchen);
  const old = await (await kitchen.desk.server())?.said();
  const left = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
  // Whoever has the laptop lets the agents go on, and the server doesn't tell of the removal yet.
  pause(laptop, false);
  await looks(laptop);
  kitchen.net.after = (request) =>
    is(request, "GET", "/v1/says") ? Response.json(old) : undefined;
  await looks(kitchen, kitchen);
  await rounds(1, kitchen);
  kitchen.net.after = undefined;
  await rounds(6, kitchen, desk);
  expect(countsOn(kitchen, laptop.me.key)).toBe("removed");
  expect({
    paused: [desk.own.paused, kitchen.own.paused],
    trouble: [desk.desk.trouble(), kitchen.desk.trouble()],
  }).toEqual({ paused: [true, true], trouble: [undefined, undefined] });
});

test("of two that removed each other, none says itself how far it counts", async () => {
  const { server, desk, laptop, kitchen, id, item } = await three();
  const left = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
  await laptop.does(id, comment(item, "Not the owner's"));
  const at = laptop.sync.syncedAt(id)?.at;
  if (!at) throw Error("It has none");
  const counts = { [id]: { ...at, decided: 253_402_214_400_000 } };
  const one = { kind: "removes" as const, at: Date.now(), counts, counted: true as const };
  await forges(server, laptop, [
    { ...one, about: desk.me.key, name: "Desk" },
    { ...one, about: laptop.me.key, name: "Laptop" },
  ]);
  await rounds(3, kitchen);
  expect(countsOn(kitchen, laptop.me.key)).toBe("disputed");
  expect(notes(kitchen, id)).toEqual([]);
});

test("nor do settings of a made-up key count that one of the two names", async () => {
  const { server, desk, laptop, kitchen, id } = await three();
  pause(desk, true);
  limit(desk, id, 2);
  await rounds(2, desk, laptop, kitchen);
  expect(kitchen.own.paused).toBe(true);
  const left = [{ key: kitchen.me.key, name: "Kitchen" }];
  await desk.desk.trusts.removes(laptop.me.key, "Laptop", left);
  const there = await (await laptop.desk.server())?.settings();
  if (!there || "reason" in there || !there.settings || !there.passed) throw Error("It has none");
  const { settings, passed } = there;
  const me = newComputerKey();
  const { n, pause: was } = settings.settings;
  const next = { ...settings.settings, n: n + 1, returns: {}, pause: { on: [], off: was.on } };
  const said = {
    settings: next,
    before: chainOf(settings, settingsChain),
    key: me.key,
    at: Date.now(),
  };
  const signed = { ...said, signature: signText(me, sharedText(server.address, said)) };
  const made = { settings: signed, passed: [...passed, settingsChain.digest(settings)] };
  const text = JSON.stringify(made);
  server.storage("access").run("UPDATE shared SET what=? WHERE name='settings'", text);
  server.restart();
  const last = { n: next.n, hash: chainOf(signed, settingsChain) };
  const one = { kind: "removes" as const, at: Date.now(), settings: last, counted: true as const };
  await forges(server, laptop, [{ ...one, about: desk.me.key, name: "Desk" }]);
  await rounds(3, kitchen);
  await rounds(3, desk, kitchen);
  expect([desk.own.paused, kitchen.own.paused]).toEqual([true, true]);
});

test("Hub says so where nobody goes by what this computer changes, as nobody confirmed it yet", async () => {
  const { desk, laptop, kitchen } = await three();
  await laptop.rejoins(desk);
  await rounds(2, laptop, desk);
  pause(laptop, true);
  await rounds(3, laptop, desk, kitchen);
  expect([desk.own.paused, kitchen.own.paused, await unsent(laptop)]).toEqual([
    ...[false, false, "alone"],
  ]);
  for (const at of [desk, kitchen]) await confirms(at, laptop);
  await rounds(2, laptop, desk, kitchen);
  expect([desk.own.paused, kitchen.own.paused, await unsent(laptop)]).toEqual([
    ...[true, true, undefined],
  ]);
});

test("a pause gets to the other computers also where the lists are too long for the server", async () => {
  const { desk, laptop } = await two();
  await rounds(1, desk, laptop);
  const many = Array.from({ length: 5_000 }, (_, i) => ({
    ...{ id: crypto.randomUUID(), name: `${i} ${"é".repeat(32)}`.slice(0, 32), color: "#336699" },
  }));
  await desk.desk.through(() => {
    const now = desk.store.preferences();
    return desk.store.configure({ ...now, tags: many, categories: many }, undefined);
  });
  await rounds(2, desk, laptop);
  expect(await unsent(desk)).toBe("large");
  pause(desk, true);
  await rounds(4, desk, laptop);
  expect(laptop.own.paused).toBe(true);
}, 60_000);
