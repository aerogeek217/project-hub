import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { me, type Told, toldKept, toldKeptMs, toldPerName } from "../packages/contracts/crew";
import type { Run } from "../packages/contracts/runs";
import { type Item, workCommand } from "../packages/contracts/work";
import { ranOut } from "../packages/core/assignments";
import {
  type CrewInput,
  type CrewRow,
  crew,
  crewIn,
  keptTold,
  leadWords,
  modelWords,
  saidBy,
  silentRuns,
  toldAlready,
  withTold,
} from "../packages/core/crew";
import { feedNow } from "../packages/core/feed";
import { inboxCount, inboxRows } from "../packages/core/inboxPage";
import { decides } from "../packages/core/triage";
import { triageRows } from "../packages/core/triagePage";
import { applyWork, workspace } from "../packages/core/work";
import { goesBy, noDefault } from "./fixtures/levels";
import { another, fixture, issue } from "./fixtures/requirements";

/*
 * Who is who among the agents (B130, W24, ADR 0066): what each says of itself, what it does now,
 * and who coordinates whom. Synthetic projects in memory only.
 */
const at = Date.UTC(2026, 11, 22, 12);
const minute = 60_000;
const hour = 60 * minute;
const today = Date.UTC(2026, 11, 22);
/** An agent by its name and session, or the owner. */
type By = { name: string; session?: string } | undefined;
const [amy, bo, cid] = [
  { name: "Amy", session: "s-amy" },
  { name: "Bo", session: "s-bo" },
  { name: "Cid", session: "s-cid" },
];

/** A project that is written by the rules every write follows, some minutes before `at`. */
function desk(id = "synth", key = "SY") {
  const start = fixture(key);
  const state = { p: { ...start, id, title: `Project ${key}` } as Project };
  const act = (action: object, minutes: number, by?: By) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    const client = by ? `grant-${by.name}${by.session ? `/${by.session}` : ""}` : "desktop-owner";
    const time = new Date(at + minutes * minute);
    state.p = applyWork(state.p, cmd, client, time, by?.name, { ...noDefault, full: !!by });
    return cmd.requestId;
  };
  const worker = ({ name }: NonNullable<By>) => ({ kind: "Agent" as const, name });
  return {
    state,
    act,
    item: (title: string, more: object = {}) => act(issue(title, more), -3000),
    claim: (item: string, by: NonNullable<By>, minutes: number) =>
      act({ type: "claim", id: item, worker: worker(by) }, minutes, by),
    send: (item: string, by: NonNullable<By>, minutes: number) =>
      act({ type: "review", id: item, note: "Ready", release: true }, minutes, by),
    /** Gives work to an agent, as the owner or as another agent. */
    give: (item: string, to: NonNullable<By>, minutes: number, by?: By) => {
      const {
        revision: _r,
        lease: _l,
        ...rest
      } = workspace(state.p).items.get(item) as never as {
        revision: number;
        lease: unknown;
      };
      const had = rest as Record<string, unknown>;
      const names = ["title", "kind", "description", "parent", "lane", "stage", "dependencies"];
      const fields = Object.fromEntries(names.filter((n) => n in had).map((n) => [n, had[n]]));
      act({ type: "edit", id: item, fields: { ...fields, assignee: worker(to) } }, minutes, by);
    },
    session: (coordinator: string | null, minutes: number) =>
      act(
        {
          type: "session",
          action: {
            type: "start",
            objectives: ["Ship it"],
            coordinator: coordinator && { kind: "Agent", name: coordinator },
            timeZone: "Europe/Berlin",
            length: { type: "minutes", minutes: 600 },
          },
        },
        minutes,
      ),
  };
}
type Desk = ReturnType<typeof desk>;
const see = (desks: Desk | Desk[], more: Partial<CrewInput> = {}) =>
  crew({
    projects: [desks].flat().map((d) => d.state.p),
    told: [],
    now: at,
    today,
    ...more,
  });
const row = (rows: CrewRow[], name: string) => {
  const found = rows.filter((r) => r.name === name);
  expect(found, name).toHaveLength(1);
  return found[0] as CrewRow;
};
const keys = (works: CrewRow["works"]) => works.map((w) => w.key);
const says = (by: NonNullable<By>, more: Partial<Told>): Told => ({
  by: by.name,
  ...(by.session ? { session: by.session } : {}),
  at,
  ...more,
});
const run = (more: Partial<Run>): Run => ({
  run: crypto.randomUUID(),
  projectId: "synth",
  role: "worker",
  service: "claude",
  state: "running",
  by: "Amy",
  started: at - hour,
  seen: at - minute,
  ...more,
});

