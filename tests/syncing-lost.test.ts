import { describe, expect, test } from "vitest";
import { brokenConnection, type On, two } from "./fixtures/syncDesk";
import { comment, failsInside, is, looks, loses, notes, rounds } from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/* What the server did and this computer never heard of, since its answer got lost (B106, ADR 0099). */
const ended = (run: Promise<unknown>) =>
  run.then(
    () => "saved",
    (error) => error.closed ?? String(error),
  );
const texts = async (at: On) => (await at.unsaved()).map(({ text }) => text);

describe("a change that is on the server, though its answer got lost", () => {
  test.each([
    ["clock", 401],
    ["limited", 429],
    ["unauthorized", 401],
    ["changed", 400],
    ["unavailable", 404],
  ])(
    "isn't called missing where the next try is refused, and isn't made twice (%s)",
    async (reason, status) => {
      const { server, desk, laptop, id, item } = await two();
      const request = crypto.randomUUID();
      const act = () => desk.does(id, comment(item, "Once"), "Painter", request);
      await loses(desk, "after", "/changes", act);
      desk.net.before = (r) => {
        // The server itself refuses all from a computer whose clock is wrong.
        if (reason === "clock") return server.ask(r, Date.now() + 60 * 60_000);
        return is(r, "POST", "/changes")
          ? Response.json({ ok: false, reason, why: "Not now", now: Date.now() }, { status })
          : undefined;
      };
      await ended(act());
      await looks(desk);
      expect(await desk.unsaved()).toEqual([]);
      desk.net.before = undefined;
      expect(await ended(act())).toBe("saved");
      await looks(desk, laptop);
      expect([notes(desk, id), notes(laptop, id)]).toEqual([["Once"], ["Once"]]);
      expect([await desk.unsaved(), await desk.shows(id)]).toEqual([[], { is: "current" }]);
    },
  );

  test("leaves no word of a server that failed, once that is well again", async () => {
    for (const then of ["one more try fails", "the laptop had it alone meanwhile"]) {
      const { desk, laptop, id, item } = await two();
      await loses(desk, "after", "/changes", () => desk.does(id, comment(item, "Mine")));
      await looks(laptop);
      if (then === "one more try fails") {
        await laptop.does(id, comment(item, "Theirs"));
        desk.net.before = (r) => (is(r, "POST", "/changes") ? failsInside() : undefined);
        await looks(desk);
        desk.net.before = undefined;
      } else {
        good(await laptop.desk.copying.away(id, false));
        await looks(desk);
        good(await laptop.desk.copying.start(id, { address: laptop.address }));
        await looks(laptop);
      }
      await rounds(2, desk, laptop);
      expect([then, await desk.shows(id)]).toEqual([then, { is: "current" }]);
    }
  });
});

