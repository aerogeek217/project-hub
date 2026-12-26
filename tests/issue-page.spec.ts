import { expect, type Locator, type Page, test } from "@playwright/test";
import { openRow, pane } from "./fixtures/inbox";
import type { InboxHub } from "./fixtures/inbox-hub";
import { openInbox } from "./fixtures/inbox-page";
import { allSaid, details, find, goTo, issue, says, status, strip, work } from "./fixtures/nav";

/* One page for an issue (B181, W30, ADR 0088), on one made-up issue of each kind. */

const wide = { width: 1440, height: 900 };
type Kinds = NonNullable<InboxHub["issues"]>;
async function open(page: Page, size = wide, first?: (hub: InboxHub, kinds: Kinds) => void) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const before = (hub: InboxHub) => {
    if (hub.issues) first?.(hub, hub.issues);
  };
  const hub = await openInbox(page, { every: false, kinds: true, size, before });
  if (!hub.issues) throw Error("No issues");
  return { hub, errors, ...hub.issues };
}
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const box = (scope: Locator) =>
  scope.getByRole("form", { name: "Write about this issue" }).getByRole("textbox").first();
/** Everything of it can be seen, without scrolling. */
const inView = (one: Locator) => expect(one).toBeInViewport({ ratio: 1 });
const nothing = "and you have nothing to do.";

test("each kind of issue says in color, by its status and in a sentence who has to act (W30)", async ({
  page,
}) => {
  const at = await open(page);
  const kinds = [
    ["todo", "To do", "Not started", "idle", `This starts when ${at.base.key} `],
    ["work", "Doing", "With Builder", "agent", `Builder is working on this, ${nothing}`],
    ["check", "Review", "Your turn", "you", "Builder finished this, and you have to review it."],
    [
      "other",
      "Review",
      "With a coordinator",
      "agent",
      `A coordinator reviews what Builder finished`,
    ],
    [
      "back",
      "Doing",
      "With Builder",
      "agent",
      `You sent this back, Builder has to fix it, ${nothing}`,
    ],
    ["done", "Done", "Finished", "done", "You approved this"],
    ["bug", "New", "Your turn", "you", "Builder found this bug, and you decide whether agents"],
    ["idea", "New", "Your turn", "you", "Builder had this idea, and you decide whether agents"],
  ] as const;
  for (const [kind, stage, turn, tone, sentence] of kinds) {
    const { key, title } = at[kind];
    await find(page, key);
    const top = strip(issue(page));
    await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
    await expect(issue(page).locator(".sheet")).toHaveAttribute("data-tone", tone);
    if (stage === "New") await expect(top.locator(".sheet-status")).toHaveText(stage);
    else await expect(status(page).locator("option:checked")).toHaveText(stage);
    await expect(top.locator(".sheet-turn")).toHaveText(turn);
    await expect(says(issue(page))).toContainText(sentence);
    // Nobody has to scroll or open anything to see that or to write something.
    await inView(top);
    await inView(box(issue(page)));
  }
  expect(at.errors).toEqual([]);
});

test("what waits looks the same and is answered in both places (W22, W30)", async ({ page }) => {
  const at = await open(page);
  const seen = async (scope: Locator) => ({
    says: await strip(scope).innerText(),
    work: await scope.locator(".sheet-work").innerText(),
  });
  for (const { key, title } of [at.check, at.bug, at.idea]) {
    await goTo(page, "Inbox");
    await openRow(page, title);
    await expect(pane(page).getByRole("heading", { name: title })).toBeVisible();
    const there = await seen(pane(page));
    await goTo(page, "Issues");
    await find(page, key);
    await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
    expect(await seen(issue(page))).toEqual(there);
  }
  // What was done, how to test it and what they should see, with the answer above that.
  await find(page, at.check.key);
  const work = issue(page).locator(".sheet-work");
  for (const one of ["What changed", "How to test"])
    await expect(work.getByRole("heading", { name: one })).toBeVisible();
  await expect(work).toContainText("What you should see");
  await expect(work).toContainText("Second try. You wrote");
  await expect(work).toContainText("Put it under the clock instead.");
  await button(strip(issue(page)), "Approve and close").click();
  await expect(strip(issue(page))).toContainText("Your answer is being saved.");
  await expect(strip(issue(page))).toContainText("You approved this", { timeout: 15_000 });
  await expect(status(page).locator("option:checked")).toHaveText("Done");
  await expect(button(issue(page), "Undo").first()).toBeVisible();
});

