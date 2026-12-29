import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { rulesHere } from "../apps/desktop/rules";
import { agentsHere, rulesFor } from "../apps/desktop/sharing";
import { sameLists } from "../packages/core/preferences";
import { markText } from "../packages/core/synced";
import { rejoined } from "../packages/core/trust";
import { newComputerKey, signText } from "../packages/platform/signing";
import { computerOn, newServer, type On, pairs, refusedConnection, two } from "./fixtures/syncDesk";
import { uuid } from "./fixtures/syncing";
import { good } from "./server/fixtures/cloud";

/*
 * What a computer believes of the others, whatever the server says and whenever it says so (B106,
 * S08, ADR 0098, sections 4 to 6), and what still goes up once a project doesn't sync any more.
 */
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
const hour = 60 * 60_000;
/** The look after which every computer has asked the server for all that the others say. */
const looks = (at: On) => {
  at.later(hour / 5);
  return at.desk.look();
};
type Server = Awaited<ReturnType<typeof newServer>>;
/** Another computer that Desk let in, and on which the owner entered the code of Desk. */
async function tabletAt(desk: On, server: Server) {
  const tablet = await computerOn(server, "Tablet");
  good(await server.joins(tablet.me, "Tablet"));
  const { key } = tablet.me;
  good(await server.signed("POST", "/v1/computers/approve", { key, name: "Tablet" }, desk.me));
  await tablet.knows();
  await desk.knows();
  await tablet.desk.look();
  await tablet.desk.trust.lets(await serverOf(tablet), desk.me.key, "Desk");
  return tablet;
}
/** What the server says in place of the truth, by the end of the path that it was asked at. */
const says = (at: On, lies: Record<string, (said: object) => object>) => {
  at.net.after = async (request, reply) => {
    const { pathname } = new URL(request.url);
    const lie = Object.entries(lies).find(([end]) => pathname.endsWith(end))?.[1];
    if (!lie || (request.method !== "GET" && !pathname.endsWith("/news"))) return undefined;
    return Response.json(lie((await reply.json()) as object), { status: reply.status });
  };
};
/** Does this once, while the answer to that question is on its way. */
const meanwhile = (at: On, asked: string, does: () => unknown) => {
  let isDone = false;
  at.net.after = async (request) => {
    if (isDone || request.method !== "GET" || !new URL(request.url).pathname.endsWith(asked))
      return undefined;
    isDone = true;
    await does();
    return undefined;
  };
};

