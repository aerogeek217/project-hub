import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { rememberedApps } from "../apps/desktop/remembered";
import { workflowStore } from "../apps/desktop/workflow";
import { runnerClient } from "../packages/contracts/clients";
import { entriesOn, entrySaid, workSaid } from "../packages/core/activity";
import { failAction } from "../packages/core/answers";
import { foundBugs } from "../packages/core/checks";
import { finishedIssues, namedCommits } from "../packages/core/commitNames";
import { noneWanted } from "../packages/core/detailsPage";
import { readDiscussion } from "../packages/core/discussions";
import { agentsWrote } from "../packages/core/issueTalk";
import { narrowed } from "../packages/core/listing";
import { unmerged } from "../packages/core/merged";
import { openOn, type Request } from "../packages/core/requests";
import { checkWords, requirementRows } from "../packages/core/requirementPage";
import { requirements } from "../packages/core/requirements";
import { requirementList } from "../packages/core/requirementTools";
import { decidedWords } from "../packages/core/triagePage";
import { undoWords } from "../packages/core/undo";
import { wayBack } from "../packages/core/undoDesk";
import { workspace } from "../packages/core/work";
import { bench as needs } from "./fixtures/requirements";
import { at, bench, iso, type Reply, refusal, setClock, uuid } from "./timed";

/*
 * What goes on around an answer of the owner's and the undo of it (B166): what ends Undo, what an
 * undone answer leaves behind, and what agents hear, also when Hub was started again in between.
 * Synthetic projects in memory or in temporary folders only.
 */
setClock();
type Bench = Awaited<ReturnType<typeof bench>>;
const note = { note: "Ready", evidence: "Photo", verification: "Held", remaining: "None" };
/** Work with a step that Builder finished and handed in, which nobody has answered. */
async function finished() {
  const b = await bench();
  const id = b.issue("Pump housing", { resources: ["src/pump"] });
  const step = b.write(b.p, {
    type: "create",
    fields: { kind: "Subtask", title: "Sand it", parent: id },
  });
  at(1);
  b.ask(b.p, "Builder/one", "claim", { id });
  b.ask(b.p, "Builder/one", "review", { id, ...note, release: true });
  at(2);
  return { ...b, id, step };
}
/** The owner answers the open check, and it is the last thing that happened. */
function give(b: Bench, id: string, type: "close" | "return") {
  const [r] = openOn(b.get(b.p), id);
  b.write(b.p, { type, id, ...(r ? { request: r.id } : {}), note: "It leaks" });
  return b.get(b.p).revision;
}
const topicsOf = (b: Bench) => b.store.discussions(b.p).map((entries) => readDiscussion(entries));
const undo = (b: Bench, event: number) => refusal(() => b.write(b.p, { type: "undo", event }))?.why;

test("a bug that an undone answer had filed doesn't end the Undo of an earlier one", () => {
  const b = needs();
  const need = b.propose({ title: "Holds the pitch" });
  const id = b.act({ type: "create", fields: { kind: "Issue", title: "Tune it" } } as never);
  b.cite(id, [need]);
  b.deliver(id);
  b.settle(need, "accept");
  const approval = b.state.p.revision;
  const [check] = openOn(b.state.p, id) as [Request];
  const bug = uuid();
  b.act(failAction(check, "The needle sticks", { id: bug, title: "Needle sticks" }) as never);
  expect(wayBack(b.state.p, approval)).toMatchObject({ ended: { owner: true } });
  b.act({ type: "undo", event: b.state.p.revision } as never);
  expect(wayBack(b.state.p, approval)).toEqual({ undo: true });
  // Nothing lists it as something that someone decided against.
  const [again] = openOn(b.state.p, id) as [Request];
  expect(foundBugs(b.state.p, again)).toMatchObject({ open: [], stays: [] });
  const here = {
    me: "Builder",
    find: () => undefined,
    ready: () => new Set<string>(),
    now: b.state.now,
  };
  const found = narrowed(b.state.p, {}, here);
  expect("rows" in found && found.rows.map(({ item }) => item.id)).toEqual([id]);
});

