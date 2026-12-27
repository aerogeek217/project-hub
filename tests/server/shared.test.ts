import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { deskWords } from "../../apps/server/desk";
import { type PictureStore, pictureLimits, pictureWords } from "../../apps/server/pictures";
import { news, settingsAnswer, statementsAnswer } from "../../packages/contracts/desk";
import { format } from "../../packages/contracts/format";
import { newer } from "../../packages/contracts/sync";
import { nothing } from "../../packages/core/synced";
import { newComputerKey } from "../../packages/platform/signing";
import { type Cloud, cloud, good } from "./fixtures/cloud";
import { computer, onTop, shared } from "./fixtures/computer";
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
    expect(await asks()).toMatchObject({ projects: [], left: [], settings: 0, statements: 0 });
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
    expect(onTop(nothing, all.entries, all.messages)).toEqual(all.at);
  });

  test("the lists go from one computer to the other, and nobody writes over what they haven't seen", async () => {
    const get = async () =>
      settingsAnswer.parse(without(await server.signed("GET", "/v1/settings")));
    expect(await get()).toEqual({ ok: true });
    const put = (by: typeof laptop, n: number, returns: number, signer = by) =>
      server.signed(
        "PUT",
        "/v1/settings",
        signer.shares(server.address, shared({ n, returns })),
        by,
      );
    const first = server.me.shares(server.address, shared({ returns: 2 }));
    const send = () => server.signed("PUT", "/v1/settings", first);
    expect(await send()).toMatchObject({ ok: true });
    // The answer was lost.
    expect(await send()).toMatchObject({ ok: true });
    expect(await put(laptop, 1, 3)).toMatchObject({
      ...{ status: 409, reason: "moved", settings: { settings: { n: 1, returns: 2 } } },
    });
    expect(await put(laptop, 3, 3)).toMatchObject({ status: 409, reason: "moved" });
    expect(await put(laptop, 2, 3, server.me)).toMatchObject({ reason: "unsigned" });
    const elsewhere = laptop.shares("https://other.example", shared({ n: 2 }));
    expect(await server.signed("PUT", "/v1/settings", elsewhere, laptop)).toMatchObject({
      reason: "unsigned",
    });
    expect(await put(laptop, 2, 3)).toMatchObject({ ok: true });
    expect(await get()).toMatchObject({ settings: { key: laptop.key, settings: { returns: 3 } } });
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

  test("what one computer says of another is passed on as it signed it", async () => {
    const says = server.me.says(server.address, {
      kind: "trusts",
      about: laptop.key,
      name: "Laptop",
    });
    const send = (one: object, by = server.desk) =>
      server.signed("POST", "/v1/statements", one, by);
    expect(await send(says, laptop)).toMatchObject({ ok: false, reason: "unsigned" });
    expect(await send({ ...says, name: "Other" })).toMatchObject({ ok: false, reason: "unsigned" });
    expect(await send({ ...says, extra: 1 })).toMatchObject({ status: 400 });
    expect(await send(says)).toMatchObject({ ok: true });
    const removes = laptop.says(server.address, {
      ...{ kind: "removes", about: server.desk.key, name: "Desk", counts: { [from.id]: nothing } },
      vouched: [laptop.key],
    });
    expect(await send(removes, laptop)).toMatchObject({ ok: true });
    const got = statementsAnswer.parse(without(await server.signed("GET", "/v1/statements")));
    expect(got.statements).toHaveLength(2);
    expect(got.statements).toEqual(expect.arrayContaining([says, removes]));
    expect((await asks()).statements).toBe(2);
  });

  test("how far a computer was is kept, and never an older one in its place", async () => {
    const at = { ...nothing, revision: 3 };
    const mark = (time: number, revision: number) =>
      laptop.marks(server.address, { [from.id]: { ...at, revision } }, time);
    const marks = async () => (await server.signed("GET", "/v1/statements")).marks;
    await asks(laptop, { mark: mark(1_000, 3) });
    await asks(laptop, { mark: mark(900, 2) });
    // Nor one that somebody else sends in its name.
    await asks(server.desk, { mark: mark(2_000, 1) });
    await asks(laptop, { mark: { ...mark(3_000, 9), at: 4_000 } });
    expect(await marks()).toEqual([mark(1_000, 3)]);
    await asks(laptop, { mark: mark(1_100, 4) });
    expect(await marks()).toMatchObject([{ at: 1_100, projects: { [from.id]: { revision: 4 } } }]);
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

  test("a project goes to one computer and comes back, and the other one takes it if that is lost", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const agent = await server.agent({ projects: [from.id] });
    const moves = async (type: string, by = server.desk) => {
      const { at } = await server.reads(from.id);
      return server.signed("POST", `${path()}/moves`, { type, at }, by);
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
    expect(onTop(nothing, all.entries)).toEqual(all.at);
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