describe("what the owner does while the server is asked", () => {
  test("a computer that they remove stays removed", async () => {
    const { desk, laptop, id, item } = await two();
    const at = await serverOf(desk);
    meanwhile(desk, "/says", () => desk.desk.trust.removes(at, laptop.me.key, "Laptop", []));
    await looks(desk);
    expect(countsOf(desk)).toEqual({ Desk: "here", Laptop: "removed" });
    for (let n = 0; n < 3; n++) await looks(desk);
    expect(countsOf(desk)).toEqual({ Desk: "here", Laptop: "removed" });
    await laptop.does(id, comment(item, "Written by whoever has it now"));
    await looks(desk);
    expect([notes(desk, id), desk.why(id)?.doubt]).toEqual([[], "removed"]);
  });

  test("a computer that they confirm stays confirmed", async () => {
    const { server, desk } = await two();
    const tablet = await tabletAt(desk, server);
    const at = await serverOf(desk);
    meanwhile(desk, "/says", () => desk.desk.trust.lets(at, tablet.me.key, "Tablet"));
    for (let n = 0; n < 3; n++) {
      await looks(desk);
      expect(countsOf(desk)).toEqual({ Desk: "here", Laptop: "counts", Tablet: "counts" });
    }
  });

  test("agents that they pause stay paused, also while other lists come", async () => {
    const { desk, laptop } = await two();
    desk.desk.wants({ returns: {} });
    await desk.desk.through(() => {
      const now = desk.store.preferences();
      const statuses = [...now.statuses, { id: uuid(), name: "In oil", color: "#336699" }];
      return desk.store.configure({ ...now, statuses }, undefined);
    });
    await looks(desk);
    meanwhile(laptop, "/settings", () => {
      laptop.own.paused = true;
      laptop.desk.wants({ paused: true });
    });
    await looks(laptop);
    await looks(laptop);
    await looks(desk);
    expect([laptop.own.paused, desk.own.paused]).toEqual([true, true]);
    expect(laptop.store.preferences().statuses.at(-1)?.name).toBe("In oil");
  });

  test("limits on returns that each of two computers changed all count on both", async () => {
    const { desk, laptop, id } = await two();
    const boat = desk.project("Boat", "BO");
    await desk.syncs(boat.id);
    good(await laptop.desk.copying.brings(boat.id));
    // The owner sets one on Laptop while it asks for those that came from Desk.
    desk.own.returns = { [boat.id]: 4 };
    desk.desk.trust.wants({ returns: { [boat.id]: 4 } });
    await looks(desk);
    meanwhile(laptop, "/settings", () => {
      laptop.own.returns = { ...laptop.own.returns, [id]: 2 };
      laptop.desk.trust.wants({ returns: { [id]: 2 } });
    });
    for (const at of [laptop, desk]) await looks(at);
    for (const at of [laptop, desk]) expect(at.own.returns).toEqual({ [id]: 2, [boat.id]: 4 });
  });
  test("agents that they pause while the lists they chose are taken over stay paused", async () => {
    const { server, desk, laptop } = await two();
    const tablet = await tabletAt(desk, server);
    await desk.desk.trust.lets(await serverOf(desk), tablet.me.key, "Tablet");
    tablet.store.configure({ ...tablet.store.preferences(), defaultPriority: "High" }, undefined);
    for (const at of [desk, tablet]) await looks(at);
    expect(tablet.desk.trust.difference()?.why).toBe("first");
    tablet.own.taking = () => {
      tablet.own.paused = true;
      tablet.desk.trust.wants({ paused: true });
    };
    await tablet.desk.trust.chooses(await serverOf(tablet), "theirs");
    expect(tablet.own.paused).toBe(true);
    for (const at of [tablet, desk, laptop, tablet]) await looks(at);
    expect([tablet, desk, laptop].map(({ own }) => own.paused)).toEqual([true, true, true]);
  });
  test("a computer that lost what it knew of the others still tells them whom it removes", async () => {
    const { server, desk, laptop } = await two();
    const tablet = await tabletAt(desk, server);
    await desk.desk.trust.lets(await serverOf(desk), tablet.me.key, "Tablet");
    for (const at of [desk, laptop, tablet, laptop]) await looks(at);
    expect(countsOf(laptop)).toMatchObject({ Desk: "counts", Tablet: "counts" });
    rmSync(join(desk.dir, "server.trust.json"));
    desk.restarts();
    const at = await serverOf(desk);
    // The owner enters the codes again before Hub has heard anything.
    for (const one of [laptop, tablet]) await desk.desk.trust.lets(at, one.me.key, one.name);
    await desk.desk.trust.removes(at, tablet.me.key, "Tablet", []);
    for (const at of [desk, laptop]) await looks(at);
    for (const at of [desk, laptop])
      expect([at.name, countsOf(at).Tablet]).toEqual([at.name, "removed"]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("of what a computer said twice, as after a backup, the newest word counts", () => {
    const said = (kind: "trusts" | "removes", about: string, at: number) =>
      ({ kind, about, name: about, at }) as Parameters<typeof rejoined>[0][number];
    const there = [said("trusts", "laptop", 1), said("removes", "phone", 5)];
    const here = [
      said("removes", "laptop", 3),
      said("trusts", "phone", 2),
      said("trusts", "tv", 4),
    ];
    const all = rejoined(there, here);
    expect(all.map(({ about, kind }) => `${about} ${kind}`)).toEqual([
      ...["laptop removes", "phone removes", "tv trusts"],
    ]);
    // Between two of the same moment the one that lets nobody in.
    const same = [said("trusts", "laptop", 3)];
    expect(rejoined(same, here)[0]?.kind).toBe("removes");
    expect(rejoined(here, same)[0]?.kind).toBe("removes");
  });
});

describe("a server that keeps something back", () => {
  test("a new computer takes no old state from one that says nobody else is in", async () => {
    const { server, desk, id, item } = await two();
    await desk.does(id, comment(item, "Go ahead"));
    const at = `/v1/projects/${id}/newer?after=0&said=0&format=49`;
    const { status: _, ...old } = await server.signed("GET", at, undefined, desk.me);
    await desk.does(id, comment(item, "Stop, the roof isn't safe"));
    const tablet = await tabletAt(desk, server);
    // As the server says it, this computer is the only one.
    const { signed } = server;
    server.signed = (async (...args: Parameters<typeof signed>) => {
      const said = await signed(...args);
      const { computers } = said as unknown as { computers?: { key: string }[] };
      return computers
        ? { ...said, computers: computers.filter(({ key }) => key === tablet.me.key) }
        : said;
    }) as typeof signed;
    await tablet.knows();
    says(tablet, { "/newer": () => old });
    expect(await tablet.desk.copying.brings(id)).toEqual({ ok: false, why: "new" });
    expect(tablet.mode(id)).toBeUndefined();
  });

  test("nothing from it counts while it holds back that a computer was removed", async () => {
    const { server, desk, laptop, id, item } = await two();
    const tablet = await tabletAt(desk, server);
    await desk.desk.trust.lets(await serverOf(desk), tablet.me.key, "Tablet");
    await desk.desk.look();
    await looks(tablet);
    good(await tablet.desk.copying.brings(id));
    const { lists } = (await server.signed("GET", "/v1/says", undefined, tablet.me)) as unknown as {
      lists: object[];
    };
    await desk.desk.trust.removes(await serverOf(desk), laptop.me.key, "Laptop", []);
    await looks(desk);
    says(tablet, { "/says": (now) => ({ ...now, lists }) });
    await laptop.does(id, comment(item, "Written by whoever stole it"));
    await looks(tablet);
    expect(tablet.desk.trust.withheld()).toMatchObject([{ by: desk.me.key, what: "says" }]);
    expect(await tablet.shows(id)).toEqual({
      is: "closed",
      text: expect.stringMatching(/^On “Desk” you changed which computers count as yours, and/),
    });
    expect(notes(tablet, id)).toEqual([]);
    await expect(tablet.does(id, comment(item, "Mine"))).rejects.toMatchObject({
      closed: "withheld",
    });
    expect(await tablet.asks({ type: "bring", projectId: id })).toMatchObject({ ok: false });
    // The owner can go on alone here, without a word from the server.
    const press = "Keep it here only";
    const asked = tablet.net.sent.length;
    expect(await tablet.asks({ type: "stop", projectId: id }, press)).toMatchObject({ ok: true });
    expect(tablet.net.sent.slice(asked)).toEqual([]);
    await tablet.does(id, comment(item, "Mine"));
    expect(notes(tablet, id)).toEqual(["Mine"]);
  });

  test("it goes on by itself once all of it is there", async () => {
    const { server, desk, laptop, id, item } = await two();
    const { lists } = (await server.signed("GET", "/v1/says", undefined, desk.me)) as unknown as {
      lists: object[];
    };
    const tablet = await tabletAt(desk, server);
    await desk.desk.trust.lets(await serverOf(desk), tablet.me.key, "Tablet");
    await looks(desk);
    says(laptop, { "/says": (now) => ({ ...now, lists }) });
    await looks(laptop);
    expect(await laptop.shows(id)).toMatchObject({ is: "closed" });
    laptop.net.after = undefined;
    await laptop.desk.look();
    expect([await laptop.shows(id), laptop.desk.trouble()]).toEqual([{ is: "current" }, undefined]);
    await laptop.does(id, comment(item, "Here again"));
  });

  test("a pause of all agents that it holds back is noticed as well", async () => {
    const { server, desk, laptop, id } = await two();
    desk.desk.wants({ returns: { [id]: 3 } });
    await looks(desk);
    await looks(laptop);
    const { status: _, ...old } = await server.signed("GET", "/v1/settings", undefined, laptop.me);
    desk.desk.wants({ paused: true });
    await looks(desk);
    await looks(desk);
    // Only its number is old, and the server gives the new ones to whoever asks.
    const n = (old as unknown as { settings: { settings: { n: number } } }).settings.settings.n;
    const number = (said: object) => ({ ...said, settings: n });
    says(laptop, { "/news": number, "/settings": () => old });
    await looks(laptop);
    expect(laptop.desk.trust.withheld()).toMatchObject([{ by: desk.me.key, what: "settings" }]);
    expect(await laptop.shows(id)).toMatchObject({
      is: "closed",
      text: expect.stringContaining("such as Pause all agents"),
    });
    says(laptop, { "/news": number });
    await looks(laptop);
    expect([laptop.own.paused, await laptop.shows(id)]).toEqual([true, { is: "current" }]);
  });

  test("a list that didn't get there yet isn't held against it", async () => {
    const { desk, laptop, id } = await two();
    const at = await serverOf(desk);
    desk.net.down = true;
    await desk.desk.trust.removes(at, uuid().padEnd(43, "A").slice(0, 43), "Old phone", []);
    desk.net.down = false;
    // The next look fails for the list alone.
    desk.net.before = (request) => {
      if (request.method === "POST" && new URL(request.url).pathname.endsWith("/says"))
        return Response.json({ ok: false, reason: "internal" }, { status: 500 });
    };
    await looks(desk);
    await looks(laptop);
    expect([laptop.desk.trust.withheld(), await laptop.shows(id)]).toEqual([[], { is: "current" }]);
  });

  test("the Sync page shows since when nothing was heard of a computer", async () => {
    const { desk, laptop } = await two();
    const heard = () =>
      desk.desk.trust
        .view("Desk", desk.me.key)
        ?.computers.map(({ name, heard }) => [name, heard !== undefined && heard]);
    await looks(laptop);
    await looks(desk);
    const first = Object.fromEntries(heard() ?? []);
    expect(first.Desk).toBe(false);
    expect(first.Laptop).toBeGreaterThan(0);
    laptop.later(25 * hour);
    await laptop.desk.look();
    desk.later(25 * hour);
    await desk.desk.look();
    expect(Object.fromEntries(heard() ?? []).Laptop).toBeGreaterThan(first.Laptop);
  });

  test("keys that nobody knows don't fill what a computer keeps of the others", async () => {
    const { desk, laptop, id, item } = await two();
    const marks = () =>
      Array.from({ length: 499 }, () => {
        const me = newComputerKey();
        const mark = { key: me.key, at: Date.now(), projects: {} };
        return { ...mark, signature: signText(me, markText(laptop.address, mark)) };
      });
    says(laptop, { "/says": (said) => ({ ...said, marks: marks() }) });
    for (let n = 0; n < 2; n++) await looks(laptop);
    await desk.does(id, comment(item, "News"));
    desk.desk.wants({ paused: true });
    await looks(desk);
    await looks(laptop);
    expect([laptop.own.paused, notes(laptop, id), laptop.failures]).toEqual([true, ["News"], []]);
  });

  test("a look that goes wrong here is no state that is up to date", async () => {
    const { desk, laptop, id, item } = await two();
    const { hears } = laptop.desk.trust;
    laptop.desk.trust.hears = () => Promise.reject(Error("The disk is full"));
    await laptop.desk.look();
    expect(laptop.failures).toHaveLength(1);
    expect(await laptop.shows(id)).toMatchObject({
      is: "closed",
      text: expect.stringContaining("Something went wrong in Hub"),
    });
    laptop.desk.trust.hears = hears;
    await desk.does(id, comment(item, "News"));
    await laptop.desk.look();
    expect([await laptop.shows(id), notes(laptop, id)]).toEqual([{ is: "current" }, ["News"]]);
  });
});

/*
 * The owner turned sync off for a project and the server keeps nothing of it. From then on it's one
 * that doesn't sync, and the server hears nothing of it.
 */
describe("a project that no longer syncs", () => {
  async function off() {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    const { id } = desk.project("Quiet project", "QP");
    await desk.syncs(id);
    good(await desk.desk.copying.away(id, false));
    expect([server.lists(id), await desk.shows(id)]).toEqual([undefined, { is: "off" }]);
    desk.net.bodies.length = 0;
    return { server, desk, id, sent: () => desk.net.bodies.join("\n") };
  }

  test("names nobody that works in it, and none of its rules", async () => {
    const { desk, id, sent } = await off();
    const scope = { projectId: id, write: true, expires: Date.now() + hour };
    const grants = [{ id: uuid(), name: "Quiet bot", started: 1_000, scope }];
    desk.own.agentsOf = (ids) => agentsHere(grants, ids, desk.store.sync.aliasFor);
    const rules = rulesHere({ store: desk.store, profile: desk.dir });
    const text = { never: "Never name the judge.", ask: "", may: "", also: "" };
    const about = { kind: "project", project: id } as const;
    rules.answer({ type: "save", requestId: uuid(), about, text, read: 0 });
    desk.own.rulesOf = (ids) => rulesFor(rules.read(), (one) => ids.includes(one));
    // Another one syncs, so agents and rules do go up.
    const other = desk.project("Garden shed", "GS");
    await desk.syncs(other.id);
    await looks(desk);
    expect(sent()).toContain(other.id);
    expect(sent()).not.toMatch(/Quiet bot|Never name the judge/);
  });

  test("keeps its limit on returns and the choice of computers", async () => {
    const { desk, id, sent } = await off();
    desk.own.returns = { [id]: 4 };
    desk.desk.wants({ returns: { [id]: 4 }, copies: { [id]: [desk.me.key] } });
    const other = desk.project("Garden shed", "GS");
    await desk.syncs(other.id);
    desk.desk.wants({ returns: { [other.id]: 2 } });
    desk.own.returns = { ...desk.own.returns, [other.id]: 2 };
    await looks(desk);
    await looks(desk);
    const one = `\\{"on":\\[\\{"id":"[\\w-]{8}","to":2\\}\\],"off":\\[\\]\\}`;
    expect(sent()).toMatch(new RegExp(`"returns":\\{"${other.id}":${one}\\}`));
    expect(sent()).not.toContain(id);
    expect(desk.own.returns).toEqual({ [id]: 4, [other.id]: 2 });
  });

  test("isn't in how far everything was when a computer is removed, and counts again with sync", async () => {
    const { server, desk, id, sent } = await off();
    const laptop = await computerOn(server, "Laptop");
    await pairs(server, desk, laptop);
    desk.net.bodies.length = 0;
    await desk.desk.trust.removes(await serverOf(desk), laptop.me.key, "Laptop", []);
    expect(sent()).toContain(laptop.me.key);
    expect(sent()).not.toContain(id);
  });

  test("goes on with what a computer did in it that was removed meanwhile", async () => {
    const { desk, laptop, id, item } = await two();
    await laptop.does(id, comment(item, "Oiled the hinge"));
    await desk.desk.look();
    good(await desk.desk.copying.away(id, true));
    await desk.desk.trust.removes(await serverOf(desk), laptop.me.key, "Laptop", []);
    const start = { type: "start" as const, projectId: id, computers: [], cloudWork: false };
    expect(await desk.asks(start, "Start syncing")).toMatchObject({ ok: true });
    await looks(desk);
    await desk.desk.copying.goesOn(id);
    await looks(desk);
    expect([desk.mode(id), desk.why(id), await desk.shows(id)]).toEqual([
      ...["on", undefined, { is: "current" }],
    ]);
    expect(notes(desk, id)).toEqual(["Oiled the hinge"]);
  });
});

describe("the owner's lists, changed on two computers before either heard of the other", () => {
  const color = "#336699";
  const lists = (at: On) => at.store.preferences();
  const configures = (at: On, change: (now: ReturnType<typeof lists>) => object) => {
    const now = lists(at);
    return at.store.configure({ ...now, ...change(now) }, undefined);
  };
  const names = (at: On, group: "categories" | "statuses" | "kinds") =>
    lists(at)[group].map(({ name }) => name);
  /** Each of the two changed something, and then they look one after the other. */
  async function both(
    first: (at: On, now: ReturnType<typeof lists>) => unknown,
    second: (at: On, now: ReturnType<typeof lists>) => unknown,
  ) {
    const all = await two();
    const { desk, laptop } = all;
    for (const at of [desk, laptop]) await looks(at);
    await desk.desk.through(() => first(desk, lists(desk)));
    await laptop.desk.through(() => second(laptop, lists(laptop)));
    for (const at of [desk, laptop, desk]) await looks(at);
    expect(sameLists(lists(desk), lists(laptop))).toBe(true);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
    return all;
  }

  test("a new name, one that went, a new one and the default all count", async () => {
    const { desk } = await both(
      (at) =>
        configures(at, ({ categories, kinds }) => ({
          categories: categories
            .filter(({ name }) => name !== "Photography")
            .map((row) => (row.name === "Design" ? { ...row, name: "Drawing" } : row)),
          kinds: [...kinds, { id: uuid(), name: "Chore", color, semantic: "Issue" }],
        })),
      (at) =>
        configures(at, ({ categories }) => ({
          defaultPriority: "Low",
          categories: categories
            .filter(({ name }) => name !== "Electronics")
            .map((row) => (row.name === "Design" ? { ...row, color } : row)),
        })),
    );
    expect(names(desk, "categories")).toEqual(["Software", "Drawing", "General"]);
    expect(lists(desk).categories[1]?.color).toBe(color);
    expect(names(desk, "kinds").at(-1)).toBe("Chore");
    expect(lists(desk).defaultPriority).toBe("Low");
  });

  test("the stricter approval level counts where both changed it", async () => {
    const level = (level: string) => (at: On) => configures(at, () => ({ review: { level } }));
    for (const [first, second] of [
      ["hands-on", "delegated"],
      ["delegated", "hands-on"],
    ] as const) {
      const { desk } = await both(level(first), level(second));
      expect(lists(desk).review).toEqual({ level: "hands-on" });
    }
    // Where only one of them did, that's what the owner wants.
    const { desk } = await both(level("delegated"), (at) =>
      configures(at, () => ({ defaultPriority: "High" })),
    );
    expect(lists(desk)).toMatchObject({
      review: { level: "delegated" },
      defaultPriority: "High",
    });
  });

  test("statuses that were replaced on both lead to one that is there", async () => {
    const replaces = (from: string, to: string) => (at: On) =>
      configures(at, ({ statuses, retired, defaultStatus }) => ({
        defaultStatus: defaultStatus === from ? to : defaultStatus,
        statuses: statuses.filter(({ id }) => id !== from),
        retired: [...retired, { group: "statuses", id: from, name: from, replacement: to }],
      }));
    const chain = await both(replaces("Paused", "Planned"), replaces("Planned", "Active"));
    expect(names(chain.desk, "statuses")).toEqual(["Active", "Completed"]);
    // Each in place of the other would leave neither, so the first one that said it counts.
    const cross = await both(replaces("Paused", "Planned"), replaces("Planned", "Paused"));
    expect(names(cross.desk, "statuses")).toEqual(["Active", "Planned", "Completed"]);
  });

  test("a project that can't take a replaced status now stops no news, and takes it later", async () => {
    for (const how of ["full", "out of reach"]) {
      const { desk, laptop, id, item } = await two();
      const attic = desk.project("Attic", "AT");
      await desk.syncs(attic.id);
      await looks(laptop);
      const from = desk.get(attic.id).status;
      await laptop.desk.through(() =>
        configures(laptop, ({ statuses, retired }) => {
          const to = statuses.find((one) => one.id !== from)?.id ?? "";
          return {
            defaultStatus: to,
            statuses: statuses.filter((one) => one.id !== from),
            retired: [...retired, { group: "statuses", id: from, name: from, replacement: to }],
          };
        }),
      );
      await looks(laptop);
      await laptop.does(id, { type: "comment", id: item, note: "News" });
      let tries = 0;
      desk.net.before = (request) => {
        const { pathname } = new URL(request.url);
        if (!pathname.includes(attic.id) || !pathname.endsWith("/changes")) return undefined;
        tries++;
        if (how !== "full") throw refusedConnection();
        return Response.json({ ok: false, reason: how, why: "No room" }, { status: 507 });
      };
      await looks(desk);
      expect([desk.at(id), desk.failures]).toEqual([laptop.at(id), []]);
      expect(desk.get(attic.id).status).toBe(from);
      // One that is full isn't asked with every look. That has a price, and it stays full.
      const before = tries;
      await looks(desk);
      if (how === "full") expect(tries).toBe(before);
      desk.net.before = undefined;
      if (how === "full") desk.restarts();
      await looks(desk);
      expect(desk.get(attic.id).status).toBe(laptop.get(id).status);
    }
  });

  test("the same new name on both becomes two names, and the order of either counts", async () => {
    const adds = (at: On) =>
      configures(at, ({ kinds }) => ({
        kinds: [...kinds, { id: uuid(), name: "Chore", color, semantic: "Issue" }],
      }));
    const { laptop } = await both(adds, (at) => {
      adds(at);
      return configures(at, ({ categories }) => ({ categories: [...categories].reverse() }));
    });
    expect(names(laptop, "kinds").filter((name) => name.startsWith("Chore"))).toEqual(
      expect.arrayContaining(["Chore", "Chore 2"]),
    );
    expect(names(laptop, "categories")[0]).toBe("General");
  });

  test("lists from a backup are older, and take nothing away", async () => {
    const { desk, laptop } = await two();
    for (const at of [desk, laptop]) await looks(at);
    const [was, old] = [lists(laptop), laptop.sync.ownLists()];
    await desk.desk.through(() =>
      configures(desk, ({ categories }) => ({
        categories: [...categories, { id: "Garden", name: "Garden", color }],
      })),
    );
    for (const at of [desk, laptop]) await looks(at);
    expect(names(laptop, "categories")).toContain("Garden");
    if (!old?.lists) throw Error("It has none of the server's");
    laptop.store.takeLists(was, old.lists);
    laptop.sync.listsAre({ ...old, changed: true });
    expect(names(laptop, "categories")).not.toContain("Garden");
    for (const at of [laptop, desk, laptop]) await looks(at);
    for (const at of [desk, laptop]) expect(names(at, "categories")).toContain("Garden");
  });
});
