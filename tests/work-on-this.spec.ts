import { expect, type Locator, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { desk, hears, open, openPicture, sideways } from "./fixtures/idea-page";
import { openRow, pane } from "./fixtures/inbox";
import {
  chooseMore,
  find,
  goTo,
  ideaIn,
  issue,
  ready,
  says as standing,
  view,
} from "./fixtures/nav";

/* The one step for a new bug or an idea (B153, ADR 0077), in the Inbox and in the panel. A stubbed
   desktop answers by the store's rules. Everything in it is made up. */
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const step = (scope: Locator) => scope.getByRole("region", { name: "Work on this?" });
const says = (scope: Locator) => step(scope).getByRole("status");
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/step-${name}.png` });
/** A project with some work, three epics and an idea a coordinator left to the owner. */
async function start() {
  const d = await desk();
  d.delegate();
  const sound = d.issue("Sound engine", { kind: "Epic", lane: "Now" });
  const later = d.issue("Print the case", { kind: "Epic", lane: "Later" });
  d.issue("Tune the filter", { priority: "High" });
  d.issue("Play two notes at once");
  const voice = d.idea("A second voice", "A deeper note under the one you play.", {
    minutes: -9 * 24 * 60,
  });
  d.decide(voice, { outcome: "accept", under: sound, leave: true, note: "It fits here." }, -20);
  return { d, sound, later, voice };
}

test("a plan for work under Later is approved, and nothing says that it starts (W21, B153)", async ({
  page,
}) => {
  const d = await desk();
  d.handsOn();
  const box = d.issue("Print the case", { kind: "Epic", lane: "Next" });
  const lid = d.issue("Shape the lid", { parent: box });
  d.plan(lid, "Draw the lid, then print it", "It has to fit.");
  d.change(box, { lane: "Later" }, -5);
  const { lanes, ...rest } = d.settings();
  const soon = lanes.map((lane) => (lane.id === "Next" ? { ...lane, name: "Soon" } : lane));
  d.settings({ ...rest, lanes: soon });
  await open(page, d);
  await goTo(page, "Inbox");
  await openRow(page, "Shape the lid");
  const once =
    "Builder can start on SY-2 once the epic “Print the case” is under Now or Soon, or you give SY-2 to Builder by name.";
  const yes = button(pane(page), "Approve the plan");
  await expect(yes).toHaveAccessibleDescription(
    `If you approve, ${once} You check the result before it's done.`,
  );
  await expect(button(pane(page), "Approve and start work")).toHaveCount(0);
  await shot(page, "plan-later");
  await yes.click();
  await page.clock.runFor(6_000);
  await expect(bar(page)).toContainText(once);
});

