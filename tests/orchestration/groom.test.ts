import { expect, test } from "vitest";
import { reads } from "../../packages/contracts/clients";
import type { WorkInput } from "../../packages/contracts/work";
import { dispatch, refusalWords } from "../../packages/core/clients";
import { fieldsOf } from "../../packages/core/control";
import { nextUpCompare } from "../../packages/core/focus";
import { groomedRows, groomWords } from "../../packages/core/groom";
import { itemKeys } from "../../packages/core/keys";
import {
  barsOn,
  inactiveStatuses,
  laterSays,
  nextPage,
  nextRows,
  plannedWork,
  rankBy,
} from "../../packages/core/next";
import { workspace } from "../../packages/core/work";
import {
  asBuilder,
  asCoordinator,
  bench,
  catalog,
  issue,
  now,
  refusal,
} from "../fixtures/requirements";

/* What's next for agents, and grooming it (B114, B115), on synthetic projects in memory only. */
const rank = rankBy([{ id: "High" }, { id: "Normal" }, { id: "Low" }]);
const board = (key?: string) => {
  const b = bench(key);
  return { ...b, get: () => b.state.p };
};
const titles = (b: ReturnType<typeof board>) => plannedWork(b.get(), rank).map((i) => i.title);
const groom = (id: string, more: object, note = "It unblocks the rest") =>
  ({ type: "groom", id, note, ...more }) as WorkInput;
type Reply = Record<string, unknown> & {
  ok: boolean;
  reason?: string;
  why?: string;
  next?: number | null;
  items?: { id: string; key: string; ready: boolean; yours?: true; bars?: object[] }[];
};
function tools(c: Awaited<ReturnType<typeof catalog>>) {
  const full = { client: "c/lead", name: "Coordinator", write: true, full: true };
  const scoped = { client: "g/build", name: "Builder", write: true };
  const send = (who: typeof full | typeof scoped, operation: string, payload: object = {}) =>
    dispatch(
      c.store,
      { projectId: c.id, ...who },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
    ) as Reply;
  return { full, scoped, send };
}

