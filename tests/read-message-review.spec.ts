import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, row, rows } from "./fixtures/inbox";
import { allSaid, entry, find, goTo, issue, needYou, strip } from "./fixtures/nav";

/*
 * A second look at Mark as read at the top of an issue (B184, PH-98): what it clears, what it says
 * when that isn't saved, and what stays as it was.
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
/** The owner writes on another page. */
function mine(hub: Hub, action: object, discussion: string | null = null) {
  const command = { requestId: crypto.randomUUID(), projectId: hub.id, discussion, action };
  const result = hub.discuss({ type: "write", command });
  if (!result.ok) throw Error(result.reason);
  return command.requestId;
}
/** Work that Builder finished, and that waits for a review. */
function finished(hub: Hub, id: string) {
  act(hub, "Builder", "claim", id);
  act(hub, "Builder", "review", id, {
    ...{ note: "Drilled", evidence: "Look at it", verification: "Measured", remaining: "None" },
  });
}
/** The owner changes some work, on another page or before. */
const sends = (hub: Hub, action: object) => ({
  ...{ projectId: hub.id, requestId: crypto.randomUUID(), expectedRevision: revision(hub), action },
});
const edit = (hub: Hub, id: string, fields: object) => {
  const { kind, title } = hub.item(id) ?? {};
  return sends(hub, { type: "edit", id, fields: { kind, title, ...fields } });
};
const waiting = (hub: Hub) => hub.waiting().map((w) => w.line);
const inbox = (page: Page) => strip(pane(page));
const panel = (page: Page) => strip(issue(page));
const button = (page: Page, where = inbox) =>
  where(page).getByRole("button", { name: "Mark as read", exact: true });
/** A double-click as a hand does it, with the time in between that Hub takes to save and draw. */
async function twice(page: Page, where: typeof inbox, wait = 200) {
  const at = await button(page, where).boundingBox();
  if (!at) throw Error("No button");
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.waitForTimeout(wait);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.waitForTimeout(500);
}

test("a double-click in the Inbox clears one message and not the next one unread (B184, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.issue("Front cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      hub.agent("Nav", "discuss", on("RA-2", "The front fits, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge squeaks/);
  await expect(inbox(page)).toContainText("Nav wrote to you.", soon);
  await twice(page, inbox);
  expect(waiting(hub)).toEqual(["The front fits, @Owner."]);
  hub.close();
});

test("a double-click on the issue clears one message and not the next one unread (B184, W21)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      hub.agent("Builder", "discuss", on("RA-1", "The paint is dry, @Owner."));
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await expect(panel(page)).toContainText("Nav wrote to you.", soon);
  await twice(page, panel);
  expect(waiting(hub)).toEqual(["The paint is dry, @Owner."]);
  hub.close();
});

