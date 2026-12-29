import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { newComputerKey } from "../packages/platform/signing";
import {
  computerOn,
  folder,
  limitsOf,
  type On,
  pairs,
  refusedConnection,
  two,
} from "./fixtures/syncDesk";
import { type Cloud, good } from "./server/fixtures/cloud";
import { computer, shared } from "./server/fixtures/computer";

const comment = (id: string, note: string) => ({ type: "comment", id, note });
const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
const writes = (at: On, id: string, item: string) =>
  at.does(id, comment(item, at.name)).then(
    () => "saved",
    (error) => error.closed ?? String(error),
  );
/** The settings on the server, and who signed them. */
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
const limit = (at: On, id: string, n: number) => {
  at.own.returns = { ...at.own.returns, [id]: n };
  at.desk.trust.wants({ returns: { [id]: n } });
};
const adds = (at: On, name: string) =>
  at.desk.through(() => {
    const now = at.store.preferences();
    const statuses = [...now.statuses, { id: crypto.randomUUID(), name, color: "#336699" }];
    return at.store.configure({ ...now, statuses }, undefined);
  });
const unsent = async (at: On) => (await at.asks({ type: "status" })).status.unsent;
const differs = (at: On) => at.desk.trust.difference()?.why;
const looks = async (...all: On[]) => {
  for (const at of all) await at.desk.look();
};
/** The same, each time so much later that every computer says how far it is. */
const rounds = async (n: number, ...all: On[]) => {
  for (let i = 0; i < n; i++)
    for (const at of all) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
};
const settle = (at: On, id: string, how: string) => at.asks({ type: "settle", projectId: id }, how);
/** It comes into the server, and trusts nobody yet. */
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

