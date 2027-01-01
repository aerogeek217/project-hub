import { expect, type Locator, type Page, test } from "@playwright/test";
import { linkEvent } from "../packages/contracts/links";
import {
  bar,
  kinds,
  moreAbout,
  notSorted,
  openRow,
  pane,
  row,
  rows,
  title,
  waits,
  worthALook,
} from "./fixtures/inbox";
import type { InboxHub } from "./fixtures/inbox-hub";
import { openInbox as open } from "./fixtures/inbox-page";
import {
  details,
  entry,
  expectNeedYou,
  find,
  fold,
  goTo,
  says as is,
  issue,
  newTask,
  openPart,
  openProject,
  strip,
  topBar,
  view,
} from "./fixtures/nav";
import { drawing } from "./fixtures/pictures";
import { suggested } from "./fixtures/suggested";

/* The Inbox (B126, W22): one list of all that waits for the owner, beside what is open. A stubbed
   desktop answers by the rules every write follows, on made-up projects. */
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
  [
    "Fixer wants to install",
    "Permission",
    "Fixer wants to install the test tools",
    "Command: npm ci",
  ],
  ["Plan:", "Review", "Add a second key layer", "The knob turns blue."],
  ["Which filter", "Decision", "Choose the filter", "Which filter should the synth start with?"],
  ["Sweep agent", "Session", "Sweep agent", "Run: npm test"],
  ["Volume jumps", "New", "Volume jumps", "Turning the knob quickly skips from 20 to 80."],
  ["Shelves open", "Decision", "Shelves open from chat", "One click opens the shelf."],
  ["Speed control", "Review", "Speed control", "You can now slow time down and stop it."],
  ["Cut the legs", "Handoff", "Cut the legs", "Needs a saw"],
  ["The case colour", "Message", "The case colour", "Is dark green fine?"],
  ["Revisit Modular", "Decision", "Revisit Modular Shelving", "Order the oak"],
];

test("every kind has a row with its word, and opens beside the list with its answer (W22)", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inbox");
  // Each counts, also the four that share a row, here and in the menu.
  await expect(waits(page)).toHaveText(`${each.length + 4} waiting for you`);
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
  // Text of an agent is only ever text.
  await openRow(page, "Volume jumps");
  await expect(pane(page)).toContainText("<b>Check</b> the encoder.");
  await expect(pane(page).locator(".ip-scroll b", { hasText: "Check" })).toHaveCount(0);
  await shot(page, "every");
});

/** What more there can be: a whole requirement, pictures, suggestions and a change to a requirement. */
function more(hub: InboxHub) {
  const { orbit, shelf, pad } = hub;
  orbit.three();
  const knob = orbit.issue("Round the knob");
  const images = (["before", "after"] as const).map((side, i) => ({
    folder: "OS",
    name: `OS-9-1-${side}.png`,
    digest: `${i + 1}`.padStart(64, "0"),
    side,
    pair: "The knob",
  }));
  const changed = "The knob has a round edge, so it no longer cuts your thumb.";
  orbit.deliver(knob, -100, { verify: { changed, test: "Turn the knob." }, images });
  const at = Date.now() - 2 * 60_000;
  const pull = {
    ...{ number: 12, title: "Round the knob", author: "builder", branch: "round-knob" },
    ...{ state: "open", sha: "a".repeat(40), items: [knob], at },
    checks: { at, passed: 3, skipped: 0, neutral: 0, running: 0, failed: 0, failing: [] },
  };
  Object.assign(hub.desktop, {
    pulls: (cmd: { itemIds?: string[] }) => ({
      ...{ access: "on", repo: "demo/orbit", at, more: 0 },
      rows: cmd.itemIds?.includes(knob) ? [{ number: 12, pull }] : [],
    }),
    images: (cmd: { image: number }) => {
      const [width, height] = [960, 600];
      const { digest } = images[cmd.image] ?? {};
      const bytes = [...drawing(width, height, cmd.image ? 0xf4 : 0xc8)];
      const picture = { bytes, type: "png", width, height, digest, changed: false, kept: "no" };
      return { type: "read", picture };
    },
  });
  const wobbles = shelf.bug("The top shelf wobbles", "It moves when you put a book on it.", {
    minutes: -230,
  });
  const note = "The new brackets hold it already.";
  shelf.decide(wobbles, { outcome: "drop", leave: true, note }, -220, "Coordinator");
  const mine = pad.mine("Keys stick in the cold", "Below ten degrees the corner key stays down.");
  const layer = pad.p.history.find(({ work }) => work && "item" in work)?.work;
  const into = layer && "item" in layer ? layer.item.id : "";
  pad.decide(mine, { outcome: "merge", leave: true, into, note: "The same key." }, -20);
}

/** Each kind: its row, the line above its title, and what its main button does. */
const told: [string, string, string, string | RegExp][] = [
  [
    "Fixer wants to install",
    "Permission",
    "Fixer wants to do something that needs your permission.",
    "If you allow it, Hub asks you again in a separate window. Nothing runs before that. You can't undo either answer.",
  ],
  [
    "Plan:",
    "Review",
    "Builder sent you a plan, and work can start once you approve it.",
    "If you approve, Builder can start on MP-1. You'll still review the finished work.",
  ],
  [
    "Which filter",
    "Decision",
    "Builder asked you a question, and this can't continue until you answer.",
    "Builder gets your answer, and Hub keeps it in Docs. If you dismiss the question, the agent hears that instead.",
  ],
  [
    "Sweep agent",
    "Session",
    "A session in Claude Code is waiting for you.",
    "Answer in Claude Code, in VS Code. Once it continues, you will no longer see it here.",
  ],
  [
    "Volume jumps",
    "New",
    "Builder found this bug, and you decide whether agents fix it.",
    /^It'll be .* in the backlog\. An agent has to send you a plan first\./,
  ],
  [
    "The top shelf wobbles",
    "New",
    "Builder found this bug, and you decide whether agents fix it.",
    "If you say no to this, nobody works on MS-2. You can still find it in Issues by its number.",
  ],
  [
    "Keys stick",
    "New",
    "You reported this bug, and you decide whether agents fix it.",
    "If you merge this, MP-3 becomes part of MP-1. Whoever works on MP-1 sees it too.",
  ],
  [
    "Shelves open",
    "Decision",
    "The wording of a new requirement, from Builder. Nobody works on it yet.",
    "If you approve it, MS-R1 counts as agreed. Nobody starts before there's an issue for it.",
  ],
  [
    "Speed control",
    "Review",
    "Builder finished this, and you have to review it.",
    "If you approve, OS-5 is done.",
  ],
  [
    "Round the knob",
    "Review",
    "Builder finished this, and you have to review it.",
    "If you approve, OS-9 is done. Its pull request stays open until someone merges it.",
  ],
  [
    "Stay in tune",
    "Review",
    "A finished requirement to review, with 3 issues from Builder and Third.",
    "If you approve, OS-R1 is met and these 3 issues are done.",
  ],
  [
    "Cut the legs",
    "Handoff",
    "Builder handed this to Sam, who won't know unless you tell them.",
    "MS-1 leaves the Inbox once someone works on it or changes it.",
  ],
  [
    "The case colour",
    "Message",
    "A question from Builder in Messages.",
    "Builder gets your reply. A reply doesn't approve any work.",
  ],
  [
    "Revisit Modular",
    "Decision",
    "A reminder you set for January 5, 2025.",
    "Modular Shelving stays in the Inbox until you set another date.",
  ],
];

/** What the owner can look at, but doesn't have to. */
const aside: [string, string, string | RegExp][] = [
  [
    "Tint the case",
    "Coordinator already closed this. You can look, but you don't have to.",
    "PS-3 stays closed, whether you say it looks good or do nothing.",
  ],
  [
    "Tune the filter",
    "Another agent will review what Builder finished, so there's nothing for you to do.",
    "If you approve, PS-4 is done.",
  ],
  [
    "A second filter",
    "Builder had this idea, your coordinator will decide on it first, so there's nothing for you to do.",
    /^It'll be .* in the backlog\. /,
  ],
];

for (const size of [
  { width: 1280, height: 740 },
  { width: 360, height: 740 },
])
  test(`every kind says what it is and what the answer does, all in sight at ${size.width} by ${size.height} (W26)`, async ({
    page,
  }) => {
    await open(page, { size, before: more });
    for (const [part, word, says, next] of told) {
      const one = row(page, part).filter({ hasText: word }).first();
      await one.click();
      await expect.soft(is(pane(page))).toHaveText(says);
      await expect.soft(bar(page).locator(".next-step")).toHaveText(next);
      // The title and the button say it too, to whoever only hears them.
      await expect.soft(title(page)).toHaveAccessibleDescription(says);
      if (!["Handoff", "Session", "Message"].includes(word) && !part.startsWith("Revisit"))
        await expect
          .soft(bar(page).getByRole("button", { description: next }).first())
          .toBeVisible();
      for (const one of [is(pane(page)), title(page), bar(page)])
        await expect.soft(one, part).toBeInViewport({ ratio: 1 });
      expect.soft(await fits(page), part).toEqual([]);
      await expect(pane(page).getByText("Reading…")).toHaveCount(0);
      await shot(page, `next-${part.replace(/\W+/g, "-").toLowerCase()}-${size.width}`);
      if (size.width < 700) await press(page, "Back to list");
    }
    await shot(page, `next-list-${size.width}`);
    // What is only worth a look says so, and nothing in it stands out as if it had to be answered.
    await worthALook(page);
    await notSorted(page);
    for (const [part, says, next] of aside) {
      await row(page, part).first().click();
      await expect.soft(is(pane(page))).toHaveText(says);
      await expect.soft(bar(page).locator(".next-step")).toHaveText(next);
      await expect.soft(bar(page).locator(".primary"), part).toHaveCount(0);
      expect.soft(await fits(page), part).toEqual([]);
      await shot(page, `next-${part.replace(/\W+/g, "-").toLowerCase()}-${size.width}`);
      if (size.width < 700) await press(page, "Back to list");
    }
  });

