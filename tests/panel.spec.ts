import { expect, type Locator, type Page, test } from "@playwright/test";
import { agents } from "./fixtures/agents";
import { openHub } from "./fixtures/hub-page";
import { pane } from "./fixtures/inbox";
import { openTopic, said, topicRow } from "./fixtures/messages";
import {
  both,
  command,
  details,
  entry,
  expectNeedYou,
  expectStatus,
  find,
  fold,
  goTo,
  ideaIn,
  issue,
  issueRow,
  moreFields,
  moveButton,
  newButton,
  newStatus,
  newTask,
  openPart,
  openProject,
  projectIssues,
  ready,
  strip,
  topBar,
  view,
  work,
  writeBox,
} from "./fixtures/nav";

/* The issue panel beside every page, and issue keys in text (B127, W21). Synthetic data only. */
const heading = (page: Page) => issue(page).getByRole("heading", { level: 2 });
const close = (page: Page) => issue(page).getByRole("button", { name: "Close", exact: true });
const back = (page: Page) =>
  issue(page).getByRole("button", { name: "Back to the issue before", exact: true });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const field = (page: Page, name: string) => issue(page).getByLabel(name, { exact: true });
/** A list to choose from, by the name before it. */
const pick = (page: Page, name: string) => issue(page).getByRole("combobox", { name, exact: true });
const scrolled = (page: Page) => page.evaluate(() => window.scrollY);
const box = async (one: Locator) => {
  const found = await one.boundingBox();
  if (!found) throw Error("Not on the page");
  return found;
};
/** Nothing is cut off or scrolls sideways, on the page or in the panel. */
const fits = async (page: Page, width: number) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  expect(await issue(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
};
const demo = async (page: Page, width = 1280, height = 900) => {
  await page.setViewportSize({ width, height });
  await page.goto("/");
  await ready(page);
};

test("an issue opens beside every page, and closing it gives the page back (B127)", async ({
  page,
}) => {
  await demo(page, 1280, 500);
  const opens: [string, () => Promise<unknown>, () => Locator, string][] = [
    [
      "Inbox",
      async () => {
        await goTo(page, "Inbox");
        await details(pane(page));
      },
      // An issue is whole there already, and only its form opens beside it (B181).
      () => button(pane(page), "Edit"),
      "Edit",
    ],
    [
      "Agents",
      async () => {
        await goTo(page, "Agents");
        await agents(page).last().click();
      },
      () => button(view(page).getByRole("complementary", { name: "Details" }), /^MP-1/),
      "Map the rotary encoder",
    ],
    [
      "Issues",
      () => goTo(page, "Issues"),
      () => button(view(page).locator("tbody"), "Label the function row"),
      "Label the function row",
    ],
    [
      "Macro Pad",
      async () => {
        await openProject(page, "Macro Pad");
        await button(await openPart(page, "Requirements"), /^MP-R1 /).click();
      },
      () => button(view(page).getByRole("complementary", { name: "Selected" }), /MP-1/),
      "Map the rotary encoder",
    ],
    [
      "Issues",
      () => projectIssues(page),
      () => button(view(page), "Label the function row"),
      "Label the function row",
    ],
  ];
  for (const [name, go, opener, title] of opens) {
    await go();
    await opener().scrollIntoViewIfNeeded();
    const at = await scrolled(page);
    await opener().click();
    await expect(heading(page)).toHaveText(title);
    const first = title === "Edit" ? field(page, "Title") : heading(page);
    await expect(first).toBeFocused();
    await expect(view(page)).toHaveAccessibleName(name);
    expect(await scrolled(page)).toBe(at);
    // The page keeps the only first heading, and the panel is a landmark with a name.
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("complementary", { name: "Issue", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(issue(page)).toHaveCount(0);
    await expect(opener()).toBeFocused();
    expect(await scrolled(page)).toBe(at);
  }
  // From the palette it is what had the focus before it.
  await goTo(page, "Projects");
  await entry(page, "Agents").focus();
  await find(page, "mp-2");
  await expect(heading(page)).toHaveText("Label the function row");
  await close(page).click();
  await expect(issue(page)).toHaveCount(0);
  await expect(entry(page, "Agents")).toBeFocused();
});

test("the panel stands beside a list and over other pages, and the page stays in use (B127)", async ({
  page,
}) => {
  await demo(page, 1440);
  await goTo(page, "Issues");
  const search = view(page).getByRole("searchbox", { name: "Find in issues" });
  await search.fill("the");
  const row = (name: string) => view(page).locator("tbody tr", { hasText: name });
  await button(row("Map the rotary encoder"), "Map the rotary encoder").click();
  const [list, panel, bar] = [
    await box(view(page)),
    await box(issue(page)),
    await box(topBar(page)),
  ];
  expect(panel.width).toBe(580);
  expect(panel.x + panel.width).toBe(1440);
  expect(panel.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  expect(list.x + list.width).toBeLessThanOrEqual(panel.x);
  const marked = view(page).locator("tbody [aria-current=true]");
  await expect(marked).toHaveText("Map the rotary encoder");
  // Another row takes its place. It isn't one step on from the first.
  await button(row("Label the function row"), "Label the function row").click();
  await expect(heading(page)).toHaveText("Label the function row");
  await expect(back(page)).toHaveCount(0);
  await expect(marked).toHaveText("Label the function row");
  await search.fill("rotary");
  await expect(row("Label the function row")).toHaveCount(0);
  await expect(heading(page)).toHaveText("Label the function row");
  // Escape in the page's own field is about that field.
  await search.press("Escape");
  await expect(issue(page)).toBeVisible();
  // Another page closes it, and has no Back that would open it again.
  await goTo(page, "Inbox");
  await expect(issue(page)).toHaveCount(0);

  // Over a page it leaves the page as wide as it was.
  const before = await box(view(page));
  await find(page, "mp-1");
  await expect(heading(page)).toHaveText("Map the rotary encoder");
  expect(await box(view(page))).toEqual(before);
  await expect(issue(page)).not.toHaveCSS("box-shadow", "none");
  // Its project's name leads to the epics, and Back brings the panel along.
  await button(issue(page), "Open Macro Pad").click();
  await expect(issue(page)).toHaveCount(0);
  await expect(view(page)).toHaveAccessibleName("Issues");
  await view(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(view(page)).toHaveAccessibleName("Inbox");
  await expect(heading(page)).toHaveText("Map the rotary encoder");
  await expect(button(issue(page), "Open Macro Pad")).toBeFocused();
});

test("an issue opened from inside the panel takes its place, with a way back (B127)", async ({
  page,
}) => {
  await demo(page);
  await openProject(page, "Pocket Synth");
  await projectIssues(page);
  const add = async (title: string, more?: () => Promise<unknown>) => {
    await newTask(page);
    await field(page, "Title").fill(title);
    await more?.();
    await button(issue(page), "Save").click();
    await expect(heading(page)).toHaveText(title);
    await expect(heading(page)).toBeFocused();
  };
  await add("Filter");
  await add("Cutoff knob", async () => {
    await moreFields(page);
    const waits = issue(page).getByRole("group", { name: "Waits for" });
    await waits.getByRole("checkbox", { name: "Filter" }).check();
  });
  await expect(back(page)).toHaveCount(0);
  await fold(page, "What this waits for");
  const first = button(issue(page), "PS-1 Filter").first();
  await first.click();
  await expect(heading(page)).toHaveText("Filter");
  await expect(heading(page)).toBeFocused();
  await fold(page, "Issues waiting for this");
  const next = button(issue(page), "PS-2 Cutoff knob");
  await next.click();
  await expect(heading(page)).toHaveText("Cutoff knob");
  await expect(view(page).locator(".pick[aria-current=true]")).toHaveText(/Cutoff knob/);
  // Each step back lands on what led on from there.
  await back(page).click();
  await expect(next).toBeFocused();
  await back(page).click();
  await expect(first).toBeFocused();
  await expect(back(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(topBar(page).getByRole("button", { name: "New issue" })).toBeFocused();
});

test("status, priority, who has it and its epic change in place (B127)", async ({ page }) => {
  await demo(page);
  await openProject(page, "Pocket Synth");
  await newTask(page);
  await field(page, "Title").fill("Filter");
  await pick(page, "Type").selectOption("Epic");
  await button(issue(page), "Save").click();
  // An epic is a page, which the form for it gives way to.
  await expect(view(page).getByRole("heading", { level: 1 })).toHaveText("Filter");
  await expect(issue(page)).toHaveCount(0);
  await newTask(page);
  await field(page, "Title").fill("Cutoff knob");
  await moreFields(page);
  await field(page, "Due date").fill("2027-02-03");
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Cutoff knob");

  await moveButton(page).focus();
  await page.keyboard.press("Enter");
  await button(strip(page), "Start it myself").press("Enter");
  await expectStatus(page, "Doing");
  await expect(moveButton(page)).toBeFocused();
  await button(strip(page), "Stop working on this").click();
  await field(page, "Priority").selectOption({ label: "High" });
  await field(page, "Epic").selectOption({ label: "Filter" });
  await expect(button(issue(page), "Open PS-1")).toBeVisible();
  const who = field(page, "Who");
  await expect(who.locator("option:checked")).toHaveText("Nobody");
  await who.selectOption({ label: "Someone else…" });
  await field(page, "Name").fill("Sam");
  await button(issue(page), "Give it to them").click();
  await expect(who.locator("option:checked")).toHaveText("Sam");
  await who.selectOption({ label: "You" });
  await expect(who.locator("option:checked")).toHaveText("You");
  // A date is typed in parts, so it is saved on the way out of it.
  await field(page, "Due").fill("2027-03-04");
  await field(page, "Due").press("Enter");
  const mark = issue(page).getByRole("checkbox", { name: "I check this myself" });
  await fold(page, "Who's working on this");
  await mark.click();
  await expect(mark).toBeChecked();
  await expect(issue(page)).toContainText("No agent can close this without you.");

  await page.reload();
  await ready(page);
  await find(page, "ps-2");
  await expectStatus(page, "Doing");
  await expect(field(page, "Priority").locator("option:checked")).toHaveText("High");
  await expect(field(page, "Epic").locator("option:checked")).toHaveText("Filter");
  await expect(who.locator("option:checked")).toHaveText("You");
  await expect(field(page, "Due")).toHaveValue("2027-03-04");
  // A claim is somebody's for a time, so the choice gives way to what can be done about it.
  await fold(page, "Who's working on this");
  await expect(mark).toBeChecked();
  await button(issue(page), "Start working on this").click();
  await expect(who).toHaveCount(0);
  await work(issue(page));
  await button(issue(page), "Change").click();
  await expect(
    issue(page).locator("details.fold > summary", { hasText: "Who's working on this" }),
  ).toBeFocused();
  await button(issue(page), "Stop working on this").click();
  await work(issue(page));
  await expect(who).toBeVisible();
});

test("what waits for the owner says so in the panel and leads to its row (B127)", async ({
  page,
}) => {
  await demo(page);
  await goTo(page, "Issues");
  await find(page, "mp-1");
  // Once, above the title, with whose turn it is and the answers (B181, W30).
  const asked = "Builder asked you a question, and this waits for your answer.";
  await expect(strip(page)).toContainText(asked);
  await expect(strip(page)).toContainText("Your turn");
  await expect(issue(page).locator("h2").first()).toHaveAccessibleDescription(asked);
  await expect(issue(page)).toContainText("What should the encoder control first?");
  await expect(issue(page)).not.toContainText(/waiting for you/i);
  await find(page, "mp-2");
  await expect(strip(page)).toContainText("Builder finished this, and you have to check it.");
  await expect(button(strip(page), "Approve and close")).toBeVisible();
  await expect(issue(page)).not.toContainText(/waiting for you/i);
  // It is answered right there, and says at once that nobody waits for them any more.
  await find(page, "mp-1");
  await expect(button(strip(page), "Answer")).toBeDisabled();
  await issue(page).getByRole("radio", { name: "Volume" }).check();
  await button(strip(page), "Answer").click();
  await expect(strip(page)).toContainText("You answered this.");
  await expect(strip(page)).not.toContainText("Your turn");
  await expect(strip(page)).toContainText("Builder went quiet 10 minutes ago", { timeout: 9_000 });
});

test("what is typed in the panel stays when it closes and when an agent writes (B127)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      id = hub.issue("Filter sweep");
      hub.issue("Case");
      // With no coordinator there, what an agent reports is the owner's.
      hub.grants.splice(0);
    },
  });
  await ready(page);
  await goTo(page, "Issues");
  const open = (name: string) => button(view(page).locator("tbody"), name).click();
  await open("Filter sweep");
  await fold(page, "Messages");
  const note = writeBox(page).getByRole("textbox");
  await note.fill("Try 5 ms");
  // Escape would throw nothing away, but it isn't meant here either.
  await note.press("Escape");
  await expect(note).toBeFocused();
  hub.report("Softer attack");
  await page.waitForTimeout(6_000);
  await expect(note).toHaveValue("Try 5 ms");
  // Closed, nothing holds the page back any more, and the note is there the next time.
  await close(page).click();
  await expectNeedYou(page, 1);
  await open("Case");
  await fold(page, "Messages");
  await expect(note).toHaveValue("");
  await open("Filter sweep");
  await fold(page, "Messages");
  await expect(note).toHaveValue("Try 5 ms");
  await button(writeBox(page), "Send").click();
  await expect(note).toHaveValue("");
  await expect((await fold(page, "Messages")).getByRole("listitem").first()).toContainText(
    "Try 5 ms",
  );

  // The form keeps what was changed in it, also through a save that is refused.
  await details(issue(page));
  await button(issue(page), "Edit").click();
  await expect(heading(page)).toHaveText("Edit");
  await field(page, "Title").fill("Filter sweep, slower");
  hub.report("Warmer reverb");
  const revision = hub.list().projects[0]?.revision;
  hub.work({
    projectId: hub.id,
    requestId: crypto.randomUUID(),
    expectedRevision: revision,
    action: { type: "ownerCheck", id, on: true },
  });
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Filter sweep, slower");
  // The other change is still there.
  await fold(page, "Who's working on this");
  await expect(issue(page).getByRole("checkbox", { name: "I check this myself" })).toBeChecked();

  // A new task waits in the same way, until Cancel drops it.
  await newTask(page);
  await field(page, "Title").fill("Wire the jack");
  await close(page).click();
  await newTask(page);
  await expect(field(page, "Title")).toHaveValue("Wire the jack");
  await button(issue(page), "Cancel").click();
  await expect(issue(page)).toHaveCount(0);
  await newTask(page);
  await expect(field(page, "Title")).toHaveValue("");
  hub.close();
});

test("a key in text opens its issue, and nothing else in the text does anything (B127)", async ({
  page,
}) => {
  const hostile = [
    "RA-1 and ra-2, but not RA-99, XRA-1, src/RA-1.md or https://evil.test/RA-1.",
    "<img src=x onerror=alert(1)> <a href='javascript:alert(1)'>RA-3</a>",
    "[RA-2](https://evil.test) `RA-1` ![RA-1](https://evil.test/x.png)",
    "",
    "    RA-1 in code",
  ].join("\n");
  const plain = hostile.split("\n")[0];
  const hub = await openHub(page, {
    before: (hub) => {
      hub.issue("Filter sweep", hub.id, { description: hostile });
      hub.issue("Case", hub.id, { description: "Holds RA-1." });
      const says = { type: "start", kind: "update", to: null, audience: "project" };
      hub.agent("App", "discuss", { action: { ...says, subject: "Which case?", body: hostile } });
    },
  });
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  page.on("dialog", (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await ready(page);
  const revision = hub.list().projects[0]?.revision;
  /** The keys that open something in a text, and that nothing else there can be used. */
  const keys = async (text: Locator, found: string[]) => {
    await expect(text.locator("button")).toHaveText(found);
    await expect(text.locator("a, img, iframe, script, [onerror]")).toHaveCount(0);
  };

  // In Markdown only text is looked through. A tag stays text, so the key in it is one.
  await find(page, "ra-1");
  const text = issue(page).locator(".panel-text");
  await keys(text, ["RA-1", "ra-2"]);
  await expect(text).toContainText("<img src=x onerror=alert(1)>");
  await expect(text).toContainText("RA-99, XRA-1, src/RA-1.md");
  await expect(text.locator("code").first()).toHaveText("RA-1");
  const second = text.getByRole("button", { name: "ra-2" });
  await expect(second).toHaveAttribute("title", "Case");
  await second.click();
  await expect(heading(page)).toHaveText("Case");
  await expect(heading(page)).toBeFocused();
  await back(page).click();
  await expect(second).toBeFocused();
  await page.keyboard.press("Escape");

  // The same in a topic. In its row they are text, since the row itself is the button.
  await openTopic(page, /Which case\?/);
  await expect(topicRow(page, /Which case\?/)).toContainText("RA-1 and ra-2, but not RA-99");
  await expect(topicRow(page, /Which case\?/).locator("button")).toHaveCount(0);
  const message = said(page, 1);
  await expect(message).toContainText(plain ?? "");
  await expect(message.locator("a, img, iframe, script")).toHaveCount(0);
  await message.getByRole("button", { name: "ra-2", exact: true }).click();
  await expect(heading(page)).toHaveText("Case");
  await expect(view(page)).toHaveAccessibleName("Messages");
  await page.keyboard.press("Escape");
  await expect(message.getByRole("button", { name: "ra-2", exact: true })).toBeFocused();
  await message.getByRole("button", { name: "RA-1", exact: true }).first().click();
  await expect(heading(page)).toHaveText("Filter sweep");

  // It opened no address, asked nothing and wrote nothing.
  expect(asked.filter((url) => !url.startsWith("http://127.0.0.1"))).toEqual([]);
  expect(hub.list().projects[0]?.revision).toBe(revision);
  hub.close();
});

test("at 360 pixels the panel covers the page, which takes no focus (B127)", async ({ page }) => {
  await demo(page, 360, 740);
  await goTo(page, "Agents");
  await agents(page).last().click();
  const opener = button(view(page).getByRole("complementary", { name: "Details" }), /^MP-1/);
  await opener.click();
  await expect(heading(page)).toHaveText("Map the rotary encoder");
  const panel = await box(issue(page));
  expect([panel.x, panel.width]).toEqual([0, 360]);
  await fits(page, 360);
  for (const name of ["Messages", "Who's working on this", "History", "About this issue"] as const)
    await fold(page, name);
  await fits(page, 360);
  await page.screenshot({ path: "test-results/panel-narrow.png" });
  // Tab goes through the panel and the frame, never to what is covered.
  await work(issue(page));
  await heading(page).focus();
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("main"))).toBe(false);
  }
  await close(page).scrollIntoViewIfNeeded();
  await expect(close(page)).toBeInViewport({ ratio: 1 });
  await close(page).click();
  await expect(opener).toBeFocused();
  // The form for a new one has the same room.
  await openProject(page, "Macro Pad");
  await newTask(page);
  await fits(page, 360);
  // Wide again, the page is back in use beside it.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator("main")).not.toHaveAttribute("inert");
});

test("the panel works from the keyboard, and Escape closes one thing at a time (B127)", async ({
  page,
}) => {
  await demo(page);
  await goTo(page, "Issues");
  const opener = button(view(page).locator("tbody"), "Map the rotary encoder");
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(heading(page)).toBeFocused();
  // From the heading it goes to what is asked at the top, then on below, and all shows the focus.
  const seen: (string | null | undefined)[] = [];
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("Tab");
    seen.push(
      await page.evaluate(() => {
        const at = document.activeElement as HTMLElement;
        // A choice shows it around all of itself.
        const label = at.closest("label");
        const shows = [label ?? at, at].some(
          (one) => getComputedStyle(one).outlineStyle === "solid",
        );
        if (!shows) return `no outline: ${at.outerHTML}`;
        if (at instanceof HTMLInputElement)
          return (label?.querySelector("b, span") ?? label)?.textContent;
        return at instanceof HTMLSelectElement ? at.labels?.[0]?.textContent : at.textContent;
      }),
    );
  }
  expect(seen).toEqual([
    "Dismiss",
    "Priority",
    "Who",
    "Timeline scrubbingBuilder suggests this",
    "",
    "I need an answer",
    "Send",
  ]);
  // What waits for the owner is above the heading, the last button first.
  await heading(page).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(button(strip(page), "Dismiss")).toBeFocused();

  // A menu of the frame hears Escape first, and the page beneath hears it last.
  await newButton(page).click();
  await page.keyboard.press("Escape");
  await expect(newButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(issue(page)).toBeVisible();
  await command(page, "Issues");
  await expect(issue(page)).toHaveCount(0);
  await opener.click();
  await heading(page).focus();
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(view(page)).toHaveAccessibleName("Issues");
  await expect(opener).toBeFocused();
});

test("an idea in the panel becomes an issue in an epic, or stays an idea (B127)", async ({
  page,
}) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.issue("Filter", hub.id, { kind: "Epic" });
      hub.idea("Softer attack");
      hub.idea("Warmer reverb");
    },
  });
  await ready(page);
  await find(page, "ra-2");
  const idea = ideaIn(page);
  await expect(strip(page)).toContainText(
    "App had this idea, your coordinator sorts it first, and you have nothing to do.",
  );
  // Nobody named an epic, so it goes into none by itself.
  const where = idea.getByLabel(/^Epic/);
  await expect(where.locator("option:checked")).toHaveText("None");
  await where.selectOption({ label: "RA-1: Filter" });
  await button(idea, "Add to backlog").click();
  await expectStatus(page, "To do");
  await expect(field(page, "Epic").locator("option:checked")).toHaveText("Filter");
  await page.keyboard.press("Escape");
  await find(page, "ra-3");
  await button(idea, "Keep for later").click();
  await expect(issue(page).locator(".last-answer")).toHaveText(
    /^You kept this for later at .+\.Undo$/,
  );
  await expect(strip(page)).not.toContainText("coordinator");
  await expect(button(idea, "Add to backlog")).toBeVisible();
  await expectNeedYou(page, 0);
  await expect(both(page).getByRole("alert")).toHaveCount(0);
  hub.close();
});

