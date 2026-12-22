import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { WorkInput } from "../packages/contracts/work";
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
    /** A picture the page draws itself, each in another colour. */
    function drawn(image: number) {
      const canvas = document.createElement("canvas");
      const [width, height] = [1440, 900];
      Object.assign(canvas, { width, height });
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("No canvas");
      ctx.fillStyle = image % 2 ? "#d9efe2" : "#f6ead8";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#1c2b33";
      ctx.font = "600 96px sans-serif";
      ctx.fillText(`The lamp, take ${image + 1}`, 96, 200);
      const encoded = canvas.toDataURL("image/png").split(",")[1] ?? "";
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const digest = `${image + 1}`.padStart(64, "0");
      return { bytes, type: "png", width, height, digest, changed: false, kept: "no" };
    }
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
        images: async ({ image }: { image: number }) => ({ type: "read", picture: drawn(image) }),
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
  await expect(pane(page)).toContainText(
    "This also covers SY-3, Power supply hum, which Builder reported.",
  );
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
  await expect(view(page).locator(".inspector")).toContainText(
    "This also covers SY-3, Hum at 50 Hz, which Builder reported.",
  );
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

const many = (page: Page) => inbox(page).getByRole("group", { name: "Several at once" });
const tick = (page: Page, name: string) =>
  inbox(page).getByRole("checkbox", { name: `Tick ${name}`, exact: true });
/** The fold with what agents decided, on the tab or on a project's page. */
const decided = (page: Page) => view(page).locator("details.decided");
/** What was merged into the work on the page. */
const also = (page: Page) => view(page).locator("[data-also]");
/** Whether something is in a fold, open or not. */
const folded = (one: Locator) => one.evaluate((e) => !!e.closest("details"));

test("eighty reports can be ticked and dropped at once (B64)", async ({ page }) => {
  const d = await desk();
  const ids = Array.from({ length: 80 }, (_, n) =>
    d.bug(`Hum ${n + 1}`, "", { minutes: -90 + n, agent: n % 2 ? "Scout" : "Builder" }),
  );
  await open(page, d);
  await openTriage(page);
  await expect(rows(page)).toHaveCount(80);
  await expect(many(page).getByRole("button")).toHaveCount(0);
  await many(page).getByRole("checkbox", { name: "Select all" }).check();
  // Each has to be read to be accepted, and nobody advised anything.
  await expect(many(page).getByRole("button")).toHaveText(["Park (80)", "Drop (80)"]);
  await shot(page, "many");
  // One says something else by then, which the page hasn't seen.
  d.retell(ids[1] ?? "", "It smokes.", 1, "Scout");
  await button(many(page), "Drop (80)").click();
  await expect(after(page).getByRole("status")).toHaveText(
    "79 of 80 dropped. SY-2 wasn't: It has changed. Read it again.",
    { timeout: 20_000 },
  );
  await expect(rows(page)).toHaveText([/Hum 2/]);
  // One alone is answered in its pane.
  await expect(many(page)).toHaveCount(0);
  expect(d.item(ids[1] ?? "").suggestion).toBe("open");
  expect(d.item(ids[79] ?? "").suggestion).toBe("dismissed");
  await expect(button(after(page), "Undo all 79")).toBeVisible();
});

