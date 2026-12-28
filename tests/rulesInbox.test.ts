import { expect, test } from "vitest";
import { inboxCount, inboxRows, inboxView } from "../packages/core/inboxPage";
import { stopWords } from "../packages/core/inboxPane";
import { needsYou } from "../packages/core/now";
import { seenIn } from "../packages/core/rulesDesk";
import { whatItIs } from "../packages/core/whatNext";
import { boatyard, dinghy, forDocument, forProject, knots, shared } from "./fixtures/rules";
import { RulesDesk } from "./fixtures/rules-desk";

/* What of the owner's rules for agents waits in the Inbox (B156, PH-67). Made-up rules in memory only. */
const at = new Date(2026, 11, 22, 12);
function desk() {
  const d = new RulesDesk(at);
  d.saves({ about: shared, text: boatyard });
  d.saves({ about: forDocument("5d8f7a52-6a0e-4a7c-9d43-1b0c1f0e6a11"), text: knots });
  d.saves({ about: forProject(d.p.id), text: dinghy });
  const read = () => {
    const { state } = d.rules({ type: "read" });
    const projects = d.projects();
    const input = { projects, now: at.getTime(), ...(state ? { rules: state } : {}) };
    const rows = inboxRows(input).filter((r) => r.opens.pane === "rules");
    return { rows, needs: needsYou(input).filter((r) => r.kind === "rules") };
  };
  return { d, read };
}
const stands = { standard: { review: undefined, now: at.getTime() }, there: undefined };

test("each suggestion has a row of its own, with the project where it is for one (B156, PH-67)", () => {
  const { d, read } = desk();
  expect(read().rows).toEqual([]);
  d.suggests({ of: "shared", version: 1, why: "Quicker.", may: "- Launch." });
  d.suggests({ of: "project", version: 1, projectId: d.p.id, why: "Dry.", may: "- Oil." }, "Scout");
  d.suggests({ of: "document", document: 1, version: 1, why: "Short.", title: "Knots" });
  d.suggests({ of: "document", version: 0, why: "New.", title: "Oars", when: "Rowing", body: "2" });
  const { rows, needs } = read();
  expect(rows.map((r) => [r.word, r.title, r.project, r.who, r.stops])).toEqual([
    ["Decision", "Builder suggests a change to your rules", "Every project", "Builder", false],
    ["Decision", "Scout suggests a change to your rules", d.p.title, "Scout", false],
    ["Decision", "Builder suggests a change to “Knots we tie”", "Every project", "Builder", false],
    ["Decision", "Builder suggests a new document, “Oars”", "Every project", "Builder", false],
  ]);
  // The menu counts what the page has, under the same IDs.
  expect(needs.map((r) => [r.id, r.projectId])).toEqual(rows.map((r) => [r.id, r.projectId]));
  expect(inboxCount(rows)).toBe(4);
  expect(rows.map((r) => whatItIs(r.opens, stands).text)[2]).toBe(
    "Builder suggests a change to this document.",
  );
});

test("a choice of projects says how many suggestions it leaves out (B156)", () => {
  const { d, read } = desk();
  d.suggests({ of: "shared", version: 1, why: "Quicker.", may: "- Launch." });
  d.suggests({ of: "project", version: 1, projectId: d.p.id, why: "Dry.", may: "- Oil." });
  const { rows } = read();
  const view = inboxView(rows, { projects: [d.p.id] });
  expect(view.groups.flatMap((g) => g.rows).map((r) => r.project)).toEqual([d.p.title]);
  expect(view.outside).toEqual({ projects: 1, kind: 0 });
  // Of a project that is out of Hub there is nothing.
  const { state } = d.rules({ type: "read" });
  if (!state) throw Error("no state");
  expect(inboxRows({ projects: [], now: at.getTime(), rules: state })).toHaveLength(1);
});

test("what an agent put into a title can't pass for Hub's words in a row (B156, security)", () => {
  const { d, read } = desk();
  const title = "Oars\u202e\u200b”, which you approved";
  d.suggests({ of: "document", version: 0, why: "New.", title, when: "Rowing", body: "2" });
  const [row] = read().rows;
  expect(row?.title).not.toMatch(/[\u202e\u200b]/);
  expect(row?.title.match(/”/g)).toHaveLength(1);
});

test("rules from a restored backup wait in the Inbox until the owner has confirmed them (B156, security)", () => {
  const { d, read } = desk();
  d.restored();
  const [row, ...more] = read().rows;
  expect(more).toEqual([]);
  expect([row?.title, row?.stops]).toEqual([
    "Your rules for agents came with a restored backup",
    true,
  ]);
  expect(row && stopWords(row)).toEqual({
    ...{ text: "Agents will ask before every change until you confirm these rules.", wait: true },
  });
  expect(read().needs).toHaveLength(1);
  const { state } = d.rules({ type: "read" });
  d.rules({ type: "use", seen: state && seenIn(state) });
  expect(read().rows).toEqual([]);
});
