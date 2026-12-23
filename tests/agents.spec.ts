import { expect, type Page, test } from "@playwright/test";
import {
  agent,
  agents,
  at,
  count,
  did,
  groups,
  lineOf,
  openAgent,
  openAgents,
  order,
  pane,
  part,
  title,
  unchecked,
} from "./fixtures/agents";
import { pane as inboxPane, title as inboxTitle } from "./fixtures/inbox";
import { entry, goTo, issue, menu, more, settingsButton, topBar, view } from "./fixtures/nav";

/* Agents (B131, W19, W21, W24, H27): who works on what and who is stuck, beside the page of one of
   them. Made-up agents, answered by the rules every write follows. */
const sizes = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 360, height: 740 },
];
const narrowSize = { width: 360, height: 740 };
/** Once an agent has written, the page reads it by itself. */
const soon = { timeout: 15_000 };
const press = (page: Page, name: string | RegExp) =>
  view(page)
    .getByRole("button", { name, exact: typeof name === "string" })
    .click();
/** What is wider than its box, of the page and what scrolls in it. */
const fits = (page: Page) =>
  page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll(".ip-scroll,.ip-rows,.page")]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className || "page"),
  );
/** The names in the list, in their order. */
const names = (page: Page) =>
  agents(page)
    .locator("b")
    .allTextContents()
    .then((all) => all.slice(1));
/** Texts in amber, which only what waits for the owner is. */
const amber = (page: Page) =>
  view(page).evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>("*")]
      .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
      .filter((e) => e.checkVisibility() && getComputedStyle(e).color === "rgb(138, 75, 0)")
      .map((e) => e.textContent?.trim()),
  );
async function choose(page: Page, ...projects: string[]) {
  await topBar(page)
    .getByRole("button", { name: /^(All projects|Projects)$/ })
    .click();
  const list = topBar(page).getByRole("group", { name: "Projects to show" });
  for (const name of projects) await list.getByRole("checkbox", { name }).check();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
}

for (const size of sizes)
  test(`who is stuck, on what and under whom is one look at ${size.width}x${size.height} (W24, H27)`, async ({
    page,
  }) => {
    await openAgents(page, { size });
    const narrow = size.width < 900;
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Agents");
    await expect(count(page)).toHaveText("6 agents, 3 stuck");
    await expect(groups(page)).toHaveText(["Stuck · 3", "Working · 3"]);
    await expect(agents(page)).toHaveText([
      "Overview",
      "Fixer Waits for you FN-1 Keep the opening question I typed Sonnet 5.6 · coordinated by Lead 40 min",
      "Builder Waits for you PS-1 Add the first filter Opus 5.6 · coordinated by Planner 5 min",
      "Scout Silent FN-2 Show the inbox first Haiku 5.5 · coordinated by Lead 50 min",
      "Planner Working MP-1 Plan the second key layer Opus 5.6 · coordinates Builder 25 min",
      "Tester Working OS-1 Slow time down model not said · coordinated by you 18 min",
      "Lead Working FN-4 Say what changed since last week Opus 5.6 · coordinates Fixer and Scout 12 min",
    ]);
    // Amber is only for what waits for the owner.
    expect(await amber(page)).toEqual(["Waits for you", "Waits for you"]);
    // Each name and state stays whole, on one line.
    const lines = await view(page)
      .locator(".agents-name")
      .evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(Math.max(...lines)).toBeLessThan(26);
    expect(await fits(page)).toEqual([]);
    // Those that are stuck are in sight without scrolling, wherever that is.
    const last = await agent(page, /^Scout/).boundingBox();
    expect((last?.y ?? 0) + (last?.height ?? 0)).toBeLessThanOrEqual(size.height);
    // By coordinator each team stands together.
    await order(page).selectOption("By coordinator");
    await expect(groups(page)).toHaveText([
      "Planner's team · 2",
      "Lead's team · 3",
      "Coordinated by you · 1",
    ]);
    expect(await names(page)).toEqual(["Planner", "Builder", "Lead", "Fixer", "Scout", "Tester"]);
    // Each page fits.
    for (const name of ["Overview", "Builder", "Planner", "Scout"]) {
      await openAgent(page, name);
      expect(await fits(page), name).toEqual([]);
      if (!narrow) await expect(agents(page)).toHaveCount(7);
      else {
        await expect(agents(page)).toHaveCount(0);
        await press(page, "Back to the list");
        await expect(agent(page, new RegExp(`^${name}`))).toBeFocused();
      }
    }
    // The order stays for as long as the window is open.
    await goTo(page, "Issues");
    await goTo(page, "Agents");
    await expect(order(page)).toHaveValue("coordinator");
  });