test("a few can be ticked by key, and what was advised is done for each (B64)", async ({
  page,
}) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const [hum, hiss, pop] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "", { minutes: -90 + n }),
  ) as [string, string, string];
  d.decide(hum, { outcome: "merge", into: power, note: "Same coil" }, -30, "Scout");
  d.decide(pop, { outcome: "accept", note: "It is loud" }, -30, "Scout");
  const waits = d.issue("Record it", { dependencies: [hiss] });
  await open(page, d);
  await openTriage(page);
  await rows(page).first().focus();
  await page.keyboard.press("x");
  await expect(tick(page, "Hum at night")).toBeChecked();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  // A key ticks and never answers.
  expect(d.sent).toEqual([]);
  await expect(many(page).getByRole("button")).toHaveText([
    "Do what's advised (1)",
    "Park (2)",
    "Drop (2)",
  ]);
  await button(many(page), "Do what's advised (1)").click();
  await expect(after(page).getByRole("status")).toHaveText("1 of 1 done as advised.");
  expect(d.sent).toEqual([{ type: "triage", id: hum, outcome: "merge", into: power }]);
  // What an agent would accept is still there to be read, and still ticked.
  await expect(tick(page, "Pop at night")).toBeChecked();
  await tick(page, "Hiss at night").check();
  await expect(many(page)).toContainText(
    "SY-5 needs something you ticked, so it can only go on if you accept that.",
  );
  await button(many(page), "Park (2)").click();
  await expect(after(page).getByRole("status")).toHaveText(
    "2 of 2 parked. SY-5 waits for SY-3, and can't go on now.",
  );
  await expect(inbox(page)).toContainText("Nothing in triage.");
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await button(after(page), "Undo all 2").click();
  await expect(after(page).getByRole("status")).toHaveText("2 of 2 are back in triage.");
  await expect(rows(page)).toHaveText([/Hiss at night/, /Pop at night/]);
  await expect(tick(page, "Hiss at night")).not.toBeChecked();
  expect(d.item(waits).suggestion).toBeUndefined();
});

test("ticked reports fit a narrow page (B64)", async ({ page }) => {
  const d = await desk();
  const long = "Unterbrechungsfreieversorgungsspannungsüberwachung".repeat(2);
  const power = d.issue(`Quiet the supply ${long}`);
  const [hum] = [d.bug(`Hum ${long}`, long, { minutes: -90 }), d.bug("Hiss"), d.bug("Pop")];
  d.issue("Record it", { dependencies: [hum] });
  d.decide(hum, { outcome: "merge", into: power, note: long }, -30, "Scout");
  await open(page, d, 360);
  await openTriage(page);
  await many(page).getByRole("checkbox", { name: "Select all" }).check();
  await fits(page, 360);
  const buttons = many(page).getByRole("button");
  await expect(buttons).toHaveText(["Do what's advised (1)", "Park (3)", "Drop (3)"]);
  for (const one of await buttons.all())
    expect((await one.boundingBox())?.height).toBeGreaterThanOrEqual(40);
  await shot(page, "many-narrow");
  await tick(page, "Hiss").uncheck();
  await expect(buttons).toHaveText(["Do what's advised (1)", "Park (2)", "Drop (2)"]);
});

for (const width of [1280, 360])
  test(`what agents decided this week is in a fold, and goes back from there, at ${width} (B64)`, async ({
    page,
  }) => {
    const d = await desk();
    d.delegate(-20 * day);
    d.connect();
    const power = d.issue("Quiet the supply");
    const [hum, buzz, pop] = [
      d.bug("Hum at 50 Hz", "", { agent: "Scout" }),
      d.mine("It buzzes"),
      d.bug("Pop at night", "", { minutes: -12 * day }),
    ];
    d.decide(pop, { outcome: "accept", note: "It is loud." }, -11 * day);
    d.decide(hum, { outcome: "drop", note: "I can't hear it." }, -40);
    d.decide(buzz, { outcome: "merge", into: power, note: "It is the same coil." }, -30);
    d.act({ type: "dismiss", id: pop }, -20, "Coordinator");
    await open(page, d, width);
    // It is no news that needs them.
    await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
    await openTriage(page);
    await expect(tab(page, "Triage")).toHaveText("Triage 0");
    await expect(inbox(page)).toContainText("Nothing in triage.");
    const fold = decided(page);
    await expect(fold.locator("summary")).toHaveText("Decided by agents this week (3)");
    await expect(button(fold, "Put back in triage: Hum at 50 Hz")).toBeHidden();
    await fold.locator("summary").click();
    await expect(fold.getByRole("listitem")).toHaveText([
      /Pop at night.*Coordinator put this away after it was accepted.*Restore/s,
      /It buzzes.*Reported by you.*Coordinator merged this into SY-1.*It is the same coil.*Put back in triage/s,
      /Hum at 50 Hz.*Reported by Scout.*Coordinator dropped this.*I can't hear it.*Put back in triage/s,
    ]);
    await expect(fold.locator("[data-tone=wait]")).toHaveCount(0);
    await fits(page, width);
    await shot(page, `decided-${width}`);
    await button(fold, "Put back in triage: Hum at 50 Hz").click();
    await expect(after(page)).toContainText("SY-2 is back in triage.");
    // It stays open while the list comes back above it, and the entry is the owner's now.
    await expect(button(fold, "Put back in triage: It buzzes")).toBeVisible();
    await expect(tab(page, "Triage")).toHaveText("Triage 1");
    await expect(rows(page)).toHaveText([/Hum at 50 Hz/]);
    await button(fold, "Restore: Pop at night").click();
    await expect(after(page)).toContainText("SY-4 is in the plan again.");
    expect(d.item(pop).suggestion).toBe("accepted");

    // The project's page has the same, as one quiet line.
    await home(page).click();
    await openProject(page);
    await expect(fold.locator("summary")).toHaveText("Decided by agents this week (1)");
    await fold.locator("summary").click();
    await fits(page, width);
    await shot(page, `decided-project-${width}`);
    await button(fold, "Put back in triage: It buzzes").click();
    await expect(onProject(page).getByRole("status")).toHaveText("SY-3 is back in triage.");
    await expect(fold).toHaveCount(0);
    const list = onProject(page).getByRole("list", { name: "Reports and ideas" });
    await expect(list.getByRole("listitem")).toHaveText([/It buzzes/, /Hum at 50 Hz/]);
  });

