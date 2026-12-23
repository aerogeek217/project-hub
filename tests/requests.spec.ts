import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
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
async function openDesktop(
  page: Page,
  stages: Project[],
  replies: Reply[] = [],
  pending: unknown[] = [],
) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ stages, replies, pending, prefs }) => {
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
        /** How long the next read of the catalog takes to come back. */
        slow: 0,
        portfolio: {
          list: async () => {
            const read = { version: 2, projects: [stages[stage]] };
            const ms = (window as unknown as { slow: number }).slow;
            Object.assign(window, { slow: 0 });
            if (ms) await new Promise((back) => setTimeout(back, ms));
            return read;
          },
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending } }),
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
    { stages, replies, pending, prefs: defaults() },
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

const amber = "rgb(122, 70, 0)";
/** What is amber without waiting on the owner: nothing should be. */
const strays = (scope: Locator) =>
  scope.evaluate((root) =>
    [...root.querySelectorAll("*")]
      .filter((e) => {
        const s = getComputedStyle(e);
        const tinted = [s.color, s.backgroundColor].some(
          (c) => c === "rgb(122, 70, 0)" || c === "rgb(253, 241, 223)",
        );
        return tinted && !e.closest("[data-tone=wait]");
      })
      .map((e) => e.outerHTML.slice(0, 80)),
  );
/** The page never scrolls sideways. */
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
const openProject = (page: Page, name: string) =>
  page.getByRole("region", { name: "Projects" }).getByRole("button", { name, exact: true }).click();
const allWork = (page: Page) =>
  view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: /^All work/ })
    .click();
const inspector = (page: Page) => view(page).locator(".inspector");
const onItem = (page: Page) =>
  inspector(page).getByRole("region", { name: "Requests on this item" });
const press = (page: Page, name: string) =>
  inspector(page).getByRole("button", { name, exact: true }).click();
