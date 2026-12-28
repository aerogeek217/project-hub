import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import type { SyncClosed } from "../packages/core/syncing";
import {
  brokenConnection,
  computerOn,
  folder,
  newServer,
  type On,
  pairs,
  refusedConnection,
  two,
} from "./fixtures/syncDesk";
import { good } from "./server/fixtures/cloud";

const comment = (id: string, note: string) => ({ type: "comment", id, note });
const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
const serverOf = async (at: On) => {
  const server = await at.desk.server();
  if (!server) throw Error("No server");
  return server;
};
const countsOf = (at: On) =>
  Object.fromEntries(
    at.desk.trust.view(at.name, at.me.key)?.computers.map((one) => [one.name, one.counts]) ?? [],
  );
/** What the server says, as far as a test changes it. */
type Said = {
  at: unknown;
  entries: string[];
  projects: { at: unknown }[];
  settings: unknown;
  passed: unknown;
};
type Lie = (said: Said) => void;
/** Changes what the server says to a request whose path has that in it. */
const lies = (at: On, path: string, change: Lie) => {
  at.net.after = async (request, reply) => {
    if (!new URL(request.url).pathname.includes(path)) return undefined;
    const said = await reply.json();
    change(said);
    return Response.json(said, { status: reply.status });
  };
};

