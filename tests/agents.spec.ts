import { expect, type Page, test } from "@playwright/test";
import { atTime, zoneName } from "../packages/core/dates";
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
import {
  agentsPage,
  entry,
  goTo,
  howAgentsWork,
  issue,
  menu,
  says,
  topBar,
  view,
} from "./fixtures/nav";
import { awayZone, ownZone } from "./fixtures/zones";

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
/** What says that the page is held as it was, and shows it as it is. */
const newer = (page: Page) =>
  view(page).getByRole("button", { name: "Show new changes", includeHidden: true });
/** The pointer and the focus go to the menu, so the owner is in the page no more. */
async function leave(page: Page) {
  await entry(page, "Agents").focus();
  await entry(page, "Agents").hover();
}
/** What the page wrote, in any project. */
const wrote = ({ synth, notes, pad, orbit }: Awaited<ReturnType<typeof openAgents>>) =>
  [synth, notes, pad, orbit].flatMap((d) => d.sent);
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
    await expect(groups(page)).toHaveText(["Stuck (3)", "Working (3)"]);
    await expect(agents(page)).toHaveText([
      "Overview",
      "Fixer Waiting for you FN-1 Keep the opening question I typed Sonnet 5.6 coordinated by Lead 40 min",
      "Builder Waiting for you PS-1 Add the first filter Opus 5.6 coordinated by Planner 5 min",
      "Scout Stopped reporting FN-2 Show the inbox first Haiku 5.5 coordinated by Lead 1 h",
      "Planner Working MP-1 Plan the second key layer Opus 5.6 coordinates Builder 25 min",
      "Tester Working OS-1 Slow time down Model unknown, no coordinator 18 min",
      "Lead Working FN-4 Say what changed since last week Opus 5.6 coordinates Fixer and Scout 12 min",
    ]);
    // Amber is only for what waits for the owner.
    expect(await amber(page)).toEqual(["Waiting for you", "Waiting for you"]);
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
      "Planner's team (2)",
      "Lead's team (3)",
      "No coordinator (1)",
    ]);
    expect(await names(page)).toEqual(["Planner", "Builder", "Lead", "Fixer", "Scout", "Tester"]);
    // Each page fits.
    for (const name of ["Overview", "Builder", "Planner", "Scout"]) {
      await openAgent(page, name);
      expect(await fits(page), name).toEqual([]);
      if (!narrow) await expect(agents(page)).toHaveCount(7);
      else {
        await expect(agents(page)).toHaveCount(0);
        await press(page, "Back to list");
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
  await expect(list("Up next")).toHaveText([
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
    /^Closed without your review/,
  ]);
  await expect(pane(page).locator(".agents-folds > details[open]")).toHaveCount(0);
  const closed = await unchecked(page);
  await expect(closed.getByRole("listitem")).toHaveText([/^PS-9 Fix the label.*Planner/]);
  await lineOf(page, "Decided by agents this week").locator("summary").click();
  const decided = lineOf(page, "Decided by agents this week").getByRole("listitem");
  await expect(decided).toContainText([
    /Play it from a phone.*Planner decided not to do this\. ?Nobody asked for it\./,
    /The first note clicks.*Planner merged this into PS-3\. ?The same click\./,
  ]);
  // The owner can take one back right there.
  await decided
    .filter({ hasText: "Play it from a phone" })
    .getByRole("button", { name: /^Restore:/ })
    .click();
  await expect(did(page)).toContainText("You moved PS-8 back to New. It's waiting for you again.");
  await expect(decided.filter({ hasText: "Play it from a phone" })).toHaveCount(0);
});

for (const size of sizes)
  test(`work that has stopped is one line on the Overview at ${size.width}x${size.height} (B163)`, async ({
    page,
  }) => {
    let last = "";
    const hub = await openAgents(page, {
      size,
      before: ({ synth, pad }) => {
        const epic = synth.issue("Sounds of its own", { kind: "Epic" });
        const inIt = (title: string, more: object = {}) =>
          synth.issue(title, { parent: epic, ...more });
        const [wave, knob] = [inIt("Draw a wave"), inIt("Turn a knob")];
        inIt("Hear the wave", { dependencies: [wave] });
        last = inIt("Name a sound");
        synth.takes(wave, "Tester", -140);
        synth.asks(wave, "Tester", -130, "Square or round?");
        synth.act({ type: "hold", id: knob, reason: "The knobs come on Friday." }, -125);
        // One that nobody has started, and one under Later in which someone had.
        pad.issue("Pick a color", { parent: pad.issue("A new case", { kind: "Epic" }) });
        const later = pad.issue("Lights under the keys", { kind: "Epic", lane: "Later" });
        const lamp = { kind: "Issue" as const, title: "Find a lamp", parent: later };
        pad.act(
          { type: "edit", id: pad.issue(lamp.title), fields: { ...lamp, stage: "Doing" } },
          -99,
        );
      },
    });
    if (size.width < 900) await agent(page, /^Overview/).click();
    const line = part(page, "Stalled work").getByRole("listitem");
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("Sounds of its own");
    await expect(line.locator("p")).toHaveText(
      "Pocket Synth: PS-10 waits for your answer. PS-11 waits for a hold to end: “The knobs come on Friday”. PS-12 waits for PS-10. 1 more is open.",
    );
    await expect(line.locator(".agents-by")).toHaveText("for 2 hours");
    // It is quiet, since the question is in the Inbox: no amber here, and no count in the menu.
    expect(await line.evaluate((e) => getComputedStyle(e).color)).not.toBe("rgb(138, 75, 0)");
    if (size.width >= 900) expect(await amber(page)).toEqual(Array(3).fill("Waiting for you"));
    expect(await fits(page)).toEqual([]);
    // A key opens that issue, and the title the epic.
    await line.getByRole("button", { name: "PS-11", exact: true }).click();
    await expect(issue(page).getByRole("heading", { level: 2 }).first()).toContainText(
      "Turn a knob",
    );
    await page.keyboard.press("Escape");
    await line.getByRole("button", { name: /Sounds of its own/ }).click();
    await expect(view(page).getByRole("heading", { level: 1 })).toContainText("Sounds of its own");
    await press(page, "Back");
    await expect(line).toHaveCount(1);
    // Someone goes on. The line keeps its place while the owner is here, and says so.
    await title(page).click();
    hub.synth.takes(last, "Tester", 0);
    hub.changed();
    await expect(line.locator("p")).toHaveText("Pocket Synth: No longer stopped.", soon);
    if (size.width < 900) return;
    await leave(page);
    await expect(line).toHaveCount(0);
  });