test("the Overview says what comes next and what they finished, and the rest is one line each (H27)", async ({
  page,
}) => {
  await openAgents(page, {
    before: ({ synth }) => {
      synth.delegate(-20);
      const done = synth.issue("Fix the label");
      const request = synth.send(done, "Builder", -16);
      synth.act({ type: "close", id: done, request, note: "Read it" }, -15, "Planner");
    },
  });
  await expect(title(page)).toHaveText("Overview");
  await expect(agent(page, /^Overview/)).toHaveAttribute("aria-current", "true");
  const list = (name: string) => part(page, name).getByRole("listitem");
  await expect(list("Comes next")).toHaveText([
    "FN-3 The page opens at the bottomFixer",
    "PS-3 A click at the end of each noteBuilder",
    "PS-4 Save a sound and load it againBuilder",
  ]);
  await expect(list("Finished today")).toHaveText([
    "PS-9 Fix the labelBuilder",
    "OS-2 Draw the rings of SaturnTester",
    "MP-2 Label the function rowBuilder",
  ]);
  // No session and no runs, so there is no room taken by them.
  await expect(pane(page).locator(".agents-session")).toHaveCount(0);
  await expect(pane(page).locator(".agents-folds > details > summary")).toHaveText([
    /^Decided by agents this week/,
    /^Closed without your check/,
  ]);
  await expect(pane(page).locator(".agents-folds > details[open]")).toHaveCount(0);
  const closed = await unchecked(page);
  await expect(closed.getByRole("listitem")).toHaveText([/^PS-9 Fix the label.*Planner/]);
  await lineOf(page, "Decided by agents this week").locator("summary").click();
  const decided = lineOf(page, "Decided by agents this week").getByRole("listitem");
  await expect(decided).toContainText([
    /Play it from a phone.*Planner dropped this\. ?Nobody asked for it\./,
    /The first note clicks.*Planner merged this into PS-3\. ?The same click\./,
  ]);
  // The owner can take one back right there.
  await decided
    .filter({ hasText: "Play it from a phone" })
    .getByRole("button", { name: /^Put back in triage/ })
    .click();
  await expect(did(page)).toContainText("PS-8 is back in triage.");
  await expect(decided.filter({ hasText: "Play it from a phone" })).toHaveCount(0);
});

test("one agent's page says what it is, what it works on with its reports, and what comes next (W24, H27)", async ({
  page,
}) => {
  await openAgents(page);
  await openAgent(page, "Builder");
  await expect(pane(page).locator(".agents-head")).toContainText("Waits for you · 5 min");
  const facts = pane(page).locator(".agents-facts > div");
  await expect(facts).toHaveText([
    "ModelOpus 5.6",
    "Coordinated byPlanner",
    "Project Pocket Synth",
  ]);
  await expect(facts.first()).toHaveAttribute("title", "Its own word");
  await expect(pane(page).locator("h3")).toHaveText(["Works on", "Comes next", "Finished today"]);
  const works = part(page, "Works on");
  await expect(works.getByRole("button", { name: "PS-1 Add the first filter" })).toBeVisible();
  await expect(works.locator(".agents-log p")).toHaveText([
    "Asked you: Which filter comes first?",
    "Measured the noise, see PS-2",
    "Read how two other synths do it.",
    "Took it",
    "Planner gave it to Builder",
  ]);
  await expect(part(page, "Comes next").getByRole("listitem")).toHaveText([
    "PS-3 A click at the end of each note",
    "PS-4 Save a sound and load it again",
  ]);
  await expect(part(page, "Finished today").getByRole("listitem")).toHaveText([
    "MP-2 Label the function rowIn review",
  ]);
  // Nothing on it can stop one agent alone.
  await expect(pane(page).getByRole("button", { name: /Pause/ })).toHaveCount(0);

  // A key in a report leads to that issue.
  await works.getByRole("button", { name: "PS-2", exact: true }).click();
  await expect(issue(page).getByRole("heading", { level: 2 }).first()).toContainText(
    "Measure the noise",
  );
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText("Builder");

  // Its coordinator is one press away, and shows its helpers and what it sorted, with why.
  await pane(page).getByRole("button", { name: "Planner", exact: true }).click();
  await expect(title(page)).toHaveText("Planner");
  await expect(title(page)).toBeFocused();
  await expect(facts).toHaveText(["ModelOpus 5.6", "Coordinated byYou", "Project Macro Pad"]);
  await expect(part(page, "Coordinates").getByRole("listitem")).toHaveText([
    "Builder PS-1 Add the first filterWaits for you",
  ]);
  await expect(part(page, "Sorted today").getByRole("listitem")).toHaveText([
    /Play it from a phone\s*Dropped: Nobody asked for it\./,
    /A second filter for thin, high sounds.*: Worth keeping, but not needed yet\./,
    /The first note clicks\s*Merged into PS-3: The same click\./,
  ]);
  await expect(part(page, "Comes next")).toContainText(
    "Nothing yet. It takes the top of the backlog.",
  );
  await part(page, "Coordinates").getByRole("button").click();
  await expect(title(page)).toHaveText("Builder");

  // One that didn't say what it is.
  await openAgent(page, "Tester");
  await expect(facts.first()).toHaveText("ModelNot said");
  await expect(facts.nth(1)).toHaveText("Coordinated byYou");
});

