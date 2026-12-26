import { expect, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { type Hub, talk } from "../apps/runner/hub";
import type { AccessState } from "../packages/contracts/clients";
import { type Alert, alertsOf, firstAlerts } from "../packages/core/alerts";
import { stoppedRows } from "../packages/core/stopWaits";
import type { There } from "../packages/core/trail";
import { at, bench, iso, type Reply, setClock, uuid } from "./timed";

/* Work that has stopped: one alert for each stop, for the agent that coordinates it (B163). */
setClock();
const report = { note: "Done", evidence: "Commit", verification: "Tests", remaining: "None" };
const lead = "Lead/one";
const builder = "Builder/one";
const here = (...names: string[]): There => names.map((name) => ({ name, sessions: ["one"] }));

/** A project that Lead coordinates, unless `coordinator` is another name or null. */
async function desk({
  coordinator = "Lead" as string | null,
  there = here("Lead", "Builder"),
} = {}) {
  const b = await bench(
    ":memory:",
    () => true,
    () => there,
  );
  const { p, ask, write, issue, store } = b;
  const own = (action: object, projectId = p) => write(projectId, action);
  const does = (who: string, operation: string, payload: object) => {
    const reply = ask(p, who, operation, payload);
    if (!reply.ok) throw Error(`${operation}: ${JSON.stringify(reply)}`);
    return reply;
  };
  if (coordinator) own({ type: "level", level: null, coordinator });
  const feed = (who = lead, payload: object = {}, projectId = p) =>
    ask(projectId, who, "feed", payload).alerts as Reply[];
  const stops = (who = lead, projectId = p) =>
    feed(who, {}, projectId).filter((a) => a.kind === "stopped");
  return {
    ...b,
    own,
    feed,
    stops,
    names: (who = lead) => stops(who).map((a) => a.event),
    epic: (title: string, fields: object = {}) =>
      own({ type: "create", fields: { kind: "Epic", title, ...fields } }),
    in: (epic: string, title: string, fields: object = {}) =>
      issue(title, { parent: epic, ...fields }),
    does,
    claim: (id: string, who = builder) => does(who, "claim", { id }),
    says: (id: string) => does(builder, "progress", { id, note: "Half of it is done" }),
    leave: (id: string, who = builder) => does(who, "release", { id, note: "Later" }),
    send: (id: string, who = builder) => does(who, "review", { id, ...report }),
    asks: (id: string) =>
      does(builder, "decide", {
        ...{ id, question: "Which tape?", default: "Slow", blocks: true },
        options: [{ title: "Slow" }, { title: "Fast" }],
      }),
    /** Something an agent suggests, which waits in triage. */
    idea: (parent: string) =>
      write(
        p,
        {
          ...{ type: "create", suggest: true, origin: "idea" },
          fields: { kind: "Issue", title: "Loop it", parent },
        },
        builder,
      ),
    deal: (id: string, event: string, who = lead) => ask(p, who, "acknowledge", { id, event }),
    /** The owner changes fields of an item. */
    edit: (id: string, fields: object) => {
      const { revision: _r, lease: _l, ...item } = b.item(id) as Reply;
      const kept = Object.fromEntries(
        ["kind", "title", "description", "parent", "dependencies", "lane", "stage", "worker"]
          .concat("assignee", "reviewer")
          .map((key) => [key, item[key]]),
      );
      return own({ type: "edit", id, fields: { ...kept, ...fields } });
    },
    begin: (type: string, more: object = {}) => own({ type: "session", action: { type, ...more } }),
    /** When Hub started, or Infinity while agents are paused. */
    up: (since: number) => Object.assign(store, { upSince: () => since }),
  };
}
const revision = ({ get, p }: Awaited<ReturnType<typeof desk>>) => get(p).revision;

test("one alert for each stop, whose name stays, and that goes once work goes on (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const [first, second] = [d.in(epic, "Record"), d.in(epic, "Play")];
  // Nobody has started, however long ago it was planned.
  at(60);
  expect(d.names()).toEqual([]);
  d.claim(first);
  at(70);
  d.says(first);
  const went = revision(d);
  at(99);
  expect(d.names()).toEqual([]);
  // The claim ran out with nobody saying a word.
  at(100);
  expect(d.stops()).toEqual([
    {
      event: `stopped@${went}`,
      kind: "stopped",
      id: epic,
      at: iso(70),
      to: "Lead",
      key: "DE-1",
      title: "Tape machine",
      open: 2,
      waits: [
        { for: "somebody to go on with it", issues: ["DE-2"] },
        { for: "somebody to take it", issues: ["DE-3"] },
      ],
      says: "Nobody has worked on this epic for 30 minutes or more, and 2 issues are still open. See that the work goes on. `waits` says what each issue waits for.",
      delivery: "queued",
    },
  ]);
  // It is the same one however often it is read, until Lead has dealt with it. Reading writes nothing.
  at(500);
  expect(d.names()).toEqual([`stopped@${went}`]);
  expect(d.feed(lead, { mine: true })).toHaveLength(1);
  expect(revision(d)).toBe(went);
  expect(d.deal(epic, `stopped@${went}`)).toMatchObject({ ok: true, state: "waiting" });
  expect(d.names()).toEqual([]);
  expect(d.names("Lead/two")).toEqual([]);
  // Work goes on and stops again: that is another one.
  d.claim(second);
  expect(d.deal(epic, `stopped@${went}`, "Lead/two")).toMatchObject({ state: "settled" });
  d.leave(second);
  const again = revision(d);
  at(529);
  expect(d.names()).toEqual([]);
  at(530);
  expect(d.names()).toEqual([`stopped@${again}`]);
  // Everything is done, and nothing has stopped.
  for (const id of [first, second]) d.edit(id, { stage: "Done" });
  at(900);
  expect(d.names()).toEqual([]);
});