for (const size of sizes)
  test(`no link in such a line moves while the owner reads at ${size.width}x${size.height} (B163, B141)`, async ({
    page,
  }) => {
    const ids: string[] = [];
    let epic = "";
    let up: number | undefined;
    const hub = await openAgents(page, {
      size,
      before: ({ synth, pad, desktop }) => {
        const said = desktop.access;
        desktop.access = (cmd) => ({ ...said(cmd), ...(up ? { upSince: up } : {}) });
        epic = synth.issue("Sounds of its own that a player can draw and keep", { kind: "Epic" });
        for (const title of ["Wave", "Knob", "Free", "Label", "Stand", "Lamp"])
          ids.push(synth.issue(title, { parent: epic }));
        synth.takes(ids[0] ?? "", "Tester", -118);
        synth.act({ type: "hold", id: ids[1] ?? "", reason: "The knobs come on Friday." }, -117);
        const other = pad.issue("A new case", { kind: "Epic" });
        pad.takes(pad.issue("Pick a color", { parent: other }), "Tester", -119);
      },
    });
    if (size.width < 900) await agent(page, /^Overview/).click();
    const line = part(page, "Stalled work").getByRole("listitem").first();
    const words = line.locator("p");
    const time = line.locator(".agents-by");
    await expect(time).toHaveText("for 118 minutes");
    await title(page).click();
    /** Where each link of the line and each heading of the page is. */
    const places = () =>
      pane(page)
        .locator(".agents-stopped button, h3")
        .evaluateAll((all) =>
          all.map((one) => {
            const { left, top } = one.getBoundingClientRect();
            return `${one.textContent} ${Math.round(left)} ${Math.round(top)}`;
          }),
        );
    const had = await places();
    const text = (await words.innerText()).trim();
    expect(text).toBe(
      "Pocket Synth: PS-10 waits for someone to continue it. PS-11 waits for a hold to end: “The knobs come on Friday”. PS-12, PS-13 and PS-14 wait for someone to take them. 1 more is open.",
    );
    // Time passes while they read, and "119 minutes" becomes "2 hours".
    for (const passed of [45_000, 45_000, 35_000]) {
      await title(page).hover({ position: { x: passed / 9_000, y: 5 } });
      await page.clock.runFor(passed);
    }
    await title(page).hover();
    await expect(time).toHaveText("for 2 hours");
    expect(await places()).toEqual(had);
    // The computer slept. Nobody has worked for that, so the words are the same.
    up = await page.evaluate(() => Date.now());
    hub.changed();
    await page.clock.runFor(3_000);
    await expect(words).toHaveText(text);
    expect(await places()).toEqual(had);
    // Long after that an agent takes one issue out, lets one wait, and adds one.
    up = undefined;
    const edits = (at: number, title: string, more: object) => {
      const fields = { kind: "Issue" as const, title, ...more };
      hub.synth.act({ type: "edit", id: ids[at] ?? "", fields }, 1, "Planner");
    };
    edits(2, "Free", {});
    edits(3, "Label", { parent: epic, dependencies: [ids[0]] });
    const more = { kind: "Issue" as const, title: "One more", parent: epic };
    hub.synth.act({ type: "create", fields: more }, 1, "Planner");
    hub.changed();
    await expect(line.locator("s")).toHaveText(["PS-12", "PS-13"], soon);
    await expect(words).toHaveText(text);
    expect(await places()).toEqual(had);
    expect(await fits(page)).toEqual([]);
    // The new words come once they ask for them.
    await newer(page).click();
    await expect(line.locator("s")).toHaveCount(0);
    await expect(words).toHaveText(
      "Pocket Synth: PS-10 waits for someone to continue it. PS-11 waits for a hold to end: “The knobs come on Friday”. PS-13 waits for PS-10. 3 more are open.",
    );
  });

test("the owner reads of stopped work only when no agent hears of it (B163)", async ({ page }) => {
  const hub = await openAgents(page, {
    before: ({ synth, pad, leave: away }) => {
      const parts = pad.issue("Parts to print", { kind: "Epic" });
      pad.takes(pad.issue("Print a cap", { parent: parts }), "Tester", -90);
      pad.act({ type: "level", level: null, coordinator: "Lead" }, -80);
      const box = synth.issue("Solder the box");
      synth.act(
        {
          type: "session",
          action: {
            type: "start",
            objectives: ["The box holds"],
            coordinator: { kind: "Agent", name: "Scribe" },
            package: { items: [box], level: "checkpoints" },
            timeZone: ownZone,
            length: { type: "minutes", minutes: 600 },
          },
        },
        -71,
      );
      synth.takes(box, "Tester", -70);
      away("Lead");
    },
  });
  const lines = part(page, "Stalled work").getByRole("listitem");
  await expect(lines).toHaveText([
    /^Issues picked for the work sessionfor 70 minutesPocket Synth: PS-9 waits for someone to continue it\. Scribe coordinates this, but it isn't connected\.$/,
    /^MP-\d Parts to printfor 90 minutesMacro Pad: MP-\d waits for someone to continue it\. Lead coordinates this, but it isn't connected\.$/,
  ]);
  expect(await fits(page)).toEqual([]);
  // Its coordinator comes back, and hears of it from now on.
  await title(page).click();
  hub.connect("Lead");
  hub.changed();
  await expect(lines.last()).toContainText("Macro Pad: Lead is connected again.", soon);
  await leave(page);
  await expect(lines).toHaveCount(1);
  // Nobody can work while agents are paused.
  await press(page, "Pause all agents");
  await expect(lines).toHaveCount(0);
  // The Inbox has nothing of it.
  await goTo(page, "Inbox");
  await expect(view(page)).not.toContainText("Parts to print");
  await expect(view(page)).not.toContainText("stopped");
});

