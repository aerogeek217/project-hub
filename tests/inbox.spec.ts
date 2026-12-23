import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import {
  bar,
  kinds,
  moreAbout,
  openRow,
  pane,
  row,
  rows,
  title,
  waits,
  worthALook,
} from "./fixtures/inbox";
import type { InboxHub } from "./fixtures/inbox-hub";
import { entry, expectNeedYou, goTo, topBar, view } from "./fixtures/nav";

/* The Inbox (B126, W22): one list of all that waits for the owner, beside what is open. A stubbed
   desktop answers by the rules every write follows, on made-up projects. */
type Opening = { every?: boolean; questions?: number; size?: { width: number; height: number } };
async function open(page: Page, { size = { width: 1280, height: 900 }, ...what }: Opening = {}) {
  const { module } = await runnerImport<typeof import("./fixtures/inbox-hub")>(
    fileURLToPath(new URL("./fixtures/inbox-hub.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  const { defaults } = await import("../packages/contracts/preferences");
  const hub: InboxHub = module.inboxHub(what);
  for (const [name, answer] of Object.entries(hub.desktop))
    await page.exposeFunction(`desk_${name}`, answer);
  await page.addInitScript(
    ({ names, prefs }) => {
      const desk = window as unknown as Record<string, (cmd?: unknown) => Promise<unknown>>;
      const session = {
        id: "claude-code:1",
        source: "claude-code",
        name: "Sweep agent",
        cwd: "/work/synth",
        surface: "vscode",
        status: "needs-you",
        waitingReason: "permission",
        waitingText: "Run: npm test",
        startedAt: Date.now() - 3_600_000,
        statusSince: Date.now() - 60_000,
        stale: false,
      };
      const source = {
        id: "claude-code",
        label: "Claude Code",
        state: "ok",
        reportsWaits: true,
        capabilities: Object.fromEntries(
          ["status", "needsYou", "quietFor"].map((one) => [one, { level: "yes" }]),
        ),
      };
      Object.assign(window, {
        portfolio: {
          ...Object.fromEntries(
            names.map((name) => [name, (cmd: unknown) => desk[`desk_${name}`]?.(cmd)]),
          ),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          harness: async () => ({
            enabled: true,
            port: 4100,
            platform: "linux",
            state: "ok",
            version: "0.2.32",
            checkedAt: Date.now(),
            generatedAt: Date.now(),
            sources: [source],
            sessions: (window as unknown as { quiet?: boolean }).quiet ? [] : [session],
            links: {},
            local: { enabled: false, decided: false, folders: { claude: "/c", codex: "/x" } },
          }),
        },
      });
    },
    { names: Object.keys(hub.desktop), prefs: defaults() },
  );
  if (what.every === false) await page.addInitScript(() => Object.assign(window, { quiet: true }));
  await page.setViewportSize(size);
  await page.goto("/");
  await expect(waits(page)).toBeVisible();
  return hub;
}
const press = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true }).click();
const answers = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
/** The line about what was done under the list. */
const did = (page: Page) => view(page).locator(".ip-after");
const empty = (page: Page) => view(page).locator(".ip-empty");
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/inbox-${name}.png` });
/** Nothing is wider than its place, and the page itself never scrolls. */
const fits = (page: Page) =>
  page.evaluate(() => {
    const boxes = [
      document.documentElement,
      ...document.querySelectorAll(".ip-scroll,.ip-foot,.ip-rows"),
    ];
    return boxes.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || "page");
  });
/** Once an agent has written, the page reads it by itself. */
const soon = { timeout: 15_000 };

/** Each kind: a part of its row, its word, its title, and what only its pane says. */
const each: [string, string, string, string][] = [
  ["Fixer wants to install", "Approve", "Fixer wants to install the test tools", "Command: npm ci"],
  ["Plan for", "Review", "Plan for the second key layer", "The knob turns blue."],
  ["Which filter", "Decide", "Which filter should the synth start with?", "Right for bass."],
  ["Sweep agent", "Session", "Sweep agent", "Run: npm test"],
  ["from-the-train.txt", "New", "Note: from-the-train.txt", "<b>Check</b> the numbers."],
  ["Volume jumps", "New", "Volume jumps", "Turning the knob quickly skips from 20 to 80."],
  [
    "Shelves open",
    "Decide",
    "New requirement: Shelves open from chat",
    "One click opens the shelf.",
  ],
  ["Speed control", "Review", "Speed control", "You can now slow time down and stop it."],
  ["Cut the legs", "Handoff", "Cut the legs", "Needs a saw"],
  ["The case colour", "Message", "The case colour", "Is dark green fine?"],
  ["Revisit", "Decide", "Revisit Modular Shelving", "Order the oak"],
];

test("every kind has a row with its word, and opens beside the list with its answer (W22)", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inbox");
  // Each counts, also the four that share a row, here and in the menu.
  await expect(waits(page)).toHaveText(`${each.length + 4} wait for you`);
  await expectNeedYou(page, each.length + 4);
  for (const [part, word, name, says] of each) {
    const one = row(page, part).filter({ hasText: word }).first();
    await one.click();
    await expect(one).toHaveAttribute("aria-current", "true");
    await expect(one.locator(".ip-word")).toHaveText(word);
    await expect(title(page)).toHaveText(name);
    await expect(pane(page)).toContainText(says);
    await expect(bar(page).getByRole("button").first()).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    expect(await fits(page), name).toEqual([]);
  }
  // Text of an agent or from a file is only ever text.
  await openRow(page, "from-the-train.txt");
  await expect(pane(page).locator(".ip-scroll b", { hasText: "Check" })).toHaveCount(0);
  await shot(page, "every");
});

test("what stops an agent comes first, and what is only worth a look is folded and not counted (W22)", async ({
  page,
}) => {
  await open(page);
  const stops = view(page).getByRole("list", { name: /^Stops an agent/ });
  await expect(stops.getByRole("button")).toHaveText([
    /Approve.*Fixer wants to install/s,
    /Review.*Plan for the second key layer/s,
    /Decide.*Which filter should/s,
    /Session.*Sweep agent/s,
  ]);
  // It opens on the first, and says what it stops, which is all that is amber beside it.
  await expect(title(page)).toHaveText("Fixer wants to install the test tools");
  await expect(bar(page)).toContainText("Fixer is stopped until you answer");
  await openRow(page, "Volume jumps");
  await expect(bar(page)).toContainText("Nobody is stopped by this");
  const look = view(page).locator(".ip-rows > details");
  await expect(look).toHaveText(/^Worth a look · 2/);
  await expect(row(page, "Tint the case")).toBeHidden();
  const count = await waits(page).textContent();
  await worthALook(page);
  await expect(row(page, "Tune the filter")).toBeVisible();
  await openRow(page, "Tint the case");
  await expect(pane(page)).toContainText("If you leave it, it stays closed.");
  await expect(waits(page)).toHaveText(count ?? "");
});

test("the owner filters by kind and project, and sees what that leaves out (W22)", async ({
  page,
}) => {
  await open(page);
  await kinds(page).selectOption("Decide");
  await expect(rows(page)).toHaveText([/Which filter/, /Revisit Modular Shelving/, /Shelves open/]);
  await expect(waits(page)).toHaveText("3 of 15 wait for you");
  await expect(view(page)).toContainText("12 more of another kind");
  // What was open isn't among them, so the first of these is.
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await topBar(page).getByRole("button", { name: "All projects" }).click();
  const list = topBar(page).getByRole("group", { name: "Projects to show" });
  await list.getByRole("checkbox", { name: "Macro Pad" }).check();
  await page.keyboard.press("Escape");
  await expect(empty(page).getByRole("heading")).toHaveText("Nothing here with these filters");
  await expect(rows(page)).toHaveCount(0);
  await expectNeedYou(page, 15);
  await shot(page, "filtered-empty");
  await empty(page).getByRole("button", { name: "Show the rest" }).click();
  await expect(waits(page)).toHaveText("15 wait for you");
  await expect(kinds(page)).toHaveValue("");
  // The other order has the newest first, and both stay when the owner has been elsewhere.
  await view(page).getByRole("combobox", { name: "Order" }).selectOption("newest");
  await kinds(page).selectOption("New");
  await expect(rows(page)).toHaveText([/Volume jumps/, /from-the-train/, /4 reports/]);
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveText([/Volume jumps/, /from-the-train/, /4 reports/]);
});

test("an answer opens the next one, and Undo puts it back as it was (W22)", async ({ page }) => {
  const hub = await open(page);
  await openRow(page, "Which filter");
  await pane(page)
    .getByRole("radio", { name: /Low-pass/ })
    .check();
  await shot(page, "question");
  await press(page, "Answer");
  await expect(title(page)).toHaveText("Sweep agent");
  await expect(row(page, "Which filter")).toHaveCount(0);
  await expect(waits(page)).toHaveText("14 wait for you");
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await expect(pane(page).getByRole("radio", { name: /Low-pass/ })).toBeChecked();
  await expect(waits(page)).toHaveText("15 wait for you");
  expect(hub.synth.sent).toEqual([]);
  await press(page, "Answer");
  await expect(title(page)).toHaveText("Sweep agent");
  // The menu counts it until it is saved.
  await expectNeedYou(page, 15);
  await expect.poll(() => hub.synth.sent.length, soon).toBe(1);
  await expectNeedYou(page, 14);
  await expect(title(page)).toHaveText("Sweep agent");

  // The same for what is saved at once: a denial, a note, a requirement and a message.
  await openRow(page, "Fixer wants");
  await press(page, "Deny…");
  await page.keyboard.type("Not now");
  await press(page, "Deny");
  await expect(did(page)).toContainText("Denied");
  await expect(title(page)).toHaveText("Plan for the second key layer");
  await openRow(page, "Shelves open");
  await press(page, "Accept");
  await expect(did(page)).toContainText("accepted");
  await expect(title(page)).toHaveText("Speed control");
  await openRow(page, "The case colour");
  await pane(page).getByRole("textbox").fill("Dark green is fine.");
  await press(page, "Reply");
  await expect(did(page)).toContainText("Replied to Builder");
  await expect(row(page, "The case colour")).toHaveCount(0);
  await openRow(page, "from-the-train.txt");
  await press(page, "Accept");
  await expect(row(page, "from-the-train.txt")).toHaveCount(0);
  await expectNeedYou(page, 10);
});

test("many entries of one project are one row, which unfolds to answer one or several (W22)", async ({
  page,
}) => {
  await open(page);
  await row(page, "4 reports").click();
  await expect(row(page, "4 reports")).toHaveAttribute("aria-expanded", "true");
  const entries = view(page).locator(".ip-entries .inbox-row");
  await expect(entries).toHaveCount(4);
  await expect(title(page)).toHaveText("Moon drifts");
  await press(page, "Accept");
  await expect(did(page)).toContainText("Accepted");
  // With three left they stand by themselves, and the next of them is open.
  await expect(title(page)).toHaveText("Labels overlap");
  await expect(row(page, "Zoom forgets")).toBeVisible();
  await did(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Moon drifts");
  await expect(entries).toHaveCount(4);
  for (const name of ["Moon drifts", "Labels overlap"])
    await view(page)
      .getByRole("checkbox", { name: `Tick ${name}` })
      .check();
  await shot(page, "ticked");
  await view(page).getByRole("button", { name: "Drop (2)" }).click();
  await expect(row(page, "Moon drifts")).toHaveCount(0);
  await expect(row(page, "Labels overlap")).toHaveCount(0);
  // The next of the same project opens, and not the one after all of them.
  await expect(title(page)).toHaveText("Zoom forgets");
  await did(page).getByRole("button", { name: "Undo all 2" }).click();
  await expect(entries).toHaveCount(4);
});

test("an agent's write changes nothing the owner reads or types (W22)", async ({ page }) => {
  const hub = await open(page);
  await openRow(page, "Which filter");
  await pane(page)
    .getByRole("radio", { name: /Band-pass/ })
    .check();
  const why = pane(page).getByLabel("Why (optional)");
  await why.fill("It covers more");
  const place = await title(page).boundingBox();
  const tidy = hub.shelf.issue("Tidy the shelf");
  hub.shelf.claim(tidy, -1);
  hub.shelf.ask(tidy, "Which shelf first?", 0, true);
  hub.changed();
  await expect(row(page, "Which shelf first?")).toBeVisible(soon);
  expect(await title(page).boundingBox()).toEqual(place);
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await expect(why).toBeFocused();
  await expect(why).toHaveValue("It covers more");
  // Elsewhere and back, it is all still there.
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(why).toHaveValue("It covers more");

  // Answered in another window, it stays with what they wrote, and Next goes on.
  const { filter, question } = hub.ids;
  const elsewhere = { type: "answer", id: filter, request: question, outcome: "dismissed" };
  hub.synth.act({ ...elsewhere, note: "Not needed" } as never, 1);
  hub.changed();
  await expect(row(page, "Which filter")).toHaveCount(0, soon);
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await expect(pane(page)).toContainText("It covers more");
  await expect(pane(page)).toContainText("This question was already settled.");
  await press(page, "Next");
  await expect(title(page)).toHaveText("Sweep agent");
});

test("the owner can ask something first, and the question stays with the row (W22)", async ({
  page,
}) => {
  await open(page);
  await openRow(page, "Which filter");
  await press(page, "Ask something first");
  await expect(pane(page).getByLabel(/What do you want to ask/)).toBeFocused();
  await page.keyboard.type("Can both fit later?");
  await press(page, "Send");
  await expect(row(page, "Which filter")).toContainText("You asked, just now");
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  // It can still be answered.
  await pane(page)
    .getByRole("radio", { name: /Low-pass/ })
    .check();
  await expect(bar(page).getByRole("button", { name: "Answer", exact: true })).toBeEnabled();
});

test("the keys move, reach the answer and the no, and never answer (W22)", async ({ page }) => {
  const hub = await open(page);
  await row(page, "Fixer wants").focus();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Plan for the second key layer");
  await expect(row(page, "Plan for")).toBeFocused();
  await page.keyboard.press("a");
  await expect(bar(page).getByRole("button", { name: "Approve the plan" })).toBeFocused();
  await page.keyboard.press("d");
  const no = pane(page).getByLabel("What should be different?");
  await expect(no).toBeFocused();
  // Where text goes, a letter is a letter.
  await page.keyboard.type("jade");
  await expect(no).toHaveValue("jade");
  await expect(title(page)).toHaveText("Plan for the second key layer");
  await row(page, "Which filter").focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Sweep agent");
  await expect(row(page, "Sweep agent")).toBeFocused();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await row(page, "Moon drifts").or(row(page, "4 reports")).first().click();
  await row(page, "Labels overlap").focus();
  await page.keyboard.press("x");
  await expect(view(page).getByRole("checkbox", { name: "Tick Labels overlap" })).toBeChecked();
  expect(Object.values([hub.synth, hub.pad, hub.orbit]).flatMap((d) => d.sent)).toEqual([]);
  await expect(waits(page)).toHaveText("15 wait for you");
  // The page doesn't list them. The buttons that do the same say them.
  await expect(pane(page).getByRole("button", { name: "Next", exact: true })).toHaveAttribute(
    "title",
    /j and k move, a goes to the answer, d says no/,
  );
});

test("everything that takes the focus shows it, in sight and clear of the answer (W22)", async ({
  page,
}) => {
  await open(page, { size: { width: 1280, height: 600 } });
  for (const [part, word] of each) {
    await row(page, part).filter({ hasText: word }).first().click();
    if (await pane(page).getByText("More about this").isVisible()) await moreAbout(page);
    await title(page).focus();
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const lost = await page.evaluate(() => {
        const on = document.activeElement;
        if (!(on instanceof HTMLElement) || !on.closest(".inbox-detail")) return "left";
        const { left, top, width, height } = on.getBoundingClientRect();
        const ring = [on, on.closest("label")].some(
          (e) => e && getComputedStyle(e).outlineStyle !== "none",
        );
        const there = document.elementFromPoint(left + width / 2, top + Math.min(height / 2, 10));
        const seen = !!there && (on.contains(there) || !!on.closest("label")?.contains(there));
        return ring && seen ? "" : on.outerHTML.slice(0, 120);
      });
      if (lost === "left") break;
      expect(lost, part).toBe("");
    }
  }
});

test("on a narrow page the list and what is open take turns, and nothing is too wide (W22)", async ({
  page,
}) => {
  await open(page, { size: { width: 360, height: 740 } });
  await expect(pane(page)).toHaveCount(0);
  expect(await fits(page)).toEqual([]);
  const back = () => press(page, "Back to the list");
  for (const [part, word, name] of each) {
    const one = row(page, part).filter({ hasText: word }).first();
    await one.click();
    await expect(title(page)).toHaveText(name);
    await expect(title(page)).toBeFocused();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toHaveCount(1);
    expect(await fits(page), name).toEqual([]);
    await back();
    await expect(one).toBeFocused();
  }
  // An answer opens the next here too, and Undo the one before.
  await openRow(page, "Which filter");
  await shot(page, "narrow");
  await pane(page)
    .getByRole("radio", { name: /Low-pass/ })
    .check();
  await press(page, "Answer");
  await expect(title(page)).toHaveText("Sweep agent");
  await back();
  await expect(row(page, "Which filter")).toHaveCount(0);
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await page.keyboard.press("Escape");
  await expect(row(page, "Which filter")).toBeFocused();
});

test("the last answer leaves it empty, and what comes then takes no focus (W22)", async ({
  page,
}) => {
  const hub = await open(page, { every: false, questions: 1 });
  await expect(title(page)).toHaveText("Should part 1 be metal?");
  await pane(page).getByRole("radio", { name: "Yes" }).check();
  await press(page, "Answer");
  await expect(empty(page).getByRole("heading")).toHaveText("You have answered everything");
  await expect(waits(page)).toHaveText("Empty");
  await shot(page, "empty");
  await expect.poll(() => hub.synth.sent.length, soon).toBe(1);
  await expectNeedYou(page, 0);
  const on = () => page.evaluate(() => document.activeElement?.textContent);
  const had = await on();
  const next = hub.synth.issue("Second");
  hub.synth.claim(next, 1);
  hub.synth.ask(next, "What next?", 2, true);
  hub.changed();
  await expect(title(page)).toHaveText("What next?", soon);
  expect(await on()).toBe(had);
  // The empty page leads to what agents do.
  await pane(page).getByRole("radio", { name: "No" }).check();
  await press(page, "Answer");
  await empty(page)
    .getByRole("button", { name: /agents/i })
    .click();
  await expect(entry(page, "Agents")).toHaveAttribute("aria-current", "page");
});
