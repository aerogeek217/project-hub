import { createHash } from "node:crypto";
import { copyFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { evaluationRoot, pictureDesk } from "../apps/desktop/evaluation";
import { SyncClosed } from "../packages/core/syncing";
import { failedWords, syncFailed } from "../packages/core/syncPrompts";
import { png } from "./fixtures/pictures";
import {
  brokenConnection,
  computerOn,
  folder,
  type Net,
  newServer,
  type On,
  pairs,
  two,
} from "./fixtures/syncDesk";
import { good } from "./server/fixtures/cloud";

const comment = (id: string, note: string) => ({ type: "comment", id, note });
/** The comments of a project, in order. */
const notes = (at: On, id: string) =>
  at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
const why = async (run: Promise<unknown>) => {
  const error = await run.then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(error instanceof SyncClosed)) throw error ?? Error("It went through");
  return error.closed;
};

describe("moving a project to a computer and back", () => {
  test("the owner goes on without the server, and everything comes back once", async () => {
    const { desk, laptop, id, item, topic } = await two();
    good(await desk.desk.copying.away(id, true));
    expect([desk.mode(id), desk.sync.syncedAt(id)?.home?.name]).toEqual(["here", "Desk"]);
    await laptop.desk.look();
    expect([laptop.mode(id), laptop.sync.syncedAt(id)?.home?.name]).toEqual(["away", "Desk"]);
    expect(await why(laptop.does(id, comment(item, "Me too")))).toBe("away");
    desk.net.down = true;
    for (const note of ["In the garden", "Still there"]) await desk.does(id, comment(item, note));
    await desk.tells(id, topic, { type: "reply", body: "It rains" });
    expect(desk.net.sent.length).toBeGreaterThan(0);
    desk.net.down = false;
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.look();
    expect(desk.mode(id)).toBe("on");
    await laptop.desk.look();
    expect(laptop.mode(id)).toBe("on");
    expect(laptop.at(id)).toEqual(desk.at(id));
    await laptop.does(id, comment(item, "Me too"));
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["In the garden", "Still there", "Me too"]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("a computer that goes back to a backup from when it had it alone goes on from there", async () => {
    const { server, desk, laptop, id, item, topic } = await two();
    good(await desk.desk.copying.away(id, true));
    await desk.does(id, comment(item, "In the garden"));
    await desk.tells(id, topic, { type: "reply", body: "It rains" });
    const dir = folder();
    const files = new DatabaseSync(join(desk.dir, "hub.sqlite"));
    files.prepare("VACUUM INTO ?").run(join(dir, "hub.sqlite"));
    files.close();
    copyFileSync(join(desk.dir, "server.trust.json"), join(dir, "server.trust.json"));
    // All that it did alone goes there signed as one, from before the backup to after it.
    await desk.does(id, comment(item, "Still there"));
    await desk.tells(id, topic, { type: "reply", body: "Less now" });
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.look();
    desk.leaves();
    await laptop.desk.look();
    await laptop.does(id, comment(item, "Me too"));
    const again = await computerOn(server, "Desk", { me: desk.me, dir });
    await again.knows();
    // It only knows that it had the project alone, and that is how it gets there again.
    good(await again.desk.copying.start(id, { address: again.address }));
    await again.desk.look();
    expect([again.mode(id), again.why(id)]).toEqual(["on", undefined]);
    expect(notes(again, id)).toEqual(["In the garden", "Still there", "Me too"]);
    expect(again.at(id)).toEqual(laptop.at(id));
    // What it has is signed all the way, so it can bring a server that lost it all of that.
    const of = again.sync.syncedAt(id)?.of;
    if (!of) throw Error();
    expect(again.sync.ranges(id, of)).toEqual(laptop.sync.ranges(id, of));
    expect([again.failures, laptop.failures]).toEqual([[], []]);
    again.leaves();
  });

  test("with nothing kept, the server has nothing of it, and it can go there again", async () => {
    const { server, desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, false));
    expect(await server.signed("GET", `/v1/projects/${id}`)).toMatchObject({ status: 404 });
    await laptop.desk.look();
    expect(laptop.mode(id)).toBe("away");
    await desk.does(id, comment(item, "Alone"));
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.look();
    expect([desk.mode(id), desk.why(id)]).toEqual(["on", undefined]);
    await laptop.desk.look();
    expect([laptop.mode(id), laptop.why(id)]).toEqual(["on", undefined]);
    expect(notes(laptop, id)).toEqual(["Alone"]);
    expect(laptop.at(id)).toEqual(desk.at(id));
  });

  test("the owner takes it back from a computer that is lost, and that one can't go on", async () => {
    for (const keep of [true, false]) {
      const { desk, laptop, id, item } = await two();
      good(await desk.desk.copying.away(id, keep));
      await laptop.desk.look();
      await desk.does(id, comment(item, "Nobody else knows"));
      good(await laptop.desk.copying.takeBack(id));
      await laptop.desk.look();
      expect(laptop.mode(id)).toBe("on");
      await laptop.does(id, comment(item, "On we go"));
      // The other one turns up again. What only it has is there, and the owner says what counts.
      await desk.desk.look();
      expect([desk.mode(id), desk.why(id)?.doubt]).toEqual(["stopped", "taken"]);
      expect(await why(desk.does(id, comment(item, "And now?")))).toBe("stopped");
      expect(notes(desk, id)).toEqual(["Nobody else knows"]);
      good(await desk.desk.copying.settles.theirs(id));
      expect(desk.backups()).toBe(1);
      expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["On we go"]]);
      await desk.does(id, comment(item, "Together again"));
      await laptop.desk.look();
      expect(notes(laptop, id)).toEqual(["On we go", "Together again"]);
      expect(laptop.at(id)).toEqual(desk.at(id));
    }
  });

  test("the owner keeps what is on this computer, and the others take that over", async () => {
    const { desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, true));
    await laptop.desk.look();
    await desk.does(id, comment(item, "From the desk"));
    good(await laptop.desk.copying.takeBack(id));
    await laptop.does(id, comment(item, "From the laptop"));
    await desk.desk.look();
    good(await desk.desk.copying.settles.anew(id));
    await desk.desk.look();
    expect([desk.mode(id), desk.desk.copying.failure(id)]).toEqual(["on", undefined]);
    await laptop.desk.look();
    // Its own went another way, so nothing is written over before the owner has said so there.
    expect(laptop.mode(id)).toBe("stopped");
    expect(notes(laptop, id)).toEqual(["From the laptop"]);
    good(await laptop.desk.copying.settles.theirs(id));
    expect(notes(laptop, id)).toEqual(["From the desk"]);
    expect(laptop.at(id)).toEqual(desk.at(id));
  });
});