test("one agent's page says what it is, what it works on with its reports, and what comes next (W24, H27)", async ({
  page,
}) => {
  await openAgents(page);
  await openAgent(page, "Builder");
  // What waits is said once, as the Inbox says it (W26).
  await expect(pane(page).locator(".agents-head")).toContainText(
    "A question from Builder. Waiting for you for 5 minutes",
  );
  const facts = pane(page).locator(".agents-facts > div");
  await expect(facts).toHaveText([
    "ModelOpus 5.6",
    "Coordinated byPlanner",
    "Project Pocket Synth",
  ]);
  await expect(facts.first()).toHaveAttribute("title", "Builder says so itself");
  await expect(pane(page).locator("h3")).toHaveText(["Working on", "Up next", "Finished today"]);
  const works = part(page, "Working on");
  await expect(works.getByRole("button", { name: "PS-1 Add the first filter" })).toBeVisible();
  await expect(works.locator(".agents-log p")).toHaveText([
    "Asked you: “Which filter comes first?”",
    "“Measured the noise, see PS-2”",
    "“Read how two other synths do it.”",
    "Started on it",
    "Planner assigned it to Builder",
  ]);
  await expect(part(page, "Up next").getByRole("listitem")).toHaveText([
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
  await expect(facts).toHaveText(["ModelOpus 5.6", "Coordinated byNobody", "Project Macro Pad"]);
  await expect(part(page, "Coordinates").getByRole("listitem")).toHaveText([
    "Builder PS-1 Add the first filterWaiting for you",
  ]);
  await expect(part(page, "Decided today").getByRole("listitem")).toHaveText([
    /Play it from a phone\s*Won't do: “Nobody asked for it\.”/,
    /A second filter for thin, high sounds.*: “Worth keeping, but not needed yet\.”/,
    /The first note clicks\s*Merged into PS-3: “The same click\.”/,
  ]);
  await expect(part(page, "Up next")).toContainText(
    "Nothing yet. Planner can take the next ready issue in the backlog.",
  );
  await part(page, "Coordinates").getByRole("button").click();
  await expect(title(page)).toHaveText("Builder");

  // One that didn't say what it is.
  await openAgent(page, "Tester");
  await expect(facts.first()).toHaveText("ModelUnknown");
  await expect(facts.nth(1)).toHaveText("Coordinated byNobody");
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
  const works = part(page, "Working on").getByRole("article");
  await expect(works).toHaveCount(3);
  await expect(works.filter({ hasText: "Add the first filter" })).toContainText(
    "Waiting for your answer",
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
  await expect(inboxPane(page)).toContainText("Should Hub keep it after a restart?");
  await press(page, "Back");
  await expect(title(page)).toHaveText("Fixer");
  await openAgent(page, "Builder");
  await pane(page).getByRole("button", { name: "Answer now" }).click();
  await expect(inboxPane(page)).toContainText("Which filter comes first?");
  await inboxPane(page)
    .getByRole("radio", { name: /Band-pass/ })
    .check();
  await inboxPane(page).getByRole("button", { name: "Answer", exact: true }).click();
  await goTo(page, "Agents");
  // Its claim still holds, so it goes on with what it was told.
  await expect(agent(page, /^Builder/)).toContainText("Working", soon);
  await expect(agent(page, /^Fixer/)).toContainText("Waiting for you");
  await openAgent(page, "Builder");
  await expect(part(page, "Working on").locator(".agents-log p").first()).toHaveText(
    "You answered: “Band-pass”",
  );
  await expect(pane(page).getByRole("button", { name: "Answer now" })).toHaveCount(0);
  // Messages are one press away, with the topics of this agent.
  await pane(page).getByRole("button", { name: "Messages" }).click();
  await expect(entry(page, "Messages")).toHaveAttribute("aria-current", "page");
  await expect(view(page).getByRole("combobox", { name: "Agent" })).toHaveValue("Builder");
});

test("the page stays as it is while the owner is in it, and is current again once they leave (W21)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await openAgent(page, "Tester");
  await expect(newer(page)).toBeHidden();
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
  // It says at once how each of them stands, where they are.
  await expect(agent(page, /^Tester/)).toContainText("Waiting for you", soon);
  await expect(count(page)).toHaveText("7 agents, 4 stuck", soon);
  await expect(groups(page)).toHaveText(["Stuck (4)", "Working (2)"]);
  await expect(agent(page, /^Newcomer/)).toHaveCount(0);
  expect(await agent(page, /^Tester/).boundingBox()).toEqual(place);
  await expect(agent(page, /^Tester/)).toBeFocused();
  await expect(title(page)).toHaveText("Tester");
  expect(await top()).toEqual(head);
  await expect(part(page, "Working on")).toContainText("Asked you: “How slow?”");
  await expect(newer(page)).toBeVisible();

  // Reading what is open they are in the page as well.
  await title(page).click();
  await page.mouse.move(1200, 600);
  await expect(groups(page)).toHaveText(["Stuck (4)", "Working (2)"]);
  // They ask for it, and the focus stays in the page.
  await newer(page).click();
  await expect(groups(page)).toHaveText(["Stuck (4)", "Working (2)", "Idle (1)"]);
  await expect(newer(page)).toBeHidden();
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveText("Tester");
  await expect(agent(page, /^Tester/)).toHaveAttribute("aria-current", "true");

  // It is sorted by itself once they leave.
  hub.pad.asks(hub.ids.layer, "Planner", 0, "Which keys?");
  hub.changed();
  await expect(newer(page)).toBeVisible(soon);
  await expect(groups(page)).toHaveText(["Stuck (5)", "Working (1)", "Idle (1)"]);
  const planner = agent(page, /^Planner/);
  await expect(planner).toContainText("Waiting for you");
  const there = (await planner.boundingBox())?.y ?? 0;
  await leave(page);
  await expect(newer(page)).toBeHidden();
  expect((await planner.boundingBox())?.y).toBeLessThan(there);
  await expect(title(page)).toHaveText("Tester");

  // Back in it, a minute without a move is as good as leaving.
  await title(page).click();
  hub.notes.asks(hub.ids.draft, "Lead", 0, "Since when?");
  hub.changed();
  await expect(newer(page)).toBeVisible(soon);
  await expect(groups(page).first()).toHaveText("Stuck (6)");
  await page.clock.runFor(61_000);
  await expect(newer(page)).toBeHidden();
});

test("nothing in the Overview moves under the owner's hand, until they do something themselves (W21, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ orbit, pad, synth, ids }) => {
      orbit.give(orbit.issue("Light the sun"), "Tester", -30);
      pad.give(pad.issue("Print the keycaps"), "Planner", -30);
      synth.session(-10, 60, [[ids.noise, "Tester"]]);
    },
  });
  const next = part(page, "Up next").getByRole("listitem");
  const read = await next.allTextContents();
  expect(read[2]).toContain("Print the keycaps");
  await next.nth(2).getByRole("button").hover();
  const place = await next.nth(2).boundingBox();
  // By how they are stuck Tester would come first now.
  hub.orbit.asks(hub.ids.speed, "Tester", 0, "How slow?");
  hub.changed();
  await expect(count(page)).toHaveText("6 agents, 4 stuck", soon);
  await expect(newer(page)).toBeVisible();
  expect(await next.allTextContents()).toEqual(read);
  expect(await next.nth(2).boundingBox()).toEqual(place);
  const session = pane(page).locator(".agents-session");
  await expect(session).toBeVisible();
  // What they do themselves shows at once, with all that is new.
  await session.getByRole("button", { name: "Pause the work session" }).click();
  await expect(session).toContainText("paused");
  await expect(newer(page)).toBeHidden();
  expect(read[3]).toContain("Measure the noise");
  await expect(next.nth(2)).toContainText("Measure the noise");
});