const more = async (page: Page, name: string) => {
  await header(page).getByRole("button", { name: "More", exact: true }).click();
  await header(page).getByRole("button", { name, exact: true }).click();
};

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
  // The main action is the only solid one, and the row is one height.
  await expect(button(page, "Answer")).toHaveCSS("background-color", "rgb(21, 87, 71)");
  await expect(button(page, "Dismiss…")).not.toHaveCSS("background-color", "rgb(21, 87, 71)");
  const [answer, dismiss] = await Promise.all(
    ["Answer", "Dismiss…"].map((name) => button(page, name).boundingBox()),
  );
  expect(answer?.height).toBe(dismiss?.height);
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
  await expect(details(page)).toContainText("Closed by Coordinator, not checked by you.");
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
    "Triage 0",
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
  await expect(inbox(page).locator(".inbox-body [data-tone=wait]")).toHaveCount(0);
  expect(await strays(inbox(page))).toEqual([]);
  // The owner can open it to decide themselves: an agent's review keeps Accept and Return.
  await button(page, "Open SY-1").click();
  await expect(view(page).locator(".inspector .key")).toHaveText("SY-1");
  await expect(onItem(page)).toContainText(/Agent review.*Builder · 3 h ago · with Coordinator/s);
  await expect(onItem(page).locator("[data-tone=wait]")).toHaveCount(0);
  for (const name of ["Return for corrections", "Accept as Done"])
    await expect(inspector(page).getByRole("button", { name, exact: true })).toBeVisible();
  await expect(inspector(page).getByRole("button", { name: "Pass", exact: true })).toHaveCount(0);
  // Open leads back to it, on its own tab.
  await onItem(page).getByRole("button", { name: "Open the agent review" }).click();
  await expect(tabs.getByRole("button", { name: "Agent reviews" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(details(page)).toContainText("Coordinator is reviewing this.");
});

test("a request can be answered by keyboard at 360 pixels, with no sideways scroll (B60)", async ({
  page,
}) => {
  await openDemo(page);
  await page.setViewportSize({ width: 360, height: 740 });
  // Opening a request in one column goes to the question, which is below the list.
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText(encoder);
  await expect(title(page)).toBeFocused();
  await fits(page, 360);
  // The keys are for a keyboard: a phone has no room for the line, and no use for it.
  await expect(inbox(page).locator(".inbox-keys")).toBeHidden();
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
  await fits(page, 360);
  await page.screenshot({ path: "test-results/request-narrow.png", fullPage: true });
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("Answer saved.");
  await fits(page, 360);

  // The next row takes focus. One key goes to the answer and never gives it.
  const row = inbox(page).locator(".inbox-row");
  await expect(row).toHaveCount(1);
  await expect(row).toBeFocused();
  await page.keyboard.press("a");
  await expect(button(page, "Pass")).toBeFocused();
  await row.focus();
  await page.keyboard.press("d");
  await expect(details(page).getByLabel("What went wrong")).toBeFocused();
  await fits(page, 360);
  await page.clock.runFor(10_000);
  expect(await verdicts(page, "failed")).toBe(0);
  expect(await verdicts(page, "passed")).toBe(0);
  await button(page, "Cancel").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Fail…")).toBeFocused();
});

test("the inspector passes and fails an open check, and keeps Accept and Return for older reviews (B60)", async ({
  page,
}) => {
  await openDemo(page);
  const label = async () => {
    await openProject(page, "Macro Pad");
    await allWork(page);
    await view(page).locator(".ticket", { hasText: "Label the function row" }).click();
  };
  await label();
  await expect(onItem(page)).toContainText(/Check.*Builder · 45 min ago · waiting on you/s);
  await expect(onItem(page).getByText("waiting on you")).toHaveCSS("color", amber);
  // Only a verdict settles an open check: nothing here closes or returns the work past it.
  for (const name of ["Return for corrections", "Accept as Done"])
    await expect(inspector(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/inspector-check.png", fullPage: true });

  // Pass goes through the same five seconds, with the same Undo.
  await press(page, "Pass");
  await expect(bar(page)).toContainText("MP-2 passed. Saving in 5 seconds.");
  await expect(onItem(page)).toContainText("Your answer is being saved.");
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(inspector(page).getByRole("button", { name: "Pass", exact: true })).toBeVisible();
  await expect(inspector(page).getByRole("heading", { level: 2 })).toBeFocused();
  await page.clock.runFor(10_000);
  expect(await stored(page)).toBeNull();
  await press(page, "Pass");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("MP-2 passed and closed.");
  await expect(onItem(page)).toContainText("you passed it");
  await expect(inspector(page).getByLabel("Move to stage")).toHaveValue("Done");
  expect(await verdicts(page, "passed")).toBe(1);

  // On a fresh demo, Fail sends the work back with a bug, from the same place.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await label();
  await press(page, "Fail…");
  await inspector(page).getByLabel("What went wrong").fill("The spare key has no mark");
  await press(page, "Fail and send back");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("MP-2 is back with Builder, with bug MP-3.");
  await expect(onItem(page)).toContainText("you failed it");
  await expect(inspector(page)).toContainText("Returned for corrections");
  expect(await verdicts(page, "failed")).toBe(1);

  // Work moved into Review by hand has no check, as before B60, so it keeps the older buttons.
  await view(page).getByRole("button", { name: "New item", exact: true }).click();
  await view(page).getByLabel("Item title").fill("Paint the case");
  await view(page).getByRole("combobox", { name: "Stage", exact: true }).selectOption("Review");
  await view(page).getByRole("button", { name: "Save item", exact: true }).click();
  await expect(inspector(page).getByRole("heading", { level: 2 })).toHaveText("Paint the case");
  await expect(onItem(page)).toHaveCount(0);
  await expect(
    inspector(page).getByRole("button", { name: "Return for corrections" }),
  ).toBeVisible();
  await press(page, "Accept as Done");
  await expect(inspector(page).getByLabel("Move to stage")).toHaveValue("Done");
});

test("I'll check this myself is set when filing and switched in the inspector (B60)", async ({
  page,
}) => {
  await openDemo(page);
  await openProject(page, "Macro Pad");
  await allWork(page);
  await view(page).getByRole("button", { name: "New item", exact: true }).click();
  await view(page).getByLabel("Item title").fill("New key map");
  const mark = view(page).getByRole("checkbox", { name: "I'll check this myself", exact: true });
  await expect(mark).toHaveAccessibleDescription("Agents can't close it.");
  await expect(mark).not.toBeChecked();
  await mark.check();
  await page.screenshot({ path: "test-results/new-item-mark.png", fullPage: true });
  await view(page).getByRole("button", { name: "Save item", exact: true }).click();
  // One write files it marked.
  await expect(inspector(page).getByRole("heading", { level: 2 })).toHaveText("New key map");
  await expect(mark).toBeChecked();
  const works = (await stored(page)) ?? [];
  expect(works.at(-1)).toMatchObject({ type: "create", item: { ownerCheck: true } });
  // The panel switches it, and the activity says so in words.
  await mark.uncheck();
  await expect(inspector(page)).toContainText("Your check mark was cleared");
  await mark.check();
  await expect(inspector(page)).toContainText("You'll check this yourself");
  expect((await stored(page))?.map((w) => w.type).slice(-3)).toEqual([
    "create",
    "ownerCheck",
    "ownerCheck",
  ]);
  // An edit has no such box: the panel is where it changes.
  await press(page, "Edit item");
  await expect(mark).toHaveCount(0);
  await view(page).getByRole("button", { name: "Cancel", exact: true }).first().click();

  // Finished work has nothing left to check.
  await inspector(page).getByLabel("Move to stage").selectOption("Done");
  await expect(mark).toHaveCount(0);
});

test("an agent's own task has no mark, and a branch name copies without the clipboard permission (B60)", async ({
  page,
}) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep");
  d.claim(sweep, -10);
  d.task(sweep, "Measure", -9);
  await page.addInitScript(() => {
    // The desktop denies every page the clipboard permission.
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });
    document.addEventListener("copy", (e) => {
      (window as unknown as { copied: string }).copied = (e.target as HTMLTextAreaElement).value;
    });
  });
  await openDesktop(page, [d.p]);
  await openProject(page, "Synth");
  await allWork(page);
  const mark = inspector(page).getByRole("checkbox", { name: "I'll check this myself" });
  await view(page).locator(".ticket", { hasText: "Filter sweep" }).click();
  await expect(mark).toBeVisible();
  await press(page, "Copy branch name");
  await expect(inspector(page)).toContainText("Copied sy-1-filter-sweep");
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
    "sy-1-filter-sweep",
  );
  await expect(
    inspector(page).getByRole("button", { name: "Copy branch name", exact: true }),
  ).toBeFocused();
  await view(page).getByRole("checkbox", { name: "Show agent work" }).check();
  await view(page).locator(".ticket", { hasText: "Measure" }).click();
  await expect(inspector(page)).toContainText("Agent task · Builder");
  await expect(mark).toHaveCount(0);
});

