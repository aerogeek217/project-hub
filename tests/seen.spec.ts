import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { fold, goTo, issue, issueRow, ready } from "./fixtures/nav";

/* The owner never answers something they haven't seen (B141, W21). */

type Hub = Awaited<ReturnType<typeof openHub>>;
const soon = { timeout: 3000 };
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
/** The last thing written to an issue. */
function last(hub: Hub, id: string) {
  const all = hub.list().projects[0]?.history ?? [];
  const work = all.map((e) => e.work).filter((w) => w && "item" in w && w.item.id === id);
  return work.at(-1) as { type: string; item: { stage: string; candidate?: string } };
}
/** Scout sends a version of an issue to check, which takes back the one before. */
function sends(hub: Hub, id: string, candidate: string) {
  hub.agent("Scout", "claim", { id, expectedRevision: revision(hub) });
  const said = { evidence: "Commit", verification: "Tests", remaining: "None", release: true };
  const more = { note: `Done as ${candidate}`, candidate, expectedRevision: revision(hub) };
  hub.agent("Scout", "review", { id, ...said, ...more });
}
async function oneIssue(page: Page, more: (hub: Hub, id: string) => void) {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      more(hub, id);
    },
  });
  await ready(page);
  return { hub, id };
}
const openIssue = async (page: Page) => {
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").first().click();
};
/** Where the pointer rests on something, for a press that asks nobody whether it may. */
async function restOn(button: ReturnType<Page["locator"]>) {
  await button.hover();
  const box = await button.boundingBox();
  if (!box) throw Error("Nothing to rest on");
  return box;
}
/** It hasn't moved. A page can only scroll by whole points of the screen. */
async function stands(one: ReturnType<Page["locator"]>, before: { x: number; y: number }) {
  const now = await one.boundingBox();
  expect(Math.abs((now?.y ?? 0) - before.y)).toBeLessThan(1);
  expect(now?.x).toBe(before.x);
}

test("a check in the panel takes no answer once a newer version came, until it is shown", async ({
  page,
}) => {
  const { hub, id } = await oneIssue(page, (hub, id) => sends(hub, id, "v1"));
  await openIssue(page);
  const checks = await fold(page, "Questions and checks");
  const approve = checks.getByRole("button", { name: "Approve", exact: true });
  const before = await restOn(approve);

  sends(hub, id, "v2");
  await expect(checks).toContainText("Scout sent a newer version.", soon);
  // What they read is still there, where it was, and answers nothing.
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  await stands(approve, before);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(6000);
  expect(last(hub, id)).toMatchObject({ type: "review", item: { stage: "Review" } });

  await checks.getByRole("button", { name: "Show it" }).click();
  await expect(checks).toContainText("New from Scout, just now");
  await expect(checks).not.toContainText("sent a newer version");
  await approve.click();
  await expect.poll(() => last(hub, id).type, { timeout: 8000 }).toBe("close");
  expect(last(hub, id).item.candidate).toBe("v2");
  hub.close();
});

test("a check in the panel that an agent took back says so, and is put away", async ({ page }) => {
  const { hub, id } = await oneIssue(page, (hub, id) => sends(hub, id, "v1"));
  await openIssue(page);
  const checks = await fold(page, "Questions and checks");
  await expect(checks.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
  hub.agent("Scout", "claim", { id, expectedRevision: revision(hub) });
  const close = checks.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeVisible(soon);
  await expect(checks.getByRole("button", { name: "Approve", exact: true })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await close.click();
  await expect(checks.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  hub.close();
});

test("an idea in the panel that an agent writes about is read before it is answered", async ({
  page,
}) => {
  const { hub } = await oneIssue(page, (hub) => void hub.idea("Glide between notes"));
  const { work } = hub.list().projects[0]?.history.at(-1) ?? {};
  const id = work && "item" in work ? work.item.id : "";
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill("ra-2");
  await page.keyboard.press("Enter");
  const idea = issue(page).getByRole("region", { name: "What would you like to do with this?" });
  const drop = idea.getByRole("button", { name: "Drop it" });
  await expect(drop).toBeVisible();
  const before = await restOn(drop);
  // It may only suggest what becomes of it, which the owner should know before they decide.
  const why = "The hardware can't glide";
  hub.agent("Scout", "triage", { id, outcome: "park", note: why, expectedRevision: revision(hub) });
  await expect(idea).toContainText("Scout changed this while you had it open.", soon);
  await expect(idea).not.toContainText(why);
  await stands(drop, before);
  const asked = revision(hub);
  await expect(drop).toHaveAttribute("aria-disabled", "true");
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(revision(hub)).toBe(asked);
  await idea.getByRole("button", { name: "Show it" }).click();
  await expect(idea).toContainText(why);
  await drop.click();
  await expect.poll(() => last(hub, id).type, { timeout: 8000 }).toBe("triage");
  hub.close();
});