describe("a computer that has a project to itself leaves the server and joins again", () => {
  const start = (projectId: string) => ({
    ...{ type: "start" as const, projectId, computers: [], cloudWork: false },
  });
  const settle = (projectId: string) => ({ type: "settle" as const, projectId });
  const looks = async (...all: On[]) => {
    for (let n = 0; n < 3; n++) for (const at of all) await at.desk.look();
  };
  /** It's on the laptop alone and was changed there, before it left and after. */
  async function rejoined(keep: boolean, meanwhile?: (desk: On, id: string) => Promise<unknown>) {
    const it = await two();
    const { server, desk, laptop, id, item } = it;
    good(await laptop.desk.copying.away(id, keep));
    await laptop.does(id, comment(item, "Before it left"));
    await desk.desk.look();
    const was = laptop.me.key;
    await laptop.rejoins(desk);
    await meanwhile?.(desk, id);
    await pairs(server, desk, laptop);
    await looks(laptop, desk);
    return { ...it, was };
  }
  /** Everything of it is on both, and each gets what the other one writes. */
  async function together(desk: On, laptop: On, id: string, item: string, had: string[]) {
    await laptop.does(id, comment(item, "From the laptop"));
    await desk.desk.look();
    await desk.does(id, comment(item, "From the desk"));
    await laptop.desk.look();
    expect(notes(laptop, id)).toEqual([...had, "From the laptop", "From the desk"]);
    expect([laptop.at(id), laptop.mode(id)]).toEqual([desk.at(id), "on"]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  }

  test.each([
    ["a copy to read", true],
    ["nothing", false],
  ])("it still has it, where the server keeps %s", async (_, keep) => {
    const { desk, laptop, id, item, was } = await rejoined(keep);
    expect([laptop.mode(id), laptop.why(id)]).toEqual(["here", undefined]);
    expect(await desk.shows(id)).toEqual({ is: "away", computer: "Laptop" });
    // Before the owner removes it, Hub still says what only it has, by the old key or the new one.
    for (const key of keep ? [laptop.me.key] : [laptop.me.key, was])
      expect((await desk.desk.trusts.only(key)).moved).toEqual(["Garden shed"]);
    await laptop.does(id, comment(item, "After it came back"));
    good(await laptop.asks(start(id), "Start syncing"));
    await looks(laptop, desk);
    await together(desk, laptop, id, item, ["Before it left", "After it came back"]);
  });

  test("it can start to sync again before it has looked", async () => {
    const { server, desk, laptop, id, item } = await two();
    good(await laptop.desk.copying.away(id, true));
    await laptop.does(id, comment(item, "Alone"));
    await laptop.rejoins(desk);
    good(await laptop.desk.copying.start(id, { address: laptop.address }));
    await pairs(server, desk, laptop);
    await looks(laptop, desk);
    await together(desk, laptop, id, item, ["Alone"]);
  });

  test("what it says to the server gets there, and the answer doesn't", async () => {
    const { desk, laptop, id, item } = await two();
    good(await laptop.desk.copying.away(id, true));
    await laptop.does(id, comment(item, "Alone"));
    await laptop.rejoins(desk);
    const was = laptop.sync.syncedAt(id)?.home?.key;
    // The server can't do it for a moment. That doesn't say that another computer has it.
    laptop.net.before = (request) =>
      request.url.endsWith("/moves")
        ? Response.json({ ok: false, reason: "internal" }, { status: 500 })
        : undefined;
    await laptop.desk.look();
    expect([laptop.mode(id), laptop.sync.syncedAt(id)?.home?.key]).toEqual(["here", was]);
    laptop.net.before = undefined;
    laptop.net.after = (request) => {
      if (request.url.endsWith("/moves")) throw brokenConnection();
    };
    await laptop.desk.look();
    expect([laptop.mode(id), laptop.sync.syncedAt(id)?.home?.key]).toEqual(["here", was]);
    await laptop.desk.look();
    const { key } = laptop.me;
    expect([laptop.mode(id), laptop.sync.syncedAt(id)?.home?.key]).toEqual(["here", key]);
  });

  test("the server still gives up what it was to keep nothing of", async () => {
    const { server, desk, laptop, id } = await two();
    laptop.net.before = (request) => {
      if (request.method === "DELETE") throw brokenConnection();
    };
    expect(await laptop.desk.copying.away(id, false)).toMatchObject({ ok: false, why: "kept" });
    laptop.net.before = undefined;
    await laptop.rejoins(desk);
    await looks(laptop, desk);
    expect([server.lists(id), laptop.mode(id)]).toEqual([undefined, "here"]);
    expect(laptop.sync.syncedAt(id)?.emptying).toBeUndefined();
  });

  test("it stopped for something else, and the server's version comes to it alone", async () => {
    const { server, desk, laptop, id, item } = await two();
    good(await laptop.desk.copying.away(id, true));
    await laptop.does(id, comment(item, "Alone"));
    const why = { doubt: "changed" as const, at: new Date().toISOString() };
    laptop.sync.stands(id, { mode: "stopped", was: "here", why });
    await laptop.rejoins(desk);
    await pairs(server, desk, laptop);
    good(await laptop.asks(settle(id), "Use the server's version"));
    await looks(laptop, desk);
    expect([laptop.mode(id), notes(laptop, id), laptop.backups()]).toEqual(["here", [], 1]);
    await laptop.does(id, comment(item, "Alone once more"));
    expect(await desk.shows(id)).toEqual({ is: "away", computer: "Laptop" });
  });

  test("another one has it by then, and this computer's version ends that", async () => {
    const { desk, laptop, id, item } = await rejoined(true, async (desk, id) => {
      good(await desk.desk.copying.takeBack(id));
      good(await desk.desk.copying.away(id, true));
    });
    await desk.does(id, comment(item, "On the desk"));
    expect([laptop.mode(id), laptop.why(id)?.doubt]).toEqual(["stopped", "taken"]);
    good(await laptop.asks(settle(id), "Use this computer's version"));
    await looks(laptop, desk);
    expect([laptop.mode(id), notes(laptop, id)]).toEqual(["on", ["Before it left"]]);
    // The desk has something that is only there, so its owner says what counts.
    expect([desk.mode(id), desk.why(id)?.doubt]).toEqual(["stopped", "taken"]);
    good(await desk.asks(settle(id), "Use the server's version"));
    await together(desk, laptop, id, item, ["Before it left"]);
  });

  test("another computer with a copy of its catalog doesn't take it over", async () => {
    const { server, desk, laptop, id, item } = await two();
    good(await laptop.desk.copying.away(id, true));
    const dir = folder();
    const db = new DatabaseSync(laptop.path);
    db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
    db.close();
    await laptop.does(id, comment(item, "On the laptop"));
    const tablet = await computerOn(server, "Tablet", { dir });
    await pairs(server, desk, tablet);
    await looks(tablet, desk, laptop);
    expect([tablet.mode(id), tablet.why(id)?.doubt]).toEqual(["stopped", "former"]);
    expect([laptop.mode(id), await desk.shows(id)]).toEqual([
      "here",
      { is: "away", computer: "Laptop" },
    ]);
    // Unless its owner says so, also where it leaves in the middle of that and joins again.
    tablet.net.before = (request) => {
      if (request.url.endsWith("/copied")) throw brokenConnection();
    };
    good(await tablet.asks(settle(id), "Use this computer's version"));
    await looks(tablet);
    expect(tablet.mode(id)).toBe("first");
    tablet.net.before = undefined;
    await tablet.rejoins(desk);
    await pairs(server, desk, tablet);
    await looks(tablet, desk, laptop);
    expect([tablet.mode(id), laptop.mode(id), laptop.why(id)?.doubt]).toEqual([
      ...["on", "stopped", "taken"],
    ]);
  });
});

describe("Hub stops anywhere", () => {
  /** Ends the program at that request, before the server has it or after. Nothing leaves any more. */
  const endsAt = (net: Net, at: number, when: "before" | "after") => {
    let n = 0;
    const over = () => {
      if (n > at || (n === at && when === "before")) throw brokenConnection();
    };
    net.before = () => {
      n++;
      over();
    };
    net.after = () => {
      if (n >= at) throw brokenConnection();
    };
    return () => n >= at;
  };
  /** What the owner does, step by step. Each can be asked for again, as they would after a start. */
  const steps = (id: string, item: string) => {
    const requests = Array.from({ length: 5 }, () => crypto.randomUUID());
    const says = (n: number) => async (at: On) => {
      await at.does(id, comment(item, `Note ${n}`), undefined, requests[n]);
      return notes(at, id).includes(`Note ${n}`);
    };
    const on = async (at: On) => {
      if (at.mode(id) === "on") return true;
      await at.desk.copying.start(id, { address: at.address });
      await at.desk.look();
      return at.mode(id) === "on";
    };
    const away = (keep: boolean) => async (at: On) =>
      (await at.desk.copying.away(id, keep)).ok && at.mode(id) === "here";
    return [on, says(0), away(true), says(1), on, says(2), away(false), says(3), on, says(4)];
  };

  // Every request that this takes is the last one once. They're shared out, so that no test is long.
  const parts = 8;
  const all = (["before", "after"] as const).flatMap((when) =>
    Array.from({ length: parts }, (_, i) => [when, i + 1] as const),
  );
  test.each(all)(
    "%s the server has a request: nothing is lost or doubled (from request %i)",
    async (when, from) => {
      let ends = 0;
      for (let last = from; ; last += parts) {
        const server = await newServer();
        const desk = await computerOn(server, "Desk", { me: server.desk });
        await desk.knows();
        const { id, item } = desk.project("Garden shed", "GS");
        await desk.desk.look();
        const isOver = endsAt(desk.net, last, when);
        const starts = () => {
          desk.restarts();
          [desk.net.before, desk.net.after] = [undefined, undefined];
        };
        let stopped = false;
        for (const step of steps(id, item))
          for (let tries = 0; ; tries++) {
            const isDone = await step(desk).catch((error) => {
              if (error instanceof SyncClosed) return false;
              throw error;
            });
            if (isDone && !(isOver() && !stopped)) break;
            if (tries > 3)
              throw Error(
                `${when} ${last}: ${step} ${JSON.stringify([desk.mode(id), desk.why(id), desk.failures])}`,
              );
            if (isOver() && !stopped) {
              stopped = true;
              starts();
              await desk.desk.look();
            }
          }
        const all = ["Note 0", "Note 1", "Note 2", "Note 3", "Note 4"];
        expect([when, last, notes(desk, id)]).toEqual([when, last, all]);
        expect(desk.failures).toEqual([]);
        [desk.net.before, desk.net.after] = [undefined, undefined];
        const laptop = await computerOn(server, "Laptop");
        await pairs(server, desk, laptop);
        expect(await laptop.desk.copying.brings(id)).toEqual({ ok: true });
        expect(laptop.at(id)).toEqual(desk.at(id));
        expect(notes(laptop, id)).toEqual(all);
        if (!stopped) break;
        ends++;
      }
      expect(ends).toBeGreaterThan(2);
    },
  );
});

describe("a list of projects that is older than what this computer did meanwhile", () => {
  /** One look, in the middle of which something else happens on that computer. */
  async function during(at: On, meanwhile: () => Promise<unknown>) {
    let isFirst = true;
    at.net.after = async (request) => {
      if (new URL(request.url).pathname !== "/v1/news" || !isFirst) return;
      isFirst = false;
      await meanwhile();
    };
    await at.desk.look();
  }
  const starts = async (at: On, id: string) => {
    good(await at.desk.copying.start(id, { address: at.address }));
    await at.desk.copying.goesOn(id);
  };

  test("the first copy ended", async () => {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    const { id } = desk.project("Garden shed", "GS");
    await during(desk, () => starts(desk, id));
    expect([desk.mode(id), desk.why(id)]).toEqual(["on", undefined]);
  });

  test("the project moved here", async () => {
    const { desk, id } = await two();
    await during(desk, async () => good(await desk.desk.copying.away(id, true)));
    expect([desk.mode(id), desk.why(id)]).toEqual(["here", undefined]);
  });

  test("the project went back, and the server had nothing of it before", async () => {
    const { desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, false));
    await desk.desk.look();
    await during(desk, () => starts(desk, id));
    expect(await desk.shows(id)).toEqual({ is: "current" });
    // What the owner writes now goes to the others, as the switch says.
    await desk.does(id, comment(item, "For all"));
    await laptop.desk.look();
    expect(notes(laptop, id)).toEqual(["For all"]);
  });

  test("one that really went elsewhere, or is gone, is still found", async () => {
    for (const keep of [true, false]) {
      const { desk, laptop, id } = await two();
      good(await desk.desk.copying.away(id, keep));
      await laptop.desk.look();
      good(await laptop.desk.copying.takeBack(id));
      await laptop.desk.copying.goesOn(id);
      await desk.desk.look();
      expect([keep, desk.why(id)?.doubt]).toEqual([keep, "taken"]);
    }
    const { server, desk, id } = await two();
    server.storage(id).empties();
    server.cold();
    desk.later(31 * 60_000);
    await desk.desk.look();
    expect(desk.why(id)?.doubt).toBe("behind");
  });
});

