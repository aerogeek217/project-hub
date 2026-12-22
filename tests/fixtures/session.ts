import { type Project, project } from "../../packages/contracts";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { applyWork } from "../../packages/core/work";
import { noDefault } from "./levels";

/** Projects with a work session, written by the rules every write follows (PH-9). */
export const nine = Date.parse("2026-12-21T14:00:00.000Z");
type Step = [minutes: number, action: WorkInput, by?: typeof builder];
const builder = { client: "demo/builder", agent: "Builder" };
const worker = { kind: "Agent", name: "Builder" } as const;
const id = (n: number) => `b9000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Writes to a project with the rules every write follows, each some minutes after nine. */
function written(steps: Step[]): Project {
  const fields = {
    title: "Pocket Synth",
    categories: [],
    tags: [],
    status: "Active",
    brief: "Tune.",
  };
  let p: Project = project.parse({
    ...fields,
    id: "synth",
    key: "PS",
    revision: 1,
    history: [
      { revision: 1, at: "2026-01-01T12:00:00.000Z", actor: "Owner", before: null, after: fields },
    ],
  });
  for (const [n, [minutes, action, by]] of steps.entries())
    p = applyWork(
      p,
      workCommand.parse({
        projectId: p.id,
        requestId: id(n + 1),
        expectedRevision: p.revision,
        action,
      }),
      by?.client ?? "demo-owner",
      new Date(nine + minutes * 60_000),
      by?.agent,
      noDefault,
    );
  return p;
}
const issue = (title: string): WorkInput => ({ type: "create", fields: { kind: "Issue", title } });
const terms = {
  session: id(4),
  objective: "Check the parser",
  verification: "The parser tests pass",
  minutes: 100,
  checkpoint: 20,
};
const assign = (item: string): WorkInput => ({
  type: "assign",
  id: item,
  to: worker,
  was: null,
  terms,
});
/** Three pieces of work in a session of two hours: one delivered, one silent, one never started. */
const evening: Step[] = [
  [-10, issue("Filter sweep")],
  [-9, issue("Knob labels")],
  [-8, issue("Case drawing")],
  [
    0,
    {
      type: "session",
      action: {
        type: "start",
        objectives: ["Ship the filter"],
        coordinator: null,
        timeZone: "America/New_York",
        length: { type: "minutes", minutes: 120 },
      },
    },
  ],
  [1, assign(id(1))],
  [1, assign(id(2))],
  [1, assign(id(3))],
  [2, { type: "claim", id: id(1), worker }, builder],
  [2, { type: "claim", id: id(2), worker }, builder],
  [
    20,
    {
      type: "review",
      id: id(1),
      note: "Sweeps cleanly",
      candidate: "abc1234",
      release: true,
      concerns: ["skipped-tests"],
      verify: { evidence: "Commit abc1234", checks: "Scope trace", remaining: "Windows build" },
    },
    builder,
  ],
];

export const quiet = () => written([[0, issue("Filter sweep")]]);
export const ended = () => written(evening);
/** The owner accepted the delivered work hours after the session. */
export const updated = () => written([...evening, [300, { type: "close", id: id(1) }]]);
/** An open session with every way its work can stand, at a quarter to ten (PH-5). */
const others = ["Tester", "Helper", "Closer"].map((name) => ({
  client: `demo/${name.toLowerCase()}`,
  agent: name,
}));
const [tester, helper, closer] = others as [typeof builder, typeof builder, typeof builder];
const give = (item: string, to: string | null, more: object = {}): WorkInput => ({
  type: "assign",
  id: item,
  to: to ? { kind: "Agent", name: to } : null,
  was: null,
  terms: { ...terms, session: id(8), checkpoint: null, ...more },
});
const morning: Step[] = [
  [-10, issue("Filter sweep")],
  [-9, issue("Knob labels")],
  [-8, issue("Case drawing")],
  [-7, issue("Midi clock")],
  [-6, issue("Power switch")],
  [-5, issue("Panel art")],
  [
    -4,
    {
      type: "create",
      fields: { kind: "Issue", title: "Front panel", dependencies: [id(5)] },
    },
  ],
  [
    0,
    {
      type: "session",
      action: {
        type: "start",
        objectives: ["Ship the filter", "Order the case"],
        coordinator: { kind: "Agent", name: "Lead" },
        timeZone: "America/New_York",
        length: { type: "minutes", minutes: 120 },
      },
    },
  ],
  [1, give(id(1), "Builder", { minutes: 60, checkpoint: 30 })],
  [1, give(id(2), "Tester", { minutes: 180, reassess: 60 })],
  [1, give(id(3), "Helper", { minutes: 90, checkpoint: 20 })],
  [1, give(id(4), "Closer", { minutes: 30 })],
  [1, give(id(5), "Builder", { minutes: 40 })],
  [1, give(id(7), "Builder", { minutes: 45 })],
  [2, { type: "claim", id: id(1), worker }, builder],
  [2, { type: "claim", id: id(2), worker: { kind: "Agent", name: "Tester" } }, tester],
  [2, { type: "claim", id: id(3), worker: { kind: "Agent", name: "Helper" } }, helper],
  [2, { type: "claim", id: id(4), worker: { kind: "Agent", name: "Closer" } }, closer],
  [2, { type: "claim", id: id(5), worker }, builder],
  [25, { type: "progress", id: id(1), note: "Sweeps, with a click" }, builder],
  [26, { type: "progress", id: id(2), note: "Half the labels" }, tester],
  [
    27,
    {
      type: "review",
      id: id(4),
      note: "Clock is steady",
      release: true,
      verify: { evidence: "Commit def5678", checks: "Scope trace", remaining: "None" },
    },
    closer,
  ],
  [
    28,
    {
      type: "review",
      id: id(5),
      note: "Switch fits",
      release: true,
      verify: { evidence: "Commit aaa1111", checks: "By hand", remaining: "None" },
    },
    builder,
  ],
  [40, { type: "close", id: id(5) }],
];
export const running = () => written(morning);
/** The same with one more report, ten minutes on. */
export const reported = () =>
  written([...morning, [54, { type: "progress", id: id(1), note: "No click any more" }, builder]]);
