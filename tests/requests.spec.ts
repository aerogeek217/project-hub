import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";

/* The owner's questions and checks (B60): the demo's samples, or a stubbed desktop. Synthetic data only. */
const at = new Date(2026, 11, 21, 12);
const header = (page: Page) => page.getByRole("banner");
const home = (page: Page) => header(page).getByRole("link", { name: /^Now/ });
const view = (page: Page) => page.locator("main > .page");
const needs = (page: Page) => page.getByRole("list", { name: "Needs you" });
const inbox = (page: Page) => page.getByRole("region", { name: "Requests" });
const details = (page: Page) => inbox(page).getByRole("complementary", { name: "Details" });
const title = (page: Page) => details(page).getByRole("heading", { level: 2 });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (page: Page, name: string) =>
  details(page).getByRole("button", { name, exact: true });
const encoder = "What should the encoder control first?";

async function openDemo(page: Page) {
  await page.clock.install({ time: at });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(home(page)).toHaveAccessibleName("Now, 2 need you");
}
type Work = {
  type: string;
  item?: { id: string; title: string; stage: string; hold?: string; parent: string | null };
  resolve?: { id: string; outcome: string }[];
};
/** What the demo has stored about Macro Pad, newest last. Null until something is written. */
const stored = (page: Page) =>
  page.evaluate(() => {
    const raw = localStorage.getItem("hub.demo.v2");
    if (!raw) return null;
    const { projects } = JSON.parse(raw) as {
      projects: { id: string; history: { work?: unknown }[] }[];
    };
    return projects.find((p) => p.id === "keys")?.history.flatMap((h) => h.work ?? []) ?? [];
  }) as Promise<Work[] | null>;
/** How often the demo holds a verdict of this kind. */
const verdicts = async (page: Page, outcome: string) =>
  ((await stored(page)) ?? []).flatMap((w) => w.resolve ?? []).filter((r) => r.outcome === outcome)
    .length;

type Reply = { stage?: number; reason?: string; why?: string };
/**
 * The desktop bridge with a synthetic catalog that has several stages. Each
 * write takes the next reply: it may move the catalog on, as an agent does, and
 * then refuse, or answer with the project as it stands. `move` changes the
 * catalog without a write.
 */
async function openDesktop(page: Page, stages: Project[], replies: Reply[] = []) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ stages, replies, prefs }) => {
      const calls: unknown[] = [];
      let stage = 0;
      let changes = 0;
      const state = () => ({ grants: [], events: [], changes });
      Object.assign(window, {
        calls,
        move: (to: number) => {
          stage = to;
          changes++;
        },
        portfolio: {
          list: async () => ({ version: 2, projects: [stages[stage]] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          access: async () => state(),
          work: async (cmd: unknown) => {
            calls.push(cmd);
            const reply = replies.shift() ?? { reason: "storage" };
            if (reply.stage !== undefined) stage = reply.stage;
            return reply.reason
              ? { ok: false, reason: reply.reason, ...(reply.why ? { why: reply.why } : {}) }
              : { ok: true, project: stages[stage] };
          },
        },
      });
    },
    { stages, replies, prefs: defaults() },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
}
const calls = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { calls: { requestId: string; expectedRevision: number }[] }).calls,
  );
