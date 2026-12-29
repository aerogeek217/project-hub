import { EventEmitter } from "node:events";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { background, type HubWindow } from "../apps/desktop/background";
import type { Held } from "../packages/contracts";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { at, desk, hears, open, openPicture, sideways } from "./fixtures/idea-page";
import { pane as inboxPane, openRow } from "./fixtures/inbox";
import {
  choose,
  details,
  everyIssue,
  fold,
  goTo,
  head,
  ideaIn,
  ideasColumn as ideas,
  issue,
  issueRow,
  issuesView,
  openProject,
  projectIssues,
  projectLink,
  topBar,
  view,
} from "./fixtures/nav";

/* One kind of idea in the owner's window (H38, B65): every idea beside the epics, what can become
   of a loose one in the panel (B132), the form with its project, and what is planned for later. A
   stubbed desktop answers by the store's rules. Everything in it is made up. */
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const part = (page: Page, name: string | RegExp) => view(page).getByRole("region", { name });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const listed = (page: Page) => ideas(page).locator(".idea-note");
const row = (page: Page, title: string) => listed(page).filter({ hasText: title });
const what = ideaIn;
const form = (page: Page) => page.getByRole("dialog", { name: "Add an idea" });
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/ideas-${name}.png` });
/** Whether all of it shows: in the window, and with nothing lying over its middle or its corners. */
const uncovered = (element: Element) => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  return [
    [x, y],
    [left + 9, top + 9],
    [right - 9, bottom - 9],
  ].every(([at = 0, down = 0]) => element.contains(document.elementFromPoint(at, down)));
};
/** At 360 wide. Nothing scrolls sideways. */
async function narrow(page: Page, open: Locator, name: string) {
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await open.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
  await shot(page, `${name}-360`);
  await page.setViewportSize({ width: 1280, height: 900 });
}

const parked = (d: IdeaDesk, title: string) => {
  const id = d.idea(title, "", { agent: "" });
  d.decide(id, { outcome: "park" }, -10, "");
  return id;
};

test("every idea is beside the epics once, with its project or none yet (B65, B132)", async ({
  page,
}) => {
  const d = await desk();
  parked(d, "Tape echo");
  // Another agent put one to the owner, and nobody has the other (B129).
  d.decide(d.idea("Second voice"), { leave: true, note: "People ask for it" });
  d.idea("Third voice");
  await d.loose("Plant shelf");
  const lamp = await d.loose("Desk lamp", "Warm light", "Scout");
  const old = await d.loose("Old hook");
  await d.tell({ type: "drop", ideaId: old });
  await open(page, d);
  await openPicture(page);
  await expect(listed(page)).toHaveCount(3);
  // What nobody has put to the owner is said in one line, those with no project included.
  await button(ideas(page), /2 .*from agents/).click();
  await expect(listed(page)).toHaveCount(5);
  await expect(row(page, "Desk lamp")).toContainText(/Scout's idea.*No project yet/);
  await expect(row(page, "Tape echo")).toContainText("Synth");
  await expect(row(page, "Second voice")).toContainText("Waiting for you");
  await shot(page, "list");

  // What was dropped is behind the fold, and can be put back.
  const became = view(page).locator("details", { hasText: "Earlier ideas without a project (1)" });
  await expect(button(became, "Old hook")).toBeHidden();
  await became.locator("summary").click();
  await expect(became.getByRole("listitem")).toContainText("Won't do");
  await button(became, "Old hook").click();
  await expect(what(page)).toContainText("You decided not to do this.");
  await fold(page, "Conversation");
  await expect(issue(page).getByRole("textbox", { name: "Message", exact: true })).toHaveCount(0);
  await button(what(page), "Restore").click();
  await expect(issue(page).getByRole("heading", { name: "Old hook" })).toBeFocused();
  await expect(listed(page)).toHaveCount(6);
  await button(what(page), "Won't do").click();
  await expect(what(page)).toContainText("You decided not to do this.");
  await expect(listed(page)).toHaveCount(5);
  // From the bar it is taken back too.
  await expect(bar(page)).toContainText("You decided not to do “Old hook”.");
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("“Old hook” is an idea again.");
  await expect(listed(page)).toHaveCount(6);
  await expect(became).toHaveCount(0);
  await page.keyboard.press("Escape");

  // With a project chosen the others are left out, and it says so.
  await choose(page, "Synth");
  await expect(listed(page)).toHaveCount(3);
  await expect(view(page).locator(".left-out")).toContainText("2 more without a project");
  await button(ideas(page), "Tape echo").click();
  await expect(issue(page).getByRole("heading", { name: "Tape echo" })).toBeFocused();
  expect(d.entries.filter((e) => "ideaId" in e.action && e.action.ideaId === lamp)).toEqual([]);
});

test("an idea goes into a project once the owner knows who can read it there (B65, B132)", async ({
  page,
}) => {
  const d = await desk();
  const lamp = await d.loose("Desk lamp", "Warm light");
  await d.loose("Desk clock");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await fold(page, "Conversation");
  const message = panel.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("In brass");
  // A message that isn't sent yet would be lost.
  const project = what(page).getByRole("combobox", { name: "Project" });
  const put = button(what(page), "Add to backlog");
  // Until they say where, the button leads to that, and later and no don't ask for it.
  await expect(put).toHaveAttribute("aria-disabled", "true");
  await put.press("Enter");
  await expect(project).toBeFocused();
  await expect(what(page).getByLabel("Priority")).toHaveCount(0);
  await project.selectOption("Synth");
  await expect(project).toBeFocused();
  await put.click();
  const line = panel.getByRole("alert");
  await expect(line).toHaveText("Send this message first, or clear it.");
  await expect(message).toBeFocused();
  // Both can be seen, with nothing over them, in a low window too.
  for (const height of [900, 560]) {
    await page.setViewportSize({ width: 1280, height });
    await put.click();
    for (const one of [line, message]) await expect.poll(() => one.evaluate(uncovered)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  // It is still there after the panel was closed.
  await message.press("Escape");
  await expect(panel).toHaveCount(0);
  await button(ideas(page), "Desk lamp").click();
  await expect(message).toHaveValue("In brass");
  await message.press("Enter");
  await expect(message).toHaveValue("");
  await expect(message).toBeFocused();

  // A message that comes while the owner makes a project of it shows above what they changed.
  const more = { type: "turn", ideaId: lamp, kind: "Note", source: "" } as const;
  await button(what(page), "Convert to project…").click();
  await panel.getByLabel("Project title").fill("Bright lamp");
  await d.tell({ ...more, text: "It flickers" }, "You");
  await button(panel, "Create project").click();
  await expect(line).toContainText("changed since you read it");
  const news = panel.getByRole("region", { name: "New since you opened this" });
  await expect(news).toContainText("You (agent)");
  await expect(news).toContainText("It flickers");
  await expect(news.getByRole("heading")).toBeFocused();
  await expect(panel.getByLabel("Project title")).toHaveValue("Bright lamp");
  // Another one shows there as soon as Hub has read it, and takes nothing away.
  await d.tell({ ...more, text: "It hums too" }, "Scout");
  await hears(page);
  await expect(news).toContainText("It hums too");
  await expect(panel.getByLabel("Project title")).toHaveValue("Bright lamp");
  await shot(page, "since");
  // It is kept like the message, also when they look at another idea or close the panel.
  await button(ideas(page), "Desk clock").click();
  await expect(panel.getByRole("heading", { name: "Desk clock" })).toBeFocused();
  await button(ideas(page), "Desk lamp").click();
  await expect(panel.getByLabel("Project title")).toHaveValue("Bright lamp");
  await panel.getByLabel("Project title").press("Escape");
  await expect(panel).toHaveCount(0);
  await button(ideas(page), "Desk lamp").click();
  await expect(panel.getByLabel("Project title")).toHaveValue("Bright lamp");
  await expect(news).toContainText("It hums too");
  await button(panel, "Cancel").click();
  // Cancelled, it starts from the conversation again.
  await button(what(page), "Convert to project…").click();
  await expect(panel.getByLabel("Project title")).toHaveValue("Desk lamp");
  await expect(news).toHaveCount(0);
  await button(panel, "Cancel").click();

  const status = what(page).getByRole("status").filter({ hasText: "Agents working in" });
  await expect(status).toHaveText(
    "Agents working in that project will be able to read all of this, including every message. You can't take it back out.",
  );
  await project.selectOption("Synth");
  await expect(status).toContainText("Agents working in Synth will be able to read all of this");
  await shot(page, "put");
  // An agent writes in it before the owner is done, and they read that first.
  await d.tell({ ...more, text: "It gets hot" }, "Scout");
  await put.click();
  await expect(line).toContainText("changed since you read it");
  await expect(panel.getByText("It gets hot")).toBeVisible();
  // Without a yes it is an idea there, and the panel goes on with it.
  await button(what(page), "More to do with this").click();
  await shot(page, "put-menu");
  await button(what(page), "Add as idea").click();
  await expect(panel.getByRole("heading", { name: "Desk lamp" })).toBeFocused();
  await expect(head(page).locator(".key")).toHaveText("SY-1");
  await expect(bar(page)).toContainText("You put this idea in Synth. It's SY-1 there.");
  await expect(row(page, "Desk lamp")).toContainText("Synth");
  await expect(what(page).getByRole("region", { name: "Work on this?" })).toBeVisible();
  await fold(page, "History");
  await expect(panel).toContainText("In brass");
});

test("words of an agent say whose they are when options are compared and in a new project (B91)", async ({
  page,
}) => {
  const d = await desk();
  const lamp = await d.loose("Desk lamp", "Warm light", "Scout");
  const say = (kind: "Alternative" | "Requirement", text: string, agent?: string) =>
    d.tell({ type: "turn", ideaId: lamp, kind, source: "Field notes", text }, agent);
  await say("Alternative", "In brass");
  await say("Alternative", "# In oak\n<b>Cheap</b>", "Scout");
  await say("Requirement", "Reads well at night", "Scout");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), /1 .*from agents/).click();
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await button(panel, "Compare alternatives").click();
  const options = panel.locator(".comparison").getByRole("article");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toContainText(/2\. Alternative from you, .*In brass.*Field notes/);
  await expect(options.last()).toContainText(/3\. Alternative from Scout, .*Field notes/s);
  // As it was written, and not as a heading of Hub's.
  await expect(options.last()).toContainText("# In oak\n<b>Cheap</b>");
  await expect(options.last().getByRole("heading")).toHaveCount(0);
  await shot(page, "compared");

  await button(what(page), "Convert to project…").click();
  await expect(panel).toContainText(
    "Scout wrote the idea and messages 3 and 4. The project will show all of this as yours, so read it first.",
  );
  await expect(panel.getByLabel("Prototype plan")).toHaveValue(
    "Message 2: In brass [Field notes]\n\nMessage 3, by the agent `Scout`:\n> # In oak\n> <b>Cheap</b> [Field notes]",
  );
  await expect(panel.getByRole("textbox", { name: "Requirements", exact: true })).toHaveValue(
    "Message 4, by the agent `Scout`:\n> Reads well at night [Field notes]",
  );
  for (const part of ["Project brief", "Notes", "Description"])
    await expect(panel.getByRole("textbox", { name: part, exact: true })).toHaveValue(
      part === "Notes" ? /^Message 2: In brass/ : "The idea, by the agent `Scout`:\n> Warm light",
    );
  await shot(page, "project-from");
  await narrow(page, panel, "project-from");
});

test("a message that isn't sent marks its idea, and is never cut (B91)", async ({ page }) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await d.loose("Desk clock");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await fold(page, "Conversation");
  const message = panel.getByRole("textbox", { name: "Message", exact: true });
  const send = button(panel, "Send message");
  await message.fill("x".repeat(4012));
  await expect(message).toHaveValue("x".repeat(4012));
  const over = panel.getByText("That's 12 characters too long. Shorten it to send it.");
  await expect(over).toBeVisible();
  await expect(message).toHaveAccessibleDescription(/12 characters too long/);
  await shot(page, "too-long");
  await send.click();
  await expect(message).toBeFocused();
  expect(d.entries).toHaveLength(2);
  await message.fill(` ${"x".repeat(4000)} `);
  await expect(over).toHaveCount(0);
  await message.fill("In brass");

  // On the card, and there still when another one is open.
  const mark = row(page, "Desk lamp").getByText("Message not sent yet");
  await expect(mark).toBeVisible();
  await button(ideas(page), "Desk clock").click();
  await expect(panel.getByRole("heading", { name: "Desk clock" })).toBeFocused();
  await expect(mark).toBeVisible();
  await expect(row(page, "Desk clock")).not.toContainText("sent");
  await shot(page, "not-sent");
  await button(ideas(page), "Desk lamp").click();

  // A save that is refused says why, and the focus is on what was pressed.
  d.full = true;
  await send.press("Enter");
  await expect(panel.getByRole("alert")).toHaveText(
    "The disk is full, so nothing was saved. Try again once there's more space.",
  );
  await expect(send).toBeFocused();
  await expect(message).toHaveValue("In brass");
  d.full = false;
  await send.press("Enter");
  await expect(message).toBeFocused();
  await expect(mark).toHaveCount(0);
  d.full = true;
  const no = button(what(page), "Won't do");
  await no.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("The disk is full");
  await expect(no).toBeFocused();
  await what(page).getByRole("combobox", { name: "Project" }).selectOption("Synth");
  const yes = button(what(page), "Add to backlog");
  await yes.press("Enter");
  await expect(yes).toBeFocused();
  await button(what(page), "Convert to project…").click();
  const create = button(panel, "Create project");
  await create.press("Enter");
  await expect(panel.getByRole("alert")).toContainText("The disk is full");
  await expect(create).toBeFocused();
});

/** What main heard last: what would be lost, and what to do with the window. */
const held = (page: Page) => page.evaluate(() => (window as unknown as { held: unknown[] }).held);
const lost = (what: { saving?: boolean; typed?: boolean; asks?: boolean }) => ({
  ...{ saving: false, typed: false, asks: false },
  ...what,
});
/** The owner closes the window, or quits, and main tells the page while something holds it. */
const closes = (page: Page, ends: boolean) =>
  page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("portfolio:closing", { detail })),
    ends,
  );

/** Main's own side of it, with stand-ins for Electron's window and app. */
async function main(page: Page) {
  const state = { ended: false };
  const end = () => {
    state.ended = true;
  };
  const app = new EventEmitter();
  const nothing = () => {};
  const win = Object.assign(new EventEmitter(), {
    ...{ show: nothing, focus: nothing, hide: nothing, destroy: end },
    ...{ isDestroyed: () => state.ended, isMinimized: () => false, isFullScreen: () => false },
    close() {
      let prevented = false;
      const preventDefault = () => {
        prevented = true;
      };
      const event = Object.defineProperty({ preventDefault }, "defaultPrevented", {
        get: () => prevented,
      });
      win.emit("close", event);
      if (!prevented) end();
    },
  });
  const stay = background({
    win: win as unknown as HubWindow,
    app: app as never,
    ask: (ends) => void closes(page, ends),
    ...{ stayOpen: () => false, tray: () => nothing, seen: nothing, told: nothing },
  });
  await page.exposeFunction("hubHolding", (what: Held, close?: boolean) => stay.hold(what, close));
  await page.evaluate(() => {
    const { portfolio, hubHolding } = window as unknown as {
      portfolio: { holding: unknown };
      hubHolding: unknown;
    };
    portfolio.holding = hubHolding;
  });
  function quit() {
    app.emit("before-quit");
    win.close();
  }
  return { state, quit };
}

test("an answer that waits is saved while Hub asks, and a second quit waits for it (B60, B91)", async ({
  page,
}) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  const jack = d.issue("Wire the jack");
  const asked = ["Mono or stereo?", "Red or black?"].map((says, i) => d.ask(jack, says, i - 9));
  await open(page, d);
  const { state, quit } = await main(page);
  // No five seconds go by.
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  await fold(page, "Conversation");
  const message = issue(page).getByRole("textbox", { name: "Message", exact: true });
  await message.fill("In brass");
  await goTo(page, "Inbox");
  const answer = async (says: string) => {
    await openRow(page, says);
    await inboxPane(page).getByRole("radio", { name: "Yes" }).check();
    await button(inboxPane(page), "Answer").click();
    await expect(button(bar(page), "Undo")).toBeVisible();
  };
  const asks = page.getByRole("alertdialog");
  const answered = () => d.sent.map((action) => action.type === "answer" && action.request);

  // One that can't be saved keeps Hub open, and says so where the question was.
  await answer("Mono or stereo?");
  expect(d.sent).toEqual([]);
  d.down = Number.POSITIVE_INFINITY;
  quit();
  await expect(asks).toHaveCount(0);
  await expect(button(bar(page), "Try again")).toBeVisible();
  expect(state.ended).toBe(false);
  d.down = 0;
  await button(bar(page), "Try again").click();
  await expect.poll(answered).toEqual([asked[0]]);

  // The first quit saves the next one at once, though the store takes its time to say so.
  await answer("Red or black?");
  let done = () => {};
  d.slow = new Promise<void>((resolve) => {
    done = resolve;
  });
  quit();
  await expect(asks).toContainText("Close Hub without sending your message?");
  await expect.poll(answered).toEqual(asked);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  quit();
  await expect(asks).toHaveCount(0);
  expect(state.ended).toBe(false);
  done();
  await expect.poll(() => state.ended).toBe(true);
  expect(answered()).toEqual(asked);
});

test("Hub asks before it ends while a new project has changes nobody saved (B91)", async ({
  page,
}) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await button(what(page), "Convert to project…").click();
  const mark = row(page, "Desk lamp").getByText("Project not created yet");
  await expect(mark).toHaveCount(0);
  expect(await held(page)).toEqual([lost({}), false]);
  const name = panel.getByLabel("Project title");
  await name.fill("Bright lamp");
  await expect(mark).toBeVisible();
  await expect.poll(() => held(page)).toEqual([lost({ typed: true }), undefined]);
  // A window that is only hidden keeps it, so there is nothing to ask.
  await closes(page, false);
  const asks = page.getByRole("alertdialog");
  await expect.poll(() => held(page)).toEqual([lost({ typed: true }), true]);
  await expect(asks).toHaveCount(0);
  await closes(page, true);
  await expect(asks).toContainText("Close Hub without creating the project?");
  await expect(asks).toContainText(
    "The changes you made to turn “Desk lamp” into a project aren't saved. You'll lose that if you close Hub now. The idea itself is saved, with all the messages already in it.",
  );
  await expect.poll(() => held(page)).toEqual([lost({ typed: true, asks: true }), undefined]);
  await shot(page, "closing");
  await button(asks, "Keep Hub open").click();
  await expect(asks).toHaveCount(0);
  await expect(name).toHaveValue("Bright lamp");
  await expect.poll(() => held(page)).toEqual([lost({ typed: true }), false]);
  // It asks again the next time, also when the owner is somewhere else by then.
  await page.keyboard.press("Escape");
  await goTo(page, "Inbox");
  await closes(page, true);
  await button(asks, "Close Hub").click();
  // The window is still here, as if a folder was moving. So the next time it asks as well.
  await expect.poll(() => held(page)).toEqual([lost({ typed: true }), true]);
  await closes(page, true);
  await expect(asks).toBeVisible();
});

test("Hub asks nothing before it ends once the project is cancelled (B91)", async ({ page }) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  await button(what(page), "Convert to project…").click();
  await issue(page).getByLabel("Milestone").fill("It glows");
  await expect.poll(() => held(page)).toEqual([lost({ typed: true }), undefined]);
  await button(issue(page), "Cancel").click();
  await expect.poll(() => held(page)).toEqual([lost({}), undefined]);
  await expect(row(page, "Desk lamp")).not.toContainText("created");
});

test("a message that isn't sent keeps all of it, and Hub asks before it ends (B91)", async ({
  page,
}) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await d.loose("Desk clock");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await fold(page, "Conversation");
  const message = panel.getByRole("textbox", { name: "Message", exact: true });
  const source = panel.getByRole("textbox", { name: "Where it's from" });
  const kind = panel.getByLabel("Kind of message");
  await kind.selectOption("Research");
  await source.fill("Field notes");
  const mark = row(page, "Desk lamp").getByText("Message not sent yet");
  await message.fill("In brass");
  await expect(mark).toBeVisible();
  await button(ideas(page), "Desk clock").click();
  await button(what(page), "Convert to project…").click();
  await panel.getByLabel("Project title").fill("Loud clock");
  await button(ideas(page), "Desk lamp").click();
  await expect(kind).toHaveValue("Research");
  await expect(source).toHaveValue("Field notes");
  await expect(message).toHaveValue("In brass");

  // One question names both, and only what is still there.
  await closes(page, true);
  const asks = page.getByRole("alertdialog");
  await expect(asks).toContainText(
    "Close Hub without sending your message or creating the project?",
  );
  await expect(asks).toContainText(
    "What you wrote about “Desk lamp” hasn't been sent. The changes you made to turn “Desk clock” into a project aren't saved. You'll lose that if you close Hub now. The ideas themselves are saved, with all the messages already in them.",
  );
  await shot(page, "closing-both");
  await narrow(page, asks, "closing-both");
  await button(asks, "Keep Hub open").click();
  await button(ideas(page), "Desk clock").click();
  await button(panel, "Cancel").click();
  await closes(page, true);
  await expect(asks).toContainText("Close Hub without sending your message?");
  await button(asks, "Keep Hub open").click();
  await button(ideas(page), "Desk lamp").click();
  await button(panel, "Send message").click();
  await expect(message).toHaveValue("");
  await expect(source).toHaveValue("");
  await expect(mark).toHaveCount(0);
  expect(d.entries.at(-1)?.action).toMatchObject({
    ...{ kind: "Research", text: "In brass", source: "Field notes" },
  });
  await expect.poll(() => held(page)).toEqual([lost({}), undefined]);
});

test("where a message is from is no message without its words (B91)", async ({ page }) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  await fold(page, "Conversation");
  const message = issue(page).getByRole("textbox", { name: "Message", exact: true });
  await message.fill("In brass");
  await expect.poll(() => held(page)).toEqual([lost({ typed: true }), undefined]);
  await issue(page).getByRole("textbox", { name: "Where it's from" }).fill("Field notes");
  await message.fill("");
  await expect.poll(() => held(page)).toEqual([lost({}), undefined]);
  await expect(row(page, "Desk lamp")).not.toContainText("not sent");
  await button(what(page), "Won't do").click();
  await expect(bar(page)).toContainText("You decided not to do “Desk lamp”.");
  await closes(page, true);
  await expect.poll(() => held(page)).toEqual([lost({}), true]);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("what is typed while a message is on its way is for the next one, and none goes twice (B91)", async ({
  page,
}) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await d.loose("Desk clock");
  // The store takes its time.
  const journal = d.journal.bind(d);
  let go = () => {};
  const waits = () => {
    const until = new Promise<void>((done) => {
      go = done;
    });
    d.journal = async (...sent) => {
      await until;
      return journal(...sent);
    };
  };
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await fold(page, "Conversation");
  const message = panel.getByRole("textbox", { name: "Message", exact: true });
  const source = panel.getByRole("textbox", { name: "Where it's from" });
  const send = button(panel, "Send message");
  const sent = () =>
    d.entries.flatMap(({ action: a }) => (a.type === "turn" ? [[a.text, a.source]] : []));
  waits();
  await source.fill("A shop");
  await message.fill("In brass");
  await send.click();
  await expect.poll(() => held(page)).toEqual([lost({ saving: true }), undefined]);
  // Once more here, and in the same idea when it is opened again.
  await send.press("Enter");
  await button(what(page), "Won't do").click();
  await expect(
    panel.getByText("Your message is still being sent. Try again in a moment."),
  ).toBeVisible();
  await button(ideas(page), "Desk clock").click();
  await button(ideas(page), "Desk lamp").click();
  await expect(message).toHaveValue("In brass");
  await send.press("Enter");
  await message.fill("In brass\nOr in oak");
  await source.fill("A book");
  await expect.poll(() => held(page)).toEqual([lost({ saving: true, typed: true }), undefined]);
  go();
  await expect(message).toHaveValue("Or in oak");
  await expect(source).toHaveValue("A book");
  expect(sent()).toEqual([["In brass", "A shop"]]);
  await expect(row(page, "Desk lamp")).toContainText("Message not sent yet");

  // It is refused, and nothing of either is gone.
  waits();
  await send.click();
  await message.press("End");
  await message.pressSequentially(", painted");
  d.full = true;
  go();
  await expect(panel.getByRole("alert")).toContainText("The disk is full");
  await expect(message).toHaveValue("Or in oak, painted");
  await expect(message).toBeFocused();
  d.full = false;
  await send.click();
  await expect(message).toHaveValue("");
  await expect(message).toBeFocused();
  expect(sent()).toEqual([
    ["In brass", "A shop"],
    ["Or in oak, painted", "A book"],
  ]);
});

test("a workflow and a source that are too long say by how much, and nothing is cut (B91)", async ({
  page,
}) => {
  const d = await desk();
  await d.loose("Desk lamp", "Warm light");
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const panel = issue(page);
  await fold(page, "Conversation");
  const over = (n: number, to: string) =>
    `That's ${n} characters too long. Shorten it to ${to} it.`;
  const field = (name: string) => panel.getByRole("textbox", { name, exact: true });
  const long = async (name: string, most: number, to: string) => {
    await field(name).fill("x".repeat(most + 7));
    await expect(field(name)).toHaveValue("x".repeat(most + 7));
    await expect(field(name)).toHaveAccessibleDescription(over(7, to));
  };
  await field("Message").fill("In brass");
  await long("Where it's from", 500, "send");
  await shot(page, "long-source");
  await narrow(page, panel, "long-source");
  await button(panel, "Send message").click();
  await expect(field("Where it's from")).toBeFocused();
  expect(d.entries).toHaveLength(1);
  await field("Where it's from").fill("A shop");
  await button(panel, "Send message").click();
  await expect(field("Message")).toHaveValue("");

  await button(what(page), "Convert to project…").click();
  const steps = { Description: 4000, "What to do in step 1": 4000 };
  for (const [name, most] of Object.entries({ ...steps, "Done when, step 1": 1000 })) {
    await long(name, most, "save");
    await button(panel, "Create project").click();
    await expect(field(name)).toBeFocused();
    await field(name).fill("Fine");
    await expect(field(name)).toHaveAccessibleDescription("");
  }
  expect(d.entries).toHaveLength(2);
});