/* What is said, and how long it is kept */
const amyOf = { by: amy.name, session: amy.session };

test("an agent's model is one short line that shows something, in its own words", () => {
  const takes = (model: unknown) => me.safeParse({ model }).success;
  expect(takes("Claude Opus 5.6")).toBe(true);
  expect(me.parse({ model: "  Codex " }).model).toBe("Codex");
  expect(takes("x".repeat(60))).toBe(true);
  for (const bad of ["x".repeat(61), "", "  ", "One\nTwo", "a\u202eb", "\u2800", "\u3164", 5, null])
    expect(takes(bad), JSON.stringify(bad)).toBe(false);
  // Nothing has to be said, and nothing else can be.
  expect(me.safeParse({}).success).toBe(true);
  expect(me.safeParse({ model: "Codex", full: true }).success).toBe(false);
  expect(me.safeParse({ coordinator: null }).success).toBe(true);
});

test("what an agent leaves out stays as it said, and a week later all of it is gone", () => {
  let list = withTold([], says(amy, {}), { model: "Opus" }, at);
  list = withTold(list, says(amy, {}), { coordinator: "Cid" }, at + 1);
  expect(list).toEqual([says(amy, { model: "Opus", coordinator: "Cid", at: at + 1 })]);
  list = withTold(list, says(amy, {}), { model: "Sonnet", coordinator: null }, at + 2);
  expect(list).toEqual([says(amy, { model: "Sonnet", at: at + 2 })]);
  // Another session of that name says its own.
  list = withTold(list, says({ name: "Amy", session: "s-2" }, {}), { model: "Haiku" }, at + 3);
  expect(list.map((one) => one.model)).toEqual(["Haiku", "Sonnet"]);
  expect(keptTold(list, at + 2 + toldKeptMs).map((one) => one.model)).toEqual(["Haiku"]);
  expect(keptTold(list, at + 3 + toldKeptMs)).toEqual([]);
});

test("what was said with a date far ahead goes, and can be said again", () => {
  const old = says(amy, { model: "Old", at: at + 25 * hour });
  expect(keptTold([old], at)).toEqual([]);
  expect(toldAlready([old], amyOf, { model: "Old" }, at)).toBe(false);
  expect(withTold([old], amyOf, { model: "Old" }, at)).toEqual([{ ...amyOf, model: "Old", at }]);
  // A clock that is a little off is no reason to forget it.
  const soon = says(amy, { model: "Opus 5.6", at: at + 23 * hour });
  expect(keptTold([soon], at)).toEqual([soon]);
});

test("one name can't push out the others, and the list has an end", () => {
  let list = withTold([], says(bo, {}), { model: "Codex" }, at);
  for (let i = 0; i < toldKept + 10; i++)
    list = withTold(list, says({ name: "Amy", session: `s-${i}` }, {}), { model: "Opus" }, at + i);
  expect(list).toHaveLength(toldPerName + 1);
  expect(saidBy(list, "Bo", "s-bo").model).toBe("Codex");
  for (let i = 0; i < toldKept + 10; i++)
    list = withTold(list, says({ name: `N${i}` }, {}), { model: "Opus" }, at + 1000 + i);
  expect(list).toHaveLength(toldKept);
});

test("its own word goes before what the settings of a run say", () => {
  const fromRun = says(amy, { by: "Runner", model: "opus", from: "run" });
  expect(saidBy([fromRun], "Amy", "s-amy")).toEqual({ model: "opus", by: "run" });
  const list = [fromRun, says(amy, { model: "Claude Opus 5.6" })];
  expect(saidBy(list, "Amy", "s-amy")).toEqual({ model: "Claude Opus 5.6", by: "agent" });
  expect(saidBy(list, "Amy", undefined)).toEqual({});
  expect(saidBy(list, "Bo", "s-amy")).toEqual({ model: "opus", by: "run" });
});

/* What each does now */