describe("whom a computer trusts", () => {
  test("a new computer gets nothing before the owner has compared the codes", async () => {
    const { server, desk, laptop, id } = await two();
    const tablet = await computerOn(server, "Tablet");
    good(await server.joins(tablet.me, "Tablet"));
    const { key } = tablet.me;
    good(await server.signed("POST", "/v1/computers/approve", { key, name: "Tablet" }, desk.me));
    for (const at of [desk, laptop, tablet]) await at.knows();
    await tablet.desk.look();
    expect(countsOf(tablet)).toEqual({ Tablet: "here", Desk: "unknown", Laptop: "unknown" });
    expect(await tablet.desk.copying.brings(id)).toEqual({ ok: false, why: "new" });
    // Once the code was compared on one of them, all that this one trusts counts there too.
    await tablet.desk.trust.lets(await serverOf(tablet), desk.me.key, "Desk");
    await desk.desk.trust.lets(await serverOf(desk), key, "Tablet");
    await desk.desk.look();
    tablet.later(11 * 60_000);
    await tablet.desk.look();
    expect(countsOf(tablet)).toEqual({ Tablet: "here", Desk: "counts", Laptop: "counts" });
    expect(await tablet.desk.copying.brings(id)).toEqual({ ok: true });
    laptop.later(11 * 60_000);
    await laptop.desk.look();
    expect(countsOf(laptop)).toEqual({ Tablet: "counts", Desk: "counts", Laptop: "here" });
  });

  test("what a removed computer signs after that isn't taken, and the project stops", async () => {
    const { desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "Before"));
    await desk.desk.look();
    // The server goes on taking what it sends, as one would that was taken over.
    await desk.desk.trust.removes(await serverOf(desk), laptop.me.key, "Laptop", []);
    await desk.desk.look();
    expect([desk.mode(id), countsOf(desk)]).toEqual(["on", { Desk: "here", Laptop: "removed" }]);
    await laptop.does(id, comment(item, "After"));
    await desk.desk.look();
    expect([desk.mode(id), desk.why(id)]).toMatchObject([
      "stopped",
      { doubt: "removed", key: laptop.me.key },
    ]);
    expect(notes(desk, id)).toEqual(["Before"]);
    // Looking again changes nothing. What is here can take its place.
    expect(await desk.desk.copying.settles.again(id)).toEqual({ ok: false, why: "stopped" });
    good(await desk.desk.copying.settles.anew(id));
    await desk.desk.look();
    await desk.does(id, comment(item, "Without it"));
    expect(notes(desk, id)).toEqual(["Before", "Without it"]);
  });

  test("a computer that left and joins again goes on, once the owner compared the codes", async () => {
    const { desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "Before"));
    laptop.net.after = (request) => {
      if (new URL(request.url).pathname.endsWith("/changes")) throw brokenConnection();
    };
    await laptop.does(id, comment(item, "On its way")).catch(() => {});
    laptop.net.after = undefined;
    const old = laptop.me.key;
    const key = await laptop.rejoins(desk);
    expect(key).not.toBe(old);
    // It knows what it knew, and that the other key was its own.
    await laptop.desk.look();
    expect([laptop.mode(id), notes(laptop, id)]).toEqual(["on", ["Before", "On its way"]]);
    expect(laptop.desk.trust.view("Laptop", laptop.me.key)?.computers).toMatchObject([
      { key, counts: "here" },
      { key: desk.me.key, counts: "counts" },
      { key: old, counts: "removed" },
    ]);
    // For the other one it's new.
    await desk.desk.look();
    expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["Before", "On its way"]]);
    await laptop.does(id, comment(item, "After"));
    await desk.desk.look();
    expect([desk.mode(id), desk.why(id)?.doubt]).toEqual(["stopped", "unknown"]);
    await desk.desk.trusts.lets(key, "Laptop");
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["Before", "On its way", "After"]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("a computer that the server removed is told, and can only read", async () => {
    const { server, desk, laptop, id, item } = await two();
    const { key } = laptop.me;
    good(await server.signed("POST", "/v1/computers/remove", { key }, desk.me));
    expect(await laptop.desk.look()).toMatchObject({ why: "out" });
    expect(laptop.told).toEqual(["removed"]);
    const error = await laptop.does(id, comment(item, "Me?")).catch((error: unknown) => error);
    expect(error).toMatchObject({ closed: "out" } satisfies Partial<SyncClosed>);
    expect(notes(laptop, id)).toEqual([]);
  });

  test("a server that changes, leaves out or holds back something stops the project", async () => {
    const { desk, laptop, id, item } = await two();
    const cases: [string, string, Lie, string[]][] = [
      [
        "changes a text",
        "/newer",
        (said) => {
          said.entries = said.entries.map((text: string) => text.replace("Real", "Fake"));
        },
        ["changed", "unsound"],
      ],
      [
        "leaves one out",
        "/newer",
        (said) => said.entries.shift(),
        ["changed", "unsound", "strange"],
      ],
      [
        "goes back to an earlier point",
        "/newer",
        (said) => {
          const chains = { chain: "A".repeat(43), saidChain: "A".repeat(43) };
          Object.assign(said, { entries: [], messages: [], written: [] });
          said.at = { revision: 1, said: 0, ...chains };
        },
        ["behind", "changed"],
      ],
    ];
    for (const [what, path, change, doubts] of cases) {
      await laptop.does(id, comment(item, `Real ${what}`));
      lies(desk, path, change);
      const before = notes(desk, id);
      await desk.desk.look();
      expect([what, desk.mode(id)]).toEqual([what, "stopped"]);
      expect(doubts).toContain(desk.why(id)?.doubt);
      expect(notes(desk, id)).toEqual(before);
      desk.net.after = undefined;
      good(await desk.desk.copying.settles.again(id));
      expect([what, desk.mode(id), notes(desk, id).at(-1)]).toEqual([what, "on", `Real ${what}`]);
    }
    expect(desk.failures).toEqual([]);
  });

  test("a computer that was given an old state finds out from the others", async () => {
    const { desk, laptop, id, item } = await two();
    await desk.does(id, comment(item, "News"));
    desk.later(11 * 60_000);
    await desk.desk.look();
    // The laptop hears that nothing changed, whatever it asks.
    const { at } = laptop.sync.syncedAt(id) ?? {};
    lies(laptop, "/v1/", (said) => {
      for (const one of said.projects ?? []) one.at = at;
      if (said.entries) Object.assign(said, { at, entries: [], messages: [], written: [] });
    });
    laptop.later(11 * 60_000);
    await laptop.desk.look();
    expect([laptop.mode(id), laptop.why(id)]).toMatchObject([
      "stopped",
      { doubt: "withheld", key: desk.me.key },
    ]);
    laptop.net.after = undefined;
    good(await laptop.desk.copying.settles.again(id));
    await laptop.desk.look();
    expect([laptop.mode(id), notes(laptop, id)]).toEqual(["on", ["News"]]);
  });

  test("one that says nothing of what others have is found out with the second look", async () => {
    const { desk, laptop, id, item } = await two();
    await desk.does(id, comment(item, "News"));
    desk.later(11 * 60_000);
    await desk.desk.look();
    const { at } = laptop.sync.syncedAt(id) ?? {};
    laptop.net.after = async (request, reply) => {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/newer"))
        return Response.json({ ok: false, reason: "gone" }, { status: 404 });
      if (!pathname.endsWith("/news")) return undefined;
      const said = await reply.json();
      for (const one of said.projects) one.at = at;
      return Response.json(said);
    };
    const seen: unknown[] = [];
    for (let n = 0; n < 2; n++) {
      laptop.later(11 * 60_000);
      await laptop.desk.look();
      seen.push(laptop.why(id)?.doubt ?? laptop.mode(id));
    }
    expect(seen).toEqual(["on", "withheld"]);
  });

  test("a mark that comes with a look is about more than that look brought, and nothing stops", async () => {
    const { desk, laptop, id, item } = await two();
    // The other computer writes and signs how far it is, right behind the list of projects.
    let isFirst = true;
    laptop.net.before = async (request) => {
      if (!isFirst || !request.url.endsWith("/news")) return;
      isFirst = false;
      await desk.does(id, comment(item, "Just now"));
      desk.later(11 * 60_000);
      await desk.desk.look();
    };
    const { at } = laptop.sync.syncedAt(id) ?? {};
    laptop.net.after = async (request, reply) => {
      if (!request.url.endsWith("/news")) return undefined;
      const said = await reply.json();
      for (const one of said.projects) one.at = at;
      return Response.json(said);
    };
    laptop.later(11 * 60_000);
    await laptop.desk.look();
    expect([laptop.mode(id), laptop.why(id), notes(laptop, id)]).toEqual([
      ...["on", undefined, ["Just now"]],
    ]);
  });
});