test("a search finds nothing of an undone answer, and nothing that it had made", async () => {
  const b = await finished();
  const asked = b.issue("Pick a seal");
  const { requestId: request } = b.ask(b.p, "Builder/one", "decide", {
    ...{ id: asked, question: "Which seal?", why: "Both fit" },
    ...{ options: [{ title: "Cork" }, { title: "Rubber" }], default: "Cork" },
  });
  const idea = b.write(b.p, {
    ...{ type: "create", fields: { kind: "Issue", title: "Glow in the dark" } },
    ...{ suggest: true, origin: "idea" },
  });
  const [check] = openOn(b.get(b.p), b.id) as [Request];
  const bug = uuid();
  const decision = { id: uuid() };
  const answers: [action: object, words: string[], titles?: string[]][] = [
    [{ type: "return", id: b.id, request: check.id, note: "It whistles" }, ["whistles"]],
    // The bug has the owner's words in it.
    [
      failAction(check, "It gurgles at night", { id: bug, title: "Pump burps" }),
      ["gurgles"],
      ["burps"],
    ],
    [
      {
        ...{ type: "answer", id: asked, request, outcome: "answered", choice: 1, decision },
        note: "Rubber survives frost",
      },
      ["frost"],
    ],
    [
      {
        ...{ type: "requirement", from: { type: "item", id: idea } },
        fields: { title: "It shimmers", statement: "Glimmer all night" },
      },
      ["glimmer"],
      ["shimmers"],
    ],
  ];
  const find = (words: string, access: object = {}) =>
    b.ask(b.p, "Lead/one", "search", { words }, access) as Reply;
  const accesses = [{ write: false, full: false }, { full: false }, {}];
  /** How many of three kinds of access find it: one that only reads, one that works, and full access. */
  const finders = (words: string) => accesses.filter((one) => find(words, one).count > 0).length;
  for (const [action, words, titles = []] of answers) {
    expect([...words, ...titles].map(finders)).toEqual([
      ...words.map(() => 0),
      ...titles.map(() => 0),
    ]);
    b.write(b.p, action);
    expect([...words, ...titles].map(finders)).toEqual([
      ...words.map(() => 2),
      ...titles.map(() => 3),
    ]);
    b.write(b.p, { type: "undo", event: b.get(b.p).revision });
    for (const word of [...words, ...titles])
      for (const access of accesses) {
        const reply = find(word, access);
        expect(reply, word).toMatchObject({ ok: true, count: 0 });
        expect(JSON.stringify({ ...reply, takenBack: [] }).toLowerCase(), word).not.toContain(word);
      }
  }
  // The question waits again, without the answer it had.
  expect(find("seal").results).toContainEqual(
    expect.objectContaining({ request, kind: "Question", status: "open" }),
  );
  // What someone else wrote about the bug is theirs, and found by itself.
  const body = "A burp like that comes from the valve";
  const action = { type: "start", kind: "question", subject: "The valve", body, item: bug };
  expect(b.ask(b.p, "Builder/one", "discuss", { action }).ok).toBe(true);
  expect(find("burp").results).toMatchObject([{ kind: "Discussion" }]);
});

test.each(["close", "return"] as const)(
  "after the Undo of a %s, what is said of its commit is what was said before",
  async (type) => {
    const b = await finished();
    const commit = "1a2b3c4";
    const id = b.issue("Tube");
    b.ask(b.p, "Builder/one", "claim", { id });
    at(4);
    b.ask(b.p, "Builder/one", "review", { id, ...note, candidate: commit });
    const said = () => {
      const p = b.get(b.p);
      const rows = [{ item: id, commit, main: "no" as const, waits: true as const }];
      const listed = unmerged(p, { rows, looked: 1, finished: 1, more: 0 }, 0).items;
      return { named: namedCommits(p), finished: finishedIssues(p).length, listed };
    };
    const before = said();
    expect(before).toMatchObject({
      named: [{ item: id, commit, began: Date.parse(iso(2)), waits: true }],
      ...{ finished: 2, listed: [{ stage: "Review" }] },
    });
    at(10);
    const event = give(b, id, type);
    expect(said()).not.toEqual(before);
    at(11);
    b.write(b.p, { type: "undo", event });
    expect(said()).toEqual(before);
  },
);