describe("the owner's settings on several computers", () => {
  test("where the owner still has to choose the lists, an older go on doesn't undo a newer pause", async () => {
    const { server, desk } = await two();
    const tablet = await computerOn(server, "Tablet");
    await adds(tablet, "On the tablet");
    await pairs(server, desk, tablet);
    await adds(desk, "On the desk");
    await looks(desk, tablet);
    expect(differs(tablet)).toBe("first");
    // The owner pauses on the tablet for a moment, and lets all go on there again.
    pause(tablet, true);
    await looks(tablet, desk);
    pause(tablet, false);
    await looks(tablet, desk);
    expect([desk.own.paused, (await serverSays(desk)).paused]).toEqual([false, false]);
    // An hour later they pause everything on the desk.
    for (const at of [desk, tablet]) at.later(60 * 60_000);
    pause(desk, true);
    await looks(desk);
    expect((await serverSays(desk)).paused).toBe(true);
    await looks(tablet, desk);
    expect([(await serverSays(desk)).paused, desk.own.paused]).toEqual([true, true]);
  });

  test("two computers that both wait for the owner to choose the lists come to rest", async () => {
    const { server, desk } = await two();
    await adds(desk, "On the desk");
    await looks(desk);
    const tablet = await computerOn(server, "Tablet");
    const kitchen = await computerOn(server, "Kitchen");
    for (const at of [tablet, kitchen]) {
      await adds(at, `On the ${at.name}`);
      await pairs(server, desk, at);
    }
    await rounds(1, desk, tablet, kitchen);
    expect([differs(tablet), differs(kitchen)]).toEqual(["first", "first"]);
    // The owner pauses all on one of them, and later lets all go on at the other.
    pause(tablet, true);
    await rounds(1, tablet, desk);
    pause(kitchen, false);
    await rounds(1, kitchen, desk);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++)
      for (const at of [tablet, kitchen]) {
        await rounds(1, at);
        const { n, paused } = await serverSays(desk);
        seen.push(`${n} ${paused ? "paused" : "goes on"}`);
      }
    expect(new Set(seen)).toEqual(new Set([seen[0]]));
  });

  test("a computer that was off doesn't put its old settings on top of the newer ones of the others", async () => {
    const { server, desk, laptop, id } = await two();
    const kitchen = await computerOn(server, "Kitchen");
    await pairs(server, desk, kitchen);
    await rounds(1, desk, laptop, kitchen);
    // The kitchen is off. The owner pauses all agents on the desk and sets a limit.
    pause(desk, true);
    limit(desk, id, 3);
    await rounds(1, desk, laptop);
    const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    // A server that was taken over goes on taking what the removed one sends.
    pause(laptop, false);
    await looks(laptop);
    expect(await serverSays(desk)).toMatchObject({ key: laptop.me.key, paused: false });
    // The kitchen is on again, and looks before the desk does.
    await rounds(1, kitchen);
    await rounds(3, desk, kitchen);
    const { paused, returns } = await serverSays(desk);
    expect([paused, returns, desk.own.paused, desk.own.returns]).toEqual([
      ...[true, { [id]: 3 }, true, { [id]: 3 }],
    ]);
  });

  test("nor where a computer that it doesn't know yet has the last ones", async () => {
    const { server, desk, id } = await two();
    const kitchen = await computerOn(server, "Kitchen");
    await pairs(server, desk, kitchen);
    pause(desk, true);
    await rounds(1, desk, kitchen);
    // The kitchen is off. The owner lets all go on, and sets a limit.
    pause(desk, false);
    limit(desk, id, 3);
    await rounds(1, desk);
    // A new computer goes by that, and the owner has typed a code only on that one so far.
    const tablet = await computerOn(server, "Tablet");
    await joins(server, tablet, desk);
    await confirms(tablet, desk);
    await looks(tablet);
    await adds(tablet, "On the tablet");
    await looks(tablet);
    await rounds(1, kitchen);
    await rounds(3, desk, kitchen);
    expect([desk.own.paused, desk.own.returns]).toEqual([false, { [id]: 3 }]);
  });

  test("what a computer said before it joined again keeps no project shut", async () => {
    const { server, desk, laptop, id, item } = await two();
    await looks(desk, laptop);
    const puts = server.keeps("access");
    await adds(laptop, "In oil");
    await looks(laptop);
    puts();
    server.restart();
    await adds(desk, "In paint");
    await looks(desk);
    // The next day the laptop says how far it is, and then hears that the lists went apart.
    for (const at of [desk, laptop]) at.later(25 * 60 * 60_000);
    await looks(laptop, desk);
    await rounds(1, desk, laptop);
    expect(differs(laptop)).toBe("apart");
    // The owner takes the laptop off the server, lets it join again, and says which lists count.
    await laptop.rejoins(desk);
    await looks(laptop);
    await confirms(desk, laptop);
    await looks(desk, laptop);
    await laptop.asks({ type: "lists" }, "Use the server's");
    expect(differs(laptop)).toBeUndefined();
    for (let day = 0; day < 4; day++) {
      for (const at of [desk, laptop]) at.later(25 * 60 * 60_000);
      await looks(desk, laptop);
    }
    expect([await writes(desk, id, item), await writes(laptop, id, item)]).toEqual([
      ...["saved", "saved"],
    ]);
  });

  test("a computer that was off while another one took a project to itself keeps the limit", async () => {
    const { desk, laptop, id } = await two();
    limit(desk, id, 2);
    await looks(desk, laptop);
    expect(laptop.own.returns).toEqual({ [id]: 2 });
    good(await desk.desk.copying.away(id, true));
    await looks(desk, desk);
    // Only now the laptop is on again.
    await looks(laptop, laptop);
    expect([laptop.mode(id), laptop.own.returns]).toEqual(["away", { [id]: 2 }]);
  });

  test("the limit is there again once a computer has taken the project back", async () => {
    const { desk, laptop, id } = await two();
    limit(desk, id, 2);
    await looks(desk, laptop);
    good(await laptop.desk.copying.away(id, true));
    await looks(desk, laptop, desk, laptop, desk);
    expect([desk.mode(id), desk.own.returns]).toEqual(["away", { [id]: 2 }]);
    good(await desk.asks({ type: "takeBack", projectId: id }, "Take it back"));
    await looks(desk, laptop, desk);
    // Anything else that the owner changes on another computer.
    pause(laptop, true);
    await looks(laptop, desk);
    expect([desk.mode(id), desk.own.returns]).toEqual(["on", { [id]: 2 }]);
  });

  test("a limit that is set while a project goes to the server anew stays", async () => {
    const { desk, laptop, id } = await two();
    good(await laptop.desk.copying.away(id, false));
    await looks(desk, laptop, desk, laptop);
    expect([desk.mode(id), laptop.mode(id)]).toEqual(["away", "here"]);
    // The server kept nothing, so all of it goes there again, which takes a while.
    desk.net.before = (request) => {
      if (request.url.includes("/copy")) throw refusedConnection();
    };
    good(await desk.asks({ type: "takeBack", projectId: id }, "Take it back"));
    limit(desk, id, 3);
    await looks(desk);
    expect((await serverSays(desk)).returns).toEqual({ [id]: 3 });
    await looks(laptop, desk);
    desk.net.before = undefined;
    await looks(desk, laptop, desk);
    expect([desk.mode(id), desk.own.returns]).toEqual(["on", { [id]: 3 }]);
  });

  test("a project goes on only once the other computer has it like that, not when that one says nothing", async () => {
    const { desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "Zero"));
    await rounds(1, desk, laptop);
    await desk.does(id, comment(item, "Held back"));
    await rounds(1, desk);
    const shows = (one: On, at: unknown) => {
      one.net.after = async (_request, reply) => {
        const said = await reply.json();
        for (const project of said.projects ?? []) project.at = at;
        if (said.entries) Object.assign(said, { at, entries: [], messages: [], written: [] });
        return Response.json(said, { status: reply.status });
      };
    };
    shows(laptop, laptop.sync.syncedAt(id)?.at);
    await rounds(1, laptop);
    expect(laptop.why(id)).toMatchObject({ doubt: "withheld", key: desk.me.key });
    // It shows the desk something that doesn't fit. So that one stops too, and says nothing of it.
    const none = "A".repeat(43);
    shows(desk, { revision: 1, said: 0, chain: none, saidChain: none });
    await rounds(2, desk);
    expect(desk.mode(id)).toBe("stopped");
    await rounds(2, laptop);
    expect([laptop.mode(id), laptop.why(id)?.doubt, notes(laptop, id)]).toEqual([
      ...["stopped", "withheld", ["Zero"]],
    ]);
  });

  test("made-up settings that don't follow the owner's change nothing between their computers", async () => {
    const { server, desk, laptop, id, item } = await two();
    await adds(desk, "In paint");
    await rounds(2, desk, laptop);
    // Someone who got into the server puts settings there, signed with a key of their own.
    const stranger = computer(newComputerKey(), server.address);
    let one = stranger.shares(server.address, shared({ n: 1 }), undefined);
    for (const n of [2, 3, 4]) one = stranger.shares(server.address, shared({ n }), one);
    const sql = "UPDATE shared SET what=? WHERE name='settings'";
    server.storage("access").run(sql, JSON.stringify(one));
    server.restart();
    pause(desk, true);
    await rounds(4, desk, laptop);
    expect([await writes(desk, id, item), await writes(laptop, id, item), differs(laptop)]).toEqual(
      ["saved", "saved", undefined],
    );
  });

  test("the pause gets there where the server has other settings with the same number", async () => {
    const { server, desk, laptop } = await two();
    await looks(desk, laptop);
    const puts = server.keeps("access");
    const { key } = laptop.me;
    good(await server.signed("POST", "/v1/computers/remove", { key }, desk.me));
    await desk.desk.trusts.removes(key, "Laptop", []);
    await looks(desk);
    pause(desk, true);
    await looks(desk);
    // The server is put back to before that, so the removed one is in again and changes something.
    puts();
    server.restart();
    await adds(laptop, "Not the owner's");
    await looks(laptop);
    await rounds(6, desk);
    const isThere = (await serverSays(desk)).paused;
    expect(isThere || (await unsent(desk)) === "paused").toBe(true);
  });

  test("Hub says so where the server doesn't have the last go on", async () => {
    const { server, desk } = await two();
    pause(desk, true);
    await looks(desk);
    const puts = server.keeps("access");
    pause(desk, false);
    await looks(desk);
    puts();
    server.restart();
    desk.net.before = (request) => {
      if (request.method === "PUT") throw refusedConnection();
    };
    await looks(desk);
    expect((await serverSays(desk)).paused).toBe(true);
    expect(await unsent(desk)).toBe("resumed");
  });

  test("a third computer that has what the server lost isn't asked again, and nobody waits for it", async () => {
    const { server, desk, laptop, id, item } = await two();
    const kitchen = await computerOn(server, "Kitchen");
    await pairs(server, desk, kitchen);
    await rounds(1, desk, laptop, kitchen);
    const puts = server.keeps("access");
    await adds(desk, "In paint");
    await rounds(2, desk, kitchen);
    puts();
    server.restart();
    // The kitchen is off now, and has said before that it goes by what the server lost.
    await adds(laptop, "In oil");
    await looks(laptop);
    await rounds(3, desk, laptop);
    expect([differs(desk), differs(laptop)]).toEqual(["apart", undefined]);
    expect([await writes(desk, id, item), await writes(laptop, id, item)]).toEqual([
      ...["saved", "saved"],
    ]);
    // What the owner has to say is still asked after Hub started again.
    desk.restarts();
    expect(differs(desk)).toBe("apart");
    good(await desk.asks({ type: "lists" }, "Use the server's"));
    await rounds(2, desk, kitchen, laptop);
    expect([differs(desk), differs(kitchen), kitchen.desk.trouble()]).toEqual([
      ...[undefined, undefined, undefined],
    ]);
    const names = [desk, kitchen, laptop].map((at) =>
      JSON.stringify(at.store.preferences().statuses),
    );
    expect(new Set(names).size).toBe(1);
  });

  test("where both have the same lists, nobody is asked, and limits and pauses come together", async () => {
    const { server, desk, laptop, id } = await two();
    await looks(desk, laptop);
    const puts = server.keeps("access");
    pause(desk, true);
    limit(desk, id, 3);
    await looks(desk);
    puts();
    server.restart();
    limit(laptop, id, 5);
    await looks(laptop);
    await rounds(2, desk, laptop);
    expect([differs(desk), differs(laptop)]).toEqual([undefined, undefined]);
    // The stricter of the two limits counts.
    for (const at of [desk, laptop])
      expect([at.own.paused, at.own.returns]).toEqual([true, { [id]: 3 }]);
  });

  test("agents that the owner paused before a computer joined stay paused, on all of them", async () => {
    const { server, desk } = await two();
    const tablet = await computerOn(server, "Tablet");
    tablet.own.paused = true;
    await pairs(server, desk, tablet);
    await rounds(1, tablet, desk);
    expect([tablet.own.paused, desk.own.paused, (await serverSays(desk)).paused]).toEqual([
      ...[true, true, true],
    ]);
    // Letting them go on at one ends it at all of them.
    pause(desk, false);
    await rounds(1, desk, tablet, desk);
    expect([tablet.own.paused, desk.own.paused, (await serverSays(desk)).paused]).toEqual([
      ...[false, false, false],
    ]);
  });
});