test("a new task asks little, and the rest is folded and says what is set in it (B127)", async ({
  page,
}) => {
  await demo(page);
  await openProject(page, "Macro Pad");
  await newTask(page);
  const form = issue(page).locator("form");
  const seen = form.locator("label:visible");
  await expect(seen).toHaveText([
    /^Title/,
    /^Type/,
    /^Description/,
    /^Priority/,
    "I check this myself",
  ]);
  const title = field(page, "Title");
  expect((await box(title)).width).toBeGreaterThan(400);
  const more = form.locator("details.fold");
  await expect(more).not.toHaveAttribute("open");
  await expect(more.locator("summary")).toHaveText("More");
  await title.fill("Playback");
  await pick(page, "Type").selectOption("Epic");
  await button(issue(page), "Save").click();
  const epic = view(page).getByRole("heading", { level: 1 });
  await expect(epic).toHaveText("Playback");

  // Edit leaves out what the page itself changes, and a save keeps that as it is.
  const choice = (name: string) => view(page).getByRole("combobox", { name, exact: true });
  const when = choice("When");
  await when.selectOption("Later");
  await expect(when).toHaveValue("Later");
  await view(page).locator("summary", { hasText: "About this epic" }).click();
  const priority = choice("Priority").locator("option:checked");
  await choice("Priority").selectOption({ label: "High" });
  await expect(priority).toHaveText("High");
  await button(view(page), "More for this epic").click();
  await button(view(page), "Edit").click();
  await expect(title).toBeFocused();
  await expect(seen).toHaveText([/^Title/, /^Description/]);
  await title.fill("Playback controls");
  await button(issue(page), "Save").click();
  await expect(epic).toHaveText("Playback controls");
  await expect(when).toHaveValue("Later");
  await expect(priority).toHaveText("High");

  // With an epic there is one to choose. What is set in the fold stands on its line.
  await newTask(page);
  await expect(pick(page, "Epic")).toBeVisible();
  await pick(page, "Epic").selectOption({ label: "Playback controls" });
  await title.fill("Jump ten seconds");
  await moreFields(page);
  await field(page, "Due date").fill("2027-02-03");
  await issue(page)
    .getByRole("group", { name: "Waits for" })
    .getByRole("checkbox", { name: "Map the rotary encoder" })
    .check();
  await field(page, "Files it changes").fill("src/knob\nsrc/jump");
  await pick(page, "Checked by (person or agent)").selectOption("Agent");
  await field(page, "Checked by (name)").fill("Checker");
  await field(page, "Given to (name)").fill("Sam");
  const line =
    "More (due date, waits for 1 issue, changes 2 files, given to somebody, somebody checks it)";
  await expect(more.locator("summary")).toHaveText(line);
  // A fold that was closed again keeps it, and so does closing the panel.
  await more.locator("summary").click();
  await close(page).click();
  await newTask(page);
  await expect(more).not.toHaveAttribute("open");
  await expect(more.locator("summary")).toHaveText(line);
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Jump ten seconds");
  await expect(field(page, "Due")).toHaveValue("2027-02-03");
  await expect(pick(page, "Epic").locator("option:checked")).toHaveText("Playback controls");

  // Nor does a save lose anything that stayed folded.
  await details(issue(page));
  await button(issue(page), "Edit").click();
  await expect(more.locator("summary")).toHaveText(line);
  await title.fill("Jump by ten seconds");
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Jump by ten seconds");
  await expect(pick(page, "Epic").locator("option:checked")).toHaveText("Playback controls");
  await expect(field(page, "Due")).toHaveValue("2027-02-03");
  await details(issue(page));
  await button(issue(page), "Edit").click();
  await moreFields(page);
  await expect(
    issue(page).getByRole("textbox", { name: "Files it changes", exact: true }),
  ).toHaveValue("src/knob\nsrc/jump");
  await expect(pick(page, "Checked by (person or agent)")).toHaveValue("Agent");
  await expect(field(page, "Checked by (name)")).toHaveValue("Checker");
  await expect(field(page, "Given to (name)")).toHaveValue("Sam");
  // Its epic isn't in this form, so a choice taken back there leaves it alone.
  await pick(page, "Part of").selectOption({ label: "Label the function row" });
  await expect(more.locator("summary")).toContainText("part of MP-2");
  await pick(page, "Part of").selectOption({ label: "Nothing else" });
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Jump by ten seconds");
  await expect(pick(page, "Epic").locator("option:checked")).toHaveText("Playback controls");
});

