import { expect, test } from "vitest";
import { event, type Project } from "../packages/contracts";
import { workEvent } from "../packages/contracts/work";
import { entryOf, lineOf, same, seenIn, seenNothing } from "../packages/core/light";
import { fromLines } from "./fixtures/saved";

/*
 * The lines a project's saved state is made of (B160). Made-up entries only.
 */
const at = "2026-12-22T17:00:00.000Z";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fields = (title: string, more: object = {}) => ({ title, brief: "A made-up shed", ...more });
const item = (n: number, revision: number, more: object = {}) => ({
  ...{ kind: "Issue", id: uuid(n), title: `Hinge ${n}`, description: "It squeaks", revision },
  ...{ lease: null, resources: ["src/hinge"], ...more },
});
/** What only an entry of one kind can say. Any other kind is about the first issue and has a note. */
const examples: Record<string, (revision: number) => object> = {
  document: (revision) => ({
    document: {
      ...{ id: uuid(90), revision, kind: "Decision", title: "Two hinges", body: "Not three" },
      source: 1,
    },
  }),
  snooze: () => ({ date: "2027-01-03" }),
  undo: () => ({ answer: 1, takes: [1] }),
  order: () => ({ ids: [uuid(1), uuid(2)] }),
  scope: () => ({ required: true }),
  session: (revision) => ({
    act: "start",
    session: {
      ...{ id: uuid(80), revision, objectives: ["The door closes"], coordinator: null },
      ...{ timeZone: "America/New_York", start: at, end: at, state: "running", finished: null },
      original: { chosen: "minutes", end: at },
    },
  }),
  requirement: (revision) => ({
    act: "write",
    requirement: {
      ...{ id: uuid(70), revision, title: "It closes", for: "user", capability: null },
      ...{ criteria: [{ n: 1, text: "Without a sound" }], state: "accepted" },
    },
  }),
  level: () => ({ level: "delegated" }),
  create: (revision) => ({ item: item(2, revision, { origin: "report" }) }),
  attach: (revision) => ({
    ...{ item: item(1, revision), attachment: { name: "list.txt", content: "Screws" } },
  }),
  triage: (revision) => ({
    ...{ item: item(1, revision, { suggestion: "parked" }), triage: { outcome: "park" } },
  }),
  keep: (revision) => ({
    item: item(1, revision),
    kept: {
      ...{ request: uuid(9), folder: "GS", name: "a.png", type: "png" },
      artifact: "a".repeat(64),
    },
  }),
};
const kinds: string[] = workEvent.options.flatMap(({ shape: { type } }) =>
  "options" in type ? type.options : [...type.values],
);
/** An entry of the owner's, or of an agent's, as the contract makes it. */
const entry = (revision: number, more: object) => ({
  ...{ revision, at, actor: "Owner", before: fields("Garden shed"), after: fields("Garden shed") },
  ...more,
});
const first = entry(1, { before: null, work: { type: "create", item: item(1, 1) } });
const read = (...entries: object[]) => event.array().parse(entries);
const as = (history: Project["history"]) => ({ history }) as Project;

test("every kind of entry comes back from its line as it was", () => {
  expect(kinds.length).toBeGreaterThan(30);
  for (const type of kinds) {
    const more = examples[type]?.(2) ?? {
      ...{ item: item(1, 2, { stage: "Doing", hold: "Wait" }), note: "It moves" },
    };
    const history = read(
      first,
      entry(2, {
        ...{ actor: "Agent", agent: "Builder", session: "one", work: { type, ...more } },
        after: fields("Garden shed", { priority: "High" }),
      }),
      // What went away since, and what is as it was.
      entry(3, { part: uuid(5), work: { type: "comment", item: item(1, 3) } }),
      entry(4, { github: null }),
    );
    const back = fromLines(as(history));
    // The first entry of two is taken back by an undo, which isn't in a line and is worked out again.
    expect(
      back.history.map(({ undone, work, ...rest }) => ({ ...rest, work: undone?.work ?? work })),
    ).toEqual(history);
    expect(back.history[0]?.undone?.by).toBe(type === "undo" ? 2 : undefined);
  }
});

test("an entry that adds nothing takes little room, and says what it is about", () => {
  const long = "The hinge is on and moves without a sound. ".repeat(100);
  const big = item(1, 1, { description: long });
  const history = read(
    entry(1, { before: null, work: { type: "create", item: big } }),
    entry(2, { work: { type: "comment", item: { ...big, revision: 2 }, note: "Fine" } }),
  );
  const seen = seenNothing();
  const lines = history.map((one) => lineOf(one, seen));
  expect(lines[1]).toEqual({
    ...{ at, actor: "Owner", work: { type: "comment", note: "Fine" }, item: { id: uuid(1) } },
  });
  // What is the same is one object in memory as well, however many entries have it.
  const { history: back } = fromLines(as(history));
  const [one, two] = back.map(({ work }) => (work && "item" in work ? work.item : undefined));
  expect(two?.resources).toEqual(["src/hinge"]);
  expect(two?.resources).toBe(one?.resources);
  expect(back[1]?.before).toBe(back[0]?.after);
});

test("a line is the same whenever it is worked out, and goes on from entries that were read", () => {
  const steps = [2, 3, 4, 5].map((n) =>
    entry(n, {
      work: { type: "edit", item: item((n % 2) + 1, n, { title: `Now ${n}` }) },
      ...(n === 4 ? { before: fields("Garden shed"), after: fields("Shed", { key: "GS" }) } : {}),
      // Not what the entry before left, as after a change that no entry tells of.
      ...(n === 5 ? { before: fields("A shed"), after: fields("A shed") } : {}),
    }),
  );
  const history = read(first, ...steps);
  const seen = seenNothing();
  const all = history.map((one) => JSON.stringify(lineOf(one, seen)));
  for (let cut = 0; cut < history.length; cut++) {
    const from = seenIn(history.slice(0, cut));
    expect(history.slice(cut).map((one) => JSON.stringify(lineOf(one, from)))).toEqual(
      all.slice(cut),
    );
    const then = seenIn(history.slice(0, cut));
    const rest = all.slice(cut).map((line, i) => entryOf(JSON.parse(line), cut + i + 1, then));
    expect(rest).toEqual(history.slice(cut));
  }
});

test("two values are the same whatever the order of their fields", () => {
  expect(same({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1, d: undefined })).toBe(
    true,
  );
  for (const [a, b] of [
    ...[
      [{ a: 1 }, { a: 2 }],
      [{ a: 1 }, {}],
      [{}, { a: null }],
      [
        [1, 2],
        [2, 1],
      ],
      [[1], { 0: 1 }],
    ],
    ...[
      ["1", 1],
      [null, undefined],
      [null, {}],
      [[1], [1, 2]],
    ],
  ])
    expect(same(a, b), JSON.stringify([a, b])).toBe(false);
});