test("several works at once are all there, each with where it stands (H27)", async ({ page }) => {
  const hub = await openAgents(page, {
    before: ({ synth, pad, ids }) => {
      synth.takes(ids.noise, "Builder", -3);
      synth.says(ids.noise, "Builder", -2, "The fan is louder than the synth.");
      const feet = pad.issue("Glue the feet");
      pad.takes(feet, "Builder", -4);
      pad.act({ type: "hold", id: feet, reason: "Wait for the glue" }, -1);
    },
  });
  await expect(agent(page, /^Builder/)).toContainText("+2");
  await openAgent(page, "Builder");
  const works = part(page, "Works on").getByRole("article");
  await expect(works).toHaveCount(3);
  await expect(works.filter({ hasText: "Add the first filter" })).toContainText(
    "Waiting on you · decision",
  );
  // Another project than the one named above is said.
  await expect(works.filter({ hasText: "Glue the feet" })).toContainText("Macro Pad");
  await expect(works.filter({ hasText: "Measure the noise" })).toContainText(
    "The fan is louder than the synth.",
  );
  expect(hub.synth.sent).toEqual([]);
});

test("Answer now opens the question in the Inbox, and Back leads to the agent again (W21)", async ({
  page,
}) => {
  await openAgents(page);
  await openAgent(page, "Scout");
  await expect(pane(page).getByRole("button", { name: "Answer now" })).toHaveCount(0);
  await openAgent(page, "Fixer");
  await pane(page).getByRole("button", { name: "Answer now" }).click();
  await expect(entry(page, "Inbox")).toHaveAttribute("aria-current", "page");
  await expect(inboxTitle(page)).toHaveText("Should Hub keep it after a restart?");
  await press(page, "Back");
  await expect(title(page)).toHaveText("Fixer");
  await openAgent(page, "Builder");
  await pane(page).getByRole("button", { name: "Answer now" }).click();
  await expect(inboxTitle(page)).toHaveText("Which filter comes first?");
  await inboxPane(page)
    .getByRole("radio", { name: /Band-pass/ })
    .check();
  await inboxPane(page).getByRole("button", { name: "Answer", exact: true }).click();
  await goTo(page, "Agents");
  // Its claim still holds, so it goes on with what it was told.
  await expect(agent(page, /^Builder/)).toContainText("Working", soon);
  await expect(agent(page, /^Fixer/)).toContainText("Waits for you");
  await openAgent(page, "Builder");
  await expect(part(page, "Works on").locator(".agents-log p").first()).toHaveText(
    "You answered: Band-pass",
  );
  await expect(pane(page).getByRole("button", { name: "Answer now" })).toHaveCount(0);
  // Messages are one press away.
  await pane(page).getByRole("button", { name: "Messages" }).click();
  await expect(entry(page, "Messages")).toHaveAttribute("aria-current", "page");
});

