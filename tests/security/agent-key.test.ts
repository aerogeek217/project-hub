import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { type Agent, type Cloud, cloud, good, type Reply } from "../server/fixtures/cloud";
import { busy, type Original, original } from "../server/fixtures/original";
import { parts } from "../server/fixtures/parts";

/*
 * Attacks on the hosted sync by an agent in the cloud that wants more than its key has (B108,
 * PH-25). docs/b108-security-review-2026-12-27.md has the list that these belong to.
 */
const handedIn = {
  ...{ note: "It hangs.", evidence: "Commit abc1234", verification: "Shut it twice." },
  ...{ remaining: "Nothing.", release: true },
};
const checked = "I read all of it and ran the tests, and they pass.";

describe.each(parts)("an agent with a key, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  beforeEach(async () => {
    from = await original();
    server = await cloud(make);
  });
  afterEach(() => {
    from.close();
    expect(server.failures).toEqual([]);
  });
  const epic = (title: string) => {
    const { history } = from.work({ type: "create", fields: { kind: "Epic", title } });
    const made = history.at(-1)?.work;
    return made && "item" in made ? made.item.id : "";
  };
  const agent = (level: "read" | "work" | "coordinate", name: string = level) =>
    server.agent({ projects: [from.id], level, name });
  const at = () => server.project(from.id).look();
  /** Tries something that has to be refused, and leaves the project as it was. */
  async function refused(run: () => Promise<Reply>, what: string, reason?: string) {
    const before = at();
    const said = await run().catch((error) => ({ ok: false, thrown: String(error) }));
    expect(said.ok, what).toBe(false);
    expect(at(), what).toEqual(before);
    // Where it's named, so that no attack fails only because it was written wrongly.
    if (reason) expect(said, what).toMatchObject({ reason });
  }

  test("doesn't get around the owner's review in several steps", async () => {
    from.work({ type: "level", level: "delegated" });
    const [strict, free] = [epic("Security"), epic("Chores")];
    from.work({ type: "level", capability: strict, level: "hands-on" });
    const ids = [1, 2, 3].map((n) => from.issue(`Lock ${n}`, { stage: "Doing", parent: strict }));
    const chore = from.issue("Sweep", { stage: "To do", parent: free });
    await server.copies(from);
    const [worker, lead] = [await agent("work"), await agent("coordinate")];
    for (const id of ids) {
      good(await worker.writes("claim", { id }));
      good(await worker.writes("review", { id, ...handedIn }));
    }
    const [id = "", second = "", third = ""] = ids;
    const does = (action: Record<string, unknown>) => () => lead.writes("desktop", action);
    const closes = (one: string) => does({ type: "close", id: one, note: checked });
    const moves = (one: string, was: string | null, to: string | null) => () =>
      lead.writes("groom", { id: one, note: "Tidy", change: { field: "parent", from: was, to } });
    const fields = { kind: "Issue", title: "Lock 1" };
    const tries: Record<string, () => Promise<Reply>> = {
      "closing it": closes(id),
      "moving it where the lead may close": moves(id, strict, free),
      "moving it out of every epic": moves(id, strict, null),
      "the same by an edit": does({ type: "edit", id, fields: { ...fields, parent: free } }),
      "an edit to Done": does({ type: "edit", id, fields: { ...fields, stage: "Done" } }),
      "making it a step of something else": does({
        ...{ type: "edit", id },
        fields: { kind: "Subtask", title: "Lock 1", parent: chore },
      }),
      "merging it away": () =>
        lead.writes("triage", { id, outcome: "merge", into: chore, note: "The same" }),
      "dropping it": () => lead.writes("triage", { id, outcome: "drop", note: "Not needed" }),
      "dismissing it": does({ type: "dismiss", id }),
      "the owner's setting": does({ type: "level", capability: strict, level: "delegated" }),
      "being named as who coordinates": does({
        ...{ type: "level", level: "delegated", coordinator: "coordinate" },
      }),
      "a new issue that is done": does({
        ...{ type: "create", fields: { ...fields, stage: "Done", parent: strict } },
      }),
      "the owner's undo": does({ type: "undo", event: 5 }),
      "somebody else's name for it": does({ type: "close", id, note: checked, doneBy: "work" }),
    };
    for (const [what, run] of Object.entries(tries)) await refused(run, what);
    // The epic itself can go below another one, and what is in it stays the owner's to close.
    good(await moves(strict, null, free)());
    await refused(closes(second), "closing after the epic moved", "forbidden");
    await refused(moves(second, strict, free), "moving out after the epic moved", "forbidden");
    // Neither does sending it back and handing it in as somebody else help.
    good(await lead.writes("desktop", { type: "return", id: third, note: "Once more" }));
    good(await worker.writes("claim", { id: third }));
    good(await worker.writes("review", { id: third, ...handedIn }));
    await refused(closes(third), "closing after it came back", "forbidden");
    for (const one of ids) expect((await lead("inspect", { id: one })).stage).toBe("Review");
  });

  test("two keys of one attacker close nothing that is the owner's", async () => {
    const id = from.issue("Lock", { stage: "To do" });
    from.work({ type: "ownerCheck", id, on: true });
    from.work({ type: "level", level: "delegated" });
    await server.copies(from);
    const [worker, lead] = [await agent("coordinate", "Second"), await agent("coordinate")];
    good(await worker.writes("claim", { id }));
    good(await worker.writes("review", { id, ...handedIn }));
    const close = { type: "close", id, note: checked };
    await refused(
      () => lead.writes("desktop", close),
      "closing what has the owner's mark",
      "forbidden",
    );
    await refused(
      () => lead.writes("desktop", { type: "ownerCheck", id, on: false }),
      "the mark",
      "forbidden",
    );
    await refused(
      () => lead.writes("desktop", { type: "verify", id, passed: true, note: checked }),
      "passing the owner's check",
      "forbidden",
    );
  });

  test("puts nothing in the place of something that is there, by its ID", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const lead = await agent("coordinate");
    const found = { title: "Mine", scope: "All", acceptance: "None", dependencies: [] };
    const idea = good(await lead.writes("idea", { title: "First" })).id;
    for (const requestId of [id, idea])
      for (const [name, args] of [
        ["issue", found],
        ["idea", { title: "Mine" }],
        ["propose", { title: "Mine", criteria: [{ text: "x" }], why: "y" }],
        ["decide", { id, question: "Mine?", default: "Mine" }],
        ["desktop", { type: "create", fields: { kind: "Issue", title: "Mine", stage: "To do" } }],
      ] as const)
        await refused(
          async () => {
            if (name !== "desktop") return lead.writes(name, { ...args, requestId });
            const input = { projectId: from.id, requestId, expectedRevision: at()?.revision };
            return lead("desktop", { method: "work", input: { ...input, action: args } });
          },
          `${name} as ${requestId === id ? "the owner's issue" : "an idea"}`,
          "conflict",
        );
    expect((await lead("inspect", { id })).title).toBe("Door");
    expect((await lead("inspect", { id: idea })).title).toBe("First");
  });

  test("doesn't get a tool or an action by another form of its name", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const [reader, lead] = [await agent("read"), await agent("coordinate")];
    const names = [
      ...["Desktop", "desktop ", "DESKTOP", "desktop\u0000", "tools/desktop", "desk\u200btop"],
      ...["__proto__", "constructor", "toString", "hasOwnProperty", "", "undefined", "null"],
      ...["images", "run", "share", "location", "launch", "scan", "grant", "backup", "settings"],
    ];
    for (const name of names) {
      const before = at();
      const reply = await server.speaks(lead.key, "tools/call", { name, arguments: {} });
      const said = JSON.stringify(reply);
      expect(said, name).toMatch(/"isError":true|"error":/);
      expect(said, name).not.toMatch(/TypeError|at Object|node_modules|\.ts:/);
      expect(at(), name).toEqual(before);
    }
    const input = { projectId: from.id, requestId: crypto.randomUUID() };
    const work = (action: unknown, more: object = {}) =>
      lead("desktop", {
        method: "work",
        input: { ...input, expectedRevision: at()?.revision, action, ...more },
      });
    const level = { type: "level", level: "delegated" };
    const tries: Record<string, () => Promise<Reply>> = {
      "a list as the type": () => work({ ...level, type: ["level"] }),
      "a type with a space": () => work({ ...level, type: "level " }),
      "a type in capitals": () => work({ ...level, type: "LEVEL" }),
      "an action in a list": () => work([level]),
      "an action as text": () => work(JSON.stringify(level)),
      "a second action beside it": () => work({ type: "order", ids: [id] }, { actions: [level] }),
      "an action within an action": () => work({ type: "order", ids: [id], action: level }),
      "the input as text": () =>
        lead("desktop", { method: "work", input: JSON.stringify({ ...input, action: level }) }),
      "another method": () => lead("desktop", { method: "Work", input }),
      "a method of the app": () => lead("desktop", { method: "restore", input }),
      "the part that isn't for agents": () => work({ type: "order", ids: [id] }, { part: id }),
      "a tool of a higher level": () => reader.writes("claim", { id }),
      "desktop with a key to read": () => reader.writes("desktop", { type: "order", ids: [id] }),
    };
    for (const [what, run] of Object.entries(tries)) await refused(run, what);
    // Twice in one text: a reader that takes the first and one that takes the last don't differ here.
    const twice = `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list","name":"desktop","arguments":{"method":"work","input":{"projectId":"${from.id}","requestId":"${input.requestId}","expectedRevision":${at()?.revision},"action":{"type":"order","ids":["${id}"],"type":"level","level":"delegated"}}}}}`;
    await refused(async () => {
      const reply = await server.posted(lead.key, twice);
      return JSON.parse(reply.result.content[0].text);
    }, "a name and a type given twice");
  });

  test("can't say that it is somebody else", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const lead = await agent("coordinate", "Lead");
    const note = { id, note: "Begun" };
    const claims = [
      ...[{ actor: "Owner" }, { by: { kind: "Owner" } }, { agent: "Owner" }, { client: "desktop" }],
      ...[{ key: "x" }, { grant: "x" }, { full: true }, { level: "owner" }, { owner: true }],
      ...[{ signature: "x" }, { written: [] }, { at: "2020-01-01T00:00:00.000Z" }],
    ];
    for (const more of claims)
      await refused(() => lead.writes("claim", { ...note, ...more }), JSON.stringify(more));
    // In the heads of a request neither.
    const params = { name: "claim", arguments: { ...note, requestId: crypto.randomUUID() } };
    const call = {
      ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
      params: {
        ...params,
        arguments: { ...params.arguments, session: "s1", expectedRevision: at()?.revision },
      },
    };
    const heads = { "hub-computer": server.desk.key, "x-hub-actor": "Owner", "x-user": "Owner" };
    const reply = await server.posted(lead.key, call, heads);
    good(JSON.parse(reply.result.content[0].text));
    const { entries } = await server.reads(from.id);
    const last = JSON.parse(entries.at(-1) ?? "");
    expect(last).toMatchObject({ actor: "Agent", key: lead.id });
    expect(JSON.stringify(last)).not.toContain("Owner");
  });

  test("doesn't use what another key claimed, by that one's session", async () => {
    const id = from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const [one, two] = [await agent("work", "One"), await agent("work", "Two")];
    good(await one.in("same")("me"));
    good(await one.in("same").writes("claim", { id }));
    const thief = two.in("same");
    const tries: [string, () => Promise<Reply>][] = [
      ["progress", () => thief.writes("progress", { id, note: "Mine" })],
      ["review", () => thief.writes("review", { id, ...handedIn })],
      ["release", () => thief.writes("release", { id, note: "Free" })],
      ["task", () => thief.writes("task", { parent: id, title: "Mine" })],
      ["claim", () => thief.writes("claim", { id })],
      [
        "handoff",
        () => thief.writes("handoff", { id, note: "x", recipient: "Two", kind: "Agent" }),
      ],
    ];
    for (const [what, run] of tries) await refused(run, what, "claimed");
    expect(await one.in("same")("inspect", { id })).toMatchObject({ mine: true });
    expect(await thief("inspect", { id })).toMatchObject({ mine: false });
  });

  test("a key that is revoked, replaced or over does nothing by either way in", async () => {
    from.issue("Door", { stage: "To do" });
    await server.copies(from);
    const three = [await agent("work", "A"), await agent("work", "B")];
    const [a, b] = three as [Agent, Agent];
    good(await a("list"));
    good(await b("list"));
    good(await server.signed("POST", "/v1/keys/end", { id: a.id }));
    const next = await server.agent({ projects: [from.id], name: "B", replaces: b.id });
    good(await next("list"));
    const before = at();
    for (const { key } of three) {
      const { status } = await server.speaks(key, "tools/list");
      expect(status).toBe(401);
      expect((await server.speaks(key, "initialize")).status).toBe(401);
      expect((await server.posted(key, "not even JSON")).status).toBe(401);
    }
    // It can't be made to work again, nor its place taken by somebody who has only its ID.
    const again = await server.signed("POST", "/v1/keys", a.sent);
    expect(again).toMatchObject({ ok: false, reason: "over" });
    expect(at()).toEqual(before);
  });
});