describe("a change that never got there", () => {
  test("is shown also where it was on its way while another computer took the project", async () => {
    const { desk, laptop, id, item } = await two();
    const gate = () => {
      let open = () => {};
      const isOpen = new Promise<void>((done) => {
        open = done;
      });
      return { isOpen, open };
    };
    const [asks, answer, goes, breaks] = [gate(), gate(), gate(), gate()];
    desk.net.before = async (r) => {
      if (is(r, "POST", "/v1/news")) {
        asks.open();
        await answer.isOpen;
      }
      if (!is(r, "POST", "/changes")) return undefined;
      goes.open();
      await breaks.isOpen;
      throw brokenConnection();
    };
    const looking = desk.desk.look();
    await asks.isOpen;
    const writing = ended(desk.does(id, comment(item, "Nobody hears of this")));
    await goes.isOpen;
    good(await laptop.desk.copying.away(id, false));
    answer.open();
    await looking;
    breaks.open();
    expect(await writing).toBe("unsure");
    desk.net.before = undefined;
    await rounds(1, desk);
    expect([desk.mode(id), desk.sync.waiting(), await texts(desk)]).toEqual([
      ...["away", [], ["Nobody hears of this"]],
    ]);
  });

  test("has one line, however often its request was sent, and its number is never used again", async () => {
    const { desk, laptop, id, item } = await two();
    const act = () => desk.does(id, comment(item, "The first"), "Painter", request);
    const request = crypto.randomUUID();
    for (const note of ["One", "Two"]) {
      await loses(desk, "before", "/changes", act);
      await laptop.does(id, comment(item, note));
      await looks(desk);
    }
    const [one, ...more] = await desk.unsaved();
    expect([one?.text, more]).toEqual(["The first", []]);
    // While the owner reads the question, it's saved after all, and another one gets lost.
    await desk.asks({ type: "forget", unsaved: one?.id ?? 0 }, async () => {
      await act();
      const other = () => desk.does(id, comment(item, "Nobody has seen this"), "Mason");
      await loses(desk, "before", "/changes", other);
      await laptop.does(id, comment(item, "Three"));
      await looks(desk);
      return "Remove it";
    });
    expect(await texts(desk)).toEqual(["Nobody has seen this"]);
  });

  test("leaves no line without words, once the owner's lists are changed again", async () => {
    const { desk, laptop, id, item } = await two();
    const act = () =>
      desk.desk.through(() => {
        const now = desk.store.preferences();
        const from = desk.get(id).status;
        const [old] = now.statuses.filter((one) => one.id === from || one.name === from);
        const [to] = now.statuses.filter((one) => one !== old);
        if (!old || !to) throw Error("It has no such status");
        const { name } = old;
        const gone = { group: "statuses" as const, id: old.id, name, replacement: to.id };
        const next = {
          ...{ ...now, retired: [...now.retired, gone] },
          statuses: now.statuses.filter((one) => one !== old),
          defaultStatus: now.defaultStatus === old.id ? to.id : now.defaultStatus,
        };
        return desk.store.configure(next, undefined);
      });
    await loses(desk, "before", "/changes", async () => act());
    await laptop.does(id, comment(item, "One"));
    await looks(desk);
    await act();
    await looks(desk, laptop, desk);
    expect(await desk.unsaved()).toEqual([]);
  });
});

describe("the last answer of a copy or a move got lost", () => {
  test.each([
    ["the first copy", "Delete it from the server"],
    ["the first copy", "Keep a copy to read"],
    ["the way back", "Delete it from the server"],
    ["the way back", "Keep a copy to read"],
  ])("%s, and another computer has it to itself since (%s)", async (what, answer) => {
    const { desk, laptop, id, item } = await two();
    good(await laptop.desk.copying.away(id, what === "the way back"));
    await looks(desk);
    await laptop.does(id, comment(item, "Before"));
    laptop.net.after = (r) => {
      if (!is(r, "POST", what === "the way back" ? "/moves" : "/copied")) return;
      laptop.net.down = true;
      throw brokenConnection();
    };
    good(await laptop.desk.copying.start(id, { address: laptop.address }));
    await laptop.desk.copying.goesOn(id);
    laptop.net.after = undefined;
    await looks(desk, desk);
    good(await desk.asks({ type: "stop", projectId: id }, answer));
    await desk.does(id, comment(item, "On the desk alone"));
    laptop.net.down = false;
    await looks(laptop);
    expect(await ended(laptop.does(id, comment(item, "On the laptop")))).toBe("away");
    await looks(laptop);
    expect([desk.mode(id), laptop.mode(id)]).toEqual(["here", "away"]);
    expect(await laptop.shows(id)).toEqual({ is: "away", computer: "Desk" });
  });

  test("what the server keeps is what the owner said last", async () => {
    const { desk, id } = await two();
    const stop = (answer: string) => desk.asks({ type: "stop", projectId: id }, answer);
    desk.net.after = (r) => {
      if (is(r, "POST", "/moves")) throw brokenConnection();
    };
    await stop("Delete it from the server");
    desk.net.after = undefined;
    good(await stop("Keep a copy to read"));
    await looks(desk, desk);
    expect(await (await desk.desk.server())?.stands(id)).toMatchObject({ ok: true });
  });
});
