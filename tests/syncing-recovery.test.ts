import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { Doubtful } from "../packages/core/arriving";
import { cancelPrompt } from "../packages/core/syncPrompts";
import {
  brokenConnection,
  computerOn,
  folder,
  newServer,
  type On,
  pairs,
  two,
} from "./fixtures/syncDesk";
import { good } from "./server/fixtures/cloud";

/* What the owner does once two versions of a project went apart, or the server was put back (B106). */
const comment = (id: string, note: string) => ({ type: "comment", id, note });
/** The comments of a project, in order. */
const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
const looks = async (...all: On[]) => {
  for (let n = 0; n < 2; n++) for (const at of all) await at.desk.look();
};
const ours = "Use this computer's version";
const theirs = "Use the server's version";
const settles = (at: On, projectId: string, answer: string) =>
  at.asks({ type: "settle", projectId }, answer);
const ends = (request: Request, end: string) => new URL(request.url).pathname.endsWith(end);

/** A project that went on apart on two computers. It stopped on the desk, and syncs on the laptop. */
async function apart() {
  const it = await two();
  const { desk, laptop, id, item } = it;
  good(await desk.desk.copying.away(id, true));
  await laptop.desk.look();
  await desk.does(id, comment(item, "From the desk"));
  good(await laptop.desk.copying.takeBack(id));
  await laptop.does(id, comment(item, "From the laptop"));
  await looks(desk, laptop);
  expect([desk.mode(id), laptop.mode(id)]).toEqual(["stopped", "on"]);
  return it;
}
/** The desk sends its version in place of the server's, and is cut off before the end of it. */
async function cutOff() {
  const it = await apart();
  const { desk, id } = it;
  desk.net.before = (request) => {
    if (ends(request, "/copied")) throw brokenConnection();
  };
  good(await settles(desk, id, ours));
  await desk.desk.copying.goesOn(id);
  desk.net.before = undefined;
  expect(desk.mode(id)).toBe("first");
  return it;
}

