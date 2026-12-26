import { expect, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, open } from "./fixtures/idea-page";
import { openInbox } from "./fixtures/inbox-page";
import { find, goTo, issue, says, strip, view } from "./fixtures/nav";

/* What another fresh reader found in the fixes of the new words, on the screen (B183). Made up. */

const testing = "11111111-1111-4111-8111-111111111111";
/** The owner has named Done themselves and added a status for what is tried out. */
function named(d: IdeaDesk) {
  const { stages, ...rest } = d.settings();
  const own = stages.map((row) => (row.id === "Done" ? { ...row, name: "Shipped" } : row));
  const tries = { id: testing, name: "Testing", color: "#445566", semantic: "Doing" };
  d.settings({ ...rest, stages: [...own.slice(0, 2), tries, ...own.slice(2)] } as never);
}

test("the owner isn't told to take work over from themselves (B183)", async ({ page }) => {
  await openInbox(page, {
    ...{ every: false, kinds: true, size: { width: 1440, height: 900 } },
    before: ({ synth }) => {
      const assignee = { kind: "Human", name: "Owner" } as const;
      const id = synth.issue("Weigh the rain", { assignee });
      synth.claim(id, -5);
      const wait = { for: "The endurance run" };
      synth.act({ type: "release", id, note: "Six hours", wait } as never, -3, "Builder");
      synth.act({ type: "endWait", id, note: "It passed" } as never, -2, "Scout");
    },
  });
  await find(page, "Weigh the rain");
  await expect(says(issue(page))).toContainText("Nobody is working on this");
  const names = await strip(issue(page)).getByRole("button").allTextContents();
  expect(names).toContain("Start work");
  expect(names).not.toContain("Take over");
});

test("an agent's page says the owner's name for Done (B183)", async ({ page }) => {
  const d = await desk();
  named(d);
  const knob = d.issue("Smooth the knob");
  const request = d.deliver(knob, -15);
  d.act({ type: "close", id: knob, request, note: "Fine" } as never, -10);
  expect(d.item(knob).stage).toBe("Done");
  await open(page, d);
  await goTo(page, "Agents");
  await view(page)
    .getByRole("button", { name: /^Builder\b/ })
    .first()
    .click();
  const done = page.getByRole("listitem").filter({ hasText: "Smooth the knob" }).last();
  await expect(done).toContainText("Shipped");
});

test("Docs says the status that the owner added (B183)", async ({ page }) => {
  const d = await desk();
  named(d);
  const knob = d.issue("Smooth the knob", { stage: "Doing", stageId: testing });
  const source = d.p.history.at(-1)?.revision ?? 1;
  const fields = { kind: "Decision", title: "A metal knob", body: "It lasts.", source } as const;
  d.act({ type: "document", fields }, -5);
  expect(d.item(knob).stageId).toBe(testing);
  await open(page, d);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill("A metal knob");
  await page.keyboard.press("Enter");
  const about = view(page).locator("details", { hasText: "About a change" }).first();
  await about.locator("summary").click();
  await expect(about).toContainText("Testing");
  await expect(about).not.toContainText("In progress");
});