test("the issue's panel, a project's Details and Agents say it in the same words (W26)", async ({
  page,
}) => {
  const before = (hub: InboxHub) => {
    more(hub);
    hub.orbit.propose({ title: "Show the time" }, "Nobody can tell how fast it runs.");
  };
  await open(page, { size: { width: 1280, height: 740 }, before });
  // An issue is the same wherever it is open: where it stands, its title and its answers (B181).
  for (const [part, key, name] of [
    ["Plan:", "MP-1", "Builder sent you a plan, and work can start once you approve it."],
    [
      "Which filter",
      "PS-1",
      "Builder asked you a question, and this can't continue until you answer.",
    ],
    ["Round the knob", "OS-9", "Builder finished this, and you have to review it."],
    [
      "The top shelf wobbles",
      "MS-2",
      "Builder found this bug, and you decide whether agents fix it.",
    ],
    ["Cut the legs", "MS-1", "Builder handed this to Sam, who won't know unless you tell them."],
  ] as const) {
    await openRow(page, part);
    await find(page, key);
    for (const at of [pane(page), issue(page)]) {
      await expect(is(at)).toHaveText(name);
      await expect(at.locator("h2").first()).toHaveAccessibleDescription(name);
    }
    const strips = [pane(page), issue(page)].map((at) => at.locator(".sheet-strip").innerText());
    const [here, there] = await Promise.all(strips);
    expect(there).toBe(here);
    await shot(page, `panel-${key}`);
    await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  }

  // A requirement says it in Details, whether its wording waits or all of its work.
  await openProject(page, "Orbit Simulator");
  const part = await openPart(page, "Requirements");
  for (const [key, is, next] of [
    [
      "OS-R2",
      "The wording of a new requirement, from Builder. Nobody works on it yet.",
      "If you approve it, OS-R2 counts as agreed. Nobody starts before there's an issue for it.",
    ],
    ["OS-R1", "A finished requirement to review, with 3 issues from Builder and Third.", undefined],
  ] as const) {
    await part.getByRole("button", { name: new RegExp(`^${key}`) }).click();
    const panel = part.getByRole("region", { name: new RegExp(`^${key} `) });
    await expect(panel.locator(".what-it-is")).toHaveText(is);
    await expect(panel.getByRole("heading", { level: 3 })).toHaveAccessibleDescription(is);
    if (next) {
      await expect(panel.locator(".next-step")).toHaveText(next);
      await expect(
        panel.getByRole("button", { name: "Approve the requirement", exact: true }),
      ).toHaveAccessibleDescription(next);
    }
    await shot(page, `details-${key}`);
  }
  await goTo(page, "Agents");
  for (const [name, is] of [
    ["Fixer", "Fixer wants to do something that needs your permission."],
    ["Builder", "A plan from Builder to approve. Nothing is built yet."],
  ] as const) {
    await view(page).locator(".ip-list .inbox-row", { hasText: name }).click();
    await expect(pane(page).locator(".agents-head p")).toContainText(`${is} Waiting for you`);
  }
  await shot(page, "agents");
});

for (const size of [
  { width: 1280, height: 900 },
  { width: 390, height: 780 },
])
  test(`the Inbox names what waits for an answer, with a way to it, at ${size.width} pixels (B143)`, async ({
    page,
  }) => {
    const long = "Check that every sound still loads from the oldest backup on a slow computer";
    await open(page, {
      size,
      before: ({ orbit, shelf }) => {
        const one = shelf.issue("Glue the case");
        shelf.issue("Pack the first ten", { dependencies: [one], lane: "Now" });
        shelf.deliver(one, -30, { verify: { changed: "It holds.", test: "Shake it." } });
        const many = orbit.issue("Save a sky");
        for (const title of ["Share a sky", long, "Print a sky"])
          orbit.issue(title, { dependencies: [many], lane: "Now" });
        orbit.deliver(many, -20, { verify: { changed: "You can save.", test: "Save one." } });
      },
    });
    await openRow(page, "Glue the case");
    await expect(bar(page)).toContainText(/MS-\d+ Pack the first ten is blocked by this\./);
    await bar(page)
      .getByRole("button", { name: /Pack the first ten/ })
      .click();
    await expect(issue(page)).toContainText("Pack the first ten");
    await expect(is(issue(page))).toContainText("This can start when");
    await page.keyboard.press("Escape");
    await expect(issue(page)).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: /Pack the first ten/ })).toBeFocused();
    if (size.width < 900) await pane(page).getByRole("button", { name: "Back to list" }).click();

    await openRow(page, "Save a sky");
    const several = bar(page).getByRole("button", { name: "3 other issues" });
    await expect(bar(page)).toContainText("3 other issues are blocked by this.");
    const list = page.getByRole("list", { name: "Blocked by this" });
    await expect(list).toBeHidden();
    await several.click();
    await expect(list.getByRole("button")).toHaveText([
      /Share a sky/,
      /oldest backup/,
      /Print a sky/,
    ]);
    // All of it can be seen, and nothing of the page moved or grew for it.
    await expect(list).toBeInViewport({ ratio: 1 });
    const [at, by] = [await list.boundingBox(), await several.boundingBox()];
    expect(Math.abs((at?.x ?? 0) - (by?.x ?? 99))).toBeLessThanOrEqual(8);
    expect(await fits(page)).toEqual([]);
    await shot(page, `holds-${size.width}`);
    // Escape closes the list alone, with what is open as it was.
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(several).toBeFocused();
    await expect(title(page)).toHaveText("Save a sky");
    await several.click();
    await list.getByRole("button", { name: /Print a sky/ }).click();
    await expect(list).toBeHidden();
    await expect(issue(page)).toContainText("Print a sky");
    // The other way round, the issue names them as well.
    await is(issue(page)).getByRole("button").click();
    await expect(issue(page)).toContainText("Save a sky");
    const after = await fold(page, "Blocking");
    await expect(after.getByRole("button")).toHaveCount(3);
    await shot(page, `after-${size.width}`);
  });