test("what agents write swaps nothing that is open, and the list is sorted once the owner leaves it (W21)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await openAgent(page, "Tester");
  // The pointer rests in the list, on the row they pressed.
  const place = await agent(page, /^Tester/).boundingBox();
  const top = async () => {
    const box = await title(page).boundingBox();
    return [box?.x, box?.y];
  };
  const head = await top();
  hub.orbit.asks(hub.ids.speed, "Tester", 0, "How slow?");
  hub.connect("Newcomer");
  hub.changed();
  await expect(agent(page, /^Tester/)).toContainText("Waits for you", soon);
  await expect(count(page)).toHaveText("7 agents, 4 stuck");
  await expect(groups(page)).toHaveText(["Stuck · 3", "Working · 3", "New · 1"]);
  expect(await agent(page, /^Tester/).boundingBox()).toEqual(place);
  await expect(agent(page, /^Tester/)).toBeFocused();
  await expect(title(page)).toHaveText("Tester");
  expect(await top()).toEqual(head);
  await expect(part(page, "Works on")).toContainText("Asked you: How slow?");

  // They go to read what is open, and the list says who is stuck now.
  await title(page).click();
  await title(page).focus();
  await page.mouse.move(1200, 600);
  await expect(groups(page)).toHaveText(["Stuck · 4", "Working · 2", "Idle · 1"]);
  await expect(title(page)).toHaveText("Tester");
  await expect(title(page)).toBeFocused();
  await expect(agent(page, /^Tester/)).toHaveAttribute("aria-current", "true");
});

test("the keys move in the list, reach the pane and come back, as in the Inbox (W19, W21)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await agent(page, /^Overview/).focus();
  await page.keyboard.press("j");
  await expect(agent(page, /^Fixer/)).toBeFocused();
  await expect(title(page)).toHaveText("Fixer");
  await page.keyboard.press("ArrowDown");
  await expect(title(page)).toHaveText("Builder");
  await page.keyboard.press("k");
  await page.keyboard.press("ArrowUp");
  await expect(agent(page, /^Overview/)).toBeFocused();
  await page.keyboard.press("k");
  await expect(agent(page, /^Overview/)).toBeFocused();
  for (const _ of "123") await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("Scout");
  await expect(title(page)).toBeFocused();
  // In the pane they go on to the next one.
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Planner");
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText("Scout");
  // Where something is chosen or typed, a letter is a letter.
  await order(page).focus();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Scout");
  // What has the focus shows it.
  await openAgent(page, "Builder");
  await title(page).focus();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const lost = await page.evaluate(() => {
      const on = document.activeElement;
      if (!(on instanceof HTMLElement) || !on.closest(".inbox-detail")) return "";
      const { top, bottom } = on.getBoundingClientRect();
      const seen = top >= 0 && bottom <= innerHeight;
      return getComputedStyle(on).outlineStyle !== "none" && seen ? "" : on.outerHTML;
    });
    expect(lost).toBe("");
  }
  // None of it writes anything.
  const { synth, notes, pad, orbit } = hub;
  expect([synth, notes, pad, orbit].flatMap((d) => d.sent)).toEqual([]);
});