test("pressed again before the page has caught up, it doesn't say that it wasn't saved (B184)", async ({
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
  await expect(panel(page)).toContainText("Nav wrote to you.", soon);
  // Reading what waits takes a second, as with a big catalog.
  const { waiting: read } = hub;
  Object.assign(hub, {
    waiting: async (sure?: string) => {
      const found = read(sure);
      await new Promise((done) => setTimeout(done, 1000));
      return found;
    },
  });
  await button(page, panel).click();
  await page.waitForTimeout(300);
  expect(read()).toEqual([]);
  if (await button(page, panel).isVisible()) await button(page, panel).click();
  await page.waitForTimeout(300);
  await expect(page.locator(".answers")).not.toContainText("couldn't save");
  hub.close();
});

test("a question for the owner isn't cleared as if it needed no answer (B184, PH-98)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      // As the tool tells agents: a question, whose text begins with whom it is for.
      hub.agent("Nav", "discuss", on("RA-1", "@Owner, brass or steel?", { kind: "question" }));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /brass or steel/);
  await expect(inbox(page)).toContainText("Nav asked you something here, and you have to answer");
  await expect(inbox(page).getByRole("button", { name: "Answer", exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/review-question.png" });
  await expect(inbox(page)).not.toContainText("You don't have to answer.");
  hub.close();
});

test("what a topic's button marks is what goes from the Inbox, with two for them in it (B184)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "It squeaks, @Owner."));
      hub.agent("Nav", "discuss", reply(discussion, "I oiled it, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(2, soon);
  // Both have the title of the issue's topic, so the second is found by its place.
  await rows(page).nth(1).click();
  await expect(rows(page).nth(1)).toHaveAttribute("aria-current", "true");
  await pane(page)
    .getByRole("button", { name: /^Mark as read: / })
    .click();
  await page.waitForTimeout(1000);
  // Whatever it cleared, the list has as many as still wait, and as the menu says.
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(waiting(hub).length));
  await expect(rows(page)).toHaveCount(waiting(hub).length);
  hub.close();
});

test("the top button clears the message that is open, with two in one topic (B184)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "It squeaks, @Owner."));
      hub.agent("Nav", "discuss", reply(discussion, "I oiled it, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(2, soon);
  await rows(page).nth(1).click();
  await expect(rows(page).nth(1)).toHaveAttribute("aria-current", "true");
  await button(page).click();
  await expect(rows(page)).toHaveCount(1, soon);
  expect(waiting(hub)).toEqual(["It squeaks, @Owner."]);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  hub.close();
});

test("one that comes just before the press stays in the Inbox (B184)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "It squeaks, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /squeaks/);
  await expect(button(page)).toBeVisible();
  const go = hub.hold("write");
  await button(page).click();
  const discussion = hub.waiting()[0]?.discussion ?? "";
  hub.agent("Nav", "discuss", reply(discussion, "It's worse now, @Owner."));
  go();
  await expect.poll(() => waiting(hub), soon).toEqual(["It's worse now, @Owner."]);
  await expect(rows(page)).toHaveCount(1, soon);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  hub.close();
});

test("a reply that isn't sent stays, and the page leads to it (B184, B150)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "It squeaks, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /squeaks/);
  await pane(page)
    .getByRole("button", { name: /^Reply: / })
    .click();
  await pane(page).getByRole("textbox", { name: "Your reply" }).fill("Which hinge is it?");
  await button(page).click();
  await expect(rows(page)).toHaveCount(0, soon);
  const line = page.locator(".ip-after");
  await expect(line).toContainText("What you haven't sent yet is still there");
  await find(page, "RA-1");
  await allSaid(issue(page));
  await expect(issue(page).getByRole("textbox", { name: "Your reply" })).toHaveValue(
    "Which hinge is it?",
  );
  hub.close();
});

test("when Undo goes, the top says who wrote, also beside another agent's message (B184, B166)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      finished(hub, id);
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await panel(page).getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect(panel(page)).toContainText("Nav wrote to you. You don't have to answer.", soon);
  const last = panel(page).locator(".last-answer");
  await expect(last.getByRole("button", { name: "Undo" })).toBeVisible(soon);
  // Something else, by someone else, that isn't for the owner.
  hub.agent("Builder", "discuss", on("RA-1", "I put the drill back."));
  await expect(last.getByRole("button", { name: "Undo" })).toHaveCount(0, soon);
  await expect(last).toContainText("Builder has written about this since.");
  hub.close();
});