for (const size of [
  { width: 1280, height: 900 },
  { width: 390, height: 780 },
])
  test(`nothing is approved past a question, and what is picked is clear, at ${size.width} pixels (B144)`, async ({
    page,
  }) => {
    const ids = { print: "", legend: "" };
    const hub = await open(page, {
      size,
      before: ({ orbit }) => {
        ids.print = orbit.issue("Print a sky");
        orbit.claim(ids.print, -90);
        orbit.ask(ids.print, "Should the paper be black?", -89);
        orbit.deliver(ids.print, -20, { verify: { changed: "It prints.", test: "Print one." } });
        ids.legend = orbit.issue("Show a legend");
        const changed = "There is a legend. Should it show on phones too?";
        orbit.deliver(ids.legend, -10, { verify: { changed, test: "Does it open?" } });
      },
    });
    /** The last thing written on some work. */
    const last = (id: string) =>
      hub.orbit.p.history
        .flatMap(({ work }) => (work && "item" in work && work.item.id === id ? [work] : []))
        .at(-1);
    const approve = bar(page).getByRole("button", { name: "Approve and close", exact: true });

    // A question of its own: the check shows it, and leads there and back.
    await openRow(page, "Print a sky");
    const asks = pane(page).getByRole("region", { name: "Builder has a question about this" });
    await expect(asks).toContainText("Should the paper be black?");
    await expect(bar(page)).toContainText("Builder has a question about this.");
    await expect(approve).toHaveAttribute("aria-disabled", "true");
    await shot(page, `asks-open-${size.width}`);
    // A press on it, though it is off, brings them to the question.
    await approve.click({ force: true });
    await expect(asks.getByRole("button", { name: "Answer it" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(pane(page)).toContainText("Should the paper be black?");
    await expect(bar(page)).toContainText("You haven't picked anything yet.");
    await expect(bar(page).getByRole("button", { name: "Answer", exact: true })).toBeDisabled();
    const high = async () => (await bar(page).boundingBox())?.height;
    const before = await high();
    await shot(page, `asks-none-picked-${size.width}`);
    await pane(page).getByRole("radio", { name: "Yes" }).check();
    await expect(bar(page)).toContainText("Your choice: Yes");
    // Nothing of the bar moves with it.
    expect(await high()).toBe(before);
    await shot(page, `asks-picked-${size.width}`);
    await bar(page).getByRole("button", { name: "Answer", exact: true }).click();
    // Back on what they were about to approve, which says what they picked.
    await expect(title(page)).toHaveText("Print a sky");
    await expect(pane(page).getByRole("list", { name: "What you answered" })).toHaveText(
      "“Should the paper be black?” You answered: Yes",
    );
    await expect(asks).toHaveCount(0);
    await expect(approve).toHaveAttribute("aria-disabled", "false");
    await shot(page, `asks-answered-${size.width}`);
    if (size.width < 900) await pane(page).getByRole("button", { name: "Back to list" }).click();

    // One in the text: they write an answer first, and it goes along with the yes.
    await openRow(page, "Show a legend");
    const text = pane(page).getByRole("region", { name: "Builder has a question for you" });
    await expect(text.locator("blockquote")).toHaveText(["Should it show on phones too?"]);
    const answer = text.getByRole("textbox", { name: "Your answer (required)" });
    await approve.click({ force: true });
    await expect(answer).toBeFocused();
    expect(last(ids.legend)?.item.stage).toBe("Review");
    await shot(page, `asks-text-${size.width}`);
    // Spaces are no answer. That it needs none is one, until they write something.
    await answer.fill("  ");
    await expect(approve).toHaveAttribute("aria-disabled", "true");
    const none = text.getByRole("checkbox", { name: "This needs no answer" });
    await none.check();
    await expect(approve).toHaveAttribute("aria-disabled", "false");
    await none.uncheck();
    await expect(approve).toHaveAttribute("aria-disabled", "true");
    await answer.fill("Only on wide ones");
    await expect(approve).toHaveAttribute("aria-disabled", "false");
    await expect(bar(page)).toContainText(/If you approve, OS-\d+ is done\./);
    expect(await fits(page)).toEqual([]);
    await approve.click();
    await expect.poll(() => last(ids.legend)?.item.stage, { timeout: 9000 }).toBe("Done");
    expect(last(ids.legend)).toMatchObject({ type: "close", note: "Only on wide ones" });
  });

test("what stops an agent comes first, and what is only worth a look is folded and not counted (W22)", async ({
  page,
}) => {
  await open(page);
  const stops = view(page).getByRole("list", { name: /^Blocking work/ });
  await expect(stops.getByRole("button")).toHaveText([
    /Permission.*Fixer wants to install/s,
    /Review.*Plan: Add a second key layer/s,
    /Decision.*Which filter should/s,
    /Session.*Sweep agent/s,
  ]);
  // It opens on the first, and says what it stops, which is all that is amber beside it.
  await expect(title(page)).toHaveText("Fixer wants to install the test tools");
  await expect(bar(page)).toContainText("Fixer can't continue until you answer.");
  await openRow(page, "Volume jumps");
  await expect(bar(page)).toContainText("");
  await expect(pane(page)).toContainText("Two people have seen it.");
  const look = view(page).locator(".ip-rows > details").first();
  await expect(look).toHaveText(/^Worth a look \(2\)/);
  await expect(row(page, "Tint the case")).toBeHidden();
  const count = await waits(page).textContent();
  await worthALook(page);
  await expect(row(page, "Tune the filter")).toBeVisible();
  await openRow(page, "Tint the case");
  await expect(pane(page)).toContainText(
    "PS-3 stays closed, whether you say it looks good or do nothing.",
  );
  // An idea nobody has put to the owner yet is one quiet line (B129).
  const ideas = view(page).locator(".ip-rows > details").last();
  await expect(ideas.locator("summary")).toHaveText("1 idea is waiting for your coordinator");
  await expect(row(page, "A second filter")).toBeHidden();
  await ideas.locator("summary").click();
  await openRow(page, "A second filter");
  await expect(is(pane(page))).toHaveText(
    "Builder had this idea, your coordinator will decide on it first, so there's nothing for you to do.",
  );
  await expect(strip(pane(page))).toContainText("You can also decide yourself.");
  await expect(waits(page)).toHaveText(count ?? "");
  await shot(page, "unsorted");
});

test("the owner filters by kind and project, and sees what that leaves out (W22)", async ({
  page,
}) => {
  await open(page);
  await kinds(page).selectOption("Decision");
  await expect(rows(page)).toHaveText([/Which filter/, /Revisit Modular Shelving/, /Shelves open/]);
  await expect(waits(page)).toHaveText("3 of 14 waiting for you");
  await expect(view(page)).toContainText("11 more of another kind");
  // What was open isn't among them, so the first of these is.
  await expect(title(page)).toHaveText("Choose the filter");
  await topBar(page).getByRole("button", { name: "All projects" }).click();
  const list = topBar(page).getByRole("group", { name: "Projects to show" });
  await list.getByRole("checkbox", { name: "Macro Pad" }).check();
  await page.keyboard.press("Escape");
  await expect(empty(page).getByRole("heading")).toHaveText("Nothing here with these filters");
  await expect(rows(page)).toHaveCount(0);
  await expectNeedYou(page, 14);
  await shot(page, "filtered-empty");
  await empty(page).getByRole("button", { name: "Show all" }).click();
  await expect(waits(page)).toHaveText("14 waiting for you");
  await expect(kinds(page)).toHaveValue("");
  // The other order has the newest first, and both stay when the owner has been elsewhere.
  await view(page).getByRole("combobox", { name: "Order" }).selectOption("newest");
  // The last is folded, since a coordinator sorts it first.
  const fresh = [/Volume jumps/, /4 bugs to look at/, /A second filter/];
  await kinds(page).selectOption("New");
  await expect(rows(page)).toHaveText(fresh);
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveText(fresh);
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
  await expect(pane(page)).toContainText(/Waiting for\s*your permission/);
  await expect(row(page, "Which filter")).toHaveCount(0);
  await expect(waits(page)).toHaveText("13 waiting for you");
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Choose the filter");
  await expect(pane(page).getByRole("radio", { name: /Low-pass/ })).toBeChecked();
  await expect(waits(page)).toHaveText("14 waiting for you");
  expect(hub.synth.sent).toEqual([]);
  await press(page, "Answer");
  await expect(title(page)).toHaveText("Sweep agent");
  // The menu counts it until it is saved.
  await expectNeedYou(page, 14);
  await expect.poll(() => hub.synth.sent.length, soon).toBe(1);
  await expectNeedYou(page, 13);
  await expect(title(page)).toHaveText("Sweep agent");

  // The same for what is saved at once: a denial, a requirement and a message.
  await openRow(page, "Fixer wants");
  await press(page, "Deny…");
  await page.keyboard.type("Not now");
  await press(page, "Deny");
  await expect(did(page)).toContainText("You said no, and the agent knows.");
  await expect(title(page)).toHaveText("Add a second key layer");
  await openRow(page, "Shelves open");
  await press(page, "Approve the requirement");
  await expect(answers(page)).toContainText("approved");
  await expect(did(page)).toBeEmpty();
  await expect(title(page)).toHaveText("Speed control");
  await openRow(page, "The case colour");
  await pane(page).getByRole("textbox").fill("Dark green is fine.");
  await press(page, "Answer");
  await expect(did(page)).toContainText("You replied to Builder.");
  await expect(row(page, "The case colour")).toHaveCount(0);
  await expectNeedYou(page, 10);
});

test("many entries of one project are one row, which unfolds to answer one or several (W22)", async ({
  page,
}) => {
  await open(page);
  await row(page, "4 bugs").click();
  await expect(row(page, "4 bugs")).toHaveAttribute("aria-expanded", "true");
  const entries = view(page).locator(".ip-entries .inbox-row");
  await expect(entries).toHaveCount(4);
  await expect(title(page)).toHaveText("Moon drifts");
  await press(page, "Add to backlog");
  await expect(answers(page)).toContainText("You added OS-1 to the backlog.");
  // With three left they stand by themselves, and the next of them is open.
  await expect(title(page)).toHaveText("Labels overlap");
  await expect(row(page, "Zoom forgets")).toBeVisible();
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Moon drifts");
  await expect(entries).toHaveCount(4);
  for (const name of ["Moon drifts", "Labels overlap"])
    await view(page)
      .getByRole("checkbox", { name: `Select ${name}` })
      .check();
  await shot(page, "ticked");
  await view(page).getByRole("button", { name: "Won't do (2)" }).click();
  await expect(row(page, "Moon drifts")).toHaveCount(0);
  await expect(row(page, "Labels overlap")).toHaveCount(0);
  // The next of the same project opens, and not the one after all of them.
  await expect(title(page)).toHaveText("Zoom forgets");
  await answers(page).getByRole("button", { name: "Undo all 2" }).click();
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
  await expect(title(page)).toHaveText("Choose the filter");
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
  await expect(title(page)).toHaveText("Choose the filter");
  await expect(pane(page)).toContainText("It covers more");
  await expect(pane(page)).toContainText("This question is no longer open.");
  await press(page, "Next");
  await expect(title(page)).toHaveText("Sweep agent");
});

test("the owner can ask something first, and the question stays with the row (W22)", async ({
  page,
}) => {
  await open(page);
  await openRow(page, "Which filter");
  await press(page, "Ask a question…");
  await expect(pane(page).getByLabel(/What do you want to ask/)).toBeFocused();
  await page.keyboard.type("Can both fit later?");
  await strip(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(row(page, "Which filter")).toContainText("You asked something just now");
  await expect(title(page)).toHaveText("Choose the filter");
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
  await expect(title(page)).toHaveText("Add a second key layer");
  await expect(row(page, "Plan:")).toBeFocused();
  await page.keyboard.press("a");
  await expect(bar(page).getByRole("button", { name: "Approve and start" })).toBeFocused();
  // Escape goes back to the button, from where the keys work on.
  await page.keyboard.press("k");
  await page.keyboard.press("d");
  await page.keyboard.type("no");
  await page.keyboard.press("Escape");
  await expect(bar(page).getByRole("button", { name: "Deny…" })).toBeFocused();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Add a second key layer");
  await page.keyboard.press("d");
  const no = pane(page).getByLabel("What should be different?");
  await expect(no).toBeFocused();
  // Where text goes, a letter is a letter.
  await page.keyboard.type("jade");
  await expect(no).toHaveValue("jade");
  await expect(title(page)).toHaveText("Add a second key layer");
  await row(page, "Which filter").focus();
  await page.keyboard.press("Enter");
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Sweep agent");
  await expect(row(page, "Sweep agent")).toBeFocused();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText("Choose the filter");
  await row(page, "Moon drifts").or(row(page, "4 bugs")).first().click();
  await row(page, "Labels overlap").focus();
  await page.keyboard.press("x");
  await expect(view(page).getByRole("checkbox", { name: "Select Labels overlap" })).toBeChecked();
  expect(Object.values([hub.synth, hub.pad, hub.orbit]).flatMap((d) => d.sent)).toEqual([]);
  await expect(waits(page)).toHaveText("14 waiting for you");
  // The page doesn't list them. The two that step through say theirs, and the guide has the rest.
  for (const [name, says] of [
    ["Next", "Next (J)"],
    ["Previous", "Previous (K)"],
  ] as const)
    await expect(pane(page).getByRole("button", { name, exact: true })).toHaveAttribute(
      "title",
      says,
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
  const back = () => press(page, "Back to list");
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
  // They went back to the list, so Undo leaves that and leads to the row it brought back (B166).
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Which filter")).toBeFocused();
  await expect(title(page)).toHaveCount(0);
  await row(page, "Which filter").click();
  await expect(pane(page).getByRole("radio", { name: /Low-pass/ })).toBeChecked();
  // With the next one still open, Undo brings back the one before.
  await press(page, "Answer");
  await expect(title(page)).toHaveText("Sweep agent");
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Choose the filter");
  // The focus comes a moment after the words, and Escape is heard only where that is.
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, "Which filter")).toBeFocused();
  // An issue covers the Inbox here, so the keys leave that alone after an answer in it.
  await openRow(page, "Speed control");
  await find(page, "os-5");
  await issue(page).getByRole("button", { name: "Approve and close", exact: true }).click();
  await expect(answers(page).getByRole("button", { name: "Undo" })).toBeFocused();
  const behind = () => page.locator(".inbox-detail h2").first().textContent();
  const was = await behind();
  await page.keyboard.press("k");
  await page.waitForTimeout(200);
  expect(await behind()).toBe(was);
  await expect(answers(page).getByRole("button", { name: "Undo" })).toBeFocused();
});

test("the last answer leaves it empty, and what comes then takes no focus (W22)", async ({
  page,
}) => {
  const hub = await open(page, { every: false, questions: 1 });
  await expect(title(page)).toHaveText("Question work 1");
  await pane(page).getByRole("radio", { name: "Yes" }).check();
  await press(page, "Answer");
  await expect(empty(page).getByRole("heading")).toHaveText("You've answered everything");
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
  await expect(title(page)).toHaveText("Second", soon);
  expect(await on()).toBe(had);
  // The empty page leads to what agents do.
  await pane(page).getByRole("radio", { name: "No" }).check();
  await press(page, "Answer");
  await empty(page)
    .getByRole("button", { name: /agents/i })
    .click();
  await expect(entry(page, "Agents")).toHaveAttribute("aria-current", "page");
  await expect(view(page)).toHaveAccessibleName("Agents");
});

test("the last one goes from the page as an agent takes it back, unless something is typed (B211, W22)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  const hands = (title: string, min: number) => {
    const id = synth.issue(title);
    synth.deliver(id, min, { verify: { changed: "It fits.", test: "Look at it." } });
    hub.changed();
    return id;
  };
  const takes = (id: string) => {
    synth.claim(id, 0);
    hub.changed();
  };
  await expect(empty(page)).toBeVisible();
  // It came up by itself, and it goes as it came.
  const first = hands("Cut the shelf", -3);
  await expect(title(page)).toHaveText("Cut the shelf", soon);
  takes(first);
  await expect(empty(page).getByRole("heading")).toHaveText("You've answered everything", soon);
  await expect(waits(page)).toHaveText("Empty");
  await expect(did(page)).toContainText("Builder took");
  await shot(page, "taken-back");
  // So does one that the owner opened, but never with what they typed there.
  const second = hands("Cut the legs", -2);
  await openRow(page, "Cut the legs");
  const box = pane(page).getByRole("textbox").last();
  await box.fill("Which saw?");
  takes(second);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(title(page)).toHaveText("Cut the legs");
  await expect(box).toHaveValue("Which saw?");
});

test("what ended while the owner was elsewhere isn't there when they return, unless they wrote in it (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  const box = pane(page).getByRole("textbox").last();
  for (const [name, typed] of [
    ["Cut the shelf", ""],
    ["Cut the legs", "Which saw?"],
  ] as const) {
    const id = synth.issue(name);
    synth.deliver(id, -3, { verify: { changed: "It fits.", test: "Look at it." } });
    hub.changed();
    await openRow(page, name);
    if (typed) await box.fill(typed);
    await goTo(page, "Issues");
    await expect(page.locator("main").getByRole("row", { name })).toContainText("Review");
    synth.claim(id, 0);
    hub.changed();
    await expect(page.locator("main").getByRole("row", { name })).toContainText(
      "In progress",
      soon,
    );
    await goTo(page, "Inbox");
    await expect(waits(page)).toHaveText("Empty");
    if (typed) await expect(title(page)).toHaveText(name);
    else {
      await expect(empty(page).getByRole("heading")).toHaveText("You've answered everything");
      await expect(title(page)).toHaveCount(0);
      await expect(did(page)).toContainText("Builder took PS-1 back.");
    }
  }
  await expect(box).toHaveValue("Which saw?");
});

