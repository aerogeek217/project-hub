import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";
import { waits } from "./fixtures/inbox";
import {
  fold,
  issue,
  openPart,
  openProject,
  projectLink,
  settingsButton,
  topBar,
  view,
} from "./fixtures/nav";

/* The work session in the Details of a project (PH-9, B134), in the browser demo with synthetic data. */
const nine = Date.parse("2026-12-21T14:00:00.000Z");
/** The made-up session runs on New York time, so the computer does too, wherever the tests run. */
test.use({ timezoneId: "America/New_York" });
/** The fixture runs the real rules, which import folders as Vite resolves them. */
const fixture = async () =>
  (
    await runnerImport<typeof import("./fixtures/session")>(
      fileURLToPath(new URL("./fixtures/session.ts", import.meta.url)),
    )
  ).module;
async function open(page: Page, project: Project, minutes: number, zone = {}) {
  await page.clock.install({ time: nine + minutes * 60_000 });
  await page.setViewportSize({ width: 1280, height: 900, ...zone });
  await page.addInitScript((p) => {
    if (!localStorage.getItem("hub.demo.v2"))
      localStorage.setItem("hub.demo.v2", JSON.stringify({ version: 2, projects: [p] }));
  }, project);
  await page.goto("/");
  await openSession(page);
}
/** The part about work sessions in the Details of the project. */
async function openSession(page: Page) {
  await openProject(page, "Pocket Synth");
  await openPart(page, "Work sessions");
}
test("a project without a work session only offers to start one (PH-5, PH-9)", async ({ page }) => {
  await open(page, (await fixture()).quiet(), 5);
  await expect(view(page).getByText("work session")).toHaveCount(2);
  await expect(view(page).getByRole("button", { name: "Start a work session" })).toBeVisible();
  await expect(view(page).getByRole("timer")).toHaveCount(0);
});

const stored = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem("hub.demo.v2") ?? "{}").projects[0],
  ) as Promise<Project>;
const panelOf = (page: Page) =>
  view(page).getByRole("region", { name: "Work session", exact: true });
const fact = (page: Page, name: string) =>
  panelOf(page).locator("dl > div").filter({ hasText: name }).locator("dd");

test("an open session shows its time, its workers and what waits, as the items do (PH-5)", async ({
  page,
}) => {
  await open(page, (await fixture()).running(), 44.5);
  const panel = panelOf(page);
  const check = async () => {
    await expect(fact(page, "Time left")).toHaveText("1 h 15 min");
    await expect(fact(page, "Started")).toHaveText("9:00 AM");
    await expect(fact(page, "Ends")).toHaveText("11:00 AM, New York time");
    // 42 and a half minutes twice, 30 for the claim that ran out, and 25 and 26 for the two delivered.
    await expect(fact(page, "Time worked, all together")).toHaveText("2 h 46 min");
    await expect(fact(page, "Next report")).toHaveText("due since 9:22 AM PS-3");
    await expect(fact(page, "Look at the plan again")).toHaveText("10:02 AM PS-2");
    await expect(fact(page, "Coordinator")).toHaveText("Lead");
    const heads = panel.getByRole("heading", { level: 3 });
    await expect(heads).toHaveText([
      "Stopped reporting (1)",
      "Being worked on (2)",
      "Not started (1)",
      "In review (1)",
    ]);
    const working = panel.getByRole("region", { name: "Being worked on" });
    await expect(working).toContainText("Builder has 17 min left of 1 h");
    await expect(working).toContainText(
      "Tester has 1 h 15 min left of 3 h, because the session ends then",
    );
    await expect(panel.getByRole("region", { name: "Stopped reporting" })).toContainText(
      "Helper hasn't reported since 9:02 AM",
    );
    await expect(panel.getByRole("region", { name: "Not started" })).toContainText(
      "Ready to start since 9:40 AM",
    );
    await expect(panel.getByRole("region", { name: "In review" })).toContainText("Waiting for you");
  };
  await check();
  await page.screenshot({ path: "test-results/session-open.png", fullPage: true });
  // The number that waits leads to the Inbox of this project. The top names it.
  await fact(page, "Waiting for you").getByRole("button").click();
  await expect(waits(page)).toHaveText("1 waiting for you");
  await expect(view(page).getByRole("navigation", { name: "Breadcrumb" })).toContainText(
    "Pocket Synth",
  );
  await expect(topBar(page)).toContainText("Only Pocket Synth");
  await page.reload();
  await openSession(page);
  await check();
  // The item says the same in its own detail.
  const row = panel.getByRole("listitem").filter({ hasText: "Case drawing" });
  const lines = await row.locator("small").allTextContents();
  expect(lines.length).toBeGreaterThan(1);
  await row.getByRole("button").click();
  await fold(page, "Sessions");
  const detail = issue(page).getByRole("region", {
    name: "In the work session: stopped reporting",
  });
  for (const line of lines) await expect(detail).toContainText(line);
  await expect(detail).toContainText("Asked for: Check the parser");
});