describe("what the owner did on one computer still counts later", () => {
  test("a pause and go on while a computer was offline doesn't undo a newer pause", async () => {
    const { desk, laptop } = await two();
    laptop.net.down = true;
    pause(laptop, true);
    await looks(laptop);
    pause(laptop, false);
    await looks(laptop);
    for (const at of [desk, laptop]) at.later(60 * 60_000);
    pause(desk, true);
    await looks(desk);
    laptop.net.down = false;
    await looks(laptop, desk);
    expect([(await serverSays(desk)).paused, desk.own.paused]).toEqual([true, true]);
  });

  test("a removed computer stays removed once the one that removed it joins from an older backup", async () => {
    const { server, desk, laptop, id, item } = await two();
    const kitchen = await computerOn(server, "Kitchen");
    await pairs(server, desk, kitchen);
    good(await kitchen.desk.copying.brings(id));
    await rounds(1, desk, laptop, kitchen);
    const dir = backup(laptop);
    await laptop.desk.trusts.removes(kitchen.me.key, "Kitchen", []);
    await rounds(1, desk);
    const counts = (at: On) =>
      at.desk.trust.view(at.name, at.me.key)?.computers.find(({ key }) => key === kitchen.me.key)
        ?.counts;
    expect(counts(desk)).toBe("removed");
    laptop.leaves();
    const again = await computerOn(server, "Laptop", { dir });
    await joins(server, again, desk);
    await confirms(desk, again);
    await rounds(2, desk, again);
    // A server that was taken over goes on taking what the removed one sends.
    await kitchen.does(id, comment(item, "Not the owner's"));
    await rounds(1, desk);
    expect([counts(desk), counts(again), notes(desk, id)]).toEqual(["removed", "removed", []]);
  });

  test("after the server was put back, older settings with a lower number shut nothing", async () => {
    const { server, desk, laptop, id, item } = await two();
    await looks(desk, laptop);
    const puts = server.keeps("access");
    await adds(desk, "In paint");
    await looks(desk);
    pause(desk, true);
    await looks(desk);
    puts();
    server.restart();
    // The laptop was off, so it knows nothing of the pause, and is the first to say something.
    await adds(laptop, "In oil");
    await looks(laptop);
    await rounds(6, desk, laptop);
    expect({
      desk: [await writes(desk, id, item), differs(desk), await unsent(desk)],
      laptop: [await writes(laptop, id, item), differs(laptop), laptop.own.paused],
    }).toEqual({ desk: ["saved", "apart", undefined], laptop: ["saved", undefined, true] });
    // The desk has the other lists, so the owner says there which ones count.
    good(await desk.asks({ type: "lists" }, "Use both"));
    await looks(desk, laptop);
    const names = (at: On) => at.store.preferences().statuses.map(({ name }) => name);
    expect(names(laptop)).toEqual(expect.arrayContaining(["In oil", "In paint"]));
    expect([names(laptop), laptop.own.paused]).toEqual([names(desk), true]);
  });

  test("after the server was put back, choosing the lists doesn't undo the pause", async () => {
    const { server, desk, laptop } = await two();
    await looks(desk, laptop);
    const puts = server.keeps("access");
    pause(desk, true);
    await looks(desk);
    puts();
    server.restart();
    await adds(laptop, "In oil");
    await looks(laptop);
    await rounds(3, desk, laptop);
    expect([differs(desk), await unsent(desk), desk.own.paused]).toEqual([
      "apart",
      undefined,
      true,
    ]);
    expect([(await serverSays(desk)).paused, laptop.own.paused]).toEqual([true, true]);
    await desk.asks({ type: "lists" }, "Use both");
    await looks(desk, laptop);
    expect([desk.own.paused, (await serverSays(desk)).paused]).toEqual([true, true]);
  });

  test("a project goes on after a computer joined again twice and wrote in between", async () => {
    const { desk, laptop, id, item } = await two();
    await laptop.rejoins(desk);
    await looks(laptop);
    await laptop.does(id, comment(item, "With the second key"));
    await looks(desk);
    expect(desk.why(id)?.doubt).toBe("unknown");
    await laptop.rejoins(desk);
    await looks(laptop);
    await confirms(desk, laptop);
    await rounds(3, desk, laptop);
    expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["With the second key"]]);
  });

  test("a project that only the other computer had can sync again after an older backup joined", async () => {
    const { server, desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "Before"));
    await looks(desk);
    const dir = backup(laptop);
    await laptop.does(id, comment(item, "After the backup"));
    await looks(desk);
    good(await desk.desk.copying.away(id, false));
    await looks(desk, laptop);
    laptop.leaves();
    const again = await computerOn(server, "Laptop", { dir });
    await joins(server, again, desk);
    await confirms(desk, again);
    await rounds(2, desk, again);
    const start = { type: "start" as const, projectId: id, computers: [], cloudWork: false };
    good(await desk.asks(start, "Start syncing"));
    await rounds(4, desk, again);
    expect([desk.mode(id), desk.why(id)?.doubt, again.mode(id), again.why(id)?.doubt]).toEqual([
      ...["on", undefined, "on", undefined],
    ]);
  });

  test("the server's version can be taken after it was put back, also where one had joined again", async () => {
    const { server, desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "One"));
    await looks(desk);
    const puts = server.keeps(id);
    await laptop.does(id, comment(item, "Two"));
    await looks(desk);
    await laptop.rejoins(desk);
    await looks(laptop);
    await confirms(desk, laptop);
    await rounds(2, desk, laptop);
    puts();
    for (const at of [desk, laptop]) {
      await writes(at, id, item);
      expect(at.why(id)?.doubt).toBe("behind");
      await settle(at, id, "Use the server's version");
    }
    await rounds(2, desk, laptop);
    expect([desk.mode(id), laptop.mode(id)]).toEqual(["on", "on"]);
  });

  test("a project that moved here stays here after this one joined again, and its limit with it", async () => {
    const { desk, laptop, id } = await two();
    limit(desk, id, 2);
    await looks(desk, laptop);
    good(await laptop.desk.copying.away(id, true));
    await laptop.rejoins(desk);
    await looks(laptop);
    await confirms(desk, laptop);
    await rounds(4, desk, laptop);
    expect([laptop.mode(id), laptop.why(id)?.doubt, (await serverSays(desk)).returns]).toEqual([
      ...["here", undefined, {}],
    ]);
  });
});
