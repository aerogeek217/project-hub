import { type Project, project } from "../../packages/contracts";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { applyWork } from "../../packages/core/work";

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