describe("a computer sends its version in place of the server's", () => {
  test("it's lost on the way, and the others go on as before", async () => {
    const { server, desk, laptop, id, item } = await cutOff();
    desk.net.down = true;
    for (let n = 0; n < 2; n++) {
      laptop.later(31 * 60_000);
      await laptop.desk.look();
    }
    await laptop.does(id, comment(item, "Still here"));
    expect([await laptop.shows(id), laptop.desk.trouble()]).toEqual([{ is: "current" }, undefined]);
    const tower = await computerOn(server, "Tower");
    await pairs(server, laptop, tower);
    good(await tower.desk.copying.brings(id));
    expect(notes(tower, id)).toEqual(["From the laptop", "Still here"]);
    // It's found again after all, and the owner hasn't seen there what came since.
    desk.net.down = false;
    await looks(desk, laptop);
    expect([desk.mode(id), desk.why(id)?.doubt]).toEqual(["stopped", "taken"]);
    expect(notes(laptop, id)).toEqual(["From the laptop", "Still here"]);
    good(await settles(desk, id, ours));
    await looks(desk, laptop);
    expect(desk.mode(id)).toBe("on");
    good(await settles(laptop, id, theirs));
    expect(notes(laptop, id)).toEqual(["From the desk"]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("the owner stops it, and the server keeps what it has", async () => {
    const { server, desk, laptop, id } = await cutOff();
    good(await desk.asks({ type: "stop", projectId: id }, "Stop sending"));
    expect(desk.asked.at(-1)).toEqual(cancelPrompt("Garden shed", "instead"));
    await looks(desk, laptop);
    expect([await desk.shows(id), await laptop.shows(id)]).toEqual([
      { is: "off" },
      { is: "current" },
    ]);
    expect([notes(desk, id), notes(laptop, id)]).toEqual([["From the desk"], ["From the laptop"]]);
    // The owner can still decide otherwise.
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await looks(desk, laptop);
    good(await settles(desk, id, theirs));
    expect(notes(desk, id)).toEqual(["From the laptop"]);
    expect(await server.signed("GET", `/v1/projects/${id}`)).toMatchObject({ ok: true });
  });

  test("its end got there and the answer didn't, so to stop it means what it says", async () => {
    const { desk, laptop, id } = await apart();
    desk.net.after = (request) => {
      if (ends(request, "/copied")) throw brokenConnection();
    };
    good(await settles(desk, id, ours));
    await desk.desk.copying.goesOn(id);
    desk.net.after = undefined;
    good(await desk.asks({ type: "stop", projectId: id }, "Stop sending"));
    // The server has a copy to read, which the owner asked for before.
    await looks(desk, laptop);
    expect([desk.mode(id), laptop.why(id)?.doubt]).toEqual(["here", "changed"]);
    good(await settles(laptop, id, theirs));
    await looks(desk, laptop);
    expect([laptop.mode(id), notes(laptop, id)]).toEqual(["away", ["From the desk"]]);
  });

  test("nothing goes there before the server said what it has", async () => {
    const { server, desk, laptop, id } = await apart();
    desk.net.before = (request) =>
      ends(request, "/newer")
        ? Response.json({ ok: false, reason: "internal" }, { status: 500 })
        : undefined;
    const before = desk.net.sent.length;
    expect(await settles(desk, id, ours)).toMatchObject({ ok: false });
    const sent = desk.net.sent.slice(before).filter((one) => one.startsWith("PUT"));
    expect([desk.mode(id), sent]).toEqual(["stopped", []]);
    desk.net.before = undefined;
    await looks(desk, laptop);
    expect([desk.mode(id), notes(laptop, id)]).toEqual(["stopped", ["From the laptop"]]);
    expect(await server.signed("GET", `/v1/projects/${id}`)).toMatchObject({ ok: true });
    good(await settles(desk, id, ours));
    await looks(desk);
    expect(desk.mode(id)).toBe("on");
  });
});

describe("the owner takes the server's version", () => {
  test("something in it can't be read, so the project stays as it is here", async () => {
    const { desk, laptop, id, topic, item } = await apart();
    await laptop.tells(id, topic, { type: "reply", body: "From the laptop too" });
    // What a computer checks only while it writes, such as a message that another project has too.
    const had = desk.get(id).history.length;
    const { sync } = desk;
    const { arrive } = sync;
    sync.arrive = () => {
      throw new Doubtful("unsound", { said: 3 });
    };
    expect(await settles(desk, id, theirs)).toMatchObject({ ok: false });
    expect([desk.mode(id), desk.get(id).history.length, notes(desk, id)]).toEqual([
      ...["stopped", had, ["From the desk"]],
    ]);
    // It's as it was, so everything the owner could decide before they still can.
    sync.arrive = arrive;
    good(await settles(desk, id, theirs));
    expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["From the laptop"]]);
    await desk.does(id, comment(item, "On top of it"));
    await looks(laptop);
    expect(notes(laptop, id)).toEqual(["From the laptop", "On top of it"]);
  });
});

describe("another computer had more before the server was put back", () => {
  test("the owner takes the server's version on both, and that settles it", async () => {
    const { server, desk, laptop, id, item } = await two();
    const all = [desk, laptop];
    await desk.does(id, comment(item, "One"));
    await looks(...all);
    const back = server.keeps(id);
    await desk.does(id, comment(item, "Two"));
    await looks(...all);
    // Each has said how far it is by now.
    for (const at of all) at.later(31 * 60_000);
    await looks(...all);
    back();
    // The list of projects still has the newer state until it's compared with the project.
    for (const at of all) at.later(31 * 60_000);
    await looks(...all);
    expect(all.map((at) => at.why(id)?.doubt)).toEqual(["behind", "behind"]);
    for (const at of all) good(await settles(at, id, theirs));
    await looks(...all);
    expect(all.map((at) => [at.mode(id), notes(at, id)])).toEqual([
      ["on", ["One"]],
      ["on", ["One"]],
    ]);
    // They still notice what the server holds back from then on.
    await desk.does(id, comment(item, "Three"));
    desk.later(31 * 60_000);
    await desk.desk.look();
    const { at } = laptop.sync.syncedAt(id) ?? {};
    laptop.net.after = async (request, reply) => {
      if (!request.url.includes("/newer")) return undefined;
      const said = await reply.json();
      return Response.json({ ...said, at, entries: [], messages: [], written: [] });
    };
    laptop.later(31 * 60_000);
    await laptop.desk.look();
    expect(laptop.why(id)).toMatchObject({ doubt: "withheld", key: desk.me.key });
  });
});

describe("something else happens while Hub waits for an answer", () => {
  test("the project goes on by itself while the owner reads the question", async () => {
    const { desk, id, item } = await two();
    // It stopped for something that is over by now.
    desk.sync.stands(id, {
      ...{ mode: "stopped", was: "on" },
      why: { doubt: "refused", at: new Date().toISOString() },
    });
    for (const answer of [ours, theirs, "Continue without syncing"]) {
      good(
        await desk.asks({ type: "settle", projectId: id }, async () => {
          good(await desk.desk.copying.settles.again(id));
          return answer;
        }),
      );
      expect([answer, desk.mode(id)]).toEqual([answer, "on"]);
      desk.sync.stands(id, { mode: "stopped", was: "on" });
    }
    good(await desk.desk.copying.settles.again(id));
    await desk.does(id, comment(item, "As before"));
    expect(notes(desk, id)).toEqual(["As before"]);
  });

  test("a project stops while it's moved to this computer, and stays like that", async () => {
    const { desk, id } = await two();
    desk.net.after = async (request) => {
      if (ends(request, "/moves"))
        desk.sync.stands(id, {
          ...{ mode: "stopped", was: "on" },
          why: { doubt: "refused", at: new Date().toISOString() },
        });
    };
    expect(await desk.desk.copying.away(id, true)).toMatchObject({ ok: false, why: "stopped" });
    expect(desk.mode(id)).toBe("stopped");
    desk.net.after = undefined;
    // The server has done what it was asked for, and that comes out once somebody looks again.
    good(await desk.desk.copying.settles.again(id));
    expect(desk.mode(id)).toBe("here");
  });

  test("another copy takes the place of the one that is just being read", async () => {
    const { desk, laptop, id, item } = await two();
    for (const note of ["One", "Two"]) await desk.does(id, comment(item, note));
    let isFirst = true;
    laptop.net.after = async (request, reply) => {
      if (!isFirst || !request.url.includes("/newer")) return undefined;
      isFirst = false;
      const said = await reply.json();
      // Only a part of it, and of a copy that is gone when the next part is asked for.
      said.copy.of.id = crypto.randomUUID();
      said.entries.length = 1;
      return Response.json(said);
    };
    await laptop.desk.look();
    expect([isFirst, laptop.mode(id), notes(laptop, id)]).toEqual([false, "on", ["One", "Two"]]);
  });
});

describe("the server is put back to an earlier state", () => {
  test.each(["sent anew", "back from a computer, with nothing kept"])(
    "that was before the project was %s",
    async (how) => {
      const { server, desk, laptop, id, item } = await two();
      await desk.does(id, comment(item, "One"));
      await looks(desk, laptop);
      const back = server.keeps(id);
      if (how === "sent anew") {
        good(await desk.desk.copying.away(id, true));
        await looks(desk, laptop);
        good(await laptop.desk.copying.takeBack(id));
        await looks(desk, laptop);
        good(await settles(desk, id, ours));
      } else {
        good(await desk.desk.copying.away(id, false));
        await looks(desk, laptop);
        good(await desk.desk.copying.start(id, { address: desk.address }));
      }
      await looks(desk, laptop);
      if (laptop.mode(id) === "stopped") good(await settles(laptop, id, theirs));
      await desk.does(id, comment(item, "Two"));
      await looks(desk, laptop);
      expect([notes(desk, id), notes(laptop, id)]).toEqual([
        ["One", "Two"],
        ["One", "Two"],
      ]);
      back();
      for (const at of [desk, laptop]) at.later(31 * 60_000);
      await looks(desk, laptop);
      expect([desk.mode(id), laptop.mode(id)]).toEqual(["stopped", "stopped"]);
      // The owner picks the newest, and all of it is there again.
      good(await settles(desk, id, ours));
      await looks(desk);
      good(await settles(laptop, id, theirs));
      await laptop.does(id, comment(item, "Three"));
      await looks(desk, laptop);
      expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["One", "Two", "Three"]]);
      expect([desk.failures, laptop.failures]).toEqual([[], []]);
    },
  );
});