test("it says what each open issue waits for, in a few words, and the rest in a number (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const make = (title: string, fields: object = {}) => d.in(epic, title, fields);
  const [asked, sent, checked, held, free, given] = ["A", "B", "C", "D", "E", "F"].map((t) =>
    make(t),
  ) as [string, string, string, string, string, string];
  make("G", { dependencies: [free] });
  d.idea(epic);
  d.claim(asked);
  d.asks(asked);
  d.own({ type: "ownerCheck", id: sent, on: true });
  for (const id of [sent, checked]) {
    d.claim(id);
    d.send(id);
  }
  d.own({ type: "hold", id: held, reason: "The motor hasn't come yet." });
  d.edit(given, { assignee: { kind: "Agent", name: "Fixer" } });
  at(45);
  const [stop] = d.stops();
  expect(stop?.waits).toEqual([
    { for: "a review by Lead", issues: ["DE-4"] },
    { for: "a hold to end: “The motor hasn't come yet”", issues: ["DE-5"] },
    { for: "somebody to take it", issues: ["DE-6"] },
    { for: "Fixer to start on it", issues: ["DE-7"] },
    { for: "DE-6", issues: ["DE-8"] },
    { for: "a coordinator to decide on it", issues: ["DE-9"] },
  ]);
  expect(stop?.open).toBe(8);
  expect(stop?.says).toMatch(/2 more are in `list`\.$/);
  // The same with many: a few keys, and how many more.
  for (let i = 0; i < 40; i++) make(`More ${i}`);
  const [many] = d.stops();
  expect(many?.open).toBe(48);
  expect(many?.waits).toContainEqual({
    for: "somebody to take them",
    issues: ["DE-6", "DE-10", "DE-11", "DE-12", "DE-13"],
    more: 36,
  });
  expect(JSON.stringify(many).length).toBeLessThan(1400);
});

test("when all that is left waits for the owner it is still a stop, and says so (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const [asked, sent] = [d.in(epic, "Record"), d.in(epic, "Play")];
  d.claim(asked);
  d.asks(asked);
  d.own({ type: "ownerCheck", id: sent, on: true });
  d.claim(sent);
  d.send(sent);
  d.leave(asked);
  at(30);
  expect(d.stops()).toMatchObject([
    {
      waits: [
        { for: "the owner's answer", issues: ["DE-2"] },
        { for: "the owner's review", issues: ["DE-3"] },
      ],
      says: "Nobody has worked on this epic for 30 minutes or more, and 2 issues are still open. All of it waits for the owner, who has it in the Inbox. Go on elsewhere until they answer.",
    },
  ]);
  // Their answer lets the work go on. If nobody takes it up, that is another stop.
  const [was] = d.names();
  const request = d.item(asked)?.heldFor;
  d.own({
    type: "answer",
    id: asked,
    request,
    outcome: "answered",
    choice: 0,
    decision: { id: uuid() },
  });
  expect(d.names()).toEqual([]);
  at(60);
  expect(d.names()).not.toContain(was);
  expect(d.stops()).toMatchObject([
    { waits: [{ for: "somebody to go on with it" }, { for: "the owner's review" }] },
  ]);
});

test("only for the agent that coordinates: another chosen since hears it once too (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  d.claim(id);
  d.leave(id);
  at(30);
  const [event] = d.names() as [string];
  expect(d.names(builder)).toEqual([]);
  // One that it isn't for can't answer it, or it would miss it once it is.
  expect(d.deal(epic, event, builder)).toMatchObject({ state: "settled" });
  d.deal(epic, event);
  d.own({ type: "level", level: null, coordinator: "Builder" });
  expect(d.names()).toEqual([]);
  expect(d.names(builder)).toEqual([event]);
  // Back to the first, who has dealt with it.
  d.own({ type: "level", level: null, coordinator: "Lead" });
  expect(d.names()).toEqual([]);
  // With nobody chosen no agent hears it, and the Inbox of nobody has it.
  d.own({ type: "level", level: null, coordinator: null });
  for (const who of [lead, builder, "Fixer/one"]) expect(d.names(who)).toEqual([]);
  const none = alertsOf(d.get(d.p), new Date(), undefined).filter((a) => a.kind === "stopped");
  expect(none).toMatchObject([{ event, id: epic, to: null }]);
  // The coordinator of the open work session does, whatever that is about.
  d.begin("start", {
    objectives: ["Tape"],
    coordinator: { kind: "Agent", name: "Fixer" },
    timeZone: "UTC",
    length: { type: "minutes", minutes: 60 },
  });
  expect(d.names("Fixer/one")).toEqual([event]);
});