test("the full width and back lose nothing that was typed or chosen (W30)", async ({ page }) => {
  const at = await open(page);
  const check = async (scope: Locator, back: string) => {
    const form = strip(scope).getByRole("textbox").first();
    await box(scope).fill("Is the banner blue at night too?");
    await scope.getByRole("checkbox", { name: "I need an answer" }).check();
    await button(strip(scope), "Send back to fix…").click();
    await form.fill("The hour is wrong.");
    const kept = async () => {
      await expect(form).toHaveValue("The hour is wrong.");
      await expect(box(scope)).toHaveValue("Is the banner blue at night too?");
      await expect(scope.getByRole("checkbox", { name: "I need an answer" })).toBeChecked();
    };
    const narrow = (await scope.boundingBox())?.width ?? 0;
    await button(scope, "Full width").click();
    await kept();
    expect((await scope.boundingBox())?.width).toBeGreaterThan(narrow + 300);
    // The conversation is beside the work now, and all of it is there.
    const [left, right] = await Promise.all(
      [".sheet-work", ".sheet-talk"].map((one) => scope.locator(one).boundingBox()),
    );
    expect(right?.x).toBeGreaterThanOrEqual((left?.x ?? 0) + (left?.width ?? 0) - 1);
    await expect(scope.locator(".sheet-talk")).toContainText("better one warning too many");
    await button(scope, back).click();
    await kept();
    expect((await scope.boundingBox())?.width).toBe(narrow);
  };
  await find(page, at.check.key);
  await check(issue(page), "Beside the page");
  await page.reload();
  await openRow(page, at.check.title);
  await check(pane(page), "Beside the list");
  expect(at.errors).toEqual([]);
});

test("Details has what is rarely needed, and says when something in it is new (W30)", async ({
  page,
}) => {
  const { hub, work: rain } = await open(page);
  await find(page, rain.key);
  await details(issue(page));
  const rest = issue(page).getByRole("region", { name: "Details" });
  await expect(rest.getByRole("heading", { name: rain.title })).toBeVisible();
  for (const one of ["History", "Files it changes", "Who's working on this", "About this issue"])
    await expect(rest.locator("details.fold[open] > summary", { hasText: one })).toHaveCount(1);
  // Where it stands and the box to write in stay.
  await inView(strip(issue(page)));
  await inView(box(issue(page)));
  await expect(issue(page).locator(".sheet-work")).toBeHidden();
  await work(issue(page));
  await expect(issue(page).locator(".sheet-work")).toBeVisible();
  await expect(button(issue(page), "Details")).toBeVisible();
  await button(issue(page), "Close").click();

  const note = "The total of the day is right as well.";
  hub.synth.act({ type: "progress", id: rain.id, note } as never, 0, "Builder");
  hub.changed();
  await find(page, rain.key);
  await expect(issue(page)).toContainText(note);
  await expect(button(issue(page), "Details 1 new")).toBeVisible();
  await details(issue(page));
  await work(issue(page));
  await expect(button(issue(page), "Details")).toBeVisible();
});

test("an issue that the sentence names opens from there, and Back returns (W30)", async ({
  page,
}) => {
  const { todo, base } = await open(page);
  await find(page, todo.key);
  await button(strip(issue(page)), base.key).click();
  await expect(issue(page).getByRole("heading", { name: base.title })).toBeVisible();
  await button(issue(page), "Back to the issue before").click();
  await expect(issue(page).getByRole("heading", { name: todo.title })).toBeVisible();
});

test("an idea is asked for its priority and its epic once (B153, B181)", async ({ page }) => {
  const { bug, idea } = await open(page);
  for (const { key, title } of [bug, idea]) {
    await find(page, key);
    await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
    for (const name of [/^Priority/, /^Epic/])
      await expect(issue(page).getByRole("combobox", { name })).toHaveCount(1);
  }
});

test("what agents do while the owner types leaves the top and their words (W28, W30)", async ({
  page,
}) => {
  const { hub, work: rain, check, errors } = await open(page);
  const verify = { changed: "The total of the day is right.", test: "Let it rain." };
  const sends = (id: string) => {
    hub.synth.act({ type: "review", id, note: "Ready", release: true, verify } as never, 0, by);
    hub.changed();
  };
  const by = "Builder";
  await find(page, rain.key);
  await box(issue(page)).fill("Does it count snow?");
  sends(rain.id);
  await expect(says(issue(page))).toContainText("A coordinator reviews what Builder finished");
  await inView(says(issue(page)));
  await expect(box(issue(page))).toHaveValue("Does it count snow?");
  // A newer version of what they are sending back is one thing that waits, and not two.
  await find(page, check.key);
  await button(strip(issue(page)), "Send back to fix…").click();
  const why = strip(issue(page)).getByRole("textbox").first();
  await why.fill("The hour is wrong.");
  hub.synth.deliver(check.id, 0, { verify });
  hub.changed();
  await expect(strip(issue(page))).toContainText("Builder sent a newer version.");
  await expect(why).toHaveValue("The hour is wrong.");
  await expect(issue(page).getByText("Also waits for you")).toHaveCount(0);
  await expect(issue(page).getByText("The hour is wrong.")).toHaveCount(1);
  await button(strip(issue(page)), "Show it").click();
  await expect(issue(page).locator(".sheet-work")).toContainText(verify.changed);
  await expect(why).toHaveValue("The hour is wrong.");
  expect(errors).toEqual([]);
});

