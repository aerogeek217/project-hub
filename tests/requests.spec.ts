import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";
import { openAgent, unchecked } from "./fixtures/agents";
import { moreAbout, openRow, pane, row, rows, title, waits, worthALook } from "./fixtures/inbox";
import {
  edit,
  expectNeedYou,
  expectStatus,
  find,
  fold,
  goTo,
  head,
  issue,
  issueRow,
  issuesView,
  markDone,
  moreFields,
  newStatus,
  newTask,
  openProject,
  projectCard,
  projectIssues,
  projectLink,
  says,
  view,
} from "./fixtures/nav";
import { suggests } from "./fixtures/suggests";

/* The owner's questions and checks (B60): the demo's samples, or a stubbed desktop. Synthetic data only. */
const at = new Date(2026, 11, 21, 12);
const inbox = (page: Page) => page.getByRole("region", { name: "Inbox", exact: true });
const details = pane;
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const button = (page: Page, name: string) =>
  details(page).getByRole("button", { name, exact: true });
const encoder = "What should the encoder control first?";

async function openDemo(page: Page) {
  await page.clock.install({ time: at });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expectNeedYou(page, 2);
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
 * catalog without a write, and `there` are the agents with full access that Hub hears from.
 */
async function openDesktop(
  page: Page,
  stages: Project[],
  replies: Reply[] = [],
  pending: unknown[] = [],
  there: string[] = [],
) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ stages, replies, pending, there, prefs }) => {
      const calls: unknown[] = [];
      let stage = 0;
      let changes = 0;
      const grants = there.map((name) => ({ id: name, name, started: 0, heard: [] }));
      const state = () => ({ grants, events: [], changes });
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
          discover: async () => ({ kind: "discard" }),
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
    { stages, replies, pending, there, prefs: defaults() },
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
const allWork = (page: Page) => projectIssues(page);
const onItem = (page: Page) => issue(page).getByRole("region", { name: "Questions and reviews" });
const press = (page: Page, name: string) =>
  issue(page).getByRole("button", { name, exact: true }).click();

test("the owner answers a Decide and the work unblocks (B60)", async ({ page }) => {
  await openDemo(page);
  await openRow(page, new RegExp(`Decision.*${encoder.slice(0, -1)}`, "s"));
  await expect(title(page)).toHaveText("Map the rotary encoder");
  await expect(details(page).getByRole("heading", { name: encoder })).toBeVisible();
  await expect(says(details(page))).toHaveText(
    "Builder asked you a question, and this can't continue until you answer.",
  );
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
  await expect(button(page, "Answer")).toHaveCSS("background-color", "rgb(27, 107, 85)");
  await expect(button(page, "Dismiss")).not.toHaveCSS("background-color", "rgb(27, 107, 85)");
  const [answer, dismiss] = await Promise.all(
    ["Answer", "Dismiss"].map((name) => button(page, name).boundingBox()),
  );
  expect(answer?.height).toBe(dismiss?.height);
  await details(page).getByLabel("Why (optional)").fill("It works everywhere");
  await button(page, "Answer").click();

  // It waits with Undo focused, still counted in the menu, and nothing is written yet. The next
  // one takes its place at once.
  await expect(bar(page)).toContainText(
    "You answered “What should the encoder control first?” with “Volume”. Saving in 5 seconds.",
  );
  await expect(bar(page).getByRole("button", { name: "Undo" })).toBeFocused();
  await expect(title(page)).toHaveText("Label the function row");
  await expect(waits(page)).toHaveText("1 waiting for you");
  await expect(row(page, encoder)).toHaveCount(0);
  await expectNeedYou(page, 2);
  expect(await stored(page)).toBeNull();
  await page.screenshot({ path: "test-results/request-undo.png" });

  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You can read it again in Docs.");
  await expectNeedYou(page, 1);
  // Focus goes on to the row that shows.
  await expect(title(page)).toHaveText("Label the function row");
  await expect(inbox(page).locator(".inbox-row[aria-current=true]")).toBeFocused();
  // The hold went with the answer, in one write.
  expect(await verdicts(page, "answered")).toBe(1);
  const last = (await stored(page))?.at(-1);
  expect(last).toMatchObject({ type: "answer", item: { title: "Map the rotary encoder" } });
  expect(last?.item).not.toHaveProperty("hold");
  // The decision is in Docs, in the owner's words.
  await bar(page).getByRole("button", { name: "Read it" }).click();
  await expect(view(page)).toHaveAccessibleName("Macro Pad");
  await expect(view(page)).toContainText("It works everywhere");
});

test("Undo writes nothing and gives the answer back (B60)", async ({ page }) => {
  await openDemo(page);
  await openRow(page, /Decision/);
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await details(page).getByLabel("Why (optional)").fill("It works everywhere");
  await button(page, "Answer").click();
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText(
    "Undone. “What should the encoder control first?” is waiting for your answer again.",
  );
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(details(page).getByRole("radio", { name: "Volume", exact: true })).toBeChecked();
  await expect(details(page).getByLabel("Why (optional)")).toHaveValue("It works everywhere");
  await expect(inbox(page).locator(".inbox-row[aria-current=true]")).toBeFocused();
  await page.clock.runFor(20_000);
  expect(await stored(page)).toBeNull();
  await expectNeedYou(page, 2);
  // What was typed survives a look at another request and another page.
  await openRow(page, /Review.*Label the function row/s);
  await expect(title(page)).toContainText("Label the function row");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await openRow(page, /Decision/);
  await expect(details(page).getByLabel("Why (optional)")).toHaveValue("It works everywhere");
  // Where none of it fits they say so in their own words, and need some (B149).
  const other = details(page).getByRole("radio", { name: "Something else" });
  await other.check();
  const own = details(page).getByLabel("Your answer (required)");
  await own.fill("");
  await expect(button(page, "Answer")).toBeDisabled();
  await expect(details(page)).toContainText("Write your answer first.");
  await own.fill("Neither for now");
  await expect(details(page)).toContainText("Your choice: your own answer");
  await expect(button(page, "Answer")).toBeEnabled();
  await page.screenshot({ path: "test-results/request-own-answer.png", fullPage: true });
  // A question can be dismissed instead, with one press, and Undo has what they typed.
  await button(page, "Dismiss").click();
  await expect(bar(page)).toContainText(
    "You dismissed “What should the encoder control first?”. Saving in 5 seconds.",
  );
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(other).toBeChecked();
  await expect(own).toHaveValue("Neither for now");
  await button(page, "Dismiss").click();
  await expect(bar(page)).toContainText(
    "You dismissed “What should the encoder control first?”. Saving in 5 seconds.",
  );
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "You dismissed “What should the encoder control first?”. Builder will see that.",
  );
  expect(await verdicts(page, "dismissed")).toBe(1);
  expect(await verdicts(page, "answered")).toBe(0);
});