test("next gives planned work in the order of the backlog, and says what is in the way (B114, B153)", async () => {
  const c = await catalog();
  const { full, scoped, send } = tools(c);
  try {
    const first = c.act(issue("Ready"));
    const held = c.act(issue("Held"));
    c.act({ type: "hold", id: held, reason: "Waits for parts" });
    const blocked = c.act(issue("Blocked", { dependencies: [first] }));
    const human = { kind: "Human", name: "Sam" };
    const theirs = c.act(issue("Theirs", { assignee: human }));
    const mine = c.act(issue("Mine", { assignee: { kind: "Agent", name: "Coordinator" } }));
    const epic = (lane: string) =>
      c.act({ type: "create", fields: { kind: "Epic", title: lane, lane } } as WorkInput);
    const [now, rests] = [epic("Now"), epic("Later")];
    const later = c.act(issue("Later", { parent: rests }));
    const soon = c.act(issue("Soon", { parent: now, lane: "Later" }));
    const doing = c.act(issue("Doing"));
    c.act({ type: "claim", id: doing, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
    const key = (id: string) => itemKeys(c.get()).get(id);
    const { revision } = c.get();
    const seen = send(full, "next");
    expect(seen).toMatchObject({ ok: true, next: null });
    const rows = new Map(seen.items?.map((row) => [row.id, row]));
    expect([...rows.keys()]).toEqual([soon, first, held, blocked, theirs, mine]);
    expect(rows.get(first)).toMatchObject({ ready: true, key: key(first), revision });
    expect(rows.get(first)).not.toHaveProperty("lane");
    expect(rows.get(soon)).toMatchObject({ ready: true, epic: key(now), lane: "Now" });
    // What isn't in it is counted, so that it doesn't look lost.
    expect(seen).toMatchObject({ later: 1, says: laterSays(1) });
    expect(rows.get(first)).not.toHaveProperty("bars");
    expect(rows.get(held)).toMatchObject({ ready: false, bars: [{ reason: "held" }] });
    const waits = [{ reason: "blocked", by: [key(first)] }];
    expect(rows.get(blocked)).toMatchObject({ ready: false, bars: waits });
    expect(rows.get(theirs)?.bars).toEqual([{ reason: "assigned", by: ["Sam"] }]);
    expect(rows.get(mine)).toMatchObject({ ready: true, yours: true });
    expect(rows.has(later) || rows.has(doing)).toBe(false);
    // The same item is in another agent's way.
    const other = send(scoped, "next").items?.find((row) => row.id === mine);
    expect(other).toMatchObject({ bars: [{ reason: "assigned", by: ["Coordinator"] }] });
    expect(other).not.toHaveProperty("yours");
    // It writes nothing, and it is allowed while agents are paused.
    expect(c.get().revision).toBe(revision);
    expect(reads.has("next")).toBe(true);
  } finally {
    c.store.close();
  }
});

test("a row that next calls ready can be claimed, and one it doesn't is refused (B114)", async () => {
  const c = await catalog();
  const { scoped, send } = tools(c);
  try {
    c.act({ type: "level", level: "delegated" } as WorkInput);
    const files = ["apps/audio"];
    const busy = c.act(issue("Busy", { resources: files, kind: "Issue" }));
    c.move(busy, { stage: "Doing" });
    c.act(issue("Same files", { resources: files }));
    c.act(issue("Unscoped"));
    c.act(issue("Free", { resources: ["docs"] }));
    const { items = [] } = send(scoped, "next");
    expect(items.map((row) => row.bars ?? [])).toEqual([
      [expect.objectContaining({ reason: "reserved" })],
      [],
      [],
    ]);
    for (const row of items) {
      const claim = send(scoped, "claim", { id: row.id, expectedRevision: c.get().revision });
      expect([row.key, claim.ok]).toEqual([row.key, row.ready]);
    }
    c.act({ type: "level", level: "hands-on" } as WorkInput);
    const plan = c.act(issue("Another that needs a plan"));
    const row = send(scoped, "next").items?.find(({ id }) => id === plan);
    expect(row).toMatchObject({ ready: false, bars: [{ reason: "plan" }] });
    expect(send(scoped, "claim", { id: plan, expectedRevision: c.get().revision }).ok).toBe(false);
  } finally {
    c.store.close();
  }
});

test("next comes in pages, and every project of the grant is in the first (B114)", async () => {
  const c = await catalog();
  const { full, send } = tools(c);
  try {
    for (let i = 0; i < nextPage + 3; i++) c.act(issue(`Step ${i}`));
    const one = send(full, "next");
    expect(one.items).toHaveLength(nextPage);
    expect(one.next).toBe(nextPage);
    const two = send(full, "next", { offset: one.next });
    expect(two.items).toHaveLength(3);
    expect(two.next).toBeNull();
    const all = [...(one.items ?? []), ...(two.items ?? [])].map(({ id }) => id);
    expect(new Set(all).size).toBe(nextPage + 3);
    const urgent = board("UR");
    urgent.act(issue("Fix the leak"));
    const [high, low] = [{ ...urgent.get(), priority: "High" }, c.get()];
    expect(nextRows([low, high], rank)[0]).toMatchObject({ title: "Fix the leak", key: "UR-1" });
  } finally {
    c.store.close();
  }
});

test("a groomed move puts the item exactly there and moves nothing else (B115)", () => {
  const b = board();
  const add = (title: string, more = {}) => b.act(issue(title, more));
  const made = [
    add("A"),
    add("B", { priority: "High" }),
    add("C", { lane: "Next" }),
    add("D"),
    add("E", { lane: "Next", priority: "High" }),
  ];
  b.act({ type: "order", ids: [made[2] as string] });
  let moves = 0;
  // Every item to every place there is, one after another.
  for (const id of made)
    for (const beside of made)
      for (const side of ["before", "after"] as const) {
        if (id === beside) continue;
        const was = plannedWork(b.get(), rank).map((i) => i.id);
        const others = was.filter((one) => one !== id);
        const at = others.indexOf(beside) + (side === "after" ? 1 : 0);
        const wanted = [...others.slice(0, at), id, ...others.slice(at)];
        const move = () => b.act(groom(id, { place: { [side]: beside } }), asCoordinator);
        if (wanted.join() === was.join()) {
          expect(refusal(move).why).toBe(groomWords.same);
          continue;
        }
        move();
        moves++;
        expect(plannedWork(b.get(), rank).map((i) => i.id)).toEqual(wanted);
      }
  expect(moves).toBeGreaterThan(20);
  // The owner's backlog goes by the same order.
  const { items } = workspace(b.get());
  const order = new Map([...items.keys()].map((id, i) => [id, i]));
  const owners = [...items.values()].sort(nextUpCompare(b.get(), rank, order));
  expect(owners.map((i) => i.title)).toEqual(titles(b));
});

test("a move is kept as an order and a comment that says why, by that agent (B115)", () => {
  const b = board();
  const [first, second] = [b.act(issue("First")), b.act(issue("Second"))];
  const { revision } = b.get();
  b.act(groom(second, { place: "top" }, "The demo needs it"), asCoordinator);
  const added = b.get().history.slice(-2);
  expect(added.map((h) => h.work?.type)).toEqual(["order", "comment"]);
  expect(added.map((h) => h.revision)).toEqual([revision + 1, revision + 2]);
  expect(added.every((h) => h.agent === "Coordinator" && h.session === "lead")).toBe(true);
  expect(b.item(second).revision).toBe(revision + 2);
  const [row] = groomedRows(b.get(), Date.parse(added[0]?.at ?? ""));
  expect(row).toMatchObject({
    agent: "Coordinator",
    key: "PS-2",
    title: "Second",
    says: "moved it to the top of the backlog",
    note: "The demo needs it",
  });
  // Put back, it is as it was, and the row has nothing more to put back.
  b.act(row?.back as WorkInput);
  expect(plannedWork(b.get(), rank).map((i) => i.id)).toEqual([first, second]);
  expect(groomedRows(b.get(), Date.parse(added[0]?.at ?? ""))[0]).not.toHaveProperty("back");
});

test("a groomed field changes that field only, and can be put back while it stands (B115)", () => {
  const b = board();
  const epic = b.act({ type: "create", fields: { kind: "Epic", title: "Audio" } } as WorkInput);
  const before = b.act(issue("Before"));
  const id = b.act(
    issue("Filter sweep", {
      description: "Keep this",
      priority: "Low",
      resources: ["apps/audio"],
      reviewer: { kind: "Human", name: "Sam" },
    }),
  );
  const changes = [
    { field: "priority", from: "Low", to: "High" },
    { field: "due", from: null, to: "2027-01-31" },
    { field: "parent", from: null, to: epic },
    { field: "dependencies", from: [], to: [before] },
  ];
  for (const change of changes) {
    const { revision: _was, ...was } = b.item(id);
    b.act(groom(id, { change }), asCoordinator);
    const { revision: _is, ...is } = b.item(id);
    expect(is).toEqual({ ...was, [change.field]: change.to });
    expect(b.get().history.at(-1)?.work).toMatchObject({ type: "edit", note: expect.any(String) });
  }
  const at = Date.parse(b.get().history.at(-1)?.at ?? "");
  const rows = groomedRows(b.get(), at);
  expect(rows.map((r) => r.says)).toEqual([
    "marked it as blocked by PS-2",
    "moved it to PS-1",
    expect.stringMatching(/^set the due date to January 31(, 2027)?$/),
    "changed the priority from Low to High",
  ]);
  for (const row of rows) b.act(row.back as WorkInput);
  expect(b.item(id)).toMatchObject({ priority: "Low", dependencies: [] });
  expect(b.item(id).due ?? null).toBeNull();
  expect(b.item(id).parent ?? null).toBeNull();
  // The owner's own changes aren't listed, and nothing is left to put back.
  const after = groomedRows(b.get(), at);
  expect(after).toHaveLength(4);
  expect(after.some((r) => r.back)).toBe(false);
  // An epic is what has a lane (B153).
  b.act(groom(epic, { change: { field: "lane", from: "Now", to: "Later" } }), asCoordinator);
  expect(groomedRows(b.get(), at)[0]).toMatchObject({ says: "moved it from Now to Later" });
  // What is older than a week is left out.
  expect(groomedRows(b.get(), at + 8 * 86_400_000)).toEqual([]);
});

test("grooming refuses what it can't do, in words, and changes nothing (B115)", () => {
  const b = board();
  const id = b.act(issue("One"));
  const other = b.act(issue("Two"));
  const epic = b.act({
    type: "create",
    fields: { kind: "Epic", title: "Case", lane: "Later" },
  } as WorkInput);
  const later = b.act(issue("Later", { parent: epic }));
  const { revision } = b.get();
  const why = (more: object, on = id) =>
    refusal(() => b.act(groom(on, more), asCoordinator)).why as string;
  const lane = { field: "lane", from: "Now", to: "Next" };
  expect(why({})).toBe(groomWords.one);
  expect(why({ place: "top", change: lane })).toBe(groomWords.one);
  expect(why({ place: "top" })).toBe(groomWords.same);
  expect(why({ place: { before: id } })).toBe(groomWords.itself);
  expect(why({ place: { before: later } })).toBe(groomWords.beside);
  expect(why({ place: "top" }, later)).toBe(groomWords.unplanned);
  expect(why({ change: lane })).toBe(groomWords.lane);
  expect(why({ change: lane }, epic)).toBe(groomWords.stale("lane", "Later"));
  expect(why({ change: { ...lane, from: "Later", to: "Later" } }, epic)).toBe(groomWords.same);
  // A circle is refused as it is for an edit.
  b.act(groom(other, { change: { field: "dependencies", from: [], to: [id] } }), asCoordinator);
  const circle = { field: "dependencies", from: [], to: [other] };
  expect(() => b.act(groom(id, { change: circle }), asCoordinator)).toThrow();
  expect(b.get().revision).toBe(revision + 1);
});

test("grooming gives an agent nothing an edit would refuse it, at every level (B115)", () => {
  for (const level of ["hands-on", "checkpoints", "delegated"] as const) {
    const b = board();
    const audio = b.act({ type: "create", fields: { kind: "Epic", title: "Audio" } } as WorkInput);
    b.act({ type: "level", level: "hands-on", capability: audio } as WorkInput);
    b.act({ type: "level", level } as WorkInput);
    const id = b.act(issue("Trim the oscillator", { parent: audio }));
    b.act(groom(id, { change: { field: "priority", from: null, to: "High" } }), asCoordinator);
    const out = { parent: null };
    const byEdit = () => b.move(id, out, asCoordinator);
    const byGroom = () =>
      b.act(groom(id, { change: { field: "parent", from: audio, to: null } }), asCoordinator);
    let edit: unknown;
    const { revision } = b.get();
    try {
      byEdit();
    } catch (e) {
      edit = (e as { why?: string }).why;
    }
    if (edit === undefined) expect(b.get().revision).toBe(revision + 1);
    else expect(refusal(byGroom).why).toBe(edit);
  }
});

test("the groom tool takes keys, needs full access and says what is there now (B115)", async () => {
  const c = await catalog();
  const { full, scoped, send } = tools(c);
  try {
    const first = c.act(issue("First"));
    const second = c.act(issue("Second"));
    const key = (id: string) => itemKeys(c.get()).get(id);
    const call = (who: typeof full | typeof scoped, id: string, more: object) =>
      send(who, "groom", { id: key(id), expectedRevision: c.get().revision, note: "Why", ...more });
    const place = { before: key(first) };
    const refused = call(scoped, second, { place });
    expect(refused).toMatchObject({ ok: false, reason: "forbidden", why: refusalWords.fullAccess });
    expect(call(full, second, { place })).toMatchObject({ ok: true, key: key(second) });
    expect(send(full, "next").items?.map(({ id }) => id)).toEqual([second, first]);
    const change = { field: "dependencies", from: [], to: [key(second)] };
    const reply = { ok: true, dependencies: [key(second)], priority: null };
    expect(call(full, first, { change })).toMatchObject(reply);
    expect(call(full, first, { change })).not.toHaveProperty("lane");
    const why = (more: object) => call(full, first, more).why;
    expect(why({ change })).toBe(groomWords.stale("dependencies", key(second) ?? ""));
    expect(why({ change: { field: "stage", from: "To do", to: "Done" } })).toBe(groomWords.shape);
    expect(why({ change: { field: "due", from: null, to: "soon" } })).toBe(groomWords.shape);
    expect(why({ place: { after: "ZZ-9" } })).toBe(groomWords.elsewhere);
    // A lane or a priority that Settings doesn't have is refused, as from an edit.
    const epic = c.act({ type: "create", fields: { kind: "Epic", title: "Audio" } } as WorkInput);
    const lane = { field: "lane", from: "Now", to: crypto.randomUUID() };
    expect(call(full, epic, { change: { ...lane, to: "Next" } })).toMatchObject({ lane: "Next" });
    expect(call(full, epic, { change: { ...lane, from: "Next" } })).toMatchObject({
      ok: false,
      reason: "conflict",
    });
  } finally {
    c.store.close();
  }
});

test("a bar names who is in the way only from the project itself (B114)", () => {
  const b = board();
  const id = b.act(issue("Leased"));
  const now = Date.parse(b.get().history.at(-1)?.at ?? "");
  b.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  const bars = (at: number, agent?: string) => barsOn(b.get(), b.item(id), { now: at, agent });
  expect(bars(now, "Other")).toEqual([{ reason: "claimed", by: ["Builder"] }]);
  // Once the claim has run out it is still theirs, and not in their own way.
  expect(bars(now + 3_600_000, "Other")).toEqual([{ reason: "assigned", by: ["Builder"] }]);
  expect(bars(now + 3_600_000, "Builder")).toEqual([]);
});

test("of several moves the last is put back first, and then the one before it (B115)", () => {
  const b = board();
  const [one, two, three] = ["One", "Two", "Three"].map((title) => b.act(issue(title)));
  for (const id of [two, three, one]) b.act(groom(id as string, { place: "top" }), asCoordinator);
  expect(titles(b)).toEqual(["One", "Three", "Two"]);
  const rows = () => groomedRows(b.get(), now.getTime());
  expect(rows().map((r) => r.back?.type ?? r.stays)).toEqual([
    "order",
    "Changed since",
    "Changed since",
  ]);
  for (const left of [
    ["Three", "Two", "One"],
    ["Two", "One", "Three"],
    ["One", "Two", "Three"],
  ]) {
    b.act(rows().find((r) => r.back)?.back as WorkInput);
    expect(titles(b)).toEqual(left);
  }
  expect(rows().map((r) => r.stays)).toEqual(Array(3).fill("Changed since"));
});

test("what can't be put back now says why (B115)", () => {
  const b = board();
  const id = b.act(issue("Trim the oscillator"));
  const other = b.act(issue("Write the manual"));
  const high = { change: { field: "priority", from: null, to: "High" } };
  for (const one of [id, other]) b.act(groom(one, high), asCoordinator);
  b.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
  const done = workspace(b.get()).items.get(other);
  if (!done) throw Error("missing");
  b.act({ type: "edit", id: other, fields: { ...fieldsOf(done), stage: "Done" } } as WorkInput);
  const says = new Map(groomedRows(b.get(), now.getTime()).map((r) => [r.id, r]));
  expect(says.get(id)).toMatchObject({ stays: "An agent is working on this now" });
  expect(says.get(other)).toMatchObject({ stays: "Done since" });
  expect([...says.values()].some((r) => r.back)).toBe(false);
});

test("a retest that went with a prerequisite isn't put back by half (B115)", () => {
  const b = board();
  const first = b.act(issue("Trim the oscillator"));
  const retests = [{ dependency: first, candidate: "abc1234" }];
  const id = b.act(issue("Try it again", { dependencies: [first], retests }));
  b.act(groom(id, { change: { field: "dependencies", from: [first], to: [] } }), asCoordinator);
  const [row] = groomedRows(b.get(), now.getTime());
  expect(row).not.toHaveProperty("back");
  expect(row?.stays).toContain("fill in the version to review again");
});

test("next sends nobody to a project the owner has paused or finished (B114)", () => {
  const b = board();
  b.act(issue("Trim the oscillator"));
  const inactive = inactiveStatuses([
    { id: "Active" },
    { id: "Paused" },
    { id: "shipped", completed: true },
  ]);
  const row = (status: string) => nextRows([{ ...b.get(), status }], rank, { inactive })[0];
  expect(row("Active")).toMatchObject({ ready: true });
  expect(row("Paused")).toMatchObject({
    ready: false,
    bars: [{ reason: "inactive", by: ["Paused"] }],
  });
  expect(row("shipped")).toMatchObject({ ready: false });
});