test("Landed says who closed work unchecked, and Show all lists the rest (B60)", async ({
  page,
}) => {
  const d = await desk();
  const small = ["Fix the label", "Fix the typo"].map((name) => d.issue(name));
  for (const [i, id] of small.entries()) {
    d.deliver(id, -200 + i);
    d.act({ type: "close", id }, -190 + i, "Coordinator");
  }
  // Nine of the owner's own, all later, would push those two out of the first eight.
  for (let i = 1; i <= 9; i++) {
    const id = d.issue(`Mine ${i}`);
    const fields = { kind: "Issue" as const, title: `Mine ${i}`, stage: "Done" as const };
    d.act({ type: "edit", id, fields }, -100 + i);
  }
  await openDesktop(page, [d.p]);
  const landed = page.getByRole("region", { name: "Landed this week" });
  const rows = landed.getByRole("listitem");
  await expect(rows).toHaveCount(8);
  await expect(rows.nth(0)).toHaveText(
    /SY-2 Fix the typo.*Synth · Closed by Coordinator, not checked by you · Today/s,
  );
  await expect(rows.nth(1)).toContainText("Closed by Coordinator, not checked by you");
  await expect(rows.nth(2)).toHaveText(/Mine 9.*Synth · Closed by you · Today/s);
  // It is a record, not something that waits.
  await expect(landed.locator("[data-tone=wait]")).toHaveCount(0);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await landed.getByRole("button", { name: "Show all 11" }).click();
  await expect(rows).toHaveCount(11);
  await expect(landed.getByText("not checked by you")).toHaveCount(2);
  await page.screenshot({ path: "test-results/landed-unchecked.png", fullPage: true });
  await landed.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(8);
  // The item keeps the record in its activity.
  await rows.nth(0).getByRole("button").click();
  await expect(inspector(page)).toContainText(/close, not checked by you · Coordinator/);
});

