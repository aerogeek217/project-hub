import { describe, expect, test } from "vitest";
import { brokenConnection, type On, two } from "./fixtures/syncDesk";
import { comment, looks, notes } from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

/*
 * A change that never got to the server, once whoever made it was told that nobody knows (B106,
 * ADR 0099). It isn't made by itself later on, and the owner sees what it was.
 */
const isChange = (request: Request) =>
  request.method === "POST" && new URL(request.url).pathname.endsWith("/changes");
/** Does something while nothing that is sent gets there, and expects that nobody knows. */
async function lost(at: On, run: () => Promise<unknown>) {
  at.net.before = (request) => {
    if (isChange(request)) throw brokenConnection();
  };
  await expect(run()).rejects.toMatchObject({ closed: "unsure" });
  at.net.before = undefined;
}
const texts = async (at: On) => (await at.unsaved()).map(({ text }) => text);

describe("a change that never got to the server", () => {
  test.each(["at once", "after a restart"])(
    "is shown to the owner %s, once somebody else went on with the project",
    async (when) => {
      const { desk, laptop, id, item } = await two();
      await lost(desk, () => desk.does(id, comment(item, "The hinge is on the left.\nOil it!")));
      // Hub still asks, so nobody has to do anything yet.
      expect(await desk.unsaved()).toEqual([]);
      if (when === "after a restart") desk.restarts();
      await laptop.does(id, comment(item, "Something else"));
      await looks(desk);
      const [one, ...more] = await desk.unsaved();
      expect(more).toEqual([]);
      expect(one).toMatchObject({
        ...{ projectId: id, title: "Garden shed", text: "The hinge is on the left.\nOil it!" },
        says: "You commented on “The hinge of Garden shed”.",
      });
      expect(one?.unsure).toBeUndefined();
      expect([notes(desk, id), await desk.shows(id)]).toEqual([
        ["Something else"],
        { is: "current" },
      ]);
      expect(desk.failures).toEqual([]);
    },
  );

  test("is shown for a message, and for what an agent did", async () => {
    const { desk, laptop, id, item } = await two();
    const start = { type: "start", kind: "update", subject: "Oil", body: "It squeaks." };
    await lost(desk, () => desk.tells(id, null, start));
    await laptop.does(id, comment(item, "One"));
    await looks(desk);
    const agent = "Painter";
    await lost(desk, () => desk.does(id, comment(item, "Needs two coats"), agent));
    await laptop.does(id, comment(item, "Two"));
    await looks(desk);
    expect((await desk.unsaved()).map(({ says, text }) => [says, text])).toEqual([
      ["Painter commented on “The hinge of Garden shed”.", "Needs two coats"],
      ["You started the topic “Oil”.", "Oil\n\nIt squeaks."],
    ]);
  });

  test("isn't missing any more once it's done again", async () => {
    const { desk, laptop, id, item } = await two();
    const request = crypto.randomUUID();
    await lost(desk, () => desk.does(id, comment(item, "Same request"), undefined, request));
    await laptop.does(id, comment(item, "One"));
    await looks(desk);
    await lost(desk, () => desk.does(id, comment(item, "Typed again")));
    await laptop.does(id, comment(item, "Two"));
    await looks(desk);
    await lost(desk, () => desk.does(id, comment(item, "Never again")));
    await laptop.does(id, comment(item, "Three"));
    await looks(desk);
    expect(await texts(desk)).toEqual(["Never again", "Typed again", "Same request"]);
    await desk.does(id, comment(item, "Same request"), undefined, request);
    expect(await texts(desk)).toEqual(["Never again", "Typed again"]);
    await desk.does(id, comment(item, "Typed again"));
    expect(await texts(desk)).toEqual(["Never again"]);
    expect(notes(desk, id)).toEqual(["One", "Two", "Three", "Same request", "Typed again"]);
  });

  test("is removed when the owner says so, and only after they were asked", async () => {
    const { desk, laptop, id, item } = await two();
    await lost(desk, () => desk.does(id, comment(item, "Gone")));
    await laptop.does(id, comment(item, "One"));
    await looks(desk);
    const [one] = await desk.unsaved();
    const forget = { type: "forget", unsaved: one?.id ?? 0 } as const;
    await desk.asks(forget);
    expect(await texts(desk)).toEqual(["Gone"]);
    await desk.asks(forget, "Remove it");
    expect(await texts(desk)).toEqual([]);
  });

  test("is kept where another key signed it, as after this computer joined again", async () => {
    const { desk, laptop, id, item } = await two();
    await lost(desk, () => desk.does(id, comment(item, "By the former key")));
    await desk.rejoins(laptop);
    await looks(laptop, desk);
    await desk.desk.trusts.lets(laptop.me.key, laptop.name);
    await looks(desk);
    expect([notes(desk, id), await texts(desk)]).toEqual([[], ["By the former key"]]);
  });

  test("is kept where another computer took the project to itself, also if nobody can say", async () => {
    for (const [copy, unsure] of [
      [true, undefined],
      [false, true],
    ] as const) {
      const { desk, laptop, id, item } = await two();
      await lost(desk, () => desk.does(id, comment(item, "Before it left")));
      good(await laptop.desk.copying.away(id, copy));
      await looks(desk);
      const all = await desk.unsaved();
      expect(all).toMatchObject([{ text: "Before it left" }]);
      expect(all[0]?.unsure).toBe(unsure);
    }
  });

  test("isn't missing where it did get there before another computer took the project", async () => {
    const { desk, laptop, id, item } = await two();
    desk.net.after = (request) => {
      if (isChange(request)) throw brokenConnection();
    };
    await expect(desk.does(id, comment(item, "It did"))).rejects.toMatchObject({
      closed: "unsure",
    });
    desk.net.after = undefined;
    await looks(laptop);
    good(await laptop.desk.copying.away(id, false));
    desk.restarts();
    await looks(desk);
    expect(await desk.unsaved()).toMatchObject([{ text: "It did", unsure: true }]);
    // It comes back with all that is in it.
    good(await laptop.desk.copying.start(id, { address: laptop.address }));
    await looks(laptop, desk);
    await looks(desk);
    expect([notes(desk, id), await texts(desk)]).toEqual([["It did"], []]);
  });

  test("whoever hears that nothing was saved finds nothing of it there", async () => {
    const { desk, id, item } = await two();
    desk.net.down = true;
    await expect(desk.does(id, comment(item, "Offline"))).rejects.toMatchObject({
      closed: "offline",
    });
    desk.net.down = false;
    await looks(desk);
    expect(await desk.unsaved()).toEqual([]);
  });
});