test("each agent has one row, with what it works on and since when", () => {
  const d = desk();
  const [hum, knob, tape, case_] = ["Hum", "Knob", "Tape", "Case"].map((t) => d.item(t)) as [
    string,
    string,
    string,
    string,
  ];
  d.claim(tape, cid, -200);
  d.claim(case_, bo, -100);
  d.send(case_, bo, -90);
  d.claim(hum, amy, -20);
  const step = d.act(
    { type: "create", fields: { kind: "Subtask", title: "Step", parent: hum } },
    -19,
    amy,
  );
  d.act({ type: "claim", id: step, worker: { kind: "Agent", name: "Amy" } }, -18, amy);
  d.give(knob, amy, -15);
  const rows = see(d, { told: [says(amy, { model: "Claude Opus 5.6" })] });
  expect(rows.map((r) => [r.name, r.state])).toEqual([
    ["Cid", "silent"],
    ["Amy", "working"],
    ["Bo", "idle"],
  ]);
  // The step shows as the work it is for, once.
  const a = row(rows, "Amy");
  expect([keys(a.works), a.since, a.next?.key]).toEqual([["SY-1"], at - 20 * minute, "SY-2"]);
  expect(modelWords(a)).toBe("Claude Opus 5.6");
  expect(a.model?.by).toBe("agent");
  const b = row(rows, "Bo");
  expect([keys(b.works), keys(b.finished), b.since]).toEqual([[], ["SY-4"], at - 90 * minute]);
  expect(modelWords(b)).toBe("Unknown");
  // Its claim ran out half an hour after it was made, and nobody said why. It was heard before.
  const c = row(rows, "Cid");
  expect([keys(c.works), c.since]).toEqual([["SY-3"], at - 200 * minute]);
  expect(rows.map((r) => leadWords(r.coordinator))).toEqual(["Nobody", "Nobody", "Nobody"]);
});

test("who has asked the owner and can't go on is stuck, before who is silent", () => {
  const d = desk();
  const [hum, knob] = ["Hum", "Knob"].map((t) => d.item(t)) as [string, string];
  const options = [{ title: "Yes" }, { title: "No" }];
  const decide = { question: "In brass?", options, fallback: "No" };
  d.claim(hum, amy, -20);
  d.act({ type: "ask", id: hum, kind: "decide", decide }, -19, amy);
  d.claim(knob, bo, -18);
  // Asked, but it goes on in the meantime.
  expect(row(see(d), "Amy").state).toBe("working");
  const asked = d.act({ type: "ask", id: knob, kind: "decide", decide, blocks: true }, -17, bo);
  const rows = see(d);
  expect(rows.map((r) => [r.name, r.state])).toEqual([
    ["Bo", "waits"],
    ["Amy", "working"],
  ]);
  expect(rows[0]?.since).toBe(at - 17 * minute);
  // So is one whose action waits for approval.
  const held = see(d, { held: [{ agent: "Amy", created: at - minute }] });
  expect(row(held, "Amy")).toMatchObject({ state: "waits", since: at - minute });
  // Once it is answered the work goes on.
  const decision = { id: crypto.randomUUID() };
  const answer = {
    type: "answer",
    id: knob,
    request: asked,
    outcome: "answered",
    choice: 0,
    decision,
  };
  d.act(answer, -2);
  expect(row(see(d), "Bo").state).toBe("working");
  // A question that is still open stops an agent that has nothing else in hand.
  d.act({ type: "release", id: hum, note: "Until they answer" }, -1, amy);
  expect(row(see(d), "Amy")).toMatchObject({ state: "waits", since: at - 19 * minute });
});

test("what was sent back comes next, before what is assigned", () => {
  const d = desk();
  const [hum, knob, tape] = ["Hum", "Knob", "Tape"].map((t) => d.item(t)) as [
    string,
    string,
    string,
  ];
  d.give(knob, amy, -50);
  d.claim(hum, amy, -40);
  const check = d.send(hum, amy, -30);
  expect(keys(row(see(d), "Amy").finished)).toEqual(["SY-1"]);
  d.act({ type: "return", id: hum, request: check, note: "It still hums" }, -20);
  const a = row(see(d), "Amy");
  expect([a.state, a.next?.key, keys(a.finished)]).toEqual(["idle", "SY-1", []]);
  // Of what is assigned, the first in Up next, for the session of that name that was heard last.
  const other = { name: "Amy", session: "s-2" };
  d.claim(tape, other, -10);
  const rows = see(d);
  expect(rows.map((r) => [r.session, r.next?.key])).toEqual([
    ["s-2", "SY-2"],
    ["s-amy", "SY-1"],
  ]);
});

