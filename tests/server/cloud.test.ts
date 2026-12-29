import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { keyWords } from "../../apps/server/keys";
import { words } from "../../apps/server/project";
import { tools } from "../../packages/contracts/clients";
import { cloudServerName } from "../../packages/contracts/keys";
import { workCommand } from "../../packages/contracts/work";
import { cloudTools, cloudWords, cloudWork } from "../../packages/core/cloud";
import { agentGuide } from "../../packages/core/guide";
import { type Cloud, cloud, good, type Reply } from "./fixtures/cloud";
import { type Original, original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** What agents in the cloud can do with a key of each level, and what none of them ever can (B105, A05). */
const levels = ["read", "work", "coordinate"] as const;
const uuid = () => crypto.randomUUID();
const handedIn = {
  ...{ note: "It hangs.", evidence: "Commit abc1234", verification: "Shut it twice." },
  ...{ remaining: "Nothing.", candidate: "abc1234", release: true },
  ...{ test: "Shut the door.", expected: "It shuts." },
};

describe.each(parts)("agents with a key, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  beforeEach(async () => {
    from = await original();
    server = await cloud(make);
  });
  afterEach(() => {
    vi.useRealTimers();
    from.close();
    expect(server.failures).toEqual([]);
  });
  /** One agent of each level for the project, once it is on the server. */
  async function crew(more: object = {}) {
    await server.copies(from, more);
    const of = (name: string, level: (typeof levels)[number]) =>
      server.agent({ name, level, projects: [from.id] });
    return {
      reader: await of("Reader", "read"),
      builder: await of("Builder", "work"),
      lead: await of("Lead", "coordinate"),
    };
  }
  const level = (level: string) => from.work({ type: "level", level });
  const seen = () => JSON.stringify(server.project(from.id).look());

  test("with every computer off, work is handed out, done, sent back and closed", async () => {
    const door = from.issue("Hang the door", { stage: "To do" });
    level("delegated");
    const { builder, lead } = await crew();
    // The coordinator hands it out, and only then it's in the worker's queue.
    expect((await builder("queue")).items).toEqual([]);
    const fields = { kind: "Issue", title: "Hang the door", stage: "To do" };
    const assignee = { kind: "Agent", name: "Builder" };
    good(await lead.writes("desktop", { type: "edit", id: door, fields: { ...fields, assignee } }));
    expect((await builder("queue")).items).toMatchObject([{ id: door }]);
    expect(await builder.writes("claim", { id: "GS-1" })).toMatchObject({ ok: true, id: door });
    good(await builder.writes("progress", { id: door, note: "One hinge." }));
    good(await builder.writes("review", { id: door, ...handedIn }));
    // It waits for somebody else who coordinates, who sends it back once.
    expect((await lead("queue")).items).toMatchObject([{ id: door, review: expect.anything() }]);
    good(await lead.writes("desktop", { type: "return", id: door, note: "It squeaks." }));
    expect((await builder("queue")).items).toMatchObject([
      { id: door, returned: expect.anything() },
    ]);
    await builder.writes("claim", { id: door });
    await builder.writes("review", { id: door, ...handedIn, note: "Oiled." });
    const [row] = (await lead("queue")).items;
    const { request } = row.review;
    const close = { type: "close", id: door, request, note: "I shut it, and it's quiet." };
    good(await lead.writes("desktop", close));
    expect(await lead("list", { stage: "Done" })).toMatchObject({ items: [{ id: door }] });
  });

  test("where the owner reviews everything, a coordinator closes nothing", async () => {
    const door = from.issue("Hang the door", { stage: "To do" });
    level("hands-on");
    from.work({ type: "edit", id: door, fields: { kind: "Issue", title: "Door", stage: "Doing" } });
    const { builder, lead } = await crew();
    await builder.writes("claim", { id: door });
    good(await builder.writes("review", { id: door, ...handedIn }));
    const close = await lead.writes("desktop", { type: "close", id: door, note: "Fine." });
    expect(close).toMatchObject({ ok: false, reason: "forbidden" });
    expect(close.why).toContain("The owner reviews everything here");
  });

  test("each level has its tools, and is refused each tool of a higher one", async () => {
    from.issue("Door");
    const agents = await crew();
    const before = seen();
    for (const [one, agent] of [
      ["read", agents.reader],
      ["work", agents.builder],
      ["coordinate", agents.lead],
    ] as const) {
      const given = await server.speaks(agent.key, "tools/list");
      const names = given.result.tools.map(({ name }: { name: string }) => name);
      expect(names).toEqual(cloudTools(one));
      for (const tool of Object.keys(tools) as (keyof typeof tools)[]) {
        if (names.includes(tool)) continue;
        const above = levels.find((higher) => cloudTools(higher).includes(tool));
        const args = { method: "work", input: {}, id: "GS-1", requestId: uuid() };
        expect([tool, await agent(tool, args)]).toMatchObject([
          tool,
          {
            ...{ ok: false, reason: "forbidden" },
            why: above ? cloudWords.needs(above) : cloudWords.notHere,
          },
        ]);
      }
    }
    expect(seen()).toBe(before);
    // Nothing of a computer is in any level, whatever Hub gets later.
    for (const tool of ["run", "suggest", "images"])
      expect(cloudTools("coordinate")).not.toContain(tool);
  });

  /** Everything the owner does through the same way in, tried with the highest level. */
  const never: [what: string, action: (id: string) => Record<string, unknown>][] = [
    ["sets a review level", () => ({ type: "level", level: "delegated" })],
    ["sets one for an area", (item) => ({ type: "level", id: item, level: "delegated" })],
    ["names who closes", () => ({ type: "level", closer: "Lead" })],
    ["starts a work session", () => ({ type: "session", action: { type: "start", items: [] } })],
    ["marks work for the owner", (id) => ({ type: "ownerCheck", id, on: true })],
    ["takes the owner's mark away", (id) => ({ type: "ownerCheck", id, on: false })],
    ["passes a requirement", () => ({ type: "verify", requests: [], requirements: [] })],
    ["changes a requirement", () => ({ type: "requirement" })],
    ["settles a proposal", () => ({ type: "settle" })],
    ["takes back an answer", () => ({ type: "undo", event: 2 })],
    ["says that work has to declare", () => ({ type: "scope", required: true })],
    ["writes a document", () => ({ type: "document", fields: {} })],
    ["attaches a file", (id) => ({ type: "attach", id, attachment: {} })],
    ["puts the project off", () => ({ type: "snooze", date: "2030-01-01" })],
    ["keeps an image", (id) => ({ type: "keep", id })],
  ];
  test("no key does what only the owner does, tried one by one", async () => {
    const door = from.issue("Door");
    from.work({ type: "ownerCheck", id: door, on: true });
    const { lead } = await crew();
    const before = seen();
    for (const [what, action] of never)
      expect([what, await lead.writes("desktop", action(door))]).toMatchObject([
        what,
        { ok: false, reason: "forbidden", why: cloudWords.owner },
      ]);
    // Each action that Hub knows is in one of the two lists, so that a new one is thought about.
    const all = workCommand.shape.action.options.map(({ shape }) => shape.type.value);
    const tried = never.map(([, action]) => action(door).type);
    expect(new Set([...cloudWork, ...tried])).toEqual(new Set(all));
    expect(seen()).toBe(before);
  });

  test("nor does it come in through an action that a key has", async () => {
    const door = from.issue("Door", { stage: "To do" });
    from.work({ type: "ownerCheck", id: door, on: true });
    level("delegated");
    const { builder, lead } = await crew();
    const fields = { kind: "Issue", title: "Roof" };
    const before = seen();
    for (const [what, action] of [
      ["files with the owner's mark", { type: "create", fields, ownerCheck: true }],
      ["files a bug on top", { type: "create", fields, first: true }],
      ["parks from the start", { type: "create", fields, suggest: "park" }],
      ["adds the owner's pictures", { type: "create", fields, images: [] }],
      ["edits the mark away", { type: "edit", id: door, fields: { ...fields, ownerCheck: false } }],
      ["edits a level in", { type: "edit", id: door, fields: { ...fields, level: "delegated" } }],
      ["answers as the owner", { type: "answer", id: door, request: uuid(), outcome: "answered" }],
      ["chooses a lane", { type: "triage", id: door, outcome: "accept", lane: "Now" }],
    ] as const)
      expect([what, await lead.writes("desktop", action)]).toMatchObject([what, { ok: false }]);
    expect(seen()).toBe(before);
    // What the owner reviews themselves stays theirs, also once it's done and everybody has a say.
    await builder.writes("claim", { id: door });
    await builder.writes("review", { id: door, ...handedIn });
    const inspected = await lead("inspect", { id: door });
    const request = inspected.request.id;
    for (const action of [
      { type: "close", id: door, note: "Fine." },
      { type: "close", id: door, request, note: "Fine." },
      { type: "edit", id: door, fields: { kind: "Issue", title: "Door", stage: "Done" } },
      { type: "answer", id: door, request, outcome: "approved", note: "Fine." },
    ])
      expect([action.type, await lead.writes("desktop", action)]).toMatchObject([
        action.type,
        { ok: false },
      ]);
    expect((await lead("inspect", { id: door })).stage).toBe("Review");
  });

  test("desktop has the method work alone, for the key's own project", async () => {
    from.issue("Door");
    const { lead } = await crew();
    for (const method of ["save", "projects", "backup", "settings", "delete", "scan", "", 7])
      expect([method, await lead("desktop", { method, input: {} })]).toMatchObject([
        method,
        { ok: false, why: cloudWords.onlyWork },
      ]);
    for (const method of ["save", "projects"])
      expect(await lead("schema", { method })).toMatchObject({ why: cloudWords.onlyWork });
    const { schema } = await lead("schema", { method: "work" });
    const kinds = schema.properties.action.anyOf.map(
      (one: { properties: { type: { const: string } } }) => one.properties.type.const,
    );
    expect(new Set(kinds)).toEqual(cloudWork);
    const elsewhere = { projectId: uuid(), requestId: uuid(), expectedRevision: 1 };
    expect(
      await lead("desktop", {
        method: "work",
        input: { ...elsewhere, action: { type: "comment", id: "GS-1", note: "Hello" } },
      }),
    ).toMatchObject({ ok: false, why: keyWords.elsewhere });
  });

  test("one key is one agent, in whatever session it is", async () => {
    const [door, roof] = [from.issue("Door"), from.issue("Roof")];
    level("delegated");
    const { builder, lead } = await crew();
    const other = builder.in("another");
    await builder.writes("claim", { id: door });
    // Two sessions hold their claims apart, and one does nothing with the other's.
    good(await other.writes("claim", { id: roof }));
    for (const [tool, more] of [
      ["claim", {}],
      ["progress", { note: "Mine." }],
      ["review", handedIn],
      ["release", {}],
      ["handoff", { note: "Yours.", recipient: "Lead", kind: "Agent" }],
      ["task", { parent: door, title: "Oil it" }],
    ] as const) {
      const { id: _, ...args } = { id: door, ...more } as Record<string, unknown>;
      const said = await other.writes(tool, tool === "task" ? args : { id: door, ...args });
      expect([tool, said]).toMatchObject([tool, { ok: false }]);
    }
    // A write that names no session is nobody's.
    const none = builder.in(undefined);
    for (const [tool, args] of [
      ["claim", { id: roof }],
      ["progress", { id: door, note: "x" }],
      ["me", { model: "A model" }],
      ["discuss", { action: { type: "watch", how: null } }],
    ] as const)
      expect(await none.writes(tool, args)).toMatchObject({ ok: false, why: words.noSession });
    good(await none("queue"));

    // And what was done with a key is closed with none of its sessions.
    await lead.writes("claim", { id: "GS-1" });
    const shed = from.issue("Not there");
    expect(shed).not.toBe("");
    await builder.writes("release", { id: door });
    await lead.writes("claim", { id: door });
    await lead.writes("review", { id: door, ...handedIn });
    for (const session of [lead, lead.in("fresh"), lead.in(uuid())]) {
      const close = { type: "close", id: door, note: "Fine." };
      expect(await session.writes("desktop", close)).toMatchObject({
        ...{ ok: false, reason: "forbidden" },
        why: expect.stringContaining("can't be closed by the agent that did it"),
      });
      const helped = await session.writes("desktop", { ...close, doneBy: "Helper" });
      expect(helped).toMatchObject({ ok: false, reason: "invalid", why: cloudWords.helper });
    }
    // The same goes for an idea that came with this key, whoever is said to have had it.
    const idea = good(await lead.writes("idea", { title: "Paint it", note: "It's bare." })).id;
    for (const session of [lead, lead.in("fresh")]) {
      const sorts = { id: idea, outcome: "accept", note: "I looked." };
      expect(await session.writes("triage", sorts)).toMatchObject({ ok: false });
      const helped = await session.writes("triage", { ...sorts, doneBy: "Helper" });
      expect(helped).toMatchObject({ ok: false, reason: "invalid", why: cloudWords.helper });
    }
  });

  test("one session with two keys is one agent as well", async () => {
    const door = from.issue("Door");
    level("delegated");
    const { builder, lead } = await crew();
    const one = builder.in("same");
    await one.writes("claim", { id: door });
    await one.writes("review", { id: door, ...handedIn });
    const [row] = (await lead("queue")).items;
    const { request } = row.review;
    const close = { type: "close", id: door, request, note: "Fine." };
    expect(await lead.in("same").writes("desktop", close)).toMatchObject({ ok: false });
    good(await lead.writes("desktop", close));
  });

  test("one session with a key and an access on its computer is one agent, too", async () => {
    level("delegated");
    const [door, roof] = [from.issue("Door"), from.issue("Roof")];
    const [computer, closed] = [uuid(), "can't be closed by the agent that did it"];
    // What the session did on its computer is in what the computer sends.
    const here = [`${computer}/same`, "Desk", true] as const;
    for (const id of [door, roof]) {
      const worker = { kind: "Agent", name: "Desk" };
      from.work({ type: "claim", id, worker }, ...here);
      from.work({ type: "review", id, note: "It hangs.", release: true }, ...here);
    }
    const { lead } = await crew();
    const same = lead.in("same");
    const close = { type: "close", id: door, note: "Fine." };
    expect(await same.writes("desktop", close)).toMatchObject({
      ...{ ok: false, reason: "forbidden", why: expect.stringContaining(closed) },
    });
    expect((await same("queue")).items).toEqual([]);
    // Another session did none of it.
    good(await lead.writes("desktop", close));
  });

  test("both guides tell a session that has both to use Hub on its computer", async () => {
    const { reader } = await crew();
    const { result } = await server.speaks(reader.key, "initialize", {
      ...{ protocolVersion: "2025-11-25", capabilities: {} },
      clientInfo: { name: "test", version: "1" },
    });
    const said = "Do you also have the tools of a server called `project-hub`?";
    // Claude Code reads the first 4,096 characters of what a server says of itself.
    expect(result.instructions.slice(0, 1500)).toContain(said);
    expect(result.instructions).toContain(
      "Use those for every project they know, and none of these.",
    );
    expect((await reader("standard")).standard).toContain(said);
    // The server's name in the steps is the one that the other guide knows.
    const here = `If you also have the tools of \`${cloudServerName}\`, use these for every project they know.`;
    expect(agentGuide.slice(0, 1500)).toContain(here);
    expect(result.instructions).not.toContain(here);
  });

  test("a call that was cut off and comes as another request counts once", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    const door = from.issue("Door");
    const { builder, lead } = await crew();
    const at = () => server.project(from.id).look()?.revision ?? 0;
    const first = await builder.writes("claim", { id: door });
    expect(first).toMatchObject({ ok: true });
    const revision = at();
    // Its answer never came, so the app sends it with a new ID, at whatever revision it knows.
    for (const more of [{}, { expectedRevision: revision - 1 }]) {
      const again = await builder.writes("claim", { id: door, ...more });
      expect(again).toMatchObject({ ok: true, already: cloudWords.already });
      expect(again.requestId).not.toBe(first.requestId);
    }
    expect(at()).toBe(revision);
    // Another session that does the same is somebody else.
    expect(await builder.in("other").writes("claim", { id: door })).toMatchObject({ ok: false });
    // The same through desktop, where the request ID is inside.
    const comment = { type: "comment", id: door, note: "Use oak." };
    good(await lead.writes("desktop", comment));
    const said = await lead.writes("desktop", comment);
    expect(said).toMatchObject({ ok: true, already: cloudWords.already });
    expect(at()).toBe(revision + 1);
    // It holds across a restart, and for a few minutes after the one that counted.
    server.restart();
    const later = [];
    for (const _ of [1, 2, 3, 4]) {
      vi.setSystemTime(Date.now() + 2 * 60_000);
      later.push((await lead.writes("desktop", comment)).already);
    }
    const { already } = cloudWords;
    expect(later).toEqual([already, undefined, already, undefined]);
    expect(at()).toBe(revision + 3);
  });

  test("several calls that were cut off at once count once each", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    const door = from.issue("Door");
    const { builder } = await crew();
    const at = () => server.project(from.id).look()?.revision ?? 0;
    const titles = async () => (await builder("list")).items.map((one: Reply) => one.title);
    const bug = (title: string) => ({
      title,
      scope: "Seen.",
      acceptance: "Gone.",
      dependencies: [],
    });
    const all = [
      ["issue", bug("Paint is wet")],
      ["issue", bug("Bell is dead")],
      ["claim", { id: door }],
      ["progress", { id: door, note: "One hinge." }],
      ["progress", { id: door, note: "Two hinges." }],
      ["discuss", { action: { type: "start", item: door, body: "Which paint?" } }],
      ["discuss", { action: { type: "start", item: door, body: "Which bell?" } }],
    ] as const;
    for (const [tool, args] of all)
      expect((await builder.writes(tool, args)).already).toBeUndefined();
    const revision = at();
    for (const [tool, args] of all) {
      const said = await builder.writes(tool, args);
      expect([tool, said.already]).toEqual([tool, cloudWords.already]);
    }
    expect(at()).toBe(revision);
    expect((await titles()).sort()).toEqual(["Bell is dead", "Door", "Paint is wet"]);
    expect((await builder("discussions")).discussions).toHaveLength(2);
    // A request that was answered from another one stays good for that one alone.
    const requestId = crypto.randomUUID();
    const late = { ...bug("Lock is stiff") };
    good(await builder.writes("issue", late));
    vi.setSystemTime(Date.now() + 170_000);
    const second = good(await builder.writes("issue", { ...late, requestId }));
    vi.setSystemTime(Date.now() + 60 * 60_000);
    const third = good(await builder.writes("issue", { ...late, requestId }));
    expect([third.id, third.already]).toEqual([second.id, cloudWords.already]);
    expect(await builder.writes("issue", { ...bug("Other"), requestId })).toMatchObject({
      ...{ ok: false, reason: "conflict", cause: "replayed" },
    });
    expect((await titles()).filter((one: string) => one === "Lock is stiff")).toHaveLength(1);
  });

  test("what only adds something counts once, whatever became of it since", async () => {
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    const door = from.issue("Door");
    const { builder, lead } = await crew();
    const at = () => server.project(from.id).look()?.revision ?? 0;
    const twice = async (
      tool: "issue" | "task" | "decide" | "progress",
      args: Record<string, unknown>,
      meanwhile: () => Promise<unknown>,
    ) => {
      const first = good(await builder.writes(tool, args));
      good(await meanwhile());
      const revision = at();
      const again = good(await builder.writes(tool, args));
      expect([tool, again.already, at()]).toEqual([tool, cloudWords.already, revision]);
      return first;
    };
    good(await builder.writes("claim", { id: door }));
    const hold = { type: "hold", id: door, reason: "Wait for the paint." };
    const unhold = { type: "unhold", id: door };
    await twice("progress", { id: door, note: "One hinge." }, () => lead.writes("desktop", hold));
    good(await lead.writes("desktop", unhold));
    const bug = { title: "Bell is dead", scope: "Seen.", acceptance: "Rings.", dependencies: [] };
    let bell = "";
    await twice("issue", bug, async () => {
      bell = (await lead("list", { stage: "Triage" })).items[0].id;
      return lead.writes("triage", { id: bell, outcome: "accept", note: "I heard nothing." });
    });
    expect((await lead("list")).items.filter((one: Reply) => one.title === bug.title).length).toBe(
      1,
    );
    // A question, with another write of its own in between.
    const options = [{ title: "Oak" }, { title: "Pine" }];
    const asks = { id: door, question: "Oak or pine?", default: "Oak", options };
    await twice("decide", asks, () => builder.writes("progress", { id: door, note: "Asked." }));
    const step = { parent: door, title: "Oil it" };
    const made = await twice("task", step, () => lead.writes("desktop", hold));
    good(await lead.writes("desktop", unhold));
    expect(good(await builder.writes("task", step)).id).toBe(made.id);
  });

  test("what sets something is meant anew once that has changed", async () => {
    const door = from.issue("Door");
    const gate = from.issue("Gate");
    level("delegated");
    const { builder, lead } = await crew();
    const second = await server.agent({ name: "Two", level: "coordinate", projects: [from.id] });
    const at = () => server.project(from.id).look()?.revision ?? 0;
    const look = () => lead("inspect", { id: door });
    const back = { type: "return", id: door, note: "It squeaks." };
    good(await builder.writes("claim", { id: door }));
    good(await builder.writes("review", { id: door, ...handedIn }));
    good(await lead.writes("desktop", back));
    const returned = at();
    // A note changes nothing about that, and neither does work on another issue.
    good(await builder.writes("claim", { id: gate }));
    good(await second.writes("desktop", { type: "comment", id: door, note: "Use oak." }));
    expect((await lead.writes("desktop", back)).already).toBe(cloudWords.already);
    good(await builder.writes("claim", { id: door }));
    good(await builder.writes("review", { id: door, ...handedIn, note: "I oiled it." }));
    // Sent once more by a program that heard of nothing since: it has to look first.
    const old = (action: object, expectedRevision: number) => {
      const input = {
        projectId: from.id,
        requestId: crypto.randomUUID(),
        expectedRevision,
        action,
      };
      return lead("desktop", { method: "work", input });
    };
    expect(await old(back, returned - 1)).toMatchObject({ ok: false, reason: "conflict" });
    expect((await look()).stage).toBe("Review");
    const again = good(await lead.writes("desktop", back));
    expect([again.already, (await look()).stage]).toEqual([undefined, "Doing"]);
    // Whoever undoes it is all the same, the agent itself too, and a claim is never lost by it.
    for (const n of [1, 2]) {
      const claimed = good(await builder.writes("claim", { id: door }));
      expect([claimed.already, claimed.claimedUntil]).toEqual([undefined, expect.any(String)]);
      good(await second.writes("desktop", { type: "comment", id: gate, note: `Not yet, ${n}.` }));
      expect(good(await builder.writes("release", { id: door })).already).toBeUndefined();
      expect((await look()).claimedUntil).toBeNull();
    }
    const hold = { type: "hold", id: door, reason: "Wait for the paint." };
    for (const n of [1, 2]) {
      const before = at();
      expect(good(await lead.writes("desktop", hold)).already).toBeUndefined();
      expect((await look()).hold).toBe(hold.reason);
      good(await lead.writes("desktop", { type: "unhold", id: door }));
      good(await second.writes("desktop", { type: "comment", id: gate, note: `No ${n}.` }));
      expect(await old(hold, before + 2)).toMatchObject({ ok: false, reason: "conflict" });
    }
    // The order is one thing of the whole project, and no issue's.
    const order = async (by: typeof lead, ids: string[]) =>
      good(await by.writes("desktop", { type: "order", ids })).already;
    expect(await order(lead, [door, gate])).toBeUndefined();
    expect(await order(second, [gate, door])).toBeUndefined();
    expect(await order(lead, [door, gate])).toBeUndefined();
    expect(await order(lead, [door, gate])).toBe(cloudWords.already);
  });

  test("the same wait again counts once a note has ended the first", async () => {
    const door = from.issue("Door");
    const { builder } = await crew();
    good(await builder.writes("claim", { id: door }));
    const wait = { note: "Tests run.", wait: { for: "the long test", minutes: 60 } };
    const until = async () => {
      const { claimedUntil } = await builder("inspect", { id: door });
      return Math.round((Date.parse(claimedUntil) - Date.now()) / 60_000);
    };
    good(await builder.writes("progress", { id: door, ...wait }));
    expect((await builder.writes("progress", { id: door, ...wait })).already).toBe(
      cloudWords.already,
    );
    expect(await until()).toBe(60);
    good(await builder.writes("progress", { id: door, note: "They failed, fixing." }));
    expect(await until()).toBe(30);
    expect(good(await builder.writes("progress", { id: door, ...wait })).already).toBeUndefined();
    expect(await until()).toBe(60);
  });

  test("what does no harm a second time is simply done again", async () => {
    const { lead } = await crew();
    const starts = {
      ...{ type: "start", kind: "update", subject: "Hinges", body: "Which ones?" },
      ...{ to: null, audience: "project" },
    };
    const topic = good(await lead.writes("discuss", { action: starts }));
    for (const how of ["mute", "follow", "mute", "mute"] as const) {
      const action = { type: "watch", how };
      const said = good(await lead.writes("discuss", { discussion: topic.discussion, action }));
      expect(said.already).toBeUndefined();
    }
  });

  test("what an agent did is its own, however its key is called and whatever it did of it", async () => {
    const door = from.issue("Door");
    const [gate, roof] = [from.issue("Gate"), from.issue("Roof")];
    const { history } = from.work({
      ...{ type: "create", fields: { kind: "Epic", title: "Garden", stage: "To do" } },
    });
    const garden = String(Reflect.get(Object(history.at(-1)?.work), "item").id);
    level("delegated");
    const { builder, lead } = await crew();
    const close = (id: string) => ({ type: "close", id, note: "I looked at it." });
    const its = expect.stringContaining("can't be closed by the agent that did it");
    // An epic that it reported on, though another agent handed it in last.
    good(await lead.writes("claim", { id: garden }));
    good(await lead.writes("progress", { id: garden, note: "Did nearly all of it." }));
    good(await lead.writes("review", { id: garden, ...handedIn }));
    good(await builder.writes("claim", { id: garden }));
    good(await builder.writes("review", { id: garden, ...handedIn }));
    expect(await lead.writes("desktop", close(garden))).toMatchObject({ ok: false, why: its });
    // An issue of which it did a step.
    good(await builder.writes("claim", { id: door }));
    const step = good(await builder.writes("task", { parent: door, title: "Oil it" })).id;
    good(await builder.writes("release", { id: door }));
    good(await lead.writes("claim", { id: step }));
    good(await lead.writes("review", { id: step, ...handedIn }));
    good(await builder.writes("claim", { id: door }));
    good(await builder.writes("review", { id: door, ...handedIn }));
    expect(await lead.writes("desktop", close(door))).toMatchObject({ ok: false, why: its });
    // One of which it did a step, though another agent finished that.
    good(await builder.writes("claim", { id: roof }));
    const part = good(await builder.writes("task", { parent: roof, title: "Tar it" })).id;
    good(await builder.writes("release", { id: roof }));
    good(await lead.writes("claim", { id: part }));
    good(await lead.writes("progress", { id: part, note: "Did it all." }));
    good(await lead.writes("release", { id: part }));
    good(await builder.writes("claim", { id: part }));
    good(await builder.writes("review", { id: part, ...handedIn }));
    good(await builder.writes("claim", { id: roof }));
    good(await builder.writes("review", { id: roof, ...handedIn }));
    expect(await lead.writes("desktop", close(roof))).toMatchObject({ ok: false, why: its });
    // One whose key was replaced by another that spells the name its way, and what it suggested.
    const old = await server.agent({ name: "Second", level: "coordinate", projects: [from.id] });
    good(await old.writes("claim", { id: gate }));
    good(await old.writes("review", { id: gate, ...handedIn }));
    const idea = good(await old.writes("idea", { title: "Paint it", note: "It's bare." })).id;
    const { id: replaces } = old;
    const same = { level: "coordinate" as const, projects: [from.id], replaces };
    const now = await server.agent({ ...same, name: "ＳＥＣＯＮＤ" });
    expect(await now.writes("desktop", close(gate))).toMatchObject({ ok: false, why: its });
    const sorts = { id: idea, outcome: "accept", note: "I looked." };
    expect(await now.writes("triage", sorts)).toMatchObject({ ok: false });
    // Hub says so too, as long as nobody else is there. One key's sessions are one agent.
    server.keys().end(lead.id, server.desk.key, Date.now());
    for (const one of [now, now.in(uuid())]) {
      expect((await one("inspect", { id: idea })).triage).toMatchObject({ decides: "nobody" });
      expect((await one("queue")).items.filter(({ id }: Reply) => id === idea)).toEqual([]);
    }
    // Somebody who did none of it closes all that.
    const third = await server.agent({ name: "Third", level: "coordinate", projects: [from.id] });
    good(await third.writes("triage", sorts));
    const { items } = await third("queue");
    for (const id of [door, gate, roof]) {
      const { request } = items.find((one: Reply) => one.id === id).review;
      good(await third.writes("desktop", { ...close(id), request }));
    }
  });

  test("a report that was cut off isn't written twice, and one that was refused isn't kept", async () => {
    const door = from.issue("Door");
    const { builder } = await crew();
    const at = () => server.project(from.id).look()?.revision ?? 0;
    const note = { id: door, note: "One hinge." };
    // Refused, since nobody has it, and allowed once it is claimed.
    expect(await builder.writes("progress", note)).toMatchObject({ ok: false });
    await builder.writes("claim", { id: door });
    expect((await builder.writes("progress", note)).already).toBeUndefined();
    const revision = at();
    expect((await builder.writes("progress", note)).already).toBe(cloudWords.already);
    await builder.writes("release", { id: door });
    // What it did before no longer stands, so this is a claim of its own.
    good(await builder.writes("claim", { id: door }));
    expect(at()).toBe(revision + 2);
  });

  test("an agent says who it is, and the others with a key are there", async () => {
    from.issue("Door");
    const { builder, lead } = await crew();
    const asked = await builder("queue");
    expect(asked.me).toBeTruthy();
    expect((await builder("queue")).me).toBeUndefined();
    const model = { model: "Some model", coordinator: "Lead" };
    expect(await builder("me", model)).toMatchObject({ ok: true, you: model });
    server.restart();
    expect(await builder("me")).toMatchObject({ you: { name: "Builder", ...model } });
    expect(await builder("queue")).not.toHaveProperty("me");
    expect((await lead("me")).agents).toEqual([]);
    // Work that one hands in at Checkpoints says who looks at it.
    const { whoChecks } = await builder("inspect", { id: "GS-1" });
    expect(whoChecks).toBeTruthy();
    // What is stored there and can't be read any more counts for nothing.
    server.storage(from.id).run("UPDATE meta SET value='{\"x\":1}' WHERE name='told'");
    server.restart();
    expect(await builder("me")).toMatchObject({ ok: true, you: { name: "Builder" } });
  });

  test("what is only on the owner's computer says so", async () => {
    from.issue("Door");
    const { reader, builder, lead } = await crew();
    for (const agent of [reader, builder, lead]) {
      expect(await agent("rules")).toMatchObject({
        ...{ ok: true, rules: null, says: cloudWords.rules },
      });
      good(await agent("rules", { document: 1 }));
      const { standard } = await agent("standard");
      expect(standard).toContain("You're in the cloud");
      expect((await agent("standard", { topic: "waiting" })).standard).toBe(cloudWords.waiting);
      expect((await agent("standard", { topic: "coordinating" })).standard).toContain("round");
    }
    const share = { type: "share", project: uuid(), from: null };
    expect(await lead.writes("discuss", { discussion: uuid(), action: share })).toMatchObject({
      ...{ ok: false, why: cloudWords.sharing },
    });
  });

  test("searches are limited for a key, and not for the others", async () => {
    from.issue("Door");
    const { builder, reader } = await crew();
    let went = 0;
    for (let i = 0; i < 100; i++) {
      const said = await builder("search", { words: "door" });
      if (!said.ok) {
        expect(said).toMatchObject({ reason: "limited" });
        break;
      }
      went++;
    }
    expect(went).toBeGreaterThan(5);
    expect(went).toBeLessThan(100);
    good(await reader("search", { words: "door" }));
  });

  test("a name that the owner's lists don't have is refused, as on a computer", async () => {
    from.issue("Door");
    const { lead } = await crew();
    const fields = { kind: "Issue", title: "Roof", kindId: uuid() };
    expect(await lead.writes("desktop", { type: "create", fields })).toMatchObject({ ok: false });
  });
});