test("none for an epic nobody started, under Later, on hold or in a project that rests (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  d.claim(id);
  d.leave(id);
  const planned = d.epic("Radio");
  const waits = d.in(planned, "Tune");
  // What isn't work begins nothing: a comment, a plan for it, a hold, a question.
  d.own({ type: "comment", id: waits, note: "Soon" });
  d.own({ type: "hold", id: waits, reason: "Parts" });
  at(30);
  const [event] = d.names();
  expect(d.stops()).toMatchObject([{ id: epic }]);
  const gone = (change: () => unknown, back: () => unknown, minutes: number) => {
    const [had] = d.names();
    change();
    at(minutes);
    expect(d.names()).toEqual([]);
    // Once it is back it hasn't stopped until nobody took it up for half an hour again.
    back();
    expect(d.names()).toEqual([]);
    at(minutes + 29);
    expect(d.names()).toEqual([]);
    at(minutes + 30);
    expect(d.stops()).toMatchObject([{ id: epic }]);
    expect(d.names()).not.toContain(had);
  };
  gone(
    () => d.edit(epic, { lane: "Later" }),
    () => d.edit(epic, { lane: "Next" }),
    100,
  );
  gone(
    () => d.own({ type: "hold", id: epic, reason: "Not now" }),
    () => d.own({ type: "unhold", id: epic }),
    200,
  );
  const status = (is: string) =>
    d.store.save({
      ...{ version: 2, requestId: uuid(), id: d.p, expectedRevision: revision(d) },
      fields: { title: "Demo", key: "DE", status: is },
    });
  gone(
    () => status("Paused"),
    () => status("Active"),
    300,
  );
  // All that is open was parked or dropped, so nothing is left to do.
  gone(
    () => {
      d.edit(id, { stage: "To do" });
      d.own({ type: "dismiss", id });
    },
    () => d.in(epic, "Play"),
    400,
  );
  expect(d.names()).not.toContain(event);
});

test("what waits in triage alone is open too, and what was parked isn't (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  d.claim(id);
  const idea = d.idea(epic);
  d.leave(id);
  d.edit(id, { stage: "Done" });
  at(30);
  expect(d.stops()).toMatchObject([
    { id: epic, open: 1, waits: [{ for: "a coordinator to decide on it", issues: ["DE-3"] }] },
  ]);
  d.own({ type: "triage", id: idea, outcome: "park" });
  expect(d.names()).toEqual([]);
});

test("nothing else that changes renames a stop or takes it away (B163)", async () => {
  const d = await desk();
  const [epic, other] = [d.epic("Tape machine"), d.epic("Radio")];
  const [id, free, away] = [d.in(epic, "Record"), d.in(epic, "Play"), d.in(other, "Tune")];
  const asked = d.own({ type: "requirement", fields: { title: "Loud", capability: other } });
  d.claim(id);
  d.leave(id);
  at(40);
  const [event] = d.names() as [string];
  const before = event;
  const changes: [string, () => unknown][] = [
    ["a comment", () => d.own({ type: "comment", id, note: "Look here" })],
    ["another title", () => d.edit(epic, { title: "Tape recorder" })],
    ["another text", () => d.edit(id, { description: "In stereo" })],
    ["a new issue", () => d.in(epic, "Rewind")],
    ["an issue from elsewhere", () => d.edit(away, { parent: epic })],
    ["and back", () => d.edit(away, { parent: other })],
    ["a hold on an issue", () => d.own({ type: "hold", id: free, reason: "Parts" })],
    ["its end", () => d.own({ type: "unhold", id: free })],
    ["an agent named", () => d.edit(free, { assignee: { kind: "Agent", name: "Fixer" } })],
    ["the order", () => d.own({ type: "order", ids: [free] })],
    ["from Now to Next", () => d.edit(epic, { lane: "Next" })],
    ["work on something else", () => d.claim(away)],
    ["another level", () => d.own({ type: "level", level: "delegated" })],
    ["a parked issue", () => d.own({ type: "dismiss", id: free })],
    ["a requirement", () => d.own({ type: "cite", id, add: [asked] })],
  ];
  for (const [what, change] of changes) {
    try {
      change();
    } catch (e) {
      throw Error(`${what}: ${(e as Error).message}`);
    }
    expect([what, d.names()]).toEqual([what, [before]]);
  }
  // Also when what was worked on last is elsewhere by now, while some of it is here.
  const kept = d.in(epic, "Label");
  d.claim(kept);
  d.leave(kept);
  d.claim(id);
  d.leave(id);
  at(80);
  const [now] = d.names();
  expect(now).not.toBe(before);
  d.edit(id, { parent: other });
  expect(d.names()).toContain(now);
  // With nothing in it that anybody worked on, it is an epic that nobody has started.
  d.edit(kept, { parent: other });
  expect(d.stops().map(({ id: about }) => about)).not.toContain(epic);
});

