import { expect, type Locator, type Page, test } from "@playwright/test";
import { row as inboxRow, openRow, pane } from "./fixtures/inbox";
import type { InboxHub } from "./fixtures/inbox-hub";
import { openInbox } from "./fixtures/inbox-page";
import {
  details,
  expectNeedYou,
  find,
  goTo,
  issue,
  issuesView,
  says,
  status,
  strip,
  view,
} from "./fixtures/nav";

/* What the owner sees of work that waits, on made-up issues (B182, W31, ADR 0089). */

const runs = "The endurance run on the test bench";
const button = (scope: Locator, name: string) => scope.getByRole("button", { name, exact: true });
/** The row of an issue in the list, or its card on the board. */
const shown = (page: Page, title: string) =>
  view(page)
    .locator("[data-row], .issue-card")
    .filter({ has: page.getByRole("button", { name: title, exact: true }) });
const ready = "Ready to continue, unassigned";
const cameOut = (page: Page) => strip(issue(page)).getByRole("textbox", { name: "Result" });

type Kinds = NonNullable<InboxHub["issues"]>;
/** Builder let go of the rain gauge to wait, and has to be woken by the owner unless `wait` says whom else. */
async function open(
  page: Page,
  wait: object | null = {},
  more?: (hub: InboxHub, at: Kinds) => void,
) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const hub = await openInbox(page, {
    ...{ every: false, kinds: true, size: { width: 1440, height: 900 } },
    before: (made) => {
      const at = made.issues;
      if (!at) throw Error("No issues");
      if (wait) {
        const action = {
          type: "release",
          id: at.work.id,
          note: "Six hours",
          wait: { for: runs, ...wait },
        };
        made.synth.act(action as never, -3, "Builder");
      }
      more?.(made, at);
    },
  });
  if (!hub.issues) throw Error("No issues");
  return { hub, errors, ...hub.issues };
}