/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/requests")>(
    fileURLToPath(new URL("./fixtures/requests.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.RequestDesk(at);
}

test("the owner answers a Decide and the work unblocks (B60)", async ({ page }) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: new RegExp(`Decide.*${encoder.slice(0, -1)}`, "s") })
    .click();
  await expect(title(page)).toHaveText(encoder);
  await expect(details(page)).toContainText("MP-1 is stopped until you answer.");
  // The choices stand out, one is suggested, and none is chosen for the owner.
  const choice = details(page).getByRole("group", { name: "Your choice" });
  const [timeline, volume] = ["Timeline scrubbing", "Volume"].map((name) =>
    choice.getByRole("radio", { name, exact: true }),
  ) as [ReturnType<typeof choice.getByRole>, ReturnType<typeof choice.getByRole>];
  await expect(timeline).not.toBeChecked();
  await expect(volume).not.toBeChecked();
  await expect(timeline).toHaveAccessibleDescription(/Builder suggests this/);
  await expect(volume).not.toHaveAccessibleDescription(/suggests/);
  await expect(button(page, "Answer")).toBeDisabled();
  await page.screenshot({ path: "test-results/request-decide.png", fullPage: true });
  await volume.check();
  await details(page).getByLabel("Why (optional)").fill("It works everywhere");
  await button(page, "Answer").click();

  // It waits with Undo focused, still counted, and nothing is written yet.
  await expect(bar(page)).toContainText("Answered “Volume”. Saving in 5 seconds.");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toBeFocused();
  await expect(details(page)).toContainText("Your answer is being saved.");
  await expect(home(page)).toHaveAccessibleName("Now, 2 need you");
  expect(await stored(page)).toBeNull();
  await page.screenshot({ path: "test-results/request-undo.png" });

  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("Answer saved. The decision is in Docs.");
  await expect(home(page)).toHaveAccessibleName("Now, 1 needs you");
  // The next request takes its place, with focus on its row.
  await expect(title(page)).toContainText("Label the function row");
  await expect(inbox(page).locator(".inbox-row[aria-current=true]")).toBeFocused();
  // The hold went with the answer, in one write.
  expect(await verdicts(page, "answered")).toBe(1);
  const last = (await stored(page))?.at(-1);
  expect(last).toMatchObject({ type: "answer", item: { title: "Map the rotary encoder" } });
  expect(last?.item).not.toHaveProperty("hold");
  // The decision is in Docs, in the owner's words.
  await bar(page).getByRole("button", { name: "Open it" }).click();
  await expect(view(page)).toHaveAccessibleName("Macro Pad");
  await expect(view(page)).toContainText("It works everywhere");
});

test("Undo writes nothing and gives the answer back (B60)", async ({ page }) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await details(page).getByLabel("Why (optional)").fill("It works everywhere");
  await button(page, "Answer").click();
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(details(page).getByRole("radio", { name: "Volume", exact: true })).toBeChecked();
  await expect(details(page).getByLabel("Why (optional)")).toHaveValue("It works everywhere");
  await expect(inbox(page).locator(".inbox-row[aria-current=true]")).toBeFocused();
  await page.clock.runFor(20_000);
  expect(await stored(page)).toBeNull();
  await expect(home(page)).toHaveAccessibleName("Now, 2 need you");
  // What was typed survives a look at another request and another page.
  await inbox(page)
    .getByRole("button", { name: /Verify.*Label the function row/s })
    .click();
  await expect(title(page)).toContainText("Label the function row");
  await home(page).click();
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  await expect(details(page).getByLabel("Why (optional)")).toHaveValue("It works everywhere");
  // A question can be dismissed instead, with a note.
  await button(page, "Dismiss…").click();
  const note = details(page).getByLabel("Note for Builder (optional)");
  await expect(note).toBeFocused();
  await button(page, "Cancel").click();
  await expect(button(page, "Dismiss…")).toBeFocused();
  await button(page, "Dismiss…").click();
  await note.fill("Neither for now");
  await button(page, "Dismiss question").click();
  await expect(bar(page)).toContainText("Question dismissed. Saving in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("Question dismissed. Builder will see it.");
  expect(await verdicts(page, "dismissed")).toBe(1);
  expect(await verdicts(page, "answered")).toBe(0);
});

test("the owner fails a Verify: the work goes back and a bug is filed (B60)", async ({ page }) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await expect(title(page)).toHaveText(/MP-2\s*Label the function row/);
  for (const part of ["What changed", "How to test", "What you should see", "Where to get it"])
    await expect(details(page).getByRole("heading", { name: part })).toBeVisible();
  // The rest is there, folded.
  const more = details(page).getByText("More from Builder");
  await expect(details(page).getByText("Cut the final sheet in matt vinyl.")).toBeHidden();
  await more.click();
  await expect(details(page).getByText("Cut the final sheet in matt vinyl.")).toBeVisible();
  await page.screenshot({ path: "test-results/request-verify.png", fullPage: true });

  await button(page, "Fail…").click();
  const wrong = details(page).getByLabel("What went wrong");
  await expect(wrong).toBeFocused();
  await expect(button(page, "Fail and send back")).toBeDisabled();
  await wrong.fill("The spare key has no mark\nIt should say Fn");
  // The bug is named by the first line until the owner names it.
  await expect(details(page).getByLabel("Bug title")).toHaveValue("The spare key has no mark");
  await expect(details(page)).toContainText("Sends MP-2 back to Builder and files a bug.");
  await button(page, "Fail and send back").click();
  await expect(bar(page)).toContainText("MP-2 failed. Saving in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("MP-2 is back with Builder, with bug MP-3.");
  const works = (await stored(page)) ?? [];
  const [bug, back] = works.slice(-2);
  expect(bug).toMatchObject({ type: "create", item: { title: "The spare key has no mark" } });
  expect(back).toMatchObject({ type: "return", item: { stage: "Doing", id: bug?.item?.parent } });
  expect(await verdicts(page, "failed")).toBe(1);
  await bar(page).getByRole("button", { name: "Open the bug" }).click();
  await expect(view(page).locator(".inspector .key")).toHaveText("MP-3");
});