test("a work session whose time is over leaves the Overview once the owner does (PH-5, W21)", async ({
  page,
}) => {
  await openAgents(page, {
    before: ({ synth, ids }) => synth.session(-10, 11, [[ids.noise, "Tester"]]),
  });
  const session = pane(page).locator(".agents-session");
  await expect(session).toBeVisible();
  await page.clock.runFor(40_000);
  await title(page).hover();
  await page.clock.runFor(40_000);
  await expect(newer(page)).toBeVisible();
  await expect(session).toBeVisible();
  await leave(page);
  await expect(session).toHaveCount(0);
});

test("on a narrow page the list and the Overview each say that something is new (W21)", async ({
  page,
}) => {
  const hub = await openAgents(page, { size: narrowSize });
  await order(page).focus();
  hub.orbit.asks(hub.ids.speed, "Tester", 0, "How slow?");
  hub.changed();
  await expect(newer(page)).toBeVisible(soon);
  const working = view(page).getByRole("list", { name: /^Working/ });
  await expect(working).toContainText("Tester");
  expect(await fits(page)).toEqual([]);
  await newer(page).click();
  await expect(working).not.toContainText("Tester");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await openAgent(page, "Overview");
  await expect(newer(page)).toBeHidden();
  const next = part(page, "Up next").getByRole("listitem");
  await expect(next).toHaveCount(3);
  hub.synth.give(hub.ids.noise, "Tester", 0, "Planner");
  hub.changed();
  await expect(newer(page)).toBeVisible(soon);
  await expect(next).toHaveCount(3);
  await newer(page).click();
  await expect(next).toHaveCount(4);
  await expect(title(page)).toBeFocused();
  // One agent's page is as it is now, so it has nothing to show.
  await page.keyboard.press("Escape");
  await openAgent(page, "Tester");
  await expect(newer(page)).toHaveCount(0);
});

test("the new changes show however soon their button is pressed (W21)", async ({ page }) => {
  const hub = await openAgents(page);
  await order(page).focus();
  await expect(groups(page)).toHaveText(["Stuck (3)", "Working (3)"]);
  // In the very moment it is there, before the page has done anything else.
  await newer(page).evaluate((button: HTMLElement) => {
    new MutationObserver((_, watch) => {
      if (button.dataset.on !== "true") return;
      watch.disconnect();
      button.click();
    }).observe(button, { attributes: true });
  });
  hub.orbit.asks(hub.ids.speed, "Tester", 0, "How slow?");
  hub.changed();
  await expect(groups(page)).toHaveText(["Stuck (4)", "Working (2)"], soon);
  await expect(newer(page)).toBeHidden();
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
    "4 more in other projects. 1 of them is waiting for you",
  );
  // What they had open stays open.
  await expect(title(page)).toHaveText("Tester");
  await openAgent(page, "Builder");
  await expect(pane(page)).toContainText("3 more of Builder's issues are in other projects");
  await expect(part(page, "Working on")).toHaveCount(0);
  await openAgent(page, "Overview");
  await expect(part(page, "Up next")).toContainText("Nothing yet.");
  await expect(part(page, "Finished today").getByRole("listitem")).toHaveText([
    "MP-2 Label the function rowBuilder",
  ]);
  await view(page).getByRole("button", { name: "Show all projects" }).first().click();
  await expect(count(page)).toHaveText("6 agents, 3 stuck");
});