test("an issue that is in an epic by its requirement counts where it was when it was worked on (B163)", async () => {
  const d = await desk();
  const [epic, other] = [d.epic("Tape machine"), d.epic("Radio")];
  const asked = d.own({ type: "requirement", fields: { title: "Loud", capability: epic } });
  const [id, free] = [d.issue("Record"), d.issue("Play")];
  for (const one of [id, free]) d.own({ type: "cite", id: one, add: [asked] });
  const stays = d.in(epic, "Label");
  for (const one of [stays, id]) {
    d.claim(one);
    d.leave(one);
  }
  const went = `stopped@${revision(d)}`;
  at(30);
  expect(d.stops()).toMatchObject([{ id: epic, event: went, open: 3 }]);
  // The owner puts the requirement elsewhere, and with it work that somebody had begun.
  d.own({ type: "requirement", id: asked, fields: { capability: other } });
  const moved = `stopped@${revision(d)}`;
  expect(d.stops()).toMatchObject([{ id: epic, event: went, open: 1 }]);
  at(60);
  // The one that stopped last comes first.
  expect(d.stops()).toMatchObject([
    { id: other, event: moved, open: 2 },
    { id: epic, event: went, open: 1 },
  ]);
});

test("a claim on anything in the epic keeps it going, a silent one is late and no stop (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const inner = d.epic("Motor", { parent: epic });
  const [id, deep] = [d.in(epic, "Record"), d.in(inner, "Spin")];
  d.claim(id);
  const step = d.does(builder, "task", { parent: id, title: "Solder" }).id as string;
  d.leave(id);
  at(20);
  // An agent's own step, by another session.
  d.claim(step, "Builder/two");
  at(49);
  expect(d.names()).toEqual([]);
  at(50);
  expect(d.stops()).toMatchObject([{ id: epic, open: 1 }]);
  // Work in an epic that is part of it goes on in both. Each stops by itself, with what is its own.
  d.claim(deep);
  const went = revision(d);
  at(79);
  expect(d.names()).toEqual([]);
  at(80);
  expect(d.stops()).toMatchObject([
    { id: epic, event: `stopped@${went}`, open: 1 },
    { id: inner, event: `stopped@${went}`, open: 1 },
  ]);
});

test("nobody hears twice of one silent agent: first late, then that the epic stopped (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  const session = d.start(480);
  d.assign(id, session, { minutes: 400, checkpoint: 20 });
  d.claim(id);
  at(25);
  expect(d.feed().map((a) => a.event)).toEqual([`late@${iso(20)}`]);
  at(30);
  expect(d.feed().map((a) => a.kind)).toEqual(["stopped"]);
  // Dealt with, neither comes back. The worker still finds that its report is late.
  d.deal(epic, d.names()[0] as string);
  expect(d.feed()).toEqual([]);
  expect(d.feed(builder, { mine: true })).toMatchObject([{ event: `late@${iso(20)}` }]);
});

test("a day when Hub was closed and a pause raise nothing, and half an hour counts from then (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  d.claim(id);
  const event = `stopped@${revision(d)}`;
  at(60);
  // Paused.
  d.up(Number.POSITIVE_INFINITY);
  expect(d.names()).toEqual([]);
  // Hub started a minute ago, on the next day.
  at(24 * 60);
  d.up(Date.now() - 60_000);
  expect(d.names()).toEqual([]);
  // What was heard before can be dealt with all the same.
  at(24 * 60 + 29);
  expect(d.names()).toEqual([event]);
  d.up(Date.now());
  expect(d.names()).toEqual([]);
  expect(d.deal(epic, event)).toMatchObject({ state: "waiting", acknowledged: { by: "Lead" } });
  at(48 * 60);
  expect(d.names()).toEqual([]);
});

const picked = (items: string[], more: object = {}) => ({
  objectives: ["Tape"],
  coordinator: { kind: "Agent", name: "Fixer" },
  timeZone: "UTC",
  length: { type: "minutes", minutes: 600 },
  package: { level: "delegated", items },
  ...more,
});

test("an epic in a work session is told once, to the one that coordinates that (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  d.claim(id);
  d.leave(id);
  at(30);
  expect(d.names()).toHaveLength(1);
  // The owner picks it up again: whoever coordinates the session gets half an hour as well.
  const session = d.begin("start", picked([epic]));
  const began = revision(d);
  expect([...d.names(), ...d.names("Fixer/one")]).toEqual([]);
  at(60);
  expect(d.names()).toEqual([]);
  expect(d.stops("Fixer/one")).toMatchObject([
    { id: epic, event: `stopped@${began}`, to: "Fixer", key: "DE-1" },
  ]);
  d.begin("pause", { id: session });
  at(120);
  expect(d.names("Fixer/one")).toEqual([]);
  d.begin("resume", { id: session });
  const resumed = revision(d);
  at(149);
  expect(d.names("Fixer/one")).toEqual([]);
  at(150);
  expect(d.names("Fixer/one")).toEqual([`stopped@${resumed}`]);
  // The session is over, and it is Lead's to know.
  d.begin("finish", { id: session });
  expect(d.names("Fixer/one")).toEqual([]);
  expect(d.names()).toEqual([`stopped@${resumed}`]);
});