test("the project page and board show a decision in amber, and so does everywhere else (B60)", async ({
  page,
}) => {
  const d = await desk();
  d.decisions();
  await openDesktop(page, [d.p]);
  const words = "Waiting on you · decision";
  /** Every mention in a place, all amber, and never as an ordinary hold. */
  const said = async (scope: Locator, count: number) => {
    const marks = scope.getByText(words);
    await expect(marks).toHaveCount(count);
    for (const mark of await marks.all()) await expect(mark).toHaveCSS("color", amber);
    await expect(scope).not.toContainText("On hold");
  };
  // Now: both are moving, and the one in To do is the project's next, marked.
  await said(view(page).getByRole("region", { name: "Moving" }), 2);
  await said(view(page).getByRole("region", { name: "Projects" }), 1);
  await expect(home(page)).toHaveAccessibleName("Now, 2 need you");

  // The project page: chips, In work and Up next.
  await openProject(page, "Synth");
  await said(view(page).getByRole("region", { name: "Areas" }).locator(".chips"), 2);
  await said(view(page).getByRole("region", { name: "In work" }), 2);
  await said(view(page).getByRole("region", { name: "Up next" }), 1);
  expect(await strays(view(page))).toEqual([]);
  // The area's panel says it in its heading and on each row. A decision is nobody else's.
  await view(page).getByRole("button", { name: "Sound", exact: true }).click();
  const panel = view(page).getByRole("complementary", { name: "Selected" });
  await said(panel, 3);
  await expect(panel.getByRole("img", { name: /Alex/ })).toHaveCount(0);
  // A chip's detail asks the question, and leads to its answer.
  await view(page)
    .getByRole("button", { name: /Wire jack/ })
    .first()
    .click();
  await expect(panel).toContainText("Mono or stereo?");
  await expect(panel.getByRole("button", { name: "Lift hold", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Answer", exact: true })).toHaveCSS(
    "background-color",
    "rgb(21, 87, 71)",
  );
  await page.screenshot({ path: "test-results/decision-project.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 740 });
  await fits(page, 360);
  await page.screenshot({ path: "test-results/decision-project-narrow.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await panel.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(title(page)).toHaveText("Mono or stereo?");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Answer", exact: true })).toBeFocused();

  // The board, and the item's panel there.
  await allWork(page);
  await said(view(page).locator(".columns"), 2);
  await view(page).locator(".ticket", { hasText: "Pick knobs" }).click();
  await expect(inspector(page).locator(".decision-hold")).toContainText("Metal or plastic?");
  await expect(inspector(page)).not.toContainText("On hold");
  await page.screenshot({ path: "test-results/decision-board.png", fullPage: true });
  expect(await strays(view(page))).toEqual([]);

  // All work across projects, the portfolio's cards and table, and the control room.
  await home(page).click();
  await page.getByRole("button", { name: "All work across projects" }).click();
  await said(view(page).locator("tbody"), 2);
  await more(page, "Portfolio");
  await said(page.locator(".card"), 1);
  await page.getByRole("button", { name: "Table view" }).click();
  await said(page.locator(".portfolio-table tbody"), 1);
  await more(page, "Control room");
  const lane = page.getByRole("region", { name: "Agent Builder" });
  await said(lane, 2);
  await expect(lane).toContainText("2 waiting on you");
  await expect(lane.getByRole("button", { name: /Take over/ })).toHaveCount(0);
});

test("control room labels stay whole at 360 pixels (B60)", async ({ page }) => {
  const d = await desk();
  d.decisions();
  await openDesktop(page, [d.p]);
  await page.setViewportSize({ width: 360, height: 740 });
  await more(page, "Control room");
  const room = page.getByRole("region", { name: "Control room" });
  await expect(room).toBeVisible();
  const views = page.getByRole("navigation", { name: "Agent views" });
  await expect(views.getByRole("button")).toHaveCount(5);
  for (const labels of [views.getByRole("button"), room.locator(".control-counts dt")]) {
    // One line each, and none of it past the edge.
    const lines = await labels.evaluateAll((all) =>
      all.map((e) => {
        const text = document.createRange();
        text.selectNodeContents(e);
        const box = e.getBoundingClientRect();
        const tops = new Set([...text.getClientRects()].map((r) => Math.round(r.top)));
        return tops.size === 1 && box.left >= 0 && box.right <= innerWidth;
      }),
    );
    expect(lines.length).toBeGreaterThan(3);
    expect(lines.every(Boolean)).toBe(true);
  }
  await fits(page, 360);
  await page.screenshot({ path: "test-results/control-room-narrow.png", fullPage: true });
});

test("amber marks only what waits on you on the Requests page (B60)", async ({ page }) => {
  const d = await desk();
  d.decisions();
  d.deliver(d.issue("Filter sweep"), -30, { concerns: ["failed-tests"] });
  const pending = [
    {
      id: crypto.randomUUID(),
      agent: "Builder",
      action: "launch · run",
      message: "Run this file check once?",
      detail: "npm test",
      projectId: null,
      project: null,
      created: at.getTime() - 60_000,
      expires: at.getTime() + 9 * 60_000,
      confirming: false,
    },
  ];
  await openDesktop(page, [d.p], [], pending);
  await expect(home(page)).toHaveAccessibleName("Now, 4 need you");
  await needs(page)
    .getByRole("button", { name: /Mono or stereo/ })
    .click();
  for (const name of [/Mono or stereo/, /Filter sweep/, /Run this file check/]) {
    await inbox(page).locator(".inbox-row", { hasText: name }).click();
    expect(await strays(inbox(page))).toEqual([]);
  }
  await inbox(page).locator(".inbox-row", { hasText: "Filter sweep" }).click();
  await expect(details(page)).toContainText("Builder reported failed tests.");
  await button(page, "Pass").click();
  expect(await strays(page.locator("body"))).toEqual([]);
});

/* Found by the review of step 4 (B60). */

test("a form opened before an answer was saved can't undo it, and keeps what was typed (B60)", async ({
  page,
}) => {
  await openDemo(page);
  const last = async (type: string) => ((await stored(page)) ?? []).filter((w) => w.type === type);
  const pass = async () => {
    await home(page).click();
    await needs(page)
      .getByRole("button", { name: /Verify/ })
      .click();
    await button(page, "Pass").click();
    await expect(bar(page)).toContainText("MP-2 passed. Saving in 5 seconds.");
  };
  // An item: its form still says Review when the Pass closes it.
  await pass();
  await details(page).getByRole("button", { name: "Open MP-2" }).click();
  await press(page, "Edit item");
  const name = view(page).getByLabel("Item title");
  await name.fill("Label the top row");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("MP-2 passed and closed.");
  await view(page).getByRole("button", { name: "Save item", exact: true }).click();
  await expect(view(page).getByRole("alert")).toContainText("The project changed.");
  await expect(name).toHaveValue("Label the top row");
  expect(await last("edit")).toEqual([]);
  await view(page).getByRole("button", { name: "Reload work" }).click();
  await expect(inspector(page).getByLabel("Move to stage")).toHaveValue("Done");
  // Opened again, it saves.
  await press(page, "Edit item");
  await name.fill("Label the top row");
  await view(page).getByRole("button", { name: "Save item", exact: true }).click();
  await expect(inspector(page).getByRole("heading", { level: 2 })).toHaveText("Label the top row");
  expect((await last("edit")).map((w) => w.item?.stage)).toEqual(["Done"]);

  // The project's own details, on a fresh demo.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await pass();
  await home(page).click();
  await openProject(page, "Macro Pad");
  await view(page).getByRole("link", { name: "Details and locations" }).click();
  await view(page).getByRole("button", { name: "Edit project" }).click();
  const editor = page.getByRole("dialog", { name: "Edit project" });
  await editor.getByLabel("Next action").fill("Order the vinyl");
  await page.clock.runFor(5000);
  expect(await verdicts(page, "passed")).toBe(1);
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(editor.getByRole("alert")).toContainText("This project has changed.");
  await expect(editor.getByLabel("Next action")).toHaveValue("Order the vinyl");
});

test("a document's form keeps its document when an answer adds another (B60)", async ({ page }) => {
  await openDemo(page);
  await openProject(page, "Macro Pad");
  const docs = view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: /^Docs/ });
  await docs.click();
  await view(page).getByRole("button", { name: "New document" }).click();
  await view(page).getByLabel("Document title").fill("Key map");
  await view(page).getByLabel("Document body").fill("Three rows");
  await view(page).getByRole("button", { name: "Save document" }).click();
  await expect(view(page).getByRole("heading", { name: "Key map" })).toBeVisible();

  await home(page).click();
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").click();
  await home(page).click();
  await openProject(page, "Macro Pad");
  await docs.click();
  await view(page).getByRole("button", { name: "Edit document" }).click();
  const body = view(page).getByLabel("Document body");
  await body.fill("Four rows");
  // The answer writes a Decision document, which is then the first in the list.
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("Answer saved.");
  await expect(view(page).getByLabel("Document title")).toHaveValue("Key map");
  await view(page).getByRole("button", { name: "Save document" }).click();
  await expect(view(page).getByRole("alert")).toContainText("The project changed.");
  await expect(body).toHaveValue("Four rows");
  // The two are the first save and the answer's own document: the edit wrote nothing.
  expect(((await stored(page)) ?? []).filter((w) => w.type === "document")).toHaveLength(2);
});

test("a refused answer is not sent again once the owner chose another, and lines tell apart (B60)", async ({
  page,
}) => {
  const d = await desk();
  const jack = d.issue("Wire jack");
  d.ask(jack, "Mono or stereo jack?", -20);
  const check = d.deliver(d.issue("Filter sweep"), -10);
  const open = d.p;
  await openDesktop(
    page,
    [open],
    [{ reason: "limited" }, { reason: "limited" }, { reason: "limited" }, { reason: "limited" }],
  );
  await needs(page)
    .getByRole("button", { name: /Mono or stereo/ })
    .click();
  const alert = bar(page).getByRole("alert");
  const again = bar(page).getByRole("button", { name: "Try again" });
  await details(page).getByRole("radio", { name: "Yes", exact: true }).check();
  await button(page, "Answer").click();
  await page.clock.runFor(5000);
  await expect(alert).toContainText("SY-1 · “Yes” to “Mono or stereo jack?”");
  // Try again goes while the answer is on its way, so focus has somewhere to be.
  await again.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await calls(page)).length).toBe(2);
  await expect(alert).toContainText("Too many requests are open in this project.");
  await expect(inbox(page).locator('.inbox-row[aria-current="true"]')).toBeFocused();

  await details(page).getByRole("radio", { name: "No", exact: true }).check();
  await expect(again).toHaveCount(0);
  await expect(alert).toContainText("“Yes” to “Mono or stereo jack?”");
  await expect(alert).toContainText("It has changed since, so answer again.");
  await button(page, "Answer").click();
  await page.clock.runFor(5000);
  await expect(alert).toContainText("“No” to “Mono or stereo jack?”");
  await expect(again).toHaveCount(1);
  const sent = (await calls(page)) as unknown as { action: { choice?: number } }[];
  expect(sent.map((c) => c.action.choice)).toEqual([0, 0, 1]);

  // A second refusal with the same reason says which answer it holds.
  await inbox(page).locator(".inbox-row", { hasText: "Filter sweep" }).click();
  await button(page, "Pass").click();
  await page.clock.runFor(5000);
  await expect(alert.locator(".answer")).toHaveCount(2);
  await expect(alert.locator(".answer").nth(1)).toContainText("SY-2 · Pass");
  expect((await calls(page)).length).toBe(4);
  expect(check).toBeTruthy();

  // However many there are, the page scrolls clear of them.
  await page.setViewportSize({ width: 360, height: 740 });
  const room = () =>
    page.evaluate(() => {
      const main = document.querySelector("main");
      const height = document.querySelector<HTMLElement>(".answers")?.offsetHeight ?? 0;
      return main ? Number.parseFloat(getComputedStyle(main).paddingBottom) - height : -1;
    });
  await expect.poll(room).toBeGreaterThan(14);
  await fits(page, 360);
  await page.screenshot({ path: "test-results/request-refused-narrow.png" });
});