test("an idea in no project becomes work in one step, and Undo leaves it in the project (B153)", async ({
  page,
}) => {
  const d = await desk();
  const lamp = await d.loose("Desk lamp", "Warm light");
  const clock = await d.loose("Desk clock");
  await d.tell({ type: "turn", ideaId: lamp, kind: "Note", source: "", text: "In brass" });
  const light = d.issue("Light", { kind: "Epic", lane: "Now" });
  d.issue("Dim it at night", { parent: light, priority: "Low" });
  await open(page, d);
  await goTo(page, "Issues");
  await issuesView(page, "Board");
  const column = view(page).getByRole("region", { name: /^Ideas/ });
  await button(column, "Desk lamp").click();
  const step = what(page).getByRole("region", { name: "Work on this?" });
  await expect(step.getByRole("combobox")).toHaveCount(1);
  await shot(page, "free");
  await step.getByRole("combobox", { name: "Project" }).selectOption("Synth");
  // From here it is the step of every other idea, for the project as it is.
  await expect(step).toContainText("It'll be first in the backlog.");
  await step.getByLabel("Priority").selectOption("Low");
  await expect(step).toContainText("It'll be 2nd in the backlog.");
  await step.getByLabel("Epic").selectOption({ index: 1 });
  await shot(page, "free-chosen");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await sideways(page)).toBe(0);
  await shot(page, "free-390");
  await page.setViewportSize({ width: 1280, height: 900 });
  expect(d.sent).toEqual([]);
  const add = button(step, "Add to backlog");
  await expect(add).toHaveAccessibleDescription(/Agents working in Synth will be able to read all/);
  await add.press("Enter");
  const panel = issue(page);
  await expect(head(page).locator(".key")).toHaveText("SY-3");
  await expect(panel.getByRole("heading", { name: "Desk lamp" })).toBeFocused();
  await expect(what(page).getByRole("region", { name: "Work on this?" })).toHaveCount(0);
  await expect(bar(page)).toContainText("You added SY-3 to “Light”.");
  expect(d.sent).toMatchObject([
    { type: "triage", outcome: "accept", under: light, priority: "Low" },
  ]);
  await expect(button(column, "Desk lamp")).toHaveCount(0);
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("SY-3 is an idea again.");
  await expect(what(page)).toBeVisible();
  // What was said about it went along.
  await button(await fold(page, "History"), /^Show all/).click();
  await expect(panel).toContainText("In brass");

  // An epic is made the same way, and an agent's word meanwhile is read first.
  await button(column, "Desk clock").click();
  await step.getByRole("combobox", { name: "Project" }).selectOption("Synth");
  await d.tell(
    { type: "turn", ideaId: clock, kind: "Note", source: "", text: "It ticks" },
    "Scout",
  );
  await button(step, "More to do with this").click();
  await expect(button(step, "Convert to requirement…")).toHaveCount(0);
  await button(step, "Convert to epic…").click();
  await button(step, "Convert to epic under Next").click();
  await expect(panel.getByRole("alert")).toContainText("changed since you read it");
  await expect(panel.getByText("It ticks")).toBeVisible();
  await button(step, "Convert to epic under Next").click();
  await expect(bar(page)).toContainText("You made SY-4 an epic under Next.");
  await expect(head(page).locator(".key")).toHaveText("SY-4");
});

