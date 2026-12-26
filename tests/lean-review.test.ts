import { expect, test } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import type { WorkInput } from "../packages/contracts/work";
import { epicNow, epicView, partNames } from "../packages/core/epicPage";
import { namesOf } from "../packages/core/names";
import { needsYou } from "../packages/core/now";
import { triageRows } from "../packages/core/triagePage";
import { undoSays } from "../packages/core/undoNews";
import { goesBy } from "./fixtures/levels";
import { TriageDesk } from "./fixtures/triage-desk";

/* What another fresh reader found in the fixes of the new words (B183). Synthetic projects only. */
const now = new Date("2026-12-22T12:00:00.000Z");

test("an epic calls a status the same in its heading and in a row that moved there (B183)", () => {
  const d = new TriageDesk(now);
  const tune = d.issue("Play a tune", { kind: "Epic", lane: "Now" });
  const knob = d.issue("Smooth the knob", { parent: tune });
  const look = () => {
    const triage = triageRows([d.p], { standard: goesBy(), there: [] });
    const needs = needsYou({ projects: [d.p], triage, now: now.getTime() });
    const { priorities } = defaults();
    const from = { project: d.p, epic: tune, needs, triage, priorities, steps: false };
    return epicView({ ...from, now: now.getTime(), standard: undefined });
  };
  const had = look();
  d.claim(knob, -5);
  const names = namesOf({ stages: [{ id: "Doing", name: "Soldering" }] });
  expect(partNames(names).doing).toBe("Soldering");
  const rows = epicNow(had, look(), d.p, names).parts.flatMap((part) => part.rows);
  expect(rows.find(({ item }) => item.id === knob)?.moved).toBe("Soldering now");
});

test("an agent reads of a move back to triage in its own words, and not in the owner's (B183)", () => {
  const d = new TriageDesk(now);
  const hum = d.bug("Hum");
  d.decide(hum, { outcome: "accept" }, -40, "");
  d.decide(hum, { outcome: "back" }, -30, "");
  d.act({ type: "undo", event: d.p.revision } as WorkInput, -20);
  const last = d.p.history.at(-1);
  const says = last && undoSays(d.p, last);
  // Agents read "is in triage" for this everywhere else, and can ask `list` for that and not for New.
  expect(says).toMatch(/\btriage\b/i);
  expect(says).not.toMatch(/\bNew\b/);
});