test("cleared from the issue, it isn't new in Messages either (B184, W21)", async ({ page }) => {
  const hub = await openHub(page, {
    size: { width: 700, height: 700 },
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await button(page, panel).click();
  await expect.poll(() => waiting(hub), soon).toEqual([]);
  await expect(panel(page)).not.toContainText("wrote to you", soon);
  await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(0), soon);
  await expect(entry(page, "Messages")).toHaveAccessibleName("Messages");
  hub.close();
});

test("a message on an epic is cleared at the top of its page as well (B184, B152)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("New case", hub.id, { kind: "Epic" });
      hub.agent("Nav", "discuss", on("RA-1", "The case is ordered, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /case is ordered/);
  await page.screenshot({ path: "test-results/review-epic-inbox.png" });
  await expect(
    pane(page)
      .getByRole("button", { name: /^Mark as read/ })
      .first(),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill("RA-1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "New case" }).first()).toBeVisible(soon);
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/review-epic.png" });
  await expect(page.getByRole("button", { name: "Read it", exact: true })).toHaveCount(0);
  hub.close();
});

test("how a question ended stays with its button while the owner reads it (B184, B148)", async ({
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
  await expect(button(page)).toBeVisible();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: "test-results/review-ended.png" });
  await expect(inbox(page)).toContainText("Nav answered what you asked.");
  await expect(button(page)).toBeVisible();
  hub.close();
});

test("what the bar says of a press that wasn't saved is about a press (B184, rule 12)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge squeaks/);
  hub.down = true;
  await button(page).click();
  const bar = page.locator(".answers");
  await expect(bar).toContainText("RA-1", soon);
  await page.screenshot({ path: "test-results/review-refused.png" });
  await expect(row(page, /hinge squeaks/)).toBeVisible();
  // The owner sent nothing here, and there is no text to check.
  await expect(bar).not.toContainText(/Send it again|Check the text/);
  hub.close();
});

test("on the issue the top says what to read, or leads to it, before it can be cleared (B184)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "I threw the old hinge away, @Owner."));
      hub.agent("Builder", "discuss", on("RA-1", "I put the drill back."));
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await expect(panel(page)).toContainText("Nav wrote to you. You don't have to answer.", soon);
  await page.screenshot({ path: "test-results/review-panel.png" });
  // The conversation is closed to its last line, which is Builder's.
  await expect(issue(page).locator(".sheet-last")).toContainText("I put the drill back.");
  await expect(issue(page).getByText("I threw the old hinge away").first()).toBeVisible();
  hub.close();
});

test("by the keys alone, and the focus is never lost (B184, W21)", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      hub.issue("Front cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      hub.agent("Nav", "discuss", on("RA-2", "The front fits, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(2, soon);
  await row(page, /hinge squeaks/).focus();
  await expect(inbox(page)).toContainText("Nav wrote to you.");
  const focus = () =>
    page.evaluate(() => {
      const at = document.activeElement;
      return at === document.body ? "nothing" : (at?.textContent ?? "").slice(0, 60);
    });
  // `a` goes to the answer, and what only has to be read has its button there.
  await page.keyboard.press("a");
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => waiting(hub), soon).toEqual(["The front fits, @Owner."]);
  await expect(rows(page)).toHaveCount(1, soon);
  await page.waitForTimeout(300);
  expect(await focus()).not.toBe("nothing");
  await page.keyboard.press("a");
  await expect(button(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(0, soon);
  await page.waitForTimeout(300);
  expect(await focus()).not.toBe("nothing");
  hub.close();
});

for (const [where, change] of [
  ["done", (hub: Hub, id: string) => hub.work(edit(hub, id, { stage: "Done" }))],
  ["on hold", (hub: Hub, id: string) => hub.work(sends(hub, { type: "hold", id, reason: "Rain" }))],
  ["won't do", (hub: Hub, id: string) => hub.work(sends(hub, { type: "dismiss", id }))],
] as const)
  test(`a message on an issue that is ${where} is cleared the same way (B184)`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        const id = hub.issue("Rear cover");
        const result = change(hub, id);
        if (!result.ok) throw Error(JSON.stringify(result));
        hub.agent("Nav", "discuss", on("RA-1", "It squeaks, @Owner."));
      },
    });
    await goTo(page, "Inbox");
    await openRow(page, /squeaks/);
    await expect(inbox(page)).toContainText("Nav wrote to you. You don't have to answer.");
    await expect(inbox(page).locator(".sheet-turn")).toHaveText("New message");
    await button(page).click();
    await expect(rows(page)).toHaveCount(0, soon);
    expect(waiting(hub)).toEqual([]);
    hub.close();
  });

test("a message in a topic shared with another project is cleared too (B184, PH-14)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const other = hub.add("Synth", "SY");
      hub.issue("Rear cover");
      const { discussion } = hub.agent("Nav", "discuss", on("RA-1", "How I drill the holes."));
      const guest = { project: other, name: null };
      mine(hub, { type: "share", guest, from: null, seen: 1 }, discussion);
      hub.agent(
        "App",
        "discuss",
        {
          discussion,
          action: { type: "reply", to: null, body: "We glue them, @Owner.", audience: "shared" },
        },
        other,
      );
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /glue them|Rear cover|drill/);
  await expect(inbox(page)).toContainText("App from Synth wrote to you. You don't have to answer.");
  await button(page).click();
  await expect(rows(page)).toHaveCount(0, soon);
  expect(waiting(hub)).toEqual([]);
  hub.close();
});

