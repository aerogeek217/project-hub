import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { deskWords } from "../../apps/server/desk";
import { type PictureStore, pictureLimits, pictureWords } from "../../apps/server/pictures";
import { words } from "../../apps/server/project";
import { news, saysAnswer, settingsAnswer } from "../../packages/contracts/desk";
import { format } from "../../packages/contracts/format";
import { newer, type Reached } from "../../packages/contracts/sync";
import { nothing } from "../../packages/core/synced";
import type { Settled } from "../../packages/core/trust";
import { newComputerKey } from "../../packages/platform/signing";
import { type Cloud, cloud, good } from "./fixtures/cloud";
import { type Copy, computer, limitOf, onTop, shared } from "./fixtures/computer";
import { type Original, original, packed } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** What the owner's computers do with the server, each over the web and signed (B106, S04 to S08). */
describe.each(parts)("two computers, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  const laptop = computer(newComputerKey());
  beforeEach(async () => {
    from = await original();
    server = await cloud(make);
    await server.joins(laptop, "Laptop");
    good(await server.signed("POST", "/v1/computers/approve", { key: laptop.key, name: "Laptop" }));
  });
  afterEach(() => {
    vi.useRealTimers();
    from.close();
    expect(server.failures).toEqual([]);
  });
  const asks = async (by = server.desk, said: object = {}) => {
    const { status, ...got } = await server.signed("POST", "/v1/news", said, by);
    expect(status).toBe(200);
    return news.parse(got);
  };
  const path = () => `/v1/projects/${from.id}`;

  test("one look says what is new in every project", async () => {
    expect(await asks()).toMatchObject({ projects: [], left: [], settings: 0, says: 0 });
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const [one] = (await asks(laptop)).projects;
    expect(one).toMatchObject({ id: from.id, title: "Garden shed", prefix: "GS", format, n: 2 });
    const agent = await server.agent({ projects: [from.id] });
    good(await agent.writes("claim", { id }));
    good(
      await agent.writes("discuss", {
        action: {
          type: "start",
          kind: "update",
          subject: "Oil",
          body: "It squeaks.",
          audience: "project",
          to: null,
        },
      }),
    );
    const [then] = (await asks(laptop)).projects;
    expect(then).toMatchObject({ n: 4, at: { revision: 3, said: 1 } });
    // Whoever only looked changed nothing.
    good(await agent("list"));
    expect((await asks(laptop)).projects).toEqual([then]);
    // Both computers read the same, and what is said along with it.
    const all = await server.reads(from.id, laptop);
    expect(all).toEqual(await server.reads(from.id));
    expect(all).toMatchObject({ at: then?.at, entries: { length: 3 }, messages: { length: 1 } });
    const [topic, entry] = JSON.parse(all.messages[0] ?? "");
    expect([topic, entry]).toMatchObject([entry.id, { type: "start", body: "It squeaks." }]);
    expect(all.at).toMatchObject(onTop(nothing, all.entries, all.messages));
  });

  test("the lists go from one computer to the other, and nobody writes over what they haven't seen", async () => {
    const get = async () =>
      settingsAnswer.parse(without(await server.signed("GET", "/v1/settings")));
    expect(await get()).toEqual({ ok: true });
    const first = server.me.shares(server.address, shared({ returns: { one: limitOf(2) } }));
    const put = (by: typeof laptop, n: number, returns: number, on = first) =>
      server.signed(
        "PUT",
        "/v1/settings",
        by.shares(server.address, shared({ n, returns: { one: limitOf(returns) } }), on),
        by,
      );
    const send = () => server.signed("PUT", "/v1/settings", first);
    expect(await send()).toMatchObject({ ok: true });
    // The answer was lost.
    expect(await send()).toMatchObject({ ok: true });
    expect(await put(laptop, 1, 3)).toMatchObject({
      ...{
        status: 409,
        reason: "moved",
        settings: { settings: { n: 1, returns: { one: limitOf(2) } } },
      },
    });
    expect(await put(laptop, 3, 3)).toMatchObject({ status: 409, reason: "moved" });
    // Nobody says that somebody else wrote them.
    const mine = laptop.shares(server.address, shared({ n: 2 }), first);
    const as = { ...mine, settings: { ...mine.settings, key: server.desk.key } };
    expect(await server.signed("PUT", "/v1/settings", as, laptop)).toMatchObject({
      reason: "unsigned",
    });
    // The next number alone says nothing. It has to name the ones that are there.
    const other = server.me.shares(server.address, shared({ returns: { one: limitOf(5) } }));
    expect(await put(laptop, 2, 3, other)).toMatchObject({ reason: "moved" });
    const elsewhere = laptop.shares("https://other.example", shared({ n: 2 }), first);
    expect(await server.signed("PUT", "/v1/settings", elsewhere, laptop)).toMatchObject({
      reason: "unsigned",
    });
    expect(await put(laptop, 2, 3)).toMatchObject({ ok: true });
    // Along with what came before, so that a computer sees that they follow on from its own.
    const second = laptop.shares(
      server.address,
      shared({ n: 2, returns: { one: limitOf(3) } }),
      first,
    );
    expect(await get()).toMatchObject({
      settings: {
        key: laptop.key,
        settings: { returns: { one: limitOf(3) } },
        before: second.settings.before,
      },
      passed: second.passed,
    });
    expect((await asks()).settings).toBe(2);
  });

  test("nobody can use up the numbers of the lists, so there is always a next one", async () => {
    const put = (one: Settled, by = server.desk) => server.signed("PUT", "/v1/settings", one, by);
    const last = laptop.shares(server.address, shared({ n: Number.MAX_SAFE_INTEGER }));
    expect(await put(last, laptop)).toMatchObject({ ok: false, reason: "moved" });
    // Nor by saying that there were so many before.
    const { settings } = laptop.shares(server.address, shared({ n: 1_000_001 }), last);
    const since = { n: 1_000_000, hash: settings.before };
    const high = { settings, passed: [], since };
    expect(await put(high, laptop)).toMatchObject({ ok: false, reason: "moved" });
    expect((await asks()).settings).toBe(0);
    const first = server.me.shares(server.address, shared());
    expect(await put(first)).toMatchObject({ ok: true });
    // The first number once more, and one on top of others than those that are there.
    const other = laptop.shares(server.address, shared({ n: 1, returns: { one: limitOf(9) } }));
    expect(await put(other, laptop)).toMatchObject({ reason: "moved" });
    const third = shared({ n: 3, returns: { one: limitOf(9) } });
    const on = (n: number, had: Settled) => laptop.shares(server.address, shared({ n }), had);
    expect(await put(laptop.shares(server.address, third, on(2, other)), laptop)).toMatchObject({
      reason: "moved",
    });
    // A server that was taken back to an earlier point takes those that came since at once.
    const paused = server.me.shares(server.address, shared({ n: 3, paused: true }), on(2, first));
    expect(await put(paused)).toMatchObject({ ok: true });
    expect((await asks()).settings).toBe(3);
  });

  test("after the server went back, any computer brings what another one signed since", async () => {
    const put = (one: object, by = server.desk) => server.signed("PUT", "/v1/settings", one, by);
    const first = server.me.shares(server.address, shared());
    good(await put(first));
    const second = laptop.shares(server.address, shared({ n: 2, paused: true }), first);
    // The laptop wrote them, and the desk is the one that is on now.
    expect(await put(second)).toMatchObject({ ok: true });
    expect((await asks()).settings).toBe(2);
    // Nobody makes them up or changes them on the way, and they have to be newer.
    const other = laptop.shares(server.address, shared({ n: 3, paused: false }), second);
    const { pause } = shared({ paused: true });
    const changed = { ...other.settings.settings, pause };
    const forged = { ...other, settings: { ...other.settings, settings: changed } };
    expect(await put(forged)).toMatchObject({ ok: false, reason: "unsigned" });
    expect(await put(first)).toMatchObject({ ok: false, reason: "moved" });
    expect((await asks()).settings).toBe(2);
  });

  test("pausing agents reaches those in the cloud at once", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const agent = await server.agent({ projects: [from.id] });
    await server.shares({ paused: true });
    good(await agent("inspect", { id }));
    expect(await agent.writes("claim", { id })).toMatchObject({ ok: false, reason: "paused" });
    await server.shares({ paused: false });
    good(await agent.writes("claim", { id }));
  });

  test("what one computer says of the others is passed on as it signed it, and only as a whole", async () => {
    const lets = { kind: "trusts", about: laptop.key, name: "Laptop" } as const;
    const says = server.me.says(server.address, 1, lets);
    const send = (one: object, by = server.desk) => server.signed("POST", "/v1/says", one, by);
    expect(await send(says, laptop)).toMatchObject({ ok: false, reason: "unsigned" });
    const other = { ...says, all: [{ ...says.all[0], name: "Other" }] };
    expect(await send(other)).toMatchObject({ ok: false, reason: "unsigned" });
    expect(await send({ ...says, all: [] })).toMatchObject({ ok: false, reason: "unsigned" });
    expect(await send({ ...says, extra: 1 })).toMatchObject({ status: 400 });
    // Two words on the same computer can't both be the last one.
    expect(await send(server.me.says(server.address, 2, lets, lets))).toMatchObject({
      status: 400,
    });
    expect(await send(says)).toMatchObject({ ok: true });
    const removes = laptop.says(server.address, 1, {
      ...{ kind: "removes", about: server.desk.key, name: "Desk", counts: { [from.id]: nothing } },
    });
    expect(await send(removes, laptop)).toMatchObject({ ok: true });
    const got = async () => saysAnswer.parse(without(await server.signed("GET", "/v1/says"))).lists;
    expect(await got()).toHaveLength(2);
    expect(await got()).toEqual(expect.arrayContaining([says, removes]));
    expect((await asks()).says).toBe(2);
    // The answer was lost, so it comes once more. Another one with that number isn't newer.
    expect(await send(says)).toMatchObject({ ok: true });
    expect(await send(server.me.says(server.address, 1))).toMatchObject({ reason: "moved" });
    expect((await asks()).says).toBe(2);
    const next = server.me.says(server.address, 2, { ...lets, kind: "removes" });
    expect(await send(next)).toMatchObject({ ok: true });
    expect(await got()).toEqual(expect.arrayContaining([next, removes]));
    expect(await got()).toHaveLength(2);
  });

  test("how far a computer was is kept, and never an older one in its place", async () => {
    const at = { ...nothing, revision: 3 };
    const mark = (time: number, revision: number) =>
      laptop.marks(server.address, { [from.id]: { ...at, revision } }, time);
    const marks = async () => (await server.signed("GET", "/v1/says")).marks;
    await asks(laptop, { mark: mark(1_000, 3) });
    await asks(laptop, { mark: mark(900, 2) });
    // Nor one that somebody else sends in its name.
    await asks(server.desk, { mark: mark(2_000, 1) });
    await asks(laptop, { mark: { ...mark(3_000, 9), at: 4_000 } });
    expect(await marks()).toEqual([mark(1_000, 3)]);
    await asks(laptop, { mark: mark(1_100, 4) });
    expect(await marks()).toMatchObject([
      { at: 1_100, projects: { [from.id]: { n: 1, at: { revision: 4 } } } },
    ]);
  });

  test("what the computers say comes in parts that can be read, however much one of them says", async () => {
    const counts = Object.fromEntries(
      Array.from({ length: 4_000 }, (_, i) => [`p${i}`.padEnd(170, "x"), nothing]),
    );
    const all = [server.desk, laptop];
    for (let i = 0; i < 4; i++) all.push(newComputerKey());
    for (const [i, me] of all.entries()) {
      if (i > 1) {
        await server.joins(me, `Made up ${i}`);
        const next = { key: me.key, name: `Made up ${i}` };
        good(await server.signed("POST", "/v1/computers/approve", next, laptop));
      }
      const one = { kind: "removes", about: laptop.key, name: "Laptop" } as const;
      const says = computer(me).says(server.address, 1, { ...one, ...(i > 0 ? { counts } : {}) });
      good(await server.signed("POST", "/v1/says", says, me));
    }
    const get = async (of = "") => {
      const reply = await server.signed("GET", `/v1/says${of && `?of=${of}`}`);
      return saysAnswer.parse(without(reply));
    };
    const first = await get();
    expect(first.lists[0]?.by).toBe(server.desk.key);
    expect(JSON.stringify(first).length).toBeLessThan(5_000_000);
    const rest = first.rest?.map(({ key }) => key) ?? [];
    expect(rest).toHaveLength(all.length - first.lists.length);
    expect(rest.length).toBeGreaterThan(0);
    for (const key of rest) expect((await get(key)).lists.map(({ by }) => by)).toEqual([key]);
    expect(await get("nobody")).toMatchObject({ lists: [], marks: [] });
  });

  test("a pause always fits, so the lists alone can't take all the room there is", async () => {
    const tags = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `t${i}`.padEnd(80, "x"),
        name: `T${i}`,
        color: "#336699",
      }));
    const lists = (n: number) => ({ ...shared().lists, tags: tags(n), categories: tags(n) });
    const send = (one: Settled) => server.signed("PUT", "/v1/settings", one);
    const first = server.me.shares(server.address, shared({ lists: lists(2_000) }));
    good(await send(first));
    const large = shared({ n: 2, lists: lists(3_500) });
    const more = server.me.shares(server.address, large, first);
    expect(JSON.stringify(more).length).toBeLessThan(1_000_000);
    expect(await send(more)).toMatchObject({ status: 413, reason: "large" });
    const pause = { on: [crypto.randomUUID()], off: [] };
    good(
      await send(
        server.me.shares(server.address, shared({ ...large, lists: lists(2_000), pause }), first),
      ),
    );
  });

  test("the list of projects ends before it's too long for a computer to read", async () => {
    const at = server.storage("access");
    from.issue("Door", { stage: "To do" });
    await server.copies(from);
    for (let i = 0; i < 999; i++)
      at.run("INSERT INTO project VALUES(?,1,'{}',NULL,NULL)", `made-up-${i}`);
    const other = await original();
    other.issue("Roof", { stage: "To do" });
    await expect(server.copies(other)).rejects.toThrow(/as many projects as it takes/);
    // It has room for another one once one of them isn't there any more.
    const home = (key: string, at: number) => JSON.stringify({ key, name: "Made up", at });
    const gone = "UPDATE project SET what=NULL,home=?,copy=? WHERE id=?";
    at.run(gone, home("one", 1), crypto.randomUUID(), "made-up-0");
    await server.copies(other);
    // One that is there goes on.
    from.issue("Window", { stage: "To do" });
    good(await server.sends(from));
    other.close();
  });

  test("agents here and there know of each other by name, and never by the ID of an access", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const lead = {
      ...{ id: crypto.randomUUID(), name: "Lead", level: "coordinate", projects: [from.id] },
      ...{ made: 1_000, last: Date.now(), sessions: ["s1"] },
    };
    await asks(laptop, {
      agents: [lead, { ...lead, id: crypto.randomUUID(), projects: ["other"] }],
    });
    const agent = await server.agent({ name: "Builder", projects: [from.id] });
    // The other computer hears of all of them, and each of those that aren't its.
    const mine = { id: agent.id, name: "Builder", projects: [from.id] };
    expect((await asks()).agents).toMatchObject([mine, { ...lead, computer: laptop.key }, {}]);
    expect((await asks(laptop)).agents).toMatchObject([mine]);
    // Finished work can go to the coordinator on the computer, so it isn't only for the owner.
    good(await agent.writes("claim", { id }));
    const said = JSON.stringify(await agent("me"));
    expect(said).not.toContain(lead.id);
    // Once that computer is removed, none of its agents count.
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.key }));
    expect((await asks()).agents).toMatchObject([mine]);
  });

  test("the owner's rules reach agents in the cloud, each only what counts in its projects", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const at = new Date().toISOString();
    const none = { never: "", ask: "", may: "", also: "" };
    const text = (about: object, n: number, words: object, more = {}) => ({
      ...{ about, n, at, text: "body" in words ? words : { ...none, ...words }, ...more },
    });
    const texts = [
      text({ kind: "shared" }, 3, { also: "Write short notes." }),
      text({ kind: "project", project: from.id }, 1, { ask: "Oil every hinge." }),
      text({ kind: "project", project: "p-cabin" }, 2, { may: "Sand the floor." }),
      text(
        { kind: "document", document: crypto.randomUUID() },
        1,
        { title: "Hinges", when: "Before you hang a door", body: "Use brass." },
        {
          number: 1,
        },
      ),
    ];
    const digest = createHash("sha256").update(JSON.stringify(texts)).digest("base64url");
    const put = (value: object) => server.signed("PUT", "/v1/rules", value);
    const agent = await server.agent({ projects: [from.id] });
    expect((await agent("rules")).rules).toBeNull();
    expect((await agent("list")).rules).toBeUndefined();
    expect(await put({ digest: "no", texts })).toMatchObject({ status: 400 });
    expect(await put({ digest, texts })).toMatchObject({ ok: true });
    expect((await asks(laptop)).rules).toMatchObject({ key: server.desk.key, digest });
    const rules = JSON.stringify(await agent("rules"));
    for (const words of ["Write short notes.", "Oil every hinge."]) expect(rules).toContain(words);
    expect(rules).not.toContain("Sand the floor");
    expect(JSON.stringify(await agent("rules", { document: 1 }))).toContain("Use brass.");
    expect(await agent("rules", { document: 9 })).toMatchObject({
      ...{ ok: false, why: deskWords.noDocument },
    });
    // What a session starts with says which of them count, and a report doesn't.
    expect((await agent("list")).rules.versions).toMatchObject({ shared: 3, project: 1 });
    expect((await agent.writes("claim", { id })).rules.versions).toMatchObject({
      shared: 3,
      project: 1,
    });
    expect((await agent.writes("progress", { id, note: "Oiled." })).rules).toBeUndefined();
    // They stand before the guide as a program connects.
    const begins = {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "x", version: "1" },
    };
    const { result } = await server.speaks(agent.key, "initialize", begins);
    expect(result.instructions).toContain("Write short notes.");
    expect(result.instructions).not.toContain("Sand the floor");
  });

  test("the owner's rules for a project go with it, and the others stay", async () => {
    await server.copies(from);
    const at = new Date().toISOString();
    const text = { never: "", ask: "Oil every hinge.", may: "", also: "" };
    const project = { kind: "project", project: from.id };
    const both = [
      { about: { kind: "shared" }, n: 1, at, text: { ...text, ask: "Write short notes." } },
      { about: project, n: 1, at, text },
    ];
    const send = (texts: object[]) => {
      const digest = createHash("sha256").update(JSON.stringify(texts)).digest("base64url");
      return server.signed("PUT", "/v1/rules", { digest, texts });
    };
    const kept = () => {
      const [store, of] = [
        server.storage("access"),
        "SELECT name FROM sqlite_master WHERE type='table'",
      ];
      const all = store.run(of).map(({ name }) => store.run(`SELECT * FROM "${name}"`));
      return JSON.stringify(all);
    };
    good(await send(both));
    expect(kept()).toContain("Oil every hinge.");
    const { rules: before } = await asks();
    const { entries } = await server.reads(from.id);
    const to = onTop(nothing, entries);
    good(await server.signed("POST", `${path()}/moves`, { type: "away", at: to }));
    good(await server.signed("DELETE", path()));
    expect(kept()).not.toContain("Oil every hinge.");
    expect(kept()).toContain("Write short notes.");
    // Its digest is another one, so the computer that sent them looks again, and what it sends counts.
    const { rules: after } = await asks();
    expect(after).toMatchObject({ key: server.desk.key });
    expect(after?.digest).not.toBe(before?.digest);
    good(await send(both.slice(0, 1)));
    expect(kept()).toContain("Write short notes.");
  });

  test("a project goes to one computer and comes back, and the other one takes it if that is lost", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const agent = await server.agent({ projects: [from.id] });
    const moves = async (type: string, by = server.desk) => {
      const { at: now } = await server.reads(from.id);
      return server.signed("POST", `${path()}/moves`, { type, at: onTop(now, []) }, by);
    };
    expect(await moves("away", laptop)).toMatchObject({ ok: true });
    expect((await asks()).projects).toMatchObject([
      { home: { key: laptop.key, name: "Laptop" }, n: 3 },
    ]);
    good(await agent("inspect", { id }));
    const no = await agent.writes("claim", { id });
    expect(no).toMatchObject({ ok: false, reason: "paused" });
    expect(no.why).toContain("Laptop");
    expect(
      await server.does(from.id, server.owner(from.id, { type: "comment", id, note: "No" }).change),
    ).toMatchObject({ status: 409, reason: "away" });
    expect(await moves("take")).toMatchObject({ ok: true });
    expect((await asks()).projects).toMatchObject([{ n: 4 }]);
    expect((await asks()).projects[0]).not.toHaveProperty("home");
    good(await agent.writes("claim", { id }));
    // And with nothing kept, only where it is stays behind.
    expect(await server.signed("DELETE", path())).toMatchObject({ status: 409, reason: "moved" });
    good(await moves("away"));
    expect(await server.signed("DELETE", path())).toMatchObject({ ok: true });
    expect(await server.signed("DELETE", path())).toMatchObject({ ok: true });
    const gone = await asks(laptop);
    expect(gone).toMatchObject({ projects: [], left: [{ id: from.id, home: { name: "Desk" } }] });
    expect(JSON.stringify(gone)).not.toContain("Garden");
    expect(server.storage(from.id).run("SELECT name FROM sqlite_master")).toEqual([]);
    expect((await server.signed("GET", path())).status).toBe(404);
    // It comes back as a first copy.
    await server.copies(from);
    expect(await asks(laptop)).toMatchObject({ projects: [{ id: from.id, n: 2 }], left: [] });
  });

  test("a project that was put back to an earlier point is listed as it is now, within half an hour (B106)", async () => {
    vi.useFakeTimers({ now: Date.UTC(2027, 0, 5, 9), toFake: ["Date"] });
    const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const back = server.keeps(from.id);
    const says = async (note: string) => {
      const { change } = server.owner(from.id, { type: "comment", id, note });
      return good(await server.does(from.id, change));
    };
    const [first] = (await asks()).projects;
    await says("One");
    await says("Two");
    const [then] = (await asks()).projects;
    expect(then?.at.revision).toBe((first?.at.revision ?? 0) + 2);
    back();
    later(29);
    expect((await asks()).projects).toEqual([then]);
    later(2);
    expect((await asks()).projects).toEqual([first]);
    // Asking for what comes after a point that is no longer there says so.
    const query = `after=${then?.at.revision}&said=0&format=${format}`;
    expect(await server.signed("GET", `${path()}/newer?${query}`)).toMatchObject({
      ...{ ok: false, reason: "behind" },
    });
    // When somebody writes in it first, nobody waits for that.
    await says("Again");
    await says("And again");
    const [now] = (await asks()).projects;
    back();
    await says("Another");
    const [other] = (await asks()).projects;
    expect(other).toMatchObject({ n: (first?.n ?? 0) + 1 });
    expect(other).not.toEqual(now);
    // What a project said of itself can get lost on its way too.
    const { lists } = server.about();
    server.about().lists = () => {};
    await says("Nobody hears");
    server.about().lists = lists;
    expect((await asks()).projects).toEqual([other]);
    later(31);
    expect((await asks()).projects).toMatchObject([{ n: (first?.n ?? 0) + 2 }]);
    // Before its time there is nothing of it.
    server.storage(from.id).empties();
    server.cold();
    later(31);
    expect(await asks()).toMatchObject({ projects: [], left: [] });
  });

  test("a copy takes the place of another only where that computer has all of it, and what an agent sends again counts once", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const agent = await server.agent({ projects: [from.id] });
    good(await agent.writes("claim", { id }));
    const request = crypto.randomUUID();
    const half = { id, note: "Half of it hangs" };
    good(await agent.writes("progress", half, request));
    const had = await server.reads(from.id);
    const { id: copy, n } = had.at.copy;
    const put = (at: Pick<Reached, "revision" | "said">, instead = copy) => {
      const query = `&instead=${instead}&seen=${at.revision}&seenSaid=${at.said}`;
      const texts = new Uint8Array(packed(had.entries));
      return server.signed("PUT", `${path()}/copy?from=1&format=${format}${query}`, texts);
    };
    // Nobody else has what this computer hasn't seen yet, so it would be gone.
    const seen = { ...had.at, revision: had.at.revision - 1 };
    expect(await put(seen)).toMatchObject({ status: 409, reason: "moved" });
    expect(await put(had.at, crypto.randomUUID())).toMatchObject({ reason: "there" });
    expect(await server.reads(from.id)).toEqual(had);
    good(await put(had.at));
    const next = { id: crypto.randomUUID(), n: n + 1 };
    // What it signed before still says which copy that was for, and it says nothing of the rest.
    const wrote = had.written.map((one) => JSON.stringify({ ...one, of: had.copy.of }));
    const signed = `${path()}/copy?from=1&format=${format}&what=written`;
    good(await server.signed("PUT", signed, new Uint8Array(packed(wrote))));
    const ends = (as: Copy) =>
      server.signed(
        "POST",
        `${path()}/copied`,
        server.me.ends(from.id, had.entries, had.messages, [], as),
      );
    // It has to come after that one, or a computer couldn't tell which of the two is newer.
    for (const wrong of [n, n + 10_001])
      expect(await ends({ ...next, n: wrong })).toMatchObject({ ok: false, reason: "invalid" });
    good(await ends(next));
    expect((await server.reads(from.id)).copy.of).toMatchObject(next);
    // The agent never got the answer to that report, so it sends it once more. The answer went with
    // the copy that was here, so it's told to look.
    const again = await agent.writes("progress", half, request);
    expect(again).toMatchObject({ ok: false, reason: "invalid", why: words.sentBefore });
    expect((await server.reads(from.id)).entries).toEqual(had.entries);
    good(await agent.writes("progress", { id, note: "All of it hangs" }));
  });

  test("messages go along with the first copy, and only as Hub writes them", async () => {
    from.issue("Door");
    const start = (body: string) => {
      const requestId = crypto.randomUUID();
      const says = {
        type: "start",
        kind: "question",
        subject: "Oil",
        body,
        to: null,
        audience: "project",
      };
      from.store.discuss(
        { projectId: from.id, requestId, discussion: null, action: says },
        "desktop-owner",
        {
          kind: "Owner",
        },
      );
      return requestId;
    };
    const first = start("Which oil?");
    from.store.discuss(
      {
        projectId: from.id,
        requestId: crypto.randomUUID(),
        discussion: first,
        action: { type: "reply", to: first, body: "Any." },
      },
      "desktop-owner",
      { kind: "Owner" },
    );
    start("Which hinge?");
    const db = new DatabaseSync(from.path);
    const texts = db
      .prepare("SELECT discussionId,record FROM discussion ORDER BY rowid")
      .all()
      .map(({ discussionId, record }) =>
        JSON.stringify([discussionId, JSON.parse(String(record))]),
      );
    db.close();
    expect(texts).toHaveLength(3);
    const put = (at: number, some: string[], what = "") =>
      server.signed(
        "PUT",
        `${path()}/copy?from=${at}&format=${format}${what}`,
        new Uint8Array(packed(some)),
      );
    const said = (at: number, some: string[]) => put(at, some, "&what=messages");
    await server.shares();
    expect(await said(1, texts)).toMatchObject({ ok: false, reason: "order" });
    good(await put(1, from.texts()));
    for (const wrong of [
      [texts[1] ?? ""],
      [texts[0]?.replace("Which", "What ") ?? "", texts[0] ?? ""],
      [` ${texts[0]}`],
      ['["x",{}]'],
    ])
      expect((await said(1, wrong)).ok).toBe(false);
    good(await said(1, texts.slice(0, 2)));
    expect(await said(1, texts.slice(0, 2))).toMatchObject({ reason: "order", at: { said: 2 } });
    good(await said(3, texts.slice(2)));
    const ends = server.me.ends(from.id, from.texts(), texts);
    const less = server.me.ends(from.id, from.texts(), texts.slice(0, 2));
    expect(await server.signed("POST", `${path()}/copied`, less)).toMatchObject({ ok: false });
    good(await server.signed("POST", `${path()}/copied`, ends));
    server.restart();
    const all = await server.reads(from.id, laptop);
    expect(all).toMatchObject({ messages: texts, entries: from.texts(), at: { said: 3 } });
    const agent = await server.agent({ projects: [from.id] });
    expect((await agent("discussions")).discussions).toHaveLength(2);
  });

  test("a part ends where a change of a computer ends, unless that change is larger than a part", async () => {
    const id = from.issue("Door");
    const note = "It squeaks, and it hangs. ".repeat(600);
    // One first copy that is larger than one answer, and then changes of several entries each.
    for (let i = 0; i < 70; i++) from.work({ type: "comment", id, note: `${i} ${note}` });
    await server.copies(from);
    const size = from.texts().length;
    for (let i = 0; i < 80; i++) {
      const { change } = server.owner(from.id, { type: "comment", id, note: `Next ${i} ${note}` });
      good(await server.does(from.id, change));
    }
    const read = async (at: number) => {
      const query = `after=${at}&said=0&format=${format}`;
      const { status: _, ...got } = await server.signed("GET", `${path()}/newer?${query}`);
      return newer.parse(got);
    };
    const first = await read(0);
    expect(first.entries.length).toBeLessThan(size);
    expect(first.written).toMatchObject([{ to: [size, 0] }]);
    const next = await read(first.entries.length);
    // It begins with the rest of that one, and says again whose it is.
    expect(next.written[0]).toEqual(first.written[0]);
    const end = first.entries.length + next.entries.length;
    expect(next.written.map(({ to }) => to[0])).toContain(end);
    const all = await server.reads(from.id);
    expect(all.parts).toBeGreaterThan(1);
    expect(all.written).toHaveLength(81);
    expect(all.at).toMatchObject(onTop(nothing, all.entries));
  });

  test("pictures come back as they went up, each by what is in it", async () => {
    const bytes = new Uint8Array(pictureLimits.piece * 2 + 7).map((_, i) => i % 251);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const to = `${path()}/pictures`;
    const put = (at = digest, what = bytes) => server.signed("PUT", `${to}?digest=${at}`, what);
    expect(await put()).toMatchObject({ status: 404 });
    await server.copies(from);
    expect(await server.signed("POST", to, { digests: [digest] })).toMatchObject({
      misses: [digest],
    });
    const other = "a".repeat(64);
    expect(await put(other)).toMatchObject({ ok: false, why: pictureWords.changed });
    expect(await put("../x")).toMatchObject({ status: 400 });
    expect(await put()).toMatchObject({ ok: true });
    expect(await put()).toMatchObject({ ok: true });
    expect(await server.signed("POST", to, { digests: [digest, other] })).toMatchObject({
      misses: [other],
    });
    const kept: PictureStore = server.pictures(from.id);
    const back = kept.get(digest);
    expect(back.ok && Buffer.compare(back.bytes, bytes)).toBe(0);
    expect(kept.get(other)).toMatchObject({ ok: false, reason: "gone" });
  });
});
const without = ({ status: _, ...rest }: { status: number }) => rest;