describe("what the owner's computers share besides projects", () => {
  test("pausing all agents, limits and lists go from one to the other", async () => {
    const { desk, laptop, id } = await two();
    desk.own.paused = true;
    desk.desk.trust.wants({ paused: true });
    await desk.desk.look();
    await laptop.desk.look();
    expect(laptop.own.paused).toBe(true);
    // Each changes something else at the same time.
    laptop.own.returns = { [id]: 3 };
    laptop.desk.trust.wants({ returns: { [id]: 3 } });
    desk.own.paused = false;
    desk.desk.trust.wants({ paused: false });
    await laptop.desk.look();
    await desk.desk.look();
    await laptop.desk.look();
    for (const at of [desk, laptop])
      expect([at.own.paused, at.own.returns, at.failures]).toEqual([false, { [id]: 3 }, []]);
    laptop.own.returns = {};
    laptop.desk.trust.wants({ returns: { [id]: null } });
    await laptop.desk.look();
    await desk.desk.look();
    expect(desk.own.returns).toEqual({});
  });

  test("a new status is there on the other computer, and both can go on from it", async () => {
    const { desk, laptop } = await two();
    const adds = (at: On, name: string) =>
      at.desk.through(() => {
        const now = at.store.preferences();
        const statuses = [...now.statuses, { id: crypto.randomUUID(), name, color: "#336699" }];
        return at.store.configure({ ...now, statuses }, undefined);
      });
    await adds(desk, "In paint");
    await desk.desk.look();
    await laptop.desk.look();
    await adds(laptop, "In oil");
    await laptop.desk.look();
    await desk.desk.look();
    const names = (at: On) => at.store.preferences().statuses.map(({ name }) => name);
    expect(names(desk).slice(-2)).toEqual(["In paint", "In oil"]);
    expect(names(laptop)).toEqual(names(desk));
  });

  test("a project comes by itself to each computer that the owner picked", async () => {
    const { desk, laptop } = await two();
    const more = desk.project("Attic", "AT");
    const other = desk.project("Cellar", "CE");
    await desk.syncs(more.id);
    desk.desk.trust.wants({ copies: { [more.id]: [laptop.me.key] } });
    await desk.syncs(other.id);
    await laptop.desk.look();
    expect([laptop.mode(more.id), laptop.mode(other.id)]).toEqual(["on", undefined]);
    expect(laptop.desk.others().map(({ id }) => id)).toEqual([other.id]);
    good(await laptop.desk.copying.brings(other.id));
    expect(laptop.at(other.id)).toEqual(desk.at(other.id));
  });
});

