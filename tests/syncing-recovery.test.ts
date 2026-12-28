import { describe, expect, test } from "vitest";
import { cancelPrompt } from "../packages/core/syncPrompts";
import { brokenConnection, computerOn, type On, pairs, two } from "./fixtures/syncDesk";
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