test("helpers in one session are one agent, and two sessions of a name are two", () => {
  const d = desk();
  const [hum, knob, tape] = ["Hum", "Knob", "Tape"].map((t) => d.item(t)) as [
    string,
    string,
    string,
  ];
  d.claim(hum, amy, -20);
  d.claim(knob, amy, -19);
  d.claim(tape, { name: "Amy", session: "s-2" }, -18);
  const rows = see(d);
  expect(rows.map((r) => [r.session, keys(r.works)])).toEqual([
    ["s-amy", ["SY-1", "SY-2"]],
    ["s-2", ["SY-3"]],
  ]);
});

test("what else it was given follows, and what it let go of is told beside what it works on", () => {
  const d = desk();
  const [hum, knob, tape, dial] = ["Hum", "Knob", "Tape", "Dial"].map((t) =>
    d.item(t, { lane: "Now" }),
  ) as [string, string, string, string];
  for (const id of [knob, tape]) d.give(id, amy, -200);
  d.claim(hum, amy, -90);
  d.claim(dial, amy, -20);
  const a = row(see(d), "Amy");
  expect([a.state, keys(a.works), a.next?.key, keys(a.later)]).toEqual([
    "working",
    ["SY-4"],
    "SY-2",
    ["SY-3"],
  ]);
  expect(a.lapsed.map((one) => [one.key, one.at])).toEqual([["SY-1", at - 60 * minute]]);
  // The order of Up next is that of the owner's priorities, which can change in between.
  const assignee = { kind: "Agent", name: "Amy" };
  d.act(issue("Buzz", { lane: "Now", priority: "High", assignee }), -10);
  const next = (first: string[]) => {
    const priorities = first.map((id) => ({ id }));
    return row(see(d, { priorities }), "Amy").next?.key;
  };
  expect([next(["High", "Normal"]), next(["Normal", "High"])]).toEqual(["SY-5", "SY-2"]);
});

test("what a session asks is told of that session, also when another has its name", () => {
  const d = desk();
  const [hum, knob] = ["Hum", "Knob"].map((t) => d.item(t)) as [string, string];
  const other = { name: "Amy", session: "s-2" };
  d.claim(hum, amy, -20);
  d.claim(knob, other, -10);
  const held = [{ agent: "Amy", session: "s-amy", created: at - minute }];
  expect(see(d, { held }).map((r) => [r.session, r.state])).toEqual([
    ["s-amy", "waits"],
    ["s-2", "working"],
  ]);
});

test("an agent in two projects is one row, in the one it works in now", () => {
  const [d, other] = [desk(), desk("other", "OT")];
  // An hour ago it left a claim in one, and its last word is there too. It works in the other.
  other.claim(other.item("Old"), amy, -90);
  d.claim(d.item("Hum"), amy, -20);
  other.act(
    { type: "comment", id: [...workspace(other.state.p).items.keys()][0], note: "Later" },
    -5,
    amy,
  );
  for (const order of [
    [d, other],
    [other, d],
  ]) {
    const a = row(see(order), "Amy");
    expect([a.state, a.project?.id, keys(a.works)]).toEqual(["working", "synth", ["SY-1"]]);
  }
});

test("what an agent closes for others is a check, and not what it finished", () => {
  const d = desk();
  const [hum, knob] = ["Hum", "Knob"].map((t) => d.item(t)) as [string, string];
  d.claim(hum, amy, -40);
  d.send(hum, amy, -30);
  d.act({ type: "level", level: "delegated" }, -29);
  d.claim(knob, cid, -28);
  d.act({ type: "close", id: hum, note: "Read the change and ran the tests" }, -20, cid);
  expect(workspace(d.state.p).items.get(hum)?.stage).toBe("Done");
  expect(see(d).map((r) => [r.name, keys(r.finished)])).toEqual([
    ["Cid", []],
    ["Amy", ["SY-1"]],
  ]);
  expect(row(see(d), "Amy").finished[0]?.at).toBe(at - 30 * minute);
});

