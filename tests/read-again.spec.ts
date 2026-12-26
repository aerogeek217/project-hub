import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { allSaid, entry, find, goTo, issue, needYou, strip } from "./fixtures/nav";

/*
 * A third look at Mark as read (B184, PH-98): small windows, long messages, a reply that is begun,
 * and what goes without a press.
 */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const on = (item: string, body: string, more: object = {}) => ({
  action: { type: "start", item, body, ...more },
});
const reply = (discussion: string, body: string) => ({
  discussion,
  action: { type: "reply", to: null, body },
});
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
const act = (hub: Hub, name: string, operation: string, id: string, more: object = {}) =>
  hub.agent(name, operation, { id, expectedRevision: revision(hub), ...more });
function mine(hub: Hub, action: object, discussion: string | null = null) {
  const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion, action };
  const result = hub.discuss({ type: "write", command });
  if (!result.ok) throw Error(result.reason);
  return command.requestId;
}
/** The owner asks Nav something on an issue. */
const question = (hub: Hub, item: string) =>
  mine(hub, {
    ...{ type: "start", kind: "question", subject: "Which hinge?", body: "Brass?", item },
    ...{ to: { kind: "Agent", name: "Nav" }, audience: "project" },
  });
const closes = (hub: Hub, discussion: string, seen: number, text = "Brass") =>
  hub.agent("Nav", "discuss", {
    discussion,
    action: { type: "resolve", text, rationale: "It doesn't rust", seen },
  });
const reopens = (hub: Hub, discussion: string, reason: string) => {
  const all = hub.discuss({ type: "read", projectId: hub.id });
  const topic = all.ok ? all.discussions.find(([one]) => one?.id === discussion) : undefined;
  const resolution = topic?.filter(({ type }) => type === "resolve").at(-1)?.id;
  hub.agent("Nav", "discuss", { discussion, action: { type: "reopen", resolution, reason } });
};
const waiting = (hub: Hub) => hub.waiting().map((w) => w.line);
const button = (page: Page, where = pane) =>
  strip(where(page)).getByRole("button", { name: "Mark as read", exact: true });
