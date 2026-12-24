import { expect, test } from "vitest";
import { type Project, project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { openCount } from "../packages/core/issuesPage";
import { noteSearch, paletteSearch } from "../packages/core/shell";
import { applyWork } from "../packages/core/work";

const now = new Date(2026, 2, 14, 12);
const [active, paused] = [crypto.randomUUID(), crypto.randomUUID()];
function fixture(_id: string, title: string, status: string, key?: string) {
  const fields = { title, status };
  return project.parse({
    ...fields,
    id: crypto.randomUUID(),
    key,
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
function run(p: Project, action: WorkInput, requestId = crypto.randomUUID()) {
  const cmd = workCommand.parse({
    projectId: p.id,
    requestId,
    expectedRevision: p.revision,
    action,
  });
  return applyWork(p, cmd, "owner", now);
}
function synth() {
  let p = fixture("synth", "Pocket Synth", active, "PS");
  const sweep = crypto.randomUUID();
  for (const [fields, id] of [
    [{ kind: "Epic", title: "Audio" }],
    [{ kind: "Issue", title: "Filter sweep" }, sweep],
    [{ kind: "Issue", title: "Tune the oscillator", stage: "Done" }],
    [{ kind: "Subtask", title: "Solder the jack", parent: sweep }],
  ] as const)
    p = run(p, { type: "create", fields: fields as never }, id);
  return p;
}

test("open work counts issues and subtasks that are not Done (B30, B58)", () => {
  const p = synth();
  expect(openCount(p)).toBe(2);
  expect(openCount(fixture("lamp", "Desk lamp", paused))).toBe(0);
});

test("palette finds an exact item key first, then projects, then item titles (B30)", () => {
  const p = synth();
  const lamp = fixture("lamp", "Filter lamp", active, "FL");
  expect(paletteSearch([lamp, p], "  ")).toEqual([]);
  const byKey = paletteSearch([lamp, p], "ps-2");
  expect(byKey[0]).toMatchObject({ kind: "item", key: "PS-2" });
  expect(byKey[0]?.kind === "item" && byKey[0].item.title).toBe("Filter sweep");
  const hits = paletteSearch([lamp, p], "filter");
  expect(hits.map((h) => (h.kind === "item" ? h.key : h.project.title))).toEqual([
    "Filter lamp",
    "PS-2",
  ]);
  expect(paletteSearch([lamp, p], "pocket").map((h) => h.kind)).toEqual(["project"]);
  expect(paletteSearch([lamp, p], "o", 2)).toHaveLength(2);
});

test("palette notes: Hub's own documents by title or kind, from three characters (B66)", () => {
  let p = synth();
  for (const [kind, title] of [
    ["Decision", "Filter choice"],
    ["Requirement", "Case size"],
    ["Decision", "Knob filter colour"],
  ] as const)
    p = run(p, { type: "document", fields: { kind, title, body: "Synthetic", source: 1 } });
  const lamp = fixture("lamp", "Desk lamp", active, "DL");
  expect(noteSearch([lamp, p], "fi")).toEqual([]);
  expect(noteSearch([lamp, p], "filter").map((h) => [h.title, h.project.title])).toEqual([
    ["Knob filter colour", "Pocket Synth"],
    ["Filter choice", "Pocket Synth"],
  ]);
  expect(noteSearch([p], "requirement").map((h) => h.title)).toEqual(["Case size"]);
  expect(noteSearch([p], "decision", 1)).toHaveLength(1);
  expect(noteSearch([p], "synthetic")).toEqual([]);
});

test("palette lists keys as they are typed, by number, under retired prefixes, open work first", () => {
  const p = synth();
  // A bare prefix lists the project's items newest first; digits narrow it in number order.
  const keys = (hits: ReturnType<typeof paletteSearch>) =>
    hits.map((h) => (h.kind === "item" ? h.key : h.project.title));
  expect(keys(paletteSearch([p], "ps-"))).toEqual(["PS-4", "PS-3", "PS-2", "PS-1"]);
  let big = fixture("big", "Big list", active, "AB");
  for (let i = 1; i <= 12; i++)
    big = run(big, { type: "create", fields: { kind: "Issue", title: `Step ${i}` } as never });
  expect(keys(paletteSearch([big], "ab-1"))).toEqual(["AB-1", "AB-10", "AB-11", "AB-12"]);
  expect(keys(paletteSearch([big], "AB-", 30))).toHaveLength(12);
  // A number alone finds that item in every project with keys.
  expect(keys(paletteSearch([p, big], "2"))).toEqual(["PS-2", "AB-2", "AB-12"]);
  expect(keys(paletteSearch([p, big], "#3"))).toEqual(["PS-3", "AB-3"]);
  // A key typed under a retired prefix still opens the item, shown under today's key.
  const renamed = project.parse({
    ...p,
    history: [
      { ...p.history[0], after: { ...p.history[0]?.after, key: "OLD" } },
      ...p.history.slice(1),
    ],
  });
  expect(keys(paletteSearch([renamed], "old-2"))).toEqual(["PS-2"]);
  // Key and title search together; open work comes before Done.
  const tuned = run(p, {
    type: "create",
    fields: { kind: "Issue", title: "Tune the filter" } as never,
  });
  expect(keys(paletteSearch([tuned], "tune"))).toEqual(["PS-5", "PS-3"]);
  expect(keys(paletteSearch([tuned], "ps-2 filter"))).toEqual(["PS-2"]);
});