describe("the server is to keep nothing of a project", () => {
  const stops = (at: On, id: string) =>
    at.asks({ type: "stop", projectId: id }, "Delete it from the server");
  const there = async ({ server }: Awaited<ReturnType<typeof two>>, id: string) =>
    (await server.signed("GET", `/v1/projects/${id}`)).status;

  test("the connection breaks in between, and Hub deletes it there later", async () => {
    const all = await two();
    const { desk, id } = all;
    desk.net.before = (request) => {
      if (request.method === "DELETE") throw brokenConnection();
    };
    expect(await stops(desk, id)).toMatchObject({ ok: false, text: syncFailed.kept });
    expect([desk.mode(id), await desk.shows(id)]).toEqual(["here", { is: "off", kept: true }]);
    await desk.desk.look();
    expect(await there(all, id)).toBe(200);
    desk.net.before = undefined;
    await desk.desk.look();
    expect([await there(all, id), await desk.shows(id)]).toEqual([404, { is: "off" }]);
    expect(desk.failures).toEqual([]);
  });

  test("Hub closes in between, before or after the server moved it here", async () => {
    for (const part of ["DELETE", "POST"]) {
      const all = await two();
      const { desk, laptop, id } = all;
      const isPart = (request: Request) =>
        request.method === part && !request.url.endsWith("/news");
      // The answer to the move gets lost, or the rest of it never leaves.
      if (part === "POST")
        desk.net.after = (request) =>
          request.url.endsWith("/moves") ? new Promise(() => {}) : undefined;
      else desk.net.before = (request) => (isPart(request) ? new Promise(() => {}) : undefined);
      void stops(desk, id);
      const sent =
        part === "DELETE" ? `DELETE /v1/projects/${id}` : `POST /v1/projects/${id}/moves`;
      await expect.poll(() => desk.net.sent).toContain(sent);
      await expect
        .poll(async () => (await all.server.signed("GET", `/v1/projects/${id}`)).at.home)
        .toBeDefined();
      desk.restarts();
      [desk.net.before, desk.net.after] = [undefined, undefined];
      await desk.desk.look();
      expect([part, desk.mode(id), await there(all, id)]).toEqual([part, "here", 404]);
      await laptop.desk.look();
      expect(laptop.mode(id)).toBe("away");
    }
  });

  test("the move never got there, so the project syncs and stays on the server", async () => {
    const all = await two();
    const { desk, id, item } = all;
    desk.net.before = (request) => {
      if (request.url.endsWith("/moves")) throw brokenConnection();
    };
    expect(await stops(desk, id)).toMatchObject({ ok: false, text: failedWords("offline") });
    desk.net.before = undefined;
    await desk.desk.look();
    expect([desk.mode(id), await there(all, id)]).toEqual(["on", 200]);
    // And it isn't deleted when it's moved here some other day.
    await desk.does(id, comment(item, "Goes on"));
    good(await desk.desk.copying.away(id, true));
    await desk.desk.look();
    expect([desk.mode(id), await there(all, id)]).toEqual(["here", 200]);
  });

  test("it comes back later, though the list of projects couldn't be written once", async () => {
    const { server, desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, false));
    await laptop.desk.look();
    const about = server.about();
    const { lists } = about;
    about.lists = () => {
      about.lists = lists;
      throw Error("The host failed");
    };
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.copying.goesOn(id);
    await desk.desk.look();
    await laptop.desk.look();
    expect([desk.mode(id), laptop.mode(id)]).toEqual(["on", "on"]);
    await desk.does(id, comment(item, "Back"));
    await laptop.desk.look();
    expect(notes(laptop, id)).toEqual(["Back"]);
    server.failures.length = 0;
  });
});