test("a reason goes along to a newer version that an agent is to check (B60, W28)", async ({
  page,
}) => {
  const { hub } = await open(page);
  const reviewer = { kind: "Agent", name: "Coordinator" };
  hub.shelf.connect();
  const id = hub.shelf.issue("Oil the hinges", { reviewer });
  const verify = { changed: "The hinges are quiet.", test: "Open the door." };
  hub.shelf.deliver(id, -30, { verify });
  hub.changed();
  await goTo(page, "Issues");
  await expect(page.getByText("Oil the hinges").first()).toBeVisible();
  await find(page, "MS-1");
  const top = strip(issue(page));
  await button(top, "Review it myself").click();
  await button(top, "Send back to fix…").click();
  const why = top.getByRole("textbox").first();
  await why.fill("The left one still squeaks.");
  hub.shelf.deliver(id, 0, { verify: { ...verify, changed: "The left one is quiet too." } });
  hub.changed();
  await button(top, "Show it").click();
  await expect(issue(page).locator(".sheet-work")).toContainText("The left one is quiet too.");
  await expect(why).toHaveValue("The left one still squeaks.");
});

test("what was typed on a question stays when it is answered elsewhere (W28)", async ({ page }) => {
  const { hub, work: rain } = await open(page);
  const request = hub.synth.ask(rain.id, "Millimetres or inches?", 0, true);
  hub.changed();
  await find(page, rain.key);
  await issue(page).getByRole("radio", { name: "Yes" }).check();
  const why = issue(page).locator(".sheet-work").getByRole("textbox").last();
  await why.fill("As the weather service has it");
  const decision = { id: crypto.randomUUID() };
  const metric = { type: "answer", id: rain.id, request, outcome: "answered", choice: 0, decision };
  hub.synth.act(metric as never, 0);
  hub.changed();
  await expect(button(strip(issue(page)), "Close")).toBeVisible();
  await expect(why).toHaveValue("As the weather service has it");
});

for (const where of ["panel", "Inbox"])
  test(`what was typed for one check is there for the next, whoever has that, ${where} (W28)`, async ({
    page,
  }) => {
    const verify = { changed: "The numbers are right.", test: "Count them." };
    let request = "";
    let hinges = "";
    const { hub, other } = await open(page, wide, ({ synth, shelf }, { other: { id } }) => {
      synth.act({ type: "ownerCheck", id, on: true } as never, -2);
      request = synth.deliver(id, -1, { verify });
      shelf.connect();
      hinges = shelf.issue("Oil the hinges");
      shelf.deliver(hinges, -30, { verify });
    });
    const one = where === "panel" ? issue(page) : pane(page);
    const top = strip(one);
    const show = async (key: string, title: string) => {
      if (where === "panel") return find(page, key);
      await openRow(page, title);
    };
    // Checker's check becomes the owner's, with the reason in the form that sends it back.
    await show(other.key, other.title);
    await button(top, "Send back to fix…").click();
    await top.getByRole("textbox").first().fill("One is missing.");
    const approve = { type: "answer", id: other.id, request, outcome: "approved" };
    hub.synth.act(approve as never, 0, "Checker");
    hub.changed();
    await button(top, "Show it").click();
    await expect(says(one)).toContainText("and you have to review it.");
    await expect(top.getByRole("textbox").first()).toHaveValue("One is missing.");
    // The owner's becomes an agent's, whose form has no place for the title of a bug.
    await show("MS-1", "Oil the hinges");
    await button(top, "Send back to fix…").click();
    await top.getByRole("textbox").first().fill("The left one squeaks.");
    await top.getByRole("textbox", { name: "Title of the bug" }).fill("Left hinge squeaks");
    hub.shelf.change(hinges, { reviewer: { kind: "Agent", name: "Coordinator" } }, 0);
    hub.shelf.deliver(hinges, 0, { verify });
    hub.changed();
    await button(top, "Show it").click();
    await expect(top.getByRole("textbox").first()).toHaveValue("The left one squeaks.");
    await expect(one.getByText("Left hinge squeaks")).toHaveCount(1);
  });