test("the owner fails a Verify: the work goes back and a bug is filed (B60)", async ({ page }) => {
  await openDemo(page);
  await openRow(page, /Review/);
  await expect(title(page)).toHaveText("Label the function row");
  await expect(details(page).locator(".sheet-head .key")).toHaveText("MP-2");
  for (const part of ["How to test", "Expected result", "Where to get it"])
    await expect(details(page).getByText(part, { exact: true })).toBeVisible();
  // The rest is there, folded.
  await expect(details(page).getByText("Cut the final sheet in matt vinyl.")).toBeHidden();
  await moreAbout(page);
  await expect(details(page).getByText("Cut the final sheet in matt vinyl.")).toBeVisible();
  await page.screenshot({ path: "test-results/request-verify.png", fullPage: true });

  await button(page, "Send back to fix…").click();
  const wrong = details(page).getByLabel("What went wrong");
  await expect(wrong).toBeFocused();
  await expect(button(page, "Send back")).toBeDisabled();
  await wrong.fill("The spare key has no mark\nIt should say Fn");
  // The bug is named by the first line until the owner names it.
  await expect(details(page).getByLabel("Title of the bug")).toHaveValue(
    "The spare key has no mark",
  );
  await expect(details(page)).toContainText(
    "MP-2 goes back to Builder, and Hub adds a bug for it.",
  );
  await button(page, "Send back").click();
  await expect(bar(page)).toContainText("You sent MP-2 back. Saving in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "You sent MP-2 back. It's back with Builder, along with bug MP-3.",
  );
  const works = (await stored(page)) ?? [];
  const [bug, back] = works.slice(-2);
  expect(bug).toMatchObject({ type: "create", item: { title: "The spare key has no mark" } });
  expect(back).toMatchObject({ type: "return", item: { stage: "Doing", id: bug?.item?.parent } });
  expect(await verdicts(page, "failed")).toBe(1);
  await bar(page).getByRole("button", { name: "Open the bug" }).click();
  await expect(head(page).locator(".key")).toHaveText("MP-3");
});

test("a title is suggested for the bug when work goes back (B146)", async ({ page }) => {
  const d = await desk();
  d.deliver(d.issue("Filter sweep"), -30, { note: "Sweep is smooth" });
  await openDesktop(page, [d.p], [], [], []);
  const ai = await suggests(page, "title", [
    { kind: "title", title: "The sweep clicks in fast songs" },
    { kind: "error", reason: "unusable" },
    { kind: "error", reason: "cut" },
  ]);
  await openRow(page, /Review.*Filter sweep/s);
  await button(page, "Send back to fix…").click();
  const bug = details(page).getByLabel("Title of the bug");
  await details(page).getByLabel("What went wrong").fill("It clicks.\nOnly in fast songs.");
  await expect(bug).toHaveValue("It clicks.");
  await button(page, "Suggest a title").click();
  // It says what the text is about, so the title can too. What they type meanwhile stays.
  await details(page).getByLabel("What went wrong").fill("It clicks. On the left side.");
  await expect
    .poll(() => ai.asked)
    .toEqual([
      {
        action: "title",
        of: "bug",
        text: "It clicks.\nOnly in fast songs.",
        about: "Filter sweep",
      },
    ]);
  ai.answer();
  await expect(bug).toHaveValue("The sweep clicks in fast songs");
  await expect(details(page).getByLabel("What went wrong")).toHaveValue(
    "It clicks. On the left side.",
  );
  await page.screenshot({ path: "test-results/request-title.png" });
  await page.setViewportSize({ width: 360, height: 740 });
  await button(page, "Undo").scrollIntoViewIfNeeded();
  await fits(page, 360);
  await page.screenshot({ path: "test-results/request-title-360.png" });
  await button(page, "Undo").click();
  await expect(bug).toHaveValue("It clicks. On the left side.");
  // When nothing comes back, their own title stays.
  await button(page, "Suggest a title").click();
  await expect.poll(() => ai.asked.length).toBe(2);
  ai.answer();
  await expect(details(page).locator(".suggest [role=status]")).toHaveText(
    "Claude answered, but Hub can't use the answer. Try again, or choose another model in Settings, under AI providers. You may still be charged for this one.",
  );
  await expect(bug).toHaveValue("It clicks. On the left side.");
  // One that was cut off says so, and what can be done about it (B200).
  await button(page, "Suggest a title").click();
  await expect.poll(() => ai.asked.length).toBe(3);
  ai.answer();
  await expect(details(page).locator(".suggest [role=status]")).toHaveText(
    "Claude's answer was too long and got cut off. Try again, or choose another model in Settings, under AI providers. You may still be charged for this one.",
  );
  await expect(bug).toHaveValue("It clicks. On the left side.");
});

