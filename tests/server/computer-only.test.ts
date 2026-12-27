import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { computerWords } from "../../packages/core/computerOnly";
import { type Cloud, cloud, good, type Reply } from "./fixtures/cloud";
import { type Original, original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/** What agents with a key see of work that is only for the owner's computer (B191, ADR 0097). */
const agent = (name: string) => ({ kind: "Agent", name });
const ids = (reply: Reply) => reply.items.map(({ id }: Reply) => id);

describe.each(parts)("work that is only for the owner's computer, over %s", (_, make) => {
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
  async function crew() {
    await server.copies(from);
    const of = (name: string, level: "read" | "work" | "coordinate") =>
      server.agent({ name, level, projects: [from.id] });
    return {
      reader: await of("Reader", "read"),
      builder: await of("Builder", "work"),
      lead: await of("Lead", "coordinate"),
    };
  }
  const says = expect.stringContaining("is only for agents on the owner's computer");

  test("it isn't offered, can't be claimed, and is still there to read", async () => {
    const parent = from.issue("Tune it by ear", { computerOnly: true });
    const step = from.issue("Low", { kind: "Subtask", parent });
    const free = from.issue("Write the manual");
    const { reader, builder, lead } = await crew();
    for (const one of [reader, builder]) {
      const next = await one("next");
      expect(ids(next)).toEqual([free]);
      expect(next.says).toContain(computerWords.left(2));
    }
    // Who hands out work sees it, with why it isn't for them.
    const all = (await lead("next")).items;
    expect(all.map(({ id, bars, computerOnly }: Reply) => [id, bars, computerOnly])).toEqual([
      ...[parent, step].map((id) => [id, expect.arrayContaining([{ reason: "computer" }]), true]),
      [free, undefined, undefined],
    ]);
    for (const one of [builder, lead])
      for (const id of [parent, step]) {
        const claimed = await one.writes("claim", { id });
        expect(claimed).toMatchObject({ ok: false, reason: "forbidden", why: says });
      }
    expect(await reader("inspect", { id: "GS-1" })).toMatchObject({
      computerOnly: true,
      levelSays: says,
    });
    const listed = (await builder("list")).items;
    expect(listed.map(({ computerOnly }: Reply) => computerOnly)).toEqual([true, true, undefined]);
    good(await builder.writes("claim", { id: free }));
  });

  test("what an agent already has is in its queue, with answers to it, and the rest isn't", async () => {
    const parent = from.issue("Tune it by ear");
    const step = from.issue("Low", { kind: "Subtask", parent, assignee: agent("Builder") });
    const other = from.issue("High", { kind: "Subtask", parent, assignee: agent("Builder") });
    const { builder, lead } = await crew();
    good(await builder.writes("claim", { id: step }));
    expect(ids(await builder("queue")).sort()).toEqual([step, other].sort());
    const change = { field: "computerOnly", from: false, to: true };
    const note = "It needs a real synth";
    const why = computerWords.given("GS-3", "Builder");
    expect(await lead.writes("groom", { id: parent, change, note })).toMatchObject({ why });
    const fields = { kind: "Subtask", title: "High", parent, assignee: null };
    good(await lead.writes("desktop", { type: "edit", id: other, fields }));
    const marked = good(await lead.writes("groom", { id: parent, change, note }));
    expect(marked.computerOnly).toBe(true);
    expect((await builder("queue")).items).toMatchObject([{ id: step, computerOnly: true }]);
    good(await builder.writes("progress", { id: step, note: "Half of it" }));
    good(await builder.writes("release", { id: step, note: "It needs a real synth" }));
    expect(ids(await builder("queue"))).toEqual([]);
  });

  test("the feed offers it to nobody in the cloud, and says what it is to who plans it", async () => {
    const before = from.issue("Buy the synth");
    const id = from.issue("Tune it by ear", { computerOnly: true, dependencies: [before] });
    const free = from.issue("Write the manual", { dependencies: [before] });
    from.work({ type: "claim", id: before, worker: agent("Desk") }, "d/one", "Desk");
    from.work({ type: "review", id: before, note: "Here", release: true }, "d/one", "Desk");
    const fields = { kind: "Issue", title: "Buy the synth", stage: "Done" };
    from.work({ type: "edit", id: before, fields });
    const { builder, lead } = await crew();
    const ready = async (one: typeof builder) =>
      (await one("feed", { waiting: true })).alerts.map((a: Reply) => [a.id, a.computerOnly]);
    expect(await ready(builder)).toEqual([[free, undefined]]);
    expect((await ready(lead)).sort()).toEqual(
      [
        [id, true],
        [free, undefined],
      ].sort(),
    );
  });

  test("what a review sends back is no longer for the agent in the cloud that did it", async () => {
    from.work({ type: "level", level: "delegated" });
    const parent = from.issue("Tune it by ear");
    const assignee = agent("Builder");
    const step = from.issue("Low", { kind: "Subtask", parent, assignee });
    const { builder, lead } = await crew();
    await lead("queue");
    good(await builder.writes("claim", { id: step }));
    const did = { evidence: "The recording", verification: "Played it", remaining: "Nothing" };
    const sent = good(
      await builder.writes("review", { id: step, note: "Ready", ...did, release: true }),
    );
    const change = { field: "computerOnly", from: false, to: true };
    good(await lead.writes("groom", { id: parent, change, note: "It needs a real synth" }));
    const back = { type: "return", id: step, request: sent.request.id, note: "It hums" };
    good(await lead.writes("desktop", back));
    expect(ids(await builder("queue"))).toEqual([]);
    expect((await builder("feed", { waiting: true })).events).toEqual([]);
    const now = await lead("inspect", { id: step });
    expect([now.stage, now.assignee ?? null]).toEqual(["Doing", null]);
    expect(ids(await lead("list", { who: "nobody" }))).toContain(step);
  });

  test("an answer to its question about marked work reaches an agent in the cloud", async () => {
    const id = from.issue("Tune it by ear", { computerOnly: true });
    const { builder } = await crew();
    const asked = good(
      await builder.writes("decide", { id, question: "Which synth?", default: "Any" }),
    );
    expect(ids(await builder("queue"))).toEqual([]);
    const decision = { id: crypto.randomUUID() };
    const answer = { type: "answer", id, request: asked.request.id, outcome: "answered" };
    const project = server.project(from.id);
    const said = project.change({
      ...{ projectId: from.id, requestId: crypto.randomUUID() },
      ...{
        expectedRevision: project.look()?.revision,
        action: { ...answer, note: "Red", decision },
      },
    });
    expect(said).toMatchObject({ ok: true });
    const queue = (await builder("queue")).items;
    expect(queue).toMatchObject([{ id, computerOnly: true, answered: [{ note: "Red" }] }]);
  });

  test("nobody in the cloud is told to go on with it once a wait is over", async () => {
    const id = from.issue("Tune it by ear", { computerOnly: true });
    const wait = { for: "the long test" };
    from.work({ type: "claim", id, worker: agent("Desk") }, "d/one", "Desk");
    from.work({ type: "release", id, note: "It runs", wait }, "d/one", "Desk");
    const { builder, lead } = await crew();
    for (const one of [builder, lead])
      expect((await one("inspect", { id })).wait.says).toBe(computerWords.wait);
    const { since } = (await builder("inspect", { id })).wait;
    const ended = good(await builder.writes("endWait", { id, since, note: "It passed" }));
    expect(ended.says).toContain("only an agent on the owner's computer can continue it");
    const { says } = (await lead("inspect", { id })).wait;
    expect(says).toContain("Only an agent on the owner's computer can continue this");
    expect(says).not.toContain("claim");
  });

  test("a coordinator in the cloud marks it with why, and can't take that back", async () => {
    const id = from.issue("Tune it by ear");
    const { reader, builder, lead } = await crew();
    const item = () => reader("inspect", { id });
    const [note, on] = ["It needs a real synth", { field: "computerOnly", from: false, to: true }];
    expect(await builder.writes("groom", { id, change: on, note })).toMatchObject({ ok: false });
    // null is no and yes is what it says, so both ways to say what was there count.
    good(await lead.writes("groom", { id: "GS-1", change: { ...on, from: null }, note }));
    expect((await item()).computerOnly).toBe(true);
    for (const to of [false, null]) {
      const off = { field: "computerOnly", from: true, to };
      expect(await lead.writes("groom", { id, change: off, note })).toMatchObject({
        ...{ ok: false, reason: "forbidden", why: computerWords.off },
      });
    }
    const fields = { kind: "Issue", title: "Tune it by ear" };
    const edit = { type: "edit", id, fields: { ...fields, computerOnly: false } };
    expect(await lead.writes("desktop", edit)).toMatchObject({ why: computerWords.off });
    good(await lead.writes("desktop", { ...edit, fields: { ...fields, title: "Tune it" } }));
    expect(await item()).toMatchObject({ computerOnly: true, title: "Tune it" });
    // Nor does it hand it to an agent that only came with a key.
    const assignee = agent("Builder");
    const hand = { ...edit, fields: { ...fields, assignee } };
    expect(await lead.writes("desktop", hand)).toMatchObject({ why: computerWords.to("Builder") });
  });
});
