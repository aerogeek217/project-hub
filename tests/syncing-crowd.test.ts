import { describe, expect, test } from "vitest";
import { SyncClosed } from "../packages/core/syncing";
import { brokenConnection, computerOn, newServer, type On, pairs, two } from "./fixtures/syncDesk";
import { good } from "./server/fixtures/cloud";

/*
 * Many writers at once (B106, S05). Whoever hears that something is saved finds it there, once, and
 * whoever hears that it isn't can do it again without having it twice.
 */
const comment = (id: string, note: string) => ({ type: "comment", id, note });
/** Everything that was said in a project, in comments and in messages. */
const all = (at: On, id: string) => [
  ...at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : [])),
  ...at.store
    .discussions(id)
    .flat()
    .flatMap((entry) => ("body" in entry && entry.body ? [entry.body] : [])),
];
/** What each of them heard. */
async function hears(writes: readonly { note: string; run: () => Promise<unknown> }[]) {
  const ended = await Promise.allSettled(writes.map(({ run }) => run()));
  const said = { yes: [] as string[], no: [] as string[], unsure: [] as string[] };
  ended.forEach((one, n) => {
    const { note } = writes[n] ?? { note: "" };
    if (one.status === "fulfilled") said.yes.push(note);
    else if (!(one.reason instanceof SyncClosed)) throw one.reason;
    else said[one.reason.closed === "unsure" ? "unsure" : "no"].push(note);
  });
  return said;
}
/** Comments and messages by so many, as agents write them. */
const writers = (at: On, id: string, item: string, topic: string, count: number, round: number) =>
  Array.from({ length: count }, (_, n) => {
    const note = `${at.name}, round ${round}, writer ${n}`;
    const name = `Agent ${n}`;
    const run = () =>
      n % 3 === 1
        ? at.tells(id, topic, { type: "reply", body: note }, name)
        : at.does(id, comment(item, note), name);
    return { note, run };
  });

/** What came of `heard`: each once where it was said to be saved, and never where it wasn't. */
function counted(at: On, id: string, heard: Awaited<ReturnType<typeof hears>>) {
  const there = all(at, id);
  const times = (note: string) => there.filter((one) => one === note).length;
  return {
    lost: heard.yes.filter((note) => times(note) !== 1),
    there: heard.no.filter((note) => times(note)),
    twice: heard.unsure.filter((note) => times(note) > 1),
  };
}
const well = { lost: [], there: [], twice: [] };