test("work the owner has to wake an agent for says so in the list, on the board, on its page and in the Inbox (W31)", async ({
  page,
}) => {
  const { hub, work, errors } = await open(page);
  await expectNeedYou(page, 4);
  await expect(inboxRow(page, work.title)).toContainText("Wake-up");
  await goTo(page, "Issues");
  for (const name of ["List", "Board"] as const) {
    await issuesView(page, name);
    const one = shown(page, work.title);
    await expect(one).toContainText(/Waiting for a wake-up by you since .+: “The endurance run/);
    if (name === "List") await expect(one).toContainText("Unassigned");
    await expect(one).not.toContainText("Builder");
    await expect(one.locator("small[data-tone=wait]")).toBeVisible();
  }
  await find(page, work.key);
  const top = strip(issue(page));
  await expect(issue(page).locator(".sheet")).toHaveAttribute("data-tone", "you");
  await expect(status(page).locator("option:checked")).toHaveText("In progress");
  await expect(top.locator(".sheet-turn")).toHaveText("Waiting for a wake-up");
  await expect(says(issue(page))).toContainText(
    "You have to wake an agent once this can continue.",
  );
  await expect(top).toContainText("Builder (session builder) stopped");
  await expect(top).toContainText(`to wait for “${runs}”.`);

  // What they type about it stays while they look at something else.
  const note = top.getByRole("textbox", { name: "Result" });
  await note.fill("All six hours passed");
  await goTo(page, "Inbox");
  await openRow(page, work.title);
  const there = strip(pane(page));
  await expect(there.getByRole("textbox", { name: "Result" })).toHaveValue("All six hours passed");
  await button(there, "Mark as ready").click();
  await expect(says(pane(page))).toContainText("Nobody is working on this");
  await expect(pane(page)).toContainText("that it can continue: All six hours passed");
  await expectNeedYou(page, 3);
  expect(hub.synth.item(work.id)).toMatchObject({
    ...{ stage: "Doing", wait: { over: { by: { kind: "Owner" }, note: "All six hours passed" } } },
  });
  // It stands out, though nothing asks them for anything more.
  await goTo(page, "Issues");
  for (const name of ["List", "Board"] as const) {
    await issuesView(page, name);
    await expect(shown(page, work.title).locator("small[data-ready]")).toHaveText(ready);
    await expect(shown(page, work.title).locator("small[data-tone=wait]")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("what another agent has to be woken for asks the owner for nothing, and they can still say it's over (W31)", async ({
  page,
}) => {
  const { hub, work } = await open(page, { wake: "Coordinator" });
  await expectNeedYou(page, 3);
  await find(page, work.key);
  const top = strip(issue(page));
  await expect(issue(page).locator(".sheet")).toHaveAttribute("data-tone", "idle");
  await expect(says(issue(page))).toContainText(
    "Coordinator has to wake an agent once this can continue, and you have nothing to do.",
  );
  await button(top, "Mark as ready").click();
  await expect(top.locator(".sheet-turn")).toHaveText("Ready to continue");
  await expect(top.getByRole("textbox", { name: "Result" })).toHaveCount(0);
  // Someone goes on, and it's work like any other.
  hub.synth.act(
    { type: "claim", id: work.id, worker: { kind: "Agent", name: "Scout" } } as never,
    0,
    "Scout",
  );
  hub.changed();
  await expect(top.locator(".sheet-turn")).toHaveText("With Scout");
  await expect(says(issue(page))).toContainText("Scout is working on this");
});

test("an agent that says it can go on puts it back in front of the owner, who gives it to someone (W31)", async ({
  page,
}) => {
  const { hub, work } = await open(page);
  await openRow(page, work.title);
  const top = strip(pane(page));
  await expect(button(top, "Mark as ready")).toBeVisible();
  hub.synth.act({ type: "endWait", id: work.id, note: "It passed" } as never, 0, "Scout");
  hub.changed();
  await expect(says(pane(page))).toContainText(
    "Nobody is working on this, and you have to start an agent on it.",
  );
  await expect(top).toContainText("Scout said");
  await expectNeedYou(page, 4);
  await button(top, "Assign…").click();
  // The list of who can have it is open, and says that nobody has it.
  const who = pane(page).getByRole("combobox", { name: "Assignee" });
  await expect(who.locator("option:checked")).toHaveText("Unassigned");
  expect(await who.evaluate((one) => one.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await who.selectOption({ label: "Builder (agent)" });
  await expectNeedYou(page, 3);
  expect(hub.synth.item(work.id).assignee).toEqual({ kind: "Agent", name: "Builder" });
});

test("the Inbox, the page of the issue and its history say how the wait came out (B186, W31)", async ({
  page,
}) => {
  const { hub, work, errors } = await open(page);
  await openRow(page, work.title);
  const said = { type: "endWait", id: work.id, note: "Out of memory", outcome: "no-result" };
  hub.synth.act(said as never, 0, "Scout");
  hub.changed();
  await expect(strip(pane(page))).toContainText(
    /Scout said .+ that the wait ended without a result: Out of memory/,
  );
  await expect(inboxRow(page, work.title)).toBeVisible();
  await find(page, work.key);
  await expect(strip(issue(page))).toContainText("that the wait ended without a result");
  await expect(cameOut(page)).toHaveCount(0);
  await details(issue(page));
  await expect(issue(page)).toContainText(
    "Scout said that the wait on this ended without a result",
  );
  expect(errors).toEqual([]);
});

test("an agent that keeps its work while it waits is at work, and says until when (W31)", async ({
  page,
}) => {
  const { hub, work } = await open(page, null, (made, at) => {
    const wait = { for: runs, minutes: 200 };
    const action = { type: "progress", id: at.work.id, note: "The run is on", wait };
    made.synth.act(action as never, -2, "Builder");
  });
  await expectNeedYou(page, 3);
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await expect(shown(page, work.title)).toContainText(/Waiting until .+ for “The endurance run/);
  await expect(shown(page, work.title)).toContainText("Builder");
  await find(page, work.key);
  await expect(issue(page).locator(".sheet")).toHaveAttribute("data-tone", "agent");
  await expect(says(issue(page))).toContainText(
    /Builder is waiting until .+, and you have nothing/,
  );
  await expect(strip(issue(page))).toContainText(`What it waits for: “${runs}”`);
  // A word that it goes on ends the wait.
  hub.synth.act({ type: "progress", id: work.id, note: "It passed" } as never, 0, "Builder");
  hub.changed();
  await expect(says(issue(page))).toContainText("Builder is working on this");
});

test("work that was put back shows nobody in the list and on the board, as on its page (W31)", async ({
  page,
}) => {
  const { work } = await open(page, null, (made, at) =>
    made.synth.act({ type: "release", id: at.work.id, note: "No bench" } as never, -3, "Builder"),
  );
  await goTo(page, "Issues");
  for (const name of ["List", "Board"] as const) {
    await issuesView(page, name);
    await expect(shown(page, work.title)).toContainText("Unassigned");
    await expect(shown(page, work.title)).not.toContainText("Builder");
  }
});

test("what the owner types is about one wait, and says nothing of the next one (W31)", async ({
  page,
}) => {
  const { hub, work } = await open(page, { for: "run 1" });
  await find(page, work.key);
  // It stands at the edge of the box, like everything else in there.
  const left = (one: Locator) => one.evaluate((at) => at.getBoundingClientRect().left);
  expect(await left(cameOut(page))).toBe(await left(strip(issue(page)).locator(".sheet-more")));
  await cameOut(page).fill("Run 1 failed, look at the log");
  const scout = { kind: "Agent", name: "Scout" };
  hub.synth.act({ type: "claim", id: work.id, worker: scout } as never, 0, "Scout");
  hub.changed();
  await expect(cameOut(page)).toHaveCount(0);
  const next = { type: "release", id: work.id, wait: { for: "run 2" } };
  hub.synth.act(next as never, 0, "Scout");
  hub.changed();
  await expect(cameOut(page)).toHaveValue("");
  // Nor does the button end one that came while the page still showed the last.
  await cameOut(page).fill("Run 2 failed");
  hub.synth.act({ type: "claim", id: work.id, worker: scout } as never, 0, "Scout");
  const third = { type: "release", id: work.id, wait: { for: "run 3" } };
  hub.synth.act(third as never, 0, "Scout");
  await button(strip(issue(page)), "Mark as ready").click();
  await expect(strip(issue(page))).toContainText("run 3");
  expect(hub.synth.item(work.id).wait).toMatchObject({ for: "run 3" });
  expect(hub.synth.item(work.id).wait).not.toHaveProperty("over");
});
test("text that Hub can't take is refused with words about it (W31)", async ({ page }) => {
  const { hub, work } = await open(page);
  await find(page, work.key);
  await cameOut(page).fill("It \u202epassed");
  await button(strip(issue(page)), "Mark as ready").click();
  await expect(issue(page)).toContainText("the text has characters that can't be seen");
  await expect(issue(page)).not.toContainText("A subtask needs a parent");
  await expect(cameOut(page)).toHaveValue("It \u202epassed");
  expect(hub.synth.item(work.id).wait).not.toHaveProperty("over");
});