test("a held key can't undo the answer it gave, and the bar is announced (B60)", async ({
  page,
}) => {
  await openDemo(page);
  // The region is there before it has anything to say, and is no place to go to.
  const region = page.locator(".answers [role=status]");
  await expect(region).toHaveCount(1);
  await expect(region).toBeEmpty();
  await expect(bar(page)).toHaveCount(0);
  await region.evaluate((e) => Object.assign(e, { same: true }));
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").focus();
  await page.keyboard.down("Enter");
  const undo = bar(page).getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await expect(undo).toHaveAccessibleDescription("Answered “Volume”. Saving in 5 seconds.");
  // Down again without coming up is the key repeating.
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await expect(undo).toBeFocused();
  await page.keyboard.up("Enter");
  // A press of its own undoes.
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  expect(await region.evaluate((e) => (e as unknown as { same?: boolean }).same)).toBe(true);
  await page.clock.runFor(10_000);
  expect(await stored(page)).toBeNull();
});

test("a check shows the bugs it can't close, and Enter on a box doesn't pass (B60)", async ({
  page,
}) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep");
  const bugs = ["Clicks at the top", "Too quiet"].map((title, i) => {
    const bug = { id: crypto.randomUUID(), title };
    const request = d.deliver(sweep, -60 + i * 10);
    d.act({ type: "return", id: sweep, request, note: title, bug }, -55 + i * 10);
    return bug.id;
  });
  d.deliver(sweep, -30, { concerns: ["failed-tests"] });
  d.act({ type: "hold", id: bugs[1] as string, reason: "Later" }, -20);
  await openDesktop(page, [d.p], [{ reason: "limited" }]);
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  const list = details(page).getByRole("group", { name: "Bugs from your last check" });
  await expect(list).toContainText("SY-3 Too quiet · On hold, stays open");
  const box = list.getByRole("checkbox");
  await expect(box).toHaveCount(1);
  await expect(box).toHaveAccessibleName("Close SY-2 too · Clicks at the top");
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(box).toBeChecked();
  await page.screenshot({ path: "test-results/request-bugs.png", fullPage: true });

  // Unticking it after a refusal changes the answer, so the old one is not offered.
  await button(page, "Pass").click();
  await page.clock.runFor(5000);
  const again = bar(page).getByRole("button", { name: "Try again" });
  await expect(again).toHaveCount(1);
  await box.uncheck();
  await expect(again).toHaveCount(0);
  expect(await calls(page)).toHaveLength(1);

  // The item's own panel gives the reason it came to the owner, above the same buttons.
  await details(page).getByRole("button", { name: "Open SY-1" }).click();
  const words = onItem(page).getByText("Builder reported failed tests.");
  await expect(words).toBeVisible();
  const [above, below] = await Promise.all([
    words.boundingBox(),
    onItem(page).getByRole("button", { name: "Pass", exact: true }).boundingBox(),
  ]);
  expect((above?.y ?? 0) < (below?.y ?? 0)).toBe(true);
});