describe("what an agent in the cloud wrote is missing on the server when a project comes back to it", () => {
  /** It's on the desk alone and was changed there. The server is put back to before the agent. */
  async function missing(what: "entry" | "message", after: boolean) {
    const it = await two();
    const { server, desk, laptop, id, item } = it;
    await desk.does(id, comment(item, "Before"));
    const lead = await server.agent({ projects: [id], level: "coordinate" });
    const back = server.keeps(id);
    if (what === "entry") good(await lead.writes("desktop", comment(item, "From the cloud")));
    else {
      const start = { type: "start", item, body: "From the cloud" };
      good(await lead.writes("discuss", { action: start }));
    }
    if (after) await desk.does(id, comment(item, "On top of it"));
    await looks(laptop, desk);
    good(await desk.asks({ type: "stop", projectId: id }, "Keep a copy to read"));
    await desk.does(id, comment(item, "On the desk"));
    back();
    return it;
  }
  const start = (projectId: string) => ({
    ...{ type: "start" as const, projectId, computers: [], cloudWork: false },
  });
  /** Until nothing is under way. That it ends at all is what these tests are about. */
  async function goesBack(at: On, id: string) {
    await at.asks(start(id), "Start syncing");
    for (let n = 0; n < 5; n++) await at.desk.look();
    return [at.mode(id), at.why(id)?.doubt];
  }
  const all = (["entry", "message"] as const).flatMap((what) =>
    [false, true].flatMap((after) =>
      [ours, theirs].map((answer) => [what, after, answer] as const),
    ),
  );
  test.each(all)(
    "an %s, with a change of this computer after it: %s. The owner chooses: %s",
    async (what, after, answer) => {
      const { desk, laptop, id, item } = await missing(what, after);
      const [{ history }, sent] = [desk.get(id), desk.net.sent.length];
      expect(await goesBack(desk, id)).toEqual(["stopped", "behind"]);
      // Nothing of it went there, and nothing changed here.
      expect(desk.net.sent.slice(sent).filter((one) => /^P\w+ .*projects/.test(one))).toEqual([]);
      expect(desk.get(id).history).toEqual(history);
      desk.restarts();
      good(await settles(desk, id, "Check again"));
      await looks(desk);
      expect([desk.mode(id), desk.why(id)?.doubt]).toEqual(["stopped", "behind"]);
      good(await settles(desk, id, answer));
      await looks(desk, laptop);
      expect(desk.mode(id)).toBe("on");
      if (laptop.mode(id) === "stopped") good(await settles(laptop, id, theirs));
      await laptop.does(id, comment(item, "Together again"));
      await looks(desk, laptop);
      expect(notes(desk, id)).toEqual([
        ...["Before"],
        ...(answer === ours && what === "entry" ? ["From the cloud"] : []),
        ...(answer === ours && after ? ["On top of it"] : []),
        ...(answer === ours ? ["On the desk"] : []),
        "Together again",
      ]);
      expect([laptop.at(id), notes(laptop, id)]).toEqual([desk.at(id), notes(desk, id)]);
      expect([desk.mode(id), laptop.mode(id)]).toEqual(["on", "on"]);
      expect([desk.failures, laptop.failures]).toEqual([[], []]);
    },
  );
});