test("what was typed for a check that is over is on the page until it's discarded (W28)", async ({
  page,
}) => {
  let request = "";
  const { hub, other } = await open(page, wide, ({ synth }, { other: { id } }) => {
    request = synth.deliver(id, -1, { verify: { changed: "All of it." } });
  });
  await find(page, other.key);
  const top = strip(issue(page));
  await button(top, "Review it myself").click();
  await button(top, "Send back to fix…").click();
  await top.getByRole("textbox").first().fill("One is missing.");
  hub.synth.act({ type: "return", id: other.id, request, note: "Not yet" } as never, 0, "Checker");
  hub.changed();
  await button(top, "Close").click();
  await expect(says(issue(page))).toContainText("Checker sent this back");
  await expect(issue(page).getByText("One is missing.")).toHaveCount(1);
  // What they type for a question that somebody else answers comes beside it.
  const asked = hub.synth.ask(other.id, "Which font?", 0);
  hub.changed();
  await issue(page).getByRole("radio", { name: "Yes" }).check();
  await issue(page).locator(".sheet-work").getByRole("textbox").last().fill("As on the box");
  hub.synth.act({ type: "answer", id: other.id, request: asked, outcome: "dismissed" } as never, 0);
  hub.changed();
  await button(top, "Close").click();
  await expect(issue(page).getByText("As on the box")).toHaveCount(1);
  await expect(issue(page).getByText("One is missing.")).toHaveCount(1);
  await button(issue(page), "Discard").first().click();
  await expect(issue(page).getByText("As on the box")).toHaveCount(0);
  await button(issue(page), "Discard").click();
  await expect(issue(page).getByText("One is missing.")).toHaveCount(0);
});

test("what was typed for a check that is over stands once in the Inbox too (W28)", async ({
  page,
}) => {
  const { hub, check } = await open(page);
  await openRow(page, check.title);
  const one = pane(page);
  await button(strip(one), "Send back to fix…").click();
  await strip(one).getByRole("textbox").first().fill("The hour is wrong.");
  const by = { type: "close", id: check.id, note: "Read it" };
  hub.synth.act(by as never, 0);
  hub.changed();
  await expect(says(one)).toContainText("nobody has to do anything");
  await expect(one.getByText("The hour is wrong.")).toHaveCount(1);
  await button(one, "Discard").click();
  await expect(one.getByText("The hour is wrong.")).toHaveCount(0);
});

for (const where of ["panel", "Inbox"])
  test(`what was typed for work finished by hand goes along to the check after it, ${where} (W28)`, async ({
    page,
  }) => {
    const verify = { changed: "The left one is oiled.", test: "Listen to it." };
    let id = "";
    const { hub } = await open(page, wide, ({ shelf }) => {
      id = shelf.issue("Oil the hinges");
      shelf.claim(id, -40);
      shelf.act({ type: "release", id } as never, -35, "Builder");
      shelf.change(id, { stage: "Review" }, -30);
    });
    const one = where === "panel" ? issue(page) : pane(page);
    const top = strip(one);
    const why = top.getByRole("textbox").first();
    if (where === "panel") await find(page, "MS-1");
    else await openRow(page, "Oil the hinges");
    await button(top, "Send back to fix…").click();
    await why.fill("The left one squeaks.");
    hub.shelf.deliver(id, 0, { verify });
    hub.changed();
    await expect(top).toContainText("Builder finished this again.");
    await expect(why).toHaveValue("The left one squeaks.");
    await button(top, "Show it").click();
    await expect(one.locator(".sheet-work")).toContainText(verify.changed);
    await expect(why).toHaveValue("The left one squeaks.");
    await expect(one.getByText("The left one squeaks.")).toHaveCount(1);
  });

test("a reason for a new bug is on the page once an agent has decided, until it's discarded (W28)", async ({
  page,
}) => {
  let id = "";
  const { hub } = await open(page, wide, ({ shelf }) => {
    shelf.connect();
    shelf.delegate();
    id = shelf.bug("The moon rises twice", "On the 29th.", { minutes: -5 });
  });
  await find(page, "MS-1");
  const one = issue(page);
  await button(strip(one), "Add a reason").click();
  await strip(one).getByRole("textbox").first().fill("Only in leap years.");
  hub.shelf.decide(id, { outcome: "park", note: "After summer" }, 0);
  hub.changed();
  await button(strip(one), "Show it").click();
  await expect(says(one)).toContainText("Coordinator kept this for later");
  await expect(one.getByText("Coordinator wrote:")).toBeVisible();
  await expect(one.getByText("Only in leap years.")).toHaveCount(1);
  await button(one, "Discard").click();
  await expect(one.getByText("Only in leap years.")).toHaveCount(0);
});

test("a newer version waits until the owner's answer is saved or refused (B60, W30)", async ({
  page,
}) => {
  const { hub, check, work: rain, bug } = await open(page);
  await find(page, check.key);
  const top = strip(issue(page));
  await button(top, "Approve and close").click();
  hub.synth.deliver(check.id, 0, { verify: { changed: "The hour is right.", test: "Look." } });
  hub.synth.change(bug.id, { title: "Rain counts double" }, 0);
  hub.changed();
  // Until Hub knows what became of their answer, nothing else asks them for one, also when they
  // come back to it. The other title shows that the page has the newer version.
  await expect(page.getByText("Rain counts double").first()).toBeVisible();
  for (const again of [false, true]) {
    if (again) await find(page, rain.key);
    if (again) await find(page, check.key);
    await expect(says(issue(page))).toHaveText("You answered this.");
    await expect(button(issue(page), /^Approve/)).toHaveCount(0);
  }
  await goTo(page, "Inbox");
  const list = page.locator(".ip-list").getByRole("button", { name: check.title });
  await expect(list).toHaveCount(0);
  await expect(list).toHaveCount(1, { timeout: 15_000 });
  await goTo(page, "Issues");
  await find(page, check.key);
  await expect(button(top, "Approve and close")).toBeVisible({ timeout: 15_000 });
  await expect(issue(page).locator(".sheet-work")).toContainText("The hour is right.");
});

