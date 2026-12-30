import { describe, expect, test } from "vitest";
import { limits } from "../apps/server/limits";
import { failedWords, stoppedWords, therePrompt, waitsWords } from "../packages/core/syncPrompts";
import { goneForGood, syncWords } from "../packages/core/syncShown";
import { brokenConnection, computerOn, newServer, type On, pairs, two } from "./fixtures/syncDesk";
import { linked } from "./fixtures/syncing";
import { backup, comment, is, looks, notes } from "./fixtures/syncShared";
import { type Cloud, good } from "./server/fixtures/cloud";

/* Projects that are on one computer alone, start again, and come back from a backup (B106). */
const ours = "Use this computer's version";
const theirs = "Use the server's version";
const settles = (at: On, projectId: string, answer: string) =>
  at.asks({ type: "settle", projectId }, answer);
const starts = async (at: On, id: string) =>
  good(await at.desk.copying.start(id, { address: at.address }));
/** The same computer, with its files as they were then. */
const putBack = async (server: Cloud, at: On, dir: string) => {
  at.desk.stop();
  const again = await computerOn(server, at.name, { me: at.me, dir });
  await again.knows();
  return again;
};

/** Tells this computer that it has every project to itself, in all that the server says. */
function alone(at: On, how: "kept" | "nothing kept" = "kept") {
  const home = { key: at.me.key, name: at.name, at: Date.now() };
  at.net.after = async (request, reply) => {
    if (is(request, "POST", "/v1/news")) {
      const said = (await reply.json()) as {
        projects: { id: string; copy: string }[];
        left: object[];
      };
      if (how === "kept")
        return Response.json({ ...said, projects: said.projects.map((one) => ({ ...one, home })) });
      const left = said.projects.map(({ id, copy }) => ({ id, copy, home }));
      return Response.json({ ...said, projects: [], left });
    }
    if (request.method !== "GET" || !new URL(request.url).pathname.includes("/projects/"))
      return undefined;
    if (how === "nothing kept")
      return Response.json({ ok: false, reason: "gone", why: "It's gone" }, { status: 404 });
    const said = (await reply.json()) as { at?: object };
    return Response.json(
      is(request, "GET", "/newer") ? { ...said, home } : { ...said, at: { ...said.at, home } },
      { status: reply.status },
    );
  };
}

describe("a server that says that a project is on this computer alone", () => {
  test.each(["kept", "nothing kept"] as const)(
    "is asked about, and no two computers go on apart (%s)",
    async (how) => {
      const { desk, laptop, id, item } = await two();
      for (const at of [desk, laptop]) alone(at, how);
      await looks(desk, laptop);
      for (const at of [desk, laptop]) {
        expect(await at.shows(id)).toEqual({
          is: "stopped",
          text: stoppedWords({ doubt: "here" }, undefined),
        });
        await expect(at.does(id, comment(item, "Alone"))).rejects.toMatchObject({
          closed: "stopped",
        });
        at.net.after = undefined;
        good(await settles(at, id, "Check again"));
      }
      await desk.does(id, comment(item, "Together"));
      await looks(laptop);
      expect([desk.mode(id), laptop.mode(id), notes(laptop, id)]).toEqual([
        ...["on", "on"],
        ["Together"],
      ]);
    },
  );

  test("is asked about with the first copy as well", async () => {
    const { server, desk, id } = await two();
    const tablet = await computerOn(server, "Tablet");
    await pairs(server, desk, tablet);
    alone(tablet);
    good(await tablet.desk.copying.brings(id));
    expect(await tablet.shows(id)).toMatchObject({ is: "stopped" });
    tablet.net.after = undefined;
    good(await settles(tablet, id, "Check again"));
    expect(await tablet.shows(id)).toEqual({ is: "current" });
  });

  test("is right where this computer asked for that and got no answer", async () => {
    for (const when of ["at once", "after a restart"]) {
      const { desk, id } = await two();
      desk.net.after = (request) => {
        if (is(request, "POST", "/moves")) throw brokenConnection();
      };
      expect((await desk.desk.copying.away(id, true)).ok).toBe(false);
      desk.net.after = undefined;
      if (when === "after a restart") desk.restarts();
      await looks(desk);
      expect([when, desk.mode(id), await desk.shows(id)]).toEqual([when, "here", { is: "off" }]);
    }
  });
});