test("a question that was opened again is cleared, and stays in the list when that fails (B184)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    size: { width: 1280, height: 420 },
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
      const all = hub.discuss({ type: "read", projectId: hub.id });
      const resolution = all.ok ? all.discussions[0]?.at(-1)?.id : "";
      hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 99 });
      hub.agent("Nav", "discuss", {
        discussion,
        action: { type: "reopen", resolution, reason: "It's out of stock." },
      });
    },
  });
  // What the page marks by itself once it was in sight isn't meant here.
  const { discuss } = hub;
  let fails = true;
  Object.assign(hub, {
    discuss: (input: { type: string }) =>
      input.type === "seen" && fails ? { ok: false, reason: "storage" } : discuss(input),
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge/);
  await expect(inbox(page)).toContainText("Nav reopened what you asked. You only have to read it.");
  await button(page).click();
  await expect(page.locator(".answers")).toContainText("RA-1", soon);
  await expect(rows(page)).toHaveCount(1);
  fails = false;
  await button(page).click();
  await expect(rows(page)).toHaveCount(0, soon);
  expect(waiting(hub)).toEqual([]);
  hub.close();
});

test("in a narrow window it all fits, and every button has one name (B184)", async ({ page }) => {
  const hub = await openHub(page, {
    size: { width: 360, height: 700 },
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      finished(hub, id);
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      hub.agent("Nav", "discuss", on("RA-1", "The paint is dry, @Owner."));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /hinge squeaks/);
  await expect(button(page)).toBeInViewport({ ratio: 1 });
  await expect(
    pane(page).locator(".sheet-talk [data-entry]").filter({ hasText: "hinge squeaks" }),
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "test-results/review-narrow.png" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBe(0);
  const names = await pane(page)
    .getByRole("button")
    .evaluateAll((all) =>
      all
        .filter((one) => (one as HTMLElement).checkVisibility())
        .map((one) => one.getAttribute("aria-label") ?? one.textContent ?? "")
        .filter((name) => name.startsWith("Mark as read")),
    );
  expect(new Set(names).size).toBe(names.length);
  hub.close();
});

test("finished work and a question come before the message, and stay once that is cleared (B184, B181)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      const id = hub.issue("Rear cover");
      hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
      finished(hub, id);
      const toOwner = { kind: "question", to: { kind: "Owner" } };
      hub.agent("Nav", "discuss", on("RA-1", "Blue or green?", toOwner));
    },
  });
  await goTo(page, "Agents");
  await find(page, "RA-1");
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(3), soon);
  await expect(panel(page).locator(".sheet-turn")).toHaveText("Your turn");
  await expect(button(page, panel)).toHaveCount(0);
  const also = issue(page).locator(".sheet-also");
  await also.getByRole("button", { name: /hinge squeaks/ }).click();
  await expect(panel(page)).toContainText("Nav wrote to you. You don't have to answer.");
  await expect(also).toContainText("Also waits for you:");
  await button(page, panel).click();
  await expect(panel(page).locator(".sheet-turn")).toHaveText("Your turn", soon);
  await expect(button(page, panel)).toHaveCount(0);
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(2), soon);
  expect(waiting(hub)).toEqual(["Blue or green?"]);
  hub.close();
});

for (const { long = 1, ...size } of [
  { width: 360, height: 700 },
  { width: 1280, height: 500 },
  { width: 390, height: 844, long: 200 },
  { width: 1280, height: 720, long: 400 },
  { width: 1280, height: 900, long: 400 },
])
  test(`showing the message leaves the top in view, ${size.width} by ${size.height}, with a text of ${long * 5} words (B184, B181)`, async ({
    page,
  }) => {
    const hub = await openHub(page, {
      size,
      before: (hub) => {
        hub.grants = grants;
        hub.issue("Rear cover", hub.id, { description: "How it goes on. ".repeat(long) });
        hub.agent("Nav", "discuss", on("RA-1", "The hinge squeaks, @Owner."));
        hub.agent("Nav", "discuss", on("RA-1", "The paint is dry, @Owner."));
      },
    });
    await goTo(page, "Inbox");
    await openRow(page, /hinge squeaks/);
    await expect(
      pane(page).locator(".sheet-talk [data-entry]").filter({ hasText: "hinge squeaks" }),
    ).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(500);
    await page.screenshot({
      path: `test-results/review-top-${size.width}-${size.height}-${long}.png`,
    });
    await expect(button(page)).toBeInViewport({ ratio: 1 });
    hub.close();
  });