test("on a narrow page the list and one agent take turns (W19, W21)", async ({ page }) => {
  const hub = await openAgents(page, { size: narrowSize });
  await expect(pane(page)).toHaveCount(0);
  await openAgent(page, "Builder");
  await expect(title(page)).toBeFocused();
  await expect(agents(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Agents" })).toHaveCount(1);
  // An agent's write leaves it open where it is.
  hub.synth.says(hub.ids.filter, "Builder", -1, "Both fit, so I start with the low one.");
  hub.changed();
  await expect(pane(page)).toContainText("Both fit", soon);
  await expect(title(page)).toHaveText("Builder");
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(agent(page, /^Builder/)).toBeFocused();
  // An issue opens over it, and Back leads to the agent and not to the list.
  await openAgent(page, "Scout");
  await part(page, "Was working on").getByRole("button", { name: /^FN-2/ }).click();
  await expect(issue(page)).toContainText("Show the inbox first");
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText("Scout");
});

test("a choice of projects says who it leaves out, and who of them waits (W21)", async ({
  page,
}) => {
  await openAgents(page);
  await openAgent(page, "Tester");
  await choose(page, "Macro Pad");
  await expect(count(page)).toHaveText("2 agents, 1 stuck");
  expect(await names(page)).toEqual(["Builder", "Planner"]);
  await expect(view(page).locator(".ip-rows .left-out")).toContainText(
    "4 more in other projects. 1 of them waits for you",
  );
  // What they had open stays open.
  await expect(title(page)).toHaveText("Tester");
  await openAgent(page, "Builder");
  await expect(pane(page)).toContainText("3 more of its issues in other projects");
  await expect(part(page, "Works on")).toHaveCount(0);
  await openAgent(page, "Overview");
  await expect(part(page, "Comes next")).toContainText("Nothing yet.");
  await expect(part(page, "Finished today").getByRole("listitem")).toHaveText([
    "MP-2 Label the function rowBuilder",
  ]);
  await view(page).getByRole("button", { name: "Show all projects" }).first().click();
  await expect(count(page)).toHaveText("6 agents, 3 stuck");
});

test("an agent that isn't in the list any more says so, and what it did last (H27)", async ({
  page,
}) => {
  const day = 24 * 60;
  const hub = await openAgents(page, {
    before: ({ orbit, connect }) => {
      connect("Helper");
      connect("Remembered", undefined, true);
      const moons = { kind: "Issue" as const, title: "Count the moons" };
      const id = orbit.act({ type: "create", fields: moons }, -2 * day - 60);
      orbit.send(id, "Helper", -2 * day);
    },
  });
  // It is connected and has nothing to do, so its page says what it did last.
  await expect(agent(page, /^Helper/)).toContainText("Idle");
  // An app that may connect and hasn't said anything isn't an agent to look at.
  await expect(agent(page, /^Remembered/)).toHaveCount(0);
  await openAgent(page, "Helper");
  await expect(part(page, "Did last")).toContainText("OS-3 Took it");
  await expect(part(page, "Comes next")).toContainText("Nothing yet.");
  hub.leave("Helper");
  await expect(pane(page)).toContainText("This agent isn't in the list any more.", soon);
  await expect(title(page)).toHaveText("Helper");
  await expect(part(page, "Did last")).toContainText("OS-3 Took it");
  await page.mouse.move(1200, 600);
  await title(page).focus();
  await expect(agent(page, /^Helper/)).toHaveCount(0);
  // The keys lead back into the list.
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Overview");
});

test("a program's session that no agent covers is a row of its own (H27)", async ({ page }) => {
  await openAgents(page, {
    before: (hub) => {
      hub.sessions.push(
        { id: "claude-code:1", name: "Sketch", status: "needs-you", waitingReason: "permission" },
        { id: "claude-code:2", name: "Tester", status: "working" },
      );
    },
  });
  await expect(agent(page, /^Sketch/)).toHaveText(/Waits for you\s+session in Claude Code/);
  // The one that Tester runs in isn't a second Tester.
  await expect(agent(page, /^Tester/)).toHaveCount(1);
  await openAgent(page, "Sketch");
  await expect(pane(page)).toContainText("Hub can't tell which agent this is.");
  await pane(page).getByRole("button", { name: "Answer now" }).click();
  await expect(inboxTitle(page)).toHaveText("Sketch");
  await press(page, "Back");
  await pane(page).getByRole("button", { name: "Agent sessions" }).click();
  await expect(view(page)).toHaveAccessibleName("Agent sessions");
  await press(page, "Back");
  await expect(title(page)).toHaveText("Sketch");
});

test("work is given out from the Overview, to an agent that may take it (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ synth, connect, ids }) => {
      synth.issue("Print the manual", { description: "Keep this text", lane: "Now" });
      synth.issue("Paint the case", { dependencies: [ids.click], lane: "Now" });
      const expires = at.getTime() + 3_600_000;
      connect("Reader", { projectId: synth.p.id, write: false, expires });
    },
  });
  const give = pane(page).getByRole("button", { name: "Give out work…" });
  await expect(give).toHaveAttribute("aria-expanded", "false");
  await give.click();
  const box = pane(page).locator(".agents-give");
  // What waits for other work, or has somebody already, isn't there. What is for now comes first.
  const free = [/^PS-2 Measure the noise/, /^PS-9 Print the manual/, /^PS-5 Tint the case/];
  await expect(box.getByRole("listitem")).toHaveText(free);
  // An agent that may only read is never offered.
  await expect(box.getByRole("combobox").getByRole("option")).toHaveText([
    ...["Builder", "Fixer", "Scout", "Planner", "Lead", "Tester"],
  ]);
  await box.getByRole("combobox").selectOption("Tester");
  const manual = box.getByRole("listitem").filter({ hasText: "Print the manual" });
  await manual.getByRole("button", { name: /^Give/ }).click();
  await expect(did(page)).toContainText(
    /Gave PS-\d+ to Tester\. It takes it up when it next asks Hub for work\./,
  );
  await expect(manual).toHaveCount(0);
  // Only who has it changed, and the focus goes on to the next one.
  expect(hub.synth.sent).toMatchObject([
    {
      type: "edit",
      fields: {
        title: "Print the manual",
        description: "Keep this text",
        lane: "Now",
        assignee: { kind: "Agent", name: "Tester" },
      },
    },
  ]);
  await expect(box.getByRole("button", { name: "Give PS-5" })).toBeFocused();
  await expect(part(page, "Comes next").locator(".agents-rows").last()).toContainText(
    "Print the manualTester",
  );
  // One that somebody took meanwhile stays theirs.
  hub.synth.takes(hub.ids.noise, "Scout", 1);
  await box
    .getByRole("listitem")
    .filter({ hasText: "Measure the noise" })
    .getByRole("button", { name: /^Give/ })
    .click();
  await expect(did(page)).toContainText("PS-2 is no longer free. Nothing was saved.");
  await expect(did(page)).not.toContainText("Gave");
  expect(hub.synth.item(hub.ids.noise).worker?.name).toBe("Scout");
});