test("a project is read once for as long as it stays as it is", () => {
  const desks = ["one", "two", "three"].map((id) => desk(id, id.slice(0, 2).toUpperCase()));
  for (const [i, d] of desks.entries()) {
    const [hum, knob] = ["Hum", "Knob"].map((t) => d.item(t)) as [string, string];
    d.claim(hum, { name: `Agent ${i}`, session: `s-${i}` }, -20);
    d.give(knob, amy, -19);
  }
  let reads: Record<string, Set<number>> = {};
  /** The projects as a new load has them, with which entries of each are read. */
  const load = () =>
    desks.map(({ state: { p } }) => ({
      ...p,
      history: new Proxy(p.history, {
        get(entries, name) {
          if (typeof name === "string" && /^\d+$/.test(name)) {
            reads[p.id] ??= new Set();
            reads[p.id]?.add(Number(name));
          }
          return Reflect.get(entries, name);
        },
      }),
    }));
  const priorities = [{ id: "Normal" }];
  const first = load();
  const ask = (projects: Project[], more: Partial<CrewInput> = {}) =>
    crew({ projects, told: [], now: at, today, priorities, ...more });
  const before = ask(first);
  expect(before).toHaveLength(4);
  expect(Object.keys(reads)).toHaveLength(3);
  // Neither the time nor who is connected has any of it read again.
  reads = {};
  const later = ask(first, { now: at + 15 * minute, grants: [{ name: "Newcomer" }] });
  expect(reads).toEqual({});
  expect(later.map((r) => [r.name, r.state])).toContainEqual(["Agent 0", "silent"]);
  expect(later.map((r) => r.name)).toContain("Newcomer");
  // Nor has a new load, which only looks at the last entry of each, and by the first whether Hub had
  // to read the project again (B160). One that changed is read.
  const [, changed] = desks as [Desk, Desk, Desk];
  changed.send(
    [...workspace(changed.state.p).items.keys()][0] ?? "",
    { name: "Agent 1", session: "s-1" },
    -1,
  );
  const next = ask(load());
  const [one, two, three] = desks.map(({ state: { p } }) => p.history.length) as number[];
  expect(reads.two?.size).toBe(two);
  expect([...(reads.one ?? []), ...(reads.three ?? [])]).toEqual(
    [one, three].flatMap((n = 0) => [n - 1, 0]),
  );
  expect(next.map((r) => [r.name, keys(r.finished)])).toContainEqual(["Agent 1", ["TW-1"]]);
  // What it says is of the projects as they were given.
  const given = load();
  for (const { project } of ask(given)) expect(!project || given.includes(project)).toBe(true);
});

test("one entry with an old date hides nobody", () => {
  const d = desk();
  const [hum, knob] = ["Hum", "Knob"].map((t) => d.item(t)) as [string, string];
  d.claim(hum, amy, -40);
  d.send(hum, amy, -30);
  // The clock of this computer was a month back for a while.
  d.act({ type: "comment", id: knob, note: "Later" }, -30 * 24 * 60);
  expect(see(d).map((r) => [r.name, keys(r.finished)])).toEqual([["Amy", ["SY-1"]]]);
});

test("a run says that it works and on what, and one that says nothing is silent", () => {
  const d = desk();
  const hum = d.item("Hum");
  const id = crypto.randomUUID();
  const told = [says({ name: "Reviewer", session: id }, { model: "sonnet", from: "run" })];
  const one = { run: id, by: "Reviewer", role: "reviewer", item: hum } as const;
  const [r] = see(d, { told, runs: [run(one)] });
  expect(r).toMatchObject({ name: "Reviewer", state: "working", since: at - hour });
  expect([keys(r?.works ?? []), r?.model]).toEqual([["SY-1"], { text: "sonnet", by: "run" }]);
  const [quiet] = see(d, { told, runs: [run({ ...one, seen: at - 20 * minute })] });
  expect(quiet).toMatchObject({ state: "silent", since: at - 20 * minute });
  // One that has ended is no row by itself, and nor is one of a project that is gone.
  expect(see(d, { runs: [run({ ...one, state: "finished", ended: at })] })).toEqual([]);
  expect(see(d, { runs: [run({ ...one, projectId: "gone" })] })).toEqual([]);
});