test("work handed to the owner in the Inbox says once that they go on with it (W22)", async ({
  page,
}) => {
  await open(page, wide, ({ shelf }) => {
    const id = shelf.issue("Oil the hinges");
    shelf.claim(id, -21);
    const worker = { kind: "Human", name: "Owner" };
    shelf.act({ type: "handoff", id, worker, note: "Needs a can" } as never, -20, "Builder");
  });
  await openRow(page, "Oil the hinges");
  const one = pane(page);
  await expect(one.getByText("Needs a can")).toHaveCount(1);
  await button(strip(one), "Go on with it").click();
  await expect(says(one)).toContainText("You're working on this until", { timeout: 15_000 });
  await expect(one.getByText("Needs a can")).toHaveCount(1);
  await expect(one.getByText("leaves the Inbox once")).toHaveCount(0);
  await expect(one.getByText("isn't waiting for you any more")).toHaveCount(0);
  await button(strip(one), "Stop working on this").click();
  await expect(says(one)).toContainText("You stopped working on this", { timeout: 15_000 });
});

test("a question beside finished work stands once and is answered on the same page (W22, W30)", async ({
  page,
}) => {
  const { hub, check } = await open(page, wide, ({ synth }, { check: { id } }) => {
    synth.ask(id, "Which clock?", 0);
  });
  await openRow(page, check.title);
  const one = pane(page);
  await expect(says(one)).toContainText("and you have to review it.");
  await expect(one.getByText("Which clock?")).toHaveCount(1);
  await expect(one.locator(".sheet-also")).toHaveCount(0);
  await button(one, "Answer it").click();
  await expect(says(one)).toHaveText("Builder asked you a question, and you have to answer it.");
  await expect(one.getByRole("radio", { name: "Yes" })).toBeVisible();
  // The work is one click away again.
  await one.locator(".sheet-also").getByRole("button", { name: check.title }).click();
  await expect(says(one)).toContainText("and you have to review it.");
  // It opens as well while the line about a newer version stops the answers.
  await goTo(page, "Issues");
  await find(page, check.key);
  const panel = issue(page);
  await panel.locator(".sheet-also").getByRole("button", { name: check.title }).click();
  hub.synth.deliver(check.id, 0, { verify: { changed: "The hour is right.", test: "Look." } });
  hub.changed();
  await expect(strip(panel)).toContainText("Builder sent a newer version.");
  await expect(panel.getByText("Which clock?")).toHaveCount(1);
  await button(panel, "Answer it").click();
  await expect(says(panel)).toHaveText("Builder asked you a question, and you have to answer it.");
});

test("a message not sent in the Inbox is found again once its issue is done (W28)", async ({
  page,
}) => {
  const { check } = await open(page);
  await openRow(page, check.title);
  await box(pane(page)).fill("Paint the banner green, please.");
  const left = page.getByText("isn't sent yet. It's still there.");
  // While its page is open there, the box says so itself.
  await expect(left).toHaveCount(0);
  await button(strip(pane(page)), "Approve and close").click();
  await expect(left).toBeVisible({ timeout: 15_000 });
  await left.getByRole("button", { name: check.title }).click();
  await expect(box(issue(page))).toHaveValue("Paint the banner green, please.");
  await box(issue(page)).fill("");
  await button(issue(page), "Close").click();
  await expect(left).toHaveCount(0);
});

test("the priority of a new bug stays chosen while the owner looks elsewhere (B153)", async ({
  page,
}) => {
  const { bug, idea } = await open(page);
  const priority = issue(page).getByRole("combobox", { name: /^Priority/ });
  await find(page, bug.key);
  await priority.selectOption("Low");
  await find(page, idea.key);
  await expect(priority).not.toHaveValue("Low");
  await find(page, bug.key);
  await expect(priority).toHaveValue("Low");
});

test("a question written on an issue is answered where it stands (B150)", async ({ page }) => {
  const { hub, work: rain } = await open(page);
  const asks = { kind: "question", to: { kind: "Owner" } };
  hub.say(hub.synth, rain.id, "Is blue all right?", "Builder", asks);
  hub.changed();
  await find(page, rain.key);
  await expect(says(issue(page))).toHaveText(/Builder asked you something here/);
  await expect(button(strip(issue(page)), "Review")).toHaveCount(0);
  await button(strip(issue(page)), "Answer").click();
  await expect(
    issue(page).locator(".sheet-talk .talk-text", { hasText: "Is blue all right?" }),
  ).toBeVisible();
  await expect(issue(page).locator(".sheet-talk form textarea:focus")).toHaveCount(1);
});