describe.each(["today", "internal"])("the server did it, and its answer is %s", (reason) => {
  const until = Date.UTC(2027, 0, 5);
  const unsure = () =>
    Response.json(
      { ok: false, reason, ...(reason === "today" ? { until } : {}) },
      { status: reason === "today" ? 503 : 500 },
    );
  const ends = (request: Request, end: string) => new URL(request.url).pathname.endsWith(end);

  test("at the end of a first copy nothing changes here before Hub knows", async () => {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    const { id, item } = desk.project("Garden shed", "GS");
    desk.net.after = (request) => (ends(request, "/copied") ? unsure() : undefined);
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.copying.goesOn(id);
    expect(["offline", "today"]).toContain(await why(desk.does(id, comment(item, "Wait"))));
    desk.net.after = undefined;
    await desk.desk.look();
    expect([desk.mode(id), await desk.shows(id)]).toEqual(["on", { is: "current" }]);
  });

  test("on the way back nothing changes here before Hub knows", async () => {
    const { desk, laptop, id, item } = await two();
    good(await desk.desk.copying.away(id, true));
    await laptop.desk.look();
    await desk.does(id, comment(item, "Alone"));
    desk.net.after = (request) => (ends(request, "/moves") ? unsure() : undefined);
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.copying.goesOn(id);
    expect(["offline", "today"]).toContain(await why(desk.does(id, comment(item, "Wait"))));
    // The others have it by now.
    await laptop.desk.look();
    await laptop.does(id, comment(item, "On the laptop"));
    desk.net.after = undefined;
    for (let n = 0; n < 2; n++) await desk.desk.look();
    expect([desk.mode(id), notes(desk, id)]).toEqual(["on", ["Alone", "On the laptop"]]);
  });
});