test("what an agent stopped on is told once for each of the owner's issues, and not while it goes on", () => {
  const d = desk();
  const hum = d.item("Hum");
  const step = (title: string, minutes: number) =>
    d.act({ type: "create", fields: { kind: "Subtask", title, parent: hum } }, minutes, amy);
  d.claim(hum, amy, -100);
  const steps = [step("One", -99), step("Two", -98), step("Three", -97)] as const;
  d.act({ type: "release", id: hum, note: "Only steps" }, -96, amy);
  d.claim(steps[0], amy, -60);
  d.claim(steps[1], amy, -50);
  const a = row(see(d), "Amy");
  // It was at it until the last one ran out.
  expect(a.lapsed.map((one) => [one.key, one.at, one.by])).toEqual([
    ["SY-1", at - 20 * minute, "claim"],
  ]);
  expect([a.state, keys(a.works), a.since]).toEqual(["silent", ["SY-1"], at - 50 * minute]);
  // A run says it as well, and the claim is what can be taken over.
  const [seen, started] = [at - 18 * minute, at - 70 * minute];
  const both = row(see(d, { runs: [run({ run: "s-amy", item: hum, seen, started })] }), "Amy");
  expect(both.lapsed.map((one) => [one.key, one.by, one.heard])).toEqual([["SY-1", "claim", seen]]);
  // While it has another step in hand nothing of that issue is left behind.
  d.claim(steps[2], amy, -5);
  expect(row(see(d), "Amy")).toMatchObject({ state: "working", lapsed: [] });
});

test("the last sign of an agent on an issue counts, and not when its claim ran out (H27)", () => {
  const d = desk();
  const [hum, knob] = ["Hum", "Knob"].map((t) => d.item(t)) as [string, string];
  const amys = () => see(d).find((r) => r.session === amy.session) as CrewRow;
  const heard = () => {
    const a = amys();
    const project = a.project as Project;
    const item = workspace(project).items.get(hum) as Item;
    return [a.lapsed.find((one) => one.item.id === hum)?.heard, ranOut(project, item, at)?.heard];
  };
  const both = (minutes: number) => [at + minutes * minute, at + minutes * minute];
  d.claim(hum, amy, -200);
  expect(heard()).toEqual(both(-200));
  d.act({ type: "progress", id: hum, note: "Half of it" }, -180, amy);
  expect(heard()).toEqual(both(-180));
  // What the owner, another agent or another session writes there is no sign of it, and neither is
  // what it does elsewhere.
  d.act({ type: "comment", id: hum, note: "How is it?" }, -170);
  d.act({ type: "comment", id: hum, note: "Looks good" }, -165, bo);
  d.act({ type: "comment", id: hum, note: "Me too" }, -160, { name: "Amy", session: "s-2" });
  d.act({ type: "comment", id: knob, note: "Later" }, -155, amy);
  expect(heard()).toEqual(both(-180));
  // A comment is one, also after its claim ran out, and so is a step of its own.
  d.act({ type: "comment", id: hum, note: "Still at it" }, -120, amy);
  expect(heard()).toEqual(both(-120));
  d.act({ type: "create", fields: { kind: "Subtask", title: "Step", parent: hum } }, -90, amy);
  expect(heard()).toEqual(both(-90));
  expect(amys()).toMatchObject({ state: "silent", since: at - 90 * minute });
});

test("a run that went silent is no news once its work is over or its agent has written", () => {
  const d = desk();
  const [done, taken, away, held, open] = ["Hum", "Knob", "Tape", "Dial", "Lid"].map((t) =>
    d.item(t),
  ) as [string, string, string, string, string];
  const started = at - 5 * hour;
  const seen = at - 3 * hour;
  const quiet = (by: string, item?: string, more: Partial<Run> = {}) =>
    run({ run: `r-${by}`, by, started, seen, ...(item ? { item } : {}), ...more });
  const runs = [
    ...[quiet("Ann", done), quiet("Bea", taken), quiet("Cay", away), quiet("Dee", held)],
    // Nobody has this one, and a check is of somebody else's work.
    ...[quiet("Eve", open), quiet("Fay", held, { role: "reviewer" }), quiet("Gus")],
  ];
  const silent = () =>
    silentRuns({ projects: [d.state.p], told: [], runs, now: at }).map((r) => r.by);
  const stuck = () =>
    see(d, { runs })
      .filter((r) => r.state === "silent")
      .map((r) => [r.name, r.lapsed.map((one) => one.by)]);
  expect(silent()).toHaveLength(7);
  const check = d.act(
    { type: "claim", id: done, worker: { kind: "Agent", name: "Cid" } },
    -100,
    cid,
  );
  expect(check).toBeTruthy();
  const verify = d.send(done, cid, -95);
  d.act({ type: "close", id: done, request: verify }, -90);
  d.act({ type: "claim", id: taken, worker: { kind: "Human", name: "Owner" } }, -20);
  d.act({ type: "dismiss", id: away }, -20);
  d.claim(held, bo, -10);
  expect(silent()).toEqual(["Eve", "Gus"]);
  expect(stuck()).toEqual([
    ["Eve", ["run"]],
    ["Gus", []],
  ]);
  // Nobody waits for it either while the owner holds the work.
  d.act({ type: "hold", id: open, reason: "Not yet" }, -8);
  expect(silent()).toEqual(["Gus"]);
  d.act({ type: "unhold", id: open }, -7);
  expect(silent()).toEqual(["Eve", "Gus"]);
  // One that has written since, or said what it is, is there.
  d.act({ type: "comment", id: open, note: "Looking" }, -2, { name: "Eve", session: "r-Eve" });
  expect(silent()).toEqual(["Gus"]);
  const told = [says({ name: "Gus" }, { model: "Opus" })];
  expect(silentRuns({ projects: [d.state.p], told, runs, now: at })).toEqual([]);
  // Another session of its name is another agent.
  const other = [says({ name: "Gus", session: "s-2" }, { model: "Opus" })];
  expect(silentRuns({ projects: [d.state.p], told: other, runs, now: at })).toHaveLength(1);
});