test("work isn't free to start before its plan is approved, on the panel and the item (B63, PH-5)", async ({
  page,
}) => {
  await open(page, (await fixture()).running(), 44.5);
  const waits = panelOf(page).getByRole("region", { name: "Not started" });
  await expect(waits).toContainText("Ready to start since 9:40 AM");
  await settingsButton(page).click();
  const box = page.getByRole("dialog", { name: "Settings" });
  await box.getByRole("button", { name: "How much you check", exact: true }).click();
  await box.getByRole("radio", { name: "You check everything Hands-on", exact: true }).check();
  await box.getByRole("button", { name: "Save settings", exact: true }).click();
  await expect(box).toHaveCount(0);
  await expect(waits).toContainText("Needs a plan that you've approved");
  await expect(waits).not.toContainText("Ready to start");
  await waits.getByRole("listitem").first().getByRole("button").click();
  await fold(page, "Sessions");
  await expect(
    issue(page).getByRole("region", { name: "In the work session: not started" }),
  ).toContainText("Needs a plan that you've approved");
});

test("the countdown runs by itself, and the panel closes with the deadline (PH-5)", async ({
  page,
}) => {
  await open(page, (await fixture()).running(), 109.5);
  await expect(fact(page, "Time left")).toHaveText("10 min");
  const { revision } = await stored(page);
  await page.clock.runFor(61_000);
  await expect(fact(page, "Time left")).toHaveText(/^9:[12]\d$/);
  await page.clock.runFor(10 * 60_000);
  const last = view(page).getByRole("region", { name: "Last work session" });
  await expect(last).toContainText("Ended December 21 at 11:00 AM.");
  await expect(last).toContainText("3 reports never came");
  // Time writes nothing.
  expect((await stored(page)).revision).toBe(revision);
});

test("a computer that slept shows the time as it is when it wakes (PH-6)", async ({ page }) => {
  await open(page, (await fixture()).running(), 44.5);
  await expect(fact(page, "Time left")).toHaveText("1 h 15 min");
  // The lid is closed for half an hour, and then past the deadline.
  await page.clock.fastForward("30:00");
  await expect(fact(page, "Time left")).toHaveText("45 min");
  await expect(panelOf(page).getByRole("region", { name: "Stopped reporting" })).toContainText(
    "Builder hasn't reported since",
  );
  await page.clock.fastForward("02:00:00");
  await expect(view(page).getByRole("region", { name: "Last work session" })).toContainText(
    "Ended December 21 at 11:00 AM.",
  );
  await expect(panelOf(page)).toHaveCount(0);
});

