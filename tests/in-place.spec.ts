import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IdeaDesk } from "./fixtures/idea-desk";
import { desk, hears, leave, open } from "./fixtures/idea-page";
import {
  goTo,
  issue,
  issuesView,
  openPart,
  openProject,
  projectLink,
  projects,
  view,
} from "./fixtures/nav";

/*
 * What a row or a card says is always as it is now, and only its place waits while the owner is in
 * the page (B141, W21). Everything in it is made up.
 */

const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const newer = (page: Page) => button(view(page), "Show new changes");
const row = (page: Page, title: string) =>
  view(page).locator("[data-row]", { has: page.getByRole("button", { name: title, exact: true }) });
/** Where each row or card stands, and how big it is. */
const boxes = (page: Page, all = "[data-keeps]") =>
  view(page)
    .locator(all)
    .evaluateAll((rows) =>
      rows.map((one) => {
        const { x, y, width, height } = one.getBoundingClientRect();
        return [x, y, width, height].map((n) => Math.round(n * 2) / 2).join(" ");
      }),
    );
/** Where the owner is: on what changes, on something else, or with the focus there. */
const places = ["on it", "on another", "with the focus on it"] as const;
async function goOn(page: Page, place: (typeof places)[number], it: Locator, other: Locator) {
  await page.mouse.move(4, 4);
  if (place === "on it") await it.hover();
  else if (place === "on another") await other.hover();
  else await it.locator("[data-pick]").first().focus();
}
const edit = (d: IdeaDesk, id: string, fields: Parameters<IdeaDesk["change"]>[1]) =>
  d.change(id, fields, 0, "Coordinator");
const claim = (d: IdeaDesk, id: string, agent = "Builder") =>
  d.act({ type: "claim", id, worker: { kind: "Agent", name: agent } }, 0, agent);

const long =
  "Draw the front panel with every knob, lamp and jack where a hand finds it in the dark";
/** Some issues, one of which agents rename, begin and ask about. */
async function work(page: Page, size?: { width: number; height: number }) {
  const d = await desk();
  const panel = d.issue("Draw the panel");
  const jack = d.issue("Wire the jack");
  for (const title of ["Buy screws", "Sand the edges"]) d.issue(title);
  const print = d.issue("Print the case");
  d.other.issue("Hear stations at night");
  await open(page, d, size);
  await goTo(page, "Issues");
  return { d, panel, jack, print };
}
/** An agent begins it, gives it a long name and asks the owner about it. */
async function begins(page: Page, d: IdeaDesk, id: string) {
  edit(d, id, { title: long, priority: "High" });
  claim(d, id);
  d.ask(id, "Should every knob glow?", 0, true);
  await hears(page);
}

for (const size of [
  { width: 1280, height: 900 },
  { width: 760, height: 900 },
])
  for (const place of places)
    test(`a row of the list says at once what changed, with the owner ${place}, at ${size.width} (B141, W21)`, async ({
      page,
    }) => {
      const { d, print } = await work(page, size);
      await issuesView(page, "List");
      await goOn(page, place, row(page, "Print the case"), row(page, "Buy screws"));
      const was = await boxes(page);
      const all = await view(page).locator("[data-pick]").allTextContents();
      await begins(page, d, print);
      const it = row(page, long);
      await expect(it.locator(".issue-state")).toHaveText("Doing");
      await expect(it).toContainText("High");
      await expect(it).toContainText("Builder");
      await expect(it).toContainText("Waiting for your answer");
      await expect(it.getByText("Waiting for your answer")).toBeInViewport({ ratio: 1 });
      expect(await boxes(page)).toEqual(was);
      expect(await view(page).locator("[data-pick]").allTextContents()).toEqual(
        all.map((one) => (one === "Print the case" ? long : one)),
      );
      await expect(newer(page)).toBeVisible();
      // It comes to where it belongs, and is as high as it has to be, once they ask.
      await newer(page).click();
      await expect(view(page).locator("[data-pick]").first()).toHaveText(long);
      await expect(newer(page)).toBeHidden();
      await expect(view(page).locator("[data-kept]")).toHaveCount(0);
    });