describe("the pictures of a project", () => {
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  /** Files a bug with a picture and keeps that, and gives what the picture is known by. */
  async function files(at: On, id: string, shade: number) {
    const root = evaluationRoot(at.dir, "Project Hub");
    const { request } = pictureDesk({ root, catalog: at.store, through: at.desk.through });
    const [picture, bug] = [png(shade), crypto.randomUUID()];
    const report = { id: bug, projectId: id, title: "It sticks", description: "" };
    expect(await request({ type: "report", ...report, pictures: [picture] })).toHaveProperty(
      "project",
    );
    const kept = { projectId: id, request: bug, image: 0, digest: sha(picture) };
    const said = await request({ type: "keep", id: crypto.randomUUID(), ...kept });
    expect(said).toHaveProperty("project");
    return sha(picture);
  }

  test("one that wasn't kept is on the computer it was added on, and the others say so (PH-177)", async () => {
    const { desk, laptop, id } = await two();
    const deskOf = (at: On) =>
      pictureDesk({
        ...{ root: evaluationRoot(at.dir, "Project Hub"), catalog: at.store },
        ...{ through: at.desk.through, elsewhere: at.desk.wroteThere },
      }).request;
    const [picture, bug] = [png(0x40), crypto.randomUUID()];
    const report = { id: bug, projectId: id, title: "It sticks", description: "" };
    await deskOf(desk)({ type: "report", ...report, pictures: [picture] });
    await laptop.desk.look();
    await laptop.knows();
    const about = { projectId: id, request: bug, image: 0 };
    const sees = async (at: On) => {
      const seen = await deskOf(at)({ type: "read", ...about });
      const { type: _, ...rest } = "picture" in seen ? { type: 0, kept: seen.picture.kept } : seen;
      return rest;
    };
    expect(await sees(desk)).toEqual({ kept: "no" });
    expect(await sees(laptop)).toEqual({ problem: "elsewhere", computer: "Desk" });
    // Nothing of it left the desk.
    expect(desk.net.bodies.join().includes(Buffer.from(picture).toString())).toBe(false);

    // The owner keeps it there. The entry comes first, and the picture with the next look.
    const kept = { ...about, id: crypto.randomUUID(), digest: sha(picture) };
    expect(await deskOf(desk)({ type: "keep", ...kept })).toHaveProperty("project");
    laptop.net.before = (request) => {
      if (request.url.includes("/pictures")) throw brokenConnection();
    };
    await laptop.desk.look();
    expect(await sees(laptop)).toEqual({ problem: "coming" });
    laptop.net.before = undefined;
    for (let n = 0; n < 2; n++) await laptop.desk.look();
    expect(await sees(laptop)).toEqual({ kept: "yes" });
  });

  test("one of this computer that is gone says so, also once its key is new (PH-177)", async () => {
    const { desk, laptop, id } = await two();
    const root = evaluationRoot(desk.dir, "Project Hub");
    const elsewhere = (of: string, revision: number) => desk.desk.wroteThere(of, revision);
    const { request } = pictureDesk({
      ...{ root, catalog: desk.store, through: desk.desk.through, elsewhere },
    });
    const adds = async (title: string) => {
      const bug = crypto.randomUUID();
      const report = { id: bug, projectId: id, title, description: "" };
      await request({ type: "report", ...report, pictures: [png(0x40)] });
      rmSync(root, { recursive: true });
      return () => request({ type: "read", projectId: id, request: bug, image: 0 });
    };
    const reads = await adds("It sticks");
    const gone = { type: "read", problem: "gone" };
    expect(await reads()).toEqual(gone);
    await desk.rejoins(laptop);
    expect(await reads()).toEqual(gone);
    // Here alone, what is written isn't on the server, and no computer signed it.
    const more = await two();
    good(await more.desk.desk.copying.away(more.id, true));
    expect(more.desk.desk.wroteThere(more.id, more.desk.get(more.id).revision)).toBeUndefined();
    await more.desk.does(more.id, comment(more.item, "Alone"));
    expect(more.desk.desk.wroteThere(more.id, more.desk.get(more.id).revision)).toBeUndefined();
  });

  test("they go once more with a project that comes back after nothing was kept", async () => {
    const { desk, laptop, id, server } = await two();
    const digest = await files(desk, id, 0x40);
    await desk.desk.look();
    const isThere = () => server.pictures(id).get(digest).ok;
    expect(isThere()).toBe(true);
    good(await desk.desk.copying.away(id, false));
    expect(isThere()).toBe(false);
    good(await desk.desk.copying.start(id, { address: desk.address }));
    for (const at of [desk, desk, laptop, laptop]) await at.desk.look();
    expect([isThere(), !!laptop.store.picture(digest)]).toEqual([true, true]);
  });

  test("one that comes while the others are fetched is fetched with the next look", async () => {
    const { desk, laptop, id } = await two();
    const first = await files(desk, id, 0x40);
    let second = "";
    laptop.net.after = async (request) => {
      if (second || request.method !== "GET" || !request.url.includes("/pictures")) return;
      second = "on its way";
      second = await files(desk, id, 0x60);
      await laptop.desk.pull(id);
    };
    for (let n = 0; n < 3; n++) await laptop.desk.look();
    expect([first, second].map((digest) => !!laptop.store.picture(digest))).toEqual([true, true]);
  });

  test("one that is refused for good takes the change with it, and Hub goes on", async () => {
    const { desk, id, item } = await two();
    const root = evaluationRoot(desk.dir, "Project Hub");
    const { request } = pictureDesk({ root, catalog: desk.store, through: desk.desk.through });
    const picture = png(0x40);
    const bug = crypto.randomUUID();
    const report = { id: bug, projectId: id, title: "It sticks", description: "" };
    await request({ type: "report", ...report, pictures: [picture] });
    const isPicture = (request: Request) => request.url.includes("/pictures");
    // Hub is closed while it asks about the picture, so nobody knows whether the change ever left.
    desk.net.before = (request) => (isPicture(request) ? new Promise(() => {}) : undefined);
    const kept = { projectId: id, request: bug, image: 0, digest: sha(picture) };
    void request({ type: "keep", id: crypto.randomUUID(), ...kept }).catch(() => {});
    await expect.poll(() => desk.net.sent.some((one) => one.includes("/pictures"))).toBe(true);
    desk.restarts();
    expect(desk.sync.waiting()).toEqual([id]);
    let puts = 0;
    desk.net.before = (request) => {
      if (!isPicture(request) || request.method !== "PUT") return undefined;
      puts++;
      // It has too much to do at first, which says nothing of this picture.
      return puts < 3
        ? Response.json({ ok: false, reason: "limited" }, { status: 429 })
        : Response.json({ ok: false, reason: "full", why: "No room" }, { status: 507 });
    };
    await desk.desk.look();
    expect([puts, desk.sync.waiting()]).toEqual([3, []]);
    await desk.does(id, { type: "comment", id: item, note: "Without a picture" });
    expect([await desk.shows(id), desk.failures]).toEqual([{ is: "current" }, []]);
  });
});