test("a late read of the catalog can't reopen an answered check (B60)", async ({ page }) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep");
  const check = d.deliver(sweep, -30);
  const open = d.p;
  d.act({ type: "close", id: sweep, request: check }, 1);
  await openDesktop(page, [open, d.p], [{ stage: 1 }]);
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await button(page, "Pass").click();
  // All work reads the catalog as it opens. This read starts before the Pass is
  // written and comes back after it.
  await home(page).click();
  await page.evaluate(() => Object.assign(window, { slow: 6000 }));
  await view(page).getByRole("button", { name: "All work across projects" }).click();
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("SY-1 passed and closed.");
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await page.clock.runFor(2000);
  await expect(home(page)).toHaveAccessibleName("Now, 0 need you");
  await expect(view(page).getByRole("row", { name: /Filter sweep/ })).toContainText("Done");
});

test("long and blank agent text leaves the answer in reach, and an unseen title gets a name (B60)", async ({
  page,
}) => {
  const d = await desk();
  const jack = d.issue("\u05d7\u05d9\u05d1\u05d5\u05e8 3");
  const decide = {
    question: "Red or blue?",
    why: `Read this first.${"\n".repeat(40)}Then choose.`,
    options: [{ title: "Red" }, { title: "\u3164\u2800" }],
    fallback: "Red",
  };
  d.act({ type: "ask", id: jack, kind: "decide", decide }, -5, "Builder");
  await openDesktop(page, [d.p]);
  await needs(page)
    .getByRole("button", { name: /Red or blue/ })
    .click();
  await expect(details(page).getByRole("radio", { name: "Option 2", exact: true })).toBeVisible();
  await expect(details(page)).toContainText("Then choose.");
  await expect(button(page, "Answer")).toBeInViewport();
  // A name that runs right to left stands apart from the facts beside it.
  await expect(details(page).locator(".req-meta bdi bdi")).toHaveText(
    "\u05d7\u05d9\u05d1\u05d5\u05e8 3",
  );
  await page.screenshot({ path: "test-results/request-blank-lines.png", fullPage: true });
  await button(page, "Show all").click();
  await expect(button(page, "Answer")).not.toBeInViewport();
  await button(page, "Show less").click();
  await expect(button(page, "Answer")).toBeInViewport();
});

test("a follow-up too long for a title is said, not cut (B60)", async ({ page }) => {
  await openDemo(page);
  await needs(page)
    .getByRole("button", { name: /Verify/ })
    .click();
  await button(page, "Pass with follow-ups…").click();
  const list = details(page).getByLabel("Follow-ups, one per line");
  await list.fill(`Order matt vinyl\nPrint ${"a spare sheet and ".repeat(12)}`);
  await expect(details(page)).toContainText(
    "Up to 160 characters each. “Print a spare sheet and a spare sheet an…” has 221.",
  );
  await expect(button(page, "Pass and add 2 follow-ups")).toBeDisabled();
  await list.fill("Order matt vinyl\nPrint a spare sheet");
  await expect(details(page)).toContainText("Each becomes a new item beside this one.");
  await expect(button(page, "Pass and add 2 follow-ups")).toBeEnabled();
});