test("finished work on hold can go back and isn't approved (W30)", async ({ page }) => {
  const { hub, check, other } = await open(page);
  for (const { id, key } of [check, other]) {
    hub.synth.act({ type: "hold", id, reason: "Wait for the new display" } as never, 0);
    hub.changed();
    await find(page, key);
    const top = strip(issue(page));
    await expect(says(issue(page))).toContainText("Builder finished this, but it's on hold");
    await expect(button(top, "Take off hold")).toBeVisible();
    await expect(button(top, "Send back to fix…")).toBeVisible();
    await expect(button(issue(page), /^Approve/)).toHaveCount(0);
    await expect(issue(page).getByRole("heading", { name: "How to test" })).toBeVisible();
    await expect(issue(page).getByText("Wait for the new display")).toHaveCount(1);
  }
});

for (const where of ["panel", "Inbox"])
  test(`finished work on hold is found beside a question and can go back, ${where} (W30)`, async ({
    page,
  }) => {
    const { hub, check, work: rain } = await open(page);
    // Finished by hand, it has no check that an agent asked for.
    hub.synth.act({ type: "release", id: rain.id } as never, 0, "Builder");
    hub.synth.change(rain.id, { stage: "Review" }, 0);
    hub.changed();
    const one = where === "panel" ? issue(page) : pane(page);
    const top = strip(one);
    for (const { id, key, title } of [check, rain]) {
      if (where === "panel") await find(page, key);
      else await openRow(page, title);
      if (id === rain.id) await button(top, "Review it myself").click();
      await button(top, "Send back to fix…").click();
      await top.getByRole("textbox").first().fill("The hour is wrong.");
      hub.synth.act({ type: "hold", id, reason: "Wait for the new display" } as never, 0);
      hub.synth.ask(id, "Which clock?", 0);
      hub.changed();
      await expect(says(one)).toContainText("it's on hold");
      await expect(top.getByRole("textbox").first()).toHaveValue("The hour is wrong.");
      if (where === "Inbox") {
        // A filter that it fits leaves it open.
        const kind = page.getByRole("combobox", { name: "Kind" });
        await kind.selectOption("Review");
        await expect(says(one)).toContainText("it's on hold");
        await kind.selectOption("");
      }
      await button(one, "Answer it").click();
      await expect(says(one)).toHaveText(
        "Builder asked you a question, and you have to answer it.",
      );
      const done = one.locator(".sheet-also").getByRole("button", { name: title });
      await done.click();
      await expect(top.getByRole("textbox").first()).toHaveValue("The hour is wrong.");
      await expect(button(one, /^Approve/)).toHaveCount(0);
      await button(top, "Send back").click();
      await expect.poll(() => hub.synth.item(id).stage, { timeout: 15_000 }).toBe("Doing");
    }
  });

for (const where of ["panel", "Inbox"])
  test(`what goes on hold while it is open keeps its buttons and what was typed, ${where} (W22, W28, W30)`, async ({
    page,
  }) => {
    const { hub, check } = await open(page);
    const one = where === "panel" ? issue(page) : pane(page);
    if (where === "panel") await find(page, check.key);
    else await openRow(page, check.title);
    const top = strip(one);
    const why = top.getByRole("textbox").first();
    const hold = () => {
      const reason = "Wait for the new display";
      hub.synth.act({ type: "hold", id: check.id, reason } as never, 0);
    };
    await button(top, "Send back to fix…").click();
    await why.fill("The hour is ");
    hold();
    hub.changed();
    await page.keyboard.type("wrong.", { delay: 150 });
    await expect(says(one)).toContainText("Builder finished this, but it's on hold");
    await expect(why).toHaveValue("The hour is wrong.");
    await expect(why).toBeFocused();
    await expect(top.locator(".stop-line")).toBeEmpty();
    await button(top, "Take off hold").click();
    await expect(says(one)).toHaveText("Builder finished this, and you have to review it.");
    await expect(why).toHaveValue("The hour is wrong.");
    // A newer version that is on hold when they ask for it can be read and sent back as well.
    const verify = { changed: "The hour is the one of the station.", test: "Look at the banner." };
    hub.synth.deliver(check.id, 0, { verify });
    hold();
    hub.changed();
    await button(top, "Show it").click();
    await expect(one.locator(".sheet-work")).toContainText(verify.changed);
    await expect(why).toHaveValue("The hour is wrong.");
    await expect(button(top, "Take off hold")).toBeEnabled();
    await button(top, "Send back").click();
    await expect.poll(() => hub.synth.item(check.id).stage, { timeout: 15_000 }).toBe("Doing");
  });

