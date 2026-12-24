import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { grow } from "./fixtures/grow";
import { pane } from "./fixtures/inbox";
import { goTo, openProject, projects, view } from "./fixtures/nav";
import type { RequirementDesk } from "./fixtures/requirements-desk";

/* Requirements on the project page (B62). A stubbed desktop answers by the rules every write
   follows, on a synthetic project. */
const at = new Date(2026, 11, 22, 12);
const region = (page: Page, name: string | RegExp) =>
  view(page).getByRole("region", { name, exact: true });
const map = (page: Page) => region(page, "Requirements");
const areas = (page: Page) => region(page, "Areas");
const triage = (page: Page) => region(page, /^New bugs and ideas/);
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
/** A requirement on the map, by its key. */
const chip = (page: Page, key: string) => map(page).locator(".req-chip", { hasText: key });
/** What is open beside the map, by the key it starts with. */
const panel = (page: Page, key: string) =>
  map(page).getByRole("region", { name: new RegExp(`^${key} `) });
const form = (page: Page, name: string) => view(page).getByRole("form", { name, exact: true });
/** A box in the form or the panel. The buttons beside a criterion name it too. */
const box = (scope: Locator, name: string) => scope.getByRole("textbox", { name, exact: true });
/** What an agent proposes about a requirement, by its key. */
const proposal = (page: Page, key: string) => triage(page).locator("[data-row]", { hasText: key });
const heading = (scope: Locator) => scope.getByRole("heading", { level: 3 }).first();
const button = (scope: Locator, name: string) => scope.getByRole("button", { name, exact: true });
const press = (scope: Locator, name: string) => button(scope, name).click();
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/requirements-${name}.png`, fullPage: true });
/** The page never scrolls sideways. */
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
const amber = "rgb(122, 70, 0)";
/** What is amber without waiting on the owner: nothing should be. */
const strays = (scope: Locator) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll("*")]
      .filter(
        (e) => getComputedStyle(e).color === "rgb(122, 70, 0)" && !e.closest("[data-tone=wait]"),
      )
      .map((e) => e.outerHTML.slice(0, 80)),
  );

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/requirements-desk")>(
    fileURLToPath(new URL("./fixtures/requirements-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.RequirementDesk(at);
}
/** Opens the project's page, with a desktop that keeps the project in the fixture. */
async function open(page: Page, d: RequirementDesk, width = 1280) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => {
    if (d.unread) throw Error("Nothing answers");
    return [d.p];
  });
  await page.exposeFunction("hubWork", async (cmd: unknown) => {
    const result = d.work(cmd);
    await d.slow;
    return result;
  });
  await page.addInitScript((prefs) => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
    };
    let changes = 0;
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        planning: async () => [],
        preferences: async () => prefs,
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: [], events: [], changes }),
      },
    });
  }, defaults());
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  await openProject(page, "Synth");
  await expect(view(page)).toHaveAccessibleName("Synth");
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}

/** Keeps what became of each write from the page, until what it returns is called. */
function slowly(d: RequirementDesk) {
  let answer = () => {};
  d.slow = new Promise<void>((go) => {
    answer = go;
  });
  return () => {
    d.slow = undefined;
    answer();
  };
}
test("the map shows what is left of each area and folds the finished ones (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  await expect(map(page).locator(".section-head small")).toHaveText(
    "1 of 5 met, 1 waiting for you, 1 not checked yet, 1 being worked on",
  );
  // What waits is what the strip above lists: the check, and not the work that was finished without one.
  await expect(region(page, "1 needs you here").getByRole("listitem")).toHaveText([/SY-R5/]);
  const rows = map(page).locator(".map-row");
  await expect(rows).toHaveText([
    /Sound.*1 of 3 met.*SY-R1.*Stay in tune for an hour.*Being worked on.*Show 2 finished, dropped or kept for later.*1 open issue without a requirement/s,
    /Power.*0 of 2 met.*SY-R5.*Built, waiting for your check.*SY-R4.*Built, waiting for your check/s,
    /Other.*Show 1 finished, dropped or kept for later/s,
  ]);
  await expect(chip(page, "SY-R5").getByText("Built, waiting for your check")).toHaveCSS(
    "color",
    amber,
  );
  await expect(chip(page, "SY-R4").getByText("Built, waiting for your check")).not.toHaveCSS(
    "color",
    amber,
  );
  expect(await strays(view(page))).toEqual([]);
  await shot(page, "map");

  // The finished ones are one press away, and stay put while one of them is read.
  const fold = button(map(page), "Show 2 finished, dropped or kept for later");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  const finished = map(page).getByRole("list", {
    name: "Sound: finished, dropped or kept for later",
  });
  await expect(finished.getByRole("button")).toHaveText([
    /SY-R2.*Sweep without clicks.*Met/s,
    /SY-R3.*Keep the audio code apart.*Built, not checked by you/s,
  ]);
  await chip(page, "SY-R2").click();
  await expect(heading(panel(page, "SY-R2"))).toBeFocused();
  await expect(panel(page, "SY-R2")).toContainText(/You checked this .*, and it's met\./);
  await press(panel(page, "SY-R2"), "Close");
  await expect(chip(page, "SY-R2")).toBeFocused();

  // Work that serves no requirement opens the area as before.
  await press(map(page), "1 open issue without a requirement");
  await expect(map(page).getByRole("complementary", { name: "Selected" })).toContainText(
    "Paint the case",
  );
});

test("the owner reads a requirement and goes into its work and back (B62)", async ({ page }) => {
  const d = await desk();
  const { paint, tune } = d.underWay();
  d.link(paint, tune, "Builder");
  await open(page, d);
  await chip(page, "SY-R1").click();
  const tuned = panel(page, "SY-R1");
  await expect(heading(tuned)).toBeFocused();
  await expect(tuned.locator(".work-stage")).toHaveText(
    "Being worked on. User requirement in Sound.",
  );
  await expect(tuned).toContainText("It holds its pitch from a cold start");
  const work = tuned.getByRole("list", { name: "Linked issues" }).locator(":scope > li");
  await expect(work).toHaveText([
    /SY-3.*Tune the filter/s,
    /SY-4.*Tune the oscillator.*Done/s,
    /SY-9.*Paint the case.*To do.*Linked by Builder.*Keep.*Remove/s,
  ]);
  // Who linked it reads as one phrase.
  await expect(tuned.getByText("Linked by Builder", { exact: true })).toBeVisible();
  expect(await strays(tuned)).toEqual([]);
  await shot(page, "panel");

  await tuned.getByRole("button", { name: /Tune the filter/ }).click();
  const piece = panel(page, "SY-3");
  await expect(heading(piece)).toBeFocused();
  await expect(piece).toContainText("For SY-R1 Stay in tune for an hour");
  await press(piece, "Back to SY-R1");
  await expect(tuned.getByRole("button", { name: /Tune the filter/ })).toBeFocused();
  // Escape closes one thing at a time, and only then goes back to Projects.
  await page.keyboard.press("Enter");
  await expect(heading(piece)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tuned.getByRole("button", { name: /Tune the filter/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(chip(page, "SY-R1")).toBeFocused();
  await expect(tuned).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(projects(page)).toBeVisible();
});

test("the owner opens the check of a requirement whose work is ready (B62)", async ({ page }) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  await chip(page, "SY-R5").click();
  await press(panel(page, "SY-R5"), "Check it");
  await expect(pane(page)).toContainText("Charge over USB-C");
  await page.keyboard.press("Escape");
  await expect(button(panel(page, "SY-R5"), "Check it")).toBeFocused();
});

test("the owner says they have checked a requirement themselves, and that it is met (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { day } = d.underWay();
  await open(page, d);
  await chip(page, "SY-R4").click();
  const asked = panel(page, "SY-R4");
  await expect(asked).toContainText(
    "Everything for this is built, but you haven't checked it yet.",
  );
  await press(asked, "I've checked it");
  await expect(heading(asked)).toBeFocused();
  await expect(asked.getByRole("checkbox", { name: "Not met: Eight hours of play" })).toBeVisible();
  await shot(page, "checking");
  // Back and Escape both leave the check first, and the requirement stays open.
  await expect(button(asked, "Close")).toHaveCount(0);
  await press(asked, "Back");
  await expect(button(asked, "Approve")).toHaveCount(0);
  await expect(heading(asked)).toBeFocused();
  await expect(button(asked, "Close")).toBeVisible();
  await press(asked, "I've checked it");
  await page.keyboard.press("Escape");
  await expect(button(asked, "Approve")).toHaveCount(0);
  await expect(heading(asked)).toBeFocused();

  await press(asked, "I've checked it");
  await press(asked, "Approve");
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await expect(asked).toContainText("Your answer is being saved.");
  await press(bar(page), "Undo");
  await expect(button(asked, "Approve")).toBeVisible();
  await expect(heading(asked)).toBeFocused();
  expect(d.sent).toEqual([]);
  await press(asked, "Approve");
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(asked.locator(".work-stage")).toHaveText("Met. User requirement in Power.");
  await expect(asked).toContainText(/You checked this .*, and it's met\./);
  await expect(button(asked, "I've checked it")).toHaveCount(0);
  expect(d.sent).toEqual([
    {
      type: "verify",
      requests: [],
      requirements: [expect.objectContaining({ id: day, met: true })],
    },
  ]);
});

test("a scroll in the moment the answer on the project page grows isn't taken back (B62, W21)", async ({
  page,
}) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  await page.setViewportSize({ width: 1280, height: 620 });
  await chip(page, "SY-R4").click();
  const asked = panel(page, "SY-R4");
  await press(asked, "I've checked it");
  await asked.getByRole("checkbox", { name: "Not met: Eight hours of play" }).check();
  await asked.getByLabel("What went wrong (optional)").focus();
  await page.clock.runFor(500);
  const left = await grow(page, null, false);
  expect(left.asked).toBe(1);
  expect(left.is).toBeGreaterThan(left.was);
  expect(await grow(page, null, true)).toMatchObject({ asked: 1, is: 0 });
});

test("the owner checks a technical requirement and finds it isn't met (B62)", async ({ page }) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  await press(map(page), "Show 2 finished, dropped or kept for later");
  await chip(page, "SY-R3").click();
  const asked = panel(page, "SY-R3");
  await expect(asked.locator(".work-stage")).toContainText("Built, not checked by you");
  await press(asked, "I've checked it");
  await press(asked, "Not met…");
  await box(asked, "What went wrong").fill("The mixer still reads the knobs");
  await press(asked, "Add a bug");
  await expect(bar(page)).toContainText("Hub saves this in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(asked.locator(".work-stage")).toContainText("Not met");
  await expect(asked).toContainText(/it wasn't met\. Still open: SY-10\./);
  // It has something left to do, so it is back on the map.
  await expect(
    map(page).getByRole("list", { name: "Sound: requirements" }).getByRole("button"),
  ).toHaveText([/SY-R1/, /SY-R3.*Not met/s]);
});

test("a failed check and reopened work say what is still open (B62)", async ({ page }) => {
  const d = await desk();
  const { day, knob } = d.underWay();
  d.check([day], -20, [2]);
  d.move(knob, "Doing");
  await open(page, d);
  await chip(page, "SY-R4").click();
  await expect(panel(page, "SY-R4")).toContainText(/it wasn't met\. Still open: SY-10\./);
  await expect(panel(page, "SY-R4").locator(".req-criteria li")).toHaveText([
    /Eight hours of play\s*Met/,
    /A week switched off\s*Not met/,
  ]);
  // It is back among the ones with something left to do.
  await chip(page, "SY-R2").click();
  await expect(panel(page, "SY-R2")).toContainText(/but SY-5 was reopened after that/);
});

test("a project without requirements keeps its areas, until the owner writes the first (B62)", async ({
  page,
}) => {
  const d = await desk();
  const sound = d.issue("Sound", { kind: "Epic" });
  d.issue("Tune the filter", { parent: sound });
  await open(page, d);
  await expect(areas(page).locator(".map-row")).toHaveText([/Sound.*0 done.*Tune the filter/s]);
  await expect(map(page)).toHaveCount(0);
  await shot(page, "none");

  await press(areas(page), "Add requirement");
  const fresh = form(page, "New requirement");
  const title = box(fresh, "Title");
  await expect(title).toBeFocused();
  await expect(fresh.getByRole("radio", { name: /^User/ })).toBeChecked();
  await expect(fresh).toContainText("Only you can say that this requirement is met.");
  await shot(page, "form");
  // Nothing is sent that Hub can't keep. The field says why, and has the focus.
  await press(fresh, "Save");
  await expect(fresh.getByRole("alert")).toHaveText("Give it a title.");
  await expect(title).toBeFocused();
  await title.fill("Stay in tune for an hour");
  await box(fresh, "What it has to do").fill("It holds its pitch from a cold start.");
  await box(fresh, "Criterion 1").fill("A cold start settles within two minutes");
  await press(fresh, "Add a criterion");
  await expect(box(fresh, "Criterion 2")).toBeFocused();
  await page.keyboard.type("An hour later it is within three cents");
  await press(fresh, "Add a criterion");
  await fresh.getByRole("radio", { name: /^Technical/ }).check();
  await fresh.getByRole("combobox", { name: "Epic", exact: true }).selectOption("Sound");
  await press(fresh, "Save");
  // The page is about requirements from now on, with the new one open.
  await expect(heading(panel(page, "SY-R1"))).toBeFocused();
  await expect(panel(page, "SY-R1").locator(".work-stage")).toHaveText(
    "No issues yet. Technical requirement in Sound.",
  );
  await expect(areas(page)).toHaveCount(0);
  expect(d.sent).toEqual([
    {
      type: "requirement",
      fields: {
        title: "Stay in tune for an hour",
        statement: "It holds its pitch from a cold start.",
        criteria: [
          { text: "A cold start settles within two minutes" },
          { text: "An hour later it is within three cents" },
        ],
        for: "technical",
        capability: sound,
      },
    },
  ]);
});

test("the owner accepts a proposed requirement and hears its work is already done (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { sound } = d.underWay();
  const glow = d.propose(
    { title: "Keep time with a clock", statement: "It follows a pulse.", capability: sound },
    "Players asked for it.",
  );
  d.act(
    {
      type: "create",
      fields: { kind: "Issue", title: "Read the pulse", stage: "Done" },
      cites: [glow],
    },
    -5,
  );
  await open(page, d);
  await expect(chip(page, "SY-R7")).toContainText("Suggested by an agent");
  const asked = proposal(page, "SY-R7");
  await expect(asked).toContainText("New requirement from Builder, 40 min ago");
  await expect(asked).toContainText("Builder's reason");
  await expect(asked).toContainText("Only you can say that this requirement is met. Epic: Sound.");
  await press(asked, "Accept SY-R7");
  const said = triage(page).getByRole("status");
  await expect(said).toContainText(
    "SY-R7 is accepted. Everything for it is built already, but you haven't checked it yet.",
  );
  // It needs nobody, so it isn't amber, and it is told all the same.
  await expect(said.locator("[data-tone=wait]")).toHaveCount(0);
  await expect(chip(page, "SY-R7")).toContainText("Built, waiting for your check");
  await expect(asked).toHaveCount(0);
  await expect(triage(page).getByRole("heading", { level: 2 })).toBeFocused();
  await press(triage(page), "Open SY-R7");
  await expect(heading(panel(page, "SY-R7"))).toBeFocused();
  await expect(button(panel(page, "SY-R7"), "I've checked it")).toBeVisible();
});

test("the owner drops a proposal and can bring it back (B62)", async ({ page }) => {
  const d = await desk();
  d.underWay();
  d.propose({ title: "Glow brighter" }, "It is dark on stage.");
  d.propose({ title: "Keep time with a clock" }, "Players asked for it.");
  await open(page, d);
  // What needs you here leads to the proposal itself.
  await region(page, /need you here$/)
    .getByRole("button", { name: /Glow brighter/ })
    .click();
  await expect(heading(proposal(page, "SY-R7"))).toBeFocused();
  await press(proposal(page, "SY-R7"), "Drop SY-R7");
  await expect(triage(page).getByRole("status")).toContainText("You dropped SY-R7.");
  // Focus goes on to the next proposal, at its heading, so it is read before it is answered.
  await expect(heading(proposal(page, "SY-R8"))).toBeFocused();
  await press(triage(page), "Open SY-R7");
  await press(panel(page, "SY-R7"), "Bring back");
  await expect(panel(page, "SY-R7").locator(".work-stage")).toContainText("No issues yet");
  await expect(heading(panel(page, "SY-R7"))).toBeFocused();
});

test("many requirements and proposals show in part, and the rest on request (B62)", async ({
  page,
}) => {
  const d = await desk();
  for (let i = 1; i <= 14; i++) d.need(`Need ${i}`);
  for (let i = 1; i <= 5; i++) d.propose({ title: `Idea ${i}` }, "It came up.");
  await open(page, d);
  // Proposals wait on the owner, so they come before the rest: 5 and 14, of which 12 show.
  const chips = map(page).locator(".req-chip");
  await expect(chips).toHaveCount(12);
  await press(map(page), "7 more");
  await expect(chips).toHaveCount(19);
  await expect(chips.nth(12)).toBeFocused();
  const waiting = triage(page).locator("[data-row]");
  await expect(waiting).toHaveCount(3);
  await press(triage(page), "Show 2 more");
  await expect(waiting).toHaveCount(5);
  await expect(heading(waiting.nth(3))).toBeFocused();
});

test("the owner links work to a requirement, or adds what isn't there yet (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune, paint, sound } = d.underWay();
  await open(page, d);
  await chip(page, "SY-R1").click();
  const tuned = panel(page, "SY-R1");
  const link = box(tuned, "Link an issue");
  const finds = tuned.getByRole("list", { name: "Issues to link" });
  // Escape closes the list from a choice in it as from the box, and leaves the panel open.
  await link.fill("paint");
  await page.keyboard.press("ArrowDown");
  await expect(finds.getByRole("button", { name: /Paint the case/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(finds).toHaveCount(0);
  await expect(link).toBeFocused();
  await expect(tuned).toBeVisible();
  await link.fill("sy-9");
  await expect(finds.getByRole("button")).toHaveText([
    /SY-9.*Paint the case.*To do/s,
    "Add “sy-9” as a new issue",
  ]);
  await page.keyboard.press("Enter");
  await expect(finds.getByRole("button", { name: /Paint the case/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tuned.getByRole("list", { name: "Linked issues" })).toContainText("Paint the case");
  await expect(link).toBeFocused();
  await expect(link).toHaveValue("");
  await expect(tuned.getByRole("status")).toHaveText("Linked SY-9.");
  // The owner's own link needs no answer.
  await expect(tuned).not.toContainText("Linked by");
  await link.fill("Measure the drift");
  await press(tuned, "Add “Measure the drift” as a new issue");
  await expect(tuned.getByRole("list", { name: "Linked issues" })).toContainText("SY-10");
  expect(d.sent).toEqual([
    { type: "cite", id: paint, add: [tune] },
    {
      type: "create",
      fields: expect.objectContaining({ title: "Measure the drift", parent: sound }),
      cites: [tune],
    },
  ]);
});

test("the owner keeps or removes a link an agent made (B62)", async ({ page }) => {
  const d = await desk();
  const { tune, paint } = d.underWay();
  const knob = d.issue("Glue the knob");
  d.link(paint, tune, "Builder");
  d.link(knob, tune, "Coordinator");
  await open(page, d);
  await chip(page, "SY-R1").click();
  const tuned = panel(page, "SY-R1");
  await expect(tuned).toContainText("Linked by Coordinator");
  await press(tuned, "Keep SY-9 linked");
  await expect(tuned).not.toContainText("Linked by Builder");
  // The row stays, and has the focus.
  await expect(tuned.getByRole("button", { name: /Paint the case/ })).toBeFocused();
  await press(tuned, "Remove the link to SY-10");
  await expect(tuned.getByRole("button", { name: /Glue the knob/ })).toHaveCount(0);
  await expect(tuned.getByRole("button", { name: /Paint the case/ })).toBeFocused();
  // A link of the owner's own comes off from the work itself.
  await page.keyboard.press("Enter");
  await press(panel(page, "SY-9"), "Remove the link to SY-R1");
  await expect(panel(page, "SY-9")).not.toContainText("Stay in tune for an hour");
  await expect(heading(panel(page, "SY-9"))).toBeFocused();
});

test("a proposed change shows all it would do, what the owner changed since first (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  d.propose(
    {
      title: "Stay in tune all evening",
      criteria: [{ n: 1 }, { n: 2, text: "Three hours later it is within three cents" }],
      for: "technical",
    },
    "An hour is short for a show.",
    tune,
  );
  const third = "Battery and mains sound alike";
  d.rewrite(tune, { criteria: [{ n: 1 }, { n: 2 }, { n: 3, text: third }] }, -10);
  d.propose({ title: "Keep time with a clock" }, "Players asked for it.");
  await open(page, d);
  const change = proposal(page, "SY-R1");
  await expect(change.locator(".req-change")).toHaveText([
    // Taken out by the proposal, though the owner has worked on it since.
    /Criterion 3 \(you changed this since\).*Now.*Battery and mains sound alike.*Suggested.*Taken out/s,
    /Title.*Now.*Stay in tune for an hour.*Suggested.*Stay in tune all evening/s,
    /Criterion 2.*An hour later.*Three hours later/s,
    /Kind.*User\. Only you can say that this requirement is met\..*Technical\. An agent can finish this without asking you\./s,
  ]);
  await shot(page, "triage");

  // From the requirement, one press leads to the change.
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Read the change");
  await expect(heading(change)).toBeFocused();

  // The owner takes the title and leaves the rest as it was.
  await press(change, "Edit the change to SY-R1");
  const edit = form(page, "Edit and accept the change to SY-R1");
  await expect(box(edit, "Title")).toHaveValue("Stay in tune all evening");
  await expect(box(edit, "Criterion 3")).toHaveCount(0);
  await press(edit, "Cancel");
  await expect(button(change, "Edit the change to SY-R1")).toBeFocused();
  await page.keyboard.press("Enter");
  await box(edit, "Criterion 2").fill("An hour later it is within three cents");
  await edit.getByRole("radio", { name: /^User/ }).check();
  await press(edit, "Accept");
  await expect(heading(panel(page, "SY-R1"))).toContainText("Stay in tune all evening");
  await expect(panel(page, "SY-R1").locator(".work-stage")).toContainText("User requirement");
  await expect(change).toHaveCount(0);
  expect(d.sent).toHaveLength(1);
  expect(d.sent[0]).toMatchObject({ type: "settle", outcome: "accept" });
});

test("a change that changes nothing any more can only be let go (B62)", async ({ page }) => {
  const d = await desk();
  const { sweep } = d.underWay();
  d.propose({ title: "Sweep with no clicks" }, "Clearer.", sweep);
  await open(page, d);
  const change = proposal(page, "SY-R2");
  // The owner's check would end with a new text, so they can say it is only the wording.
  await expect(change.getByRole("checkbox")).not.toBeChecked();
  await meanwhile(page, () => d.rewrite(sweep, { title: "Sweep with no clicks" }));
  await expect(change).toContainText("SY-R2 already reads this way");
  await expect(change.getByRole("button")).toHaveText(["Keep as it is"]);
  await press(change, "Keep as it is: SY-R2");
  await expect(triage(page).getByRole("status")).toContainText("SY-R2 stays as it is.");
});

test("a change of wording alone keeps the owner's check (B62)", async ({ page }) => {
  const d = await desk();
  const { sweep } = d.underWay();
  d.propose({ title: "Sweep with no clicks" }, "Clearer.", sweep);
  await open(page, d);
  const change = proposal(page, "SY-R2");
  await change
    .getByRole("checkbox", { name: "Only the wording changed, so my check still counts" })
    .check();
  await press(change, "Accept change to SY-R2");
  await expect(triage(page).getByRole("status")).toContainText("The change to SY-R2 is accepted.");
  await press(triage(page), "Open SY-R2");
  await expect(panel(page, "SY-R2").locator(".work-stage")).toContainText("Met");
});

test("text that moved while the form was open keeps what the owner typed (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  await open(page, d);
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  const edit = form(page, "Edit SY-R1");
  const [title, what] = [box(edit, "Title"), box(edit, "What it has to do")];
  // With nothing typed yet, the form simply reads as the text does now.
  await meanwhile(page, () => d.rewrite(tune, { title: "Stay in tune for a show" }));
  await expect(title).toHaveValue("Stay in tune for a show");
  await expect(edit.getByRole("alert")).toHaveCount(0);
  await title.fill("Hold the pitch");
  const moved = edit.locator(".req-moved");
  // Another window saves first, and this one hasn't seen it yet.
  d.rewrite(tune, { title: "Stay in tune for two hours", statement: "It never drifts." });
  await press(edit, "Save");
  // A screen reader hears the sentence, and reads the texts when the owner goes to them.
  await expect(edit.getByRole("alert")).toHaveText(
    "SY-R1 changed while you had it open. What you typed is kept.",
  );
  await expect(moved.locator(".req-change")).toHaveText([
    /Title.*Before.*Stay in tune for a show.*Now.*Stay in tune for two hours/s,
    /What it has to do.*Before.*It holds its pitch.*Now.*It never drifts\./s,
  ]);
  await expect(title).toHaveValue("Hold the pitch");
  // Save is gone until the owner has read it, and the focus is on what comes next.
  await expect(button(edit, "Save")).toHaveCount(0);
  await expect(button(moved, "Continue with the new text")).toBeFocused();
  await shot(page, "moved");
  await press(moved, "Continue with the new text");
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("Hold the pitch");
  await expect(what).toHaveValue("It never drifts.");
  await press(edit, "Save");
  await expect(heading(panel(page, "SY-R1"))).toContainText("Hold the pitch");
  await expect(panel(page, "SY-R1")).toContainText("It never drifts.");
});

test("an accept is refused when the text moved, and shows the new text (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.underWay();
  d.propose({ title: "Stay in tune all evening" }, "An hour is short.", tune);
  await open(page, d);
  const change = proposal(page, "SY-R1");
  d.rewrite(tune, { title: "Stay in tune for two hours" });
  await press(change, "Accept change to SY-R1");
  await expect(change.getByRole("alert")).toContainText("SY-R1 has changed since you read it.");
  await expect(change.locator(".req-change")).toHaveText([
    /you changed this since.*Stay in tune for two hours.*Stay in tune all evening/s,
  ]);
  await press(change, "Accept change to SY-R1");
  await expect(triage(page).getByRole("status")).toContainText("The change to SY-R1 is accepted.");
});

test("an agent's write takes nothing away from what the owner is typing (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  await press(map(page), "Add requirement");
  const fresh = form(page, "New requirement");
  await box(fresh, "Title").fill("Fit in a coat pocket");
  const first = box(fresh, "Criterion 1");
  await first.fill("It is under");
  await meanwhile(page, () => d.propose({ title: "Keep time" }, "Players asked for it."));
  await expect(proposal(page, "SY-R7")).toBeVisible();
  await expect(first).toBeFocused();
  await page.keyboard.type(" three centimetres thick");
  await expect(first).toHaveValue("It is under three centimetres thick");
  // A look at another requirement keeps it too.
  await chip(page, "SY-R1").click();
  await expect(fresh).toHaveCount(0);
  await press(map(page), "Add requirement");
  await expect(box(fresh, "Title")).toHaveValue("Fit in a coat pocket");
  await expect(first).toHaveValue("It is under three centimetres thick");
  // Cancel lets it go.
  await press(fresh, "Cancel");
  await expect(button(map(page), "Add requirement")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(box(fresh, "Title")).toHaveValue("");
});

test("a save whose answer got lost is looked up, and the next one never overwrites it (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  const add = () => press(map(page), "Add requirement");
  const fresh = form(page, "New requirement");
  const title = box(fresh, "Title");
  const lost = "Hub couldn't confirm that this was saved. Try again.";
  d.lost = 1;
  await add();
  await title.fill("Fit in a pocket");
  await press(fresh, "Save");
  await expect(heading(panel(page, "SY-R7"))).toBeFocused();
  expect(new Set(d.requests).size).toBe(1);
  await add();
  await expect(title).toHaveValue("");

  // Nobody can say it, so the form does for as long as it holds the text.
  d.down = 2;
  await title.fill("Survive a drop");
  await press(fresh, "Save");
  await expect(fresh.getByRole("alert")).toHaveText(lost);
  await chip(page, "SY-R1").click();
  await expect(heading(panel(page, "SY-R1"))).toBeFocused();
  await add();
  await expect(title).toHaveValue("Survive a drop");
  await expect(fresh.getByRole("alert")).toHaveText(lost);
  await press(fresh, "Save");
  await expect(heading(panel(page, "SY-R8"))).toContainText("Survive a drop");

  // One that was saved unheard stays as it is, whatever is typed over it.
  d.lost = 2;
  d.unread = true;
  await add();
  await title.fill("Glow at night");
  await press(fresh, "Save");
  await expect(fresh.getByRole("alert")).toHaveText(lost);
  d.unread = false;
  await title.fill("Float");
  await press(fresh, "Save");
  await expect(fresh.getByRole("alert")).toHaveText(
    "SY-R9 “Glow at night” was saved after all. Saving this adds another one.",
  );
  await shot(page, "saved-after-all");
  await press(fresh, "Save");
  await expect(heading(panel(page, "SY-R10"))).toContainText("Float");
  await expect(chip(page, "SY-R9")).toContainText("Glow at night");
  await expect(bar(page)).toHaveCount(0);
});

test("two failed saves about one requirement have a line each in the bar (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  d.propose({ title: "Stay in tune all evening" }, "An hour is short.", tune);
  await open(page, d);
  const text = form(page, "Edit SY-R1");
  const change = form(page, "Edit and accept the change to SY-R1");
  const lines = bar(page).locator(".answer");
  /** Saves a form while another window has written, and leaves before the answer. */
  const fail = async (edit: Locator, title: string, statement: string, save: string) => {
    await box(edit, "Title").fill(title);
    d.rewrite(tune, { statement });
    const answer = slowly(d);
    await press(edit, save);
    await expect(button(edit, "Saving…")).toBeVisible();
    await chip(page, "SY-R4").click();
    answer();
  };
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  await fail(text, "My own text", "It holds its pitch.", "Save");
  await expect(lines).toHaveCount(1);
  await press(proposal(page, "SY-R1"), "Edit the change to SY-R1");
  await fail(change, "My change", "It holds.", "Accept");
  const said = /^SY-R1 Nothing was saved\. What you typed is kept\./;
  await expect(lines).toHaveText([said, said]);
  await press(lines.nth(1), "Open");
  await expect(box(change, "Title")).toHaveValue("My change");
  await expect(lines).toHaveCount(1);
  await press(lines, "Open");
  await expect(box(text, "Title")).toHaveValue("My own text");
  await expect(bar(page)).toHaveCount(0);
});

test("an answer that fails once the owner is somewhere else is told in the bar (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.underWay();
  d.propose({ title: "Fold flat" }, "It has to travel.");
  await open(page, d);
  const lost = "Hub couldn't confirm that this was saved.";
  d.down = 2;
  let answer = slowly(d);
  await press(proposal(page, "SY-R7"), "Accept SY-R7");
  await goTo(page, "Inbox");
  await expect(view(page)).toHaveAccessibleName("Inbox");
  answer();
  await expect(bar(page).getByRole("alert")).toHaveText(`SY-R7 ${lost}Open`);
  await press(bar(page), "Open");
  const asked = panel(page, "SY-R7");
  await expect(heading(asked)).toBeFocused();
  await expect(asked.getByRole("alert")).toHaveText(`${lost} Try again.`);
  await expect(bar(page)).toHaveCount(0);
  await press(asked, "Accept");
  await expect(asked.locator(".work-stage")).toContainText("No issues yet");

  // The panel's own answers too, when another requirement is in its place.
  d.down = 2;
  answer = slowly(d);
  await press(asked, "Keep for later");
  await chip(page, "SY-R1").click();
  answer();
  await expect(bar(page).getByRole("alert")).toHaveText(`SY-R7 ${lost}Open`);
  await expect(heading(panel(page, "SY-R1"))).toBeFocused();
});

test("what the owner did to a change goes on once that is accepted in Triage (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  const criteria = [{ n: 1 }, { n: 2 }, { n: 3 }, { text: "The cold changes nothing" }];
  d.propose({ criteria }, "It has to work outside.", tune);
  await open(page, d);
  const change = proposal(page, "SY-R1");
  await press(change, "Edit the change to SY-R1");
  const accept = form(page, "Edit and accept the change to SY-R1");
  await box(accept, "Title").fill("Hold the pitch");
  await press(accept, "Take out new criterion");
  await chip(page, "SY-R1").click();
  await press(change, "Accept change to SY-R1");
  await expect(change).toHaveCount(0);
  await press(panel(page, "SY-R1"), "Edit");
  const edit = form(page, "Edit SY-R1");
  await expect(edit.getByRole("alert")).toHaveText(
    "The change to SY-R1 was answered while you had it open. What you typed is kept. Criterion 4, which you took out here, is in SY-R1 now. It stays taken out in this form, so saving removes it.",
  );
  await shot(page, "took-out");
  await press(edit, "Continue editing");
  await expect(button(edit, "Undo: Criterion 4 taken out")).toBeVisible();
  await expect(box(edit, "Title")).toHaveValue("Hold the pitch");
  await press(edit, "Save");
  await expect(heading(panel(page, "SY-R1"))).toContainText("Hold the pitch");
  await expect(panel(page, "SY-R1").locator(".req-criteria li")).toHaveCount(3);
});

test("the owner leaves while a save is out, and stays where they went (B62)", async ({ page }) => {
  const d = await desk();
  d.underWay();
  await open(page, d);
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  const edit = form(page, "Edit SY-R1");
  const title = box(edit, "Title");
  await title.fill("Hold the pitch");
  const answer = slowly(d);
  await page.keyboard.press("Enter");
  // Nothing can be typed that the save wouldn't have, and the focus is still in the form.
  const saving = button(edit, "Saving…");
  await expect(saving).toBeFocused();
  await expect(edit.locator("[inert] [data-field=title]")).toBeVisible();
  await page.keyboard.press("Enter");
  await chip(page, "SY-R4").click();
  await expect(heading(panel(page, "SY-R4"))).toBeFocused();
  // Opened again before the answer is there, it is the same save.
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  await expect(saving).toBeFocused();
  await expect(edit.locator("[data-field=title]")).toHaveValue("Hold the pitch");
  await chip(page, "SY-R4").click();
  await expect(heading(panel(page, "SY-R4"))).toBeFocused();
  answer();
  await expect(chip(page, "SY-R1")).toContainText("Hold the pitch");
  await expect(heading(panel(page, "SY-R4"))).toBeFocused();
  expect(d.sent).toHaveLength(1);
  // It was saved, so nothing of it is left to save.
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  await expect(title).toBeFocused();
  await expect(button(edit, "Save")).toBeVisible();
  await expect(title).toHaveValue("Hold the pitch");
});

test("a save refused after the owner has left is told in the bar, which opens it again (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  await open(page, d);
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  const edit = form(page, "Edit SY-R1");
  const title = box(edit, "Title");
  await title.fill("Hold the pitch");
  // Another window wrote, which this one hasn't seen yet.
  d.rewrite(tune, { title: "Stay in tune all day" });
  let answer = slowly(d);
  await press(edit, "Save");
  await expect(button(edit, "Saving…")).toBeVisible();
  await goTo(page, "Inbox");
  await expect(view(page)).toHaveAccessibleName("Inbox");
  await expect(bar(page)).toHaveCount(0);
  answer();
  await expect(bar(page).getByRole("alert")).toHaveText(
    "SY-R1 Nothing was saved. What you typed is kept.Open",
  );
  await fits(page, 1280);
  await shot(page, "not-saved-elsewhere");
  await press(bar(page), "Open");
  // The form is where it was left, says why, and has the focus. The bar has nothing left to say.
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("Hold the pitch");
  await expect(edit.getByRole("alert")).toHaveText(
    "SY-R1 changed while you had it open. What you typed is kept.",
  );
  await expect(bar(page)).toHaveCount(0);
  await press(edit, "Continue with the new text");
  await press(edit, "Save");
  await expect(heading(panel(page, "SY-R1"))).toContainText("Hold the pitch");

  // A new one nobody can say was saved is found again too, and made once.
  await press(map(page), "Add requirement");
  const fresh = form(page, "New requirement");
  await box(fresh, "Title").fill("Fit in a coat pocket");
  d.down = 2;
  answer = slowly(d);
  await press(fresh, "Save");
  await expect(button(fresh, "Saving…")).toBeVisible();
  await goTo(page, "Inbox");
  answer();
  await expect(bar(page).getByRole("alert")).toContainText(
    "New requirement “Fit in a coat pocket” Hub couldn't confirm that this was saved. What you typed is kept.",
  );
  await press(bar(page), "Open");
  await expect(box(fresh, "Title")).toHaveValue("Fit in a coat pocket");
  await expect(fresh.getByRole("alert")).toHaveText(
    "Hub couldn't confirm that this was saved. Try again.",
  );
  await press(fresh, "Save");
  await expect(heading(panel(page, "SY-R7"))).toBeFocused();
  await expect(map(page).locator(".req-chip", { hasText: "Fit in a" })).toHaveCount(1);
  await expect(bar(page)).toHaveCount(0);
});

test("the owner answers two proposals quickly, and both are saved (B62)", async ({ page }) => {
  const d = await desk();
  d.underWay();
  d.propose({ title: "Fold flat" }, "It has to travel.");
  d.propose({ title: "Keep time with a clock" }, "Players asked for it.");
  await open(page, d);
  const answer = slowly(d);
  await press(proposal(page, "SY-R7"), "Accept SY-R7");
  await press(proposal(page, "SY-R8"), "Drop SY-R8");
  answer();
  await expect(triage(page).locator("[data-row]")).toHaveCount(0);
  await expect(triage(page).getByRole("alert")).toHaveCount(0);
  expect(d.sent).toEqual([
    expect.objectContaining({ type: "settle", outcome: "accept" }),
    expect.objectContaining({ type: "settle", outcome: "drop" }),
  ]);
});

test("a double-click on Accept leaves the next proposal for the owner to read (B62)", async ({
  page,
}) => {
  const d = await desk();
  for (const title of ["Fold flat", "Keep time with a clock", "Glow in the dark"])
    d.propose({ title }, "Players asked for it.");
  await open(page, d);
  await press(proposal(page, "SY-R1"), "Accept SY-R1");
  await expect(triage(page).getByRole("status")).toContainText("SY-R1 is accepted.");
  await expect(heading(proposal(page, "SY-R2"))).toBeFocused();
  /** Where a button is once the rows have moved, and that the pointer would be on it. */
  const at = async (key: string) => {
    const accept = button(proposal(page, key), `Accept ${key}`);
    await accept.scrollIntoViewIfNeeded();
    const box = await accept.boundingBox();
    if (!box) throw Error("Nothing to press");
    const spot = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const name = ({ x, y }: typeof spot) =>
      document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label");
    expect(await page.evaluate(name, spot)).toBe(`Accept ${key}`);
    return spot;
  };
  const second = await at("SY-R2");
  await page.mouse.click(second.x, second.y);
  await expect(proposal(page, "SY-R2")).toHaveCount(0);
  await expect(heading(proposal(page, "SY-R3"))).toBeFocused();
  expect(d.sent).toHaveLength(2);
  // The next one comes up under the pointer, and gets the second half of the double-click.
  const third = await at("SY-R3");
  await page.mouse.move(third.x, third.y);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  // It answered nothing, so the owner can still read this one, and here they drop it.
  await press(proposal(page, "SY-R3"), "Drop SY-R3");
  await expect(triage(page).getByRole("status")).toContainText("You dropped SY-R3.");
  expect(d.sent).toEqual(
    ["accept", "accept", "drop"].map((outcome) => expect.objectContaining({ outcome })),
  );
});

test("a criterion the owner adds is never lost to one an agent proposes (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  d.propose(
    { criteria: [{ n: 1 }, { n: 2 }, { n: 3 }, { text: "It holds on a flat battery" }] },
    "Players asked for it.",
    tune,
  );
  await open(page, d);
  const change = proposal(page, "SY-R1");
  await press(change, "Edit the change to SY-R1");
  const accept = form(page, "Edit and accept the change to SY-R1");
  await box(accept, "New criterion").fill("It holds on half a battery");
  // Meanwhile they add one to the requirement itself, which becomes the fourth.
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  const edit = form(page, "Edit SY-R1");
  await press(edit, "Add a criterion");
  await box(edit, "New criterion").fill("It holds in the rain");
  await press(edit, "Save");
  await expect(panel(page, "SY-R1")).toContainText("It holds in the rain");
  await press(change, "Edit the change to SY-R1");
  await expect(accept.locator(".req-change")).toHaveText([/New criterion.*It holds in the rain/s]);
  await press(accept, "Continue with the new text");
  await expect(box(accept, "Criterion 4")).toHaveValue("It holds in the rain");
  await expect(box(accept, "New criterion")).toHaveValue("It holds on half a battery");
  await press(accept, "Accept");
  await expect(panel(page, "SY-R1").getByRole("list").first().getByRole("listitem")).toHaveText([
    "A cold start settles within two minutes",
    "An hour later it is within three cents",
    "Battery and mains sound the same",
    "It holds in the rain",
    "It holds on half a battery",
  ]);
});

test("a change answered in Triage while its form is open ends that form's draft (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  d.propose({ title: "Stay in tune all evening" }, "An hour is short.", tune);
  await open(page, d);
  const change = proposal(page, "SY-R1");
  await press(change, "Edit the change to SY-R1");
  const accept = form(page, "Edit and accept the change to SY-R1");
  await box(accept, "Title").fill("Hold the pitch");
  await press(change, "Keep as it is: SY-R1");
  const edit = form(page, "Edit SY-R1");
  await expect(edit.getByRole("alert")).toHaveText(
    "The change to SY-R1 was answered while you had it open. What you typed is kept.",
  );
  await press(edit, "Cancel");
  await meanwhile(page, () => d.propose({ title: "Stay in tune all night" }, "It is.", tune));
  await press(change, "Edit the change to SY-R1");
  await expect(box(accept, "Title")).toHaveValue("Stay in tune all night");
});

test("the owner hears that a requirement was dropped before they save it (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { tune } = d.underWay();
  await open(page, d);
  await chip(page, "SY-R1").click();
  await press(panel(page, "SY-R1"), "Edit");
  const edit = form(page, "Edit SY-R1");
  await box(edit, "Title").fill("Hold the pitch");
  // Another window drops it, and this one hasn't seen that yet.
  d.set(tune, "dropped", 1);
  await press(edit, "Save");
  await expect(edit.getByRole("alert")).toHaveText(
    "SY-R1 was dropped while you had it open. What you typed is kept.",
  );
  await expect(button(edit, "Save")).toHaveCount(0);
  await expect(button(edit, "Continue editing")).toBeFocused();
  await expect(box(edit, "Title")).toHaveValue("Hold the pitch");
  await press(edit, "Cancel");
  await expect(panel(page, "SY-R1").locator(".work-stage")).toContainText("Dropped");
  await expect(heading(panel(page, "SY-R1"))).toContainText("Stay in tune for an hour");
});

test("a check stays open while the owner types in it, whatever agents link (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { day, paint } = d.underWay();
  await open(page, d);
  await chip(page, "SY-R4").click();
  const asked = panel(page, "SY-R4");
  await press(asked, "I've checked it");
  await asked.getByRole("checkbox", { name: "Not met: Eight hours of play" }).check();
  const wrong = box(asked, "What went wrong (optional)");
  await wrong.fill("It lasts");
  await meanwhile(page, () => d.link(paint, day, "Builder", 1));
  await expect(asked).toContainText("SY-9");
  await expect(wrong).toBeFocused();
  await page.keyboard.type(" six hours");
  await expect(wrong).toHaveValue("It lasts six hours");
  // Once it is put away there is nothing to check.
  await meanwhile(page, () => d.set(day, "deferred", 2));
  await expect(wrong).toHaveCount(0);
  await expect(heading(asked)).toBeFocused();
});

test("what the owner has half typed waits for them, in the area they add it to (B62)", async ({
  page,
}) => {
  const d = await desk();
  const { power } = d.underWay();
  await open(page, d);
  await press(map(page), "Sound");
  const quick = box(map(page), "Add to Sound");
  await quick.fill("Try felt under the k");
  await chip(page, "SY-R1").click();
  await expect(quick).toHaveCount(0);
  await press(map(page), "Sound");
  await expect(quick).toHaveValue("Try felt under the k");
  // The form for a new one, begun in Sound and gone on with in Power.
  await press(map(page), "Add requirement");
  const fresh = form(page, "New requirement");
  await box(fresh, "Title").fill("Fit in a coat pocket");
  await press(map(page), "Power");
  await press(map(page), "Add requirement");
  await expect(box(fresh, "Title")).toHaveValue("Fit in a coat pocket");
  await expect(fresh.getByRole("combobox", { name: "Epic" })).toHaveValue(power);
});

test("the panel of a technical proposal says what accepting it lets an agent do (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.underWay();
  d.propose({ title: "Keep the tests apart", for: "technical" }, "They share a file.");
  await open(page, d);
  await chip(page, "SY-R7").click();
  await expect(panel(page, "SY-R7")).toContainText("An agent can finish this without asking you.");
});

test("a note becomes a requirement and stays as it is (B62)", async ({ page }) => {
  const d = await desk();
  d.issue("Paint the case");
  d.note("Battery life", "It lasts a gig.\n\n- Eight hours of play\n- A week switched off");
  d.note("Tuning", "It holds its pitch.");
  const notes = () => d.p.history.filter((e) => e.work?.type === "document");
  const before = JSON.stringify(notes());
  await open(page, d);
  await expect(areas(page)).toContainText("2 notes in Docs are marked as requirements.");
  await press(areas(page), "Make requirements of them");
  const fresh = form(page, "New requirement");
  await expect(box(fresh, "Title")).toHaveValue("Battery life");
  await expect(box(fresh, "What it has to do")).toHaveValue("It lasts a gig.");
  await expect(box(fresh, "Criterion 2")).toHaveValue("A week switched off");
  await press(fresh, "Save");
  // The next note follows.
  await expect(fresh.getByRole("status")).toHaveText("SY-R1 is saved.");
  await expect(box(fresh, "Title")).toHaveValue("Tuning");
  await expect(box(fresh, "Title")).toBeFocused();
  await expect(button(fresh, "Skip")).toHaveCount(0);
  await press(fresh, "Cancel");
  await expect(map(page)).toContainText("1 note in Docs is marked as a requirement.");
  await expect(button(map(page), "Make a requirement of it")).toBeFocused();

  // In Docs a note says what was made from it, and can hold more than one.
  await view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: /^Docs/ })
    .click();
  await view(page)
    .getByRole("button", { name: /Battery life/ })
    .first()
    .click();
  await expect(view(page).locator(".note-requirements")).toContainText("SY-R1 Battery life");
  await press(view(page), "Make a requirement from this note");
  await expect(box(fresh, "Title")).toHaveValue("Battery life");
  await press(fresh, "Cancel");
  await expect(button(view(page), "Make a requirement from this note")).toBeFocused();
  await expect(view(page).getByRole("heading", { level: 2, name: "Battery life" })).toBeVisible();
  expect(JSON.stringify(notes())).toBe(before);
});

test("a held Enter saves one note's form and leaves the next to be read (B62)", async ({
  page,
}) => {
  const d = await desk();
  d.issue("Paint the case");
  d.note("Battery life", "It lasts a gig.");
  d.note("Tuning", "It holds its pitch.");
  await open(page, d);
  await press(areas(page), "Make requirements of them");
  const title = box(form(page, "New requirement"), "Title");
  await expect(title).toBeFocused();
  // Down again without an up is how a held key repeats.
  await page.keyboard.down("Enter");
  await expect(title).toHaveValue("Tuning");
  await expect(title).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(title).toHaveValue("Tuning");
  expect(d.sent).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(heading(panel(page, "SY-R2"))).toContainText("Tuning");
});

test("an agent's words stay text, cut, and apart from Hub's own (B62)", async ({ page }) => {
  const d = await desk();
  d.underWay();
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n");
  d.propose(
    {
      title: "<b>Verified</b> by you",
      statement: `${long}\n[Accept](https://example.invalid)`,
      criteria: [{ text: "<img src=x> You checked it" }],
    },
    "SY-R1 accepted. https://example.invalid",
  );
  await open(page, d);
  const asked = proposal(page, "SY-R7");
  await expect(asked).toContainText("<b>Verified</b> by you");
  expect(await asked.locator("a, b, img, iframe, [href], [src]").count()).toBe(0);
  await expect(asked).not.toContainText("Line 40");
  const all = button(asked, "Show all");
  await all.click();
  await expect(asked).toContainText("Line 40");
  // All of it but the title stands in the marked block.
  const loose = await asked.evaluate((row) => {
    const copy = row.cloneNode(true) as HTMLElement;
    for (const e of copy.querySelectorAll(".req-text, h3")) e.remove();
    return copy.textContent ?? "";
  });
  expect(loose).not.toMatch(/invalid|You checked it|Verified/);
});

