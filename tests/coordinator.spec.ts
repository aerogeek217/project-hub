import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { CoordinatorDesk } from "./fixtures/coordinator-desk";
import { expectNeedYou, goTo, openPart, openProject, settingsButton, view } from "./fixtures/nav";

/* The one agent that finishes what others did (B138, W25), on screen. A stubbed desktop answers by
   the rules every write follows, on a synthetic project. */
const at = new Date(2026, 11, 22, 12);
const only = "Only Planner may finish what other agents did. What Planner did itself comes to you.";
const gone = "Planner isn't connected, so finished work comes to you.";
/** With access, and silent since five hours before the page opens (B89). */
const quiet = "Planner hasn't been heard from since 7:00 AM";
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/coordinator-${name}.png` });

async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/coordinator-desk")>(
    fileURLToPath(new URL("./fixtures/coordinator-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.CoordinatorDesk(at);
}
async function open(page: Page, d: CoordinatorDesk, size = { width: 1280, height: 740 }) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => d.projects());
  await page.exposeFunction("hubWork", (cmd: unknown) => d.work(cmd));
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(() => {
    const hub = window as unknown as Record<string, (input?: unknown) => Promise<unknown>>;
    let changes = 0;
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects?.() }),
        work: (cmd: unknown) => hub.hubWork?.(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings?.(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: await hub.hubGrants?.(), events: [], changes }),
        images: async () => ({ type: "read", problem: "gone" }),
      },
    });
  });
  await page.setViewportSize(size);
  await page.goto("/");
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
const checks = (page: Page) => view(page).locator(".checks-button");
const dialog = (page: Page) => page.getByRole("dialog", { name: "How much you check in Synth" });
const starting = (page: Page) =>
  page.getByRole("dialog", { name: "Start a work session in Synth" });

const find = (page: Page) =>
  starting(page).getByRole("combobox", { name: /^Work in this session/ });
const found = (page: Page) =>
  starting(page).getByRole("listbox", { name: "Work" }).getByRole("option");
/** Opens the form that starts a session, from the Details of the project. */
async function begin(page: Page) {
  await openProject(page);
  await openPart(page, "Work sessions");
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(starting(page)).toBeVisible();
}
/** How many pixels of the form are out of sight, in it or below the window. */
const hidden = (page: Page) =>
  starting(page).evaluate((root) => {
    const parts = root.querySelector(".session-start-parts") ?? root;
    const under = Math.max(0, root.getBoundingClientRect().bottom - innerHeight);
    return under + parts.scrollHeight - parts.clientHeight;
  });

test("the owner names who may finish work, for a project and for all of them (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true, Scout: true });
  await open(page, d);
  await openProject(page);
  await checks(page).click();
  const lead = dialog(page).getByRole("combobox", { name: "Coordinator" });
  await expect(lead.locator("option")).toHaveText([
    "Same as my other projects (any agent with full access)",
    "Planner",
    "Scout",
  ]);
  await lead.selectOption("Planner");
  await expect(dialog(page)).toContainText(only);
  // Where only the owner finishes work there's nobody to choose.
  await dialog(page)
    .getByRole("radio", { name: /^You check everything/ })
    .check();
  await expect(lead).toHaveCount(0);
  await dialog(page)
    .getByRole("radio", { name: /^Your coordinator checks/ })
    .check();
  await expect(lead).toHaveValue("Planner");
  await lead.scrollIntoViewIfNeeded();
  await shot(page, "check");
  await dialog(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(d.sent).toEqual([{ type: "level", level: "delegated", coordinator: "Planner" }]);

  // Its access ends: the choice stays and says what that means.
  await meanwhile(page, () => d.who({ Scout: true }));
  await checks(page).click();
  await expect(lead).toHaveValue("Planner");
  await expect(dialog(page)).toContainText(gone);
  // With access that it doesn't use, it says since when.
  await meanwhile(page, () => d.who({ Planner: false, Scout: true }));
  await expect(dialog(page)).toContainText(`${quiet}, so finished work comes to you.`);
  await meanwhile(page, () => d.who({ Scout: true }));
  await expect(dialog(page)).toContainText(gone);
  await page.keyboard.press("Escape");

  await settingsButton(page).click();
  const box = page.getByRole("dialog", { name: "Settings" });
  await box.getByRole("button", { name: "How much you check", exact: true }).click();
  await expect(box).toContainText(/finished work, .?Planner.? coordinates/);
  const every = box.getByRole("combobox", { name: "Coordinator" });
  await expect(every.locator("option")).toHaveText(["Any agent with full access", "Scout"]);
  await every.selectOption("Scout");
  await shot(page, "settings");
  await box.getByRole("button", { name: "Save settings", exact: true }).click();
  await expect(box).toHaveCount(0);
  expect(d.prefs.review).toEqual({ level: "checkpoints", coordinator: "Scout" });
  await checks(page).click();
  await expect(lead.locator("option").first()).toHaveText("Same as my other projects (Scout)");
});

test("some work is left to one agent, all on one screen (B138)", async ({ page }) => {
  const d = await desk();
  d.who({ Planner: true, Scout: false });
  const { redesign } = d.checkout();
  await open(page, d);
  await begin(page);
  await shot(page, "start-empty");
  await expect(find(page)).toBeFocused();
  await find(page).fill("redes");
  await expect(found(page)).toHaveText(["SY-1 Checkout redesignEpic, 9 open issues"]);
  await shot(page, "start-find");
  await find(page).press("Enter");
  // The usual choices are made. Only the owner says how long (ADR 0051).
  const start = starting(page);
  await expect(start.getByRole("list", { name: "Picked for this session" })).toHaveText(
    "SY-1 Checkout redesign, 9 open issues",
  );
  const lead = start.getByRole("combobox", { name: "Coordinator" });
  await expect(lead).toHaveValue("Planner");
  // The box is gone with an epic picked, so the focus is on what comes next.
  await expect(lead).toBeFocused();
  const level = start.getByRole("combobox", { name: "How much you check" });
  await expect(level.locator("option:checked")).toHaveText("Planner checks finished work");
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start.getByRole("alert")).toHaveText("Say how long, or until when.");
  await start.getByRole("button", { name: "8 hours" }).click();
  await expect(start.getByRole("alert")).toHaveCount(0);
  await expect(start.getByRole("region", { name: "What still comes to you" })).toContainText(
    "SY-10, marked “I check this myself”",
  );
  const says = start.locator(".session-effect");
  await expect(says).toContainText(
    "Until the session ends, only you and Planner can finish this work. The rest of the project stays as it is.",
  );
  await expect(says).toContainText("That's 8 h from now.");
  // Nothing of it has to be scrolled, also with the longest words there can be.
  await level.selectOption("You check finished work");
  await level.selectOption("Planner checks finished work");
  expect(await hidden(page)).toBe(0);
  await shot(page, "start");
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start).toHaveCount(0);
  expect(d.sent.at(-1)).toMatchObject({
    action: {
      objectives: ["Checkout redesign"],
      coordinator: { name: "Planner" },
      package: { level: "delegated", items: [redesign] },
    },
  });
  const left = view(page).locator(".session-facts > div").filter({ hasText: "Work in this" });
  await expect(left.locator("dd")).toHaveText(
    "Checkout redesign9 open issues. Planner checks finished work.",
  );
  await expect(view(page).getByRole("heading", { name: "Work session" })).toBeFocused();
  await shot(page, "open");
});

test("a few issues are picked by number or name, and the start says what it changes (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true, Scout: true });
  const { ids, mine, redesign } = d.checkout();
  d.act({ type: "level", level: "hands-on", capability: redesign }, -200);
  await open(page, d);
  await begin(page);
  const start = starting(page);
  // Epics first, before anything is typed.
  await find(page).press("ArrowDown");
  await expect(found(page)).toHaveText([
    "SY-1 Checkout redesignEpic, 9 open issues",
    "SY-11 SearchEpic, 1 open issue",
  ]);
  await find(page).press("Escape");
  await expect(found(page)).toHaveCount(0);
  await expect(start).toBeVisible();
  await find(page).fill("nothing like it");
  await expect(start.getByRole("listbox")).toHaveText("Nothing open goes by that.");
  await find(page).fill("2");
  await expect(found(page).first()).toContainText("SY-2 Shorten the address form");
  await find(page).press("Enter");
  await find(page).fill("sy-10");
  await found(page).first().click();
  await expect(find(page)).toBeFocused();
  // An epic would take their place, so it isn't offered any more.
  await find(page).fill("e");
  await expect(found(page).first()).not.toContainText("Epic");
  await find(page).press("Escape");
  // Two could coordinate, and nothing says which.
  const lead = start.getByRole("combobox", { name: "Coordinator" });
  await expect(lead).toHaveValue("");
  await start.getByRole("button", { name: "2 hours" }).click();
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start.getByRole("alert")).toHaveText("Choose the agent that coordinates this work.");
  await lead.selectOption("Planner");
  await expect(start).toContainText(
    "You check everything in Checkout redesign now. Until this session ends, Planner checks finished work, and agents start without a plan.",
  );
  await expect(start).toContainText("SY-10, marked “I check this myself”");
  expect(await hidden(page)).toBe(0);
  await shot(page, "start-issues");
  // Closed to look elsewhere, it's as it was. With everything checked by the owner, it says so.
  await page.keyboard.press("Escape");
  await expect(start).toHaveCount(0);
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(start.getByRole("list", { name: "Picked for this session" })).toContainText("SY-10");
  await start
    .getByRole("combobox", { name: "How much you check" })
    .selectOption("You check everything");
  await expect(start).toContainText("Until the session ends, only you can finish this work.");
  await expect(start).not.toContainText("agents start without a plan");
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start).toHaveCount(0);
  expect(d.sent.at(-1)).toMatchObject({
    action: { package: { level: "hands-on", items: [ids[0], mine] } },
  });
  await expect(view(page).locator(".session-facts")).toContainText(
    "2 issues2 open issues. You check everything.",
  );
});

test("a start with no agent to choose, or one that isn't there, says so on a narrow page (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.checkout();
  await open(page, d, { width: 390, height: 844 });
  await begin(page);
  const start = starting(page);
  const none =
    "There's no agent to choose yet. Give one full access under Agent access, and its name shows here.";
  await expect(start).toContainText(none);
  await find(page).fill("sy-1");
  await find(page).press("Enter");
  await start.getByRole("button", { name: "4 hours" }).click();
  await start.getByRole("button", { name: "Start now" }).click();
  await expect(start.getByRole("alert")).toHaveText(none);
  await meanwhile(page, () => d.who({ Planner: false }));
  await expect(start.getByRole("combobox", { name: "Coordinator" })).toHaveValue("Planner");
  await expect(start).toContainText(`${quiet}, so finished work comes to you.`);
  await shot(page, "start-narrow");
  expect(await start.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await start.getByRole("button", { name: "Cancel" }).click();
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(start.getByRole("list", { name: "Picked for this session" })).toHaveCount(0);
});

test("the buttons of a start stay in sight in a narrow or a low window (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true });
  d.checkout();
  await open(page, d);
  await begin(page);
  const start = starting(page);
  await find(page).fill("sy-1");
  await find(page).press("Enter");
  const level = start.getByRole("combobox", { name: "How much you check" });
  await start.getByRole("button", { name: "Start now" }).click();
  const parts = [
    start.getByRole("button", { name: "Cancel" }),
    start.getByRole("button", { name: "Start now" }),
    start.getByRole("alert"),
  ];
  for (const [width, height] of [
    [700, 740],
    [700, 600],
    [390, 844],
    [390, 600],
    [700, 420],
    [390, 420],
  ] as const) {
    await page.setViewportSize({ width, height });
    // At the top of the form and at its end.
    for (const field of [start.getByRole("heading").first(), level, start.getByRole("textbox")]) {
      await field.evaluate((e) => e.scrollIntoView({ block: "nearest" }));
      for (const part of parts) await expect(part).toBeInViewport({ ratio: 1 });
      await expect(field).toBeInViewport({ ratio: 0.99 });
    }
    expect(await start.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    await shot(page, `start-${width}-${height}`);
  }
});

const rows = (page: Page) => view(page).locator(".ip-list .inbox-row");
const pane = (page: Page) => view(page).locator(".inbox-detail");
/** What is open and why it is there, and what the answer does that stands ready. */
const is = (page: Page) => pane(page).locator(".what-it-is");
const next = (page: Page) => pane(page).locator(".next-step");

test("the Inbox says whom finished work waits for, and counts it once it's yours (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true, Scout: true });
  const { redesign, ids, search } = d.checkout();
  d.act({ type: "level", level: "delegated", coordinator: "Planner" }, -200);
  const [first = "", second = "", third = ""] = ids;
  d.send(first, "Builder", -30);
  // Planner did all there was in this epic, so nobody but the owner finishes it.
  const only = [...d.p.history].flatMap(({ work: w }) =>
    w && "item" in w && w.item.parent === search ? w.item.id : [],
  );
  const request = d.send(only[0] ?? "", "Planner", -20);
  d.act({ type: "close", id: only[0] ?? "", request }, -10);
  await open(page, d);
  await expectNeedYou(page, 1);
  await expect(rows(page).first()).toContainText("Search");
  await expect(rows(page).first()).toContainText("Planner did this itself");
  await expect(is(page)).toHaveText(
    "Everything in this epic is done. It comes to you because Planner did the work in it itself.",
  );
  await expect(next(page)).toHaveText("Open SY-11, and set it to done if it's right.");
  await expect(pane(page).getByRole("button", { name: "Open SY-11" })).toBeVisible();

  await view(page).getByText("Worth a look (1)").click();
  const waits = rows(page).filter({ hasText: "Shorten the address form" });
  await expect(waits).toContainText("Waiting for Planner");
  await waits.click();
  await expect(is(page)).toHaveText("Finished work from Builder. Planner will check it.");
  await expect(next(page)).toHaveText(
    "If you approve, SY-2 is done, and Planner doesn't have to check it.",
  );
  await pane(page).getByRole("button", { name: "Send back…" }).click();
  await expect(next(page)).toHaveText("SY-2 goes back to Builder. Planner checks it next time.");
  await pane(page).getByRole("button", { name: "Cancel" }).click();
  await shot(page, "inbox");

  // Nobody has heard from Planner for hours: it is the owner's, counted, and says why.
  await meanwhile(page, () => {
    d.send(second, "Builder", -1);
    d.who({ Planner: false, Scout: true });
    // Sent now, it goes straight to the owner, and says the same.
    d.send(third, "Builder", 0);
  });
  await expectNeedYou(page, 4);
  await expect(rows(page).filter({ hasText: "Keep the cart" })).toContainText(quiet);
  await expect(view(page).getByText(/^Worth a look/)).toHaveCount(0);
  await expect(waits).toContainText(quiet);
  const comes = (why: string) =>
    `Finished work from Builder to check. It comes to you because ${why}.`;
  await expect(is(page)).toHaveText(comes(quiet));
  await expect(next(page)).toHaveText("If you approve, SY-2 is done.");
  await shot(page, "inbox-silent");
  await pane(page).getByRole("button", { name: "Send back…" }).click();
  await expect(next(page)).toHaveText(
    "SY-2 goes back to Builder. Planner checks it next time if Hub has heard from it again by then. If not, it comes to you.",
  );
  await pane(page).getByRole("button", { name: "Cancel" }).click();
  // The panel of the issue says the same.
  await pane(page).getByRole("button", { name: "SY-2", exact: true }).click();
  const panel = page.locator(".issue-panel .what-it-is");
  await expect(panel).toHaveText(comes(quiet));
  // Once the owner takes its access away, it isn't connected, there and in the list.
  await meanwhile(page, () => d.who({ Scout: true }));
  await expect(panel).toHaveText(comes("Planner isn't connected"));
  await page.keyboard.press("Escape");
  await expect(waits).toContainText("Planner isn't connected");
  await expect(is(page)).toHaveText(comes("Planner isn't connected"));
  await pane(page).getByRole("button", { name: "Approve", exact: true }).click();
  await page.clock.runFor(10_000);
  await expectNeedYou(page, 3);
  // Back again, Planner has what waited for it. What came to the owner stays with them.
  await meanwhile(page, () => d.who({ Planner: true, Scout: true }));
  await expectNeedYou(page, 2);
  await expect(rows(page).filter({ hasText: "Keep the cart" })).not.toContainText("Planner");
  expect(redesign).toBeTruthy();
});

test("an epic in Review is one row, one that waits is none of yours yet, and a missing reviewer is named (B89, B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true, Scout: true });
  const { search, loose } = d.checkout();
  d.act({ type: "level", level: "delegated", coordinator: "Planner" }, -200);
  const parts = d.issue("Order the parts");
  const box = d.issue("Gift wrap", { kind: "Epic" });
  const pieces = [d.issue("Fold the paper", { parent: box })];
  for (const { work: w } of d.p.history)
    if (w && "item" in w && w.item.parent === search) pieces.push(w.item.id);
  for (const id of new Set(pieces)) {
    const request = d.send(id, "Planner", -60);
    d.act({ type: "close", id, request }, -50);
  }
  d.edit(search, { stage: "Review" }, -40);
  d.edit(box, { dependencies: [parts] }, -40);
  await open(page, d);
  await expectNeedYou(page, 1);
  await expect(rows(page).filter({ hasText: "Search" })).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Planner did this itself");
  await expect(is(page)).toHaveText(
    "Everything in this epic is done. It comes to you because Planner did the work in it itself.",
  );
  await expect(next(page)).toHaveText("If you approve, SY-11 is done.");
  await shot(page, "inbox-epic");
  await pane(page).getByRole("button", { name: "Approve", exact: true }).click();
  await page.clock.runFor(10_000);
  await expectNeedYou(page, 0);

  await view(page).getByText("Worth a look (1)").click();
  const waits = rows(page).filter({ hasText: "Gift wrap" });
  await expect(waits).toContainText("Waiting for SY-14");
  await waits.click();
  const later = "Everything in this epic is done. It can't be finished before SY-14 is.";
  await expect(is(page)).toHaveText(later);
  await expect(next(page)).toHaveText("Nobody has to do anything about SY-15 until then.");
  await shot(page, "inbox-later");
  await pane(page).getByRole("button", { name: "Open SY-15" }).click();
  await expect(page.locator(".issue-panel .what-it-is")).toHaveText(later);
  await page.keyboard.press("Escape");

  // Scout moves it there for an agent that Hub hasn't heard from, and Planner isn't there either.
  await meanwhile(page, () => {
    d.who({ Planner: false, Scout: true });
    const worker = { kind: "Agent", name: "Scout" };
    d.edit(
      loose,
      { stage: "Review", worker, reviewer: { kind: "Agent", name: "Flight" } },
      1,
      "Scout",
    );
  });
  await expectNeedYou(page, 1);
  const lost = rows(page).filter({ hasText: "Tidy the footer" });
  await expect(lost).toContainText("Flight isn't connected");
  await lost.click();
  await expect(is(page)).toHaveText(
    "Finished work from Scout to check. It comes to you because Flight isn't connected.",
  );
  await shot(page, "inbox-hand");
});

test("forty reviews by an agent that left wait under Can wait, each with its reason (B89)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Scout: true });
  const reviewer = { kind: "Agent", name: "Flight" };
  const old = Array.from({ length: 40 }, (_, n) => {
    const id = d.issue(`Old fix ${n + 1}`);
    d.edit(id, { reviewer }, -280 + n);
    d.send(id, "Builder", -240 + n);
    return id;
  });
  const fresh = d.issue("Show the total sooner");
  d.edit(d.issue("Pay with one button"), { lane: "Now", dependencies: [fresh] }, -30);
  d.send(fresh, "Builder", -20);
  await open(page, d);
  await expectNeedYou(page, 41);
  // What came today and holds up work is on top, and not under what has waited for so long.
  await expect(rows(page).first()).toContainText("Show the total sooner");
  const list = view(page).locator(".ip-list");
  await expect(list.getByText("Holding up work (1)")).toBeVisible();
  await expect(list.getByText("Can wait (40)")).toBeVisible();
  await expect(rows(page).filter({ hasText: "Flight isn't connected" })).toHaveCount(40);
  await expect(view(page).getByText(/^Worth a look/)).toHaveCount(0);
  const first = rows(page).filter({ hasText: /Old fix 1(?!\d)/ });
  await first.click();
  await expect(is(page)).toHaveText(
    "Finished work from Builder to check. It comes to you because Flight isn't connected.",
  );
  await expect(next(page)).toHaveText(/^If you approve, SY-\d+ is done\.$/);
  await shot(page, "inbox-forty");
  await pane(page).getByRole("button", { name: "Approve", exact: true }).click();
  await page.clock.runFor(10_000);
  await expectNeedYou(page, 40);
  expect(d.stage(old[0] ?? "")).toBe("Done");

  // Once Flight is back it goes on with the rest, and none of them is counted.
  await meanwhile(page, () => d.who({ Scout: true, Flight: true }));
  await expectNeedYou(page, 1);
  await view(page).getByText("Worth a look (39)").click();
  await expect(rows(page).filter({ hasText: "Flight is checking this" })).toHaveCount(39);
  // Where agents check each other's work, another has them while Flight is away.
  await meanwhile(page, () => {
    d.who({ Scout: true });
    d.act({ type: "level", level: "delegated" }, 1);
  });
  await expectNeedYou(page, 1);
  await expect(rows(page).filter({ hasText: "Waiting for a coordinator" })).toHaveCount(39);
});

test("once a session ends, the Inbox leads to what was finished and what waits (B138)", async ({
  page,
}) => {
  const d = await desk();
  d.who({ Planner: true });
  const { redesign, ids } = d.checkout();
  d.leave([redesign], -280, 240);
  ids.slice(0, 7).forEach((id, i) => {
    d.finish(id, "Builder", -270 + 10 * i);
  });
  d.send(ids[7] ?? "", "Planner", -60);
  await open(page, d);
  const line = view(page).getByRole("region", { name: "Work session in Synth" });
  await expect(line).toHaveText(
    "The work session in Synth ended at 11:20 AM. Planner finished 7 issues, and 1 thing waits for you. See what Planner finished",
  );
  await shot(page, "inbox-ended");
  await line.getByRole("button", { name: "See what Planner finished" }).click();
  await expect(view(page)).toHaveAccessibleName("Synth");
  const came = view(page).locator(".session-came");
  await expect(came).toContainText(
    "Planner finished 7 issues, and 1 thing waits for you. 1 open issue is left besides that.",
  );
  const finished = came.getByRole("region", { name: "Finished by Planner (7)" });
  await expect(finished.getByRole("listitem")).toHaveCount(6);
  await finished.getByRole("button", { name: "Show 1 more" }).click();
  await expect(finished.getByRole("listitem")).toHaveCount(7);
  await shot(page, "ended");
  await came
    .getByRole("region", { name: "Waiting for you (1)" })
    .getByRole("button", { name: "SY-9 Offer a receipt by email" })
    .click();
  await expect(pane(page)).toContainText("Offer a receipt by email");
  const why = "Finished work from Planner to check. It comes to you because Planner did it itself.";
  await expect(is(page)).toHaveText(why);
  await pane(page).getByRole("button", { name: "Send back…" }).click();
  await expect(next(page)).toHaveText("SY-9 goes back to Planner, and Hub adds a bug for it.");
  await pane(page).getByRole("button", { name: "Cancel" }).click();
  await expect(rows(page).first()).toContainText("Planner did this itself");
  await line.getByRole("button", { name: "Hide this" }).click();
  await expect(line).toHaveCount(0);
  await page.reload();
  await goTo(page, "Inbox");
  await expect(rows(page).first()).toBeVisible();
  await expect(line).toHaveCount(0);
});