describe("an older backup was put back on the computer that has a project to itself", () => {
  /** It was here alone, synced again, went on, and is here alone once more. */
  async function older() {
    const { server, desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, true));
    await desk.does(id, comment(item, "Alone"));
    const dir = backup(desk);
    await starts(desk, id);
    await looks(desk);
    await laptop.does(id, comment(item, "On the laptop"));
    await desk.does(id, comment(item, "And here"));
    good(await desk.desk.copying.away(id, true));
    return { desk: await putBack(server, desk, dir), laptop, id, item };
  }
  // Each takes every third request, since all of them in one test take seconds.
  test.each([0, 1, 2])(
    "starting to sync goes on until it's done, wherever the connection breaks (from %i)",
    async (from) => {
      let isOver = false;
      for (let at = from; !isOver; at += 3) {
        const { desk, laptop, id } = await older();
        let n = 0;
        desk.net.before = () => {
          if (n++ === at) throw brokenConnection();
        };
        await starts(desk, id);
        await desk.desk.copying.goesOn(id);
        isOver = n <= at;
        desk.restarts();
        await looks(desk, laptop);
        await looks(desk, laptop);
        const all = ["Alone", "On the laptop", "And here"];
        expect([at, desk.mode(id), notes(desk, id)]).toEqual([at, "on", all]);
        expect([await desk.shows(id), notes(laptop, id)]).toEqual([{ is: "current" }, all]);
      }
    },
  );

  test("Hub asks where it synced in that backup, and either version syncs again", async () => {
    for (const answer of [ours, theirs]) {
      const { server, desk, laptop, id, item } = await two();
      const dir = backup(desk);
      await desk.does(id, comment(item, "Later"));
      good(await desk.desk.copying.away(id, true));
      const again = await putBack(server, desk, dir);
      await looks(again);
      expect(again.why(id)?.doubt).toBe("here");
      good(await settles(again, id, answer));
      await looks(again, laptop);
      await looks(again, laptop);
      expect([answer, again.mode(id), laptop.mode(id)]).toEqual([answer, "on", "on"]);
      await laptop.does(id, comment(item, "Goes on"));
      await looks(again);
      expect(notes(again, id)).toContain("Goes on");
    }
  });
});

test("a backup from before the first sync goes on without a question, whatever Hub leaves out by now (PH-173)", async () => {
  const server = await newServer();
  const desk = await computerOn(server, "Desk", { me: server.desk });
  await desk.knows();
  const { id, item } = desk.project("Garden shed", "GS");
  const fields = { kind: "Issue", title: "Oil it", resources: ["opt/things/shed/hinge.png"] };
  await desk.does(id, { type: "create", fields });
  await looks(desk);
  const dir = backup(desk);
  await starts(desk, id);
  await looks(desk);
  await desk.does(id, comment(item, "Later"));
  const again = await putBack(server, desk, dir);
  linked(again.store, "/opt/things/shed");
  await looks(again);
  expect(again.sync.syncedAt(id)).toBeUndefined();
  expect(await again.desk.copying.brings(id)).toEqual({ ok: true });
  expect([again.mode(id), notes(again, id)]).toEqual(["on", ["Later"]]);
});