test("a row that fits its filter no more stays with its new status, and goes when they leave (B141, W21)", async ({
  page,
}) => {
  const { d, panel } = await work(page);
  await issuesView(page, "List");
  await view(page).getByRole("combobox", { name: "Status", exact: true }).selectOption("To do");
  await row(page, "Buy screws").hover();
  const was = await boxes(page);
  claim(d, panel);
  await hears(page);
  await expect(row(page, "Draw the panel").locator(".issue-state")).toHaveText("Doing");
  await expect(view(page).locator(".issues-size")).toContainText("5 issues");
  expect(await boxes(page)).toEqual(was);
  // What they press is the issue as it is now.
  await row(page, "Draw the panel").click();
  await expect(issue(page).getByText("Builder is working on this").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await leave(page);
  await expect(row(page, "Draw the panel")).toHaveCount(0);
});

for (const place of places)
  test(`a card stays in its column and says where it belongs, with the owner ${place} (B141, W21)`, async ({
    page,
  }) => {
    const { d, panel } = await work(page);
    await issuesView(page, "Board");
    await goOn(page, place, row(page, "Draw the panel"), row(page, "Buy screws"));
    const was = await boxes(page);
    await begins(page, d, panel);
    const toDo = view(page).getByRole("region", { name: "To do", exact: true });
    const card = row(page, long);
    await expect(toDo.locator("[data-row]", { hasText: long })).toBeVisible();
    await expect(card).toContainText("Moved to Doing");
    await expect(card).toContainText("Waiting for your answer");
    await expect(card).toContainText("Builder");
    expect(await boxes(page)).toEqual(was);
    // The heads count what is there now.
    await expect(toDo.getByRole("heading", { level: 2 })).toHaveText("To do 5");
    await expect(
      view(page).getByRole("region", { name: "Doing", exact: true }).getByRole("heading", {
        level: 2,
      }),
    ).toHaveText("Doing 1");
    // Its menu goes by where it is now.
    await button(card, `Move ${long}`).click();
    await expect(card.getByRole("button", { name: "Move to To do" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Move to Doing" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await newer(page).click();
    await expect(
      view(page).getByRole("region", { name: "Doing", exact: true }).locator("[data-row]"),
    ).toHaveText(new RegExp(long));
    await expect(card).not.toContainText("Moved to");
  });

for (const place of places)
  test(`a row of the backlog keeps its number and says what became of it, with the owner ${place} (B141, W21)`, async ({
    page,
  }) => {
    const { d, jack } = await work(page);
    await issuesView(page, "Backlog");
    const synth = view(page).getByRole("region", { name: "Synth", exact: true });
    const order = () => synth.locator("ol [data-pick]").allTextContents();
    await goOn(page, place, row(page, "Wire the jack"), row(page, "Draw the panel"));
    const was = await boxes(page);
    const all = await order();
    expect(all.slice(0, 3)).toEqual(["Draw the panel", "Wire the jack", "Buy screws"]);
    claim(d, jack);
    await hears(page);
    await expect(row(page, "Wire the jack")).toContainText("Moved to Doing");
    await expect(synth.getByRole("heading", { level: 2 })).toHaveText(/Synth\s*4/);
    expect(await boxes(page)).toEqual(was);
    expect(await order()).toEqual(all);
    // Nothing goes before one that isn't there any more.
    await expect(button(view(page), "Move Wire the jack up")).toBeDisabled();
    await button(view(page), "Move Buy screws up").click();
    await expect(row(page, "Buy screws")).toHaveText(/^1/);
    expect((await order()).slice(0, 2)).toEqual(["Buy screws", "Draw the panel"]);
  });

for (const name of ["List", "Board", "Backlog"] as const)
  test(`one whose issue is gone says so on the ${name.toLowerCase()}, and opens nothing (B141, W21)`, async ({
    page,
  }) => {
    const { d } = await work(page);
    const { history } = d.other.p;
    const third = { ...d.other.p, id: crypto.randomUUID(), key: "KB", title: "Keyboard" };
    Object.assign(third, { revision: 1, history: history.slice(0, 1) });
    const all = d.projects;
    d.projects = () => [...all.call(d), third];
    await issuesView(page, name);
    const night = row(page, "Hear stations at night");
    await hears(page);
    await night.hover();
    const was = await boxes(page);
    d.projects = () => [d.p, third];
    await hears(page);
    await expect(night).toContainText("This issue isn't in Hub any more");
    expect(await boxes(page)).toEqual(was);
    // Playwright waits for a button that can be pressed, and this one never can.
    await night.locator("[data-pick]").click({ force: true });
    await expect(issue(page)).toHaveCount(0);
    await newer(page).click();
    await expect(night).toHaveCount(0);
  });

for (const place of places)
  test(`a card of the big picture says at once how far it is, with the owner ${place} (B141, W21)`, async ({
    page,
  }) => {
    const d = await desk();
    const sound = d.issue("Sound", { kind: "Epic", lane: "Now" });
    const parts = ["Tune the filter", "Draw the panel"].map((title) =>
      d.issue(title, { parent: sound }),
    );
    d.issue("Box", { kind: "Epic", lane: "Now" });
    d.issue("Light", { kind: "Epic", lane: "Next" });
    const echo = d.idea("Tape echo", "", { agent: "Scout" });
    const [filter = "", panel = ""] = parts;
    d.delegate();
    d.deliver(panel, -5);
    await open(page, d);
    await goTo(page, "Issues");
    await issuesView(page, "Big picture");
    await button(row(page, "Sound"), "2 issues in Sound").click();
    await view(page).getByRole("checkbox", { name: "from agents" }).check();
    await goOn(page, place, row(page, "Sound").first(), row(page, "Box"));
    const was = await boxes(page);
    claim(d, filter);
    d.ask(filter, "Should it glow?", 0, true);
    d.act({ type: "close", id: panel, note: "Drawn" }, 0, "Coordinator");
    edit(d, sound, { title: "Sound and light", lane: "Next" });
    const tail = "Tape echo with a long tail that goes on and on until somebody stops it";
    d.act({ type: "edit", id: echo, fields: { kind: "Issue", title: tail } }, 0, "Scout");
    await hears(page);
    const card = view(page).locator(".epic-card", { hasText: "Sound and light" });
    await expect(card).toContainText("1 of 2 done");
    await expect(card.getByText("1 waiting for you")).toBeInViewport({ ratio: 1 });
    await expect(card).toContainText("Under Next now");
    await expect(card.getByRole("listitem").filter({ hasText: "Draw the panel" })).toContainText(
      "Done",
    );
    await expect(row(page, tail)).toBeVisible();
    expect(await boxes(page)).toEqual(was);
    // Its menu goes by the lane it is in now.
    await button(card, "Move Sound and light").click();
    await expect(card.getByRole("button", { name: "Move to Now" })).toBeVisible();
    await expect(card.getByRole("button", { name: "Move to Next" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await newer(page).click();
    await expect(
      view(page).getByRole("region", { name: "Next", exact: true }).locator(".epic-card"),
    ).toHaveCount(2);
    await expect(view(page).locator("[data-kept]")).toHaveCount(0);
  });

const wants = (title: string) => ({
  ...{ title, statement: "It does." },
  criteria: [{ text: "Yes" }],
});
for (const place of places)
  test(`the Details say at once what is so, where it stands, with the owner ${place} (B141, W21)`, async ({
    page,
  }) => {
    const d = await desk();
    for (const title of ["Stay in tune", "Start in a second", "Fit in a pocket"])
      d.act({ type: "requirement", fields: wants(title) }, -100);
    const [tune = ""] = d.p.history.flatMap(({ work }) =>
      work?.type === "requirement" ? work.requirement.id : [],
    );
    const ids = ["Tune the filter", "Draw the panel", "Order the knobs"].map((one) => d.issue(one));
    const [filter = "", panel = ""] = ids;
    const length = { type: "minutes", minutes: 240 } as const;
    const run = { objectives: ["Play a note"], coordinator: null, timeZone: "UTC", length };
    d.act({ type: "session", action: { type: "start", ...run } }, -60);
    claim(d, filter);
    claim(d, panel, "Scout");
    await open(page, d);
    await openProject(page);
    const session = await openPart(page, "Work sessions");
    const wanted = await openPart(page, "Requirements");
    const chip = wanted.locator(".req-chip", { hasText: "Stay in tune" });
    await page.mouse.move(4, 4);
    if (place === "on it") await chip.hover();
    else if (place === "on another") await wanted.locator(".req-chip").last().hover();
    else await chip.focus();
    const was = await boxes(page);
    d.act({ type: "cite", id: filter, add: [tune] }, 0, "Builder");
    d.act({ type: "review", id: panel, note: "Drawn" }, 0, "Scout");
    d.act(
      { type: "create", fields: { kind: "Issue", title: "Buy screws", stage: "To do" } },
      0,
      "Scout",
    );
    d.act({ type: "document", fields: { ...note, title: "Which knobs" } }, 0, "Scout");
    await hears(page);
    await expect(chip).toContainText("being worked on", { ignoreCase: true });
    const working = session.getByRole("region", { name: "Being worked on" });
    await expect(working).toContainText("Being worked on (1)");
    await expect(working.getByRole("listitem").filter({ hasText: "Draw the panel" })).toContainText(
      "In review now",
    );
    await expect(view(page).getByRole("link", { name: "Issues (4 open)" })).toBeVisible();
    await expect(view(page).getByRole("link", { name: "Docs (1)" })).toBeVisible();
    expect(await boxes(page)).toEqual(was);
    await newer(page).click();
    await expect(session.getByRole("region", { name: "In review" })).toContainText("Draw the");
    await expect(view(page).locator("[data-kept]")).toHaveCount(0);
  });

const note = { kind: "Decision", body: "The small ones.", source: 1 } as const;
test("an open document says what it says by now, and the list keeps its order (B141, W21)", async ({
  page,
}) => {
  const d = await desk();
  const about = { ...note, body: "The small ones.\n\nThey fit." };
  d.act({ type: "document", fields: { ...about, title: "Which knobs" } }, -5, "Scout");
  await open(page, d);
  await openProject(page);
  await projectLink(page, "Docs");
  const doc = view(page).locator(".inspector");
  await doc.getByRole("heading", { name: "Which knobs" }).hover();
  const was = await boxes(page);
  const work = d.p.history.at(-1)?.work;
  const id = work?.type === "document" ? work.document.id : "";
  const body = Array.from({ length: 30 }, (_, i) => `Line ${i}`).join("\n\n");
  d.act({ type: "document", id, fields: { ...about, title: "Which lamps", body } }, -1, "Scout");
  d.act({ type: "document", fields: { ...about, title: "Which jacks" } }, 0, "Scout");
  await hears(page);
  await expect(doc.getByRole("heading", { name: "Which lamps" })).toBeVisible();
  await expect(doc).toContainText("Line 1");
  expect(await boxes(page)).toEqual(was);
  await expect(view(page).locator(".docs .ticket")).toHaveCount(1);
  await newer(page).click();
  await expect(view(page).locator(".docs .ticket")).toHaveText([/Which jacks/, /Which lamps/]);
});

for (const place of places)
  test(`a card of Projects says at once how it stands, with the owner ${place} (B141, W21)`, async ({
    page,
  }) => {
    const d = await desk();
    const panel = d.issue("Draw the panel");
    const { history } = d.other.p;
    const third = { ...d.other.p, id: crypto.randomUUID(), key: "KB", title: "Keyboard" };
    Object.assign(third, { revision: 1, history: history.slice(0, 1), status: "Active" });
    d.projects = () => [d.p, d.other.p, third];
    await open(page, d);
    await goTo(page, "Projects");
    const at = (name: string) => projects(page).locator(".project-card", { hasText: name });
    await goOn(page, place, at("Synth"), at("Keyboard"));
    const all = () =>
      at("").evaluateAll((cards) => cards.map((one) => one.getBoundingClientRect()));
    const was = await all();
    claim(d, panel);
    d.ask(panel, "Should it glow?", 0, true);
    d.act(
      { type: "create", fields: { kind: "Epic", title: "Sound", lane: "Now", stage: "To do" } },
      0,
      "Scout",
    );
    d.projects = () => [d.p, d.other.p];
    await hears(page);
    const synth = at("Synth");
    await expect(synth).toContainText(/1\s*waiting for you/);
    await expect(synth.getByText("waiting for you")).toBeInViewport({ ratio: 1 });
    await expect(synth).toContainText("Now: Sound");
    const gone = at("Keyboard");
    await expect(gone).toContainText("This project isn't in Hub any more.");
    expect(await all()).toEqual(was);
    await gone.locator("[data-pick]").click({ force: true });
    await expect(projects(page).getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
    await button(projects(page), "Show new changes").click();
    await expect(gone).toHaveCount(0);
    await expect(projects(page).locator("[data-kept]")).toHaveCount(0);
  });

test("in a narrow window the statuses above the board count on without moving (B136, B141, W21)", async ({
  page,
}) => {
  const d = await desk();
  for (let n = 1; n <= 9; n++) d.issue(`Part ${n}`);
  await open(page, d, { width: 360, height: 740 });
  await goTo(page, "Issues");
  await issuesView(page, "Board");
  const ways = view(page).getByRole("navigation", { name: "Status to show" }).getByRole("button");
  await expect(ways.first()).toHaveText("Ideas 0");
  await expect(ways.nth(1)).toHaveText("To do 9");
  await ways.nth(2).focus();
  const was = await boxes(page, ".issue-one button");
  d.act({ type: "create", fields: { kind: "Issue", title: "Part 10" } }, 0, "Scout");
  await hears(page);
  await expect(ways.nth(1)).toHaveText("To do 10");
  expect(await boxes(page, ".issue-one button")).toEqual(was);
  await expect(newer(page)).toBeVisible();
});

test("what comes after the cards that are drawn only counts, and is no new change (B136, B141, W21)", async ({
  page,
}) => {
  const d = await desk();
  const epic = (title: string) => d.issue(title, { kind: "Epic", lane: "Later" });
  for (let n = 1; n <= 31; n++) epic(`Part ${n}`);
  await open(page, d);
  await goTo(page, "Issues");
  await issuesView(page, "Big picture");
  const later = view(page).getByRole("region", { name: "Later", exact: true });
  await expect(later.locator(".epic-card")).toHaveCount(30);
  await later.locator("[data-pick]").first().focus();
  d.act(
    { type: "create", fields: { kind: "Epic", title: "Part 32", lane: "Later" } },
    0,
    "Coordinator",
  );
  await hears(page);
  await expect(later.getByRole("heading", { level: 2 })).toHaveText("Later 32");
  await expect(button(later, "Show 2 more")).toBeVisible();
  await expect(later.locator(".epic-card")).toHaveCount(30);
  await expect(newer(page)).toBeHidden();
});