describe("the server is put back, and the owner takes its version on every computer", () => {
  const theirs = "Use the server's version";
  const settle = (at: On, id: string) => at.asks({ type: "settle", projectId: id }, theirs);
  async function back() {
    const all = await two();
    const { server, desk, laptop, id, item } = all;
    await desk.does(id, comment(item, "One"));
    await laptop.desk.look();
    const puts = server.keeps(id);
    await desk.does(id, comment(item, "Two"));
    for (const at of [desk, laptop]) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
    puts();
    return all;
  }

  test("what a computer said itself shortly before that doesn't stop it again", async () => {
    const { desk, laptop, id, item } = await back();
    for (const at of [desk, laptop]) {
      // It finds out as soon as somebody writes, with the last word on how far it was still fresh.
      await at.does(id, comment(item, "Me too")).catch(() => {});
      expect([at.mode(id), at.why(id)?.doubt]).toEqual(["stopped", "behind"]);
      good(await settle(at, id));
      await at.desk.look();
      expect([at.mode(id), at.why(id), notes(at, id)]).toEqual(["on", undefined, ["One"]]);
    }
    await laptop.does(id, comment(item, "Goes on"));
    await desk.desk.look();
    expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["One", "Goes on"]]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("one that stopped for what another one had goes on once that one has it no more", async () => {
    const { desk, laptop, id, item } = await back();
    await laptop.does(id, comment(item, "Me too")).catch(() => {});
    good(await settle(laptop, id));
    // Desk hasn't noticed anything yet and says once more how far it is.
    const { at: had } = desk.sync.syncedAt(id) ?? {};
    lies(desk, "/v1/", (said) => {
      for (const one of said.projects ?? []) one.at = had;
      if (said.entries) Object.assign(said, { at: had, entries: [], messages: [], written: [] });
    });
    for (const at of [desk, laptop]) at.later(25 * 60 * 60_000);
    for (const at of [desk, laptop, laptop]) await at.desk.look();
    expect([desk.mode(id), laptop.why(id)]).toMatchObject([
      "on",
      { doubt: "withheld", key: desk.me.key },
    ]);
    desk.net.after = undefined;
    await desk.does(id, comment(item, "Me too")).catch(() => {});
    good(await settle(desk, id));
    for (const at of [desk, laptop]) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
    expect([laptop.mode(id), laptop.why(id), notes(laptop, id)]).toEqual([
      "on",
      undefined,
      ["One"],
    ]);
  });
});

describe("the owner's lists and Pause all agents after a computer was removed", () => {
  const serverSays = async (at: On) => {
    const reply = await (await serverOf(at)).settings();
    if ("reason" in reply || !reply.settings) throw Error("It has none");
    const { settings } = reply.settings;
    return { ...reply.settings, settings: { ...settings, paused: settings.pause.on.length > 0 } };
  };
  const pause = (at: On, paused: boolean) => {
    at.own.paused = paused;
    at.desk.trust.wants({ paused });
  };
  const names = (at: On) => at.store.preferences().statuses.map(({ name }) => name);
  const adds = (at: On, name: string) =>
    at.desk.through(() => {
      const now = at.store.preferences();
      const statuses = [...now.statuses, { id: crypto.randomUUID(), name, color: "#336699" }];
      return at.store.configure({ ...now, statuses }, undefined);
    });

  test("what it changed before that counts, and what the owner does next goes on top", async () => {
    const { desk, laptop } = await two();
    await adds(laptop, "In oil");
    await laptop.desk.look();
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", []);
    pause(desk, true);
    await desk.desk.look();
    expect(names(desk)).toContain("In oil");
    expect(await serverSays(desk)).toMatchObject({ key: desk.me.key, settings: { paused: true } });
    expect([desk.desk.unsent(), desk.failures]).toEqual([undefined, []]);
  });

  test("one that changes them after that is passed over, and can't keep the pause away", async () => {
    const { server, desk, laptop } = await two();
    const kitchen = await computerOn(server, "Kitchen");
    await pairs(server, desk, kitchen);
    await adds(desk, "In paint");
    await desk.desk.look();
    for (const at of [laptop, kitchen]) await at.desk.look();
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", []);
    // A server that was taken over goes on taking what the removed one sends.
    await adds(laptop, "Not the owner's");
    pause(laptop, false);
    await laptop.desk.look();
    expect(await serverSays(desk)).toMatchObject({ key: laptop.me.key });
    pause(desk, true);
    await desk.desk.look();
    const last = await serverSays(desk);
    expect(last).toMatchObject({ key: desk.me.key, settings: { paused: true } });
    expect(last.settings.lists.statuses.map(({ name }) => name)).toEqual(names(desk));
    expect(names(desk)).not.toContain("Not the owner's");
    // The others go by it as well, and by whatever comes after.
    kitchen.later(11 * 60_000);
    await kitchen.desk.look();
    expect([kitchen.own.paused, names(kitchen)]).toEqual([true, names(desk)]);
    pause(kitchen, false);
    await kitchen.desk.look();
    await desk.desk.look();
    expect(desk.own.paused).toBe(false);
    expect([desk.failures, kitchen.failures]).toEqual([[], []]);
  });

  test("they go there again by themselves, also where the owner changes nothing", async () => {
    const { desk, laptop } = await two();
    pause(desk, true);
    await desk.desk.look();
    await laptop.desk.look();
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", []);
    pause(laptop, false);
    await laptop.desk.look();
    expect((await serverSays(desk)).settings.paused).toBe(false);
    await desk.desk.look();
    expect(await serverSays(desk)).toMatchObject({ key: desk.me.key, settings: { paused: true } });
    expect(desk.own.paused).toBe(true);
  });

  test("one that the owner hasn't confirmed here can't let the agents go on", async () => {
    const { server, desk, laptop } = await two();
    pause(desk, true);
    await desk.desk.look();
    // A server that was taken over lets one in by itself.
    const stranger = await computerOn(server, "Stranger");
    good(await server.joins(stranger.me, "Stranger"));
    const { key } = stranger.me;
    good(await server.signed("POST", "/v1/computers/approve", { key, name: "Stranger" }, desk.me));
    await stranger.knows();
    for (const at of [desk, laptop])
      await stranger.desk.trust.lets(await serverOf(stranger), at.me.key, at.name);
    await stranger.desk.look();
    pause(stranger, false);
    await stranger.desk.look();
    expect(await serverSays(desk)).toMatchObject({ key, settings: { paused: false } });
    await desk.desk.look();
    expect(await serverSays(desk)).toMatchObject({ key: desk.me.key, settings: { paused: true } });
    expect([desk.own.paused, desk.desk.unsent()]).toEqual([true, undefined]);
  });

  test("a server that was put back gets the pause again, and until then Hub says so", async () => {
    const { desk } = await two();
    const before = await (await serverOf(desk)).settings();
    if ("reason" in before) throw Error(before.reason);
    pause(desk, true);
    await desk.desk.look();
    lies(desk, "/v1/", (said) => {
      if (typeof said.settings === "number") said.settings = 1;
      else if (said.settings) [said.settings, said.passed] = [before.settings, before.passed];
    });
    desk.net.before = (request) => {
      if (request.method === "PUT") throw refusedConnection();
    };
    await desk.desk.look();
    expect(desk.desk.unsent()).toBe("paused");
    desk.net.before = undefined;
    desk.net.after = undefined;
    await desk.desk.look();
    expect([desk.desk.unsent(), desk.own.paused]).toEqual([undefined, true]);
  });

  test("while nothing syncs yet, nothing of it is sent, and there is nothing to say", async () => {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    const { id } = desk.project("Garden shed", "GS");
    await desk.desk.look();
    pause(desk, true);
    await desk.desk.look();
    expect(desk.desk.unsent()).toBeUndefined();
    expect(good(await server.signed("GET", "/v1/settings", undefined, desk.me))).toEqual({
      ...{ status: 200, ok: true },
    });
    await desk.syncs(id);
    await desk.desk.look();
    expect((await serverSays(desk)).settings.paused).toBe(true);
    expect(desk.desk.unsent()).toBeUndefined();
  });

  test("where nobody else is left who knows them, the owner says which count", async () => {
    const { server, desk } = await two();
    await adds(desk, "In paint");
    await desk.desk.look();
    const tablet = await computerOn(server, "Tablet");
    good(await server.joins(tablet.me, "Tablet"));
    const { key } = tablet.me;
    good(await server.signed("POST", "/v1/computers/approve", { key, name: "Tablet" }, desk.me));
    await tablet.knows();
    await tablet.desk.look();
    expect(tablet.desk.trust.difference()).toBeUndefined();
    await tablet.desk.trusts.removes(desk.me.key, "Desk", []);
    pause(tablet, true);
    await tablet.desk.look();
    expect(tablet.desk.trust.difference()?.why).toBe("apart");
    // Until then nothing of those is signed here, so the pause waits too, and Hub says that.
    expect((await tablet.asks({ type: "status" })).status).toMatchObject({
      ...{ differs: true, unsent: "paused" },
    });
    good(await tablet.asks({ type: "lists" }, "Use the server's"));
    expect(names(tablet)).toContain("In paint");
    expect((await serverSays(tablet)).settings.paused).toBe(true);
    // The laptop is still there, and nobody has confirmed the tablet on it.
    expect((await tablet.asks({ type: "status" })).status.unsent).toBe("alone");
    expect([tablet.own.paused, tablet.failures]).toEqual([true, []]);
  });

  test("a pause goes there before the owner has said which lists count", async () => {
    const { server, desk } = await two();
    const tablet = await computerOn(server, "Tablet");
    await adds(tablet, "On the tablet");
    await pairs(server, desk, tablet);
    await adds(desk, "On the desk");
    await desk.desk.look();
    await tablet.desk.look();
    expect(tablet.desk.trust.difference()?.why).toBe("first");
    pause(tablet, true);
    await tablet.desk.look();
    expect((await serverSays(desk)).settings.paused).toBe(true);
    expect((await tablet.asks({ type: "status" })).status.unsent).toBeUndefined();
    await desk.desk.look();
    expect([desk.own.paused, names(desk).at(-1)]).toEqual([true, "On the desk"]);
    tablet.desk.trust.wants({ paused: true });
    await tablet.desk.trust.chooses(await serverOf(tablet), "ours");
    await desk.desk.look();
    expect(names(desk)).toEqual(expect.arrayContaining(["On the desk", "On the tablet"]));
    expect([tablet.own.paused, desk.own.paused]).toEqual([true, true]);
  });

  test("as long as the server doesn't have the pause, Hub says so", async () => {
    const { desk } = await two();
    const unsent = async () => (await desk.asks({ type: "status" })).status.unsent;
    desk.net.down = true;
    pause(desk, true);
    expect(await unsent()).toBeUndefined();
    await desk.desk.look();
    expect(await unsent()).toBe("paused");
    desk.restarts();
    await desk.desk.look();
    expect(await unsent()).toBe("paused");
    pause(desk, false);
    await desk.desk.look();
    expect(await unsent()).toBeUndefined();
    pause(desk, true);
    desk.net.down = false;
    await desk.desk.look();
    expect(await unsent()).toBeUndefined();
    desk.net.before = (request) => {
      if (request.method === "PUT") throw refusedConnection();
    };
    pause(desk, false);
    await desk.desk.look();
    expect(await unsent()).toBe("resumed");
  });
});

describe("a computer goes back to an older backup and joins again", () => {
  /** Everything of that computer as it is now, for a new start with another key. */
  const backup = (at: On) => {
    const dir = folder();
    const db = new DatabaseSync(at.path);
    db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
    db.close();
    copyFileSync(join(at.dir, "server.trust.json"), join(dir, "server.trust.json"));
    return dir;
  };
  /** It can't open the key from back then any more, so it joins with a new one. */
  async function returns({ server, desk }: Awaited<ReturnType<typeof two>>, dir: string) {
    const again = await computerOn(server, "Laptop", { dir });
    good(await server.joins(again.me, "Laptop"));
    const next = { key: again.me.key, name: "Laptop" };
    good(await server.signed("POST", "/v1/computers/approve", next, desk.me));
    for (const at of [desk, again]) await at.knows();
    await again.desk.trusts.joins();
    await again.desk.look();
    await desk.desk.trusts.lets(again.me.key, "Laptop");
    for (const at of [desk, again, desk]) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
    return again;
  }

  test("what it did after the backup goes on counting on every computer", async () => {
    const all = await two();
    const { desk, laptop, id, item } = all;
    await laptop.does(id, comment(item, "Before"));
    const dir = backup(laptop);
    await laptop.does(id, comment(item, "After the backup"));
    await desk.desk.look();
    laptop.leaves();
    const again = await returns(all, dir);
    for (const at of [desk, again])
      expect([at.mode(id), at.why(id), notes(at, id)]).toEqual([
        "on",
        undefined,
        ["Before", "After the backup"],
      ]);
    expect(countsOf(again)).toEqual({ Laptop: "removed", Desk: "counts" });
    await again.does(id, comment(item, "And on"));
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["Before", "After the backup", "And on"]);
    expect([desk.failures, again.failures]).toEqual([[], []]);
  });

  test("it gets a project that it didn't have back then", async () => {
    const all = await two();
    const { desk, laptop } = all;
    const dir = backup(laptop);
    const kite = desk.project("Kite", "KI");
    await desk.syncs(kite.id);
    good(await laptop.desk.copying.brings(kite.id));
    await laptop.does(kite.id, comment(kite.item, "Up"));
    await desk.desk.look();
    laptop.leaves();
    const again = await returns(all, dir);
    good(await again.desk.copying.brings(kite.id));
    expect([again.mode(kite.id), notes(again, kite.id)]).toEqual(["on", ["Up"]]);
    expect([desk.mode(kite.id), desk.failures, again.failures]).toEqual(["on", [], []]);
  });

  test("its old key goes on counting until the server has said how far it got", async () => {
    const { desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "Before"));
    const old = laptop.me.key;
    laptop.net.before = (request) => {
      if (new URL(request.url).pathname.endsWith("/news")) throw refusedConnection();
    };
    await laptop.rejoins(desk);
    await laptop.desk.look();
    expect(laptop.desk.trust.trusted().get(old)).toEqual({ name: "Laptop" });
    expect(countsOf(laptop)).toMatchObject({ Laptop: "removed", Desk: "counts" });
    laptop.restarts();
    laptop.net.before = undefined;
    await laptop.desk.look();
    expect(laptop.desk.trust.trusted().get(old)?.until?.[id]).toEqual(laptop.at(id));
    expect([laptop.mode(id), laptop.failures]).toEqual(["on", []]);
  });
});

