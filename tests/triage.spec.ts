import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { TriageDesk } from "./fixtures/triage-desk";

/* What the owner does with reports and ideas (H37, B64). A stubbed desktop answers by the rules
   every write follows, on synthetic projects. */
const at = new Date(2026, 11, 22, 12);
const day = 24 * 60;
const view = (page: Page) => page.locator("main > .page");
const home = (page: Page) => page.getByRole("banner").getByRole("link", { name: /^Now/ });
const inbox = (page: Page) => page.getByRole("region", { name: "Requests", exact: true });
const pane = (page: Page) => inbox(page).getByRole("complementary", { name: "Details" });
const title = (page: Page) => pane(page).getByRole("heading", { level: 2 });
const rows = (page: Page) => inbox(page).locator(".inbox-row");
const tab = (page: Page, name: string) =>
  inbox(page)
    .getByRole("navigation", { name: "Request filters" })
    .getByRole("button", { name: new RegExp(`^${name}`) });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
/** What the last answer did. */
const after = (page: Page) => inbox(page).locator(".triage-after");
const why = (page: Page) => pane(page).getByRole("textbox", { name: "Why? (optional)" });
const onProject = (page: Page) => view(page).getByRole("region", { name: /^Triage/ });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/triage-${name}.png`, fullPage: true });
/** Nothing scrolls sideways, not the page and not what is in it. */
async function fits(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/triage-desk")>(
    fileURLToPath(new URL("./fixtures/triage-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.TriageDesk(at);
}
async function open(page: Page, d: TriageDesk, width = 1280) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => {
    if (d.unread) throw Error("Nothing answers");
    return d.projects();
  });
  await page.exposeFunction("hubWork", async (cmd: unknown) => {
    const result = d.work(cmd);
    await d.slow;
    return result;
  });
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(() => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
      hubSettings: (input?: unknown) => Promise<unknown>;
      hubGrants: () => Promise<unknown[]>;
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
        preferences: (input?: unknown) => hub.hubSettings(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: await hub.hubGrants(), events: [], changes }),
        images: async () => ({ type: "read", problem: "gone" }),
      },
    });
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  // The page listens for the keys once it has drawn what it loaded.
  await expect(page.getByRole("heading", { name: "Now", exact: true, level: 1 })).toBeVisible();
}
async function openTriage(page: Page) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("Requests");
  await palette.getByRole("option", { name: /^Requests/ }).click();
  await tab(page, "Triage").click();
  await expect(tab(page, "Triage")).toHaveAttribute("aria-pressed", "true");
}
async function openProject(page: Page, name = "Synth") {
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(view(page)).toHaveAccessibleName(name);
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
/** Keeps what became of each write from the page, until what it returns is called. */
function slowly(d: TriageDesk) {
  let answer = () => {};
  d.slow = new Promise<void>((go) => {
    answer = go;
  });
  return () => {
    d.slow = undefined;
    answer();
  };
}

test("each answer says where the report went, and Undo brings it back (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  const hum = d.bug("Hum at 50 Hz", "It hums when the lamp is on.", { minutes: -90 });
  d.idea("A second voice", "Two notes at once.", { minutes: -80, agent: "Scout" });
  d.mine("Loose knob", "It turns with no click.", { minutes: -10 });
  await open(page, d);
  await expect(home(page)).toHaveAccessibleName("Now, 3 need you");
  await openTriage(page);
  await expect(tab(page, "Triage")).toHaveText("Triage 3");
  await expect(rows(page)).toHaveText([
    /Report.*Loose knob.*Synth.*SY-4.*Reported by you.*10 min/s,
    /Report.*Hum at 50 Hz.*Synth.*SY-2.*Reported by Builder.*1 h/s,
    /Idea.*A second voice.*Synth.*SY-3.*Idea from Scout.*1 h/s,
  ]);
  await rows(page).nth(1).click();
  await expect(title(page)).toHaveText(/SY-2.*Hum at 50 Hz/);
  await expect(pane(page)).toContainText("It hums when the lamp is on.");
  await expect(pane(page)).toContainText("Builder will read this.");
  await shot(page, "pane");

  const back = async () => {
    await button(after(page), "Undo").click();
    await expect(after(page)).toHaveText("SY-2 is back in triage.");
    await expect(rows(page)).toHaveCount(3);
    expect(d.item(hum).suggestion).toBe("open");
    // It comes up again, to be answered another way.
    await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  };
  await button(pane(page), "Accept").click();
  await expect(after(page).getByRole("status")).toHaveText("Accepted. SY-2 is in Up next.");
  await expect(rows(page)).toHaveCount(2);
  // The one that takes its place comes up, and not what was just answered.
  await expect(title(page)).toHaveText(/A second voice/);
  expect(d.item(hum)).toMatchObject({ suggestion: "accepted", lane: "Next" });
  await back();

  await button(pane(page), "Park").click();
  await expect(after(page)).toContainText("Parked SY-2. You'll find it under Ideas.");
  await back();

  await why(page).fill("The lamp does it");
  await button(pane(page), "Drop").click();
  await expect(after(page)).toContainText("Dropped SY-2. You'll find it in All work.");
  expect(d.sent.at(-1)).toEqual({
    type: "triage",
    id: hum,
    outcome: "drop",
    note: "The lamp does it",
  });
  await back();
  // What was typed for that answer isn't there for the next.
  await expect(why(page)).toHaveValue("");

  await button(pane(page), "Merge…").click();
  const what = pane(page).getByRole("textbox", { name: "What is it the same as?" });
  await expect(what).toBeFocused();
  await what.fill("supply");
  await shot(page, "merge");
  await button(pane(page), /Quiet the supply/).click();
  await expect(after(page)).toContainText("Merged SY-2 into SY-1.");
  await back();
  await expect(home(page)).toHaveAccessibleName("Now, 3 need you");
});

test("one press does what an agent advised, unless it says something else by then (B64)", async ({
  page,
}) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const hum = d.bug("Hum at 50 Hz", "", { minutes: -90 });
  const buzz = d.bug("It buzzes", "", { minutes: -80 });
  const same = "It is the same coil.";
  d.decide(hum, { outcome: "merge", into: power, note: same }, -30, "Scout");
  d.decide(buzz, { outcome: "drop", note: "The lamp does it." }, -30, "Scout");
  await open(page, d);
  await openTriage(page);
  await expect(pane(page)).toContainText("Scout would merge this into SY-1.");
  await expect(pane(page)).toContainText(same);
  await button(pane(page), "Do that").click();
  await expect(after(page)).toContainText("Merged SY-2 into SY-1.");
  expect(d.sent).toEqual([{ type: "triage", id: hum, outcome: "merge", into: power }]);

  // Another agent says otherwise while the owner reads what the first one said.
  await expect(pane(page)).toContainText("Scout would drop this.");
  await meanwhile(page, () =>
    d.decide(buzz, { outcome: "accept", note: "I hear it as well." }, 1, "Tester"),
  );
  await expect(pane(page)).toContainText("Scout would drop this.");
  await expect(pane(page)).toContainText("This has changed since you opened it.");
  await button(pane(page), "Do that").click();
  await expect(pane(page)).toContainText("Tester would accept this.");
  await expect(after(page)).toContainText("Nothing was saved.");
  expect(d.sent).toHaveLength(1);
  await button(pane(page), "Do that").click();
  await expect(after(page)).toContainText("Accepted. SY-3 is in Up next.");
});

test("an answer goes only for what the owner read (B64)", async ({ page }) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz", "It hums.", { minutes: -90 });
  await open(page, d);
  await openTriage(page);
  await expect(pane(page)).toContainText("It hums.");
  await why(page).fill("Not ours");
  await meanwhile(page, () => d.retell(hum, "It hums, and the case gets hot."));
  await expect(pane(page)).not.toContainText("gets hot");
  await expect(pane(page)).toContainText("This has changed since you opened it.");
  await button(pane(page), "Drop").click();
  await expect(after(page)).toContainText(
    "This has changed since you opened it. Read it again, then answer it. Nothing was saved.",
  );
  await expect(pane(page)).toContainText("It hums, and the case gets hot.");
  await expect(why(page)).toHaveValue("Not ours");
  expect(d.sent).toEqual([]);

  // Changed again just before the press, which the page hasn't seen.
  d.retell(hum, "It hums, and the case smokes.", 2);
  await button(pane(page), "Drop").click();
  await expect(pane(page)).toContainText("the case smokes");
  await expect(after(page)).toContainText("Nothing was saved.");
  expect(d.item(hum).suggestion).toBe("open");
  await button(pane(page), "Accept").click();
  await expect(after(page)).toContainText("Accepted. SY-1 is in Up next.");
});

test("an entry an agent settled while it was open says so, and can go back (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const hum = d.bug("Hum at 50 Hz", "It hums.", { minutes: -90 });
  d.bug("It buzzes", "", { minutes: -80 });
  await open(page, d);
  // A coordinator decides on these, so they are no part of what needs the owner.
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await openTriage(page);
  await expect(tab(page, "Triage")).toHaveText("Triage 0");
  await expect(rows(page)).toHaveText([/Hum at 50 Hz/, /It buzzes/]);
  await rows(page).first().click();
  await expect(pane(page)).toContainText(
    "A coordinator will decide on this. You can answer it yourself at any time.",
  );
  await expect(inbox(page).locator("[data-tone=wait]")).toHaveCount(0);
  await meanwhile(page, () => d.decide(hum, { outcome: "drop", note: "The lamp does it." }, 1));
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await expect(pane(page)).toContainText("Coordinator dropped this.");
  await expect(pane(page)).toContainText("The lamp does it.");
  await expect(button(pane(page), "Drop")).toHaveCount(0);
  await expect(rows(page)).toHaveText([/It buzzes/]);
  await button(pane(page), "Put back in triage").click();
  await expect(after(page)).toContainText("SY-1 is back in triage.");
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await expect(pane(page)).toContainText("You put this back, so agents leave it to you.");
  // It is the owner's now.
  await expect(tab(page, "Triage")).toHaveText("Triage 1");
  await expect(home(page)).toHaveAccessibleName("Now, 1 needs you");
});

test("the tab works by keyboard, and a key alone answers nothing (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  for (const [n, name] of ["Hum", "Hiss", "Buzz"].entries())
    d.bug(`${name} at night`, `${name}!`, { minutes: -90 + n });
  await open(page, d);
  await openTriage(page);
  await rows(page).first().focus();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText(/Hiss at night/);
  await expect(rows(page).nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText(/Hum at night/);
  // `a` and `d` go to their buttons and leave the press to the owner.
  await page.keyboard.press("d");
  await expect(button(pane(page), "Drop")).toBeFocused();
  await rows(page).first().focus();
  await page.keyboard.press("a");
  await expect(button(pane(page), "Accept")).toBeFocused();
  expect(d.sent).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(after(page)).toContainText("Accepted. SY-2 is in Up next.");
  await expect(title(page)).toHaveText(/Hiss at night/);
  // Merged by keyboard alone. Escape closes the box, not the page.
  await rows(page).first().focus();
  await page.keyboard.press("a");
  await page.keyboard.press("Tab");
  await expect(button(pane(page), "Merge…")).toBeFocused();
  await page.keyboard.press("Enter");
  const what = pane(page).getByRole("textbox", { name: "What is it the same as?" });
  await expect(what).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(what).toHaveCount(0);
  await expect(button(pane(page), "Merge…")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("supply");
  await page.keyboard.press("Enter");
  await expect(button(pane(page), /Quiet the supply/)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(pane(page), "Merge…")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("supply");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(after(page)).toContainText("Merged SY-3 into SY-1.");
  await expect(title(page)).toHaveText(/Buzz at night/);
  // The last one leaves the page with somewhere to be.
  await rows(page).first().focus();
  await page.keyboard.press("d");
  await page.keyboard.press("Enter");
  await expect(inbox(page)).toContainText("Nothing in triage.");
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});

test("everything fits and can be pressed on a narrow page (B64)", async ({ page }) => {
  const d = await desk();
  const long = "Unterbrechungsfreieversorgungsspannungsüberwachung".repeat(2);
  const power = d.issue(`Quiet the supply ${long}`);
  const hum = d.bug(`Hum of the supply ${long}`, `${long}\n\n- One\n- Two`, { minutes: -90 });
  d.decide(hum, { outcome: "merge", into: power, note: long }, -30, "Scout");
  await open(page, d, 360);
  await openTriage(page);
  await fits(page, 360);
  await rows(page).first().click();
  await expect(title(page)).toBeInViewport();
  await fits(page, 360);
  for (const name of ["Accept", "Merge…", "Park", "Drop", "Do that"]) {
    const box = await button(pane(page), name).boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(40);
  }
  await shot(page, "narrow");
  await button(pane(page), "Merge…").click();
  await fits(page, 360);
  await page.keyboard.press("Escape");
  await button(pane(page), "Park").click();
  await expect(after(page)).toContainText("Parked SY-2. You'll find it under Ideas.");
  await expect(after(page)).toBeInViewport();
  await button(after(page), "Undo").click();
  await expect(rows(page)).toHaveCount(1);

  await home(page).click();
  await openProject(page);
  await fits(page, 360);
  await shot(page, "narrow-project");
});

test("a project page has the first three, and the tab has them all (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  for (const n of [1, 2, 3, 4]) d.bug(`Hum ${n}`, `Take ${n}`, { minutes: -90 + n });
  const scouts = d.bug("Hum 5", "", { minutes: -120 });
  d.decide(scouts, { outcome: "drop", note: "The lamp does it." }, -30, "Scout");
  d.bug("Cold solder", "", { in: d.other });
  await open(page, d);
  // On Now, many from one project are one thing to look at.
  await expect(home(page)).toHaveAccessibleName("Now, 2 need you");
  const needs = view(page).getByRole("list", { name: "Needs you" });
  await expect(needs.getByRole("button")).toHaveText([
    /Triage.*5 reports to look at.*Synth/s,
    /Triage.*Cold solder.*Radio.*RA-1/s,
  ]);
  await openProject(page);
  const list = onProject(page).getByRole("list", { name: "Reports and ideas" });
  await expect(list.getByRole("listitem")).toHaveText([
    /Hum 5.*Reported by Builder.*Scout would drop this/s,
    /Hum 1.*Take 1/s,
    /Hum 2.*Take 2/s,
  ]);
  await expect(onProject(page).locator(".review-count")).toHaveText("5 to review");
  await shot(page, "project");
  await button(onProject(page), "Do that with Hum 5").click();
  await expect(onProject(page).getByRole("status")).toHaveText(
    "Dropped SY-6. You'll find it in All work.",
  );
  // The next one moves up, and focus stays in the list.
  await expect(list.getByRole("listitem")).toHaveText([/Hum 1/, /Hum 2/, /Hum 3/]);
  await expect(button(list, "Accept Hum 1")).toBeFocused();
  await button(onProject(page), "Undo").click();
  await expect(list.getByRole("listitem").first()).toContainText("Hum 5");
  // Put back, it has no advice any more: what Scout said was answered.
  await button(list, "Drop Hum 5").click();
  await button(list, "Accept Hum 1").click();
  await expect(onProject(page).getByRole("status")).toHaveText("Accepted. SY-2 is in Up next.");
  await expect(list.getByRole("listitem")).toHaveText([/Hum 2/, /Hum 3/, /Hum 4/]);
  await expect(button(onProject(page), /^See all/)).toHaveCount(0);
  await meanwhile(page, () => d.bug("Hum 6", "", { minutes: 1 }));
  await button(onProject(page), "See all 4").click();

  // The tab has this project's alone, until the owner asks for the rest.
  await expect(tab(page, "Triage")).toHaveAttribute("aria-pressed", "true");
  await expect(inbox(page)).toContainText("Only Synth.");
  await expect(rows(page)).toHaveCount(4);
  await button(inbox(page), "Show every project").click();
  await expect(rows(page)).toHaveCount(5);
  // And from Now.
  await home(page).click();
  await needs.getByRole("button", { name: /4 reports to look at/ }).click();
  await expect(inbox(page)).toContainText("Only Synth.");
  await expect(rows(page)).toHaveCount(4);
  await home(page).click();
  await needs.getByRole("button", { name: /Cold solder/ }).click();
  await expect(title(page)).toHaveText(/Cold solder/);
  await expect(rows(page)).toHaveCount(5);
});

test("what waits for a coordinator is quiet, until none has come in a day (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate(-3 * day);
  d.connect();
  d.bug("Hum at 50 Hz", "", { minutes: -90 });
  await open(page, d);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await expect(view(page).locator("[data-nav=late]")).toHaveCount(0);
  await openProject(page);
  await expect(onProject(page)).toContainText("A coordinator decides on what came in.");
  await expect(onProject(page).locator("[data-tone=wait]")).toHaveCount(0);
  await button(onProject(page), "See it").click();
  await expect(rows(page)).toHaveText([/Hum at 50 Hz/]);

  await home(page).click();
  await meanwhile(page, () => d.idea("A second voice", "", { minutes: -2 * day }));
  const late = "1 idea has waited more than a day for a coordinator.";
  await expect(view(page)).toContainText(late);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await expect(view(page).locator(".left-waiting [data-tone=wait]")).toHaveCount(0);
  await shot(page, "late");
  await view(page).locator("[data-nav=late]").click();
  await expect(title(page)).toHaveText(/A second voice/);

  // With no coordinator connected it is all the owner's.
  await home(page).click();
  await meanwhile(page, () => d.connect(false));
  await expect(home(page)).toHaveAccessibleName("Now, 2 need you");
  await expect(view(page)).not.toContainText(late);
  await expect(view(page).getByRole("list", { name: "Needs you" })).toContainText("Hum at 50 Hz");
});

test("a report that looks like other work can be merged into it, and its requirement goes along (B64)", async ({
  page,
}) => {
  const d = await desk();
  const need = d.need("Play without a hum");
  const power = d.issue("Quiet power supply hum");
  const done = d.issue("Shield power supply hum", { stage: "Done" });
  const hum = d.bug("Power supply hum", "Listen to <img src=x onerror=window.hacked=1> it.", {
    cites: [need],
    minutes: -90,
  });
  await open(page, d);
  await openTriage(page);
  const near = pane(page).getByRole("list", { name: "This looks like" }).getByRole("listitem");
  await expect(near).toHaveText([/SY-1.*Quiet power supply hum.*Merge into SY-1/, /SY-2.*Shield/]);
  await expect(button(near.nth(1), /^Merge/)).toHaveCount(0);
  // What an agent wrote is text and nothing else.
  await expect(pane(page)).toContainText("<img src=x");
  await expect(pane(page).locator("img")).toHaveCount(0);
  await button(near.first(), "Merge into SY-1").click();
  await expect(after(page)).toContainText("Merged SY-3 into SY-1.");
  await expect(after(page)).toContainText("SY-3 was for SY-R1, and SY-1 isn't linked to it.");
  await button(after(page), "Link SY-1").click();
  await expect(after(page)).toContainText("Linked SY-1.");
  expect(d.item(power).cites).toEqual([need]);
  expect(d.item(done).cites).toBeUndefined();

  // Whoever checks that work reads what was reported, too.
  await meanwhile(page, () => d.deliver(power, 1));
  await tab(page, "Verify").click();
  await expect(pane(page)).toContainText("Also reported as SY-3 by Builder");
  await expect(pane(page)).toContainText("Listen to <img src=x");
  expect(d.item(hum).suggestion).toBe("dismissed");
});

test("an answer that fails says so, and says it elsewhere once the owner has left (B64)", async ({
  page,
}) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz", "", { minutes: -90 });
  await open(page, d);
  await openTriage(page);
  await why(page).fill("Not ours");
  d.down = 2;
  await button(pane(page), "Drop").click();
  await expect(after(page)).not.toHaveText("");
  await expect(after(page)).not.toContainText("Dropped");
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await expect(why(page)).toHaveValue("Not ours");
  expect(d.item(hum).suggestion).toBe("open");

  // Leaving while it is on its way.
  d.down = 2;
  const go = slowly(d);
  await button(pane(page), "Drop").click();
  await expect(pane(page)).toContainText("Your answer is being saved.");
  await home(page).click();
  go();
  await expect(bar(page)).toContainText("SY-1");
  await button(bar(page), "Open").click();
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await button(pane(page), "Drop").click();
  await expect(after(page)).toContainText("Dropped SY-1.");
});

test("an item's panel says where it stands, and brings it back (B64)", async ({ page }) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const [strap, hum] = [d.idea("A strap", "", { agent: "Scout" }), d.bug("Hum at 50 Hz")];
  d.decide(strap, { outcome: "park", note: "Next year" }, -20, "");
  d.decide(hum, { outcome: "merge", into: power }, -10, "");
  await open(page, d);
  await openProject(page);
  await view(page)
    .getByRole("link", { name: /^All work/ })
    .click();
  const ticket = (name: string) => view(page).locator(".ticket").filter({ hasText: name });
  const stands = view(page).locator(".suggestion-row");
  await expect(ticket("A strap")).toContainText("Parked");
  await ticket("A strap").click();
  await expect(stands).toContainText("You parked this.");
  await expect(stands).toContainText("Next year");
  await button(stands, "Put back in triage").click();
  await expect(ticket("A strap")).toContainText("In triage");
  await expect(stands).toContainText("Idea from Scout. It waits for you in triage.");
  await button(stands, "Open in Triage").click();
  await expect(title(page)).toHaveText(/A strap/);
  await page.keyboard.press("Escape");

  await expect(ticket("Hum at 50 Hz")).toContainText("Merged");
  await ticket("Hum at 50 Hz").click();
  await expect(stands).toContainText("You merged this into SY-1.");
  await button(stands, "Open SY-1").click();
  await expect(view(page).locator(".inspector")).toContainText("Also reported as SY-3 by Builder");
});

test("a proposed requirement comes first, and is read and answered on its project (B62, B64)", async ({
  page,
}) => {
  const d = await desk();
  d.bug("Hum at 50 Hz", "", { minutes: -90 });
  d.propose({ title: "Play without a hum" }, "Three reports are about it.", undefined, -20);
  await open(page, d);
  await openTriage(page);
  await expect(rows(page)).toHaveText([
    /Requirement.*Play without a hum.*Synth.*Builder.*Three reports are about it/s,
    /Report.*Hum at 50 Hz/s,
  ]);
  await expect(pane(page)).toContainText("Three reports are about it.");
  await expect(button(pane(page), "Accept")).toHaveCount(0);
  await button(pane(page), "Read and answer it").click();
  await expect(view(page)).toHaveAccessibleName("Synth");
  const proposed = onProject(page).getByRole("list", { name: "Proposed requirements" });
  await button(proposed, /^Accept/).click();
  // What came of it is said in the same place as for the reports.
  await expect(onProject(page).getByRole("status")).toContainText("SY-R1 accepted.");
  await button(onProject(page), "Accept Hum at 50 Hz").click();
  await expect(onProject(page).getByRole("status")).toHaveText("Accepted. SY-1 is in Up next.");
});
