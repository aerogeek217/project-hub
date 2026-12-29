import { expect, type Locator, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { desk, open, sideways } from "./fixtures/idea-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import {
  entry,
  find,
  goTo,
  issue,
  issueRow,
  issuesView,
  needYou,
  strip,
  sureDone,
  unchecked,
  view,
} from "./fixtures/nav";

/*
 * Where Move (B189) stands beside a message to read (B184), a question that only begins with
 * "@Owner" (B184) and work that waits for a wake-up (B182, B186). With a synthetic catalog and
 * Hub's real rules.
 */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const on = (item: string, body: string, more: object = {}) => ({
  action: { type: "start", item, body, ...more },
});
/** A question for the owner that doesn't say so in `to`. */
const asks = (item: string, body = "@Owner, brass or steel?") =>
  on(item, body, { kind: "question" });
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
const act = (hub: Hub, name: string, operation: string, id: string, more: object = {}) =>
  hub.agent(name, operation, { id, expectedRevision: revision(hub), ...more });
/** Move at the top of an open issue, and what is in it. */
const moveIn = (scope: Locator) => button(strip(scope), "Move");
const offers = (scope: Locator) => strip(scope).locator(".more-menu .popup button");
/** What has the focus, in a few words. */
const focus = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    if (!at || at === document.body) return "nothing";
    return `${at.tagName.toLowerCase()} ${at.getAttribute("aria-label") ?? at.textContent?.trim().slice(0, 40)}`;
  });

for (const size of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
])
  test(`a message to read stays while Move starts the work, and Mark as read clears it at ${size.width} (B184, B189)`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      size,
      before: (hub) => {
        hub.grants = grants;
        id = hub.issue("Rear cover");
        hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      },
    });
    await expect(rows(page)).toHaveCount(1, soon);
    await openRow(page, /hinge squeaks/);
    const top = strip(pane(page));
    await expect(top.locator(".sheet-status")).toHaveText("Status: To do");
    await expect(top.locator(".sheet-turn")).toHaveText("New message");
    await moveIn(pane(page)).click();
    await expect(offers(pane(page))).toHaveText(["Start it myself", "Mark as done"]);
    await button(top, "Start it myself").click();
    await expect.poll(() => hub.item(id)?.worker, soon).toMatchObject({ name: "Owner" });
    await expect(top.locator(".sheet-status")).toHaveText("Status: In progress", soon);
    await expect(top.locator(".sheet-turn")).toHaveText("New message");
    await expect(moveIn(pane(page))).toBeFocused();
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1));
    await expect(bar(page)).toContainText(/You're working on RA-1 until/);
    await button(top, "Mark as read").click();
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
    await expect.poll(() => focus(page)).not.toBe("nothing");
    expect(hub.item(id)?.stage).toBe("Doing");
    hub.close();
  });

test("Mark as done with a message to read asks once, and the message still waits (B184, B189)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
    },
  });
  await openRow(page, /hinge squeaks/);
  await moveIn(pane(page)).click();
  await button(strip(pane(page)), "Mark as done").click();
  await expect(unchecked(page)).toBeVisible();
  await button(unchecked(page), "Keep open").click();
  expect(hub.item(id)?.stage).toBe("To do");
  await expect(moveIn(pane(page))).toBeFocused();
  await moveIn(pane(page)).click();
  await button(strip(pane(page)), "Mark as done").click();
  await sureDone(page);
  await expect.poll(() => hub.item(id)?.stage, soon).toBe("Done");
  await expect(rows(page)).toHaveCount(1);
  await expect(strip(pane(page)).locator(".sheet-status")).toHaveText("Status: Done", soon);
  await moveIn(pane(page)).click();
  await expect(offers(pane(page))).toHaveText(["Reopen"]);
  await expect.poll(() => focus(page)).not.toBe("nothing");
  hub.close();
});