describe("two versions that went apart lead to the owner's choice, and that joins them", () => {
  const start = (projectId: string) => ({
    ...{ type: "start" as const, projectId, computers: [], cloudWork: false },
  });
  async function goes(...all: On[]) {
    for (let n = 0; n < 3; n++) await looks(...all);
  }
  /** The one that stopped takes the server's version, and both go on from there. */
  async function joins(late: On, other: On, id: string, item: string) {
    expect([late.mode(id), other.mode(id)]).toEqual(["stopped", "on"]);
    const [was, there] = [late.backups(), notes(other, id)];
    good(await settles(late, id, theirs));
    expect([late.at(id), late.mode(id), late.backups()]).toEqual([other.at(id), "on", was + 1]);
    expect(notes(late, id)).toEqual(there);
    await late.does(id, comment(item, "Together again"));
    await looks(other);
    expect(notes(other, id)).toEqual([...there, "Together again"]);
  }

  test("after a project went on here by itself and is synced again", async () => {
    const { desk, laptop, id, item } = await apart();
    good(await settles(desk, id, "Continue without syncing"));
    await desk.does(id, comment(item, "Desk alone"));
    await laptop.does(id, comment(item, "Laptop meanwhile"));
    good(await desk.asks(start(id), "Start syncing"));
    await goes(desk, laptop);
    await joins(desk, laptop, id, item);
  });

  test("after two computers with the same backup began at the same moment", async () => {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    const { id, item } = desk.project("Garden shed", "GS");
    const dir = folder();
    const db = new DatabaseSync(desk.path);
    db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
    db.close();
    const tablet = await computerOn(server, "Tablet", { dir });
    await pairs(server, desk, tablet);
    await desk.does(id, comment(item, "On the desk"));
    await tablet.does(id, comment(item, "On the tablet"));
    const both = [desk, tablet];
    await Promise.all(both.map((at) => at.asks(start(id), "Start syncing").then(good)));
    for (const at of both) await at.desk.copying.goesOn(id);
    const [late, other] = desk.mode(id) === "on" ? [tablet, desk] : [desk, tablet];
    expect([late.mode(id), other.mode(id)]).toEqual(["here", "on"]);
    // What it says is to try again, and that shows what happened.
    good(await late.asks(start(id), "Start syncing"));
    await goes(...both);
    await joins(late, other, id, item);
  });
});