test("a long conversation has a height of its own, and shows its last message (B65, B132)", async ({
  page,
}) => {
  const d = await desk();
  const lamp = await d.loose("Desk lamp", "Warm light");
  const say = (text: string) =>
    d.tell({ type: "turn", ideaId: lamp, kind: "Note", source: "", text }, "Scout");
  for (let n = 1; n <= 30; n++) await say(`Thought ${n}`);
  await open(page, d);
  await openPicture(page);
  await button(ideas(page), "Desk lamp").click();
  const log = issue(page).getByRole("log", { name: "Conversation" });
  const last = () =>
    log.evaluate((e) => Math.abs(e.scrollHeight - e.clientHeight - e.scrollTop) < 2);
  await expect.poll(last).toBe(true);
  // The box for the next message is right under it, so both can be seen together.
  expect((await log.boundingBox())?.height).toBeLessThanOrEqual(0.36 * 900);
  await issue(page).getByRole("textbox", { name: "Message", exact: true }).fill("In brass");
  await expect(log.getByText("Thought 30", { exact: true })).toBeInViewport();
  await button(issue(page), "Send message").click();
  await expect(log.getByText("In brass", { exact: true })).toBeInViewport();
  await expect(log.getByText(/^31\. Note from Scout, /)).toHaveCount(1);
  await expect(log.getByText(/^32\. Note from you, /)).toHaveCount(1);
  await expect.poll(last).toBe(true);
});