test("a question that only begins with @Owner is in the way of Done everywhere, until it's answered (B184, B189, B150)", async ({
  page,
}) => {
  let rear = "";
  let topic = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const parent = hub.issue("Cover", undefined, { kind: "Epic" });
      rear = hub.issue("Rear cover", undefined, { parent });
      hub.issue("Front cover", undefined, { parent });
      topic = hub.agent("Nav", "discuss", asks("RA-2")).discussion;
    },
  });
  const why = "It's waiting for your answer.";
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  // In the Inbox.
  await openRow(page, /brass or steel/);
  await moveIn(pane(page)).click();
  await expect(button(strip(pane(page)), "Mark as done")).toHaveAccessibleDescription(why);
  await button(strip(pane(page)), "Mark as done").click({ force: true });
  await expect(unchecked(page)).toHaveCount(0);
  await expect(button(strip(pane(page)), "Mark as read")).toHaveCount(0);
  // On its card, by the menu and by a drag.
  await goTo(page, "Issues");
  await issuesView(page, "Board");
  const card = issueRow(page, "Rear cover");
  await button(card, "Move Rear cover").click();
  await expect(button(card, "Mark as done")).toHaveAccessibleDescription(why);
  await expect(button(card, "Start it myself")).toBeEnabled();
  await page.keyboard.press("Escape");
  await card.dragTo(view(page).getByRole("region", { name: "Done", exact: true }));
  await expect(
    issue(page).getByRole("form", { name: "Your answer" }).getByRole("textbox"),
  ).toBeFocused(soon);
  await expect(unchecked(page)).toHaveCount(0);
  // In its row on the page of the epic, and for several.
  await goTo(page, "Issues");
  await issuesView(page, "Epics");
  await button(view(page), "Cover").click();
  const status = view(page).getByRole("combobox", { name: "Status of RA-2" });
  const opens = button(view(page), "Open: RA-2 Rear cover");
  await expect(opens).toBeVisible(soon);
  await expect(status).toHaveCount(0);
  for (const name of ["RA-2 Rear cover", "RA-3 Front cover"])
    await view(page).getByRole("checkbox", { name }).check();
  const several = page.getByRole("region", { name: "Selected issues" });
  await button(several, "Status").click();
  await expect(several.getByRole("button", { name: /^Mark as done/ })).toContainText("1 of 2");
  await page.keyboard.press("Escape");
  expect(hub.item(rear)?.stage).toBe("To do");

  // Answered, it is in the way of nothing. Reopened by the owner, it is.
  const answer = { type: "resolve", text: "Brass", rationale: "It doesn't rust", seen: 1 };
  const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion: topic };
  const said = hub.discuss({ type: "write", command: { ...command, action: answer } });
  expect(said).toMatchObject({ ok: true });
  await expect(status.locator("option")).toHaveText(["To do", "Start it myself", "Mark as done"], {
    timeout: 15_000,
  });
  const resolution = hub.store
    .discussions(hub.id)
    .flat()
    .find(({ type }) => type === "resolve")?.id;
  const reason = "Brass is sold out.";
  const reopen = { type: "reopen", resolution, reason };
  const more = { ...command, requestId: crypto.randomUUID(), action: reopen };
  expect(hub.discuss({ type: "write", command: more })).toMatchObject({ ok: true });
  await expect(opens).toBeVisible(soon);
  await expect(status).toHaveCount(0);
  hub.close();
});

test("a question that comes while Hub asks about Done still stops it (B150, B184, B189)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await moveIn(issue(page)).click();
  await button(strip(issue(page)), "Mark as done").click();
  await expect(unchecked(page)).toBeVisible();
  hub.agent("Nav", "discuss", asks("RA-1"));
  await sureDone(page);
  await expect(issue(page)).toContainText("brass or steel", soon);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  expect(hub.item(id)?.stage).toBe("To do");
  await expect.poll(() => focus(page)).not.toBe("nothing");
  hub.close();
});

test("an agent that starts while Hub asks about Done keeps the work (B189, W10)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await moveIn(issue(page)).click();
  await button(strip(issue(page)), "Mark as done").click();
  await expect(unchecked(page)).toBeVisible();
  act(hub, "Builder", "claim", id);
  await sureDone(page);
  await expect(bar(page)).toContainText("RA-1", soon);
  expect(hub.item(id)).toMatchObject({ stage: "Doing", worker: { name: "Builder" } });
  await expect(moveIn(issue(page))).toHaveCount(0, soon);
  await expect.poll(() => focus(page)).not.toBe("nothing");
  hub.close();
});