describe("the words for a project that doesn't go on", () => {
  test("a computer that joined again names its old entry, and goes on once that is out", async () => {
    const { server, desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, true));
    await desk.does(id, comment(item, "Alone"));
    const old = desk.me.key;
    await desk.rejoins(laptop, true);
    await laptop.desk.trusts.lets(desk.me.key, "Desk");
    await desk.desk.trusts.lets(laptop.me.key, "Laptop");
    await looks(desk, laptop);
    const text = stoppedWords({ doubt: "former" }, "Desk");
    expect(await desk.shows(id)).toEqual({ is: "stopped", text });
    expect(text).toContain("remove it in Settings under Sync");
    good(await server.signed("POST", "/v1/computers/remove", { key: old }, desk.me));
    await desk.knows();
    await looks(desk);
    expect([desk.mode(id), notes(desk, id)]).toEqual(["here", ["Alone"]]);
    await starts(desk, id);
    await looks(desk, laptop);
    await looks(desk, laptop);
    expect([desk.mode(id), notes(laptop, id)]).toEqual(["on", ["Alone"]]);
  });

  test.each([1, 2])(
    "two computers that both went on by themselves hear of each other (%i)",
    async (more) => {
      const { desk, laptop, id, item } = await two();
      // The first one did more, so the server has more than what the other one has.
      for (const [at, some] of [
        [desk, more],
        [laptop, 1],
      ] as const) {
        good(await at.desk.copying.settles.alone(id));
        for (let i = 0; i < some; i++) await at.does(id, comment(item, `${at.name} ${i}`));
      }
      await starts(desk, id);
      await looks(desk);
      await starts(laptop, id);
      await looks(laptop);
      expect([desk.mode(id), laptop.why(id)?.doubt]).toEqual(["on", "taken"]);
      const text = await laptop.shows(id);
      expect(text).toMatchObject({ text: expect.stringContaining("another of your computers") });
    },
  );

  test("a first copy on which Hub breaks says so", async () => {
    const { desk } = await two();
    const { id } = desk.project("Attic", "AT");
    const { textsOf } = desk.sync;
    desk.sync.textsOf = () => {
      throw Error("The disk is full");
    };
    await starts(desk, id);
    await looks(desk);
    expect(await desk.shows(id)).toEqual({ is: "closed", text: waitsWords("fault") });
    expect(waitsWords("fault")).toContain("disk is full");
    desk.sync.textsOf = textsOf;
    await looks(desk, desk);
    expect(await desk.shows(id)).toEqual({ is: "current" });
  });

  test("a server that has no room says so, and the project stays here as it was", async () => {
    const { desk } = await two();
    const { id } = desk.project("Attic", "AT");
    const full = { ok: false, reason: "full", why: "No room" };
    desk.net.before = ({ url }) =>
      /\/copy\b/.test(url) ? Response.json(full, { status: 507 }) : undefined;
    await starts(desk, id);
    await looks(desk);
    expect(await desk.shows(id)).toEqual({ is: "off", failed: failedWords("room") });
    expect(failedWords("room")).toContain("as many projects as it can take");
    desk.net.before = undefined;
    await starts(desk, id);
    await looks(desk, desk);
    expect(await desk.shows(id)).toEqual({ is: "current" });
  });

  test("it has room again once another project was deleted there, as Hub says", async () => {
    const most = limits as { projects: number };
    const had = most.projects;
    most.projects = 2;
    try {
      const { desk } = await two();
      const [boat, attic] = [desk.project("Boat", "BO"), desk.project("Attic", "AT")];
      await desk.syncs(boat.id);
      await starts(desk, attic.id);
      await looks(desk, desk);
      expect(await desk.shows(attic.id)).toEqual({ is: "off", failed: failedWords("room") });
      const off = { type: "stop", projectId: boat.id } as const;
      good(await desk.asks(off, "Delete it from the server"));
      await looks(desk);
      await starts(desk, attic.id);
      await looks(desk, desk);
      expect(await desk.shows(attic.id)).toEqual({ is: "current" });
    } finally {
      most.projects = had;
    }
  });

  test("a server that is gone for good can be left, and the project goes on here", async () => {
    const { desk, id, item } = await two();
    desk.net.down = true;
    await looks(desk);
    const { can, line } = syncWords((await desk.shows(id)) ?? { is: "off" });
    expect([can, line?.text]).toEqual([false, expect.stringContaining(goneForGood)]);
    desk.leaves();
    await looks(desk);
    good(await desk.asks({ type: "stop", projectId: id }, "Keep it here only"));
    await desk.does(id, comment(item, "Here alone"));
    expect(notes(desk, id)).toEqual(["Here alone"]);
  });

  test("the version on the server can also be this computer's, from before a backup", () => {
    const offer = { entries: 1, messages: 0, pictures: 0, computers: [], paths: 0, places: 0 };
    const { detail } = therePrompt("Garden shed", {
      ...{ address: "https://hub.example", cloudWork: false },
      offer: offer as never,
    });
    expect(detail).toContain("or from this one before you restored a backup");
  });
});
