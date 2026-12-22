import { type Project, project } from "../../packages/contracts";
import type { PullsRequest, PullsResult } from "../../packages/contracts/pulls";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { requirements } from "../../packages/core/requirements";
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
 * that doesn't exist, on Macro Pad, so the owner can try answering both (B60),
 * and a few requirements there, one of them checked and one put off (B62).
 * Written with the rules every write follows, some minutes before `now`.
 */
export function demoProjects(now: Date): Project[] {
  const builder = { client: "demo/builder", agent: "Builder" };
  const worker = { kind: "Agent", name: "Builder" } as const;
  const map = demoId(1);
  const label = demoId(2);
  const [knob, driver, wireless] = [demoId(7), demoId(8), demoId(9)];
  type Step = WorkInput | ((p: Project) => WorkInput);
  const steps: [minutes: number, id: number, action: Step, by?: typeof builder][] = [
    [
      310,
      7,
      {
        type: "requirement",
        fields: {
          title: "Scrub the timeline with the knob",
          statement: "The knob moves through the timeline without a hand on the mouse.",
          criteria: [
            { text: "One click of the knob moves one frame" },
            { text: "Pressing the knob plays and stops" },
          ],
        },
      },
    ],
    [
      309,
      8,
      {
        type: "requirement",
        fields: {
          title: "Work with no driver to install",
          criteria: [{ text: "A computer that has never seen the pad takes its keys at once" }],
        },
      },
    ],
    [308, 9, { type: "requirement", fields: { title: "Work over Bluetooth" } }],
    [
      307,
      10,
      {
        type: "requirement",
        fields: { title: "Keep the whole key map in one file", for: "technical" },
      },
    ],
    [306, 11, { type: "requirement", id: wireless, state: "deferred" }],
    [
      305,
      12,
      (p) => {
        const wording = requirements(p).get(driver)?.wording ?? 1;
        return { type: "verify", requests: [], requirements: [{ id: driver, wording, met: true }] };
      },
    ],
    [
      300,
      1,
      {
        type: "create",
        fields: { kind: "Issue", title: "Map the rotary encoder" },
        cites: [knob],
      },
    ],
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
        // The samples get their keys as they load, so this is the folder Hub names by a project's ID.
        images: (["before", "after"] as const).map((side) => ({
          folder: "project-keys",
          name: `MP-2-${side}.png`,
          digest: side === "after" ? "b61a".padEnd(64, "0") : "b61b".padEnd(64, "0"),
          side,
          pair: "Function row",
        })),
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
            action: typeof action === "function" ? action(p) : action,
          }),
          by?.client ?? "demo-owner",
          new Date(now.getTime() - minutes * 60_000),
          by?.agent,
          { standard: undefined, pick: false },
        ),
      sample,
    );
  });
}

const demoKeys = ["Undo", "Redo", "Cut", "Copy", "Paste", "Save", "Play", "Spare"];
/** The pictures on the demo's sample check (B61), drawn here: eight blank keys, or the same with their labels. */
export function demoPicture(labelled: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 700;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("No canvas");
  const box = (x: number, y: number, w: number, h: number, r: number, colour: string) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  ctx.fillStyle = "#d8d2c6";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  box(90, 80, 1020, 540, 36, "#23282b");
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "600 44px sans-serif";
  demoKeys.forEach((key, i) => {
    const x = 135 + (i % 4) * 236;
    const y = 125 + Math.floor(i / 4) * 236;
    box(x, y, 222, 214, 22, "#0f1214");
    box(x + 10, y + 8, 202, 190, 18, "#3a4246");
    if (!labelled) return;
    ctx.fillStyle = key === "Spare" ? "#f0b45c" : "#f4f1ea";
    ctx.fillText(key, x + 111, y + 103);
  });
  const encoded = canvas.toDataURL("image/png").split(",")[1];
  if (!encoded) throw Error("Not drawn");
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  return { bytes, type: "png" as const, width: canvas.width, height: canvas.height };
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