test("work that waits for a wake-up asks before a move ends the wait (B182, B189)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      hub.issue("Front cover");
      act(hub, "Builder", "claim", id);
      act(hub, "Builder", "release", id, {
        ...{ note: "It runs", wait: { for: "The endurance run", wake: "owner" } },
      });
    },
  });
  await expect(rows(page)).toHaveCount(1, soon);
  await openRow(page, /Rear cover/);
  const top = strip(pane(page));
  await expect(top.locator(".sheet-turn")).toHaveText("Waiting for a wake-up");
  await top.getByRole("textbox", { name: "Result" }).fill("Ten faults in six hours");
  await moveIn(pane(page)).click();
  await expect(offers(pane(page))).toHaveText([
    "Move back to To do",
    "Move to Review",
    "Mark as done",
  ]);
  const asked = page.getByRole("alertdialog", {
    name: "RA-1 is waiting for “The endurance run”. If you move it, nobody will be told when that's over. Move it anyway?",
  });
  await button(top, "Move to Review").click();
  await button(asked, "Leave it there").click();
  await expect(asked).toHaveCount(0);
  await expect(moveIn(pane(page))).toBeFocused();
  expect(hub.item(id)).toMatchObject({ stage: "Doing", wait: { for: "The endurance run" } });
  await expect(top.getByRole("textbox", { name: "Result" })).toHaveValue("Ten faults in six hours");
  await moveIn(pane(page)).click();
  await button(top, "Move to Review").click();
  await button(asked, "Move it").click();
  await expect.poll(() => hub.item(id)?.stage, soon).toBe("Review");
  expect(hub.item(id)?.wait).toBeUndefined();
  await expect(bar(page)).toContainText("Moved RA-1 to Review.", soon);
  await expect.poll(() => focus(page)).not.toBe("nothing");
  hub.close();
});

test("a yes about one of several leaves another that began to wait meanwhile (B182, B189)", async ({
  page,
}) => {
  let ids: string[] = [];
  const lets = (hub: Hub, id: string, what: string) => {
    act(hub, "Builder", "claim", id);
    act(hub, "Builder", "release", id, { note: "It runs", wait: { for: what, wake: "Nav" } });
  };
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const parent = hub.issue("Cover", undefined, { kind: "Epic" });
      ids = ["Print the lid", "Print the case"].map((title) =>
        hub.issue(title, undefined, { parent }),
      );
      lets(hub, ids[0] as string, "The endurance run");
    },
  });
  const [lid = "", box = ""] = ids;
  await goTo(page, "Issues");
  await issuesView(page, "Epics");
  await button(view(page), "Cover").click();
  for (const name of ["RA-2 Print the lid", "RA-3 Print the case"])
    await view(page).getByRole("checkbox", { name }).check();
  const several = page.getByRole("region", { name: "Selected issues" });
  await button(several, "Status").click();
  await several.getByRole("button", { name: /To do/ }).click();
  const asked = page.getByRole("alertdialog");
  await expect(asked).toContainText("RA-2 is waiting for “The endurance run”", soon);
  lets(hub, box, "The burn-in");
  // The page behind the question knows by now.
  await expect(view(page).locator("[data-row]").filter({ hasText: "The burn-in" })).toHaveCount(
    1,
    soon,
  );
  await button(asked, "Move all").click();
  await expect(bar(page)).toContainText("RA-3 is waiting for “The burn-in”", soon);
  expect(hub.item(lid)?.stage).toBe("To do");
  expect(hub.item(box)).toMatchObject({ stage: "Doing", wait: { for: "The burn-in" } });
  hub.close();
});

test("Undo in the bar after Start it myself leaves an agent's work and its wait alone (B189, B182)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await moveIn(issue(page)).click();
  await button(strip(issue(page)), "Start it myself").click();
  await expect(bar(page)).toContainText(/You're working on RA-1 until/, soon);
  // They let go of it, and an agent takes it and stops for a test run.
  await button(strip(issue(page)), "Stop work").click();
  await expect.poll(() => hub.item(id)?.lease ?? null, soon).toBeNull();
  act(hub, "Builder", "claim", id);
  act(hub, "Builder", "progress", id, { note: "The holes are drilled" });
  act(hub, "Builder", "release", id, { note: "It runs", wait: { for: "The endurance run" } });
  await expect(strip(issue(page)).locator(".sheet-turn")).toHaveText("Waiting for a wake-up", soon);
  const undo = button(bar(page), "Undo");
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(bar(page)).toContainText(/Undone|has changed since/, soon);
  expect(hub.item(id)?.stage).toBe("Doing");
  expect(hub.item(id)?.wait).toMatchObject({ for: "The endurance run" });
  hub.close();
});