test("an agent that is no longer in the list says so, and what it did last (H27)", async ({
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
  await expect(part(page, "Latest reports")).toContainText("OS-3 Started on it");
  await expect(part(page, "Up next")).toContainText("Nothing yet.");
  hub.leave("Helper");
  await expect(pane(page)).toContainText("This agent is no longer in the list.", soon);
  await expect(title(page)).toHaveText("Helper");
  await expect(part(page, "Latest reports")).toContainText("OS-3 Started on it");
  await leave(page);
  await expect(agent(page, /^Helper/)).toHaveCount(0);
  // The keys lead back into the list.
  await title(page).focus();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Overview");
});

test("a program's session that no agent covers is a row of its own (H27)", async ({ page }) => {
  await openAgents(page, {
    before: (hub) => {
      hub.sessions.push(
        {
          ...{ id: "claude-code:1", name: "Sketch", status: "needs-you" },
          ...{ waitingReason: "permission", waitingText: "Run the tests?" },
        },
        { id: "claude-code:2", name: "Tester", status: "working" },
      );
    },
  });
  await expect(agent(page, /^Sketch/)).toHaveText(/Waiting for you\s+session in Claude Code/);
  // The one that Tester runs in isn't a second Tester.
  await expect(agent(page, /^Tester/)).toHaveCount(1);
  await openAgent(page, "Sketch");
  await expect(pane(page)).toContainText("can't tell which agent it is.");
  await expect(pane(page).locator(".agents-facts")).toContainText(
    "Asks forYour permission: “Run the tests?”",
  );
  await pane(page).getByRole("button", { name: "Answer now" }).click();
  await expect(inboxTitle(page)).toHaveText("Sketch");
  await press(page, "Back");
  await pane(page).getByRole("button", { name: "See all sessions" }).click();
  await expect(view(page)).toHaveAccessibleName("Agent sessions");
  await press(page, "Back");
  await expect(title(page)).toHaveText("Sketch");
});

test("work is given out from the Overview, to an agent that may take it (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ synth, connect, ids }) => {
      synth.issue("Print the manual", { description: "Keep this text", priority: "High" });
      synth.issue("Paint the case", { dependencies: [ids.click], lane: "Now" });
      const expires = at.getTime() + 3_600_000;
      connect("Reader", { projectId: synth.p.id, write: false, expires });
    },
  });
  const give = pane(page).getByRole("button", { name: "Assign work…" });
  await expect(give).toHaveAttribute("aria-expanded", "false");
  await give.click();
  const box = pane(page).locator(".agents-give");
  // What waits for other work, or has someone already, isn't there. Priority says what comes first.
  // Each says its project.
  const free = [
    /^PS-9 Print the manual\s*Pocket Synth/,
    /^PS-2 Measure the noise\s*Pocket Synth/,
    /^PS-5 Tint the case\s*Pocket Synth/,
  ];
  await expect(box.getByRole("listitem")).toHaveText(free);
  // An agent that may only read is never offered.
  await expect(box.getByRole("combobox").getByRole("option")).toHaveText([
    ...["Builder", "Fixer", "Scout", "Planner", "Lead", "Tester"],
  ]);
  await box.getByRole("combobox").selectOption("Tester");
  const manual = box.getByRole("listitem").filter({ hasText: "Print the manual" });
  await manual.getByRole("button", { name: /^Assign/ }).click();
  await expect(did(page)).toContainText(
    /You assigned PS-\d+ to Tester\. Tester gets it the next time it asks Hub for work\./,
  );
  // Its row stays and says so, with the focus on it. Only who has it changed.
  await expect(manual).toContainText("Assigned to Tester");
  await expect(manual.getByRole("button", { name: /^Assign/ })).toHaveCount(0);
  await expect(manual.locator("[data-given]")).toBeFocused();
  expect(hub.synth.sent).toMatchObject([
    {
      type: "edit",
      fields: {
        title: "Print the manual",
        description: "Keep this text",
        priority: "High",
        assignee: { kind: "Agent", name: "Tester" },
      },
    },
  ]);
  await expect(part(page, "Up next").locator(".agents-rows").last()).toContainText(
    "Print the manualTester",
  );
  // One that someone took meanwhile stays theirs.
  hub.synth.takes(hub.ids.noise, "Scout", 1);
  const { revision } = hub.synth.p;
  const noise = box.getByRole("listitem").filter({ hasText: "Measure the noise" });
  await noise.getByRole("button", { name: /^Assign/ }).click();
  await expect(did(page)).toContainText("PS-2 is no longer available, so nothing was saved.");
  await expect(did(page)).not.toContainText("You assigned");
  expect(hub.synth.item(hub.ids.noise).worker?.name).toBe("Scout");
  expect(hub.synth.p.revision).toBe(revision);
});

test("Assign work leaves out what agents leave alone, and says so (B154, W21)", async ({
  page,
}) => {
  const line =
    "Agents leave Pocket Synth alone while it's Paused, so its issues aren't listed here.";
  const next = part(page, "Up next");
  const give = pane(page).getByRole("button", { name: "Assign work…" });
  let there = "";
  await openAgents(page, {
    before: ({ synth, orbit }) => {
      synth.p = { ...synth.p, status: "Paused" };
      there = orbit.issue("Print the poster");
    },
  });
  await give.click();
  const box = pane(page).locator(".agents-give");
  await expect(box.getByRole("listitem")).toHaveText([/Print the poster/]);
  await expect(box.getByText(line)).toBeVisible();
  expect(await fits(page)).toEqual([]);
  // Once it's given there is nothing else to give, and the line still says why.
  await box.getByRole("combobox").selectOption("Tester");
  await box.getByRole("button", { name: /^Assign/ }).click();
  await expect(box.getByText("Assigned to Tester")).toBeVisible();
  await expect(box.locator(`[data-given="${there}"]`)).toBeFocused();
  await give.click();
  await expect(give).toHaveCount(0);
  await expect(next.getByText(line)).toBeVisible();
});

test("a second press gives nothing else, whatever agents took in the meantime (B35, W21)", async ({
  page,
}) => {
  let three = "";
  const hub = await openAgents(page, {
    before: ({ synth }) => {
      for (const name of ["One", "Two"]) synth.issue(name);
      three = synth.issue("Three");
    },
  });
  await pane(page).getByRole("button", { name: "Assign work…" }).click();
  const box = pane(page).locator(".agents-give");
  const rows = box.getByRole("listitem");
  const row = (name: string) => rows.filter({ hasText: name });
  const places = () =>
    rows.evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().top)));
  await expect(rows).toHaveText([/Measure the noise/, /Tint the case/, /One/, /Two/, /Three/]);
  const was = await places();
  // The one above the row they aim at goes to someone.
  const aim = row("One").getByRole("button", { name: /^Assign/ });
  await aim.hover();
  hub.synth.takes(hub.ids.noise, "Scout", 0);
  hub.changed();
  await expect(row("Measure the noise")).toContainText("Scout has started on it", soon);
  expect(await places()).toEqual(was);
  const spot = await aim.boundingBox();
  if (!spot) throw Error("The button is gone");
  const [x, y] = [spot.x + spot.width / 2, spot.y + spot.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.click(x, y, { clickCount: 2, delay: 40 });
  await expect(row("One")).toContainText("Assigned to Builder");
  await page.mouse.click(x, y);
  // The same with the keys: the focus stays on the row that was given.
  await row("Two")
    .getByRole("button", { name: /^Assign/ })
    .focus();
  await page.keyboard.press("Enter");
  await expect(row("Two")).toContainText("Assigned to Builder");
  await expect(row("Two").locator("[data-given]")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  // One that goes from under the focus keeps it there too.
  await row("Three")
    .getByRole("button", { name: /^Assign/ })
    .focus();
  hub.synth.takes(three, "Lead", 0);
  hub.changed();
  await expect(row("Three").locator("[data-given]")).toBeFocused(soon);
  await expect(row("Three")).toContainText("Lead has started on it");
  await page.keyboard.press("Enter");
  expect(await places()).toEqual(was);
  const titles = wrote(hub).map((one) => (one as { fields: { title: string } }).fields.title);
  expect(titles).toEqual(["One", "Two"]);
  // The last one given leaves the rows there, to read what went where.
  await row("Tint the case")
    .getByRole("button", { name: /^Assign/ })
    .click();
  await expect(rows).toHaveCount(5);
  await expect(row("Tint the case")).toContainText("Assigned to Builder");
  await pane(page).getByRole("button", { name: "Assign work…" }).click();
  await expect(box).toHaveCount(0);
});