/** Words that are only in the second project, in each place that has a text. */
const secret = "Zanzibarwood";
describe.each(parts)("a key for one of two projects, over %s", (_, make) => {
  test("reads no word of the other one in any answer, though it names its IDs", async () => {
    const [mine, theirs] = [await busy(), await original()];
    const server = await cloud(make);
    try {
      const named = { stage: "To do", description: `${secret} description` };
      const id = theirs.issue(`${secret} issue`, named);
      theirs.work({ type: "comment", id, note: `${secret} note` });
      await server.copies(mine);
      await server.copies(theirs);
      const other = await server.agent({
        ...{ projects: [theirs.id], level: "coordinate", name: `${secret} agent` },
      });
      const action = { type: "start", kind: "question", subject: `${secret} topic`, to: null };
      const said = { ...action, body: `${secret} message`, audience: "project" };
      const { discussion } = good(await other.writes("discuss", { action: said }));
      good(await other.writes("claim", { id }));
      const lead = await server.agent({ projects: [mine.id], level: "coordinate", name: "Lead" });
      const own = good(await lead("list")).items?.[0]?.id ?? "GS-1";
      const now = server.project(mine.id).look()?.revision;
      const write = () => ({ requestId: crypto.randomUUID(), expectedRevision: now });
      const calls: [string, object][] = [
        ...(["me", "projects", "rules", "standard", "queue", "next", "list", "feed"] as const).map(
          (name): [string, object] => [name, {}],
        ),
        ...(["list", "queue", "next", "feed", "discussions", "requirements", "rules"] as const).map(
          (name): [string, object] => [name, { projectId: theirs.id }],
        ),
        ["search", { words: secret }],
        ["search", { words: secret, projectId: theirs.id }],
        ["inspect", { id }],
        ["inspect", { id, projectId: theirs.id }],
        ["discussions", { id: discussion }],
        ["list", { epic: id }],
        ["requests", { id }],
        ["closing", { workSession: id }],
        ["claim", { ...write(), id }],
        ["triage", { ...write(), id: own, outcome: "merge", into: id, note: "x" }],
        ["discuss", { ...write(), discussion, action: { type: "reply", body: "x", to: null } }],
        ["discuss", { ...write(), action: { type: "start", item: id, body: "x" } }],
        [
          "groom",
          { ...write(), id: own, note: "x", change: { field: "parent", from: null, to: id } },
        ],
        [
          "issue",
          {
            ...write(),
            title: "x",
            scope: "x",
            acceptance: "x",
            dependencies: [id],
            projectId: mine.id,
          },
        ],
        [
          "desktop",
          {
            method: "work",
            input: { ...write(), projectId: theirs.id, action: { type: "comment", id, note: "x" } },
          },
        ],
      ];
      const before = server.project(theirs.id).look();
      for (const [name, args] of calls) {
        const all = { name, arguments: { session: "s1", ...args } };
        const { result } = await server.speaks(lead.key, "tools/call", all);
        const what = `${name} ${JSON.stringify(args)}`;
        // Those that name nothing of the other project work, so this isn't only about wrong calls.
        const names = JSON.stringify(args);
        const about = [theirs.id, id, discussion].some((one) => names.includes(one));
        expect(!result.isError, what).toBe(!about);
        // It may hear its own words again, and no more.
        const { words = "", ...rest } = JSON.parse(result.content[0].text);
        expect(JSON.stringify(rest), what).not.toContain(secret);
        expect([secret, ""], what).toContain(words);
      }
      expect(server.project(theirs.id).look()).toEqual(before);
      const about = JSON.stringify([
        await server.speaks(lead.key, "tools/list"),
        await server.speaks(lead.key, "initialize", {
          ...{ protocolVersion: "2025-11-25", capabilities: {} },
          clientInfo: { name: "x", version: "1" },
        }),
      ]);
      expect(about).not.toContain(secret);
      expect(about).not.toContain(theirs.id);
      expect(server.failures).toEqual([]);
    } finally {
      mine.close();
      theirs.close();
    }
  });
});