test("while a new task is being saved, its folded line names nothing that isn't there (B127)", async ({
  page,
}) => {
  await openHub(page, { before: (hub) => void hub.issue("Filter sweep") });
  await ready(page);
  await openProject(page, "Radio");
  await newTask(page);
  await field(page, "Title").fill("Jump ten seconds");
  // Hub takes its time over this one.
  await page.evaluate(() => {
    const at = window as unknown as {
      portfolio: { work: (input: unknown) => Promise<unknown> };
      goOn: () => void;
    };
    const { work } = at.portfolio;
    at.portfolio.work = async (input) => {
      await new Promise<void>((goOn) => Object.assign(at, { goOn }));
      return work(input);
    };
  });
  await button(issue(page), "Save").click();
  // The fields are off now, so none of them has anything to say.
  await expect(field(page, "Title")).toBeDisabled();
  await expect(issue(page).locator("form details.fold > summary")).toHaveText("More");
  await page.evaluate(() => (window as unknown as { goOn: () => void }).goOn());
  await expect(heading(page)).toHaveText("Jump ten seconds");
});

test("an error in a folded field opens the fold and goes to the field (B127)", async ({ page }) => {
  await demo(page);
  await openProject(page, "Macro Pad");
  await newTask(page);
  await field(page, "Title").fill("Jump ten seconds");
  const more = await moreFields(page);
  const save = button(issue(page), "Save");
  // Hub's own check of what was typed.
  await field(page, "Files it changes").fill("src/*");
  await more.locator("summary").click();
  await save.click();
  await expect(issue(page).getByRole("alert")).toContainText(
    "Something in “Files it changes” isn't right.",
  );
  await expect(more).toHaveAttribute("open");
  await expect(field(page, "Files it changes")).toBeFocused();
  await field(page, "Files it changes").fill("");
  // The browser's: a start date without its year.
  const start = field(page, "Start date");
  await start.focus();
  await page.keyboard.type("02");
  await more.locator("summary").click();
  await save.click();
  await expect(more).toHaveAttribute("open");
  await expect(start).toBeFocused();
  await start.fill("2027-02-03");
  // And what Hub refuses, here work that starts while something it needs isn't done.
  await moreFields(page);
  await newStatus(page).selectOption("Doing");
  const needs = issue(page).getByRole("group", { name: "Waits for" });
  await needs.getByRole("checkbox", { name: "Label the function row" }).check();
  await more.locator("summary").click();
  await save.click();
  await expect(issue(page).getByRole("alert")).toContainText(
    "this issue waits for others that aren't done yet. Finish those first.",
  );
  await expect(more).toHaveAttribute("open");
  await expect(needs.getByRole("checkbox").first()).toBeFocused();
  await needs.getByRole("checkbox").nth(1).uncheck();
  await field(page, "Due date").fill("2027-01-31");
  await more.locator("summary").click();
  await save.click();
  await expect(issue(page).getByRole("alert")).toContainText(
    "Nothing was saved. Check the dates, the parent and the links.",
  );
  await expect(field(page, "Due date")).toBeFocused();
  await field(page, "Due date").fill("");
  // A subtask can't do without the work it is part of, so that moves up beside its type.
  await newStatus(page).selectOption({ label: "To do" });
  await more.locator("summary").click();
  await pick(page, "Type").selectOption("Subtask");
  await save.click();
  await expect(pick(page, "Part of")).toBeFocused();
});

