import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { entry, goTo, needYou, strip } from "./fixtures/nav";

/* A message that only has to be read: it shows at once, and one press at the top clears it (B184). */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const said = (page: Page, words: string) =>
  pane(page).locator(".sheet-talk [data-entry]").filter({ hasText: words });
const on = (item: string, body: string, more: object = {}) => ({
  action: { type: "start", item, body, ...more },
});
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
const act = (hub: Hub, name: string, operation: string, id: string, more: object = {}) =>
  hub.agent(name, operation, { id, expectedRevision: revision(hub), ...more });
/** The owner writes on another page. */
function mine(hub: Hub, action: object) {
  const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion: null, action };
  const result = hub.discuss({ type: "write", command });
  if (!result.ok) throw Error(result.reason);
  return command.requestId;
}
const top = (page: Page) => strip(pane(page));
const press = (page: Page) => top(page).getByRole("button", { name: "Mark as read" }).click();

test("opened from the Inbox, a long talk shows the message, and one press takes the row away (B184, W21)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "How I drill the holes."));
      for (let i = 1; i < 25; i++)
        hub.agent("Nav", "discuss", {
          discussion,
          action: { type: "reply", to: null, body: `Hole ${i} is done.` },
        });
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      hub.issue("Front cover");
      hub.agent("Nav", "discuss", on("RA-2", "The front fits, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(2, soon);
  await openRow(page, /hinge squeaks/);
  await expect(top(page).locator(".sheet-turn")).toHaveText("New message");
  await expect(top(page)).toContainText("Nav wrote to you. You don't have to answer.");
  await expect(top(page)).not.toContainText("Read it");
  await expect(said(page, "The hinge squeaks")).toBeInViewport({ ratio: 1 });
  // It only shows. The focus is where opening a row leaves it, and what waits still waits.
  await expect(said(page, "The hinge squeaks")).not.toBeFocused();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(2));

  await press(page);
  await expect(rows(page)).toHaveCount(1, soon);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await expect(page.getByText("You marked it as read.")).toBeVisible();
  // Hub has it as read by the owner, and the topic stays open.
  const entries = hub.store
    .discussions(hub.id)
    .find(([one]) => one && "body" in one && one.body.includes("hinge"));
  expect(entries?.at(-1)).toMatchObject({ type: "acknowledge", by: { kind: "Owner" } });
  hub.close();
});

test("how an agent answered the owner's question is cleared the same way (B184, B150)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      const ask = { type: "start", kind: "question", subject: "Which hinge?", body: "Brass?" };
      const to = { to: { kind: "Agent", name: "Nav" }, audience: "project", item: id };
      const discussion = mine(hub, { ...ask, ...to });
      hub.agent("Nav", "discuss", {
        discussion,
        action: { type: "resolve", text: "Brass", rationale: "It doesn't rust", seen: 1 },
      });
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge/);
  await expect(top(page)).toContainText("Nav answered what you asked. You only have to read it.");
  await press(page);
  await expect(rows(page)).toHaveCount(0, soon);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  hub.close();
});

test("a message that couldn't be marked stays, and the bar says so (B184, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      const { discuss } = hub;
      Object.assign(hub, {
        discuss: (input: { type: string }) =>
          input.type === "write" ? { ok: false, reason: "storage" } : discuss(input),
      });
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge squeaks/);
  await press(page);
  await expect(page.locator(".answers")).toContainText("RA-1", soon);
  await expect(rows(page)).toHaveCount(1);
  await expect(top(page).getByRole("button", { name: "Mark as read" })).toBeVisible();
  hub.close();
});

test("after an answer the top says once that a message came (B184, B166)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      act(hub, "Builder", "claim", id);
      act(hub, "Builder", "review", id, {
        ...{ note: "Drilled", evidence: "Look at it", verification: "Measured", remaining: "None" },
      });
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /Rear cover/);
  await top(page).getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  hub.agent("Builder", "discuss", on("RA-1", "It's merged, @Owner."));
  await expect(rows(page)).toHaveCount(1, soon);
  await openRow(page, /merged/);
  await expect(top(page)).toContainText("Builder wrote to you. You don't have to answer.");
  await expect(top(page)).toContainText(/You approved this/);
  await expect(top(page)).not.toContainText("has written about this");
  await page.screenshot({ path: "test-results/read-top.png" });
  await expect(top(page).getByRole("button", { name: "Reopen" })).toBeVisible();
  hub.close();
});