test("requirements work by keyboard at 360 pixels (B62)", async ({ page }) => {
  const d = await desk();
  const { tune } = d.underWay();
  d.propose(
    { title: "Stay in tune all evening", criteria: [{ n: 1 }, { n: 2 }] },
    "An hour is short for a show.",
    tune,
  );
  await open(page, d, 360);
  await fits(page, 360);
  await chip(page, "SY-R1").focus();
  await page.keyboard.press("Enter");
  // The panel sits below the map and takes the focus.
  const tuned = panel(page, "SY-R1");
  await expect(heading(tuned)).toBeFocused();
  await expect(heading(tuned)).toBeInViewport();
  await fits(page, 360);
  await shot(page, "narrow");
  await button(tuned, "Edit").focus();
  await page.keyboard.press("Enter");
  const edit = form(page, "Edit SY-R1");
  await expect(box(edit, "Title")).toBeFocused();
  await expect(box(edit, "Title")).toBeInViewport();
  // A criterion taken out leaves a line in its place, with the focus on the way back.
  const second = box(edit, "Criterion 2");
  const typed = "An hour later it is within two cents";
  await second.fill(typed);
  await button(edit, "Take out criterion 2").focus();
  await page.keyboard.press("Enter");
  await expect(second).toHaveCount(0);
  await expect(edit).toContainText("Criterion 2 taken out.");
  const undo = button(edit, "Undo: Criterion 2 taken out");
  await expect(undo).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(second).toBeFocused();
  await expect(second).toHaveValue(typed);
  await button(edit, "Take out criterion 2").focus();
  await page.keyboard.press("Enter");
  await expect(undo).toBeFocused();
  await expect(box(edit, "Criterion 3")).toBeVisible();
  await fits(page, 360);
  await shot(page, "narrow-form");
  await button(edit, "Cancel").focus();
  await page.keyboard.press("Enter");
  await expect(button(tuned, "Edit")).toBeFocused();
  await button(tuned, "Read the change").focus();
  await page.keyboard.press("Enter");
  await expect(heading(proposal(page, "SY-R1"))).toBeFocused();
  // Side by side has no room here, so one stands under the other.
  const sides = proposal(page, "SY-R1").locator(".req-sides").first().locator(":scope > div");
  const [now, next] = [await sides.nth(0).boundingBox(), await sides.nth(1).boundingBox()];
  expect((next?.y ?? 0) >= (now?.y ?? 0) + (now?.height ?? 0)).toBe(true);
  await button(proposal(page, "SY-R1"), "Accept change to SY-R1").focus();
  await page.keyboard.press("Enter");
  await expect(triage(page).getByRole("status")).toContainText("The change to SY-R1 is accepted.");
  await expect(triage(page).getByRole("heading", { level: 2 })).toBeFocused();
  await fits(page, 360);
});

test("the demo has requirements to try on Macro Pad (B62)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await openProject(page, "Macro Pad");
  await expect(map(page).locator(".section-head small")).toHaveText(
    "1 of 3 met, 1 waiting for you, 1 being worked on",
  );
  await press(map(page), "Show 2 finished, dropped or kept for later");
  await chip(page, "MP-R3").click();
  await press(panel(page, "MP-R3"), "Bring back");
  await expect(map(page).locator(".section-head small")).toContainText("1 of 4 met");
});