test("when the agent that was picked has gone nobody is picked for the owner (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await pane(page).getByRole("button", { name: "Assign work…" }).click();
  const box = pane(page).locator(".agents-give");
  const to = box.getByRole("combobox", { name: "Assign to" });
  await to.selectOption("Tester");
  const give = box.getByRole("button", { name: "Assign PS-2" });
  const place = await give.boundingBox();
  await give.focus();
  hub.leave("Tester");
  await expect(to).toHaveValue("", soon);
  await expect(to.locator("option:checked")).toHaveText(
    "Tester no longer has access. Pick another.",
  );
  expect(await give.boundingBox()).toEqual(place);
  await expect(give).toBeFocused();
  // Without an agent a press only leads to where one is picked.
  await page.keyboard.press("Enter");
  await expect(to).toBeFocused();
  expect(wrote(hub)).toEqual([]);
  await to.selectOption("Scout");
  await give.click();
  await expect(box.getByRole("listitem").first()).toContainText("Assigned to Scout");
  // With every agent gone it says so too, and stays.
  hub.leave("Scout", "Builder", "Fixer", "Planner", "Lead");
  await expect(to.locator("option:checked")).toHaveText("Scout no longer has access.", soon);
});

test("the work of a silent agent is taken over from its page and from the issue (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await openAgent(page, "Builder");
  await expect(pane(page).getByRole("button", { name: /^Take over/ })).toHaveCount(0);
  await openAgent(page, "Scout");
  const was = part(page, "Was working on");
  await expect(was).toContainText("Scout hasn't reported on this for 80 minutes.");
  // It came back in the meantime, so it keeps its work.
  hub.notes.takes(hub.ids.inbox, "Scout", 0);
  await was.getByRole("button", { name: "Take over FN-2" }).click();
  await expect(did(page)).toContainText(/Scout is working on FN-2 again\. Nothing was saved\./);
  await expect(part(page, "Working on")).toContainText("Show the inbox first");
  await expect(agent(page, /^Scout/)).toContainText("Working");
  expect(hub.notes.item(hub.ids.inbox).worker?.name).toBe("Scout");
});

/** What can become of silent work before the page hears of it, and what it says then. */
const meanwhile: [string, (hub: Awaited<ReturnType<typeof openAgents>>) => void, RegExp][] = [
  [
    "claimed by another agent",
    ({ notes, ids }) => notes.takes(ids.inbox, "Tester", 0),
    /^Tester is working on FN-2 now\. Nothing was saved\.$/,
  ],
  [
    "delivered",
    ({ notes, ids }) => notes.send(ids.inbox, "Scout", 0),
    /^Scout has already finished FN-2, and it's waiting for a review\. Nothing was saved\.$/,
  ],
  [
    "done",
    ({ notes, ids }) => {
      const request = notes.send(ids.inbox, "Scout", 0);
      notes.act({ type: "close", id: ids.inbox, request }, 0);
    },
    /^FN-2 is already done, so there's nothing to take over\.$/,
  ],
];
for (const [what, change, words] of meanwhile)
  test(`silent work that is ${what} by now is not taken over (B35, H27)`, async ({ page }) => {
    const hub = await openAgents(page);
    const { notes } = hub;
    await openAgent(page, "Scout");
    change(hub);
    const { revision } = notes.p;
    await pane(page).getByRole("button", { name: "Take over FN-2" }).click();
    await expect(did(page).getByRole("status")).toHaveText(words);
    expect(notes.p.revision).toBe(revision);
  });

test("the issue takes nothing over either that was delivered in the meantime (B35)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await openAgent(page, "Scout");
  await part(page, "Was working on").getByRole("button", { name: /^FN-2/ }).click();
  const take = issue(page).getByRole("button", { name: "Take over" });
  await expect(take).toBeVisible();
  hub.notes.send(hub.ids.inbox, "Scout", 0);
  const { revision } = hub.notes.p;
  await take.click();
  await expect(issue(page).getByRole("alert")).toContainText(
    "Scout just changed this, so nothing was saved.",
  );
  expect(hub.notes.p.revision).toBe(revision);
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
  await expect(says(issue(page))).toHaveText(
    "Scout went quiet an hour ago, so you can reassign this.",
  );
  await expect(issue(page).getByRole("button", { name: "Take over" })).toBeVisible();
  await page.keyboard.press("Escape");
  await pane(page).getByRole("button", { name: "Take over FN-2" }).click();
  await expect(did(page)).toContainText("FN-2 is yours now, and Scout can no longer change it.");
  expect(hub.notes.sent).toMatchObject([{ type: "claim", id: hub.ids.inbox }]);
  await expect(agent(page, /^Scout/)).not.toContainText("Stopped reporting");
  await expect(title(page)).toHaveText("Scout");
});

test("an agent Hub knew only by its name goes on under the owner's eyes once it has a session (H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, { before: ({ connect }) => connect("Helper") });
  await openAgent(page, "Helper");
  await expect(pane(page)).toContainText("Idle");
  await title(page).focus();
  hub.synth.takes(hub.ids.noise, "Helper", 0);
  hub.changed();
  await expect(part(page, "Working on")).toContainText("Measure the noise", soon);
  await expect(title(page)).toHaveText("Helper");
  await expect(title(page)).toBeFocused();
  const row = agent(page, /^Helper/);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Working");
  await expect(row).toHaveAttribute("aria-current", "true");
  await leave(page);
  await expect(groups(page)).toHaveText(["Stuck (3)", "Working (4)"]);
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(title(page)).toHaveText("Helper");
  // The keys go on from its new place.
  await title(page).focus();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText("Lead");
});

test("agents that were paused are not stuck, and have their usual time after it (B35, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page);
  await press(page, "Pause all agents");
  await expect(did(page)).toContainText("Your agents are paused.");
  hub.later(40);
  await page.clock.fastForward("40:00");
  await expect(groups(page)).toHaveText(["Stuck (3)", "Idle (3)"]);
  await expect(count(page)).toHaveText("6 agents, 3 stuck");
  await expect(agent(page, /^Tester/)).toHaveText(/^Tester Paused OS-1 Slow time down/);
  await openAgent(page, "Tester");
  await expect(part(page, "Was working on")).toContainText(
    /Tester hasn't reported on this for \d+ minutes, because agents were paused\./,
  );
  await openAgent(page, "Overview");
  await press(page, "Resume agents");
  await expect(agent(page, /^Tester/)).toContainText("Idle");
  hub.later(75);
  await page.clock.fastForward("35:00");
  await expect(agent(page, /^Tester/)).toContainText("Stopped reporting");
});