test("the folds of an issue stand close together, and an empty one is left out (B127)", async ({
  page,
}) => {
  await demo(page);
  await openProject(page, "Pocket Synth");
  await newTask(page);
  await field(page, "Title").fill("Wire the jack");
  await button(issue(page), "Save").click();
  await expect(heading(page)).toHaveText("Wire the jack");
  const lines = issue(page).locator("details.fold > summary");
  await details(issue(page));
  await expect(lines).toHaveText(["History", "Who's working on this", "About this issue"]);
  // They stand open there, and fold like anywhere else.
  for (const line of await lines.all()) await line.click();
  const tops: number[] = [];
  for (const line of await lines.all()) {
    const at = await box(line);
    expect(at.height).toBeGreaterThanOrEqual(24);
    tops.push(at.y);
  }
  for (const [i, top] of tops.slice(1).entries()) {
    expect(top - (tops[i] ?? 0)).toBeGreaterThanOrEqual(30);
    expect(top - (tops[i] ?? 0)).toBeLessThanOrEqual(36);
  }
  await expect(issue(page).locator("details[open]")).toHaveCount(0);
});

test("work the owner takes from an agent is theirs to start, and nobody says the agent is on it (B151)", async ({
  page,
}) => {
  const hub = await openHub(page);
  const id = hub.issue("Draw the needle", hub.id, { assignee: { kind: "Agent", name: "Builder" } });
  const { revision: expectedRevision } = hub.store.get(hub.id) ?? {};
  hub.agent("Builder", "claim", { id, expectedRevision });
  await goTo(page, "Issues");
  await issueRow(page, "Draw the needle").click();
  await fold(page, "Who's working on this");
  await expect(issue(page)).toContainText("Builder is working on this");
  await button(issue(page), "Take it from Builder").click();
  await expect(issue(page)).toContainText("For you, for 30 minutes");
  await button(issue(page), "Start working on this").click();
  await expect(issue(page)).toContainText("You're working on this until");
  await expect(button(issue(page), "Stop working on this")).toBeVisible();
  hub.close();
});