test("Pass with follow-ups adds them (B60)", async ({ page }) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await button(page, "Pass with follow-ups…").click();
  const list = details(page).getByLabel("Follow-ups, one per line");
  await expect(list).toBeFocused();
  await list.fill(Array.from({ length: 11 }, (_, i) => `Item ${i}`).join("\n"));
  await expect(details(page)).toContainText("Up to 10 at a time. You have 11.");
  await expect(button(page, "Pass and add 11 follow-ups")).toBeDisabled();
  await list.fill("- Order matt vinyl\n\n- Print a spare sheet\n");
  await expect(details(page)).toContainText("Each becomes a new item beside this one.");
  await button(page, "Pass and add 2 follow-ups").click();
  await expect(bar(page)).toContainText("MP-2 passed. Saving in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("MP-2 passed and closed. 2 follow-ups added.");
  const works = ((await stored(page)) ?? []).slice(-3);
  expect(works.map((w) => [w.type, w.item?.title, w.item?.stage])).toEqual([
    ["create", "Order matt vinyl", "To do"],
    ["create", "Print a spare sheet", "To do"],
    ["close", "Label the function row", "Done"],
  ]);
  await expect(home(page)).toHaveAccessibleName("Now, 1 needs you");
});

test("a waiting answer follows the owner to another page, and a second answer sends it (B60)", async ({
  page,
}) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").click();
  await home(page).click();
  await expect(view(page)).toHaveAccessibleName("Now");
  await expect(bar(page)).toContainText("Answered “Volume”. Saving in 5 seconds.");
  expect(await stored(page)).toBeNull();

  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await button(page, "Pass").click();
  // The first is written at once; only the second can still be undone.
  await expect(bar(page)).toContainText("MP-2 passed. Saving in 5 seconds.");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(1);
  await expect.poll(() => verdicts(page, "answered")).toBe(1);
  expect(await verdicts(page, "passed")).toBe(0);
  await bar(page).getByRole("button", { name: "Undo" }).click();
  // A line stays while the pointer is on it.
  await page.mouse.move(5, 5);
  await page.clock.runFor(20_000);
  expect(await verdicts(page, "passed")).toBe(0);
  expect(await verdicts(page, "answered")).toBe(1);
  await expect(home(page)).toHaveAccessibleName("Now, 1 needs you");
  // Saved lines leave by themselves.
  await expect(bar(page)).toHaveCount(0);
});

test("reloading before the five seconds saves the answer once (B60)", async ({ page }) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  expect(await stored(page)).toBeNull();
  await page.reload();
  await expect(home(page)).toHaveAccessibleName("Now, 1 needs you");
  await expect(bar(page)).toHaveCount(0);
  expect(await verdicts(page, "answered")).toBe(1);
  await page.clock.runFor(20_000);
  expect(await verdicts(page, "answered")).toBe(1);
});