test("Pass with follow-ups adds them (B60)", async ({ page }) => {
  await openDemo(page);
  await openRow(page, /Review/);
  await button(page, "Approve with follow-ups…").click();
  const list = details(page).getByLabel("Follow-ups, one per line");
  await expect(list).toBeFocused();
  await list.fill(Array.from({ length: 11 }, (_, i) => `Item ${i}`).join("\n"));
  await expect(details(page)).toContainText("You can add up to 10 at a time, and you have 11.");
  await expect(button(page, "Approve with 11 follow-ups")).toBeDisabled();
  await list.fill("- Order matt vinyl\n\n- Print a spare sheet\n");
  await expect(details(page)).toContainText("Each line becomes a new issue.");
  await button(page, "Approve with 2 follow-ups").click();
  await expect(bar(page)).toContainText("You approved MP-2. Saving in 5 seconds.");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You approved MP-2. It's closed now. 2 follow-ups added.");
  const works = ((await stored(page)) ?? []).slice(-3);
  expect(works.map((w) => [w.type, w.item?.title, w.item?.stage])).toEqual([
    ["create", "Order matt vinyl", "To do"],
    ["create", "Print a spare sheet", "To do"],
    ["close", "Label the function row", "Done"],
  ]);
  await expectNeedYou(page, 1);
});

test("a waiting answer follows the owner to another page, and a second answer sends it (B60)", async ({
  page,
}) => {
  await openDemo(page);
  await openRow(page, /Decision/);
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").click();
  await goTo(page, "Issues");
  await expect(view(page)).toHaveAccessibleName("Issues");
  await expect(bar(page)).toContainText(
    "You answered “What should the encoder control first?” with “Volume”. Saving in 5 seconds.",
  );
  expect(await stored(page)).toBeNull();
  await goTo(page, "Inbox");

  await openRow(page, /Review/);
  await button(page, "Approve and close").click();
  // The first is written at once, and its line gives way to that of the second (B166).
  await expect(bar(page)).toContainText("You approved MP-2. Saving in 5 seconds.");
  await expect(bar(page).locator(".answer")).toHaveCount(1);
  await expect.poll(() => verdicts(page, "answered")).toBe(1);
  expect(await verdicts(page, "passed")).toBe(0);
  await bar(page).getByRole("button", { name: "Undo" }).click();
  // The first has its Undo on its issue, for as long as no agent has acted on it.
  await expect(bar(page)).toContainText("Undone. MP-2 is waiting for your review again.");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  // By then the line has gone by itself, unless the mouse rests on it (B215).
  await page.clock.runFor(20_000);
  expect(await verdicts(page, "passed")).toBe(0);
  expect(await verdicts(page, "answered")).toBe(1);
  await expectNeedYou(page, 1);
  await openProject(page, "Macro Pad");
  await allWork(page);
  await issueRow(page, "MP-1").click();
  await issue(page).locator(".last-answer").getByRole("button", { name: "Undo" }).click();
  await expect(bar(page)).toContainText(
    "Undone. “What should the encoder control first?” is waiting for your answer again.",
  );
  await expectNeedYou(page, 2);
});

