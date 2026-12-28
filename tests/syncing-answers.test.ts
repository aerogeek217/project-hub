import { describe, expect, test } from "vitest";
import { type On, two } from "./fixtures/syncDesk";
import { comment, is, limit, looks, notes, pause, rounds } from "./fixtures/syncShared";

/* A server that answers, and doesn't say what is new (B106, ADR 0099). */
const refuses = (at: On, method: string, path: string, reason = "internal") => {
  at.net.before = (request) =>
    is(request, method, path)
      ? Response.json({ ok: false, reason, why: "Something went wrong." }, { status: 500 })
      : undefined;
};
const news = async (at: On) => {
  const reply = await (await at.desk.server())?.news({});
  if (!reply || "reason" in reply) throw Error("It gave none");
  return reply;
};
const noNews = "gives Hub nothing new";

describe("a server that answers with an error of its own", () => {
  test.each([
    ["internal", "POST", "/v1/news"],
    ["limited", "POST", "/v1/news"],
    ["internal", "GET", "/v1/says"],
    ["internal", "GET", "/v1/settings"],
  ])("doesn't leave a project up to date (%s for %s %s)", async (reason, method, path) => {
    const { desk, laptop, id, item } = await two();
    expect(await desk.shows(id)).toEqual({ is: "current" });
    refuses(desk, method, path, reason);
    await laptop.does(id, comment(item, "Did you see this?"));
    pause(laptop, true);
    await looks(laptop, desk);
    const bad = { is: "closed", text: expect.stringContaining(noNews) };
    expect(await desk.shows(id)).toEqual(bad);
    // Nor after what was sent got there, or after a start.
    await desk.does(id, comment(item, "Mine"));
    expect(await desk.shows(id)).toEqual(bad);
    desk.restarts();
    await looks(desk);
    // The pause comes as well, unless it's just that which it doesn't give.
    expect([await desk.shows(id), desk.own.paused]).toEqual([bad, path === "/v1/says"]);
    desk.net.before = undefined;
    await looks(desk);
    expect([await desk.shows(id), desk.own.paused]).toEqual([{ is: "current" }, true]);
    expect(notes(desk, id)).toEqual(["Did you see this?", "Mine"]);
  });

  test("gets no changes where it kept something back, whatever it answers after that", async () => {
    const { server, desk, laptop, id, item } = await two();
    limit(desk, id, 3);
    await looks(desk, laptop);
    const { status: _, ...old } = await server.signed("GET", "/v1/settings", undefined, laptop.me);
    const { settings: n } = await news(laptop);
    pause(desk, true);
    await rounds(2, desk);
    laptop.later(22 * 60_000);
    laptop.net.after = async (request, reply) => {
      if (is(request, "GET", "/v1/settings")) return Response.json(old);
      if (is(request, "POST", "/v1/news"))
        return Response.json({ ...((await reply.json()) as object), settings: n });
      return undefined;
    };
    await looks(laptop);
    expect(laptop.desk.trouble()).toMatchObject({ why: "withheld" });
    for (const reason of ["internal", undefined]) {
      if (reason) refuses(laptop, "POST", "/v1/news", reason);
      else laptop.net.down = true;
      await looks(laptop);
      laptop.net.down = false;
      await expect(laptop.does(id, comment(item, "Goes nowhere"))).rejects.toMatchObject({
        closed: "withheld",
      });
    }
    laptop.net.before = undefined;
    laptop.net.after = undefined;
    await looks(laptop);
    await laptop.does(id, comment(item, "Here again"));
    expect([laptop.own.paused, laptop.desk.trouble()]).toEqual([true, undefined]);
  });
});