for (const width of [1280, 360])
  test(`the owner's pictures stand by their report, and by the work it went into, at ${width} (B64)`, async ({
    page,
  }) => {
    const d = await desk();
    const power = d.issue("Quiet the supply");
    const buzz = d.mine("It buzzes.", "Only when the lamp is on.", { pictures: 2 });
    const hum = d.bug("Hum at 50 Hz", "I measured it.");
    d.decide(hum, { outcome: "merge", into: power }, -20, "");
    await open(page, d, width);
    await openTriage(page);
    await rows(page).first().click();
    const own = pane(page).getByRole("region", { name: "Your pictures" });
    const first = own.getByRole("button", { name: /^Open picture 1,/ });
    await expect(first).toBeVisible();
    await expect(own.locator(".picture")).toHaveCount(2);
    await expect(own).toContainText("Hub deletes these 7 days after the bug is fixed or dropped");
    await fits(page, width);
    await shot(page, `pictures-${width}`);
    await first.click();
    const large = page.getByRole("dialog");
    await expect(large).toContainText("Your picture · 1 of 2");
    await expect(large.getByRole("heading", { name: "Picture 1", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(first).toBeFocused();

    // Whoever checks the work it went into sees all of it, before they answer.
    await button(pane(page), "Merge…").click();
    await button(pane(page), /Quiet the supply/).click();
    await expect(after(page)).toContainText("Merged SY-2 into SY-1.");
    await meanwhile(page, () => d.deliver(power, 1));
    await tab(page, "Verify").click();
    const told = [
      /This also covers SY-2, It buzzes, which you reported\..*Only when the lamp is on/s,
      /This also covers SY-3, Hum at 50 Hz, which Builder reported\..*I measured it/s,
    ];
    await expect(also(page)).toHaveText(told);
    await expect(
      also(page)
        .first()
        .getByRole("button", { name: /^Open picture [12],/ }),
    ).toHaveCount(2);
    expect(await folded(also(page).first())).toBe(false);
    await fits(page, width);
    await shot(page, `also-${width}`);

    // And so does whoever opens the work.
    await button(pane(page), "Open SY-1").click();
    await expect(view(page).locator(".inspector [data-also]")).toHaveText(told);
    await expect(also(page).first().getByRole("region", { name: "Your pictures" })).toBeVisible();
    const last = (await also(page).last().boundingBox()) as { y: number; height: number };
    const stage = view(page).locator(".inspector label").filter({ hasText: "Move to stage" });
    const below = (await stage.boundingBox()) as { y: number };
    expect(below.y - last.y - last.height).toBeGreaterThanOrEqual(12);
    // What was merged is no longer work to do, but it can still be found on the board.
    const todo = view(page).locator(".lane").filter({ hasText: "To do" });
    await expect(todo.locator("h3")).toHaveText("To do0");
    await expect(todo.locator(".ticket")).toHaveCount(2);
    await fits(page, width);
    await shot(page, `also-panel-${width}`);
    expect(d.item(buzz).suggestion).toBe("dismissed");
  });

test("many reports merged into one piece fold, but never the owner's own (B64)", async ({
  page,
}) => {
  const d = await desk();
  const need = d.need("Play without a hum");
  const [power, coil] = [d.issue("Quiet the supply"), d.issue("Wind the coil")];
  for (const id of [power, coil]) d.link(id, need, undefined, -200);
  for (const n of [1, 2, 3, 4])
    d.decide(d.bug(`Hum ${n}`), { outcome: "merge", into: coil }, -30, "");
  d.decide(d.mine("It buzzes"), { outcome: "merge", into: coil }, -30, "");
  d.deliver(power, -20);
  d.deliver(coil, -10);
  await open(page, d);
  await openTriage(page);
  await tab(page, "Verify").click();
  // The two pieces are folded, and what went into one of them isn't.
  await expect(pane(page).locator("details.whole-piece")).toHaveCount(2);
  await expect(also(page).first()).toContainText("SY-2 also covers SY-7, It buzzes, which you");
  expect(await folded(also(page).first())).toBe(false);
  await expect(pane(page)).toContainText("2 more that agents reported");
  await expect(also(page).filter({ hasText: "Hum 4" })).toBeHidden();
  await expect(also(page).filter({ hasText: "Hum 2" })).toBeVisible();
});

test("a report becomes a requirement in the form the owner knows (B64)", async ({ page }) => {
  const d = await desk();
  const text = "Quiet in any room.\n\n- At night\n- With the lamp on";
  const quiet = d.idea("Play without a hum", text, { agent: "Scout", minutes: -90 });
  const other = d.bug("Pop at night");
  await open(page, d);
  await openTriage(page);
  await rows(page).filter({ hasText: "Play without a hum" }).click();
  const make = () => button(pane(page), "Make it a requirement…").click();
  await make();
  const form = view(page).locator("form.req-edit");
  await expect(form).toContainText("From SY-1, which leaves triage when you save this.");
  await expect(form.getByRole("textbox", { name: "Title" })).toHaveValue("Play without a hum");
  await expect(form.getByRole("textbox", { name: "What it has to do" })).toHaveValue(
    "Quiet in any room.",
  );
  await expect(form.getByRole("textbox", { name: "Criterion 2" })).toHaveValue("With the lamp on");
  // Thinking better of it leads back to the report, which still waits.
  await button(form, "Cancel").click();
  await expect(inbox(page)).toBeVisible();
  expect(d.item(quiet).suggestion).toBe("open");
  await rows(page).filter({ hasText: "Play without a hum" }).click();
  await make();
  await form.getByRole("textbox", { name: "Title" }).fill("Play in silence");
  await button(form, "Save").click();
  await expect(view(page)).toContainText("Play in silence");
  await expect(form).toHaveCount(0);
  expect(d.item(quiet)).toMatchObject({ suggestion: "dismissed", into: { type: "requirement" } });
  expect(d.item(other).suggestion).toBe("open");
  const list = onProject(page).getByRole("list", { name: "Reports and ideas" });
  await expect(list.getByRole("listitem")).toHaveText([/Pop at night/]);
});

test("work under a report is told before an answer leaves it stuck (B64)", async ({ page }) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz");
  d.issue("Wind the coil", { parent: hum });
  await open(page, d);
  await openTriage(page);
  await expect(pane(page)).toContainText(
    "SY-2 is under this, so it can only go on if you accept this or move it elsewhere.",
  );
  // It is told and never refused.
  await button(pane(page), "Park").click();
  await expect(after(page)).toContainText(
    "Parked SY-1. You'll find it under Ideas. SY-2 is still under SY-1. Move it elsewhere to go on with it.",
  );
});

test("work above and below says what is stuck, before and after it goes back (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate(-20 * day);
  d.connect();
  const power = d.issue("Quiet the supply");
  const [hum, pop] = [d.bug("Hum at 50 Hz"), d.bug("Pop at night")];
  d.decide(hum, { outcome: "accept", note: "It is loud." }, -40);
  d.decide(pop, { outcome: "accept", under: power, note: "It is loud too." }, -30);
  d.issue("Wind the coil", { parent: hum });
  d.act({ type: "dismiss", id: pop }, -20, "Coordinator");
  d.act({ type: "dismiss", id: power }, -10);
  await open(page, d);
  await openTriage(page);
  const fold = decided(page);
  await fold.locator("summary").click();
  await button(fold, "Restore: Pop at night").click();
  await expect(after(page)).toContainText(
    "SY-3 is in the plan again. SY-1 above it was put away, so no agent can work on it until you bring that back or move it elsewhere.",
  );
  // Both items say it for as long as it is so.
  const panel = view(page).locator(".inspector");
  await button(fold, "Pop at night").click();
  await expect(panel).toContainText(
    "SY-1 above this was put away, so no agent can work on this until you bring that back or move this elsewhere.",
  );
  await button(panel, "Quiet the supply").click();
  await expect(panel).toContainText(
    "SY-3 is under this, so it can only go on if you restore this or move it elsewhere.",
  );
  await openTriage(page);
  await fold.locator("summary").click();
  const leaves =
    "If you put this back, SY-4 under it can only go on if you accept this again or move SY-4 elsewhere.";
  await expect(fold).toContainText(leaves);
  await button(fold, "Hum at 50 Hz").click();
  await expect(panel).toContainText(leaves);
  await button(panel, "Put back in triage").click();
  await expect(panel).toContainText(
    "SY-4 is under this, so it can only go on if you accept this or move it elsewhere.",
  );
  // The project's page says it in the row, where the owner can answer as well.
  await home(page).click();
  await openProject(page);
  await expect(
    onProject(page).getByRole("list", { name: "Reports and ideas" }).getByRole("listitem"),
  ).toContainText(["SY-4 is under this, so it can only go on"]);
});

test("a check says what was merged into a bug that its Pass closes (B64)", async ({ page }) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const failed = d.deliver(power, -100);
  const bug = { id: crypto.randomUUID(), title: "Too loud" };
  d.act({ type: "return", id: power, request: failed, note: "It hums", bug } as WorkInput, -90);
  const buzz = d.mine("It buzzes.", "Only when the lamp is on.", { pictures: 1 });
  d.decide(buzz, { outcome: "merge", into: bug.id }, -50, "");
  d.deliver(power, -20);
  await open(page, d);
  await openTriage(page);
  await tab(page, "Verify").click();
  await expect(pane(page)).toContainText("Close SY-2 too · Too loud");
  await expect(also(page)).toHaveText([
    /SY-2 also covers SY-3, It buzzes, which you reported\..*Only when the lamp is on/s,
  ]);
  await expect(also(page).getByRole("button", { name: /^Open picture 1,/ })).toBeVisible();
  expect(await folded(also(page))).toBe(false);
});

test("the lines of a report stand apart from its buttons (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  d.bug("Hum at 50 Hz");
  await open(page, d);
  await openTriage(page);
  await button(pane(page), "Merge…").click();
  const box = async (one: Locator) => {
    const { y = 0, height = 0 } = (await one.boundingBox()) ?? {};
    return { top: y, bottom: y + height };
  };
  const hint = await box(pane(page).getByText("Builder will read this."));
  const accept = await box(button(pane(page), "Accept"));
  const label = await box(pane(page).getByText("What is it the same as?"));
  expect(accept.top - hint.bottom).toBeGreaterThanOrEqual(10);
  expect(label.top - accept.bottom).toBeGreaterThanOrEqual(10);
});
