import { describe, expect, test } from "vitest";
import { brokenConnection, type On, two } from "./fixtures/syncDesk";
import {
  comment,
  failsInside,
  is,
  limit,
  looks,
  notes,
  pause,
  rounds,
} from "./fixtures/syncShared";
import { good } from "./server/fixtures/cloud";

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
const noNews = "only answers with an error";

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
    // `failing` is what the line on every page goes by (B218).
    const bad = { is: "closed", text: expect.stringContaining(noNews), failing: true };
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

  test("is said on every page while it answers everything like that, until it's well (B218)", async () => {
    const { desk, laptop, id, item } = await two();
    desk.net.before = failsInside;
    for (const step of ["at once", "after a change", "after a restart"]) {
      if (step === "after a change")
        await expect(desk.does(id, comment(item, "Mine"))).rejects.toMatchObject({
          closed: "unsure",
        });
      if (step === "after a restart") desk.restarts();
      await looks(desk);
      expect([step, await desk.shows(id)]).toEqual([
        step,
        { is: "closed", text: expect.stringContaining(noNews), failing: true },
      ]);
    }
    desk.net.before = undefined;
    await looks(desk, laptop);
    expect([await desk.shows(id), notes(desk, id)]).toEqual([{ is: "current" }, ["Mine"]]);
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

  test.each([
    ["that another computer has the project to itself", "/newer"],
    ["that another computer has the project to itself", "/v1/projects"],
    ["that it was sent anew", "/newer"],
  ])("doesn't leave a project up to date where it lists %s (%s)", async (what, path) => {
    const { desk, laptop, id } = await two();
    if (what === "that it was sent anew") {
      good(await laptop.desk.copying.settles.anew(id));
      await laptop.desk.copying.goesOn(id);
    } else good(await laptop.desk.copying.away(id, path === "/newer"));
    desk.net.before = (request) => {
      const isIt = path === "/newer" ? is(request, "GET", path) : request.url.endsWith(id);
      return isIt && request.method === "GET" ? failsInside() : undefined;
    };
    for (const step of ["at once", "after a restart"]) {
      if (step === "after a restart") desk.restarts();
      await looks(desk);
      expect([step, (await desk.shows(id))?.is]).toEqual([step, "closed"]);
    }
    desk.net.before = undefined;
    await looks(desk, desk);
    expect((await desk.shows(id))?.is).toBe(what.includes("itself") ? "away" : "current");
  });

  test.each(["/v1/says", "/v1/settings"])(
    "doesn't show a project as up to date while Hub waits for the rest (%s)",
    async (path) => {
      const { desk, laptop, id } = await two();
      pause(laptop, true);
      await looks(laptop);
      const seen: unknown[] = [];
      desk.net.before = async (request) => {
        if (!is(request, "GET", path)) return undefined;
        seen.push((await desk.shows(id))?.is);
        throw brokenConnection();
      };
      for (let i = 0; i < 3; i++) await looks(desk);
      // The first look can't know yet that no answer comes.
      expect(seen.length).toBeGreaterThan(2);
      expect(seen.slice(2)).not.toContain("current");
    },
  );

  test.each(["wrote in it", "has it to itself"])(
    "lets a project go on by itself once it's well (the laptop %s)",
    async (what) => {
      const { desk, laptop, id, item } = await two();
      await rounds(1, desk, laptop);
      await laptop.does(id, comment(item, "News"));
      await rounds(1, laptop);
      const isMoved = what === "has it to itself";
      if (isMoved) good(await laptop.desk.copying.away(id, false));
      const path = isMoved ? /\/projects\/[^/]+$/ : /\/newer$/;
      desk.net.before = (request) =>
        request.method === "GET" && path.test(new URL(request.url).pathname)
          ? failsInside()
          : undefined;
      desk.later(11 * 60_000);
      await looks(desk);
      expect((await desk.shows(id))?.is).toBe("closed");
      await looks(desk);
      expect(desk.why(id)?.doubt).toBe("withheld");
      desk.net.before = undefined;
      await looks(desk, desk);
      expect([(await desk.shows(id))?.is, desk.why(id)]).toEqual([
        isMoved ? "away" : "current",
        undefined,
      ]);
    },
  );

  test("can name any time at which a day's limit is over, and Hub goes by none that can't be", async () => {
    const { desk, id } = await two();
    for (const until of [1e300, 8.64e15 + 1, -1, Date.UTC(2090, 0)]) {
      desk.net.before = () =>
        Response.json({ ok: false, reason: "today", why: "No", until }, { status: 429 });
      await looks(desk);
      const now = await desk.shows(id);
      if (now?.is !== "limit") throw Error(`It shows ${now?.is}`);
      expect(Date.parse(now.until) - Date.now()).toBeLessThan(25 * 3_600_000);
    }
  });
});

describe("a server that says that a project is on this computer alone", () => {
  /** What it says of every project from now on. */
  const says = (at: On, make: (at: { revision: number }) => object) => {
    at.net.after = async (request, reply) => {
      if (request.method !== "GET" || !/\/projects\/[^/]+$/.test(new URL(request.url).pathname))
        return undefined;
      const said = (await reply.json()) as { ok: boolean; at: { revision: number } };
      return Response.json(said.ok ? { ...said, at: { ...said.at, ...make(said.at) } } : said);
    };
  };

  test("is asked about too where the owner takes its version for another reason", async () => {
    const { desk, laptop, id, item } = await two();
    await desk.does(id, comment(item, "From the desk"));
    laptop.net.after = async (request, reply) =>
      is(request, "GET", "/newer")
        ? new Response((await reply.text()).replace("From the desk", "Form the desk"))
        : undefined;
    await looks(laptop);
    expect(laptop.why(id)?.doubt).toBe("changed");
    const home = { key: laptop.me.key, name: laptop.name, at: Date.now() };
    laptop.net.after = async (request, reply) => {
      if (!is(request, "GET", "/newer")) return undefined;
      return Response.json({ ...((await reply.json()) as object), home });
    };
    await laptop.asks({ type: "settle", projectId: id }, "Use the server's version");
    expect([laptop.mode(id), laptop.why(id)?.doubt]).toEqual(["stopped", "here"]);
    await expect(laptop.does(id, comment(item, "Alone"))).rejects.toMatchObject({
      closed: "stopped",
    });
  });

  test("and gives two answers that don't fit keeps no look going for ever", async () => {
    const { desk, id } = await two();
    good(await desk.desk.copying.away(id, true));
    good(await desk.desk.copying.start(id, { address: desk.address }));
    says(desk, ({ revision }) => ({ revision: revision + 5 }));
    await desk.desk.copying.goesOn(id);
    expect(desk.net.sent.length).toBeLessThan(60);
    desk.net.after = undefined;
    await desk.asks({ type: "settle", projectId: id }, "Check again");
    await looks(desk, desk);
    expect(await desk.shows(id)).toEqual({ is: "current" });
  });
});