type Finished = Pick<NonNullable<Parameters<typeof open>[1]>, "instead"> & { name?: string };
/** One project with something finished that waits for the owner, and what becomes of it (B211). */
async function finished(page: Page, { name = "Cut the shelf", instead }: Finished = {}) {
  const hub = await open(page, { every: false, ...(instead ? { instead } : {}) });
  const { synth } = hub;
  const send = (title: string, minutes = -3) => {
    const id = synth.issue(title);
    const verify = { changed: "It fits.", test: "1. Look at it.\n2. Lean on it." };
    synth.deliver(id, minutes, { verify });
    hub.changed();
    return id;
  };
  const takes = (id: string, minutes = 0) => {
    synth.claim(id, minutes);
    hub.changed();
  };
  const id = send(name);
  await openRow(page, name);
  /** They look at another page, `meanwhile` something happens, and they come back. */
  const away = async (meanwhile?: () => void) => {
    await goTo(page, "Issues");
    const row = page.locator("main").getByRole("row", { name });
    await expect(row).toBeVisible();
    meanwhile?.();
    if (meanwhile) await expect(row).toContainText("In progress", soon);
    await goTo(page, "Inbox");
  };
  const nothing = async () => {
    await expect(empty(page).getByRole("heading")).toHaveText("You've answered everything", soon);
    await expect(waits(page)).toHaveText("Empty");
    await expect(title(page)).toHaveCount(0);
  };
  return { hub, synth, id, send, takes, away, nothing };
}

test("back in an empty Inbox, nothing that comes in takes the focus from where the owner types (B211)", async ({
  page,
}) => {
  const { id, send, takes, away, nothing } = await finished(page);
  await away(() => takes(id));
  await nothing();
  await newTask(page, "Pocket Synth");
  await page.keyboard.type("Make a ");
  const field = issue(page).getByLabel("Title", { exact: true });
  await expect(field).toHaveValue("Make a ");
  send("Cut the legs", 1);
  await expect(waits(page)).toHaveText("1 waiting for you", soon);
  await page.keyboard.type("dent");
  await expect(field).toHaveValue("Make a dent");
  await expect(field).toBeFocused();
});

test("what the owner typed or ticked before stays beside an empty Inbox, though its form is closed (B211)", async ({
  page,
}) => {
  const { id, takes, away, send } = await finished(page);
  // A tick is no text, and it was made on an earlier visit.
  await pane(page).getByRole("checkbox", { name: "Look at it." }).check();
  await away();
  await away(() => takes(id));
  await expect(waits(page)).toHaveText("Empty");
  await expect(title(page)).toHaveText("Cut the shelf");
  await expect(pane(page).getByRole("checkbox", { name: "Look at it." })).toBeChecked();
  await expect(pane(page)).toContainText("Builder took PS-1 back.");
  // A note whose form they closed again.
  const legs = send("Cut the legs", 1);
  await openRow(page, "Cut the legs");
  await press(page, "Send back to fix…");
  await pane(page).getByLabel("What went wrong").fill("It wobbles");
  await press(page, "Cancel");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(title(page)).toHaveText("Cut the legs");
  takes(legs, 2);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(title(page)).toHaveText("Cut the legs");
  await expect(pane(page)).toContainText("It wobbles");
});

test("Open in the bar shows what an agent took back before the answer was saved (B211)", async ({
  page,
}) => {
  const { id, takes, away } = await finished(page);
  await press(page, "Send back to fix…");
  await pane(page).getByLabel("What went wrong").fill("It wobbles");
  await away();
  await press(page, "Send back");
  takes(id);
  const refused = answers(page).getByRole("button", { name: "Open", exact: true });
  await expect(refused).toBeVisible(soon);
  await refused.click();
  await expect(title(page)).toHaveText("Cut the shelf");
  await expect(pane(page)).toContainText("It wobbles");
  // It was theirs to look at, so it's there again as they come back.
  await away();
  await expect(title(page)).toHaveText("Cut the shelf");
});

test("a message that was sent doesn't keep an issue beside an empty Inbox (B211)", async ({
  page,
}) => {
  const { id, takes, nothing, away } = await finished(page);
  const box = pane(page).getByRole("textbox").last();
  await box.fill("Which saw?");
  await pane(page).getByRole("button", { name: "Send", exact: true }).click();
  await expect(box).toHaveValue("");
  // The cursor is still in the box, and they may go on writing. Elsewhere on the page it goes.
  await expect(box).toBeFocused();
  takes(id, 1);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(title(page)).toHaveText("Cut the shelf");
  await title(page).click();
  await nothing();
  await away();
  await nothing();
});

test("a line says what became of the last one, whatever it was (B211)", async ({ page }) => {
  const hub = await open(page, { every: false });
  const { synth, shelf } = hub;
  const hum = synth.bug("Hum at 50 Hz", "It hums.", { minutes: -30 });
  hub.changed();
  await openRow(page, "Hum at 50 Hz");
  synth.decide(hum, { outcome: "drop", note: "The lamp does it." }, 0, "Builder");
  hub.changed();
  await expect(empty(page)).toBeVisible(soon);
  await expect(did(page)).toContainText("Builder took PS-1 back.");
  // Work that was theirs to go on with, and that an agent goes on with now.
  const legs = shelf.issue("Cut the legs");
  shelf.claim(legs, -21);
  const worker = { kind: "Human" as const, name: "Sam" };
  shelf.act({ type: "handoff", id: legs, worker, note: "Needs a saw" }, -20, "Builder");
  hub.changed();
  await openRow(page, "Cut the legs");
  shelf.claim(legs, 1);
  hub.changed();
  await expect(empty(page)).toBeVisible(soon);
  await expect(did(page)).toContainText("Builder is working on MS-1.");
});

test("a new bug that a coordinator decides on now isn't beside an empty Inbox (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  synth.delegate();
  synth.bug("Hum at 50 Hz", "It hums.", { minutes: -30 });
  hub.changed();
  await openRow(page, "Hum at 50 Hz");
  synth.connect();
  hub.changed();
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(empty(page)).toBeVisible();
  await expect(did(page)).toContainText("A coordinator will look at PS-1 first.");
  // It's in the list for whoever wants to see it, and then it stays.
  await notSorted(page);
  await openRow(page, "Hum at 50 Hz");
  synth.issue("Something else");
  hub.changed();
  await page.waitForTimeout(6000);
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
});