test("the form adds an idea to a project or to none, and keeps the words when that changes (B65)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  // From the page of a project, the form starts with it.
  await openProject(page);
  const add = async () => {
    await topBar(page).getByRole("button", { name: "New issue" }).click();
    await topBar(page).getByRole("button", { name: "Idea", exact: true }).click();
  };
  await add();
  const said = form(page).getByLabel("What's the idea?");
  const project = form(page).getByLabel("Project");
  await expect(said).toBeFocused();
  await expect(project.locator("option:checked")).toHaveText("Synth");
  await said.fill("Desk lamp\nWarm light");
  await project.selectOption("No project yet");
  await expect(project).toHaveAccessibleDescription(
    "You'll find it under Ideas. You can put it in a project later, or turn it into one.",
  );
  await form(page).getByText("Category and opening question").click();
  await form(page).getByLabel("Start from").selectOption("Workshop");
  await expect(form(page).getByLabel("Category", { exact: true })).toHaveValue("Workshop");
  await form(page).getByLabel("Opening question").fill("Which wood?");
  await shot(page, "form");
  await narrow(page, form(page), "form");
  // A project has no place for either, and the form says what becomes of them.
  await project.selectOption("Synth");
  await expect(project).toHaveAccessibleDescription(
    "You'll find it under Ideas. Agents won't work on it until you plan it. The opening question goes into its description. The category “Workshop” won't be kept.",
  );
  await project.selectOption("No project yet");
  // Closed and opened again, it is all still there.
  await page.keyboard.press("Escape");
  await add();
  await expect(said).toHaveValue("Desk lamp\nWarm light");
  await expect(project.locator("option:checked")).toHaveText("No project yet");
  await expect(form(page)).toContainText(
    "This is your earlier draft, for an idea without a project.",
  );
  await button(form(page), "Add idea").click();
  await expect(form(page)).toHaveCount(0);
  await expect(bar(page)).toContainText("Added “Desk lamp” to Ideas.");
  expect(d.entries.map((e) => e.action)).toEqual([
    {
      type: "idea",
      title: "Desk lamp",
      category: "Workshop",
      prompt: "Which wood?",
      text: "Warm light",
    },
  ]);
  await button(bar(page), "Open").click();
  await expect(issue(page).getByRole("heading", { name: "Desk lamp" })).toBeFocused();

  // Issues shows what the same form saves, for a project and for none.
  await openPicture(page);
  await add();
  await expect(project.locator("option:checked")).toHaveText("No project yet");
  await said.fill("Tape echo");
  await project.selectOption("Synth");
  await button(form(page), "Add idea").click();
  await expect(row(page, "Tape echo")).toContainText("Synth");
  await add();
  await said.fill("Plant shelf");
  await button(form(page), "Add idea").click();
  await expect(row(page, "Plant shelf")).toContainText("No project yet");
  await button(bar(page), "Undo").last().click();
  await expect(bar(page)).toContainText("Undone. ");
  await expect(row(page, "Plant shelf")).toHaveCount(0);
});