test("issues picked for a work session stop by themselves, and each is told once (B163)", async () => {
  const d = await desk({ there: here("Lead", "Builder", "Fixer") });
  const epic = d.epic("Tape machine");
  const [first, second] = [d.in(epic, "Record"), d.in(epic, "Play")];
  const [loose, rest] = [d.issue("Label"), d.in(epic, "Rewind")];
  const session = d.begin("start", picked([first, second, loose]));
  at(40);
  // Nobody has started on any of them.
  expect(d.names("Fixer/one")).toEqual([]);
  d.claim(loose);
  d.leave(loose);
  const went = revision(d);
  // Something else in the epic goes on meanwhile, which is none of the session's.
  at(65);
  d.claim(rest);
  at(70);
  expect(d.stops("Fixer/one")).toMatchObject([
    {
      ...{ id: session, event: `stopped@${went}`, key: null, title: null, open: 3 },
      waits: [{ for: "somebody to take them", issues: ["DE-2", "DE-3"] }, { issues: ["DE-4"] }],
      says: "Nobody has worked on the issues picked for this work session for 30 minutes or more, and 3 issues are still open. See that the work goes on. `waits` says what each issue waits for.",
    },
  ]);
  expect(d.names()).toEqual([]);
  expect(d.deal(session, `stopped@${went}`, "Fixer/one")).toMatchObject({ state: "waiting" });
  expect(d.names("Fixer/one")).toEqual([]);
  // Where one agent coordinates both, an issue is told with its epic and not again.
  d.own({ type: "level", level: null, coordinator: "Fixer" });
  d.claim(second);
  d.leave(second);
  at(110);
  expect(d.stops("Fixer/one").map((a) => [a.id, a.open])).toEqual([
    [epic, 3],
    [session, 1],
  ]);
});

test("two projects have their own, and the coordinator of all projects hears both (B163)", async () => {
  const d = await desk({ coordinator: null });
  const { preferences } = d.store;
  d.store.preferences = () => ({
    ...preferences.call(d.store),
    review: { level: "delegated", coordinator: "Lead" },
  });
  const other = d.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Radio", key: "RA" },
  }).id;
  for (const projectId of [d.p, other]) {
    const make = (fields: object) => d.write(projectId, { type: "create", fields });
    const parent = make({ kind: "Epic", title: "Sound" });
    const id = make({ kind: "Issue", title: "Louder", parent });
    d.ask(projectId, builder, "claim", { id });
  }
  at(30);
  expect(d.stops(lead, d.p)).toMatchObject([{ key: "DE-1", waits: [{ issues: ["DE-2"] }] }]);
  expect(d.stops(lead, other)).toMatchObject([{ key: "RA-1", waits: [{ issues: ["RA-2"] }] }]);
  // One has a coordinator of its own by now.
  d.own({ type: "level", level: null, coordinator: "Fixer" }, other);
  expect(d.stops(lead, other)).toEqual([]);
  expect(d.stops("Fixer/one", other)).toHaveLength(1);
});

/** Hub as the desktop runs it on the clock of the test, with Lead connected. */
async function running(d: Awaited<ReturnType<typeof desk>>) {
  const sessions = new Sessions(d.store as never, async () => ({}), Date.now);
  const { id } = await sessions.open({ type: "session", name: "Lead" } as never);
  const call = (operation: string, payload: object = {}, tools = 30) =>
    (sessions as unknown as { route(...a: unknown[]): Promise<Reply> }).route(
      { id, name: "Lead", started: Date.now() },
      {
        ...{ schemaVersion: 1, requestId: uuid(), operation, session: "one" },
        payload: { projectId: d.p, ...payload },
        client: { version: "0.19.0", tools },
      },
      () => {},
    );
  return {
    sessions,
    call,
    stops: async () =>
      ((await call("feed")).alerts as Reply[])
        .filter((a) => a.kind === "stopped")
        .map((a) => a.event),
    /** Hub looks at the clock each minute until then. */
    until: (minutes: number) => {
      while (Date.now() < Date.parse(iso(minutes))) {
        at((Date.now() - Date.parse(iso(0))) / 60_000 + 1);
        sessions.tick();
      }
    },
  };
}

