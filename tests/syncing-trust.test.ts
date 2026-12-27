import { describe, expect, test } from "vitest";
import type { SyncClosed } from "../packages/core/syncing";
import { brokenConnection, computerOn, type On, two } from "./fixtures/syncDesk";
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
    // The laptop hears that nothing changed.
    const { at } = laptop.sync.syncedAt(id) ?? {};
    lies(laptop, "/news", (said) => {
      for (const one of said.projects) one.at = at;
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
    desk.desk.trust.wants({ copies: { [more.id]: [laptop.me.key] } });
    const other = desk.project("Cellar", "CE");
    await desk.syncs(more.id);
    await desk.syncs(other.id);
    await laptop.desk.look();
    expect([laptop.mode(more.id), laptop.mode(other.id)]).toEqual(["on", undefined]);
    expect(laptop.desk.others().map(({ id }) => id)).toEqual([other.id]);
    good(await laptop.desk.copying.brings(other.id));
    expect(laptop.at(other.id)).toEqual(desk.at(other.id));
  });
});