test("with a filter on, what is open stays while something waits behind the filter (B211)", async ({
  page,
}) => {
  const { hub, synth, id, takes } = await finished(page);
  synth.bug("Hum at 50 Hz", "It hums.", { minutes: -30 });
  hub.changed();
  await expect(waits(page)).toHaveText("2 waiting for you", soon);
  await kinds(page).selectOption("Review");
  await expect(title(page)).toHaveText("Cut the shelf");
  takes(id);
  await expect(waits(page)).toHaveText("0 of 1 waiting for you", soon);
  await expect(title(page)).toHaveText("Cut the shelf");
  await expect(pane(page)).toContainText("Builder took PS-1 back.");
});

type Ready = Awaited<ReturnType<typeof finished>>;
const message = (page: Page) => pane(page).getByRole("textbox", { name: "Your message" });
const wrong = (page: Page) => pane(page).getByLabel("What went wrong");
const undo = (page: Page) => answers(page).getByRole("button", { name: "Undo", exact: true });
/** What they did, and what of it is left to send at the end: nothing. */
const nothingLeft: [string, (page: Page, ready: Ready) => Promise<void>][] = [
  [
    "an approval taken back",
    async (page) => {
      await press(page, "Approve and close");
      await undo(page).click();
    },
  ],
  [
    "a message sent on a later visit",
    async (page, { away }) => {
      await message(page).fill("Which saw?");
      await pane(page).getByRole("checkbox", { name: "I need an answer" }).check();
      await away();
      await expect(message(page)).toHaveValue("Which saw?");
      await press(page, "Send");
      await expect(message(page)).toHaveValue("");
    },
  ],
  [
    "a message erased on a later visit",
    async (page, { away }) => {
      await message(page).fill("Which saw?");
      await away();
      await message(page).fill("");
    },
  ],
  [
    "a step that isn't ticked any more",
    async (page, { away }) => {
      const step = pane(page).getByRole("checkbox", { name: "Look at it." });
      await step.check();
      await away();
      await step.uncheck();
    },
  ],
  [
    "a form that was cancelled empty",
    async (page) => {
      await press(page, "Send back to fix…");
      await wrong(page).fill("I");
      await wrong(page).fill("");
      await press(page, "Cancel");
    },
  ],
];
for (const [what, does] of nothingLeft)
  test(`${what} leaves nothing beside an empty Inbox (B211)`, async ({ page }) => {
    const ready = await finished(page);
    await does(page, ready);
    await expect(title(page)).toHaveText("Cut the shelf");
    await title(page).click();
    ready.takes(ready.id, 1);
    await ready.nothing();
    await expect(did(page)).toContainText("Builder took PS-1 back.");
    await ready.away();
    await ready.nothing();
  });

test("a note that is discarded leaves nothing beside an empty Inbox (B211)", async ({ page }) => {
  const { id, takes, nothing, away } = await finished(page);
  await press(page, "Send back to fix…");
  await wrong(page).fill("It wobbles");
  await press(page, "Cancel");
  takes(id);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(pane(page)).toContainText("Your note");
  await away();
  await expect(pane(page)).toContainText("It wobbles");
  await press(page, "Discard");
  await nothing();
  await away();
  await nothing();
});

test("bugs that were answered together and taken back leave nothing beside an empty Inbox (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  const names = ["Hum at 50 Hz", "Hum at 60 Hz", "Pops as it starts", "Clicks as it stops"];
  const bugs = names.map((name) => synth.bug(name, "Heard it twice.", { minutes: -30 }));
  hub.changed();
  await row(page, "4 bugs").click();
  for (const name of names)
    await view(page)
      .getByRole("checkbox", { name: `Select ${name}` })
      .check();
  await view(page).getByRole("button", { name: "Won't do (4)" }).click();
  await expect(waits(page)).toHaveText("Empty", soon);
  await answers(page).getByRole("button", { name: "Undo all 4" }).click();
  await expect(waits(page)).toHaveText("4 waiting for you", soon);
  for (const id of bugs)
    synth.decide(id, { outcome: "drop", note: "The lamp does it." }, 1, "Builder");
  hub.changed();
  await expect(empty(page)).toBeVisible(soon);
  await expect(waits(page)).toHaveText("Empty");
});

test("what they chose for a new bug stays beside an empty Inbox, and shows again (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  const hum = synth.bug("Hum at 50 Hz", "It hums.", { minutes: -30 });
  hub.changed();
  await openRow(page, "Hum at 50 Hz");
  const priority = pane(page).getByRole("combobox", { name: /^Priority/ });
  await priority.selectOption("High");
  synth.decide(hum, { outcome: "drop", note: "The lamp does it." }, 1, "Builder");
  hub.changed();
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(pane(page)).toContainText("Builder took this back.");
  await expect(priority).toHaveValue("High");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(title(page)).toHaveText("Hum at 50 Hz");
  await expect(priority).toHaveValue("High");
});

test("a tick stays through a refused answer, and through Undo on another page (B211)", async ({
  page,
}) => {
  let refuses = true;
  const { id, takes, away, send } = await finished(page, {
    instead: (name, cmd) =>
      name === "work" && refuses && cmd ? { ok: false, reason: "limited" } : undefined,
  });
  const step = pane(page).getByRole("checkbox", { name: "Look at it." });
  await step.check();
  await press(page, "Approve and close");
  await expect(answers(page)).toContainText("wasn't saved", soon);
  await expect(title(page)).toHaveText("Cut the shelf");
  await expect(step).toBeChecked();
  refuses = false;
  takes(id, 1);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(title(page)).toHaveText("Cut the shelf");
  await expect(step).toBeChecked();
  // The same with a note in a form that they closed, taken back from another page.
  const legs = send("Cut the legs", 2);
  await openRow(page, "Cut the legs");
  await press(page, "Send back to fix…");
  await wrong(page).fill("It wobbles");
  await press(page, "Cancel");
  await step.check();
  await press(page, "Approve and close");
  await goTo(page, "Issues");
  await undo(page).click();
  await goTo(page, "Inbox");
  await expect(title(page)).toHaveText("Cut the legs");
  takes(legs, 3);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(pane(page)).toContainText("It wobbles");
  await away();
  await expect(pane(page)).toContainText("It wobbles");
  await expect(step).toBeChecked();
});

test("the line about a plan reads well without its page (B211)", async ({ page }) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  synth.handsOn();
  const legs = synth.issue("Cut the legs");
  synth.plan(legs, "Cut four legs", "1. Saw them.");
  hub.changed();
  await openRow(page, "Plan:");
  synth.reword(legs, "Cut the long legs");
  hub.changed();
  await expect(empty(page)).toBeVisible(soon);
  await expect(did(page)).toContainText(
    "Coordinator changed PS-1 after its plan was sent, so the plan is out of date.",
  );
});

test("a line says who reviews what waited for the owner until now (B211)", async ({ page }) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  synth.act({ type: "level", level: "delegated", coordinator: "Planner" } as never, -290);
  const verify = { changed: "It fits.", test: "Look at it." };
  hub.heard({ Planner: true, Flight: true });
  // They have it to review, go quiet, and Hub hears from them again: first the coordinator, then
  // the agent that some work names.
  const shelf = synth.issue("Cut the shelf");
  synth.deliver(shelf, -9, { verify });
  hub.heard({ Planner: false, Flight: false });
  await openRow(page, "Cut the shelf");
  hub.heard({ Planner: true, Flight: false });
  await expect(empty(page)).toBeVisible(soon);
  await expect(did(page)).toContainText("Another agent will review PS-1.");
  const legs = synth.issue("Cut the legs", { reviewer: { kind: "Agent", name: "Flight" } });
  synth.deliver(legs, -5, { verify });
  hub.heard({ Planner: false, Flight: false });
  await openRow(page, "Cut the legs");
  hub.heard({ Planner: true, Flight: true });
  await expect(empty(page)).toBeVisible(soon);
  await expect(did(page)).toContainText("Flight will review PS-2.");
  // It's only worth a look now, and there it stays for as long as they want.
  await worthALook(page);
  await openRow(page, "Cut the legs");
  await page.waitForTimeout(3000);
  await expect(title(page)).toHaveText("Cut the legs");
  // Planner is away as it's finished, and there again when Builder sends it once more.
  hub.heard({ Planner: false, Flight: true });
  const door = synth.issue("Cut the door");
  synth.deliver(door, -3, { verify });
  await openRow(page, "Cut the door");
  hub.heard({ Planner: true, Flight: true });
  synth.deliver(door, 1, { verify });
  await expect(empty(page)).toBeVisible(soon);
  await expect(did(page)).toContainText(
    "Builder finished PS-3 again, and this time another agent will review it.",
  );
});

test("an agent that needs a folder waits here with its project's name (PH-183)", async ({
  page,
}) => {
  const asks = (project: string) => ({
    ...{ id: crypto.randomUUID(), agent: "Fixer", action: "manageLocation · attach" },
    message: `Choose a Git repository for “${project}”`,
    detail: "Once you've chosen, Hub shows you the folder and asks if it should link it.",
    ...{ projectId: null, project, created: Date.now(), expires: Date.now() + 540_000 },
    ...{ confirming: false, choose: true },
  });
  let pending = [asks("Synth"), asks("Shelf")];
  /** What the owner does in the window: they close it first, and choose one the second time. */
  const outcomes = ["cancelled", "approved"];
  const sent: string[] = [];
  await open(page, {
    every: false,
    instead: async (name, cmd) => {
      if (name !== "inbox") return undefined;
      if (cmd.type === "list") return { state: { pending } };
      sent.push(String(cmd.type));
      await new Promise((done) => setTimeout(done, 600));
      const outcome = outcomes.shift();
      if (outcome === "approved") pending = pending.slice(1);
      return { state: { pending }, outcome };
    },
  });
  await expect(row(page, "Choose a Git repository for “Shelf”")).toBeVisible();
  await openRow(page, "Choose a Git repository for “Synth”");
  await expect(title(page)).toHaveText("Choose a Git repository for “Synth”");
  await expect(view(page)).toContainText(
    "A separate window opens where you choose it. If you close that window without choosing, the request stays here.",
  );
  expect(sent).toEqual([]);
  await press(page, "Choose…");
  await expect(did(page)).toContainText("Choose it in the window that has just opened.");
  await expect(did(page)).toContainText(
    "You didn't choose anything, so the request is still waiting for you.",
  );
  await expect(row(page, "Choose a Git repository for “Synth”")).toBeVisible();
  await press(page, "Choose…");
  await expect(did(page)).toContainText("Hub is checking what you chose.");
  await expect(row(page, "Choose a Git repository for “Synth”")).toHaveCount(0);
  await expect(row(page, "Choose a Git repository for “Shelf”")).toBeVisible();
  expect(sent).toEqual(["approve", "approve"]);
});