describe("many write at once on each of two computers", () => {
  test.each([3, 8, 13])("%i on each, and each write is there once", async (count) => {
    const { desk, laptop, id, item, topic } = await two();
    const both = [desk, laptop];
    for (let round = 0; round < 2; round++) {
      const heard = await hears(both.flatMap((at) => writers(at, id, item, topic, count, round)));
      expect([heard.yes.length, heard.no, heard.unsure]).toEqual([2 * count, [], []]);
      for (const at of both) {
        await at.desk.look();
        expect(counted(at, id, heard)).toEqual(well);
      }
    }
    expect(laptop.at(id)).toEqual(desk.at(id));
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("answers get lost, or the connection does, and what each one heard still holds", async () => {
    const { desk, laptop, id, item, topic } = await two();
    const both = [desk, laptop];
    for (const [round, every] of [5, 4, 3, 2].entries()) {
      let n = 0;
      const breaks = (request: Request) => {
        if (request.method === "POST" && ++n % every === 0) throw brokenConnection();
      };
      for (const at of both) at.net[round % 2 ? "before" : "after"] = breaks;
      const heard = await hears(both.flatMap((at) => writers(at, id, item, topic, 6, round)));
      for (const at of both) [at.net.before, at.net.after] = [undefined, undefined];
      for (const at of [...both, ...both]) await at.desk.look();
      for (const at of both) expect(counted(at, id, heard)).toEqual(well);
      expect(desk.sync.waiting()).toEqual([]);
    }
    expect(laptop.at(id)).toEqual(desk.at(id));
  });

  test("the owner goes on alone in the middle of it", async () => {
    const { desk, laptop, id, item, topic } = await two();
    const writes = hears(writers(desk, id, item, topic, 8, 0));
    const others = hears(writers(laptop, id, item, topic, 8, 0));
    good(await desk.desk.copying.away(id, true));
    const heard = await writes;
    expect([heard.yes.length, heard.no, heard.unsure]).toEqual([8, [], []]);
    expect(counted(desk, id, heard)).toEqual(well);
    const said = await others;
    await laptop.desk.look();
    expect(counted(laptop, id, said)).toEqual(well);
    expect(counted(desk, id, said)).toEqual(well);
  });

  test("a write that nobody gave an ID isn't done twice either", async () => {
    const { desk, laptop, id, item } = await two();
    let made = 0;
    const adds = (at: On) =>
      at.desk.through(() => at.work(id, comment(item, `Note ${++made}`), "Builder"));
    await Promise.all([...Array(5)].flatMap(() => [adds(desk), adds(laptop)]));
    for (const at of [desk, laptop]) await at.desk.look();
    expect(all(desk, id).filter((note) => note?.startsWith("Note "))).toHaveLength(10);
  });
});

describe("a server that doesn't answer", () => {
  test("nobody waits for longer than one time limit, however many there are", async () => {
    const { desk, laptop, id, item, topic } = await two({ waits: 400 });
    const isOver: (() => void)[] = [];
    desk.net.before = (request) =>
      request.url.endsWith("/changes")
        ? new Promise((_, no) => isOver.push(() => no(brokenConnection())))
        : undefined;
    const from = Date.now();
    const heard = await hears(writers(desk, id, item, topic, 8, 0));
    expect(Date.now() - from).toBeLessThan(2_000);
    // Only the first one left. None of the others is kept, so each can be done again.
    expect([heard.yes, heard.unsure.length, heard.no.length]).toEqual([[], 1, 7]);
    expect(isOver).toHaveLength(1);
    desk.net.before = undefined;
    for (const over of isOver) over();
    await desk.desk.look();
    await laptop.desk.look();
    for (const at of [desk, laptop]) expect(counted(at, id, heard)).toEqual(well);
    expect(counted(desk, id, { ...heard, yes: heard.unsure, unsure: [] })).toEqual(well);
  });
});

describe("a change that waits for a server that this computer left", () => {
  test("it holds up only its project, and whoever writes there hears why", async () => {
    const { desk, id, item } = await two();
    desk.net.before = (request) => {
      if (request.url.endsWith("/changes")) throw brokenConnection();
    };
    await expect(desk.does(id, comment(item, "Nobody knows"))).rejects.toMatchObject({
      closed: "unsure",
    });
    desk.net.before = undefined;
    // It's in another server from now on, where it has another project.
    const next = await newServer("https://other.example");
    await desk.moves(next);
    const attic = desk.project("Attic", "AT");
    await desk.syncs(attic.id);
    const other = await computerOn(next, "Tower");
    await pairs(next, desk, other);
    good(await other.desk.copying.brings(attic.id));
    await other.does(attic.id, comment(attic.item, "In the attic"));
    await desk.desk.look();
    expect(all(desk, attic.id)).toContain("In the attic");
    await expect(desk.does(id, comment(item, "Later"))).rejects.toMatchObject({ closed: "out" });
    // It goes on once the owner says that it's here alone. What had no answer is in it, since nobody
    // would find that anywhere else.
    good(await desk.desk.copying.settles.alone(id));
    await desk.does(id, comment(item, "Here alone"));
    expect(all(desk, id)).toEqual(expect.arrayContaining(["Nobody knows", "Here alone"]));
    expect(desk.failures).toEqual([]);
  });
});
