import { describe, expect, test } from "vitest";
import { SyncClosed } from "../packages/core/syncing";
import { brokenConnection, type On, two } from "./fixtures/syncDesk";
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
const isChange = (request: Request) => new URL(request.url).pathname.endsWith("/changes");

describe("a project that syncs", () => {
  test("the first copy goes, and another computer that the owner let in gets it", async () => {
    const { desk, laptop, id } = await two();
    expect([desk.mode(id), laptop.mode(id)]).toEqual(["on", "on"]);
    expect(laptop.at(id)).toEqual(desk.at(id));
    expect(laptop.get(id).history.length).toBe(desk.get(id).history.length);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("a change goes to the server, and to the other computer with its next look", async () => {
    const { desk, laptop, id, item, topic } = await two();
    await desk.does(id, comment(item, "Which hinge?"));
    await desk.tells(id, topic, { type: "reply", body: "Not that one" });
    expect(desk.at(id)).not.toEqual(laptop.at(id));
    await laptop.desk.look();
    expect(laptop.at(id)).toEqual(desk.at(id));
    // This one didn't look, so it hears of it from the server when it writes.
    await laptop.does(id, comment(item, "The left one."), "Builder");
    await desk.does(id, comment(item, "Fine."));
    await laptop.desk.look();
    for (const at of [desk, laptop]) {
      expect(notes(at, id)).toEqual(["Which hinge?", "The left one.", "Fine."]);
      expect(at.failures).toEqual([]);
    }
    expect(laptop.at(id)).toEqual(desk.at(id));
  });

  test("two that claim the same work at once: one has it, and the other is told", async () => {
    const { desk, laptop, id } = await two();
    const item = await desk.does(id, {
      type: "create",
      fields: { kind: "Issue", title: "The latch", stage: "To do" },
    });
    await laptop.desk.look();
    const claims = (at: On, name: string) =>
      at.does(id, { type: "claim", id: item, worker: { kind: "Agent", name } }, name);
    const all = await Promise.allSettled([claims(desk, "Builder"), claims(laptop, "Painter")]);
    expect(all.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    await desk.desk.look();
    await laptop.desk.look();
    expect(laptop.at(id)).toEqual(desk.at(id));
    const claimed = desk.get(id).history.filter(({ work }) => work?.type === "claim");
    expect(claimed).toHaveLength(2);
  });

  test("a change is there once, whatever became of the answer to it", async () => {
    const { desk, id, item } = await two();
    let left = 1;
    desk.net.after = (request) => {
      if (isChange(request) && left-- > 0) throw brokenConnection();
    };
    await desk.does(id, comment(item, "One"));
    expect(notes(desk, id)).toEqual(["One"]);
    // Neither of two tries got an answer. Nobody knows, so it's neither there nor gone.
    left = 9;
    const request = crypto.randomUUID();
    expect(await why(desk.does(id, comment(item, "Two"), undefined, request))).toBe("unsure");
    expect(notes(desk, id)).toEqual(["One"]);
    expect(await why(desk.does(id, comment(item, "Three")))).toBe("offline");
    left = 0;
    // Whoever asks for the same once more hears that it was saved, and it's there once.
    await desk.does(id, comment(item, "Two"), undefined, request);
    await desk.does(id, comment(item, "Three"));
    expect(notes(desk, id)).toEqual(["One", "Two", "Three"]);
    expect(desk.failures).toEqual([]);
  });

  test("one that waits counts with the next look, also after Hub was closed", async () => {
    const { desk, laptop, id, item } = await two();
    desk.net.after = (request) => {
      if (isChange(request)) throw brokenConnection();
    };
    await why(desk.does(id, comment(item, "Lost and found")));
    desk.restarts();
    desk.net.after = undefined;
    // Another computer went on with it meanwhile.
    await laptop.does(id, comment(item, "And more"));
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["Lost and found", "And more"]);
    // One that never got there isn't made by itself later on.
    desk.net.before = (request) => {
      if (isChange(request)) throw brokenConnection();
    };
    await why(desk.does(id, comment(item, "Never came")));
    desk.restarts();
    desk.net.before = undefined;
    await laptop.does(id, comment(item, "Something else"));
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["Lost and found", "And more", "Something else"]);
    expect((await desk.unsaved()).map(({ text }) => text)).toEqual(["Never came"]);
    await desk.does(id, comment(item, "Last"));
    expect(desk.failures).toEqual([]);
  });

  test("without the server a project can be read, and everything else goes on", async () => {
    const { desk, id, item } = await two();
    const alone = desk.project("Attic", "AT");
    desk.net.down = true;
    expect(await why(desk.does(id, comment(item, "Hello?")))).toBe("offline");
    expect(
      await why(desk.tells(id, null, { type: "start", kind: "update", subject: "A", body: "B" })),
    ).toBe("offline");
    await desk.does(alone.id, comment(alone.item, "Dusty"));
    expect(notes(desk, alone.id)).toEqual(["Dusty"]);
    expect(await desk.desk.look()).toMatchObject({ why: "offline" });
    desk.net.down = false;
    await desk.does(id, comment(item, "Hello!"));
    expect(notes(desk, id)).toEqual(["Hello!"]);
    expect(await desk.desk.look()).toBeUndefined();
  });

  test("nothing of a project that doesn't sync is sent", async () => {
    const { desk, item, id } = await two();
    const alone = desk.project("Attic of secrets", "AT");
    await desk.does(alone.id, comment(alone.item, "Under the third board"));
    await desk.does(id, comment(item, "Oil it"));
    await desk.desk.look();
    const all = desk.net.sent.join("\n") + desk.net.bodies.join("\n");
    expect(all).toContain("Oil it");
    for (const text of [alone.id, "Attic", "third board"]) expect(all).not.toContain(text);
  });

  test("at the end of the day's limit it says until when, and goes on after that", async () => {
    const { desk, id, item } = await two();
    // Cloudflare's page, which comes before the server hears of anything.
    desk.net.before = () => new Response("error code: 1027", { status: 429 });
    expect(await why(desk.does(id, comment(item, "One more")))).toBe("today");
    const { until } = desk.desk.trouble() ?? {};
    expect(new Date(until ?? 0).toISOString()).toMatch(/T00:00:00.000Z$/);
    desk.net.before = undefined;
    await desk.does(id, comment(item, "One more"));
    expect(notes(desk, id)).toEqual(["One more"]);
    expect(desk.desk.trouble()).toBeUndefined();
  });

  test("when the day ends in the middle of a change, it's kept and counts once", async () => {
    const { desk, laptop, id, item } = await two();
    const until = Date.now() + 1_800_000;
    const no = () =>
      Response.json({ ok: false, reason: "today", why: "No", until }, { status: 503 });
    // The server had written it, or it hadn't. It can't say which.
    desk.net.after = (request) => (isChange(request) ? no() : undefined);
    expect(await why(desk.does(id, comment(item, "Written")))).toBe("unsure");
    expect(desk.desk.trouble()).toMatchObject({ why: "today", until });
    desk.net.after = undefined;
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["Written"]);
    desk.net.before = (request) => (isChange(request) ? no() : undefined);
    expect(await why(desk.does(id, comment(item, "Not written")))).toBe("unsure");
    desk.net.before = undefined;
    await desk.desk.look();
    await laptop.desk.look();
    for (const at of [desk, laptop]) expect(notes(at, id)).toEqual(["Written", "Not written"]);
    expect(desk.desk.trouble()).toBeUndefined();
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("a project that the owner put back on the server stops on every computer, also when nobody writes", async () => {
    const { server, desk, laptop, id, item } = await two();
    const back = server.keeps(id);
    await desk.does(id, comment(item, "Later"));
    await laptop.desk.look();
    back();
    for (const at of [desk, laptop]) at.later(31 * 60_000);
    for (const at of [desk, laptop]) {
      await at.desk.look();
      expect([at.mode(id), at.why(id)?.doubt]).toEqual(["stopped", "behind"]);
      expect(notes(at, id)).toEqual(["Later"]);
    }
  });
});

describe("a change that the server doesn't take, or says nothing of", () => {
  test("it got there, and then Cloudflare itself turns the second try away", async () => {
    const { desk, laptop, id, item } = await two();
    let tries = 0;
    const full = () => new Response("error code: 1027", { status: 429 });
    desk.net.before = (request) => (isChange(request) && ++tries > 1 ? full() : undefined);
    desk.net.after = (request) => {
      if (isChange(request)) throw brokenConnection();
    };
    // Nobody may say that it wasn't saved, or it would be done once more.
    expect(await why(desk.does(id, comment(item, "Once")))).toBe("unsure");
    expect([tries, desk.sync.waiting()]).toEqual([2, [id]]);
    [desk.net.before, desk.net.after] = [undefined, undefined];
    await desk.desk.look();
    await laptop.desk.look();
    expect([desk, laptop].map((at) => notes(at, id))).toEqual([["Once"], ["Once"]]);
    // Where the first try is turned away, the server never saw it.
    desk.net.before = (request) => (isChange(request) ? full() : undefined);
    expect(await why(desk.does(id, comment(item, "Never")))).toBe("today");
    expect(desk.sync.waiting()).toEqual([]);
  });

  /** Two computers with two projects that sync. */
  async function both() {
    const it = await two();
    const attic = it.desk.project("Attic", "AT");
    await it.desk.syncs(attic.id);
    good(await it.laptop.desk.copying.brings(attic.id));
    return { ...it, attic };
  }

  test("it holds up its project alone, and the others get their news", async () => {
    const { desk, laptop, id, item, attic } = await both();
    desk.net.before = (request) =>
      request.url.endsWith(`${id}/changes`)
        ? Response.json({ ok: false, reason: "internal" }, { status: 500 })
        : undefined;
    expect(await why(desk.does(id, comment(item, "Waits")))).toBe("unsure");
    await laptop.does(attic.id, comment(attic.item, "In the attic"));
    await desk.desk.look();
    expect(notes(desk, attic.id)).toEqual(["In the attic"]);
    expect(await desk.shows(attic.id)).toEqual({ is: "current" });
    expect(await why(desk.does(id, comment(item, "And another")))).toBe("offline");
    desk.net.before = undefined;
    await desk.desk.look();
    expect(notes(desk, id)).toEqual(["Waits"]);
  });

  test("another computer took the project to itself a moment before, so it's refused and never counts", async () => {
    const { desk, laptop, id, item, attic } = await both();
    let isFirst = true;
    desk.net.before = async (request) => {
      if (!isChange(request) || !isFirst) return;
      isFirst = false;
      good(await laptop.desk.copying.away(id, true));
    };
    expect(await why(desk.does(id, comment(item, "Too late")))).toBe("away");
    expect([desk.sync.waiting(), desk.mode(id)]).toEqual([[], "away"]);
    await laptop.does(attic.id, comment(attic.item, "In the attic"));
    await desk.desk.look();
    expect(notes(desk, attic.id)).toEqual(["In the attic"]);
    good(await laptop.desk.copying.start(id, { address: laptop.address }));
    await laptop.desk.copying.goesOn(id);
    for (const at of [desk, laptop, desk]) await at.desk.look();
    expect([desk, laptop].map((at) => notes(at, id))).toEqual([[], []]);
    expect(desk.failures).toEqual([]);
  });

  test.each(["with a copy to read", "with nothing kept"])(
    "it never got there, and another computer took the project to itself, %s",
    async (how) => {
      const { desk, laptop, id, item } = await two();
      desk.net.before = (request) => {
        if (isChange(request)) throw brokenConnection();
      };
      expect(await why(desk.does(id, comment(item, "Nobody knows")))).toBe("unsure");
      desk.net.before = undefined;
      good(await laptop.desk.copying.away(id, how === "with a copy to read"));
      desk.restarts();
      await desk.desk.look();
      expect([desk.mode(id), desk.sync.waiting(), desk.failures]).toEqual(["away", [], []]);
      expect(await why(desk.does(id, comment(item, "Again")))).toBe("away");
    },
  );
});