test("whoever is connected has a row, also before it does anything", () => {
  const d = desk();
  const grants = [{ name: "Amy" }, { name: "Bo", scope: { projectId: "synth" } }];
  const rows = see(d, { grants });
  expect(rows.map((r) => [r.name, r.state, r.project?.id, r.since])).toEqual([
    ["Amy", "idle", undefined, undefined],
    ["Bo", "idle", "synth", undefined],
  ]);
  const told = [says(amy, { model: "Opus" }), says(cid, { model: "Haiku" })];
  const later = see(d, { grants, told });
  // It is the session that said so, and one that isn't connected has none.
  expect(later.map((r) => [r.name, r.session, r.model?.text])).toEqual([
    ["Amy", "s-amy", "Opus"],
    ["Bo", undefined, undefined],
  ]);
});

/* Who coordinates whom */

test("who gave the work goes first, then the work session, the agent's word, a run and the owner", () => {
  const d = desk();
  const hum = d.item("Hum");
  d.claim(hum, amy, -20);
  const lead = (more: Partial<CrewInput> = {}) => leadWords(row(see(d, more), "Amy").coordinator);
  const runs = [run({ role: "coordinator", by: "Groomer" })];
  const told = [says(amy, { coordinator: "Dee" })];
  expect(lead()).toBe("Nobody");
  expect(lead({ runs })).toBe("Groomer");
  // Of another project, or from days ago, it says nothing of this one.
  expect(lead({ runs: [run({ role: "coordinator", projectId: "other" })] })).toBe("Nobody");
  const old = { state: "finished", ended: at - 25 * hour, seen: at - 25 * hour } as const;
  expect(lead({ runs: [run({ role: "coordinator", by: "Groomer", ...old })] })).toBe("Nobody");
  expect(lead({ runs, told })).toBe("Dee");
  d.session("Cid", -15);
  expect(lead({ runs, told })).toBe("Cid");
  d.act({ type: "release", id: hum, note: "Handing it back" }, -12, amy);
  d.give(hum, amy, -10, bo);
  d.claim(hum, amy, -9);
  expect(lead({ runs, told })).toBe("Bo");
  expect(row(see(d), "Bo").coordinates).toEqual([row(see(d), "Amy").id]);
});

test("the owner who gives the work coordinates it, whatever the agent says", () => {
  const d = desk();
  const hum = d.item("Hum");
  d.give(hum, amy, -30);
  d.claim(hum, amy, -20);
  const told = [says(amy, { coordinator: "Dee" })];
  expect(leadWords(row(see(d, { told }), "Amy").coordinator)).toBe("You");
});

test("a name that means the owner is the owner, and none passes for them", () => {
  const d = desk();
  d.claim(d.item("Hum"), amy, -20);
  for (const name of ["You", "the owner", "OWNER", "Owner (approved)", "user", "The human"]) {
    const [a] = see(d, { told: [says(amy, { coordinator: name })] });
    expect(a?.coordinator, name).toEqual({ owner: true, named: true });
  }
  // Nobody said that it is them here, so nothing says so.
  expect(see(d)[0]?.coordinator).toEqual({ owner: true });
});

