import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { itemNumbers } from "../packages/core/keys";
import { type KnownKey, keyParts, knownKeys } from "../packages/core/keyText";
import { TriageDesk } from "./fixtures/triage-desk";

/* Keys in text as links (B127, W21). Synthetic projects in memory only. */

const known: KnownKey = (key) =>
  /^(PH-(48|49|50)|A1-7)$/.test(key) ? { project: "hub", item: key } : undefined;
/** The keys found, as they stand in the text. Together the parts always are the text. */
const found = (text: string, look = known) => {
  const parts = keyParts(text, look);
  expect(parts.map((part) => part.text).join("")).toBe(text);
  expect(parts.every((part) => part.text)).toBe(true);
  return parts.flatMap((part) => (part.to ? [part.text] : []));
};

test("text is split into words and the keys that exist", () => {
  expect(keyParts("See PH-48, then PH-49.", known)).toEqual([
    { text: "See " },
    { text: "PH-48", to: { project: "hub", item: "PH-48" } },
    { text: ", then " },
    { text: "PH-49", to: { project: "hub", item: "PH-49" } },
    { text: "." },
  ]);
  expect(keyParts("", known)).toEqual([]);
  expect(keyParts("Nothing here", known)).toEqual([{ text: "Nothing here" }]);
  // What nobody knows stays text, and doesn't cut the text up.
  expect(keyParts("Like PH-999 and UTF-8", known)).toEqual([{ text: "Like PH-999 and UTF-8" }]);
});

test("a key is found in any case and beside punctuation", () => {
  for (const text of [
    "PH-48",
    "ph-48",
    "Ph-48",
    "(PH-48)",
    "[PH-48]",
    "“PH-48”",
    "'PH-48'",
    "`PH-48`",
    "**PH-48**",
    "PH-48:",
    "PH-48?",
    "PH-48...",
    "PH-48…",
    "PH-48's knob",
    "fix(PH-48): hum",
    "Refs:PH-48",
    "#PH-48",
    "- PH-48\n",
    "<PH-48>",
    "PH-48—done",
    "| PH-48 |",
    "[PH-48](https://hub.test/x)",
    // A hyphen that doesn't break the line, as some editors write it.
    "PH\u201148",
  ])
    expect(found(text), text).toHaveLength(1);
  expect(found("A1-7")).toEqual(["A1-7"]);
});

test("several keys together are each found", () => {
  expect(found("PH-48,PH-49;PH-50")).toEqual(["PH-48", "PH-49", "PH-50"]);
  expect(found("PH-48/PH-49 & PH-50")).toEqual(["PH-48", "PH-49", "PH-50"]);
  expect(found("PH-48+PH-49")).toEqual(["PH-48", "PH-49"]);
  expect(found("PH-48–PH-50")).toEqual(["PH-48", "PH-50"]);
  expect(found("PH-48->PH-49")).toEqual(["PH-48", "PH-49"]);
  // The number after the stroke is no key of its own.
  expect(found("PH-48/49")).toEqual(["PH-48"]);
  expect(found("PH-48/PH-999/PH-50")).toEqual(["PH-48", "PH-50"]);
});

test("what only looks like a key, or is part of something else, stays text", () => {
  for (const text of [
    "XPH-48",
    "PH-48a",
    "PH-480000000",
    "PH-048",
    "PH-0",
    "PH-",
    "PH 48",
    "PH--48",
    "äPH-48",
    "PH-48ä",
    "PH-48_1",
    "_PH-48",
    "PH-48.5",
    "PH-48-2",
    "PH-48-notes",
    "ph-48-notes.md",
    "PH-48.md",
    "notes.PH-48",
    "docs/PH-48",
    "docs/PH-48/PH-49",
    "PH-48/notes.md",
    "/PH-48",
    "PH-48/",
    "C:\\hub\\PH-48",
    "C:\\My notes\\PH-48",
    "https://hub.test/PH-48",
    "https://hub.test/?q=PH-48",
    "https://hub.test/a,PH-48",
    "https://hub.test/(PH-48)",
    "HTTPS://hub.test/a;PH-48",
    "www.hub.test/a,PH-48",
    "hub.test/#PH-48",
    "hub.test?q=PH-48",
    "PH-48@hub.test",
    "me@PH-48",
    "PH-R3",
  ])
    expect(found(text), text).toEqual([]);
  // An address ends at the next space.
  expect(found("https://hub.test/a,PH-48 PH-49")).toEqual(["PH-49"]);
});

test("the catalog gives the project and the item, also under a key the project had before", () => {
  const d = new TriageDesk(new Date(2026, 11, 22, 12));
  const filter = d.issue("Tune the filter");
  const knob = d.other.issue("Turn the knob");
  const { p } = d;
  const [first] = p.history;
  // Synth was called OL before, which stays its own.
  const renamed = {
    ...p,
    history: [
      { ...first, after: { ...first?.after, key: "OL" } },
      ...p.history.slice(1),
    ] as Project["history"],
  };
  const look = knownKeys([renamed, d.other.p]);
  const number = itemNumbers(p).get(filter);
  const to = { project: p.id, item: filter };
  expect(look(`SY-${number}`)).toEqual(to);
  expect(look(`ol-${number}`)).toEqual(to);
  const there = itemNumbers(d.other.p).get(knob);
  expect(look(`RA-${there}`)).toEqual({ project: d.other.p.id, item: knob });
  expect([look("SY-999"), look("XY-1"), look("Synth"), look("")]).toEqual(Array(4).fill(undefined));
  expect(found(`ol-${number} and SY-${number}, RA-${there}, XY-1`, look)).toEqual([
    `ol-${number}`,
    `SY-${number}`,
    `RA-${there}`,
  ]);
  expect(knownKeys([])("SY-1")).toBeUndefined();
});

test("a key that another project has now is that project's", () => {
  const d = new TriageDesk(new Date(2026, 11, 22, 12));
  const filter = d.issue("Tune the filter");
  const knob = d.other.issue("Turn the knob");
  const [first] = d.other.p.history;
  // As an import could leave it: Radio had SY once, and Synth has it now.
  const radio = {
    ...d.other.p,
    history: [
      { ...first, after: { ...first?.after, key: "SY" } },
      ...d.other.p.history.slice(1),
    ] as Project["history"],
  };
  for (const projects of [
    [d.p, radio],
    [radio, d.p],
  ])
    expect(knownKeys(projects)(`SY-${itemNumbers(d.p).get(filter)}`)?.item).toBe(filter);
  expect(knownKeys([radio])(`SY-${itemNumbers(radio).get(knob)}`)?.item).toBe(knob);
});

test("hostile text takes no longer than its length", () => {
  const n = 200_000;
  const texts = [
    "PH-".repeat(n),
    "a".repeat(n * 3),
    `${"-".repeat(n * 3)}x`,
    `${".".repeat(n * 3)}x`,
    "PH-48/".repeat(n),
    `${"PH-48/".repeat(n)}x`,
    "a://".repeat(n),
    "www.".repeat(n),
    "PH-48 ".repeat(n),
    "PH-48,".repeat(n),
    `https://hub.test/${",PH-48".repeat(n)}`,
    "#".repeat(n * 3),
    "\u0301".repeat(n * 3),
    " \n".repeat(n),
  ];
  const started = performance.now();
  for (const text of texts) keyParts(text, known);
  // Quadratic work on any of these would take minutes.
  expect(performance.now() - started).toBeLessThan(20_000);
  expect(found("PH-48 ".repeat(1000))).toHaveLength(1000);
}, 60_000);
