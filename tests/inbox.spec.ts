import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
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
import {
  entry,
  expectNeedYou,
  fold,
  goTo,
  ideaIn,
  issue,
  openPart,
  openProject,
  topBar,
  view,
} from "./fixtures/nav";
import { drawing } from "./fixtures/pictures";

/* The Inbox (B126, W22): one list of all that waits for the owner, beside what is open. A stubbed
   desktop answers by the rules every write follows, on made-up projects. */
type Opening = {
  every?: boolean;
  questions?: number;
  size?: { width: number; height: number };
  /** What else there is, made before the page opens. */
  before?: (hub: InboxHub) => void;
  /** Answers one of the desktop's calls in its place, or gives undefined to let it. */
  instead?: (name: string, cmd: { type?: string }) => unknown;
};
async function open(
  page: Page,
  { size = { width: 1280, height: 900 }, before, instead, ...what }: Opening = {},
) {
  const { module } = await runnerImport<typeof import("./fixtures/inbox-hub")>(
    fileURLToPath(new URL("./fixtures/inbox-hub.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  const { defaults } = await import("../packages/contracts/preferences");
  const hub: InboxHub = module.inboxHub(what);
  before?.(hub);
  for (const [name, answer] of Object.entries(hub.desktop) as [string, (cmd: never) => unknown][])
    await page.exposeFunction(
      `desk_${name}`,
      async (cmd: never) => (await instead?.(name, cmd)) ?? answer(cmd),
    );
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
          // A picture's bytes come as a list, since only plain values reach the page from here.
          images: async (cmd: unknown) => {
            const read = (await desk.desk_images?.(cmd)) as { picture?: { bytes: number[] } };
            const bytes = Uint8Array.from(read?.picture?.bytes ?? []);
            return read?.picture ? { ...read, picture: { ...read.picture, bytes } } : read;
          },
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
  ["Fixer wants to install", "Allow", "Fixer wants to install the test tools", "Command: npm ci"],
  ["Plan:", "Check", "Add a second key layer", "The knob turns blue."],
  ["Which filter", "Decide", "Which filter should the synth start with?", "Right for bass."],
  ["Sweep agent", "Session", "Sweep agent", "Run: npm test"],
  ["from-the-train.txt", "New", "from-the-train.txt", "<b>Check</b> the numbers."],
  ["Volume jumps", "New", "Volume jumps", "Turning the knob quickly skips from 20 to 80."],
  ["Shelves open", "Decide", "Shelves open from chat", "One click opens the shelf."],
  ["Speed control", "Check", "Speed control", "You can now slow time down and stop it."],
  ["Cut the legs", "Handoff", "Cut the legs", "Needs a saw"],
  ["The case colour", "Message", "The case colour", "Is dark green fine?"],
  ["Look at Modular", "Decide", "Look at Modular Shelving again", "Order the oak"],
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
  // Text of an agent or from a file is only ever text.
  await openRow(page, "from-the-train.txt");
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
    "Allow",
    "Fixer wants to do something that needs your permission.",
    "If you allow it, Hub asks you again in a separate window. Nothing runs before that.",
  ],
  [
    "Plan:",
    "Check",
    "A plan from Builder to approve. Nothing is built yet.",
    "If you approve, Builder can start on MP-1. You check the result before it's done.",
  ],
  [
    "Which filter",
    "Decide",
    "A question from Builder.",
    "Builder gets your answer, and Hub keeps it in Docs. If you dismiss the question, the agent hears that instead.",
  ],
  [
    "Sweep agent",
    "Session",
    "A session in Claude Code is waiting for you.",
    "Answer in Claude Code, in VS Code. Once it continues, you won't see it here any more.",
  ],
  [
    "from-the-train.txt",
    "New",
    "A note someone left for you. Hub doesn't know who wrote it.",
    "If you make it an issue, its title comes from the first line of the note.",
  ],
  [
    "Volume jumps",
    "New",
    "A new bug from Builder, not planned yet.",
    /^It'll be .* in the backlog\. An agent has to send you a plan first\./,
  ],
  [
    "The top shelf wobbles",
    "New",
    "A new bug from Builder, not planned yet.",
    "If you say no to this, nobody works on MS-2. You can still find it in Issues by its number.",
  ],
  [
    "Keys stick",
    "New",
    "A new bug you reported, not planned yet.",
    "If you merge this, MP-3 becomes part of MP-1. Whoever works on MP-1 sees it too.",
  ],
  [
    "Shelves open",
    "Decide",
    "The wording of a new requirement, from Builder. Nobody works on it yet.",
    "If you approve it, MS-R1 counts as agreed. Nobody starts before there's an issue for it.",
  ],
  [
    "Speed control",
    "Check",
    "Finished work from Builder to check.",
    "If you approve, OS-5 is done.",
  ],
  [
    "Round the knob",
    "Check",
    "Finished work from Builder to check, with 2 pictures.",
    "If you approve, OS-9 is done. Its pull request stays open until someone merges it.",
  ],
  [
    "Stay in tune",
    "Check",
    "A finished requirement to check, with 3 issues from Builder and Third.",
    "If you approve, OS-R1 is met and these 3 issues are done.",
  ],
  [
    "Cut the legs",
    "Handoff",
    "Work Builder handed to Sam.",
    "MS-1 leaves the Inbox once somebody works on it or changes it.",
  ],
  [
    "The case colour",
    "Message",
    "A question from Builder in Messages.",
    "Builder gets your reply. A reply doesn't approve any work.",
  ],
  [
    "Look at Modular",
    "Decide",
    "A reminder you set for January 5.",
    "Modular Shelving stays in the Inbox until you set another date.",
  ],
];

/** What the owner can look at, but doesn't have to. */
const aside: [string, string, string | RegExp][] = [
  [
    "Tint the case",
    "Already closed by Coordinator. You can look, but you don't have to.",
    "PS-3 stays closed, whether you say it looks good or do nothing.",
  ],
  [
    "Tune the filter",
    "Finished work from Builder. You can look, but you don't have to.",
    "If you approve, PS-4 is done.",
  ],
  ["A second filter", "An idea from Builder, not planned yet.", /^It'll be .* in the backlog\. /],
];

for (const size of [
  { width: 1280, height: 740 },
  { width: 360, height: 740 },
])
  test(`every kind says what it is and what the answer does, all in sight at ${size.width} by ${size.height} (W26)`, async ({
    page,
  }) => {
    await open(page, { size, before: more });
    for (const [part, word, is, next] of told) {
      const one = row(page, part).filter({ hasText: word }).first();
      await one.click();
      await expect.soft(pane(page).locator(".what-it-is")).toHaveText(is);
      await expect.soft(bar(page).locator(".next-step")).toHaveText(next);
      // The title and the button say it too, to whoever only hears them.
      await expect.soft(title(page)).toHaveAccessibleDescription(is);
      if (!["Handoff", "Session", "Message"].includes(word) && !part.startsWith("Look"))
        await expect
          .soft(bar(page).getByRole("button", { description: next }).first())
          .toBeVisible();
      for (const says of [pane(page).locator(".what-it-is"), title(page), bar(page)])
        await expect.soft(says, part).toBeInViewport({ ratio: 1 });
      expect.soft(await fits(page), part).toEqual([]);
      await expect(pane(page).getByText("Reading…")).toHaveCount(0);
      await shot(page, `next-${part.replace(/\W+/g, "-").toLowerCase()}-${size.width}`);
      if (size.width < 700) await press(page, "Back to the list");
    }
    await shot(page, `next-list-${size.width}`);
    // What is only worth a look says so, and nothing in it stands out as if it had to be answered.
    await worthALook(page);
    await notSorted(page);
    for (const [part, is, next] of aside) {
      await row(page, part).first().click();
      await expect.soft(pane(page).locator(".what-it-is")).toHaveText(is);
      await expect.soft(bar(page).locator(".next-step")).toHaveText(next);
      await expect.soft(pane(page).locator(".primary"), part).toHaveCount(0);
      expect.soft(await fits(page), part).toEqual([]);
      await shot(page, `next-${part.replace(/\W+/g, "-").toLowerCase()}-${size.width}`);
      if (size.width < 700) await press(page, "Back to the list");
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
  for (const [part, key, is] of [
    ["Plan:", "MP-1", "A plan from Builder to approve. Nothing is built yet."],
    ["Which filter", "PS-1", "A question from Builder."],
    ["Round the knob", "OS-9", "Finished work from Builder to check, with 2 pictures."],
    // A new one says whose it is below its text, in the same step as in the Inbox (B153).
    ["The top shelf wobbles", "MS-2", /^Reported by Builder, .+ ago\./],
  ] as const) {
    await openRow(page, part);
    await pane(page).getByRole("button", { name: key, exact: true }).click();
    if (typeof is === "string") await expect(issue(page).locator(".what-it-is")).toHaveText(is);
    else await expect(ideaIn(page)).toContainText("Work on this?");
    await expect(issue(page).locator("h2").first()).toHaveAccessibleDescription(is);
    await shot(page, `panel-${key}`);
    await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  }
  await openRow(page, "Cut the legs");
  await pane(page).getByRole("button", { name: "MS-1", exact: true }).click();
  await expect(issue(page).locator(".what-it-is")).toHaveText("Work Builder handed to Sam.");
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();

  // A requirement says it in Details, whether its wording waits or all of its work.
  await openProject(page, "Orbit Simulator");
  const part = await openPart(page, "Requirements");
  for (const [key, is, next] of [
    [
      "OS-R2",
      "The wording of a new requirement, from Builder. Nobody works on it yet.",
      "If you approve it, OS-R2 counts as agreed. Nobody starts before there's an issue for it.",
    ],
    ["OS-R1", "A finished requirement to check, with 3 issues from Builder and Third.", undefined],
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
    await expect(bar(page)).toContainText(/MS-\d+ Pack the first ten is waiting for this\./);
    await bar(page)
      .getByRole("button", { name: /Pack the first ten/ })
      .click();
    await expect(issue(page)).toContainText("Pack the first ten");
    await expect(issue(page)).toContainText("This has to wait until");
    await page.keyboard.press("Escape");
    await expect(issue(page)).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: /Pack the first ten/ })).toBeFocused();
    if (size.width < 900)
      await pane(page).getByRole("button", { name: "Back to the list" }).click();

    await openRow(page, "Save a sky");
    const several = bar(page).getByRole("button", { name: "3 other issues" });
    await expect(bar(page)).toContainText("3 other issues are waiting for this.");
    const list = page.getByRole("list", { name: "Waiting for this" });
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
    await issue(page)
      .getByRole("button", { name: /Save a sky/ })
      .first()
      .click();
    const after = await fold(page, "Issues waiting for this");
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
    const asks = pane(page).getByRole("region", { name: "Builder asked you something about this" });
    await expect(asks).toContainText("Should the paper be black?");
    await expect(bar(page)).toContainText("Builder asked you something about this.");
    await expect(approve).toHaveAttribute("aria-disabled", "true");
    await shot(page, `asks-open-${size.width}`);
    // A press on it, though it is off, brings them to the question.
    await approve.click({ force: true });
    await expect(asks.getByRole("button", { name: "Answer it" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveText("Should the paper be black?");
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
    if (size.width < 900)
      await pane(page).getByRole("button", { name: "Back to the list" }).click();

    // One in the text: they write an answer first, and it goes along with the yes.
    await openRow(page, "Show a legend");
    const text = pane(page).getByRole("region", { name: "Builder asks you something here" });
    await expect(text.locator("blockquote")).toHaveText(["Should it show on phones too?"]);
    const answer = text.getByRole("textbox", { name: "Your answer (needed)" });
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
  const stops = view(page).getByRole("list", { name: /^Holding up work/ });
  await expect(stops.getByRole("button")).toHaveText([
    /Allow.*Fixer wants to install/s,
    /Check.*Plan: Add a second key layer/s,
    /Decide.*Which filter should/s,
    /Session.*Sweep agent/s,
  ]);
  // It opens on the first, and says what it stops, which is all that is amber beside it.
  await expect(title(page)).toHaveText("Fixer wants to install the test tools");
  await expect(bar(page)).toContainText("Fixer can't go on until you answer.");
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
  await expect(pane(page)).toContainText(
    "This is waiting for your coordinator. You can also decide yourself.",
  );
  await expect(waits(page)).toHaveText(count ?? "");
  await shot(page, "unsorted");
});

test("the owner filters by kind and project, and sees what that leaves out (W22)", async ({
  page,
}) => {
  await open(page);
  await kinds(page).selectOption("Decide");
  await expect(rows(page)).toHaveText([
    /Which filter/,
    /Look at Modular Shelving again/,
    /Shelves open/,
  ]);
  await expect(waits(page)).toHaveText("3 of 15 waiting for you");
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
  await expect(waits(page)).toHaveText("15 waiting for you");
  await expect(kinds(page)).toHaveValue("");
  // The other order has the newest first, and both stay when the owner has been elsewhere.
  await view(page).getByRole("combobox", { name: "Order" }).selectOption("newest");
  // The last is folded, since a coordinator sorts it first.
  const fresh = [/Volume jumps/, /from-the-train/, /4 bugs to look at/, /A second filter/];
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
  await expect(waits(page)).toHaveText("14 waiting for you");
  await answers(page).getByRole("button", { name: "Undo" }).click();
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await expect(pane(page).getByRole("radio", { name: /Low-pass/ })).toBeChecked();
  await expect(waits(page)).toHaveText("15 waiting for you");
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
  await expect(did(page)).toContainText("You said no, and the agent knows.");
  await expect(title(page)).toHaveText("Add a second key layer");
  await openRow(page, "Shelves open");
  await press(page, "Approve the requirement");
  await expect(did(page)).toContainText("approved");
  await expect(title(page)).toHaveText("Speed control");
  await openRow(page, "The case colour");
  await pane(page).getByRole("textbox").fill("Dark green is fine.");
  await press(page, "Answer");
  await expect(did(page)).toContainText("You replied to Builder.");
  await expect(row(page, "The case colour")).toHaveCount(0);
  await openRow(page, "from-the-train.txt");
  await press(page, "Make it an issue");
  await expect(row(page, "from-the-train.txt")).toHaveCount(0);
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
  await expect(did(page)).toContainText("Added");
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
  await view(page).getByRole("button", { name: "Won't do (2)" }).click();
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
  await expect(pane(page)).toContainText("This question isn't open any more.");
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
  await expect(row(page, "Which filter")).toContainText("You asked something just now");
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
  await expect(title(page)).toHaveText("Add a second key layer");
  await expect(row(page, "Plan:")).toBeFocused();
  await page.keyboard.press("a");
  await expect(bar(page).getByRole("button", { name: "Approve and start work" })).toBeFocused();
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
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
  await row(page, "Moon drifts").or(row(page, "4 bugs")).first().click();
  await row(page, "Labels overlap").focus();
  await page.keyboard.press("x");
  await expect(view(page).getByRole("checkbox", { name: "Tick Labels overlap" })).toBeChecked();
  expect(Object.values([hub.synth, hub.pad, hub.orbit]).flatMap((d) => d.sent)).toEqual([]);
  await expect(waits(page)).toHaveText("15 waiting for you");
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
  // The focus comes a moment after the words, and Escape is heard only where that is.
  await expect(title(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, "Which filter")).toBeFocused();
  // An issue covers the Inbox here, so the keys leave that alone after an answer in it.
  await openRow(page, "Speed control");
  await pane(page).locator(".ip-key").click();
  const checks = await fold(page, "Questions and checks");
  await checks.getByRole("button", { name: "Approve and close", exact: true }).click();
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
  await expect(title(page)).toHaveText("Should part 1 be metal?");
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
  await expect(title(page)).toHaveText("What next?", soon);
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
  await expect(waits(page)).toHaveText("15 waiting for you");
  await expectNeedYou(page, 15);
});

test("the pane and the issue's panel show the same words for one check (W21)", async ({ page }) => {
  await open(page);
  await openRow(page, "Speed control");
  await pane(page).locator(".ip-key").click();
  await fold(page, "Questions and checks");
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
  await press(page, "Ask something first");
  await page.keyboard.type("Can both fit later?");
  hub.synth.act(
    { type: "answer", id: filter, request: question, outcome: "dismissed", note: "x" } as never,
    1,
  );
  hub.changed();
  await expect(pane(page)).toContainText("This question isn't open any more.", soon);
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
  await expect(pane(page)).toContainText("This isn't waiting for you any more.");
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
  await expect(title(page)).toHaveText("Which filter should the synth start with?");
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
  await pane(page).getByRole("textbox").focus();
  await page.keyboard.type("Not now, bec");
  await page.evaluate(
    (name) => window.dispatchEvent(new CustomEvent(name, { detail: "PS-3" })),
    linkEvent,
  );
  await page.keyboard.type("ause of the case");
  await expect(page.locator(".link-line")).toContainText("PS-3 opens when you stop typing.");
  await expect(issue(page)).toHaveCount(0);
  await expect(issue(page)).toBeVisible(soon);
  await expect(page.locator(".link-line")).toHaveCount(0);
  await expect(pane(page).getByRole("textbox")).toHaveValue("Not now, because of the case");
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
  await expect(title(page)).toHaveText("Should 51 be metal?");
  await expect(current).toBeInViewport({ ratio: 1 });

  await pane(page).locator(".ip-key").click();
  const claim = await fold(page, "Who's working on this");
  await claim.getByRole("button", { name: "Give to somebody else", exact: true }).click();
  await claim.getByLabel("What they need to know").fill("The red wire is loose.");
  await claim.getByLabel("Name").fill("Sam");
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await pane(page).locator(".ip-key").click();
  await fold(page, "Who's working on this");
  await expect(issue(page).getByLabel("What they need to know")).toHaveValue(
    "The red wire is loose.",
  );
  await expect(issue(page).getByLabel("Name")).toHaveValue("Sam");
  await issue(page).getByRole("button", { name: "Cancel" }).click();
  await issue(page).getByRole("button", { name: "Give to somebody else", exact: true }).click();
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