test("of two questions on one issue the second opens once the first is answered (W22)", async ({
  page,
}) => {
  const { hub, work: rain } = await open(page);
  hub.synth.ask(rain.id, "Millimetres or inches?", -2, true);
  hub.synth.ask(rain.id, "A total for the week too?", -1, true);
  hub.changed();
  await goTo(page, "Inbox");
  await page.getByRole("combobox", { name: "Kind" }).selectOption("Decision");
  await openRow(page, "Millimetres or inches?");
  const one = pane(page);
  await expect(one.getByText("Also waits for you:")).toBeVisible();
  await one.getByRole("radio", { name: "Yes" }).check();
  await button(strip(one), "Answer").click();
  await expect(one.locator(".sheet-work")).toContainText("A total for the week too?");
  await expect(strip(one).locator(".sheet-turn")).toHaveText("Your turn");
  await expect(one.getByText("Millimetres or inches?")).toHaveCount(0);
});

test("a new bug that somebody else answered says so once (W21, W30)", async ({ page }) => {
  const { hub, bug } = await open(page);
  // One that the coordinator may decide, and does while the owner reads it.
  hub.shelf.connect();
  hub.shelf.delegate();
  const fresh = hub.shelf.bug("The moon rises twice", "On the 29th.", { minutes: -5 });
  await find(page, bug.key);
  const one = issue(page);
  await expect(one.getByRole("combobox", { name: /^Priority/ })).toHaveCount(1);
  hub.synth.act({ type: "hold", id: bug.id, reason: "Wait for the vendor" } as never, 0);
  hub.changed();
  await expect(strip(one)).toContainText("Nobody starts on it while it's on hold.");
  await find(page, "MS-1");
  await expect(strip(one)).toContainText("Work on this?");
  hub.shelf.decide(fresh, { outcome: "accept", note: "Fix this one next" }, 0);
  hub.changed();
  await expect(button(strip(one), "Show it")).toHaveCount(1);
  await expect(one.getByRole("combobox", { name: /^Priority/ })).toHaveCount(1);
  await button(strip(one), "Show it").click();
  await expect(says(one)).toContainText("Nobody has started on this yet");
});

test("the owner stops what they took for themselves at the top (W30)", async ({ page }) => {
  const { hub, base } = await open(page);
  const worker = { kind: "Human", name: "Owner" };
  hub.synth.act({ type: "claim", id: base.id, worker } as never, 0);
  hub.changed();
  await find(page, base.key);
  await expect(says(issue(page))).toContainText("You're working on this until");
  await button(strip(issue(page)), "Stop working on this").click();
  await expect(says(issue(page))).toContainText("You stopped working on this");
  await expect(issue(page).getByText("Nobody has this yet.")).toBeVisible();
});

test("Tab goes from the title to the top, and the focus is never lost (W30)", async ({ page }) => {
  const { check } = await open(page);
  await find(page, check.key);
  const name = issue(page).getByRole("heading", { name: check.title });
  await expect(name).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(status(page)).toBeFocused();
  // A window this narrow has no room for the button that has the focus.
  await button(issue(page), "Full width").focus();
  await page.setViewportSize({ width: 740, height: 900 });
  await expect(name).toBeFocused();
  // The same in the Inbox, and once a popup that was open meanwhile has closed.
  await page.setViewportSize(wide);
  await goTo(page, "Inbox");
  await openRow(page, check.title);
  await button(pane(page), "Full width").focus();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.setViewportSize({ width: 740, height: 900 });
  await page.waitForTimeout(600);
  await page.keyboard.press("Escape");
  await expect(pane(page).getByRole("heading", { name: check.title })).toBeFocused();
});

for (const [width, height] of [
  [390, 640],
  [1280, 720],
] as const)
  test(`what has the focus is in view at ${width}x${height} (W30)`, async ({ page }) => {
    const { hub, check, errors } = await open(page);
    const seen = async (one: Locator, key: string) => {
      // Every part of it can be seen, and nothing lies over it.
      const hides = await one.evaluate(() => {
        const at = document.activeElement;
        const sheet = at?.closest(".sheet");
        if (!at || !sheet) return undefined;
        const { top, bottom, left, width } = at.getBoundingClientRect();
        const over = [top + 3, bottom - 3].filter((y) => {
          const there = document.elementFromPoint(left + width / 2, y);
          return !there || !(at.contains(there) || there.contains(at) || there.closest("label"));
        });
        return over.length ? `${at.tagName} ${at.textContent?.slice(0, 40)}` : "";
      });
      expect(hides, key).toBeFalsy();
      return hides !== undefined;
    };
    await find(page, check.key);
    const one = issue(page);
    await button(strip(one), "Send back to fix…").click();
    await strip(one).getByRole("textbox").first().fill("The hour is wrong.");
    await page.setViewportSize({ width, height });
    // What came while they were writing stands on the box, and lies over nothing either.
    hub.synth.ask(check.id, "Which clock?", 0);
    hub.synth.change(check.id, { title: "Show a storm in red" }, 0, "Builder");
    hub.changed();
    await expect(one.getByText("changed this while you were writing")).toBeInViewport();
    for (const key of ["Shift+Tab", "Tab"]) {
      if (key === "Tab") await one.getByRole("heading", { level: 2 }).focus();
      else await box(one).focus();
      for (let i = 0; i < 24; i++) {
        await page.keyboard.press(key);
        if (!(await seen(one, `${key} ${i}`))) break;
      }
    }
    expect(errors).toEqual([]);
  });