test("the focus stays in the issue when a move leaves nothing more to choose (B189, W21)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      const work = (action: object) =>
        hub.work({
          ...{ projectId: hub.id, requestId: crypto.randomUUID() },
          ...{ expectedRevision: revision(hub), action },
        });
      const fields = { kind: "Issue", title: "Rear cover", stage: "Doing" };
      expect(work({ type: "edit", id, fields })).toMatchObject({ ok: true });
      expect(work({ type: "hold", id, reason: "Rain" })).toMatchObject({ ok: true });
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await moveIn(issue(page)).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(button(strip(issue(page)), "Move back to To do")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => hub.item(id)?.stage, soon).toBe("To do");
  await expect(moveIn(issue(page))).toHaveCount(0, soon);
  await expect.poll(() => focus(page), soon).not.toBe("nothing");
  hub.close();
});

test("a long name of the owner's own fits the label and Move in a narrow window (B189, H06)", async ({
  page,
}) => {
  const long = "Waiting for the parts from the other workshop";
  const d = await desk();
  const id = d.issue("Rear cover");
  const { stages, ...rest } = d.settings();
  const own = { id: "7d0a86d1-52a5-4e55-9f5e-0a2f6f6f0c11", name: long, color: "#336699" };
  const named = stages.map((one) => (one.id === "Doing" ? { ...one, name: "Building" } : one));
  d.settings({ ...rest, stages: [...named, { ...own, semantic: "Doing" }] });
  await open(page, d, { width: 390, height: 844 });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await moveIn(issue(page)).click();
  await expect(offers(issue(page))).toHaveText([
    ...["Start it myself", "Mark as done", `Move to ${long}`],
  ]);
  await button(strip(issue(page)), `Move to ${long}`).click();
  await expect(strip(issue(page)).locator(".sheet-status")).toHaveText(`Status: ${long}`);
  await expect.poll(() => d.item(id).stageId).toBe(own.id);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await moveIn(issue(page)).click();
  await expect(offers(issue(page))).toHaveText([
    ...["Move back to To do", "Move to Building", "Move to Review", "Mark as done"],
  ]);
});

test("Move stands at the end of the line with the status, also beside a wake-up (B189, B182)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      act(hub, "Builder", "claim", id);
      const wait = { for: "The endurance run", wake: "owner" };
      act(hub, "Builder", "release", id, { note: "It runs", wait });
    },
  });
  await openRow(page, /Rear cover/);
  const top = strip(pane(page));
  await expect(top.locator(".sheet-turn")).toHaveText("Waiting for a wake-up");
  const [status, move] = [
    await top.locator(".sheet-status").boundingBox(),
    await moveIn(pane(page)).boundingBox(),
  ];
  if (!status || !move) throw Error("Not shown");
  expect(move.y).toBeLessThan(status.y + status.height);
  hub.close();
});

test("work that an agent let go of isn't called finished once the owner put it in Review (B189, B181)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      act(hub, "Builder", "claim", id);
      const wait = { for: "The endurance run", wake: "owner" };
      act(hub, "Builder", "release", id, { note: "It runs", wait });
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  await moveIn(issue(page)).click();
  await button(strip(issue(page)), "Move to Review").click();
  await button(page.getByRole("alertdialog"), "Move it").click();
  await expect(strip(issue(page)).locator(".sheet-status")).toHaveText("Status: Review", soon);
  await expect.poll(() => hub.item(id)?.stage, soon).toBe("Review");
  await expect(strip(issue(page))).toContainText(
    "You put this up for review, and you have to review it.",
  );
  hub.close();
});

test("what isn't in the plan says so in the label and has no Move (B189)", async ({ page }) => {
  const d = await desk();
  const into = d.issue("Print the case");
  const [merged, later] = ["The lid is loose", "The lid rattles"].map((title) => d.bug(title));
  const dropped = d.issue("Paint the lid");
  if (!merged || !later) throw Error("No bugs");
  d.decide(merged, { outcome: "merge", into }, -5, "");
  d.decide(later, { outcome: "park" }, -5, "");
  d.act({ type: "dismiss", id: dropped }, -5);
  await open(page, d);
  for (const [key, says] of [
    ["SY-2", "Merged"],
    ["SY-3", "Kept for later"],
    ["SY-4", "Won't do"],
  ] as const) {
    await find(page, key);
    await expect(strip(issue(page)).locator(".sheet-status")).toHaveText(`Status: ${says}`);
    await expect(moveIn(issue(page))).toHaveCount(0);
  }
});