test("a row has the number of what it's about, all in one column on the left (PH-190)", async ({
  page,
}) => {
  const long = "A synthesizer for the pocket with a name that no list has room for";
  const hub = await open(page, {
    before: ({ synth }) => {
      synth.p = { ...synth.p, title: long };
    },
  });
  const list = page.locator(".ip-list");
  const number = (text: string) => row(page, text).first().locator(".key");
  const { synth, pad, orbit } = hub;
  // A question, a review and a plan have it, and so has what is only worth a look.
  for (const [text, key] of [
    ["Which filter should the synth start with?", "PS-1"],
    ["Speed control", "OS-5"],
    ["Add a second key layer", "MP-1"],
  ] as const)
    await expect(number(text)).toHaveText(key);
  expect([synth.p.key, pad.p.key, orbit.p.key]).toEqual(["PS", "MP", "OS"]);
  await worthALook(page);
  await expect(number("Tint the case")).toHaveText(/^PS-\d+$/);
  // Several new ones share a row that is about none of them. Each has its own.
  const many = row(page, "4 bugs");
  await expect(many.locator(".key")).toHaveCount(0);
  await many.click();
  await expect(number("Moon drifts")).toHaveText("OS-1");
  await expect(number("Pause sticks")).toHaveText("OS-4");
  // A permission isn't about an issue, so nothing stands there.
  const permission = row(page, "Fixer wants to install the test tools");
  await expect(permission.locator(".key")).toHaveCount(0);
  await expect(permission.locator(".ip-where")).toHaveText("Macro Pad");

  // They stand under each other, left of the title, and none is cut.
  for (const width of [1920, 1280, 1000, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const at = async (rows: string) =>
      page.locator(rows).evaluateAll((all) =>
        all.map((one) => {
          const box = (part: string) => one.querySelector(part)?.getBoundingClientRect();
          const [key, title, word] = [box(".key"), box(".ip-main b"), box(".ip-word")];
          return {
            left: key?.left,
            clear: !!key && !!title && key.right <= title.left,
            // On one line of its own, and not squeezed in beside the kind.
            whole: !!key && key.height < 24 && (!word || key.top >= word.bottom - 1),
          };
        }),
      );
    for (const some of [
      ".ip-rows .ip-row:has(.key):not(.ip-entries .ip-row):visible",
      ".ip-entries .ip-row:visible",
    ]) {
      const places = await at(some);
      expect(places.length).toBeGreaterThan(2);
      expect(new Set(places.map(({ left }) => left)).size, some).toBe(1);
      expect(
        places.filter(({ clear, whole }) => !clear || !whole),
        `${some} at ${width}`,
      ).toEqual([]);
    }
    await list.evaluate((one) => one.querySelector(".ip-rows")?.scrollTo(0, 0));
    await list.screenshot({ path: `test-results/inbox-numbers-${width}.png` });
  }
});

test("Pros and Cons keep the size of the text beside them (PH-190)", async ({ page }) => {
  await open(page);
  await openRow(page, "Which filter");
  const size = (e: Element) => getComputedStyle(e).fontSize;
  const pros = page.locator(".ip-option", { hasText: "Low-pass" }).locator(".ip-case > span");
  await expect(pros).toHaveText([/Pros\s*Right for bass\./, /Cons\s*Thin sounds have to wait\./]);
  for (const one of await pros.all())
    expect(await one.locator("b").first().evaluate(size)).toBe(
      await one.locator(".req-text").evaluate(size),
    );
});

for (const width of [1280, 390])
  test(`what an agent suggests to publish is read here in full, at ${width} pixels (PH-189)`, async ({
    page,
  }) => {
    const { message, detail } = suggested;
    let pending = [
      {
        ...{
          id: crypto.randomUUID(),
          agent: "Fixer",
          action: "publish · suggest",
          message,
          detail,
        },
        ...{ projectId: null, project: "Synth", confirming: false },
        ...{ created: Date.now(), expires: Date.now() + 540_000 },
      },
    ];
    await open(page, {
      size: { width, height: 800 },
      every: false,
      instead: async (name, cmd) => {
        if (name !== "inbox") return undefined;
        if (cmd.type === "list") return { state: { pending } };
        pending = [];
        return { state: { pending }, outcome: "approved" };
      },
    });
    await openRow(page, message);
    await expect(title(page)).toHaveText(message);
    const said = pane(page).locator("pre");
    await expect(said).toHaveText(detail);
    expect(await said.evaluate((pre) => pre.scrollWidth <= pre.clientWidth)).toBe(true);
    await page.screenshot({ path: `test-results/publish-suggested-${width}.png` });
    await press(page, "Allow…");
    await expect(row(page, message)).toHaveCount(0);
  });

test("the focus never ends on the page as the last one goes (B211)", async ({ page }) => {
  const permission = {
    ...{ id: crypto.randomUUID(), agent: "Fixer", action: "Run a command" },
    ...{ message: "Fixer wants to install the test tools", detail: "Command: npm ci" },
    ...{ projectId: null, project: null, created: Date.now(), expires: Date.now() + 540_000 },
    confirming: false,
  };
  let pending = [permission];
  const hub = await open(page, {
    every: false,
    instead: async (name, cmd) => {
      if (name !== "inbox") return undefined;
      if (cmd.type !== "list") {
        pending = [];
        await new Promise((done) => setTimeout(done, 2500));
        return { state: { pending }, outcome: "approved" };
      }
      return { state: { pending } };
    },
  });
  const lost = () => page.evaluate(() => document.activeElement === document.body);
  await openRow(page, "Fixer wants to install");
  // The list hears of it before the answer is back.
  await press(page, "Allow…");
  await expect(did(page)).toContainText("You allowed it.", soon);
  await expect(empty(page)).toBeVisible();
  await expect.poll(lost).toBe(false);
  // A new bug that goes to a coordinator while the focus is on its row.
  const { synth } = hub;
  synth.delegate();
  synth.bug("Hum at 50 Hz", "It hums.", { minutes: -30 });
  hub.changed();
  await openRow(page, "Hum at 50 Hz");
  await row(page, "Hum at 50 Hz").focus();
  synth.connect();
  hub.changed();
  await expect(empty(page)).toBeVisible(soon);
  await expect.poll(lost).toBe(false);
});

const step = (at: Locator) => at.getByRole("checkbox", { name: "Look at it." });
/** Where the owner answers it, or puts an end to it, while the Inbox has it open. */
const elsewhere: [string, (page: Page, ready: Ready) => Promise<void>][] = [
  [
    "approved on another page",
    async (page) => {
      await find(page, "PS-1");
      await issue(page).getByRole("button", { name: "Approve and close" }).click();
    },
  ],
  [
    "sent back on another page",
    async (page) => {
      await find(page, "PS-1");
      await issue(page).getByRole("button", { name: "Send back to fix…" }).click();
      await issue(page).getByLabel("What went wrong").fill("It wobbles");
      await issue(page).getByRole("button", { name: "Send back", exact: true }).click();
    },
  ],
  [
    "marked as done in another window",
    async (_, { hub, synth, id }) => {
      synth.act({ type: "close", id }, 1);
      hub.changed();
    },
  ],
];
for (const [what, ends] of elsewhere)
  for (const at of ["in the Inbox", "on the other page"])
    test(`a step ticked ${at} is over with what was ${what} (B211)`, async ({ page }) => {
      const ready = await finished(page);
      if (at === "in the Inbox") await step(pane(page)).check();
      await goTo(page, "Issues");
      if (at !== "in the Inbox") {
        await find(page, "PS-1");
        await step(issue(page)).check();
      }
      await ends(page, ready);
      await expect(page.getByRole("link", { name: "Inbox", exact: true })).toBeVisible(soon);
      await goTo(page, "Inbox");
      await ready.nothing();
    });

test("a note for a coordinator's review that waits for them no more is there to read (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  synth.act({ type: "level", level: "delegated", coordinator: "Planner" } as never, -290);
  hub.heard({ Planner: true });
  synth.deliver(synth.issue("Cut the shelf"), -9);
  hub.heard({ Planner: false });
  await openRow(page, "Cut the shelf");
  await press(page, "Send back to fix…");
  await pane(page).getByLabel("What has to change").fill("It wobbles");
  await press(page, "Cancel");
  hub.heard({ Planner: true });
  await theirs(page, "It wobbles");
});

async function leaves(page: Page) {
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
}
async function nothingThere(page: Page) {
  await expect(empty(page)).toBeVisible(soon);
  await expect(title(page)).toHaveCount(0);
}
/** Something of the owner's that stays beside an empty Inbox is there to read, until they discard it. */
async function theirs(page: Page, text: string) {
  await expect(waits(page)).toHaveText("Empty", soon);
  const discard = pane(page).getByRole("button", { name: "Discard", exact: true });
  for (const back of [false, true]) {
    if (back) await leaves(page);
    await expect(pane(page).getByText(text, { exact: true })).toBeVisible();
    await expect(discard).toHaveCount(1);
  }
  await discard.click();
  await nothingThere(page);
  await leaves(page);
  await nothingThere(page);
}