test("the owner starts, pauses, extends and finishes a session by keyboard (PH-5)", async ({
  page,
}) => {
  await open(page, (await fixture()).quiet(), 5);
  const start = view(page).getByRole("button", { name: "Start a work session" });
  await start.focus();
  await page.keyboard.press("Enter");
  const form = view(page).getByRole("form", { name: "Start a work session" });
  await form.getByLabel("Goals, one on each line").fill("Tune the filter\n\nTest it");
  // There is no usual length: it has to be said.
  await form.getByRole("button", { name: "Start now" }).press("Enter");
  await expect(form.getByRole("alert")).toHaveText("Say how long, or until when.");
  await form.getByLabel("Hours").fill("1");
  await form.getByLabel("Minutes").fill("30");
  await expect(form.getByRole("status")).toContainText("1 h 30 min from now");
  await page.screenshot({ path: "test-results/session-start.png", fullPage: true });
  await form.getByRole("button", { name: "Start now" }).press("Enter");
  const panel = panelOf(page);
  await expect(panel.getByRole("list", { name: "Goals" }).getByRole("listitem")).toHaveText([
    "Tune the filter",
    "Test it",
  ]);
  await expect(panel.getByRole("heading", { name: "Work session" })).toBeFocused();
  await expect(fact(page, "Time left")).toHaveText(/^1 h (30|29) min$/);

  await panel.getByRole("button", { name: "Pause the work session" }).press("Enter");
  const resume = panel.getByRole("button", { name: "Resume the work session" });
  await expect(resume).toBeFocused();
  await expect(panel.locator(".session-said")).toHaveText(
    "The work session is paused, but the clock keeps running.",
  );
  await expect(panel).toContainText("Paused, but the clock keeps running.");
  // An agent wrote meanwhile: the owner's click still counts.
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("hub.demo.v2") as string);
    const [p] = data.projects;
    const last = p.history.at(-1);
    p.revision++;
    p.history.push({ ...last, revision: p.revision, work: undefined, before: last.after });
    localStorage.setItem("hub.demo.v2", JSON.stringify(data));
  });
  await resume.press("Enter");
  await expect(panel.getByRole("button", { name: "Pause the work session" })).toBeFocused();

  const extend = panel.getByRole("button", { name: "Extend the work session" });
  await extend.press("Enter");
  const more = panel.getByRole("form", { name: "Extend the work session" });
  await more.getByLabel("How long").selectOption("Until a time you set");
  const { work } = (await stored(page)).history.at(-1) as never as {
    work: { session: { end: string; timeZone: string } };
  };
  const zoned = (at: number) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: work.session.timeZone,
      dateStyle: "short",
      timeStyle: "short",
    })
      .format(at)
      .replace(" ", "T");
  const end = Date.parse(work.session.end);
  await more.getByLabel(/^Until \(/).fill(zoned(end - 20 * 60_000));
  await expect(more.getByRole("status")).toContainText("To end it sooner, finish the session.");
  await more.getByRole("button", { name: "Extend" }).press("Enter");
  await expect(more.getByRole("alert")).toContainText("Choose a time later than");
  await more.getByLabel("How long").selectOption("Add time");
  await more.getByLabel("Minutes").fill("45");
  await expect(more.getByRole("alert")).toHaveCount(0);
  await expect(more.getByRole("status")).toContainText("45 min more. That leaves 2 h 1");
  await page.screenshot({ path: "test-results/session-extend.png", fullPage: true });
  await more.getByRole("button", { name: "Extend" }).press("Enter");
  await expect(extend).toBeFocused();
  await expect(fact(page, "Ends")).toContainText(/It was \d+:\d\d [AP]M at first\./);
  await expect(fact(page, "Time left")).toHaveText(/^2 h 1\d min$/);

  const finish = panel.getByRole("button", { name: "Finish the work session" });
  await finish.press("Enter");
  const over = panel.getByRole("form", { name: "Finish the work session" });
  await over.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(finish).toBeFocused();
  await finish.press("Enter");
  await over.getByRole("button", { name: "Finish now" }).press("Enter");
  const last = view(page).getByRole("region", { name: "Last work session" });
  await expect(last.getByRole("heading", { name: "Last work session" })).toBeFocused();
  await expect(last).toContainText("The work session is finished.");
  await expect(last.getByRole("button", { name: "Start a new work session" })).toBeVisible();
  const acts = (await stored(page)).history.flatMap(({ work }) =>
    work?.type === "session" ? [work.act] : [],
  );
  expect(acts).toEqual(["start", "pause", "resume", "extend", "finish"]);
});