describe("a computer is removed on one that doesn't have a project", () => {
  /** The kite is only on Laptop and Kitchen, and the owner sits at Desk. */
  async function three() {
    const all = await two();
    const { server, desk, laptop } = all;
    const kitchen = await computerOn(server, "Kitchen");
    await pairs(server, laptop, kitchen);
    await desk.desk.trust.lets(await serverOf(desk), kitchen.me.key, "Kitchen");
    await kitchen.desk.trust.lets(await serverOf(kitchen), desk.me.key, "Desk");
    const kite = laptop.project("Kite", "KI");
    await laptop.syncs(kite.id);
    for (const at of [desk, laptop, kitchen]) {
      at.later(11 * 60_000);
      await at.desk.look();
    }
    return { ...all, kitchen, kite };
  }
  const late = async (all: On[]) => {
    for (const at of all) at.later(11 * 60_000);
    for (const at of all) await at.desk.look();
  };

  test("what that one did there before goes on counting on the others, and nothing after it", async () => {
    const { desk, laptop, kitchen, kite } = await three();
    good(await kitchen.desk.copying.brings(kite.id));
    await laptop.does(kite.id, comment(kite.item, "Kitchen has this"));
    await kitchen.desk.look();
    await laptop.does(kite.id, comment(kite.item, "Kitchen hasn't got this yet"));
    expect(desk.mode(kite.id)).toBeUndefined();
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", [
      { key: kitchen.me.key, name: "Kitchen" },
    ]);
    await late([desk, kitchen]);
    const before = ["Kitchen has this", "Kitchen hasn't got this yet"];
    expect([kitchen.mode(kite.id), notes(kitchen, kite.id)]).toEqual(["on", before]);
    await kitchen.does(kite.id, comment(kite.item, "Goes on"));
    expect(notes(kitchen, kite.id)).toEqual([...before, "Goes on"]);
    // The one that removed it can have the project now as well.
    good(await desk.desk.copying.brings(kite.id));
    expect(notes(desk, kite.id)).toEqual([...before, "Goes on"]);
    // A server that was taken over goes on taking what the removed one sends.
    await laptop.does(kite.id, comment(kite.item, "Too late"));
    await late([kitchen, desk]);
    for (const at of [kitchen, desk]) {
      expect(at.why(kite.id)).toMatchObject({ doubt: "removed", key: laptop.me.key });
      expect(notes(at, kite.id)).toEqual([...before, "Goes on"]);
    }
  });

  test("a project that only the removed one had can still be got", async () => {
    const { desk, laptop, kitchen, kite } = await three();
    await laptop.does(kite.id, comment(kite.item, "Only there"));
    const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    await late([kitchen, desk]);
    good(await desk.desk.copying.brings(kite.id));
    expect(notes(desk, kite.id)).toEqual(["Only there"]);
    good(await kitchen.desk.copying.brings(kite.id));
    expect(notes(kitchen, kite.id)).toEqual(["Only there"]);
  });

  test("the only computer that is left gets what the removed one had", async () => {
    const { server, desk, laptop } = await two();
    const kite = laptop.project("Kite", "KI");
    await laptop.syncs(kite.id);
    await laptop.does(kite.id, comment(kite.item, "Only there"));
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
    await desk.knows();
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", []);
    good(await desk.desk.copying.brings(kite.id));
    expect([desk.mode(kite.id), notes(desk, kite.id)]).toEqual(["on", ["Only there"]]);
  });

  test("before that, the owner hears what only that computer has", async () => {
    const { desk, laptop, kitchen, kite, id } = await three();
    const only = (at: On, about: On) => at.desk.trusts.only(about.me.key);
    const none = { moved: [], unnamed: 0, lone: [] };
    expect(await only(desk, laptop)).toEqual({ ...none, lone: ["Kite"] });
    expect(await only(desk, kitchen)).toEqual({ ...none, lone: [] });
    // Kitchen gets a copy too, so it isn't only on Laptop any more.
    good(await kitchen.desk.copying.brings(kite.id));
    await late([kitchen, desk]);
    expect(await only(desk, laptop)).toEqual(none);
    // One that was moved there is in front of everything else, whatever the server keeps of it.
    const title = desk.get(id).title;
    good(await laptop.desk.copying.away(id, true));
    good(await laptop.desk.copying.away(kite.id, false));
    expect(await only(desk, laptop)).toEqual({ ...none, moved: [title], unnamed: 1 });
    // Kitchen had the second one, so it knows what that is called.
    const both = await only(kitchen, laptop);
    expect({ ...both, moved: [...both.moved].sort() }).toEqual({ ...none, moved: [title, "Kite"] });
    expect(await only(desk, kitchen)).toEqual(none);
    // What it heard last is still true where the server doesn't answer.
    await desk.desk.look();
    desk.net.down = true;
    expect(await only(desk, laptop)).toEqual({ ...none, moved: [title], unnamed: 1 });
  });

  test("the owner can go on with what a computer did after another one removed it", async () => {
    const { desk, laptop, kitchen, id, item } = await three();
    good(await kitchen.desk.copying.brings(id));
    await laptop.does(id, comment(item, "Before"));
    await kitchen.desk.look();
    await laptop.does(id, comment(item, "Kitchen hasn't got this"));
    await desk.desk.look();
    // It hears nothing new of the project just then, so it says less than Desk has.
    kitchen.net.before = (request) => {
      const { pathname } = new URL(request.url);
      if (pathname.endsWith("/news") || pathname.includes(id)) throw brokenConnection();
    };
    const stays = [{ key: desk.me.key, name: "Desk" }];
    await kitchen.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    kitchen.net.before = undefined;
    await late([kitchen, desk]);
    for (const at of [kitchen, desk])
      expect(at.why(id)).toMatchObject({ doubt: "removed", key: laptop.me.key });
    const was = desk.at(id);
    good(await desk.asks({ type: "settle", projectId: id }, "Use this computer's version"));
    await late([desk, kitchen]);
    expect([desk.mode(id), desk.why(id)]).toEqual(["on", undefined]);
    // Only who vouches for it is new.
    expect(desk.at(id)).toEqual(was);
    if (kitchen.mode(id) === "stopped")
      good(await kitchen.asks({ type: "settle", projectId: id }, "Use the server's version"));
    await desk.does(id, comment(item, "Goes on"));
    await late([kitchen, desk]);
    const said = ["Before", "Kitchen hasn't got this", "Goes on"];
    for (const at of [kitchen, desk]) expect([at.mode(id), notes(at, id)]).toEqual(["on", said]);
    expect([desk.failures, kitchen.failures]).toEqual([[], []]);
  });

  test("where the server says nothing just then, what the others have goes on counting", async () => {
    const { desk, laptop, kitchen, kite } = await three();
    good(await kitchen.desk.copying.brings(kite.id));
    await laptop.does(kite.id, comment(kite.item, "Before"));
    await kitchen.desk.look();
    desk.restarts();
    desk.net.before = (request) => {
      if (new URL(request.url).pathname.endsWith("/news")) throw brokenConnection();
    };
    const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    desk.net.before = undefined;
    await late([desk, kitchen]);
    expect([countsOf(kitchen).Laptop, kitchen.mode(kite.id)]).toEqual(["removed", "on"]);
    await kitchen.does(kite.id, comment(kite.item, "Goes on"));
    expect(notes(kitchen, kite.id)).toEqual(["Before", "Goes on"]);
    await laptop.does(kite.id, comment(kite.item, "Too late"));
    await late([kitchen]);
    expect(kitchen.why(kite.id)?.doubt).toBe("removed");
  });

  test("a project that wasn't on the server then can sync again later", async () => {
    const { desk, laptop, kitchen, kite } = await three();
    good(await kitchen.desk.copying.brings(kite.id));
    await laptop.does(kite.id, comment(kite.item, "Before"));
    await kitchen.desk.look();
    good(await kitchen.desk.copying.away(kite.id, false));
    await kitchen.desk.look();
    await laptop.desk.look();
    const stays = [{ key: kitchen.me.key, name: "Kitchen" }];
    await desk.desk.trusts.removes(laptop.me.key, "Laptop", stays);
    await late([desk, kitchen]);
    await kitchen.desk.trust.begins(await serverOf(kitchen), kite.id);
    await kitchen.syncs(kite.id);
    await late([kitchen, desk]);
    expect(kitchen.mode(kite.id)).toBe("on");
    good(await desk.desk.copying.brings(kite.id));
    expect(notes(desk, kite.id)).toEqual(["Before"]);
  });
});