test("an option they chose for a question that is over goes, and what they wrote stays to read (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  const asked = (name: string, minutes: number) => {
    const id = synth.issue(name);
    synth.claim(id, minutes - 1);
    const request = synth.ask(id, `Metal for ${name}?`, minutes, true);
    hub.changed();
    return () => {
      const rest = { outcome: "dismissed", note: "Not now" } as const;
      synth.act({ type: "answer", id, request, ...rest } as never, minutes + 1);
      hub.changed();
    };
  };
  const option = pane(page).getByRole("radio", { name: "Yes" });
  for (const goes of [false, true]) {
    const ends = asked(goes ? "the shelf" : "the legs", goes ? 4 : 1);
    await openRow(page, goes ? "Metal for the shelf" : "Metal for the legs");
    await option.check();
    if (goes) await goTo(page, "Issues");
    ends();
    if (goes) {
      await expect(page.getByRole("link", { name: "Inbox", exact: true })).toBeVisible(soon);
      await goTo(page, "Inbox");
    }
    await nothingThere(page);
  }
  const ends = asked("the door", 7);
  await openRow(page, "Metal for the door");
  await option.check();
  await pane(page).getByLabel("Why (optional)").fill("It has to last");
  await title(page).click();
  ends();
  await theirs(page, "It has to last");
});

test("a comment for an agent whose request ran out stays to read (B211)", async ({ page }) => {
  let pending: object[] = [];
  const asks = (message: string) => {
    pending = [
      {
        ...{ id: crypto.randomUUID(), agent: "Fixer", action: "Run a command", message },
        ...{ detail: "Command: npm ci", projectId: null, project: null, confirming: false },
        ...{ created: Date.now(), expires: Date.now() + 540_000 },
      },
    ];
  };
  await open(page, {
    every: false,
    instead: (name) => (name === "inbox" ? { state: { pending } } : undefined),
  });
  for (const elsewhere of [false, true]) {
    const message = elsewhere ? "Fixer wants to install more" : "Fixer wants to install the tools";
    asks(message);
    await expect(waits(page)).toHaveText("1 waiting for you", soon);
    await openRow(page, message);
    await press(page, "Deny…");
    await pane(page).getByLabel("Comment for the agent").fill("Use the lockfile");
    await press(page, "Cancel");
    if (elsewhere) await goTo(page, "Issues");
    pending = [];
    if (elsewhere) {
      await expect(page.getByRole("link", { name: "Inbox", exact: true })).toBeVisible(soon);
      await goTo(page, "Inbox");
    }
    await theirs(page, "Use the lockfile");
  }
});

test("what they wrote in Details stays to read beside an empty Inbox (B211)", async ({ page }) => {
  const ready = await finished(page);
  const details = pane(page).getByRole("button", { name: /^Details/ });
  await details.click();
  const why = pane(page).getByRole("textbox", { name: "Why this has to wait" });
  await why.fill("Until the oak is here");
  await pane(page).getByRole("button", { name: "Back to issue" }).click();
  ready.takes(ready.id, 1);
  await theirs(page, "Until the oak is here");
});

test("an issue can be edited while it is open in the Inbox (B211)", async ({ page }) => {
  const ready = await finished(page);
  await pane(page)
    .getByRole("button", { name: /^Details/ })
    .click();
  await pane(page).getByRole("button", { name: "Edit", exact: true }).click();
  const named = page.getByRole("textbox", { name: "Title" });
  await named.fill("Cut the long shelf");
  // The page is drawn again with what an agent wrote meanwhile.
  ready.send("Cut the legs");
  await expect(rows(page).filter({ hasText: "Cut the legs" })).toBeVisible(soon);
  await expect(named).toHaveValue("Cut the long shelf");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(title(page)).toHaveText("Cut the shelf");
});

test("work that goes on hold leaves nothing beside an empty Inbox (B211)", async ({ page }) => {
  const ready = await finished(page);
  const hold = () => {
    ready.synth.act({ type: "hold", id: ready.id, reason: "The oak isn't here" }, 0, "Builder");
    ready.hub.changed();
  };
  hold();
  await ready.nothing();
  await expect(did(page)).toContainText(
    "Builder finished PS-1, but it's on hold, so nobody will review it until you take it off hold.",
  );
});

test("how a wait came out stays to read once its field is gone (B211)", async ({ page }) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  const id = synth.issue("Run the pump");
  synth.claim(id, -5);
  const wait = { for: "The endurance run", wake: "owner" };
  synth.act({ type: "release", id, note: "It runs", wait }, -4, "Builder");
  hub.changed();
  await openRow(page, "Run the pump");
  const result = pane(page).getByRole("textbox", { name: "Result" });
  await result.fill("It ran for six hours");
  await title(page).click();
  synth.act({ type: "hold", id, reason: "The oak isn't here" }, 0, "Builder");
  hub.changed();
  await expect(result).toHaveCount(0, soon);
  await theirs(page, "It ran for six hours");
});

test("why they were closing a topic stays to read once an agent closed it (B211)", async ({
  page,
}) => {
  const { hub, synth, id, takes } = await finished(page);
  hub.say(synth, id, "Which saw did you use?", "Scout", { kind: "question" });
  const topic = pane(page).getByRole("region", { name: "Conversation" });
  await topic.getByRole("button", { name: /Which saw did you use/ }).click(soon);
  await topic.getByRole("button", { name: /^Close topic…/ }).click();
  await pane(page).getByLabel("Why (optional)").fill("It's in the plan");
  await title(page).click();
  hub.shut(synth, id, "Scout");
  takes(id, 1);
  await theirs(page, "It's in the plan");
});

test("a note that goes along to a coordinator's review is there to read (B211)", async ({
  page,
}) => {
  const hub = await open(page, { every: false });
  const { synth } = hub;
  synth.act({ type: "level", level: "delegated", coordinator: "Planner" } as never, -290);
  hub.heard({ Planner: false });
  const id = synth.issue("Cut the shelf");
  const verify = { changed: "It fits.", test: "Look at it." };
  synth.deliver(id, -9, { verify });
  hub.changed();
  await openRow(page, "Cut the shelf");
  await press(page, "Send back to fix…");
  await wrong(page).fill("It wobbles");
  await press(page, "Cancel");
  hub.heard({ Planner: true });
  synth.deliver(id, 1, { verify });
  hub.changed();
  await expect(waits(page)).toHaveText("Empty", soon);
  await theirs(page, "It wobbles");
});

test("what they opened from the bar to see how it ended is gone as they come back (B211)", async ({
  page,
}) => {
  const { id, takes, away, nothing } = await finished(page);
  await press(page, "Send back to fix…");
  await wrong(page).fill("It wobbles");
  await away();
  await press(page, "Send back");
  takes(id);
  const refused = answers(page).getByRole("button", { name: "Open", exact: true });
  await expect(refused).toBeVisible(soon);
  await refused.click();
  await expect(pane(page)).toContainText("It wobbles");
  await press(page, "Discard");
  // They may still be reading it.
  await page.waitForTimeout(3000);
  await expect(title(page)).toHaveText("Cut the shelf");
  await away();
  await nothing();
});

test("what is open stays while the cursor is in a field of it, also an empty one (B211)", async ({
  page,
}) => {
  const { id, takes, nothing } = await finished(page);
  await press(page, "Send back to fix…");
  await expect(wrong(page)).toBeFocused();
  takes(id);
  await expect(waits(page)).toHaveText("Empty", soon);
  await expect(pane(page)).toContainText("Builder took PS-1 back.");
  await page.waitForTimeout(3000);
  await expect(wrong(page)).toBeFocused();
  await title(page).click();
  await nothing();
});

test("a reply that doesn't answer a question leaves it in the list (W22)", async ({ page }) => {
  await open(page);
  await openRow(page, "The case colour");
  await pane(page).getByRole("textbox").fill("Which green do you mean?");
  await pane(page).getByRole("checkbox", { name: "This answers the question" }).uncheck();
  await press(page, "Reply");
  await expect(did(page)).toContainText("The question is still waiting for your answer.");
  await expect(row(page, "The case colour")).toBeVisible();
  await expect(title(page)).toHaveText("The case colour");
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText("Which green do you mean?");
  await expect(waits(page)).toHaveText("14 waiting for you");
  await expectNeedYou(page, 14);
});