test("finishing names who still has work, on a narrow window (PH-5)", async ({ page }) => {
  await open(page, (await fixture()).running(), 44.5, { width: 390, height: 844 });
  const panel = panelOf(page);
  await panel.getByRole("button", { name: "Finish the work session" }).click();
  const form = panel.getByRole("form", { name: "Finish the work session" });
  await expect(form).toContainText("The session ends now, 1 h 15 min before 11:00 AM.");
  await expect(form.getByRole("listitem")).toHaveCount(3);
  await expect(form).toContainText("A report has been due since 9:22 AM");
  await expect(form).toContainText("Hub can't stop an agent.");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/session-narrow.png", fullPage: true });
  await form.getByRole("button", { name: "Finish now" }).click();
  const last = view(page).getByRole("region", { name: "Last work session" });
  await expect(last).toContainText("Ended December 21 at 9:44 AM.");
  await expect(last).toContainText("3 may still be running");
  await last.getByRole("button", { name: "Show summary" }).click();
  await expect(last).toContainText("You finished it before its end at 11:00 AM.");
});

test("a window that Hub no longer answers says so, and still counts down (PH-5)", async ({
  page,
}) => {
  const { module: prefs } = await runnerImport<typeof import("../packages/contracts/preferences")>(
    fileURLToPath(new URL("../packages/contracts/preferences.ts", import.meta.url)),
  );
  await page.addInitScript(
    ({ prefs, p }) => {
      const hub = window as unknown as { gone?: boolean };
      Object.assign(window, {
        portfolio: {
          list: async () => ({ version: 2, projects: [p] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          access: async () => {
            if (hub.gone) throw Error("gone");
            return { grants: [], events: [], changes: 0 };
          },
        },
      });
    },
    { prefs: prefs.defaults(), p: (await fixture()).running() },
  );
  await open(page, (await fixture()).running(), 44.5);
  await expect(fact(page, "Last update")).toHaveText("9:44 AM");
  await expect(panelOf(page).getByRole("alert")).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { gone: boolean }).gone = true;
  });
  await page.clock.runFor(6 * 60_000);
  await expect(panelOf(page).getByRole("alert")).toContainText(
    "This window hasn't heard from Hub since 9:44 AM, so what you see may be old. The time left is right.",
  );
  await expect(fact(page, "Time left")).toHaveText(/^1 h (8|9) min$/);
});

