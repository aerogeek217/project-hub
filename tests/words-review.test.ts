import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { inboxWords } from "../packages/core/inboxPage";
import { backLeaves, backWords } from "../packages/core/triagePage";
import { lastAnswerOn } from "../packages/core/undo";
import { TriageDesk } from "./fixtures/triage-desk";
import { bench } from "./timed";

/* Where the new words of B183 are wrong (PH-88). Each of these fails until that is put right.
   Synthetic projects only. */
const at = new Date(2026, 11, 22, 12);

test("the styles of the Inbox know its words (B183)", () => {
  const web = new URL("../apps/web/", import.meta.url);
  const css = readdirSync(web)
    .filter((name) => name.endsWith(".css"))
    .map((name) => readFileSync(new URL(name, web), "utf8"))
    .join("\n");
  const styled = [...css.matchAll(/\[data-word=([^\]]+)\]/g)].map(([, word]) => word);
  expect(styled.length).toBeGreaterThan(0);
  expect(styled.filter((word) => !(inboxWords as readonly string[]).includes(`${word}`))).toEqual(
    [],
  );
});

test("a status by the name that list gives for it is found (B183)", async () => {
  const { store, ask } = await bench();
  const [p] = store.since({}).order;
  const list = (stage: string) => ask(`${p}`, "Builder/one", "list", { stage });
  const { why } = list("Nope");
  expect(why).toContain("In progress (Doing)");
  expect(list("In progress (Doing)")).toMatchObject({ ok: true });
});

test("planned work that was moved to New wasn't restored (B183)", () => {
  const d = new TriageDesk(at);
  const hum = d.bug("Hum");
  d.decide(hum, { outcome: "accept" }, -40, "");
  expect(backWords(d.p, d.item(hum))).toBe("Move to New");
  d.decide(hum, { outcome: "back" }, -30, "");
  expect(lastAnswerOn(d.p, hum)?.words).toBe("moved this back to New");
});

test("what Restore as idea leaves stuck isn't told as a move to New (B183)", () => {
  const d = new TriageDesk(at);
  const echo = d.idea("Tape echo");
  d.decide(echo, { outcome: "park" }, -50, "");
  d.decide(echo, { outcome: "accept" }, -40, "");
  d.issue("Print the panel", { dependencies: [echo] });
  expect(backWords(d.p, d.item(echo))).toBe("Restore as idea");
  expect(backLeaves(d.p, d.item(echo))).not.toContain("move this to New");
});