test("the work of a silent agent is taken over from its page and from the issue (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await openAgent(page, "Builder");
  await expect(pane(page).getByRole("button", { name: /^Take over/ })).toHaveCount(0);
  await openAgent(page, "Scout");
  const was = part(page, "Was working on");
  await expect(was).toContainText("Its claim ran out 50 min ago.");
  // It came back in the meantime, so it keeps its work.
  hub.notes.takes(hub.ids.inbox, "Scout", 0);
  await was.getByRole("button", { name: "Take over FN-2" }).click();
  await expect(did(page)).toContainText(
    /Scout holds FN-2 until \d\d:\d\d.*\. Try again after that\./,
  );
  await expect(part(page, "Works on")).toContainText("Show the inbox first");
  await expect(agent(page, /^Scout/)).toContainText("Working");
  expect(hub.notes.item(hub.ids.inbox).worker?.name).toBe("Scout");
});

test("what a silent agent left is the owner's once they take it over (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await openAgent(page, "Scout");
  // The issue says the same and has the same way out.
  await part(page, "Was working on")
    .getByRole("button", { name: "FN-2 Show the inbox first" })
    .click();
  await expect(issue(page)).toContainText(
    "Scout's claim ran out 50 min ago, and nobody works on it.",
  );
  await expect(issue(page).getByRole("button", { name: "Take over" })).toBeVisible();
  await page.keyboard.press("Escape");
  await pane(page).getByRole("button", { name: "Take over FN-2" }).click();
  await expect(did(page)).toContainText("You hold FN-2 now. Scout can no longer change it.");
  expect(hub.notes.sent).toMatchObject([{ type: "claim", id: hub.ids.inbox }]);
  await expect(agent(page, /^Scout/)).not.toContainText("Silent");
  await expect(title(page)).toHaveText("Scout");
});