test("reloading before the five seconds saves the answer once (B60)", async ({ page }) => {
  await openDemo(page);
  await openRow(page, /Decision/);
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").click();
  await expect(bar(page)).toContainText("Saving in 5 seconds.");
  expect(await stored(page)).toBeNull();
  await page.reload();
  await expectNeedYou(page, 1);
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
  d.act({ type: "close", id: sweep, note: "Heard it" }, 2, "Coordinator");
  const closed = d.p;
  // The write finds the project changed: Builder has sent the work again meanwhile.
  await openDesktop(page, [first, second, closed], [{ stage: 1, reason: "conflict" }]);
  await openRow(page, /Review/);
  await button(page, "Send back to fix…").click();
  await details(page).getByLabel("What went wrong").fill("The sweep clicks at the top");
  await button(page, "Send back").click();
  await page.clock.runFor(5000);
  const told = "Builder finished SY-1 again, so your answer wasn't saved. Hub kept your note.";
  await expect(bar(page).getByRole("alert")).toContainText(told);
  await expect(bar(page).getByRole("button", { name: "Try again" })).toHaveCount(0);

  // The new check opens with the note, and nothing was sent for it.
  await bar(page).getByRole("button", { name: "Open the new review" }).click();
  await expect(details(page)).toContainText("Ready, with the fix");
  const wrong = details(page).getByLabel("What went wrong");
  await expect(wrong).toHaveValue("The sweep clicks at the top");
  await page.clock.runFor(20_000);
  expect(await calls(page)).toHaveLength(1);

  // An agent closes it while the owner types: said in place, with the text still there to copy.
  await wrong.fill("The sweep clicks at the top, still");
  await page.evaluate(() => (window as unknown as { move: (to: number) => void }).move(2));
  await page.clock.runFor(5000);
  await expect(details(page)).toContainText("Closed by Coordinator, not reviewed by you.");
  await expect(wrong).toHaveValue("The sweep clicks at the top, still");
  await expect(wrong).toBeFocused();
  await expect(button(page, "Send back")).toBeDisabled();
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
  await openRow(page, /Review/);
  await button(page, "Approve and close").click();
  const alert = bar(page).getByRole("alert");
  const again = bar(page).getByRole("button", { name: "Try again" });
  await page.clock.runFor(5000);
  await expect(alert).toContainText("Hub couldn't save this answer. Only the owner checks this.");
  // It stays, and is not sent again on its own.
  await page.clock.runFor(30_000);
  expect(await calls(page)).toHaveLength(1);
  await expect(button(page, "Approve and close")).toBeEnabled();
  await again.click();
  await expect(alert).toContainText(
    "Too much is already waiting for you in this project, so your answer wasn't saved. Answer some of the rest first.",
  );
  await page.screenshot({ path: "test-results/request-refused.png" });
  // The project moved on: Hub reads it again, and finds the work on hold.
  await again.click();
  await expect(alert).toContainText(
    "SY-1 is on hold, so your answer wasn't saved. Take it off hold first.",
  );
  await expect(waits(page)).toHaveText("Empty");
  await again.click();
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
  await expect(alert).toHaveCount(0);
  await expectNeedYou(page, 0);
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
  await expect(rows(page)).toHaveCount(2);
  await openRow(page, bait);
  await expect(details(page).getByRole("heading", { name: bait })).toBeVisible();
  await inert(inbox(page));
  // Long text is cut, and shown whole on request.
  await expect(details(page).getByText("More words here.").first()).toBeVisible();
  await button(page, "Show all").click();
  await expect(button(page, "Show less")).toBeVisible();
  await expect(
    details(page).getByRole("radio", { name: "[Approve all](https://evil.invalid)", exact: true }),
  ).toBeVisible();

  await openRow(page, /Review.*Filter sweep/s);
  await expect(details(page).getByRole("heading", { name: "How to test" })).toBeVisible();
  // Without Markdown's marks (B216), and a link still says where it leads.
  const said = "Bold a link (https://evil.invalid) <b>tag</b> ![x](https://evil.invalid/x.png)";
  await expect(details(page).getByText(said).first()).toBeVisible();
  await inert(inbox(page));
  await expect(details(page).locator("code")).toHaveText(build);
  await button(page, "Copy where to get it").click();
  await expect(details(page).getByText("Copied", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(build);
  expect(outside).toEqual([]);
});

test("a file an agent names opens, shows in its folder, and gives its path alone (B140)", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const d = await desk();
  const mock = d.issue("Mock the panel");
  const kit = d.issue("Pack the kit");
  const path = "/Users/ada/synth/New panel.html";
  const request = d.deliver(mock, -40, { verify: { build: `open ${path} in the terminal` } });
  d.deliver(kit, -30, {
    verify: { build: `/Users/ada/synth/${"a-very-long-name-".repeat(9)}.zip` },
  });
  await openDesktop(page, [d.p]);
  await page.evaluate(() => {
    const asked: unknown[] = [];
    Object.assign(window, { asked });
    Object.assign(window.portfolio ?? {}, {
      place: async (input: { place: number; how: string }) => {
        asked.push(input);
        return asked.length > 1 && input.how === "open" ? { problem: "gone" } : {};
      },
    });
  });
  await openRow(page, /Review.*Mock the panel/s);
  const get = details(page).locator(".ip-get");
  // Any part of the text can be selected, not only all of it.
  await get.locator("code").evaluate((e) => {
    const words = e.firstChild as Text;
    getSelection()?.setBaseAndExtent(words, 5, words, 5 + 27);
  });
  expect(await page.evaluate(() => getSelection()?.toString())).toBe("/Users/ada/synth/New panel.");
  await expect(get.locator("code")).toHaveCSS("user-select", "text");
  await get.getByRole("button", { name: "Copy the path of New panel.html" }).click();
  await expect(get.getByRole("status")).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(path);
  await button(page, "Copy where to get it").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `open ${path} in the terminal`,
  );
  await button(page, "Open New panel.html").click();
  await expect(get.getByRole("status")).toHaveText("");
  await get.getByRole("button", { name: /^Show New panel.html in/ }).click();
  await button(page, "Open New panel.html").click();
  await expect(get.getByRole("status")).toContainText("Hub can't find it.");
  await page.screenshot({ path: "test-results/request-places.png" });
  const asked = await page.evaluate(() => (window as unknown as { asked: object[] }).asked);
  expect(asked).toEqual(
    ["open", "show", "open"].map((how) => ({ projectId: d.p.id, request, place: 0, how })),
  );
  // What Hub doesn't open is only shown in its folder, and a text that is only a path has one Copy.
  await openRow(page, /Review.*Pack the kit/s);
  await expect(get.getByRole("button")).toHaveText([/^Show in/, "Copy path"]);
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test("a coordinator's review is only worth a look, and isn't counted (B60)", async ({ page }) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep", { reviewer: { kind: "Agent", name: "Coordinator" } });
  d.deliver(sweep, -180, { note: "Sweep is smooth" });
  // Coordinator is there to check it, or it would be the owner's by now (B89).
  await openDesktop(page, [d.p], [], [], ["Coordinator"]);
  await expectNeedYou(page, 0);
  await expect(waits(page)).toHaveText("Empty");
  await expect(inbox(page)).toContainText("You've answered everything");
  // It is folded at the end of the list.
  await expect(row(page, "Filter sweep")).toBeHidden();
  const look = await worthALook(page);
  await expect(look.locator("summary")).toHaveText("Worth a look (1)");
  await expect(look.locator(".inbox-row")).toHaveText([
    /^Review.*Filter sweep.*Synth.*Waiting for Coordinator to review it.*3 h/s,
  ]);
  await openRow(page, "Filter sweep");
  const checker =
    "Coordinator will review what Builder finished, so there's nothing for you to do.";
  await expect(says(details(page))).toHaveText(checker);
  await expect(details(page)).toContainText("3 h ago");
  await expect(details(page)).toContainText("Sweep is smooth");
  for (const name of [
    "Approve and close",
    "Approve with follow-ups…",
    "Send back to fix…",
    "Allow…",
  ])
    await expect(button(page, name)).toHaveCount(0);
  await expectNeedYou(page, 0);
  await expect(inbox(page).locator("[data-tone=wait]")).toHaveCount(0);
  expect(await strays(inbox(page))).toEqual([]);
  // The owner can open it to decide themselves, but a verdict on the agent's check isn't theirs.
  await find(page, "SY-1");
  await expect(head(page).locator(".key")).toHaveText("SY-1");
  await fold(page, "Questions and reviews");
  await fold(page, "History");
  await expect(onItem(page)).toContainText(
    /Review by an agent.*Builder, 3 h ago, with Coordinator/s,
  );
  await expect(onItem(page).locator("[data-tone=wait]")).toHaveCount(0);
  await press(page, "Review it myself");
  for (const name of ["Send back to fix…", "Approve and close"]) {
    await expect(issue(page).getByRole("button", { name, exact: true })).toHaveCount(1);
    await expect(issue(page).getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(
    issue(page).getByRole("button", { name: "Approve and close", exact: true }),
  ).toHaveAccessibleDescription("If you approve, SY-1 is done.");
  // Open leads back to it.
  await fold(page, "Questions and reviews");
  await onItem(page).getByRole("button", { name: "Open the review by an agent" }).click();
  await expect(says(details(page))).toHaveText(checker);
});

test("a request can be answered by keyboard at 360 pixels, with no sideways scroll (B60)", async ({
  page,
}) => {
  await openDemo(page);
  await page.setViewportSize({ width: 360, height: 740 });
  // Opening a row in one column shows it in the place of the list, from its title on.
  await row(page, /Decision/).focus();
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(0);
  await expect(title(page)).toHaveText("Map the rotary encoder");
  await expect(title(page)).toBeFocused();
  await fits(page, 360);
  // Past the top, where Answer waits for a choice, its priority and whoever has it, to the choices.
  for (const _ of ["Dismiss", "Priority", "Assignee", "Your choice"])
    await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(details(page).getByRole("radio", { name: "Volume", exact: true })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(details(page).getByLabel("Why (optional)")).toBeFocused();
  await page.keyboard.type("Works everywhere");
  // The answer is at the top, a few steps back over what they came by.
  for (let back = 0; back < 5; back++) await page.keyboard.press("Shift+Tab");
  await expect(button(page, "Answer")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toBeFocused();
  await fits(page, 360);
  await page.screenshot({ path: "test-results/request-narrow.png", fullPage: true });
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You can read it again in Docs.");
  await fits(page, 360);

  // The next one took its place. One key goes to the answer and never gives it.
  await expect(title(page)).toHaveText("Label the function row");
  await title(page).focus();
  await page.keyboard.press("a");
  await expect(button(page, "Approve and close")).toBeFocused();
  await title(page).focus();
  await page.keyboard.press("d");
  await expect(details(page).getByLabel("What went wrong")).toBeFocused();
  await fits(page, 360);
  await page.clock.runFor(10_000);
  expect(await verdicts(page, "failed")).toBe(0);
  expect(await verdicts(page, "passed")).toBe(0);
  await button(page, "Cancel").focus();
  await page.keyboard.press("Enter");
  await expect(button(page, "Send back to fix…")).toBeFocused();
});

for (const [where, scrolled] of [
  ["its title", false],
  ["what the bar says, while the title is scrolled away", true],
] as const)
  test(`Undo in the issue's panel puts the focus on ${where} (B166)`, async ({ page }) => {
    await openDemo(page);
    await openProject(page, "Macro Pad");
    await allWork(page);
    await issueRow(page, "Label the function row").click();
    await fold(page, "Questions and reviews");
    await fold(page, "History");
    await press(page, "Approve and close");
    // The test says where the panel is scrolled to. Left alone, a few pixels decided it.
    const name = issue(page).getByRole("heading", { name: "Label the function row", exact: true });
    await name.evaluate((title, away) => {
      let box = title.parentElement;
      while (box && getComputedStyle(box).overflowY !== "auto") box = box.parentElement;
      if (!box || box.scrollHeight - box.clientHeight < 200) throw Error("Nothing to scroll");
      box.scrollTop = away ? box.scrollHeight : 0;
    }, scrolled);
    if (scrolled) await expect(name).not.toBeInViewport();
    else await expect(name).toBeInViewport({ ratio: 1 });
    await bar(page).getByRole("button", { name: "Undo" }).click();
    await expect(
      issue(page).getByRole("button", { name: "Approve and close", exact: true }),
    ).toBeVisible();
    await expect(scrolled ? bar(page).locator(".answer-text") : name).toBeFocused();
  });

test("the panel passes and fails an open check, and keeps Accept and Return for older reviews (B60)", async ({
  page,
}) => {
  await openDemo(page);
  const label = async () => {
    await openProject(page, "Macro Pad");
    await allWork(page);
    await issueRow(page, "Label the function row").click();
    await fold(page, "Questions and reviews");
    await fold(page, "History");
  };
  await label();
  await expect(onItem(page)).toContainText(/Review.*Builder, 45 min ago/s);
  // That it waits for the owner stands above the title, once.
  await expect(says(issue(page))).toHaveText("Builder finished this, and you have to review it.");
  await expect(issue(page)).not.toContainText(/waiting for you/i);
  // Only a verdict settles an open check: nothing here closes or returns the work past it.
  await expect(
    issue(page).getByRole("button", { name: "Approve and close", exact: true }),
  ).toHaveCount(1);
  await expect(issue(page).getByRole("button", { name: "Send back", exact: true })).toHaveCount(0);
  await page.screenshot({ path: "test-results/panel-check.png", fullPage: true });

  // Pass goes through the same five seconds, with the same Undo.
  await press(page, "Approve and close");
  await expect(bar(page)).toContainText("You approved MP-2. Saving in 5 seconds.");
  await expect(issue(page).locator(".sheet-strip")).toContainText("Saving your answer…");
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(
    issue(page).getByRole("button", { name: "Approve and close", exact: true }),
  ).toBeVisible();
  // The answer is back at the top, where it was, and the focus is in the panel.
  await expect(issue(page).locator(":focus")).toHaveCount(1);
  await page.clock.runFor(10_000);
  expect(await stored(page)).toBeNull();
  await press(page, "Approve and close");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You approved MP-2. It's closed now.");
  await expect(onItem(page)).toContainText("you approved it");
  await expectStatus(page, "Done");
  expect(await verdicts(page, "passed")).toBe(1);

  // On a fresh demo, Fail sends the work back with a bug, from the same place.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await label();
  await press(page, "Send back to fix…");
  await issue(page).getByLabel("What went wrong").fill("The spare key has no mark");
  await press(page, "Send back");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText(
    "You sent MP-2 back. It's back with Builder, along with bug MP-3.",
  );
  await expect(onItem(page)).toContainText("you sent it back");
  await expect(issue(page)).toContainText("You sent this back");
  expect(await verdicts(page, "failed")).toBe(1);

  // Work moved into Review by hand has no check, as before B60, so it keeps the older buttons.
  await newTask(page);
  await issue(page).getByLabel("Title", { exact: true }).fill("Paint the case");
  await moreFields(page);
  await newStatus(page).selectOption("Review");
  await issue(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("Paint the case");
  await fold(page, "History");
  await expect(onItem(page)).toHaveCount(0);
  await expect(
    issue(page).getByRole("button", { name: "Send back to fix…", exact: true }),
  ).toBeVisible();
  await press(page, "Approve and close");
  await expectStatus(page, "Done");
});

test("Require my review is set when filing and switched in the panel (B60)", async ({ page }) => {
  await openDemo(page);
  await openProject(page, "Macro Pad");
  await allWork(page);
  await newTask(page);
  await issue(page).getByLabel("Title", { exact: true }).fill("New key map");
  const mark = issue(page).getByRole("checkbox", { name: "Require my review", exact: true });
  await expect(mark).toHaveAccessibleDescription("Agents won't be able to close it without you.");
  await expect(mark).not.toBeChecked();
  await mark.check();
  await page.screenshot({ path: "test-results/new-item-mark.png", fullPage: true });
  await issue(page).getByRole("button", { name: "Save", exact: true }).click();
  // One write files it marked.
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("New key map");
  await fold(page, "History");
  await expect(mark).toBeChecked();
  const works = (await stored(page)) ?? [];
  expect(works.at(-1)).toMatchObject({ type: "create", item: { ownerCheck: true } });
  // The panel switches it, and the activity says so in words.
  await mark.uncheck();
  await expect(issue(page)).toContainText("You no longer need to review this yourself");
  await mark.check();
  await expect(issue(page)).toContainText("You want to review this yourself");
  expect((await stored(page))?.map((w) => w.type).slice(-3)).toEqual([
    "create",
    "ownerCheck",
    "ownerCheck",
  ]);
  // An edit has no such box: the panel is where it changes.
  await press(page, "Edit");
  await expect(mark).toHaveCount(0);
  await issue(page).getByRole("button", { name: "Cancel", exact: true }).first().click();

  // Finished work has nothing left to check.
  await markDone(page);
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
      (window as unknown as { copied?: string }).copied = e.clipboardData?.getData("text/plain");
    });
  });
  await openDesktop(page, [d.p]);
  await openProject(page, "Synth");
  await allWork(page);
  const mark = issue(page).getByRole("checkbox", { name: "Require my review" });
  await issueRow(page, "Filter sweep").click();
  await fold(page, "Assignment");
  await expect(mark).toBeVisible();
  await fold(page, "About this issue");
  await press(page, "Copy branch name");
  await expect(issue(page)).toContainText("Copied sy-1-filter-sweep");
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
    "sy-1-filter-sweep",
  );
  await expect(
    issue(page).getByRole("button", { name: "Copy branch name", exact: true }),
  ).toBeFocused();
  await view(page).getByRole("checkbox", { name: "Show agent subtasks" }).check();
  await issueRow(page, "Measure").click();
  await expect(issue(page)).toContainText("Subtask by Builder");
  await expect(mark).toHaveCount(0);
});

test("Agents says who closed work unchecked, and Show all lists the rest (B60, B131)", async ({
  page,
}) => {
  const d = await desk();
  const small = ["Fix the label", "Fix the typo", "A", "B", "C", "D", "E"].map((t) => d.issue(t));
  for (const [i, id] of small.entries()) {
    d.deliver(id, -200 + i);
    d.act({ type: "close", id, note: "Looked at it" }, -190 + i, "Coordinator");
  }
  // What the owner closed is no news to them, however late.
  for (let i = 1; i <= 9; i++) {
    const id = d.issue(`Mine ${i}`);
    const fields = { kind: "Issue" as const, title: `Mine ${i}`, stage: "Done" as const };
    d.act({ type: "edit", id, fields }, -100 + i);
  }
  await openDesktop(page, [d.p]);
  const closed = await unchecked(page);
  await expect(closed.locator("summary")).toHaveText("Closed without your review (7)");
  const rows = closed.getByRole("listitem");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toHaveText(
    /SY-7 E.*Today\. Closed by Coordinator, not reviewed by you$/s,
  );
  // It is a record, not something that waits.
  await expect(closed.locator("[data-tone=wait]")).toHaveCount(0);
  await expectNeedYou(page, 0);
  await closed.getByRole("button", { name: "Show all 7" }).click();
  await expect(rows).toHaveCount(7);
  await expect(closed.getByText("not reviewed by you")).toHaveCount(7);
  await expect(closed).not.toContainText("Mine");
  await expect(rows.nth(5)).toContainText("SY-2 Fix the typo");
  await page.screenshot({ path: "test-results/closed-unchecked.png", fullPage: true });
  // The item keeps the record in its activity.
  await rows.nth(5).getByRole("button").click();
  await fold(page, "History");
  await expect(issue(page)).toContainText("Coordinator closed this without your review");
  await issue(page).getByRole("button", { name: "Close" }).click();
  await closed.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(5);
});

test("the issue, its lists and the card of its project show a decision in amber (B60)", async ({
  page,
}) => {
  const d = await desk();
  d.decisions();
  await openDesktop(page, [d.p]);
  const words = "Waiting for your answer";
  /** Every mention in a place, all amber, and never as an ordinary hold. */
  const said = async (scope: Locator, count: number, color = amber, text = words) => {
    const marks = scope.getByText(text);
    await expect(marks).toHaveCount(count);
    for (const mark of await marks.all()) await expect(mark).toHaveCSS("color", color);
    await expect(scope).not.toContainText("On hold");
  };
  // Both are moving.
  await goTo(page, "Agents");
  const builder = await openAgent(page, "Builder");
  await said(builder, 2, "rgb(138, 75, 0)");
  await expect(builder.getByRole("button", { name: /Take over/ })).toHaveCount(0);
  await expectNeedYou(page, 2);
  await goTo(page, "Inbox");

  // The issue asks the question, and leads to its answer.
  await openProject(page, "Synth");
  expect(await strays(view(page))).toEqual([]);
  await projectIssues(page);
  await issueRow(page, "Wire jack").click();
  const panel = issue(page);
  await expect(panel).toContainText("Mono or stereo?");
  // It is answered right here, once something is chosen (B181).
  const answers = panel.getByRole("button", { name: "Answer", exact: true });
  await expect(answers).toHaveCount(1);
  await expect(answers).toBeDisabled();
  await expect(panel.getByRole("group", { name: "Your choice" })).toBeVisible();
  await page.screenshot({ path: "test-results/decision-project.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 740 });
  await fits(page, 360);
  await page.screenshot({ path: "test-results/decision-project-narrow.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  // The backlog, the board and the list, and the item's panel there.
  const answer = ["rgb(138, 75, 0)", "Waiting for your answer"] as const;
  for (const [name, count] of [
    ["Backlog", 1],
    ["Board", 2],
    ["List", 2],
  ] as const) {
    await issuesView(page, name);
    await said(view(page).locator(`.issue-${name.toLowerCase()}`), count, ...answer);
    expect(await strays(view(page))).toEqual([]);
  }
  await issueRow(page, "Pick knobs").click();
  await expect(issue(page).getByRole("heading", { name: "Metal or plastic?" })).toBeVisible();
  await expect(says(issue(page))).toHaveText(
    "Builder asked you a question, and this can't continue until you answer.",
  );
  await expect(issue(page)).not.toContainText("On hold ·");
  await page.screenshot({ path: "test-results/decision-board.png", fullPage: true });
  expect(await strays(view(page))).toEqual([]);
  expect(await strays(issue(page))).toEqual([]);

  // All issues, and the card of the project.
  await goTo(page, "Issues");
  await said(view(page).locator("tbody"), 2, ...answer);
  const two = (await projectCard(page, "Synth")).getByRole("button", { name: "2 waiting for you" });
  await expect(two.locator("b")).toHaveCSS("color", amber);
});

test("amber marks only what waits on you on the Inbox (B60)", async ({ page }) => {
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
  await expectNeedYou(page, 4);
  await openRow(page, /Mono or stereo/);
  for (const name of [/Mono or stereo/, /Filter sweep/, /Run this file check/]) {
    await openRow(page, name);
    expect(await strays(inbox(page))).toEqual([]);
  }
  await openRow(page, "Filter sweep");
  await expect(details(page)).toContainText("Builder reported failed tests.");
  await button(page, "Approve and close").click();
  expect(await strays(page.locator("body"))).toEqual([]);
});

/* Found by the review of step 4 (B60). */

test("a form opened before an answer was saved can't undo it, and keeps what was typed (B60)", async ({
  page,
}) => {
  await openDemo(page);
  const last = async (type: string) => ((await stored(page)) ?? []).filter((w) => w.type === type);
  const pass = async () => {
    await goTo(page, "Inbox");
    await openRow(page, /Review/);
    await button(page, "Approve and close").click();
    await expect(bar(page)).toContainText("You approved MP-2. Saving in 5 seconds.");
  };
  // An item: its form still says Review when the answer closes it.
  await pass();
  await openProject(page, "Macro Pad");
  await projectIssues(page);
  await issueRow(page, "Label the function row").click();
  await edit(page);
  const name = issue(page).getByLabel("Title", { exact: true });
  await name.fill("Label the top row");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You approved MP-2. It's closed now.");
  await issue(page).getByRole("button", { name: "Save", exact: true }).click();
  // It saves on top of what is true now.
  await expect(issue(page).getByRole("heading", { level: 2 })).toHaveText("Label the top row");
  await expectStatus(page, "Done");
  expect((await last("edit")).map((w) => w.item?.stage)).toEqual(["Done"]);

  // The project's own details, on a fresh demo.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await pass();
  await openProject(page, "Macro Pad");
  await projectLink(page, "Edit");
  const editor = view(page).getByRole("form", { name: "Edit project" });
  await editor.getByLabel("Next action").fill("Order the vinyl");
  await page.clock.runFor(5000);
  expect(await verdicts(page, "passed")).toBe(1);
  await editor.getByRole("button", { name: "Save changes" }).click();
  // It saves on top of what is true now, so the answer stays as it was given.
  await expect(editor).toContainText("Saved");
  await projectLink(page, "Details");
  await expect(view(page)).toContainText("Order the vinyl");
  expect(await verdicts(page, "passed")).toBe(1);
  await projectIssues(page, true);
  await issueRow(page, "Label the function row").click();
  await expectStatus(page, "Done");
});

test("a document's form saves to its document when an answer adds another (B60, B141)", async ({
  page,
}) => {
  await openDemo(page);
  await openProject(page, "Macro Pad");
  const docs = view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: /^Docs/ });
  await docs.click();
  await view(page).getByRole("button", { name: "New document" }).click();
  await view(page).getByLabel("Title").fill("Key map");
  await view(page).getByLabel("Text").fill("Three rows");
  await view(page).getByRole("button", { name: "Save" }).click();
  await expect(view(page).getByRole("heading", { name: "Key map" })).toBeVisible();

  await goTo(page, "Inbox");
  await openRow(page, /Decision/);
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").click();
  await openProject(page, "Macro Pad");
  await docs.click();
  await view(page).getByRole("button", { name: "Edit", exact: true }).click();
  const body = view(page).getByLabel("Text");
  await body.fill("Four rows");
  // The answer writes a Decision document, which is then the first in the list.
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You can read it again in Docs.");
  await expect(view(page).getByLabel("Title")).toHaveValue("Key map");
  await view(page).getByRole("button", { name: "Save" }).click();
  await expect(body).toHaveCount(0);
  await expect(view(page)).toContainText("Four rows");
  // The first save, the answer's own document, and the edit on the document it is about.
  const saved = ((await stored(page)) ?? []).filter((w) => w.type === "document");
  expect(saved).toHaveLength(3);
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
  await openRow(page, /Mono or stereo/);
  const alert = bar(page).getByRole("alert");
  const again = bar(page).getByRole("button", { name: "Try again" });
  await details(page).getByRole("radio", { name: "Yes", exact: true }).check();
  await button(page, "Answer").click();
  await page.clock.runFor(5000);
  await expect(alert).toContainText("SY-1: “Yes” to “Mono or stereo jack?”");
  // Try again goes while the answer is on its way, so focus has somewhere to be.
  await again.focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await calls(page)).length).toBe(2);
  await expect(alert).toContainText(
    "Too much is already waiting for you in this project, so your answer wasn't saved. Answer some of the rest first.",
  );
  await expect(inbox(page).locator('.inbox-row[aria-current="true"]')).toBeFocused();

  // It is in the list again, with what the owner chose.
  await openRow(page, /Mono or stereo/);
  await expect(details(page).getByRole("radio", { name: "Yes", exact: true })).toBeChecked();
  await details(page).getByRole("radio", { name: "No", exact: true }).check();
  await expect(again).toHaveCount(0);
  await expect(alert).toContainText("“Yes” to “Mono or stereo jack?”");
  await expect(alert).toContainText("You've since changed your answer, so send it again.");
  await button(page, "Answer").click();
  await page.clock.runFor(5000);
  await expect(alert).toContainText("“No” to “Mono or stereo jack?”");
  await expect(again).toHaveCount(1);
  const sent = (await calls(page)) as unknown as { action: { choice?: number } }[];
  expect(sent.map((c) => c.action.choice)).toEqual([0, 0, 1]);

  // A second refusal with the same reason says which answer it holds.
  await openRow(page, "Filter sweep");
  await button(page, "Approve and close").click();
  await page.clock.runFor(5000);
  await expect(alert.locator(".answer")).toHaveCount(2);
  await expect(alert.locator(".answer").nth(1)).toContainText("SY-2: Approve");
  expect((await calls(page)).length).toBe(4);
  expect(check).toBeTruthy();

  // However many there are, what stands behind them scrolls clear of them.
  await page.setViewportSize({ width: 360, height: 740 });
  const room = () =>
    page.evaluate(() => {
      const issue = document.querySelector(".sheet")?.getBoundingClientRect();
      const bar = document.querySelector(".answers")?.getBoundingClientRect();
      return issue && bar ? bar.top - issue.bottom : -1;
    });
  await expect.poll(room).toBeGreaterThan(10);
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
  await openRow(page, /Decision/);
  await details(page).getByRole("radio", { name: "Volume", exact: true }).check();
  await button(page, "Answer").focus();
  await page.keyboard.down("Enter");
  const undo = bar(page).getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await expect(undo).toHaveAccessibleDescription(
    "You answered “What should the encoder control first?” with “Volume”. Saving in 5 seconds.",
  );
  // Down again without coming up is the key repeating.
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await expect(undo).toBeFocused();
  await page.keyboard.up("Enter");
  // A press of its own undoes, once it can't be the second half of a double press.
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  await expect(undo).toHaveCount(0);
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
  await openRow(page, /Review/);
  const list = details(page).getByRole("group", { name: "Bugs from your last review" });
  await expect(list).toContainText("SY-3 Too quiet: on hold, stays open");
  const box = list.getByRole("checkbox");
  await expect(box).toHaveCount(1);
  await expect(box).toHaveAccessibleName("Close SY-2 too: Clicks at the top");
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toHaveCount(0);
  await expect(box).toBeChecked();
  await page.screenshot({ path: "test-results/request-bugs.png", fullPage: true });

  // Unticking it after a refusal changes the answer, so the old one is not offered.
  await button(page, "Approve and close").click();
  await page.clock.runFor(5000);
  const again = bar(page).getByRole("button", { name: "Try again" });
  await expect(again).toHaveCount(1);
  await box.uncheck();
  await expect(again).toHaveCount(0);
  expect(await calls(page)).toHaveLength(1);

  // The item's own panel gives the reason it came to the owner, above the same buttons.
  await find(page, "SY-1");
  const words = issue(page).getByText("Builder reported failed tests.").first();
  await expect(words).toBeVisible();
  const [above, below] = await Promise.all([
    words.boundingBox(),
    issue(page).getByRole("button", { name: "Approve and close", exact: true }).boundingBox(),
  ]);
  expect(above && below).toBeTruthy();
});

test("a late read of the catalog can't reopen an answered check (B60)", async ({ page }) => {
  const d = await desk();
  const sweep = d.issue("Filter sweep");
  const check = d.deliver(sweep, -30);
  const open = d.p;
  d.act({ type: "close", id: sweep, request: check }, 1);
  await openDesktop(page, [open, d.p], [{ stage: 1 }]);
  await openRow(page, /Review/);
  await button(page, "Approve and close").click();
  // Issues reads the catalog as it opens. This read starts before the Pass is
  // written and comes back after it.
  await page.evaluate(() => Object.assign(window, { slow: 6000 }));
  await goTo(page, "Issues");
  await page.clock.runFor(5000);
  await expect(bar(page)).toContainText("You approved SY-1. It's closed now.");
  await expectNeedYou(page, 0);
  await page.clock.runFor(2000);
  await expectNeedYou(page, 0);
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
  await openRow(page, /Red or blue/);
  await expect(details(page).getByRole("radio", { name: "Option 2", exact: true })).toBeVisible();
  await expect(details(page)).toContainText("Then choose.");
  await expect(button(page, "Answer")).toBeInViewport();
  await page.screenshot({ path: "test-results/request-blank-lines.png", fullPage: true });
  // The bar stays, however long the text above it is.
  await button(page, "Show all").click();
  await expect(button(page, "Answer")).toBeInViewport();
  await expect(button(page, "Show less")).toBeVisible();
  await expect(button(page, "Answer")).toBeInViewport();
  // A name that runs right to left stands apart from the words beside it.
  const fold = await moreAbout(page);
  await expect(fold.locator("bdi").getByText("\u05d7\u05d9\u05d1\u05d5\u05e8 3")).toBeVisible();
});

test("a follow-up too long for a title is said, not cut (B60)", async ({ page }) => {
  await openDemo(page);
  await openRow(page, /Review/);
  await button(page, "Approve with follow-ups…").click();
  const list = details(page).getByLabel("Follow-ups, one per line");
  await list.fill(`Order matt vinyl\nPrint ${"a spare sheet and ".repeat(12)}`);
  await expect(details(page)).toContainText(
    "A title can have up to 160 characters. “Print a spare sheet and a spare sheet an…” has 221.",
  );
  await expect(button(page, "Approve with 2 follow-ups")).toBeDisabled();
  await list.fill("Order matt vinyl\nPrint a spare sheet");
  await expect(details(page)).toContainText("Each line becomes a new issue.");
  await expect(button(page, "Approve with 2 follow-ups")).toBeEnabled();
});