test("a start keeps the opening question the owner typed, and fills in any other (PH-48)", async ({
  page,
}) => {
  const d = await desk();
  const prompt = "How much light is there?";
  const text = "Plant shelf";
  await d.tell({ type: "idea", title: text, category: "Home", prompt, text });
  await open(page, d);
  await topBar(page).getByRole("button", { name: "New issue" }).click();
  await topBar(page).getByRole("button", { name: "Idea", exact: true }).click();
  await form(page).getByText("Category and opening question").click();
  const start = form(page).getByLabel("Start from");
  const chosen = start.locator("option:checked");
  const category = form(page).getByLabel("Category", { exact: true });
  const question = form(page).getByLabel("Opening question");

  // With nothing typed, each start brings its own question, also in place of another start's.
  await start.selectOption("Workshop");
  await expect(question).toHaveValue(/^What materials/);
  await start.selectOption("Reuse “Plant shelf”");
  await expect(question).toHaveValue(prompt);
  await start.selectOption("Freeform");
  await expect(question).toHaveValue("");

  // What the owner typed stays, whatever they choose, and the form shows what that was.
  await question.fill("How heavy can it be?");
  for (const [name, its] of [
    ["Electronics", "Electronics"],
    ["Reuse “Plant shelf”", "Home"],
    ["Freeform", "General"],
    ["Workshop", "Workshop"],
  ] as const) {
    await start.selectOption(name);
    await expect(question).toHaveValue("How heavy can it be?");
    await expect(category).toHaveValue(its);
    await expect(chosen).toHaveText(name);
  }
  await shot(page, "own-question");

  // Once the box is empty the same start can be chosen again, and fills it in.
  await question.fill("");
  await expect(chosen).toHaveText("Freeform");
  await start.selectOption("Workshop");
  await expect(question).toHaveValue(/^What materials/);

  // A start's question that the owner changed is theirs too, and is what is saved.
  await question.fill("What materials do I have?");
  await start.selectOption("Software");
  await expect(question).toHaveValue("What materials do I have?");
  await form(page).getByLabel("What's the idea?").fill("Desk lamp");
  await button(form(page), "Add idea").click();
  await expect(form(page)).toHaveCount(0);
  expect(d.entries.at(-1)?.action).toEqual({
    type: "idea",
    title: "Desk lamp",
    category: "Software",
    prompt: "What materials do I have?",
    text: "Desk lamp",
  });
});