test("the pane and the issue's panel show the same words for one check (W21)", async ({ page }) => {
  await open(page);
  await openRow(page, "Speed control");
  await find(page, "os-5");
  const [here, there] = [pane(page), issue(page)].map((one) => one.getByLabel("What went wrong"));
  // The form opens in both, and the focus stays where they pressed.
  const no = issue(page).getByRole("button", { name: "Send back to fix…" });
  await no.click();
  await expect(there as Locator).toBeFocused();
  await issue(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(no).toBeFocused();
  // The panel covers this one, but the keyboard reaches it.
  await pane(page).getByRole("button", { name: "Send back to fix…" }).press("Enter");
  await expect(here as Locator).toBeFocused();
  await page.keyboard.type("It stops too late.");
  await expect(there as Locator).toHaveValue("It stops too late.");
  await there?.press("End");
  await page.keyboard.type(" The space bar does nothing.");
  await expect(here as Locator).toHaveValue("It stops too late. The space bar does nothing.");
  await expect(there as Locator).toBeFocused();
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await here?.press("End");
  await page.keyboard.type(" Twice.");
  await openRow(page, "Volume jumps");
  await openRow(page, "Speed control");
  await expect(here as Locator).toHaveValue(
    "It stops too late. The space bar does nothing. Twice.",
  );
});

test("what the owner was writing is there to copy when what it was for ends (W22)", async ({
  page,
}) => {
  let gone = false;
  const hub = await open(page, {
    instead: (name) => (name === "discussionsWaiting" && gone ? [] : undefined),
  });
  const { filter, question } = hub.ids;
  await openRow(page, "Which filter");
  await press(page, "Ask a question…");
  await page.keyboard.type("Can both fit later?");
  hub.synth.act(
    { type: "answer", id: filter, request: question, outcome: "dismissed", note: "x" } as never,
    1,
  );
  hub.changed();
  await expect(pane(page)).toContainText("This question is no longer open.", soon);
  await expect(pane(page)).toContainText("What you wanted to ask");
  await expect(pane(page)).toContainText("Can both fit later?");
  await shot(page, "ended-asking");

  await openRow(page, "Volume jumps");
  await press(page, "Add a reason");
  await page.keyboard.type("Only with headphones.");
  const jumps = hub.pad.p.history
    .flatMap(({ work }) => (work && "item" in work ? work.item : []))
    .find((item) => item.title === "Volume jumps");
  hub.pad.act({ type: "triage", id: jumps?.id, outcome: "drop", note: "No such knob" } as never, 1);
  hub.changed();
  await expect(row(page, "Volume jumps")).toHaveCount(0, soon);
  await expect(pane(page)).toContainText("Your note");
  await expect(pane(page)).toContainText("Only with headphones.");

  await openRow(page, "The case colour");
  await pane(page).getByRole("textbox").fill("Dark green, but matt.");
  gone = true;
  hub.changed();
  await expect(row(page, "The case colour")).toHaveCount(0, soon);
  await expect(pane(page)).toContainText("This is no longer waiting for you.");
  await expect(pane(page).getByRole("textbox")).toHaveValue("Dark green, but matt.");
  await expect(pane(page).getByRole("button", { name: "Answer" })).toBeDisabled();
});

test("the keys go on to the next one from Undo, and typing keeps the focus (W22)", async ({
  page,
}) => {
  await open(page);
  await row(page, "Plan:").focus();
  await page.keyboard.press("a");
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("Choose the filter");
  const undo = answers(page).getByRole("button", { name: "Undo" });
  await expect(undo).toBeFocused();
  await page.keyboard.press("a");
  await expect(undo).not.toBeFocused();
  await expect(pane(page).getByRole("radio").first()).toBeFocused();
  await undo.focus();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText("Sweep agent");
  await expect(row(page, "Sweep agent")).toBeFocused();
  await expect(answers(page)).toContainText("You approved the plan");

  // A link from a chat comes while they type. It opens once they pause.
  await openRow(page, "Which filter");
  await pane(page).getByRole("radio", { name: "Something else" }).check();
  await pane(page).getByLabel("Your answer").focus();
  await page.keyboard.type("Not now, bec");
  await page.evaluate(
    (name) => window.dispatchEvent(new CustomEvent(name, { detail: "PS-3" })),
    linkEvent,
  );
  await page.keyboard.type("ause of the case");
  await expect(page.locator(".link-line")).toContainText("PS-3 will open when you stop typing.");
  await expect(issue(page)).toHaveCount(0);
  await expect(issue(page)).toBeVisible(soon);
  await expect(page.locator(".link-line")).toHaveCount(0);
  await expect(pane(page).getByLabel("Your answer")).toHaveValue("Not now, because of the case");
});

test("what couldn't be saved says which one it was once the owner has gone on (W22)", async ({
  page,
}) => {
  await open(page, {
    instead: async (name, cmd) => {
      if (name !== "work" && !(name === "discuss" && cmd.type === "write")) return undefined;
      await new Promise((done) => setTimeout(done, 700));
      return { ok: false, reason: "storage" };
    },
  });
  await openRow(page, "Shelves open");
  await press(page, "Approve the requirement");
  await openRow(page, "The case colour");
  await expect(answers(page)).toContainText("Shelves open from chat");
  await pane(page).getByRole("textbox").fill("Fine");
  await press(page, "Answer");
  await openRow(page, "Volume jumps");
  await expect(answers(page)).toContainText("The case colour");
  await press(page, "Add to backlog");
  await openRow(page, "Speed control");
  await expect(answers(page)).toContainText("Volume jumps");
  await shot(page, "not-saved");
  // The reply is still there to send.
  await openRow(page, "The case colour");
  await expect(pane(page).getByRole("textbox")).toHaveValue("Fine");
});

test("the open row stays in sight, and a hand-off keeps what was typed (W21, W22)", async ({
  page,
}) => {
  await open(page, {
    every: false,
    before: ({ synth, shelf, pad }) => {
      for (const [n, desk] of [synth, shelf, pad, synth, shelf, pad].entries())
        for (const one of [1, 2, 3, 4]) {
          const id = desk.issue(`Work ${n}${one}`);
          desk.claim(id, -20 + n);
          desk.ask(id, `Should ${n}${one} be metal?`, -19 + n, true);
        }
    },
  });
  const current = rows(page).and(page.locator('[aria-current="true"]'));
  for (let i = 0; i < 16; i++) await press(page, "Next");
  await expect(current).toBeInViewport({ ratio: 1 });
  await openRow(page, "Should 51 be");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await expect(title(page)).toHaveText("Work 51");
  await expect(current).toBeInViewport({ ratio: 1 });

  await details(pane(page));
  const claim = pane(page).locator("details.fold", { hasText: "Assignment" });
  await claim.getByRole("button", { name: "Reassign…", exact: true }).click();
  await claim.getByLabel("What they need to know").fill("The red wire is loose.");
  await claim.getByLabel("Name").fill("Sam");
  await openRow(page, "Should 52 be");
  await openRow(page, "Should 51 be");
  await details(pane(page));
  await expect(claim.getByLabel("What they need to know")).toHaveValue("The red wire is loose.");
  await expect(claim.getByLabel("Name")).toHaveValue("Sam");
  // What is typed there is the same in the panel.
  await find(page, (await pane(page).locator(".key").innerText()).toLowerCase());
  await fold(page, "Assignment");
  await expect(issue(page).getByLabel("Name")).toHaveValue("Sam");
  await issue(page).getByRole("button", { name: "Cancel" }).click();
  await issue(page).getByRole("button", { name: "Reassign…", exact: true }).click();
  await expect(issue(page).getByLabel("What they need to know")).toHaveValue("");
});

test("a long list comes in parts, and what shows next doesn't open by itself (W22, B136)", async ({
  page,
}) => {
  await open(page, {
    every: false,
    before: ({ synth, shelf, pad }) => {
      for (let n = 0; n < 70; n++) {
        const desk = [synth, shelf, pad][n % 3] ?? synth;
        desk.deliver(desk.issue(`Work ${n}`), -100 + n);
      }
    },
  });
  await expect(rows(page)).toHaveCount(50);
  await expect(page.locator(".ip-rows h2")).toContainText("(70)");
  // The keys go on past the last one that was drawn.
  await rows(page).nth(49).click();
  const open49 = await title(page).textContent();
  await expect(rows(page)).toHaveCount(69);
  const more = page.getByRole("button", { name: "Show 1 more", exact: true });
  await more.press("Enter");
  await expect(rows(page)).toHaveCount(70);
  await expect(more).toHaveCount(0);
  await expect(title(page)).toHaveText(open49 ?? "");
  await expect(page.locator(".ip-rows li").nth(69)).toBeFocused();
  await rows(page).nth(49).focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("j");
  await expect(rows(page).nth(69)).toBeFocused();
  await expect(rows(page).nth(69)).toHaveAttribute("aria-current", "true");
});

test("in a narrow window a line says where the reason to close a topic is, with Discard (B216, PH-172)", async ({
  page,
}) => {
  const { hub, synth, id, takes } = await finished(page);
  await page.setViewportSize({ width: 390, height: 780 });
  hub.say(synth, id, "Which saw did you use?", "Scout", { kind: "question" });
  const topic = pane(page).getByRole("region", { name: "Conversation" });
  await topic.getByRole("button", { name: "Show it", exact: true }).click(soon);
  await topic.getByRole("button", { name: /^Close topic…/ }).click();
  await pane(page).getByLabel("Why (optional)").fill("It's in the plan");
  await goTo(page, "Issues");
  hub.shut(synth, id, "Scout");
  takes(id, 1);
  await expect(page.locator("main")).toContainText("In progress", soon);
  await goTo(page, "Inbox");
  const back = pane(page).getByRole("button", { name: "Back to list" });
  if (await back.count()) await back.click();
  const line = view(page).locator(".ip-lines p").filter({ hasText: "Your reason to close" });
  await expect(line).toContainText("“It's in the plan”");
  await expect(line).toContainText("PS-1");
  await line.getByRole("button", { name: "Discard" }).click();
  await expect(line).toHaveCount(0);
});

test("a line says that changes to an issue aren't saved once it leaves the Inbox (B216, PH-172)", async ({
  page,
}) => {
  const ready = await finished(page);
  const details = pane(page).getByRole("button", { name: /^Details/ });
  await details.click();
  await pane(page).getByRole("button", { name: "Edit", exact: true }).click();
  const named = page.getByRole("textbox", { name: "Title" });
  await named.fill("Cut the long shelf");
  const line = view(page).locator(".ip-lines p").filter({ hasText: "Your changes to" });
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  // While it waits, its row is there.
  await expect(line).toHaveCount(0);
  ready.takes(ready.id, 1);
  await expect(line).toContainText("Your changes to PS-1 Cut the shelf aren't saved yet.", soon);
  await line.getByRole("button", { name: /^PS-1/ }).click();
  await expect(named).toHaveValue("Cut the long shelf");
  await page.keyboard.press("Escape");
  await goTo(page, "Issues");
  await goTo(page, "Inbox");
  await line.getByRole("button", { name: "Discard" }).click();
  await expect(line).toHaveCount(0);
});

test("the line about the last one goes once that waits for the owner again (B216, PH-172)", async ({
  page,
}) => {
  const ready = await finished(page);
  const hold = (on: boolean) => {
    const { id } = ready;
    ready.synth.act(
      on ? { type: "hold", id, reason: "No oak" } : { type: "unhold", id },
      0,
      "Builder",
    );
    ready.hub.changed();
  };
  hold(true);
  await ready.nothing();
  await expect(did(page)).toContainText("it's on hold");
  hold(false);
  await expect(waits(page)).toHaveText("1 waiting for you", soon);
  await expect(did(page)).not.toContainText("it's on hold");
});

test("what the owner typed for an issue stays to read when its project leaves Hub (B216, PH-172)", async ({
  page,
}) => {
  const { hub, synth } = await finished(page);
  await press(page, "Send back to fix…");
  await wrong(page).fill("It wobbles");
  await pane(page).getByRole("textbox").last().fill("Which saw?");
  hub.leaves(synth);
  await expect(pane(page)).toContainText("This project isn't in Hub any more.", soon);
  await expect(pane(page).getByText("It wobbles", { exact: true })).toBeVisible();
  await expect(pane(page).getByText("Which saw?", { exact: true })).toBeVisible();
  for (let left = 2; left; left--)
    await pane(page).getByRole("button", { name: "Discard", exact: true }).first().click();
  await expect(pane(page).getByRole("button", { name: "Discard", exact: true })).toHaveCount(0);
});
