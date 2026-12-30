import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { farShows, howFar } from "../apps/desktop/howFar";
import { brokenConnection, computerOn, newServer, type On, pairs } from "./fixtures/syncDesk";
import { comment, is, looks, notes } from "./fixtures/syncShared";
import { type Cloud, good } from "./server/fixtures/cloud";

/*
 * How far a project is that goes to the server for the first time, or comes from there (PH-179). A
 * part is small here on both ways, so that no test needs a project of many megabytes.
 */
vi.mock("../apps/server/limits", async (original) => {
  const all = await original<typeof import("../apps/server/limits")>();
  return { ...all, limits: { ...all.limits, page: 12_000 } };
});
const part = { bytes: 12_000, texts: 4_000 };
/** Texts that no packing makes small. */
const long = Array.from({ length: 60 }, () => randomBytes(1_000).toString("base64"));
const said = { type: "start", kind: "update", subject: "Oil" };

async function large() {
  const server = await newServer();
  const desk = await computerOn(server, "Desk", { me: server.desk, part });
  await desk.knows();
  const { id, item } = desk.project("Garden shed", "GS");
  for (const note of long) desk.work(id, comment(item, note));
  return { server, desk, id, item };
}
const starts = async ({ desk, id }: { desk: On; id: string }) => {
  good(await desk.desk.copying.start(id, { address: desk.address }));
};
/** A second computer, which is to get the project. */
async function second(server: Cloud, desk: On) {
  const laptop = await computerOn(server, "Laptop", { part });
  await pairs(server, desk, laptop);
  laptop.net.sent.length = 0;
  return laptop;
}
/** What the window shows of it before and after each request, which take two seconds each. */
function sees(at: On, id: string) {
  const seen: number[] = [];
  const sees = () => {
    at.later(farShows.after);
    seen.push(...[at.desk.copying.far(id)].flatMap((one) => one ?? []));
  };
  at.net.before = sees;
  at.net.after = sees;
  return {
    ...{ seen, sees },
    goesUp: () => seen.every((one, i) => one >= (seen[i - 1] ?? 0)),
    steps: () => new Set(seen).size,
  };
}
/** From which entry each part began that went to the server, or that came from there. */
const parts = (at: On, what: "copy" | "newer") =>
  at.net.sent.flatMap((one) => {
    const { pathname, searchParams: query } = new URL(`https://x${one.split(" ")[1]}`);
    if (!pathname.endsWith(`/${what}`) || (query.get("what") ?? "entries") !== "entries") return [];
    return [Number(query.get(what === "copy" ? "from" : "after"))];
  });
const breaks = () => {
  throw brokenConnection();
};

afterEach(() => void vi.useRealTimers());

describe("a project of several parts", () => {
  test("shows how far it is on both computers, and that only goes up", async () => {
    const it = await large();
    const { server, desk, id } = it;
    await starts(it);
    const there = sees(desk, id);
    let once = false;
    // More is written while it goes, so there is more of it than there was.
    desk.net.after = (request) => {
      there.sees();
      if (once || !is(request, "PUT", "/copy")) return;
      once = true;
      for (const body of long.slice(0, 30)) desk.says(id, null, { ...said, body });
    };
    await desk.desk.copying.goesOn(id);
    expect(desk.mode(id)).toBe("on");
    expect(parts(desk, "copy").length).toBeGreaterThan(5);
    expect(there.steps()).toBeGreaterThan(5);
    expect(there.goesUp()).toBe(true);

    const laptop = await second(server, desk);
    const here = sees(laptop, id);
    laptop.net.after = async (request) => {
      here.sees();
      if (!is(request, "GET", "/newer") || here.steps() < 4) return;
      const { status } = await laptop.asks({ type: "status" });
      expect(status.others).toMatchObject([{ id, percent: here.seen.at(-1) }]);
    };
    good(await laptop.desk.copying.brings(id));
    expect(parts(laptop, "newer").length).toBeGreaterThan(5);
    expect(here.steps()).toBeGreaterThan(5);
    expect(here.goesUp()).toBe(true);
    expect(notes(laptop, id)).toEqual(long);
    expect([desk, laptop].map((at) => at.desk.copying.far(id))).toEqual([undefined, undefined]);
  });

  test.each([
    ["before a part was there", "before", "Hub runs on"],
    ["before a part was there", "before", "Hub starts again"],
    ["after one was there", "after", "Hub runs on"],
    ["after one was there", "after", "Hub starts again"],
  ] as const)("goes on from where it was cut off %s (%s, %s)", async (_, when, then) => {
    const it = await large();
    const { server, desk, id } = it;
    await starts(it);
    const there = sees(desk, id);
    let n = 0;
    desk.net[when] = (request) => {
      there.sees();
      if (is(request, "PUT", "/copy") && ++n >= 4) breaks();
    };
    await desk.desk.copying.goesOn(id);
    expect(desk.mode(id)).toBe("first");
    const had = there.seen.at(-1) ?? 0;
    expect(had).toBeGreaterThan(20);
    if (then === "Hub starts again") desk.restarts();
    desk.net.sent.length = 0;
    desk.net.before = undefined;
    desk.net.after = undefined;
    const again = sees(desk, id);
    await desk.desk.copying.goesOn(id);
    expect(desk.mode(id)).toBe("on");
    // Neither what was there goes once more, nor does the bar go back.
    expect(parts(desk, "copy")[0]).toBeGreaterThan(10);
    expect(Math.min(...again.seen)).toBeGreaterThanOrEqual(had);
    expect(again.goesUp()).toBe(true);
    const laptop = await second(server, desk);
    good(await laptop.desk.copying.brings(id));
    expect(notes(laptop, id)).toEqual(long);
  });

  test("comes the rest of the way after the connection was gone", async () => {
    const it = await large();
    const { server, desk, id } = it;
    await starts(it);
    await desk.desk.copying.goesOn(id);
    const laptop = await second(server, desk);
    const here = sees(laptop, id);
    let n = 0;
    laptop.net.before = (request) => {
      if (is(request, "GET", "/newer") && ++n > 4) breaks();
      here.sees();
    };
    expect(await laptop.desk.copying.brings(id)).toMatchObject({ ok: false, why: "offline" });
    // Nothing goes now, so nothing shows.
    expect(laptop.desk.copying.far(id)).toBeUndefined();
    const had = here.seen.at(-1) ?? 0;
    expect(had).toBeGreaterThan(20);
    const last = parts(laptop, "newer").at(-1);
    laptop.net.sent.length = 0;
    laptop.net.before = here.sees;
    good(await laptop.desk.copying.brings(id));
    expect(parts(laptop, "newer")[0]).toBe(last);
    expect(here.goesUp()).toBe(true);
    expect(notes(laptop, id)).toEqual(long);
  });
});

