import { type Project, project } from "../../packages/contracts";
import type { PullsRequest, PullsResult } from "../../packages/contracts/pulls";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { applyWork } from "../../packages/core/work";
export const samples: Project[] = [
  {
    id: "synth",
    tags: ["Audio", "Prototype"],
    title: "Pocket Synth",
    categories: ["Electronics"],
    status: "Active",
    brief: "Tune the oscillator and test the new filter circuit.",
  },
  {
    id: "bench",
    tags: ["Studio"],
    title: "Oak Workbench",
    categories: ["Woodworking"],
    status: "Active",
    brief: "Dry-fit the base before cutting the mortises.",
  },
  {
    id: "orbit",
    tags: ["Simulation"],
    title: "Orbit Simulator",
    categories: ["Software"],
    status: "Planned",
    brief: "Compare numerical solvers for elliptical orbits.",
  },
  {
    id: "lamp",
    tags: ["Studio", "Prototype"],
    title: "Fold Desk Lamp",
    categories: ["3D printing"],
    status: "Paused",
    brief: "Waiting for the brass pivot hardware.",
  },
  {
    id: "keys",
    tags: ["Studio", "Input"],
    title: "Macro Pad",
    categories: ["Electronics"],
    status: "Active",
    brief: "Map the rotary encoder to timeline controls.",
  },
  {
    id: "shelf",
    tags: ["Storage"],
    title: "Modular Shelving",
    categories: ["Woodworking"],
    status: "Planned",
    brief: "Measure the studio wall and lay out the bays.",
  },
].map(({ id, ...p }) =>
  project.parse({
    ...p,
    id,
    revision: 1,
    history: [
      { revision: 1, at: "2026-01-01T12:00:00.000Z", actor: "Owner", before: null, after: p },
    ],
  }),
);

/** IDs in the demo are fixed, so a request keeps its ID across reloads until the first write. */
const demoId = (n: number) => `b6000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/**
 * The demo's projects: the samples, with a question and a check from an agent
 * that doesn't exist, on Macro Pad, so the owner can try answering both (B60).
 * Written with the rules every write follows, some minutes before `now`.
 */
export function demoProjects(now: Date): Project[] {
  const builder = { client: "demo/builder", agent: "Builder" };
  const worker = { kind: "Agent", name: "Builder" } as const;
  const map = demoId(1);
  const label = demoId(2);
  const steps: [minutes: number, id: number, action: WorkInput, by?: typeof builder][] = [
    [300, 1, { type: "create", fields: { kind: "Issue", title: "Map the rotary encoder" } }],
    [299, 2, { type: "create", fields: { kind: "Issue", title: "Label the function row" } }],
    [70, 3, { type: "claim", id: label, worker }, builder],
    [
      45,
      4,
      {
        type: "review",
        id: label,
        note: "The function row now has printed labels, and the spare key is marked.",
        release: true,
        verify: {
          test: "Plug the pad in and press each key of the top row once.",
          expected: "Every label matches what its key does, and the spare key does nothing.",
          build: "D:\\Projects\\Macro Pad\\labels-v2.pdf",
          evidence: "Printed one sheet and checked all eight labels against the key map.",
          checks: "The key map test passes.",
          remaining: "Cut the final sheet in matt vinyl.",
        },
      },
      builder,
    ],
    [30, 5, { type: "claim", id: map, worker }, builder],
    [
      10,
      6,
      {
        type: "ask",
        id: map,
        kind: "decide",
        blocks: true,
        decide: {
          question: "What should the encoder control first?",
          why: "The knob can do one thing until the second layer is built.",
          options: [
            {
              title: "Timeline scrubbing",
              for: "It is what the brief asks for, and the knob suits fine steps.",
              against: "Works only in the video editor.",
              effort: "About an hour",
            },
            {
              title: "Volume",
              for: "Works everywhere at once.",
              against: "The keyboard has volume keys already.",
              effort: "Ten minutes",
            },
          ],
          recommend: 0,
          fallback: "I map timeline scrubbing and leave volume for the second layer.",
        },
      },
      builder,
    ],
  ];
  return samples.map((sample) => {
    if (sample.id !== "keys") return sample;
    return steps.reduce(
      (p, [minutes, id, action, by]) =>
        applyWork(
          p,
          workCommand.parse({
            requestId: demoId(id),
            projectId: p.id,
            expectedRevision: p.revision,
            action,
          }),
          by?.client ?? "demo-owner",
          new Date(now.getTime() - minutes * 60_000),
          by?.agent,
        ),
      sample,
    );
  });
}

/** When the demo last pretended to read, so its sample has an age. */
let demoRead: number | undefined;
/**
 * One made-up pull request, on the demo's sample check (B67). Everything else in
 * the demo has no repository linked. Nothing is ever contacted.
 */
export function demoPulls(input: PullsRequest, now: number): PullsResult {
  const label = demoId(2);
  const asked = "itemIds" in input ? input.itemIds : undefined;
  if (input.projectId !== "keys" || !asked?.includes(label))
    return { access: "unlinked", rows: [], more: 0 };
  demoRead = "refresh" in input && input.refresh ? now : (demoRead ?? now - 2 * 60_000);
  const at = demoRead;
  const pull = {
    number: 12,
    title: "Print labels for the function row",
    author: "sample-builder",
    branch: "function-row-labels",
    state: "open" as const,
    sha: "b67".padEnd(40, "0"),
    items: [label],
    at,
    checks: { at, passed: 3, skipped: 0, neutral: 0, running: 0, failed: 0, failing: [] },
  };
  const row = { number: 12, linked: { by: "Builder" }, pull };
  return { access: "on", repo: "demo/sample", at, rows: [row], more: 0, linked: true };
}