test.each([
  ["Bring back that is taken back too", { type: "accept" }, true],
  ["a comment", { type: "comment", note: "Hm" }, false],
  ["a hold", { type: "hold", reason: "Not now" }, false],
  ["the owner's own check", { type: "ownerCheck", on: true }, false],
])("%s makes nothing decided of what an undone answer had made", async (_name, action, undone) => {
  const b = await finished();
  const [check] = openOn(b.get(b.p), b.id) as [Request];
  const bug = uuid();
  const text = "It gurgles at night";
  const event = () => b.get(b.p).revision;
  b.write(b.p, failAction(check, text, { id: bug, title: "Pump burps" }));
  b.write(b.p, { type: "undo", event: event() });
  const find = () => b.ask(b.p, "Lead/one", "search", { words: "burps" }).count;
  const seen = () => {
    const p = b.get(b.p);
    const keys = b.ask(b.p, "Lead/one", "list").items.map(({ key }: Reply) => key);
    const { open, stays } = foundBugs(p, openOn(p, b.id)[0] as Request);
    return { found: find(), keys, bugs: [open.length, stays.length] };
  };
  const before = seen();
  expect(before).toMatchObject({ found: 0, bugs: [0, 0] });
  b.write(b.p, { ...action, id: bug });
  if (undone) {
    // While it is back, it is there like anything else.
    expect(seen()).toMatchObject({ found: 1, bugs: [1, 0] });
    b.write(b.p, { type: "undo", event: event() });
    expect(b.ask(b.p, "Lead/one", "feed", { after: event() - 1 }).events).toMatchObject([
      { says: expect.stringMatching(/so it's dropped again\.$/) },
    ]);
  }
  expect(seen()).toEqual(before);
});

test("a requirement that was brought back stays put away when that is taken back", () => {
  const b = needs();
  const need = b.act({ type: "requirement", fields: { title: "It shimmers" } } as never);
  const count = () => requirementList(b.state.p, 0).total;
  const undoLast = () => b.act({ type: "undo", event: b.state.p.revision } as never);
  undoLast();
  b.act({ type: "requirement", id: need, state: "accepted" } as never);
  expect(count()).toBe(1);
  undoLast();
  expect(count()).toBe(0);
  expect(noneWanted(b.state.p)).toBe("none yet");
});

test("what went with its answer says so, and not that the owner decided against it", async () => {
  const b = await bench();
  const undoLast = () => b.write(b.p, { type: "undo", event: b.get(b.p).revision });
  const make = (title: string, more: object = {}) => {
    const id = b.write(b.p, { type: "create", fields: { kind: "Issue", title }, ...more });
    undoLast();
    return id;
  };
  const [idea, issue] = [make("Glow", { suggest: "park", origin: "idea" }), make("Paint it")];
  const need = b.write(b.p, { type: "requirement", fields: { title: "It shimmers" } });
  undoLast();
  const p = b.get(b.p);
  const why = "You undid the answer that added this.";
  expect(decidedWords(p, idea)?.words).toBe(why);
  const view = requirements(p).get(need);
  expect(view && checkWords(p, view, () => "")).toEqual([why]);
  // Activity says what happened, and once.
  const said = (id: string) =>
    entriesOn(p, id).map((one) => ("back" in one ? "back" : entrySaid(one, () => "").text));
  expect(said(idea)).toEqual(["You suggested this", "back"]);
  expect(said(issue)).toEqual(["You added this", "back"]);
  const { items } = workspace(p);
  expect(p.history.slice(-3).map((one) => workSaid(one, items, p))).toEqual([
    "You wrote the requirement “It shimmers”",
    "You removed “It shimmers” along with the answer it came from",
    "You undid this: you added “It shimmers”",
  ]);
});

test("a requirement that went with its answer is in no list and no count", () => {
  const b = needs();
  const idea = b.act({
    ...{ type: "create", fields: { kind: "Issue", title: "Glow in the dark" } },
    ...{ suggest: true, origin: "idea" },
  } as never);
  const from = { type: "item", id: idea };
  b.act({ type: "requirement", from, fields: { title: "It glows" } } as never);
  expect(requirementList(b.state.p, 0).total).toBe(1);
  b.act({ type: "undo", event: b.state.p.revision } as never);
  expect(requirementList(b.state.p, 0).total).toBe(0);
  expect(noneWanted(b.state.p)).toBe("none yet");
  expect(requirementRows(b.state.p, []).flatMap(({ folded }) => folded)).toEqual([]);
});

test("an agent that takes the files an answer had freed ends Undo, and the words name them", async () => {
  const b = await finished();
  const other = b.issue("Drain");
  b.ask(b.p, "Tester/one", "claim", { id: other });
  const take = (resources: string[]) =>
    refusal(() => b.write(b.p, { type: "writes", id: other, resources }, "Tester/one"));
  expect(take(["src/pump"])).toMatchObject({ reason: "reserved" });
  const event = give(b, b.id, "close");
  at(3);
  // Others are nothing to it.
  expect(take(["src/drain"])).toBeNull();
  expect(wayBack(b.get(b.p), event)).toEqual({ undo: true });
  expect(take(["src/drain", "src/pump"])).toBeNull();
  expect(undo(b, event)).toBe("Tester has started using the same files for DE-3 since.");
});

test.each([
  ["a message at the same moment", 2, false],
  ["a message later", 4, false],
  ["a message on a step under it", 4, true],
])("%s ends Undo", async (_name, when, under) => {
  const b = await finished();
  const event = give(b, b.id, "return");
  at(when);
  const text = "It doesn't leak here";
  const start = { type: "start", kind: "question", subject: "Leak", body: text };
  const topic = { action: { ...start, item: under ? b.step : b.id } };
  expect(b.ask(b.p, "Builder/one", "discuss", topic).ok).toBe(true);
  at(5);
  expect(undo(b, event)).toMatch(
    under ? /^Builder has written about DE-2 since, which is part of DE-1\.$/ : /has written about/,
  );
});

test("an agent that settles a topic about it ends Undo, and one that settles another doesn't", async () => {
  const b = await finished();
  const start = { type: "start", kind: "question", subject: "Leak", body: "Which seal?" };
  const other = b.issue("Drain");
  const [here, there] = [b.id, other].map((item) =>
    b.ask(b.p, "Builder/one", "discuss", { action: { ...start, item } }),
  ) as [Reply, Reply];
  at(3);
  const event = give(b, b.id, "return");
  at(4);
  const settle = { type: "resolve", text: "Cork", rationale: "It's in the drawing", seen: 1 };
  const close = ({ discussion }: Reply) =>
    b.ask(b.p, "Builder/one", "discuss", { discussion, action: settle });
  expect(close(there).ok).toBe(true);
  const wrote = () => agentsWrote(b.get(b.p), topicsOf(b));
  expect(wayBack(b.get(b.p), event, b.id, { wrote: wrote() })).toEqual({ undo: true });
  expect(close(here).ok).toBe(true);
  expect(undo(b, event)).toBe("Builder has closed a topic about DE-1 since.");
});

test("what an agent has dealt with waits again when that was over only by an undone answer", async () => {
  const b = await finished();
  const lead = (operation: string, payload: object) => b.ask(b.p, "Lead/one", operation, payload);
  const waits = () => lead("feed", { waiting: true }).events.map((e: Reply) => e.event) as number[];
  const [check] = waits();
  const event = give(b, b.id, "close");
  const done = { id: b.id, event: check };
  expect(lead("acknowledge", done)).toMatchObject({ ok: true });
  expect(waits()).toEqual([]);
  at(3);
  expect(undo(b, event)).toBeUndefined();
  expect(waits()).toEqual([check]);
  // Dealt with again it counts, and the second time writes nothing new.
  at(4);
  const again = lead("acknowledge", done);
  expect(again).toMatchObject({ ok: true });
  expect(waits()).toEqual([]);
  at(5);
  expect(lead("acknowledge", done).at).toBe(again.at);
});

test("a window that knows the priority is gone has no Undo, and says why", async () => {
  const b = await bench();
  const id = b.issue("Drain", { priority: "Low" });
  b.write(b.p, { type: "triage", id, outcome: "park" });
  b.write(b.p, { type: "triage", id, outcome: "accept", priority: "High" });
  const { revision } = b.get(b.p);
  const some = ["High", "Normal"].map((one) => ({ id: one }));
  const priorities = [...some, { id: "Low" }];
  expect(wayBack(b.get(b.p), revision, id, { priorities })).toEqual({ undo: true });
  expect(wayBack(b.get(b.p), revision, id, { priorities: some })).toMatchObject({
    ended: { text: undoWords.priority },
  });
});

const back = (words: string) => `The owner took back that they ${words}`;
test("the feed says how it was right after the Undo for good, and an agent hears what counts now", async () => {
  for (const [first, second, heard] of [
    ["return", "return", `${back("sent DE-1 back")}, then sent it back again.`],
    ["close", "return", `${back("approved DE-1")}, then sent it back.`],
    ["return", "close", `${back("sent DE-1 back")}, then approved it.`],
  ] as const) {
    const b = await finished();
    const event = give(b, b.id, first);
    b.ask(b.p, "Builder/one", "inspect", { id: b.id });
    at(3);
    b.write(b.p, { type: "undo", event });
    const row = () =>
      b.ask(b.p, "Lead/one", "feed", { after: 0 }).events.find((e: Reply) => e.undid === event)
        .says;
    const was = row();
    expect(was).toBe(
      `${back(first === "close" ? "approved DE-1" : "sent DE-1 back")}, so it's waiting for their review again.`,
    );
    at(4);
    give(b, b.id, second);
    expect(row()).toBe(was);
    expect(b.ask(b.p, "Builder/one", "queue").takenBack).toEqual([
      `${heard} What they said last counts.`,
    ]);
  }
  // Someone else went on, so it says how things are.
  const b = await finished();
  const event = give(b, b.id, "return");
  b.ask(b.p, "Builder/one", "inspect", { id: b.id });
  b.write(b.p, { type: "undo", event });
  b.ask(b.p, "Lead/one", "claim", { id: b.id });
  expect(b.ask(b.p, "Builder/one", "queue").takenBack).toEqual([
    `${back("sent DE-1 back")}. It has changed since, and is in Doing now.`,
  ]);
});

/** Hub started again, as far as it knows what each session has read. */
async function restarted() {
  vi.resetModules();
  const { dispatch } = await import("../packages/core/clients");
  return (b: Bench, who: string, operation: string, payload: object = {}, more: object = {}) =>
    dispatch(
      b.store,
      {
        ...{ client: `g-${who}`, projectId: b.p, write: true, name: who.split("/")[0], full: true },
        ...more,
      },
      { schemaVersion: 1, requestId: uuid(), operation, payload },
    ) as Reply;
}
const heard = (...all: Reply[]) => all.flatMap(({ takenBack }) => (takenBack as string[]) ?? []);
test.each(["queue", "next", "list", "requests", "discussions", "inspect"])(
  "an agent that read the answer before Hub was started again hears of it once, with %s",
  async (first) => {
    const b = await finished();
    const event = give(b, b.id, "return");
    let say = await restarted();
    say(b, "Builder/one", "inspect", { id: b.id });
    b.write(b.p, { type: "undo", event });
    say = await restarted();
    const one = say(b, "Builder/one", first, first === "inspect" ? { id: b.id } : {});
    expect(heard(one)).toHaveLength(1);
    expect(heard(say(b, "Builder/one", "queue"))).toEqual([]);
    // Another session that was at work here before the undo hears it too, and a new one doesn't.
    expect(heard(say(b, "Builder/new", "queue"))).toEqual([]);
  },
);
test("each session that worked here before the undo is told, and nothing of long ago is", async () => {
  const b = await finished();
  b.ask(b.p, "Builder/two", "progress", { id: b.id, note: "Looked at it" });
  const other = b.issue("Drain");
  b.ask(b.p, "Builder/two", "claim", { id: other });
  const event = give(b, b.id, "return");
  b.write(b.p, { type: "undo", event });
  const say = await restarted();
  expect(heard(say(b, "Builder/one", "queue"))).toHaveLength(1);
  expect(heard(say(b, "Builder/two", "queue"))).toHaveLength(1);
  expect(heard(say(b, "Builder/three", "queue"))).toEqual([]);
  at(7 * 24 * 60 + 5);
  expect(heard((await restarted())(b, "Tester/one", "queue"))).toEqual([]);
});

type Hub = { answer(info: object, input: unknown, authorize: () => void): Promise<Reply> };
/** Hub as the desktop app has it, just started. `profile` is where it keeps its small files. */
async function started(b: Bench, profile: string) {
  vi.resetModules();
  const { Sessions } = await import("../apps/desktop/agents");
  const none = undefined;
  const store = workflowStore({ profile });
  /** What an agent with full access writes through `desktop`. */
  const invoke = async (_caller: object, _method: string, cmd: { action: object }) => ({
    ...{ ok: true, project: b.get(b.p) },
    did: b.write(b.p, cmd.action, "Planner/s1"),
  });
  const hub = new Sessions(b.store as never, invoke as never, Date.now, none, none, none, store);
  const given = (hub as unknown as { given: WeakMap<object, number> }).given;
  return { store, given, hub: hub as unknown as Hub };
}

test("a write that names an older revision doesn't hide an Undo from who has read the answer", async () => {
  const names = async (again: boolean) => {
    const b = await finished();
    const other = b.issue("Drain");
    const old = b.get(b.p).revision;
    const event = give(b, b.id, "return");
    let say = await restarted();
    say(b, "Builder/one", "inspect", { id: b.id });
    b.write(b.p, { type: "undo", event });
    if (again) say = await restarted();
    const wrote = say(b, "Builder/one", "claim", { id: other, expectedRevision: old });
    return [wrote.ok, heard(wrote).length, heard(say(b, "Builder/one", "queue")).length];
  };
  expect(await names(false)).toEqual([false, 1, 0]);
  expect(await names(true)).toEqual([false, 1, 0]);
});

test("of many Undos at once an agent hears ten, and the rest with its next calls", async () => {
  const b = await bench();
  const ids = Array.from({ length: 24 }, (_, i) => b.issue(`Issue ${i + 1}`));
  const events = ids.map((id) => {
    b.write(b.p, { type: "dismiss", id });
    return b.get(b.p).revision;
  });
  b.ask(b.p, "Builder/one", "queue");
  b.ask(b.p, "Builder/two", "queue");
  for (const event of events) b.write(b.p, { type: "undo", event });
  const about = (from: number, to: number) =>
    ids.slice(from, to).map((_, i) => expect.stringContaining(` DE-${from + i + 1},`));
  const more = (n: number) =>
    `The owner took back ${n} more answers in DE. Your next call there says which.`;
  const requestId = uuid();
  const first = b.ask(b.p, "Builder/one", "queue", {}, { requestId });
  expect(first.takenBack).toEqual([...about(0, 10), more(14)]);
  // Its reply was lost, so the same call is sent again.
  expect(b.ask(b.p, "Builder/one", "queue", {}, { requestId }).takenBack).toEqual(first.takenBack);
  // What it reads as events is said by that, and doesn't come once more.
  const feed = b.ask(b.p, "Builder/one", "feed", { after: b.get(b.p).revision - 2 });
  expect(feed.events).toHaveLength(2);
  expect(feed.takenBack).toEqual([...about(10, 20), more(2)]);
  expect(b.ask(b.p, "Builder/one", "queue").takenBack).toEqual(about(20, 22));
  expect(b.ask(b.p, "Builder/one", "queue")).not.toHaveProperty("takenBack");
  // One that goes on in a feed that has them all needs nothing beside it.
  expect(b.ask(b.p, "Builder/two", "feed", { after: events.at(-1) })).not.toHaveProperty(
    "takenBack",
  );
});

test("a call that is sent again gets what it got the first time, and the next one has the rest", async () => {
  const b = await bench();
  const ids = Array.from({ length: 14 }, (_, i) => b.issue(`Issue ${i + 1}`));
  const drop = (id: string) => {
    b.write(b.p, { type: "dismiss", id });
    return b.get(b.p).revision;
  };
  const events = ids.slice(0, 13).map(drop);
  b.ask(b.p, "Builder/one", "queue");
  const undo = (event: number | undefined) => b.write(b.p, { type: "undo", event });
  events.slice(0, 12).forEach(undo);
  const requestId = uuid();
  const call = () => b.ask(b.p, "Builder/one", "queue", {}, { requestId }).takenBack;
  const first = call();
  expect(first).toHaveLength(11);
  // Its reply was lost, and the owner went on: one more is taken back, and another decided.
  undo(events[12]);
  const last = drop(ids[13] ?? "");
  expect(call()).toEqual(first);
  // That reply showed what they had decided, so the agent hears of the Undo of it as well.
  undo(last);
  expect(call()).toEqual(first);
  expect(b.ask(b.p, "Builder/one", "queue").takenBack).toEqual(
    [11, 12, 13, 14].map((n) => expect.stringContaining(` DE-${n},`)),
  );
  expect(b.ask(b.p, "Builder/one", "queue")).not.toHaveProperty("takenBack");
});

test("a session that only read hears the rest after Hub was started again, whoever asks first", async () => {
  const profile = mkdtempSync(join(tmpdir(), "undo-rest-"));
  onTestFinished(() => rmSync(profile, { recursive: true, force: true }));
  const b = await bench();
  const ids = Array.from({ length: 25 }, (_, i) => b.issue(`Issue ${i + 1}`));
  const app = rememberedApps(profile).add("Planner");
  const info = { id: app.id, name: "Planner", started: Date.now(), grantFile: "planner" };
  let run = await started(b, profile);
  const ask = async (session: string) => {
    run.given.set(info, 0);
    const call = { schemaVersion: 1, requestId: uuid(), operation: "queue", session };
    const reply = await run.hub.answer(info, { ...call, payload: { projectId: b.p } }, () => {});
    return ((reply.takenBack ?? []) as string[]).map(
      (says) => /DE-(\d+),|(\d+) more/.exec(says)?.[0],
    );
  };
  const about = (from: number, to: number) =>
    ids.slice(from, to).map((_, i) => `DE-${from + i + 1},`);
  const events = ids.map((id) => {
    b.write(b.p, { type: "dismiss", id });
    return b.get(b.p).revision;
  });
  for (const session of ["s1", "s2"]) expect(await ask(session)).toEqual([]);
  for (const event of events) b.write(b.p, { type: "undo", event });
  expect(await ask("s1")).toEqual([...about(0, 10), "15 more"]);
  run = await started(b, profile);
  // Of the first ten only the other one was told, and nothing shows that this one was here.
  expect(await ask("s2")).toEqual([...about(10, 20), "5 more"]);
  expect(await ask("s1")).toEqual([...about(10, 20), "5 more"]);
  for (const session of ["s2", "s1"]) {
    expect(await ask(session)).toEqual(about(20, 25));
    expect(await ask(session)).toEqual([]);
  }
});

test.each(["queue", "project", "project since", "desktop"])(
  "what the runner looks at with %s leaves an agent what it has to hear",
  async (how) => {
    const profile = mkdtempSync(join(tmpdir(), "undo-runner-"));
    onTestFinished(() => rmSync(profile, { recursive: true, force: true }));
    const b = await finished();
    const info = { id: uuid(), name: "Planner", started: 0 };
    const { hub } = await started(b, profile);
    const ask = (operation: string, payload: object, client?: object) => {
      const call = { schemaVersion: 1, requestId: uuid(), operation, payload, session: "s1" };
      return hub.answer(info, { ...call, ...(client ? { client } : {}) }, () => {});
    };
    const projectId = b.p;
    await ask("queue", { projectId });
    const event = give(b, b.id, "return");
    await ask("queue", { projectId });
    b.write(b.p, { type: "undo", event });
    const input = {
      ...{ projectId, requestId: uuid(), expectedRevision: b.get(b.p).revision },
      action: { type: "comment", id: b.id, note: "It stopped" },
    };
    const looked = await (how === "desktop"
      ? ask("desktop", { method: "work", input }, runnerClient)
      : ask(
          how.split(" ")[0] ?? "",
          { projectId, ...(how.endsWith("since") ? { since: 1 } : {}) },
          runnerClient,
        ));
    expect(looked).toMatchObject({ ok: true });
    expect(looked).not.toHaveProperty("takenBack");
    expect((await ask("queue", { projectId })).takenBack).toHaveLength(1);
  },
);

test("what a remembered access was told outlasts Hub, in a small file of its own", async () => {
  const profile = mkdtempSync(join(tmpdir(), "undo-told-"));
  onTestFinished(() => rmSync(profile, { recursive: true, force: true }));
  const file = join(profile, "told-back-v1.json");
  const kept = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, object[]>;
  const b = await finished();
  const apps = rememberedApps(profile);
  const app = apps.add("Planner");
  const info = { id: app.id, name: "Planner", started: Date.now(), grantFile: "planner" };
  const begin = () => started(b, profile);
  const ask = ({ hub }: Awaited<ReturnType<typeof begin>>, by: object = info, session = "s1") =>
    hub.answer(
      by,
      {
        ...{ schemaVersion: 1, requestId: uuid(), operation: "queue", session },
        payload: { projectId: b.p },
      },
      () => {},
    );
  let run = await begin();
  await ask(run);
  // Nothing to tell, so nothing is written.
  expect(existsSync(file)).toBe(false);
  at(3);
  b.write(b.p, { type: "undo", event: give(b, b.id, "return") });
  at(4);
  // Hub starts again: the access is from before the undo, whenever Hub opened it now.
  run = await begin();
  const later = { ...info, started: Date.now() };
  run.given.set(later, Date.now() - 60 * 60_000);
  expect((await ask(run, later)).takenBack).toHaveLength(1);
  expect(kept()).toEqual({
    [app.id]: [{ project: b.p, event: expect.any(String), session: "s1", at: Date.now() }],
  });
  run = await begin();
  run.given.set(later, Date.now() - 60 * 60_000);
  expect(await ask(run, later)).not.toHaveProperty("takenBack");
  // One whose access is newer than the undo never read the answer.
  const young = { ...info, id: uuid(), started: Date.now() };
  expect(await ask(run, young)).not.toHaveProperty("takenBack");
  // One that ends with Hub is told as well, and nothing of it is written.
  const short = { id: uuid(), name: "Scout", started: 0 };
  expect((await ask(run, short)).takenBack).toHaveLength(1);
  expect(Object.keys(kept())).toEqual([app.id]);
  run.store.forgetHeard([app.id]);
  expect(kept()).toEqual({});
});