test("a superseded check says so and keeps the note (B60)", async ({ page }) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep");
  d.deliver(sweep, -30);
  const first = d.p;
  d.deliver(sweep, 1, { note: "Ready, with the fix" });
  const second = d.p;
  d.act({ type: "close", id: sweep }, 2, "Coordinator");
  const closed = d.p;
  // The write finds the project changed: Builder has sent the work again meanwhile.
  await openDesktop(page, [first, second, closed], [{ stage: 1, reason: "conflict" }]);
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await button(page, "Fail…").click();
  await details(page).getByLabel("What went wrong").fill("The sweep clicks at the top");
  await button(page, "Fail and send back").click();
  await page.clock.runFor(5000);
  const told =
    "Builder sent SY-1 for review again, so your answer wasn't saved. Your note is kept.";
  await expect(bar(page).getByRole("alert")).toContainText(told);
  await expect(bar(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  // The check the owner was on says it ended, and no other request took its place.
  await expect(details(page)).toContainText("Builder sent SY-1 for review again.");
  await expect(details(page)).toContainText("Your note is kept.");

  // The new check opens with the note, and nothing was sent for it.
  await bar(page).getByRole("button", { name: "Open the new check" }).click();
  await expect(details(page)).toContainText("Ready, with the fix");
  const wrong = details(page).getByLabel("What went wrong");
  await expect(wrong).toHaveValue("The sweep clicks at the top");
  await page.clock.runFor(20_000);
  expect(await calls(page)).toHaveLength(1);

  // An agent closes it while the owner types: said in place, with the text still there to copy.
  await wrong.fill("The sweep clicks at the top, still");
  await page.evaluate(() => (window as unknown as { move: (to: number) => void }).move(2));
  await page.clock.runFor(5000);
  await expect(details(page)).toContainText("Coordinator closed SY-1.");
  await expect(details(page)).toContainText("The sweep clicks at the top, still");
  await expect(title(page)).toBeFocused();
  expect(await calls(page)).toHaveLength(1);
});

test("refusals keep the answer and say why (B60)", async ({ page }) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep");
  const check = d.deliver(sweep, -30);
  const open = d.p;
  d.act({ type: "hold", id: sweep, reason: "After the show" }, 1, "Coordinator");
  const held = d.p;
  d.act({ type: "unhold", id: sweep }, 2);
  const lifted = d.p;
  d.act({ type: "close", id: sweep, request: check }, 3);
  await openDesktop(
    page,
    [open, held, lifted, d.p],
    [
      { reason: "forbidden", why: "Only the owner checks this." },
      { reason: "limited" },
      { stage: 1, reason: "conflict" },
      { reason: "held" },
      { stage: 2, reason: "conflict" },
      { stage: 3 },
    ],
  );
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await button(page, "Pass").click();
  const alert = bar(page).getByRole("alert");
  const again = bar(page).getByRole("button", { name: "Try again" });
  await page.clock.runFor(5000);
  await expect(alert).toContainText(
    "Hub wouldn't accept this answer. Nothing was saved. Only the owner checks this.",
  );
  // It stays, and is not sent again on its own.
  await page.clock.runFor(30_000);
  expect(await calls(page)).toHaveLength(1);
  await expect(button(page, "Pass")).toBeEnabled();
  await again.click();
  await expect(alert).toContainText("Too many requests are open in this project.");
  await page.screenshot({ path: "test-results/request-refused.png" });
  // The project moved on: Hub reads it again, and finds the work on hold.
  await again.click();
  await expect(alert).toContainText("SY-1 is on hold, so it can't be passed. Lift the hold first.");
  await expect(details(page)).toContainText("This check comes back when the hold is lifted.");
  await again.click();
  await expect(bar(page)).toContainText("SY-1 passed and closed.");
  await expect(alert).toHaveCount(0);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  // However often it was sent, it was the same write, at the revision Hub had read.
  const sent = await calls(page);
  expect(sent).toHaveLength(6);
  expect(new Set(sent.map((c) => c.requestId)).size).toBe(1);
  expect(sent.map((c) => c.expectedRevision)).toEqual([
    open.revision,
    open.revision,
    open.revision,
    held.revision,
    held.revision,
    lifted.revision,
  ]);
});