const wide = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const long = `The hinge squeaks, @Owner. ${"I measured the gap of the rear cover once more. ".repeat(60)}`;
/** The low ones are windows of 1280 by 800, 1280 by 900 and 1366 by 768 with a zoom of 200%. */
for (const [width, height] of [
  [390, 844],
  [1024, 600],
  [640, 400],
  [640, 450],
  [683, 384],
  [1800, 1000],
] as const)
  for (const where of ["the Inbox", "the panel"] as const)
    test(`in ${where}, ${width} by ${height}, a long message and a reply have room (B184, B181)`, async ({
      page,
    }) => {
      const hub = await openHub(page, {
        size: { width, height },
        before: (hub) => {
          hub.grants = grants;
          hub.issue("Rear cover", hub.id, { description: "How it goes on. ".repeat(40) });
          hub.agent("Nav", "discuss", on("RA-1", long));
          hub.agent("Nav", "discuss", on("RA-1", "The paint is dry, @Owner."));
        },
      });
      const name = `${where.slice(4)}-${width}-${height}`;
      const at = where === "the Inbox" ? pane : issue;
      if (where === "the Inbox") {
        await goTo(page, "Inbox");
        await openRow(page, /hinge squeaks/);
      } else {
        await goTo(page, "Agents");
        await find(page, "RA-1");
        await expect(button(page, at)).toBeVisible(soon);
        await page.screenshot({ path: `test-results/again-${name}-0.png` });
        await strip(at(page)).locator(".sheet-quote button").click();
      }
      const message = at(page).locator(".sheet-talk [data-entry]").filter({ hasText: "squeaks" });
      await expect(message).toBeInViewport();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `test-results/again-${name}-1.png` });
      expect.soft(await wide(page)).toBe(0);
      // A window this low scrolls as a whole, so there it is one or the other.
      if (height >= 480) await expect.soft(button(page, at)).toBeInViewport({ ratio: 1 });
      // Which issue this is about, and where the message begins.
      if (height >= 480)
        await expect
          .soft(at(page).getByRole("heading", { name: "Rear cover" }).first())
          .toBeInViewport({ ratio: 1 });
      await expect.soft(message.getByText("Nav", { exact: true })).toBeInViewport({ ratio: 1 });
      await at(page)
        .getByRole("button", { name: /^Reply: .*hinge/ })
        .click();
      const field = at(page).getByRole("textbox", { name: "Your reply" });
      await expect(field).toBeFocused();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/again-${name}-2.png` });
      await expect.soft(field).toBeInViewport({ ratio: 0.9 });
      await field.fill("Which hinge is it?");
      expect.soft(await wide(page)).toBe(0);
      await button(page, at).click();
      await expect.poll(() => waiting(hub), soon).toEqual(["The paint is dry, @Owner."]);
      // What they typed is still there, on the issue.
      if (where === "the Inbox") await find(page, "RA-1");
      await allSaid(issue(page));
      await expect(issue(page).getByRole("textbox", { name: "Your reply" })).toHaveValue(
        "Which hinge is it?",
      );
      hub.close();
    });

for (const slow of [0, 400, 1500])
  test(`how a question ended stays until they press, when it comes while they read, ${slow} ms to look (B184, B148)`, async ({
    page,
  }) => {
    let discussion = "";
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        const id = hub.issue("Rear cover");
        discussion = question(hub, id);
        hub.agent("Nav", "discuss", reply(discussion, "I look for it."));
      },
    });
    await goTo(page, "Agents");
    await find(page, "RA-1");
    await allSaid(issue(page));
    await issue(page).locator(".sheet-talk [data-entry]").last().click();
    await page.waitForTimeout(1500);
    // Reading what waits takes a moment, as with a big catalog.
    const { waiting: read } = hub;
    Object.assign(hub, {
      waiting: async (sure?: string) => {
        const found = read(sure);
        await new Promise((done) => setTimeout(done, slow));
        return found;
      },
    });
    closes(hub, discussion, 2);
    await expect(issue(page).locator(".sheet-talk")).toContainText("It doesn't rust", soon);
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `test-results/again-ended-${slow}.png` });
    expect(read().map((w) => w.line)).toEqual(["Brass"]);
    hub.close();
  });

test("a question that was opened again stays until they press, also with a message after it (B184, B148)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const discussion = question(hub, hub.issue("Rear cover"));
      closes(hub, discussion, 1);
      reopens(hub, discussion, "It's out of stock.");
      hub.agent("Nav", "discuss", reply(discussion, "I look for another one."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge/);
  await expect(strip(pane(page))).toContainText("Nav reopened what you asked.", soon);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: "test-results/again-reopened.png" });
  expect(waiting(hub)).toEqual(["It's out of stock."]);
  hub.close();
});

test("nothing stays new once all is marked, with two outcomes, a merge and an epic (B184, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const { id } = hub.report("Rear cover") as unknown as { id: string };
      const into = hub.issue("Whole case");
      hub.issue("New case", hub.id, { kind: "Epic" });
      const discussion = question(hub, id);
      closes(hub, discussion, 1);
      reopens(hub, discussion, "It's out of stock.");
      closes(hub, discussion, 3, "Steel");
      const { discussion: other } = hub.agent("Nav", "discuss", on("RA-1", "It fits, @Owner."));
      hub.agent("Nav", "discuss", reply(other, "It's glued, @Owner."));
      hub.agent("Nav", "discuss", on("RA-3", "The case is ordered, @Owner."));
      const action = { type: "triage", id, outcome: "merge", into, note: "The same" };
      const merged = hub.work({
        ...{ projectId: hub.id, requestId: crypto.randomUUID() },
        expectedRevision: revision(hub),
        action,
      });
      if (!merged.ok) throw Error(merged.reason);
    },
  });
  await goTo(page, "Inbox");
  const all = waiting(hub).length;
  expect(all).toBeGreaterThan(3);
  await expect(rows(page)).toHaveCount(all, soon);
  await page.screenshot({ path: "test-results/again-all.png" });
  for (let left = all; left > 0; left--) {
    await rows(page).first().click();
    // An epic has no such strip in the Inbox, and one button of the same name.
    await pane(page)
      .getByRole("button", { name: /^Mark as read/ })
      .first()
      .click();
    await expect(rows(page)).toHaveCount(left - 1, soon);
    await page.waitForTimeout(700);
  }
  expect(waiting(hub)).toEqual([]);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  for (const key of ["RA-2", "RA-1"]) {
    await find(page, key);
    if (await issue(page).locator(".sheet-talk").isVisible()) await allSaid(issue(page));
    await page.waitForTimeout(1500);
    await page.keyboard.press("Escape");
  }
  await page.waitForTimeout(500);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages");
  hub.close();
});

test("Enter held down clears one message and not the next one unread (B184, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.issue("New case", hub.id, { kind: "Epic" });
      for (const key of ["RA-1", "RA-2"]) {
        hub.agent("Nav", "discuss", on(key, `The hinge of ${key} squeaks, @Owner.`));
        hub.agent("Builder", "discuss", on(key, `The paint of ${key} is dry, @Owner.`));
      }
    },
  });
  const held = async () => {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(40);
    }
    await page.keyboard.up("Enter");
    await page.waitForTimeout(700);
  };
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await button(page, issue).focus();
  await held();
  expect(waiting(hub)).toHaveLength(3);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill("RA-2");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "New case" }).first()).toBeVisible(soon);
  const epic = page.locator(".panel-asks");
  await expect(epic).toContainText("The hinge of RA-2 squeaks");
  await page.screenshot({ path: "test-results/again-epic.png" });
  await epic.getByRole("button", { name: "Mark as read" }).focus();
  await held();
  expect(waiting(hub)).toHaveLength(2);
  await expect(epic).toContainText("The paint of RA-2 is dry", soon);
  await epic.getByRole("button", { name: /The paint of RA-2/ }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/again-epic-said.png" });
  await expect(
    page.locator("[data-entry]").filter({ hasText: "The paint of RA-2" }).first(),
  ).toBeInViewport();
  hub.close();
});

test("when Undo goes because of a newer message, it says so beside an older one (B184, B166)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      act(hub, "Builder", "claim", id);
      act(hub, "Builder", "review", id, {
        ...{ note: "Drilled", evidence: "Look at it", verification: "Measured", remaining: "None" },
      });
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await strip(issue(page)).getByRole("button", { name: "Approve and close", exact: true }).click();
  const last = strip(issue(page)).locator(".last-answer");
  await expect(last.getByRole("button", { name: "Undo" })).toBeVisible(soon);
  // The message at the top came before their answer. This one is why it can't be undone.
  hub.agent("Nav", "discuss", on("RA-1", "I put the drill back."));
  await expect(last.getByRole("button", { name: "Undo" })).toHaveCount(0, soon);
  await page.screenshot({ path: "test-results/again-undo.png" });
  await expect(last).toContainText("has written about this since");
  hub.close();
});

test("a press whose answer got lost can be pressed again, and says nothing false (B184)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await expect(button(page, issue)).toBeVisible(soon);
  hub.lose = true;
  await button(page, issue).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/again-lost.png" });
  expect(waiting(hub)).toEqual([]);
  await expect(button(page, issue)).toHaveCount(0);
  // It was saved, so the bar doesn't ask them to try again.
  await expect(page.locator(".answers")).not.toContainText("couldn't mark");
  hub.close();
});

const lengthy = `@Owner, ${"I measured the gap of the rear cover once more. ".repeat(90)}`;
/** How far the messages are scrolled, and what has the focus. */
const where = (page: Page) =>
  page.evaluate(() => [
    Math.round(document.querySelector(".sheet-said")?.scrollTop ?? 0),
    document.activeElement?.tagName,
  ]);

test("Mark as read at the end of a long message leaves them there (B184)", async ({ page }) => {
  const hub = await openHub(page, {
    size: { width: 1280, height: 800 },
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", lengthy));
      hub.agent("Nav", "discuss", reply(discussion as string, "The paint is dry, @Owner."));
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await allSaid(issue(page));
  const said = issue(page).locator(".sheet-talk [data-entry]");
  await said.first().getByRole("button", { name: "Show all" }).click();
  const press = issue(page)
    .locator(".sheet-talk .actions")
    .getByRole("button", {
      name: /^Mark as read/,
    });
  await press.scrollIntoViewIfNeeded();
  await expect(said.last()).toBeInViewport();
  await press.click();
  await expect.poll(() => waiting(hub), soon).toEqual(["The paint is dry, @Owner."]);
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/again-jump.png" });
  // They have read it to its end, and the next one that waits stood right below.
  await expect(said.last()).toBeInViewport();
  hub.close();
});

test("a question that was opened again and answered stays until they press (B184, B148)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const discussion = question(hub, hub.issue("Rear cover"));
      closes(hub, discussion, 1);
      reopens(hub, discussion, "It's out of stock.");
      const action = { type: "reply", to: null, body: "Steel, then.", answer: true };
      hub.agent("Nav", "discuss", { discussion, action });
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge/);
  await expect(strip(pane(page))).toContainText("Nav reopened what you asked.", soon);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: "test-results/again-answered.png" });
  // The page said "This is no longer waiting for you" while they were reading.
  expect(waiting(hub)).toEqual(["It's out of stock."]);
  hub.close();
});

for (const types of [true, false])
  test(`more messages leave them where they ${types ? "type" : "read"} (B184, B141)`, async ({
    page,
  }) => {
    let discussion = "";
    const hub = await openHub(page, {
      size: { width: 1280, height: 800 },
      before: (hub) => {
        hub.grants = grants;
        hub.issue("Rear cover");
        discussion = hub.agent("Nav", "discuss", on("RA-1", lengthy)).discussion as string;
      },
    });
    await goTo(page, "Inbox");
    await openRow(page, /measured/);
    const field = pane(page).getByRole("textbox", { name: "Your reply" });
    if (types) {
      await pane(page)
        .getByRole("button", { name: /^Reply/ })
        .click();
      await page.keyboard.type("Which gap");
    } else {
      await pane(page).getByRole("button", { name: "Show all" }).first().click();
      await pane(page).locator(".sheet-said").hover();
      await page.mouse.wheel(0, 240);
    }
    await page.waitForTimeout(500);
    const before = await where(page);
    hub.agent("Nav", "discuss", reply(discussion, `${lengthy}Second.`));
    await page.waitForTimeout(1000);
    hub.agent("Builder", "discuss", reply(discussion, "I look for the drill."));
    hub.agent("Builder", "discuss", on("RA-1", "The paint is dry, @Owner."));
    await expect(rows(page)).toHaveCount(3, soon);
    await page.waitForTimeout(1500);
    if (types) {
      await expect(field).toBeFocused();
      await expect(field).toBeInViewport({ ratio: 0.9 });
      await page.keyboard.type(" is it?");
      await expect(field).toHaveValue("Which gap is it?");
    } else expect(await where(page)).toEqual(before);
    hub.close();
  });

test("Undo's reason is said once, beside the message and after it was read (B184, B166)", async ({
  page,
}) => {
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
  await goTo(page, "Agents");
  await find(page, "RA-1");
  const last = strip(issue(page)).locator(".last-answer");
  await strip(issue(page)).getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect(last.getByRole("button", { name: "Undo" })).toBeVisible(soon);
  hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
  await expect(strip(issue(page))).toContainText("Nav wrote to you.", soon);
  await expect(last.getByRole("button", { name: "Undo" })).toHaveCount(0, soon);
  await expect(last).not.toContainText("has written about this since");
  await button(page, issue).click();
  await expect(last).toContainText("has written about this since", soon);
  hub.close();
});