test("half an hour counts from Hub's start, from the end of a pause and from when the computer woke (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  d.claim(id);
  const event = `stopped@${revision(d)}`;
  at(24 * 60);
  const hub = await running(d);
  const up = () => (hub.sessions.status() as AccessState).upSince;
  const day = 24 * 60;
  expect(up()).toBe(Date.now());
  hub.until(day + 29);
  expect(await hub.stops()).toEqual([]);
  hub.until(day + 30);
  expect(await hub.stops()).toEqual([event]);
  // Agents are paused, and get their half an hour once they may go on.
  hub.sessions.pause(true);
  expect(await hub.stops()).toEqual([]);
  expect(up()).toBeUndefined();
  hub.until(day + 90);
  hub.sessions.pause(false);
  expect(await hub.stops()).toEqual([]);
  hub.until(day + 119);
  expect(await hub.stops()).toEqual([]);
  hub.until(day + 120);
  expect(await hub.stops()).toEqual([event]);
  // The computer slept for the night.
  at(2 * day);
  expect(await hub.stops()).toEqual([]);
  hub.until(2 * day + 30);
  expect(await hub.stops()).toEqual([event]);
  // A clock that was set back takes nothing away for long.
  at(day);
  expect(await hub.stops()).toEqual([]);
  hub.until(day + 30);
  expect(await hub.stops()).toEqual([event]);
  hub.sessions.close();
});

test("a connector from before gets it in its feed and can deal with it (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  d.claim(d.in(epic, "Record"));
  const hub = await running(d);
  hub.until(30);
  for (const tools of [13, 28, 29]) {
    const reply = await hub.call("feed", { waiting: true }, tools);
    expect(reply).toMatchObject({ ok: true, outdated: true, alerts: [{ kind: "stopped" }] });
  }
  const [event] = await hub.stops();
  const dealt = await hub.call("acknowledge", { id: "DE-1", event }, 28);
  expect(dealt).toMatchObject({ ok: true, state: "waiting", acknowledged: { by: "Lead" } });
  expect((await hub.call("feed", {}, 28)).alerts).toEqual([]);
  hub.sessions.close();
});

test("without a coordinator that is there the owner reads it on Agents, in their words (B163)", async () => {
  const d = await desk({ coordinator: null });
  const epic = d.epic("Tape machine");
  const [asked, held, free] = [d.in(epic, "Record"), d.in(epic, "Play"), d.in(epic, "Rewind")];
  const mine = d.in(epic, "Label", { assignee: { kind: "Human", name: "Owner" } });
  d.claim(asked);
  d.asks(asked);
  d.leave(asked);
  d.own({ type: "hold", id: held, reason: "Parts." });
  at(30);
  const rows = (there: There | undefined, more: object = {}) =>
    stoppedRows([d.get(d.p)], {
      ...{ review: undefined, now: Date.now(), there, inactive: new Map(), up: 0 },
      ...more,
    });
  expect(rows(here("Lead"))).toMatchObject([
    {
      ...{ key: "DE-1", since: Date.parse(iso(0)), item: { id: epic } },
      groups: [
        { one: "your answer", issues: ["DE-2"] },
        { one: "a hold to end: “Parts”", issues: ["DE-3"] },
        { one: "somebody to take it", issues: ["DE-4"] },
      ],
      more: 1,
    },
  ]);
  expect(rows(here("Lead"))[0]).not.toHaveProperty("away");
  expect(rows([], { up: Date.now() })).toEqual([]);
  for (const id of [asked, held]) d.own({ type: "unhold", id });
  for (const id of [asked, held, free]) d.edit(id, { stage: "Done" });
  at(60);
  const [last] = rows([]);
  expect(last?.groups).toMatchObject([{ one: "you, since you have it", issues: ["DE-5"] }]);
  expect(last?.groups[0]).not.toHaveProperty("name");
  expect(d.item(mine)?.stage).toBe("To do");
  // Once one is chosen it is that agent's, unless Hub doesn't hear from it.
  d.own({ type: "level", level: null, coordinator: "Lead" });
  expect(rows(here("Lead"))).toEqual([]);
  expect(rows(undefined)).toEqual([]);
  expect(rows([])).toMatchObject([
    { away: { name: "Lead", says: "Lead coordinates this, but it isn't connected." } },
  ]);
});

test("an epic that was only moved itself hasn't begun, and moving it later is no work (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  for (const stage of ["Doing", "To do", "Doing"]) d.edit(epic, { stage });
  at(60);
  expect(d.names()).toEqual([]);
  d.claim(id);
  d.leave(id);
  at(90);
  const [event] = d.names();
  expect(event).toBeDefined();
  d.edit(epic, { stage: "Review" });
  expect(d.names()).toEqual([event]);
  // One that was done and is open again hasn't stopped until nobody took it up for a while.
  d.edit(id, { stage: "Done" });
  d.edit(epic, { stage: "Done" });
  d.in(epic, "Play");
  at(200);
  d.edit(epic, { stage: "To do" });
  expect(d.names()).toEqual([]);
  at(230);
  expect(d.names()).toHaveLength(1);
});