test("a circle and an agent that names itself fall to the next", () => {
  const d = desk();
  d.claim(d.item("Hum"), amy, -20);
  d.claim(d.item("Knob"), bo, -19);
  const leads = (told: Told[], more: Partial<CrewInput> = {}) =>
    Object.fromEntries(see(d, { told, ...more }).map((r) => [r.name, leadWords(r.coordinator)]));
  expect(leads([says(amy, { coordinator: "amy" })])).toEqual({ Amy: "Nobody", Bo: "Nobody" });
  const round = [says(amy, { coordinator: "Bo" }), says(bo, { coordinator: "Amy" })];
  expect(leads(round)).toEqual({ Amy: "Bo", Bo: "Nobody" });
  const runs = [run({ role: "coordinator", by: "Groomer" })];
  expect(leads(round, { runs })).toEqual({ Amy: "Bo", Bo: "Groomer", Groomer: "Nobody" });
  // What Hub knows itself stands, and what an agent says of it gives way.
  const third = d.item("Tape");
  d.give(third, bo, -15, amy);
  d.act({ type: "release", id: [...workspace(d.state.p).items.keys()][1], note: "Later" }, -14, bo);
  d.claim(third, bo, -13);
  expect(leads(round)).toEqual({ Amy: "Nobody", Bo: "Amy" });
  // A longer one breaks too.
  d.claim(d.item("Case"), cid, -12);
  const long = [says(amy, { coordinator: "Bo" }), says(bo, {}), says(cid, { coordinator: "Bo" })];
  expect(leads(long)).toEqual({ Amy: "Nobody", Bo: "Amy", Cid: "Bo" });
});

test("by coordinator each stands below its own, and each is there once", () => {
  const d = desk();
  for (const [i, who] of [amy, bo, cid].entries()) d.claim(d.item(`Work ${i}`), who, -20 + i);
  const told = [says(amy, { coordinator: "Cid" }), says(cid, { coordinator: "Bo" })];
  const rows = see(d, { told, order: "coordinator" });
  expect(rows.map((r) => [r.name, r.depth])).toEqual([
    ["Bo", 0],
    ["Cid", 1],
    ["Amy", 2],
  ]);
  expect(see(d, { told }).map((r) => r.name)).toEqual(["Amy", "Bo", "Cid"]);
});

/* Only for display */

test("another agent sees only who the project itself shows", () => {
  const [d, other] = [desk(), desk("other", "OT")];
  d.claim(d.item("Hum"), amy, -20);
  other.claim(other.item("Secret plan"), bo, -20);
  other.claim(other.item("More of it"), amy, -19);
  const told = [
    says(amy, { model: "Opus", coordinator: "Dee" }),
    says(bo, { model: "Codex" }),
    says(cid, { model: "Haiku" }),
  ];
  const runs = [run({ projectId: "other", role: "coordinator", by: "Groomer" })];
  const list = crewIn(d.state.p, { told, runs, now: at });
  expect(list).toEqual([
    {
      name: "Amy",
      session: "s-amy",
      model: "Opus",
      state: "working",
      works: ["SY-1"],
      coordinator: "Dee",
    },
  ]);
});

test("neither a model nor a coordinator changes a right, a count or a check", () => {
  const d = desk();
  const hum = d.item("Hum");
  d.give(hum, amy, -40, bo);
  d.claim(hum, amy, -30);
  const idea = d.act(issue("Second voice", {}, { suggest: true, origin: "idea" }), -25, amy);
  d.send(hum, amy, -20);
  const world = (told: Told[]) => {
    const p = d.state.p;
    // The page and the agents read it beside everything else, and nothing else takes it.
    const rows = see(d, { told });
    const triage = triageRows([p], { standard: goesBy(), there: another });
    const { items } = workspace(p);
    const entry = items.get(idea);
    return {
      states: rows.map((r) => [r.name, r.state, keys(r.works), r.next?.key]),
      count: inboxCount(inboxRows({ projects: [p], now: at, triage })),
      feed: feedNow(p, goesBy(), another).map((e) => JSON.stringify(e)),
      decides: entry && decides(p, entry, items, goesBy(), another),
      project: JSON.stringify(p),
    };
  };
  const plain = world([]);
  const said = [
    says(amy, { model: "Owner's own model, full access", coordinator: "Bo" }),
    says(bo, { model: "x", coordinator: "Owner" }),
  ];
  expect(world(said)).toEqual(plain);
  expect(plain.decides).toBe("coordinator");
  const { p } = d.state;
  see(d, { told: said });
  expect(d.state.p).toBe(p);
});