test("the last session's closing handoff opens on the project page (PH-9)", async ({ page }) => {
  await open(page, (await fixture()).ended(), 200);
  const panel = view(page).getByRole("region", { name: "Last work session" });
  await expect(panel).toContainText("Ended December 21 at 11:00 AM.");
  await expect(panel).toContainText(
    "1 may still be running, 1 finished but not checked yet, 1 not started. 1 report never came.",
  );
  const button = panel.getByRole("button", { name: "Show summary" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  // By keyboard, as anything else on the page.
  await button.focus();
  await page.keyboard.press("Enter");
  const hide = panel.getByRole("button", { name: "Hide summary" });
  await expect(hide).toBeFocused();
  await expect(panel).toContainText("December 21, 9:00 AM to 11:00 AM, New York time.");
  await expect(panel).toContainText("Ship the filter");
  const silent = panel.getByRole("region", { name: "Maybe still running" });
  await expect(silent).toContainText("Knob labels");
  await expect(silent).toContainText(
    "Hub last heard from Builder at 9:02 AM, and a report that was due at 9:22 AM never came.",
  );
  await expect(silent).toContainText("It may still be running.");
  const delivered = panel.getByRole("region", { name: "Finished, not checked yet" });
  for (const text of [
    "abc1234",
    "Scope trace",
    "Windows build",
    "skipped tests",
    "Waiting for your check",
  ])
    await expect(delivered).toContainText(text);
  await expect(panel.getByRole("region", { name: "Done" })).toHaveCount(0);
  await expect(panel.getByRole("region", { name: "What's left to do" })).toContainText(
    "Needs a new work session, and has to be given out again",
  );
  await expect(panel).toContainText("Hub doesn't know whether finished work was merged");
  // It leads to the item.
  await delivered.getByRole("button", { name: /Filter sweep/ }).click();
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeVisible();
});

test("work accepted later updates the handoff, on a narrow window (PH-9)", async ({ page }) => {
  await open(page, (await fixture()).updated(), 400, { width: 390, height: 844 });
  const panel = view(page).getByRole("region", { name: "Last work session" });
  await panel.getByRole("button", { name: "Show summary" }).click();
  await expect(panel.getByRole("note")).toContainText(
    "1 thing changed after the session ended, the last at 2:00 PM by you.",
  );
  await expect(panel.getByRole("region", { name: "Done" })).toContainText(
    "You closed this at 2:00 PM",
  );
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
});

test("an item closes, and Back returns, to the closing handoff as it was (PH-9)", async ({
  page,
}) => {
  await open(page, (await fixture()).ended(), 200);
  const panel = view(page).getByRole("region", { name: "Last work session" });
  await panel.getByRole("button", { name: "Show summary" }).click();
  const item = panel
    .getByRole("region", { name: "Finished, not checked yet" })
    .getByRole("button", { name: /Filter sweep/ });
  await item.click();
  await expect(issue(page).getByRole("heading", { name: "Filter sweep" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(item).toBeFocused();
  await projectLink(page, "Issues");
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(item).toBeVisible();
});

test("a session that is being set up keeps what was typed, and a pause leaves the other form (PH-5)", async ({
  page,
}) => {
  await open(page, (await fixture()).quiet(), 5);
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  const form = view(page).getByRole("form", { name: "Start a work session" });
  await form.getByLabel(/Goals/).fill("Ship\tthe filter");
  await form.getByLabel("Hours").fill("2");
  // The form is a dialog, which the owner closes to look elsewhere.
  await page.keyboard.press("Escape");
  await openSession(page);
  await view(page).getByRole("button", { name: "Start a work session" }).click();
  await expect(form.getByLabel("Hours")).toHaveValue("2");
  // A tab in a pasted line is a space.
  await form.getByRole("button", { name: "Start now" }).click();
  const panel = panelOf(page);
  await expect(panel.getByRole("list", { name: "Goals" })).toHaveText("Ship the filter");
  await panel.getByRole("button", { name: "Extend the work session" }).click();
  const more = panel.getByRole("form", { name: "Extend the work session" });
  await more.getByLabel("Minutes").fill("20");
  await panel.getByRole("button", { name: "Pause the work session" }).click();
  await expect(panel).toContainText("Paused, but the clock keeps running.");
  await expect(more.getByLabel("Minutes")).toHaveValue("20");
});

test("an item's detail follows its session while agents write (PH-5)", async ({ page }) => {
  const { module: prefs } = await runnerImport<typeof import("../packages/contracts/preferences")>(
    fileURLToPath(new URL("../packages/contracts/preferences.ts", import.meta.url)),
  );
  const { running, reported } = await fixture();
  await page.addInitScript(
    ({ prefs, first, next }) => {
      const hub = window as unknown as { changes: number };
      hub.changes = 0;
      Object.assign(window, {
        portfolio: {
          list: async () => ({ version: 2, projects: [hub.changes ? next : first] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          access: async () => ({ grants: [], events: [], changes: hub.changes }),
        },
      });
    },
    { prefs: prefs.defaults(), first: running(), next: reported() },
  );
  await open(page, running(), 44.5);
  await panelOf(page)
    .getByRole("button", { name: /Filter sweep/ })
    .click();
  await fold(page, "Sessions");
  const about = issue(page).getByRole("region", { name: /In the work session/ });
  await expect(about).toContainText("Last report at 9:25 AM");
  await page.evaluate(() => {
    (window as unknown as { changes: number }).changes = 1;
  });
  // The claim the page knew has run out by then.
  await page.clock.runFor(12 * 60_000);
  await expect(about).toContainText("Last report at 9:54 AM");
  await expect(about).not.toContainText("hasn't reported");
});
