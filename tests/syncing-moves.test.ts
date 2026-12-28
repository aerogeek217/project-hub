import { describe, expect, test } from "vitest";
import { SyncClosed } from "../packages/core/syncing";
import {
  brokenConnection,
  computerOn,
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
  const all = (["before", "after"] as const).flatMap((when) =>
    [1, 2, 3, 4].map((from) => [when, from] as const),
  );
  test.each(all)(
    "%s the server has a request: nothing is lost or doubled (%i of 4)",
    async (when, from) => {
      let ends = 0;
      for (let last = from; ; last += 4) {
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
      expect(ends).toBeGreaterThan(5);
    },
  );
});