test("a copy that takes the place of another goes on from where it was cut off", async () => {
  const it = await large();
  const { server, desk, id, item } = it;
  await starts(it);
  await desk.desk.copying.goesOn(id);
  const laptop = await second(server, desk);
  good(await laptop.desk.copying.brings(id));
  for (const [i, answer] of ["goes on", "is gone there"].entries()) {
    good(await desk.desk.copying.settles.alone(id));
    desk.work(id, comment(item, `Only here ${i}`));
    let n = 0;
    desk.net.before = (request) => {
      if (is(request, "PUT", "/copy") && ++n >= 4) breaks();
    };
    good(await desk.desk.copying.start(id, { address: desk.address }, true));
    await desk.desk.copying.goesOn(id);
    expect(desk.mode(id)).toBe("first");
    desk.net.before = undefined;
    desk.net.sent.length = 0;
    // The server gives such a copy up after a day.
    if (answer === "is gone there") good(await server.signed("DELETE", `/v1/projects/${id}/copy`));
    await desk.desk.copying.goesOn(id);
    expect([answer, desk.mode(id), desk.why(id)]).toEqual([answer, "on", undefined]);
    const [first = 0, next = 0] = parts(desk, "copy");
    expect(first).toBeGreaterThan(10);
    if (answer === "is gone there") expect(next).toBe(1);
    await looks(desk, laptop);
    expect(notes(laptop, id).at(-1)).toBe(`Only here ${i}`);
  }
});

test("a server that keeps nothing of a copy is sent all of it once more", async () => {
  const it = await large();
  const { server, desk, id } = it;
  await starts(it);
  let n = 0;
  desk.net.before = (request) => {
    if (is(request, "PUT", "/copy") && ++n >= 4) breaks();
  };
  await desk.desk.copying.goesOn(id);
  desk.net.before = undefined;
  good(await server.signed("DELETE", `/v1/projects/${id}/copy`));
  await desk.desk.copying.goesOn(id);
  await looks(desk);
  expect([desk.mode(id), desk.failures]).toEqual(["on", []]);
});

describe("what the window hears", () => {
  const hears = () => {
    vi.useFakeTimers();
    const told: (number | undefined)[] = [];
    const far = howFar({ changed: (id) => void told.push(far.of(id)), now: Date.now });
    return { told, far };
  };
  test("is nothing of a project that is done within two seconds", () => {
    const { told, far } = hears();
    far.begins("a");
    far.at("a", 0.7);
    vi.advanceTimersByTime(1_900);
    expect(far.of("a")).toBeUndefined();
    far.ends("a");
    vi.advanceTimersByTime(60_000);
    expect(told).toEqual([]);
  });
  test("comes at most twice a second, and never says that all is done", () => {
    const { told, far } = hears();
    far.begins("a");
    vi.advanceTimersByTime(farShows.after);
    for (let i = 1; i <= 100; i++) {
      far.at("a", i / 100);
      vi.advanceTimersByTime(100);
    }
    expect(told.length).toBeLessThanOrEqual(21);
    expect([told[0], far.of("a")]).toEqual([0, 99]);
    // It never goes back, also where it was cut off.
    far.rests("a");
    expect(far.of("a")).toBeUndefined();
    far.begins("a");
    far.at("a", 0.1);
    expect(far.of("a")).toBe(99);
  });
});