test("what was handed over waits for whoever has it now, and for the owner in the Inbox (B163)", async () => {
  const d = await desk();
  const give = (id: string, recipient: string, kind: string) => {
    d.claim(id);
    d.does(builder, "handoff", { id, recipient, kind, note: "Yours" });
  };
  const epic = d.epic("Tape machine");
  const id = d.in(epic, "Record");
  give(id, "Owner", "Human");
  at(30);
  expect(d.stops()).toMatchObject([
    {
      waits: [{ for: "the owner, who has it", issues: ["DE-2"] }],
      says: expect.stringMatching(/All of it waits for the owner, who has it in the Inbox\./),
    },
  ]);
  give(d.in(epic, "Play"), "Fixer", "Agent");
  give(d.in(epic, "Rewind"), "Sam", "Human");
  at(60);
  const [stop] = d.stops();
  expect(stop?.waits).toEqual([
    { for: "Fixer to start on it", issues: ["DE-3"] },
    { for: "Sam, who has it", issues: ["DE-4"] },
    { for: "the owner, who has it", issues: ["DE-2"] },
  ]);
  expect(stop?.says).toContain("See that the work goes on.");
  // What the owner took themselves isn't in their Inbox.
  for (const key of ["Play", "Rewind"]) {
    const one = d.get(d.p).history.flatMap(({ work: w }) => (w && "item" in w ? [w.item] : []));
    d.edit(one.find(({ title }) => title === key)?.id ?? "", { stage: "Done" });
  }
  d.edit(id, { stage: "Doing", worker: { kind: "Human", name: "Owner" } });
  at(90);
  expect(d.stops()).toMatchObject([{ waits: [{ for: "the owner, who has it" }] }]);
  expect(d.stops()[0]?.says).toContain("See that the work goes on.");
});

test("no number of other alerts hides that work has stopped, nor the other way round (B163)", async () => {
  const d = await desk();
  const kinds = (payload: object = {}) => {
    const all = d.feed(lead, payload).map(({ kind }) => kind as string);
    return ["late", "stopped", "ready"].map((kind) => all.filter((one) => one === kind).length);
  };
  const stopped = (title: string) => {
    const epic = d.epic(title);
    const id = d.in(epic, `Part of ${title}`);
    d.claim(id);
    d.leave(id);
    return epic;
  };
  const session = d.start(480);
  const first = stopped("Tape machine");
  const planned = d.epic("Radio");
  for (let i = 0; i < 26; i++) {
    const id = d.in(planned, `Tune ${i}`);
    d.own({ type: "hold", id, reason: "Parts" });
    d.own({ type: "unhold", id });
  }
  at(30);
  expect(kinds()).toEqual([0, 1, 24]);
  expect(d.feed()[0]).toMatchObject({ kind: "stopped", id: first });
  // As at the first read of an old project: what stopped last is there, and so is what can start.
  for (let i = 0; i < 30; i++) stopped(`Old ${i}`);
  at(60);
  const last = stopped("Today");
  at(90);
  expect(kinds()).toEqual([0, 13, 12]);
  expect(d.feed()[0]).toMatchObject({ kind: "stopped", id: last });
  expect(d.ask(d.p, lead, "feed", {}).moreAlerts).toBe(true);
  // What is urgent comes first, all of it, and the others share the rest.
  for (let i = 0; i < 20; i++) {
    const id = d.issue(`Timed ${i}`);
    d.assign(id, session, { minutes: 380, checkpoint: 20 });
    d.claim(id);
  }
  at(115);
  expect(d.feed().map(({ kind }) => kind as string)).toEqual([
    ...Array(20).fill("late"),
    ...Array(3).fill("stopped"),
    ...Array(2).fill("ready"),
  ]);
});

test("nothing urgent is left out for a stop or for work that can start (B163)", () => {
  const first = (...counts: [Alert["kind"], number][]) => {
    const rows = counts.flatMap(([kind, n]) =>
      Array.from({ length: n }, () => ({ a: { kind } as Alert })),
    );
    const got = firstAlerts(rows, 25).map(({ a }) => a.kind);
    return counts.map(([kind]) => got.filter((one) => one === kind).length);
  };
  expect(first(["cutoff", 17], ["deadline", 1], ["stopped", 7], ["ready", 5])).toEqual([
    17, 1, 4, 3,
  ]);
  // Only one place each is kept for the others, when there are any.
  expect(first(["late", 30], ["stopped", 7], ["ready", 5])).toEqual([23, 1, 1]);
  expect(first(["late", 30], ["stopped", 7])).toEqual([24, 1]);
  expect(first(["late", 30])).toEqual([25]);
  // What one doesn't need goes to the other.
  expect(first(["late", 10], ["stopped", 2], ["ready", 40])).toEqual([10, 2, 13]);
  expect(first(["late", 10], ["stopped", 40], ["ready", 2])).toEqual([10, 13, 2]);
  expect(first(["late", 3], ["stopped", 2], ["ready", 1])).toEqual([3, 2, 1]);
});

for (const to of ["Fixer", "Builder"])
  test(`assigned anew to ${to} after its stop, the work is late once no report comes (B163)`, async () => {
    const d = await desk({ there: here("Lead", "Builder", "Fixer") });
    const epic = d.epic("Tape machine");
    const id = d.in(epic, "Record");
    const session = d.start(480);
    const terms = { minutes: 400, checkpoint: 20 };
    d.assign(id, session, terms);
    d.claim(id);
    const events = () => d.feed().map((a) => a.event);
    // The coordinator deals with the late report, and later with the stop.
    at(25);
    expect(events()).toEqual([`late@${iso(20)}`]);
    d.deal(id, `late@${iso(20)}`);
    at(35);
    d.deal(epic, d.names()[0] as string);
    at(40);
    d.assign(id, session, terms, { to, was: 400 });
    // What the stop told isn't told again for that, and nobody owes a report yet.
    expect(events()).toEqual([]);
    at(59);
    expect(events()).toEqual([]);
    // Nobody has taken it up. That comes once, under a name of its own.
    at(60);
    expect(d.feed()).toMatchObject([{ event: `late@${iso(60)}`, to }]);
    d.deal(id, `late@${iso(60)}`);
    expect(events()).toEqual([]);
  });