for (const width of [1280, 390])
  test(`the same step settles an idea in the Inbox and in the panel, at ${width} (W21, W22)`, async ({
    page,
  }) => {
    const { d, sound, later, voice } = await start();
    await open(page, d, { width, height: 844 });
    await goTo(page, "Inbox");
    await openRow(page, "A second voice");
    const read = async (scope: Locator, starts: { priority: string; epic: string }) => {
      const priority = step(scope).getByLabel("Priority");
      const epic = step(scope).getByLabel(/^Epic/);
      await expect(priority).toHaveValue(starts.priority);
      await expect(epic).toHaveValue(starts.epic);
      await priority.selectOption("Normal");
      await epic.selectOption(sound);
      await expect(says(scope)).toHaveText(
        "It'll be 2nd in the backlog. Agents can start on it then.",
      );
      await expect(step(scope)).toContainText("Coordinator suggests this");
      await priority.selectOption("High");
      await expect(says(scope)).toHaveText(/^It'll be first in the backlog\./);
      await epic.selectOption(later);
      await expect(step(scope)).not.toContainText("Coordinator suggests this");
      await expect(says(scope)).toHaveText(
        "SY-2 is under Later, so agents leave this alone until you move it to Now or Next.",
      );
      // It doesn't go to the backlog then, and the button says so.
      await expect(button(step(scope), "Add to epic")).toBeVisible();
      await expect(button(step(scope), "Add to backlog")).toHaveCount(0);
      await epic.selectOption("");
      await expect(button(step(scope), "Add to backlog")).toBeVisible();
      await expect(says(scope)).toHaveText(/^It'll be 2nd in the backlog\./);
      expect(await sideways(page)).toBe(0);
    };
    // It starts at the project's own priority, and at the epic that was suggested.
    await read(pane(page), { priority: "Normal", epic: sound });
    await shot(page, `inbox-${width}`);
    // The menu stays in the window, over whatever is around it.
    await button(pane(page), "More to do with this").click();
    for (const name of ["Make it an epic…", "Make it a requirement…"])
      await expect(button(pane(page), name)).toBeInViewport({ ratio: 1 });
    await shot(page, `inbox-menu-${width}`);
    await page.keyboard.press("Escape");

    if (width < 900) await button(pane(page), "Back to the list").click();
    await openPicture(page);
    // On a phone the ideas are one line above the epics.
    if (width < 900) await button(view(page), /^Show the ideas/).click();
    await button(view(page), "A second voice").click();
    await expect(standing(ideaIn(page))).toHaveText(
      "Builder had this idea, and you decide whether agents build it.",
    );
    await expect(ideaIn(page)).toContainText("Coordinator left this to you");
    // What they chose in the Inbox is there as well.
    await read(ideaIn(page), { priority: "High", epic: "" });
    await shot(page, `panel-${width}`);
    await button(ideaIn(page), "Add to backlog").click();
    await expect(bar(page)).toContainText("You added SY-5 to the backlog.");
    expect(d.sent.filter(({ type }) => type === "triage")).toHaveLength(1);
    expect(d.item(voice)).toMatchObject({ priority: "High", parent: null, suggestion: "accepted" });
    // The panel shows the issue it is now, and Undo gives the idea back.
    await expect(ideaIn(page).getByRole("region", { name: "Work on this?" })).toHaveCount(0);
    await expect(issue(page).getByRole("heading", { name: "A second voice" })).toBeFocused();
    await button(bar(page), "Undo").last().click();
    await expect(ideaIn(page)).toContainText("Coordinator left this to you");
    expect(d.item(voice).suggestion).toBe("open");
  });

test("a yes with an epic under Later says that it goes there, in the Inbox as in the panel (B153)", async ({
  page,
}) => {
  const { d, later, voice } = await start();
  const hiss = d.bug("The amp hisses");
  await open(page, d);
  await goTo(page, "Inbox");
  const into = async (scope: Locator) => {
    await step(scope).getByLabel(/^Epic/).selectOption(later);
    await button(step(scope), "Add to epic").click();
  };
  await openRow(page, "The amp hisses");
  await into(pane(page));
  await expect(bar(page)).toContainText("You added SY-6 to SY-2.");
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Undone. SY-6 is waiting for you again.");
  expect(d.item(hiss)).toMatchObject({ suggestion: "open", parent: null });
  await openPicture(page);
  await button(view(page), "A second voice").click();
  await into(ideaIn(page));
  await expect(bar(page)).toContainText("You added SY-5 to SY-2.");
  await button(bar(page), "Undo").last().click();
  await expect(ideaIn(page)).toContainText("Coordinator left this to you");
  await expect(bar(page)).not.toContainText("backlog");
  expect(d.item(voice)).toMatchObject({ suggestion: "open", parent: null });
});

test("an epic needs a lane and says that it's empty, and a question comes with its idea (B153)", async ({
  page,
}) => {
  const { d, voice } = await start();
  await open(page, d);
  await openPicture(page);
  await button(view(page), "A second voice").click();
  const idea = ideaIn(page);
  const top = (await standing(idea).boundingBox())?.y;
  await chooseMore(idea, "Make it an epic…");
  await expect(button(idea, "Make it an epic under Now")).toBeFocused();
  await expect(idea).toContainText("Nobody works on it until it has issues.");
  // The menu that was pressed is gone, and nothing above it has moved.
  await expect(issue(page).locator("h2").first()).toBeInViewport({ ratio: 1 });
  expect((await standing(idea).boundingBox())?.y).toBe(top);
  await shot(page, "epic");
  await page.keyboard.press("Escape");
  await expect(button(idea, "Make it an epic under Now")).toHaveCount(0);
  await expect(button(idea, "More to do with this")).toBeFocused();
  await chooseMore(idea, "Make it an epic…");
  await button(idea, "Make it an epic under Next").click();
  await expect(bar(page)).toContainText("You made SY-5 an epic.");
  await button(bar(page), "Undo").last().click();
  await expect(idea).toBeVisible();
  expect(d.item(voice)).toMatchObject({ kind: "Issue", suggestion: "open" });
});

test("a question about an idea goes to whoever had it, with its number, and it stays an idea (B153)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [{ name: "App" }];
      ({ id } = hub.idea("Softer attack") as unknown as { id: string });
    },
  });
  await ready(page);
  await find(page, "ra-1");
  await chooseMore(ideaIn(page), "Ask something first…");
  // It is written on the idea itself, to the agent that had it (B150).
  const talk = issue(page).locator(".sheet-talk");
  const form = talk.getByRole("form", { name: "Write about this issue" });
  await expect(form.getByRole("textbox")).toBeFocused();
  await expect(form.getByRole("checkbox", { name: "I need an answer" })).toBeChecked();
  await expect(form).toContainText("App will see this.");
  await shot(page, "ask");
  await form.getByRole("textbox").fill("Which knob would set it?");
  await button(form, "Send").click();
  await expect(talk.getByRole("list", { name: "Messages about this" })).toContainText(
    "Waiting for App to answer",
  );
  // It is there the next time, and nothing about the idea was decided.
  await goTo(page, "Agents");
  await find(page, "ra-1");
  await expect(ideaIn(page)).toBeVisible();
  await expect(talk).toContainText("Which knob would set it?");
  const { work } = hub.list().projects[0]?.history.at(-1) ?? {};
  expect(work).toMatchObject({ type: "create", item: { id } });
  // A new topic is about nothing until the owner says so.
  await goTo(page, "Messages");
  await button(view(page), "New topic").click();
  const topic = view(page).getByRole("complementary", { name: "New topic" });
  await expect(topic.getByLabel("Title")).toHaveValue("");
  hub.close();
});