test("the open work session is extended, paused and finished from the Overview (PH-5, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ synth, ids }) => synth.session(-10, 60, [[ids.noise, "Tester"]]),
  });
  const line = pane(page).locator(".agents-session");
  await expect(line).toContainText(
    /Work session until \d\d:\d\d · Pocket Synth · 0 of 2 issues done/,
  );
  await line.getByRole("button", { name: "Pause the work session" }).click();
  await expect(line).toContainText("paused");
  await expect(did(page)).toContainText("The work session is paused. Its time goes on.");
  await expect(line.getByRole("button", { name: "Resume the work session" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(line).not.toContainText("paused");
  await line.getByRole("button", { name: "Extend the work session" }).click();
  const extend = line.getByRole("button", { name: "Extend the work session" });
  await expect(extend).toHaveAttribute("aria-expanded", "true");
  await line.getByRole("button", { name: "Cancel" }).click();
  await expect(extend).toBeFocused();
  await line.getByRole("button", { name: "Finish the work session" }).click();
  await expect(line.locator("form")).toBeVisible();
  expect(await fits(page)).toEqual([]);
  expect(hub.synth.sent.map((one) => one.type)).toEqual(["session", "session"]);
});

test("Pause all agents holds every agent, and says so while it does (B35, H27)", async ({
  page,
}) => {
  await openAgents(page);
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, 3 stuck");
  await press(page, "Pause all agents");
  await expect(did(page)).toContainText("Agents paused.");
  await expect(pane(page)).toContainText("Agents are paused.");
  const resume = pane(page).getByRole("button", { name: "Resume agents" });
  await expect(resume).toHaveAttribute("aria-pressed", "true");
  await expect(resume).toBeFocused();
  // The menu says it on every page, without the colour of what waits for the owner.
  await goTo(page, "Issues");
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, paused");
  await goTo(page, "Agents");
  await press(page, "Resume agents");
  await expect(did(page)).toContainText("Agents resumed.");
  await expect(pane(page)).not.toContainText("Agents are paused.");
});

test("what is set up for agents opens from here and from Settings, with Back (H27)", async ({
  page,
}) => {
  await openAgents(page);
  const settings = pane(page).getByRole("navigation", { name: "Settings for agents" });
  for (const name of ["Agent access", "Agent sessions", "Session sources"]) {
    await settings.getByRole("button", { name }).click();
    await expect(view(page)).toHaveAccessibleName(name);
    await expect(entry(page, "Agents")).toHaveAttribute("aria-current", /page|true/);
    await view(page).getByRole("button", { name: "Back", exact: true }).click();
    await expect(title(page)).toHaveText("Overview");
    await expect(settings.getByRole("button", { name })).toBeFocused();
  }
  await goTo(page, "Issues");
  await settingsButton(page).click();
  await page
    .getByRole("dialog", { name: "Settings" })
    .getByRole("button", { name: "Agent access" })
    .click();
  await expect(view(page)).toHaveAccessibleName("Agent access");
  await more(page, "Running work with agents");
  await expect(view(page)).toHaveAccessibleName("Running work with agents");
});

test("an agent's own text is only ever text (H27)", async ({ page }) => {
  const words = '<img src=x onerror="alert(1)"> [press](https://example.com) **bold**';
  await openAgents(page, {
    before: ({ orbit, ids, tells }) => {
      orbit.says(ids.speed, "Tester", -2, words);
      tells("Tester", "<b>Best</b>");
    },
  });
  await expect(agent(page, /^Tester/)).toContainText("<b>Best</b>");
  await openAgent(page, "Tester");
  await expect(part(page, "Works on").locator(".agents-log p").first()).toHaveText(words);
  await expect(pane(page).locator("img,a,strong")).toHaveCount(0);
});

test("an empty Hub says how to connect an agent, and nothing else (H27)", async ({ page }) => {
  for (const projects of [false, true]) {
    const next = projects ? await page.context().newPage() : page;
    await openAgents(next, { every: false, projects });
    await expect(count(next)).toHaveText("No agents");
    await expect(agents(next)).toHaveText(["Overview"]);
    await expect(pane(next).locator("h3")).toHaveText(["Comes next"]);
    await expect(part(next, "Comes next")).toContainText("No agent is connected yet. Connect one");
    await expect(pane(next).locator("details")).toHaveCount(0);
    await expect(pane(next).getByRole("button", { name: "Pause all agents" })).toHaveCount(0);
    await part(next, "Comes next").getByRole("button", { name: "Connect one" }).click();
    await expect(view(next)).toHaveAccessibleName("Agent access");
  }
});

test("Hub not answering is said, and what was there stays (W21)", async ({ page }) => {
  const hub = await openAgents(page);
  await openAgent(page, "Builder");
  hub.fail();
  await expect(view(page).getByRole("alert")).toContainText(
    "Hub isn't answering this window.",
    soon,
  );
  await expect(title(page)).toHaveText("Builder");
  await expect(agents(page)).toHaveCount(7);
  hub.fail(false);
  await expect(view(page).getByRole("alert")).toHaveCount(0, soon);
});

test("the demo shows what moves in the same layout, and that it is a sample (H27)", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "Agents");
  await expect(pane(page)).toContainText("The agent here is a sample.");
  await expect(pane(page).getByRole("button", { name: /Pause all|Give out/ })).toHaveCount(0);
  await expect(pane(page).getByRole("navigation", { name: "Settings for agents" })).toHaveCount(0);
  await expect(agents(page)).toHaveCount(2);
  await agents(page).nth(1).click();
  await expect(part(page, "Works on").getByRole("button").first()).toBeVisible();
  await expect(menu(page)).toContainText("Demo workspace");
});