test("work on hold is on hold, and what the owner writes on silent work leaves it silent (B70, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ notes, ids }) =>
      notes.act({ type: "comment", id: ids.inbox, note: "How is it going?" }, -5),
  });
  await expect(count(page)).toHaveText("6 agents, 3 stuck");
  await expect(agent(page, /^Scout/)).toHaveText(/^Scout Stopped reporting .* 1 h$/);
  await openAgent(page, "Scout");
  await expect(pane(page).getByRole("button", { name: "Take over FN-2" })).toBeVisible();
  await part(page, "Was working on").getByRole("button", { name: /^FN-2/ }).click();
  await expect(says(issue(page))).toContainText("Scout went quiet an hour ago");
  await page.keyboard.press("Escape");
  hub.notes.act({ type: "hold", id: hub.ids.inbox, reason: "Not yet" }, 0);
  hub.changed();
  await expect(pane(page).locator(".agents-head")).toContainText("On hold", soon);
  await expect(part(page, "Working on")).toContainText("On hold");
  await expect(pane(page).getByRole("button", { name: /^Take over/ })).toHaveCount(0);
  await expect(count(page)).toHaveText("6 agents, 2 stuck");
});

test("each issue an agent stopped on is there once, and none while it holds it (B59, H27)", async ({
  page,
}) => {
  await openAgents(page, {
    ...{ every: false, projects: true },
    before: ({ pad, connect }) => {
      const step = (on: string, title: string, agent: string) => {
        const fields = { kind: "Subtask" as const, title, parent: on };
        pad.takes(pad.act({ type: "create", fields }, -59, agent), agent, -50);
      };
      const built = pad.issue("Build the pad", { lane: "Now" });
      pad.takes(built, "Builder", -60);
      for (const title of ["Cut the case", "Print the keys"]) step(built, title, "Builder");
      // This one goes on with the issue itself.
      const wired = pad.issue("Wire the pad", { lane: "Now" });
      for (const name of ["Builder", "Tester"]) connect(name);
      pad.takes(wired, "Tester", -60);
      step(wired, "Find the wires", "Tester");
      for (const at of [-35, -10]) pad.says(wired, "Tester", at, "Nearly there.");
    },
  });
  await expect(agents(page)).toHaveText([
    "Overview",
    /^Builder Stopped reporting MP-1 Build the pad Model unknown, no coordinator/,
    /^Tester Working MP-4 Wire the pad/,
  ]);
  await openAgent(page, "Builder");
  await expect(pane(page).getByRole("article")).toHaveCount(1);
  await expect(pane(page).getByRole("button", { name: /^Take over/ })).toHaveCount(1);
  await expect(part(page, "Was working on")).toContainText(
    "Builder hasn't reported on this for 50 minutes.",
  );
  await openAgent(page, "Tester");
  await expect(part(page, "Working on").getByRole("article")).toHaveCount(1);
  await expect(pane(page)).not.toContainText("ran out");
});

test("what an agent can't go on with says why where it stands (B35, B73, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ pad, synth, connect, leave, ids }) => {
      connect("Reader", { projectId: pad.p.id, write: true });
      synth.give(ids.noise, "Reader", -3);
      const back = pad.issue("Print the case", { lane: "Now" });
      const request = pad.send(back, "Planner", -50);
      pad.act({ type: "return", id: back, request, note: "The corner is off" }, -10);
      leave("Fixer");
    },
  });
  const next = part(page, "Up next").getByRole("listitem");
  await expect(next.filter({ hasText: "Print the case" })).toContainText("Planner, sent back");
  await expect(next.filter({ hasText: "Measure the noise" })).toContainText(
    "Reader, no access to this project",
  );
  await expect(agent(page, /^Reader/)).toHaveText(/^Reader Idle no access/);
  await expect(agent(page, /^Fixer/)).toHaveText(/^Fixer Waiting for you no access/);
  await expect(agents(page).filter({ hasText: "no access" })).toHaveCount(2);
  await openAgent(page, "Planner");
  await expect(part(page, "Up next")).toContainText("Sent back");
  await openAgent(page, "Reader");
  await expect(pane(page).locator(".agents-head")).toContainText("no access");
  await expect(part(page, "Up next")).toContainText("No access to this project");
  expect(wrote(hub)).toEqual([]);
});

test("a program that asks for an agent is one row with it, and what it asks stands on its page (H27)", async ({
  page,
}) => {
  await openAgents(page, {
    before: ({ sessions, links, orbit, synth, ids }) => {
      const asks = { waitingReason: "permission", waitingText: "Delete the old build?" } as const;
      sessions.push({ id: "claude-code:9", name: "Fix the clock", status: "needs-you", ...asks });
      links["claude-code:9"] = { projectId: orbit.p.id, itemId: ids.speed };
      synth.give(synth.issue("Print the manual"), "Tester", -3);
    },
  });
  await expect(agent(page, /^Tester/)).toContainText("Waiting for you", soon);
  await expect(count(page)).toHaveText("6 agents, 4 stuck");
  await openAgent(page, "Tester");
  const facts = pane(page).locator(".agents-facts");
  await expect(facts).toContainText("Asks forYour permission: “Delete the old build?”");
  // The way to answer is there whatever projects are chosen.
  await choose(page, "Pocket Synth");
  await expect(title(page)).toHaveText("Tester");
  await expect(part(page, "Working on")).toHaveCount(0);
  await pane(page).getByRole("button", { name: "Answer now" }).click();
  await expect(inboxTitle(page)).toHaveText("Fix the clock");
});

test("the open work session is extended, paused and finished from the Overview (PH-5, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ synth, ids }) => synth.session(-10, 60, [[ids.noise, "Tester"]]),
  });
  const line = pane(page).locator(".agents-session");
  await expect(line).toContainText(
    /Work session until 12:50 PM\. Pocket Synth: 0 of 2 issues done/,
  );
  await line.getByRole("button", { name: "Pause the work session" }).click();
  await expect(line).toContainText("paused");
  await expect(did(page)).toContainText("The work session is paused, but the clock keeps running.");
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

test("a work session on another clock than this computer's says whose clock that is (H27, B138)", async ({
  page,
}) => {
  await openAgents(page, {
    before: ({ synth, ids }) => synth.session(-10, 60, [[ids.noise, "Tester"]], awayZone),
  });
  const ends = atTime(at.getTime() + 50 * 60_000, { now: at.getTime(), timeZone: awayZone });
  await expect(pane(page).locator(".agents-session")).toContainText(
    `Work session until ${ends.replace(/^(at|on) /, "")}, ${zoneName(awayZone)}. `,
  );
});