test("the backlog has what is planned for later, and the page of the epics says once what Hub sorted (B65, B132)", async ({
  page,
}) => {
  const d = await desk();
  for (const title of ["Tape echo", "Fold flat"]) d.issue(title, { lane: "Later" });
  d.issue("Order the case", { lane: "Later", priority: "High" });
  d.sort();
  await open(page, d);
  await openProject(page);
  // Its Details lead to its ideas, on the page of that project. The choice at the top stays.
  await projectLink(page, "Epics");
  await expect(view(page).getByRole("heading", { level: 1 })).toHaveText("Synth");
  await expect(topBar(page)).toContainText("Only Synth");
  const note =
    "When Hub was updated, it turned 2 issues from Later into ideas. The other one in Later is now planned.";
  await expect(view(page)).toContainText(note);
  await expect(listed(page)).toHaveCount(2);
  await shot(page, "sorted");
  await button(view(page), "Got it").click();
  await expect(view(page).getByText("When Hub was updated")).toHaveCount(0);
  await expect(view(page).locator("[data-pick]").first()).toBeFocused();
  await page.reload();
  await openPicture(page);
  await expect(ideas(page)).toContainText("Tape echo");
  await expect(view(page)).not.toContainText("When Hub was updated");

  // The backlog has the one that Hub left as it was.
  await openProject(page);
  await projectIssues(page);
  await issuesView(page, "Backlog");
  const backlog = part(page, "Backlog");
  await expect(backlog.locator("ol .pick")).toHaveText(["Order the case"]);
  // What Hub kept as an idea says so in its panel.
  await issuesView(page, "List");
  await everyIssue(page);
  await issueRow(page, "Tape echo").click();
  const panel = issue(page);
  await fold(page, "History");
  await expect(panel).toContainText("Hub kept this as an idea during an update");
  await expect(panel).toContainText("Hub");
  await expect(panel).not.toContainText("Migration");
});

test("the owner makes an idea of planned work nobody has started (B65)", async ({ page }) => {
  const d = await desk();
  d.issue("Order the case", { lane: "Next" });
  const begun = d.issue("Wire the jack");
  d.claim(begun, -5);
  await open(page, d);
  await openProject(page);
  await projectIssues(page);
  const panel = issue(page);
  await issueRow(page, "Wire the jack").click();
  await expect(panel.getByRole("heading", { name: "Wire the jack" })).toBeVisible();
  await details(panel);
  await expect(button(panel, "Convert to idea")).toHaveCount(0);
  await issueRow(page, "Order the case").click();
  await expect(panel.getByRole("heading", { name: "Order the case" })).toBeFocused();
  await details(panel);
  await shot(page, "make");
  await button(panel, "Convert to idea").click();
  await expect(panel.getByRole("heading", { name: "Order the case" })).toBeFocused();
  await expect(button(panel, "Convert to idea")).toHaveCount(0);
  expect(d.sent).toMatchObject([{ type: "triage", outcome: "park" }]);
  await issuesView(page, "Backlog");
  await expect(issueRow(page, "Order the case")).toHaveCount(0);
  await openPicture(page);
  await expect(row(page, "Order the case")).toContainText("Your idea");
});