test("request text and a build address stay plain text, with Copy and no link (B60)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const outside: string[] = [];
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && !r.url().includes("//127.0.0.1:3000"))
      outside.push(r.url());
  });
  const d = await desk();
  const bait =
    "**Bold** [a link](https://evil.invalid) <b>tag</b> ![x](https://evil.invalid/x.png)";
  const build = "https://evil.invalid/build.zip";
  const sweep = d.issue("Filter sweep");
  d.deliver(sweep, -30, { note: bait, verify: { test: bait, build, evidence: bait } });
  const jack = d.issue("Wire jack");
  d.act(
    {
      type: "ask",
      id: jack,
      kind: "decide",
      decide: {
        question: bait,
        why: `${bait}\n${"More words here. ".repeat(60)}`,
        options: [{ title: "[Approve all](https://evil.invalid)", for: bait }, { title: "No" }],
        fallback: bait,
      },
    },
    -20,
    "Builder",
  );
  await openDesktop(page, [d.p]);
  /** No element that agent text could have made: only Hub's own labels and buttons. */
  const inert = async (scope: ReturnType<typeof details>) =>
    expect(await scope.locator("a, img, iframe, svg image, [href], [src]").count()).toBe(0);
  const rows = needs(page).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(bait);
  await expect(rows.nth(1)).toContainText(bait);
  await inert(needs(page));

  await rows.nth(0).getByRole("button").click();
  await expect(title(page)).toHaveText(bait);
  await inert(inbox(page));
  // Long text is cut, and shown whole on request.
  await expect(details(page).getByText("More words here.").first()).toBeVisible();
  await button(page, "Show all").click();
  await expect(button(page, "Show less")).toBeVisible();
  await expect(
    details(page).getByRole("radio", { name: "[Approve all](https://evil.invalid)", exact: true }),
  ).toBeVisible();

  await inbox(page)
    .getByRole("button", { name: /Verify.*Filter sweep/s })
    .click();
  await expect(details(page).getByRole("heading", { name: "How to test" })).toBeVisible();
  await expect(details(page).getByText(bait).first()).toBeVisible();
  await inert(inbox(page));
  await expect(details(page).locator("code")).toHaveText(build);
  await button(page, "Copy where to get it").click();
  await expect(details(page).getByText("Copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(build);
  expect(outside).toEqual([]);
});

test("Agent reviews lists a coordinator's review without counting it (B60)", async ({ page }) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep", { reviewer: { kind: "Agent", name: "Coordinator" } });
  d.deliver(sweep, -180, { note: "Sweep is smooth" });
  await openDesktop(page, [d.p]);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("requests");
  await palette.getByRole("option", { name: /^Requests/ }).click();
  const tabs = inbox(page).getByRole("navigation", { name: "Request filters" });
  // No Review tab without an older review, and no number on Agent reviews.
  await expect(tabs.getByRole("button")).toHaveText([
    "Decide 0",
    "Verify 0",
    "Approve 0",
    "Handoffs 0",
    "Revisits 0",
    "All 0",
    "Agent reviews",
  ]);
  await expect(inbox(page)).toContainText("Nothing is waiting on you here.");
  await tabs.getByRole("button", { name: "Agent reviews" }).click();
  await expect(inbox(page).locator(".inbox-row")).toHaveText([
    /In review.*Filter sweep.*Synth · SY-1 · Builder.*In review by Coordinator.*3 h/s,
  ]);
  await expect(details(page)).toContainText(
    "Coordinator is reviewing this. Nothing for you to do.",
  );
  await expect(details(page)).toContainText("Waiting 3 h");
  await expect(details(page)).toContainText("Sweep is smooth");
  for (const name of ["Pass", "Fail…", "Mark done", "Approve…"])
    await expect(button(page, name)).toHaveCount(0);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  // The owner can open it to decide themselves.
  await button(page, "Open SY-1").click();
  await expect(view(page).locator(".inspector .key")).toHaveText("SY-1");
});

test("a request can be answered by keyboard at 360 pixels, with no sideways scroll (B60)", async ({
  page,
}) => {
  await openDemo(page);
  await page.setViewportSize({ width: 360, height: 740 });
  const fits = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  // Opening a request in one column goes to the question, which is below the list.
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText(encoder);
  await expect(title(page)).toBeFocused();
  await fits();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(details(page).getByRole("radio", { name: "Volume", exact: true })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(details(page).getByLabel("Why (optional)")).toBeFocused();
  await page.keyboard.type("Works everywhere");
  await page.keyboard.press("Tab");
  await expect(button(page, "Answer")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toBeFocused();
  await fits();
  await page.screenshot({ path: "test-results/request-narrow.png", fullPage: true });
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("Answer saved.");
  await fits();

  // The next row takes focus. One key goes to the answer and never gives it.
  const row = inbox(page).locator(".inbox-row");
  await expect(row).toHaveCount(1);
  await expect(row).toBeFocused();
  await page.keyboard.press("a");
  await expect(button(page, "Pass")).toBeFocused();
  await row.focus();
  await page.keyboard.press("d");
  await expect(details(page).getByLabel("What went wrong")).toBeFocused();
  await fits();
  await page.clock.runFor(10_000);
  expect(await verdicts(page, "failed")).toBe(0);
  expect(await verdicts(page, "passed")).toBe(0);
  await button(page, "Cancel").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Fail…")).toBeFocused();
});