for (const width of [1100, 1024, 960, 900, 390])
  test(`nothing at the top covers anything at ${width} wide (W30)`, async ({ page }) => {
    const { check } = await open(page, { width, height: 800 });
    const apart = async (scope: Locator) => {
      const hits = await scope.locator(".sheet-head").evaluate((top) => {
        const seen = [...top.querySelectorAll("button, .panel-id, p > *, .ip-place")]
          .filter((one) => one.checkVisibility() && one.clientWidth + one.scrollWidth > 0)
          .map((one) => ({ one, at: one.getBoundingClientRect() }));
        return seen.flatMap(({ one: a, at: x }, i) =>
          seen
            .slice(i + 1)
            .filter(
              ({ one: b, at: y }) =>
                !a.contains(b) &&
                !b.contains(a) &&
                Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 &&
                Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1,
            )
            .map(({ one: b }) => `${a.textContent} / ${b.textContent}`),
        );
      });
      expect(hits).toEqual([]);
      const { right = 0 } = await scope.evaluate((e) => ({
        right: e.getBoundingClientRect().right,
      }));
      for (const one of await scope.locator(".sheet-head button:visible").all())
        expect(((await one.boundingBox())?.x ?? 0) + 1).toBeLessThan(right);
    };
    await openRow(page, check.title);
    await apart(pane(page));
    await goTo(page, "Issues");
    await find(page, check.key);
    await apart(issue(page));
  });

test("a low window has room for what is sent back and for a message (W30)", async ({ page }) => {
  const { check } = await open(page, { width: 1100, height: 640 });
  await find(page, check.key);
  await inView(box(issue(page)));
  await button(strip(issue(page)), "Send back to fix…").click();
  await inView(strip(issue(page)).getByRole("textbox").first());
  await inView(box(issue(page)));
});

for (const [width, height] of [
  [1100, 720],
  [960, 640],
  [900, 640],
  [900, 600],
  [740, 640],
  [390, 700],
] as const)
  test(`the head and the box stay in view at ${width}x${height} (W30)`, async ({ page }) => {
    const { bug } = await open(page);
    const both = async (one: Locator) => {
      await page.setViewportSize(wide);
      await button(strip(one), "Add a reason").click();
      await strip(one).getByRole("textbox").fill("It rained twice");
      await page.setViewportSize({ width, height });
      await inView(box(one));
      await inView(button(one.locator(".sheet-talk"), "Send"));
      const head = one.locator(".sheet-head");
      // Nothing of the strip stands over it, wherever the page is scrolled to.
      const free = () =>
        head.evaluate((at) =>
          [...at.querySelectorAll("button, .key")]
            .filter((e) => e.checkVisibility() && e.clientWidth + e.scrollWidth > 0)
            .every((e) => {
              const { left, top, width, height } = e.getBoundingClientRect();
              return at.contains(document.elementFromPoint(left + width / 2, top + height - 2));
            }),
        );
      expect(await free()).toBe(true);
      // Every answer can be reached between the two.
      await button(strip(one), "Keep for later").click({ trial: true });
      expect(await free()).toBe(true);
      await strip(one).getByRole("textbox").fill("");
    };
    await openRow(page, bug.title);
    await both(pane(page));
    await page.setViewportSize(wide);
    await goTo(page, "Issues");
    await find(page, bug.key);
    await both(issue(page));
  });

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [740, 900],
  [360, 740],
  [844, 390],
] as const)
  test(`the page of an issue fits at ${width}x${height} (W30)`, async ({ page }) => {
    const at = await open(page, { width, height });
    for (const { key, title } of [at.check, at.work, at.bug]) {
      await find(page, key);
      const one = issue(page);
      await expect(one.getByRole("heading", { name: title })).toBeVisible();
      await inView(strip(one).locator(".sheet-says"));
      // Nothing is wider than what it is in.
      const wider = await one.evaluate((panel) =>
        [panel, ...panel.querySelectorAll(".sheet, .sheet-strip, .sheet-work, .sheet-talk")]
          .filter((part) => part.scrollWidth > part.clientWidth + 1)
          .map((part) => part.className),
      );
      expect(wider).toEqual([]);
      // A low window scrolls as a whole, down to the box.
      if (height < 480) await box(one).scrollIntoViewIfNeeded();
      await inView(box(one));
      const talk = await allSaid(one);
      await expect(talk).toBeVisible();
      if (height >= 480) await inView(strip(one).locator(".sheet-says"));
    }
    expect(at.errors).toEqual([]);
  });