test("a late report that a stop told of doesn't come back, however often Hub starts (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  const [id, other] = [d.in(epic, "Record"), d.in(epic, "Play")];
  const session = d.start(480);
  d.assign(id, session, { minutes: 400, checkpoint: 20 });
  d.claim(id);
  const hub = await running(d);
  const all = async () => ((await hub.call("feed")).alerts as Reply[]).map((a) => a.event);
  hub.until(45);
  const [event] = await all();
  expect(await all()).toEqual([expect.stringMatching(/^stopped@/)]);
  await hub.call("acknowledge", { id: epic, event });
  expect(await all()).toEqual([]);
  // A pause, a night, and another start of Hub.
  hub.sessions.pause(true);
  expect(await all()).toEqual([]);
  hub.sessions.pause(false);
  expect(await all()).toEqual([]);
  hub.until(80);
  at(200);
  expect(await all()).toEqual([]);
  hub.sessions.close();
  const again = await running(d);
  expect((await again.call("feed")).alerts).toEqual([]);
  // Nor once somebody works on something else in there.
  d.claim(other);
  expect((await again.call("feed")).alerts).toEqual([]);
  // Work on it goes on, and the next report is late.
  d.claim(id);
  at(225);
  expect((await again.call("feed")).alerts).toMatchObject([{ kind: "late", id }]);
  again.sessions.close();
  // Before anybody heard of a stop, the late report is there right after Hub starts.
  at(260);
  d.up(Date.now());
  expect(d.feed().map((a) => a.kind)).toEqual(["late"]);
});

test("a late report on an issue that came into the epic after its stop is told (B163)", async () => {
  const d = await desk();
  const [epic, other] = [d.epic("Tape machine"), d.epic("Radio")];
  const [part, id] = [d.in(epic, "Record"), d.in(other, "Tune")];
  const session = d.start(480);
  d.assign(id, session, { minutes: 400, checkpoint: 50 });
  d.claim(id);
  d.claim(part);
  d.leave(part);
  at(35);
  const stop = d.stops().find((one) => one.id === epic);
  d.deal(epic, stop?.event as string);
  d.edit(id, { parent: epic });
  d.claim(part);
  at(60);
  expect(d.feed().map((a) => [a.kind, a.id])).toEqual([["late", id]]);
});

test("what an agent heard with the epic it doesn't hear again with the work session (B163)", async () => {
  const d = await desk({ coordinator: "Fixer", there: here("Lead", "Builder", "Fixer") });
  const fixer = "Fixer/one";
  const [epic, alone] = [d.epic("Tape machine"), d.epic("Radio")];
  const [picked, other, elsewhere] = [
    d.in(epic, "Record"),
    d.in(epic, "Play"),
    d.in(alone, "Tune"),
  ];
  d.begin("start", {
    objectives: ["Tape"],
    coordinator: { kind: "Agent", name: "Fixer" },
    timeZone: "UTC",
    length: { type: "minutes", minutes: 600 },
    package: { level: "delegated", items: [picked, elsewhere] },
  });
  d.claim(picked);
  d.leave(picked);
  at(30);
  // The epic tells of one, and the session of what nobody has started elsewhere.
  const [told, rest] = d.stops(fixer);
  expect([told, rest]).toMatchObject([
    { id: epic, open: 2 },
    { open: 1, key: null },
  ]);
  d.deal(epic, told?.event as string, fixer);
  expect(d.stops(fixer)).toEqual([rest]);
  // Somebody goes on with another issue of the epic, and nobody with those of the session.
  d.claim(other);
  expect(d.stops(fixer)).toEqual([rest]);
  d.deal(rest?.id as string, rest?.event as string, fixer);
  expect(d.stops(fixer)).toEqual([]);
  d.claim(picked);
  d.leave(picked);
  at(45);
  d.says(other);
  at(60);
  expect(d.stops(fixer)).toMatchObject([{ key: null, open: 2 }]);
});

test("the runner starts no coordinator for it (B163)", async () => {
  const d = await desk();
  const epic = d.epic("Tape machine");
  d.claim(d.in(epic, "Record"));
  const hub = await running(d);
  hub.until(30);
  expect(await hub.stops()).toHaveLength(1);
  // What it could do something about is a reason by itself, such as a check it is asked for.
  const runner = talk({ ask: (_who, operation, payload) => hub.call(operation, payload) } as Hub);
  const waits = async () => (await runner.waiting({ grantFile: "" }, d.p)).waits;
  expect(await waits()).toBe(false);
  hub.sessions.close();
});