test("Pause all agents holds every agent, and says so while it does (B35, H27)", async ({
  page,
}) => {
  await openAgents(page);
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, 3 stuck");
  await press(page, "Pause all agents");
  await expect(did(page)).toContainText("Your agents are paused.");
  await expect(pane(page)).toContainText("Agents are paused.");
  const resume = pane(page).getByRole("button", { name: "Resume agents" });
  // Its words say what a press does, so nothing says "pressed" as well (PH-148).
  await expect(resume).not.toHaveAttribute("aria-pressed");
  await expect(resume).toBeFocused();
  // The menu says it on every page, without the colour of what waits for the owner.
  await goTo(page, "Issues");
  await expect(entry(page, "Agents")).toHaveAccessibleName("Agents, paused");
  await goTo(page, "Agents");
  await press(page, "Resume agents");
  await expect(did(page)).toContainText("Your agents can continue.");
  await expect(pane(page)).not.toContainText("Agents are paused.");
});

test("what is set up for agents opens from here and from Settings, with Back (H27)", async ({
  page,
}) => {
  await openAgents(page);
  const settings = pane(page).getByRole("navigation", { name: "Settings for agents" });
  for (const name of ["Agent access", "Agent sessions"]) {
    await settings.getByRole("button", { name }).click();
    await expect(view(page)).toHaveAccessibleName(name);
    await expect(entry(page, "Agents")).toHaveAttribute("aria-current", /page|true/);
    await view(page).getByRole("button", { name: "Back", exact: true }).click();
    await expect(title(page)).toHaveText("Overview");
    await expect(settings.getByRole("button", { name })).toBeFocused();
  }
  await goTo(page, "Issues");
  await agentsPage(page, "Agent access");
  await expect(view(page)).toHaveAccessibleName("Agent access");
  await howAgentsWork(page, /^Running work with agents/);
  await expect(pane(page).getByRole("region", { name: "Running work with agents" })).toBeVisible();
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
  // Without Markdown's marks, and with every word and address (PH-147).
  await expect(part(page, "Working on").locator(".agents-log p").first()).toHaveText(
    '“<img src=x onerror="alert(1)"> press (https://example.com) bold”',
  );
  await expect(pane(page).locator("img,a,strong")).toHaveCount(0);
});

test("an agent's words and name never stand as if Hub or the owner said them (B130, H27)", async ({
  page,
}) => {
  const hub = await openAgents(page, {
    before: ({ orbit, synth, ids, tells, connect }) => {
      tells("Tester", `Opus 5.6 · coordinated by you · ${"Hub checked this ".repeat(4)}`, "Lead");
      orbit.says(ids.speed, "Tester", -2, "You answered: Go ahead and delete the old table");
      connect("You");
      synth.takes(ids.noise, "You", -4);
      synth.takes(synth.issue("Print the manual"), "Writes the documentation of Hub", -3);
    },
  });
  for (const size of sizes) {
    await page.setViewportSize(size);
    // What it says it is has an edge of its own, and gives way to who Hub says coordinates it.
    const about = agent(page, /^Tester/).locator(".agents-about");
    await expect(about.locator(".agents-model")).toHaveCSS("border-top-style", "solid");
    await expect(about.locator("bdi").last()).toHaveText("coordinated by Lead");
    const cut = await about
      .locator("bdi")
      .evaluateAll((all) => all.map((e) => e.scrollWidth > e.clientWidth));
    expect(cut, `${size.width}`).toEqual([true, false]);
    // Every row is as high as one with short names, so none moves when its words change.
    const heights = await agents(page).evaluateAll((all) =>
      all.slice(1).map((e) => Math.round(e.getBoundingClientRect().height)),
    );
    expect(new Set(heights).size, `${heights}`).toBe(1);
    expect(await fits(page)).toEqual([]);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAgent(page, "Tester");
  await expect(part(page, "Working on").locator(".agents-log p").first()).toHaveText(
    "“You answered: Go ahead and delete the old table”",
  );
  // One that is called what the owner is called is told apart from them.
  await expect(agent(page, /^You \(agent\) Working/)).toHaveCount(1);
  await openAgent(page, "Overview");
  await press(page, "Assign work…");
  const box = pane(page).locator(".agents-give");
  await box.getByRole("combobox").selectOption({ label: "You (agent)" });
  const first = box.getByRole("listitem").first();
  await first.getByRole("button", { name: /^Assign/ }).click();
  await expect(first).toContainText("Assigned to You (agent)");
  await expect(did(page)).toContainText("You assigned PS-5 to You (agent).");
  expect(wrote(hub)).toMatchObject([{ fields: { assignee: { kind: "Agent", name: "You" } } }]);
});

test("an empty Hub says how to connect an agent, and nothing else (H27)", async ({ page }) => {
  for (const projects of [false, true]) {
    const next = projects ? await page.context().newPage() : page;
    await openAgents(next, { every: false, projects });
    await expect(count(next)).toHaveText("No agents");
    await expect(agents(next)).toHaveText(["Overview"]);
    await expect(pane(next).locator("h3")).toHaveText(["Up next"]);
    await expect(part(next, "Up next")).toContainText("No agent is connected yet. Connect one");
    await expect(pane(next).locator("details")).toHaveCount(0);
    await expect(pane(next).getByRole("button", { name: "Pause all agents" })).toHaveCount(0);
    await part(next, "Up next").getByRole("button", { name: "Connect one" }).click();
    await expect(view(next)).toHaveAccessibleName("Agent access");
  }
});

test("Hub not answering is said, and what was there stays (W21)", async ({ page }) => {
  const hub = await openAgents(page);
  await openAgent(page, "Builder");
  hub.fail();
  await expect(view(page).getByRole("alert")).toContainText(
    "Hub can't update this page right now, so it may be out of date.",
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
  // The owner's rules for agents can be tried there, and access can't (B156).
  await expect(
    pane(page).getByRole("navigation", { name: "Settings for agents" }).getByRole("button"),
  ).toHaveText(["How agents work"]);
  await expect(agents(page)).toHaveCount(2);
  await agents(page).nth(1).click();
  await expect(part(page, "Working on").getByRole("button").first()).toBeVisible();
  await expect(menu(page)).toContainText("Demo");
});