test("what the owner chose stays when an agent writes, and waits until they read that (W21)", async ({
  page,
}) => {
  const { d, voice } = await start();
  await open(page, d);
  await openPicture(page);
  await button(view(page), "A second voice").click();
  const idea = ideaIn(page);
  await step(idea).getByLabel("Priority").selectOption("Low");
  await step(idea).getByLabel(/^Epic/).selectOption("");
  await step(idea).getByLabel(/^Epic/).focus();
  // Other work comes in, which this doesn't depend on.
  d.bug("Loud hum", "It hums.");
  await hears(page);
  await expect(step(idea).getByLabel("Priority")).toHaveValue("Low");
  await expect(step(idea).getByLabel(/^Epic/)).toBeFocused();
  // And a word on the idea itself, which they read first.
  d.decide(voice, { outcome: "park", note: "I'd wait a year." }, 1, "Builder");
  await hears(page);
  await expect(idea).toContainText("Builder changed this while you had it open.");
  await expect(button(idea, "Add to backlog")).toHaveAttribute("aria-disabled", "true");
  await button(idea, "Add to backlog").click({ force: true });
  expect(d.sent).toEqual([]);
  await button(idea, "Show it").click();
  await expect(idea).toContainText("I'd wait a year.");
  await expect(step(idea).getByLabel("Priority")).toHaveValue("Low");
  await button(idea, "Add to backlog").click();
  await expect.poll(() => d.item(voice).priority).toBe("Low");
});
