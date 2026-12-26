import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { linkEvent } from "../packages/contracts/links";
import type { WorkInput } from "../packages/contracts/work";
import { overview } from "./fixtures/agents";
import {
  folded as more,
  moreAbout,
  notSorted,
  openRow,
  pane,
  row,
  rows,
  title,
  waits,
} from "./fixtures/inbox";
import {
  chooseMore,
  everyIssue,
  expectNeedYou,
  find,
  fold,
  goTo,
  head,
  ideaIn,
  issue,
  issueRow,
  issuesView,
  openProject,
  projectCard,
  projectIssues,
  projectLink,
  ready,
  says,
  status,
  topBar,
  view,
} from "./fixtures/nav";
import type { TriageDesk } from "./fixtures/triage-desk";

/* What the owner does with reports and ideas (H37, B64). A stubbed desktop answers by the rules
   every write follows, on synthetic projects. */
const at = new Date(2026, 11, 22, 12);
const day = 24 * 60;
const inbox = (page: Page) => page.getByRole("region", { name: "Inbox", exact: true });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
/** What the page says by itself: that something wasn't saved, or that it was put back. */
const line = (page: Page) => view(page).locator(".triage-after");
const why = (page: Page) => pane(page).getByRole("textbox", { name: "Why? (optional)" });
/** Its field, which "Add a reason" opens, with the focus in it. */
async function reason(page: Page) {
  await pane(page).getByRole("button", { name: "Add a reason" }).click();
  await expect(why(page)).toBeFocused();
  return why(page);
}
/** Why the last answer wasn't saved, beside the buttons. */
const changed = "This has changed since you read it, so nothing was saved.";
/** The bar, with what came of the last answer and its Undo (B166), and what it says. */
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const said = (page: Page) => bar(page).locator(".answer-text");
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/triage-${name}.png`, fullPage: true });
/** Nothing scrolls sideways, not the page and not what is in it. */
async function fits(page: Page, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/triage-desk")>(
    fileURLToPath(new URL("./fixtures/triage-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.TriageDesk(at);
}
async function open(page: Page, d: TriageDesk, width = 1280) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => {
    if (d.unread) throw Error("Nothing answers");
    return d.projects();
  });
  await page.exposeFunction("hubWork", async (cmd: unknown) => {
    const result = d.work(cmd);
    await d.slow;
    return result;
  });
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.addInitScript(() => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
      hubSettings: (input?: unknown) => Promise<unknown>;
      hubGrants: () => Promise<unknown[]>;
    };
    let changes = 0;
    /** A picture the page draws itself, each in another colour. */
    function drawn(image: number) {
      const canvas = document.createElement("canvas");
      const [width, height] = [1440, 900];
      Object.assign(canvas, { width, height });
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("No canvas");
      ctx.fillStyle = image % 2 ? "#d9efe2" : "#f6ead8";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#1c2b33";
      ctx.font = "600 96px sans-serif";
      ctx.fillText(`The lamp, take ${image + 1}`, 96, 200);
      const encoded = canvas.toDataURL("image/png").split(",")[1] ?? "";
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      const digest = `${image + 1}`.padStart(64, "0");
      return { bytes, type: "png", width, height, digest, changed: false, kept: "no" };
    }
    Object.assign(window, {
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings(input),
        checkLocations: async () => ({}),
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: await hub.hubGrants(), events: [], changes }),
        images: async ({ image }: { image: number }) => ({ type: "read", picture: drawn(image) }),
      },
    });
  });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/");
  // The page listens for the keys once it has drawn what it loaded.
  await ready(page);
}
/** More reports, so that those of this project are one row that unfolds, with a box on each. */
const several = (d: TriageDesk) => {
  for (const n of [1, 2, 3, 4]) d.bug(`Squeak ${n}`, "", { minutes: -20 + n });
};
/** Unfolds the reports of this project in the list. */
const unfold = (page: Page) =>
  inbox(page)
    .getByRole("button", { name: /bugs( and ideas)? to look at/ })
    .click();
/** Opens the form that makes the open report a requirement. */
const becomes = async (page: Page) => chooseMore(pane(page), "Make it a requirement…");
/** One row for all of them, and one for each. */
const each = (names: RegExp[]) => [
  /bugs( and ideas)? to look at/,
  ...names,
  ...[1, 2, 3, 4].map((n) => new RegExp(`Squeak ${n}`)),
];
/** Another page, which the owner comes back from with Back. */
async function leave(page: Page, [entry, name] = ["Radio", "Issues"]) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("combobox").fill(entry);
  await palette.getByRole("option", { name: new RegExp(`^${entry}`) }).click();
  await expect(view(page)).toHaveAccessibleName(name);
  await expect(inbox(page)).toHaveCount(0);
}
/** Something else writes while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await page.evaluate(() => (window as unknown as { changed: () => void }).changed());
  await page.clock.runFor(5000);
}
/** Keeps what became of each write from the page, until what it returns is called. */
function slowly(d: TriageDesk) {
  let answer = () => {};
  d.slow = new Promise<void>((go) => {
    answer = go;
  });
  return () => {
    d.slow = undefined;
    answer();
  };
}

test("each answer says where the report went, and Undo brings it back (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  const hum = d.bug("Hum at 50 Hz", "It hums when the lamp is on.", { minutes: -90 });
  // An idea needs the owner once another agent has put it to them (B129).
  const voice = d.idea("A second voice", "Two notes at once.", { minutes: -80, agent: "Scout" });
  d.decide(voice, { leave: true, note: "People ask for it" });
  d.mine("Loose knob", "It turns with no click.", { minutes: -10 });
  await open(page, d);
  await expectNeedYou(page, 3);
  await expect(waits(page)).toHaveText("3 waiting for you");
  await expect(rows(page)).toHaveText([
    /New.*Hum at 50 Hz.*Synth.*1 h/s,
    /New.*Idea: A second voice.*Synth.*1 h/s,
    /New.*Loose knob.*Synth.*10 min/s,
  ]);
  await rows(page).first().click();
  await expect(title(page)).toHaveText("Hum at 50 Hz");
  await expect(says(pane(page))).toHaveText(
    "Builder found this bug, and you decide whether agents fix it.",
  );
  await expect(pane(page)).toContainText("It hums when the lamp is on.");
  await shot(page, "pane");

  const back = async () => {
    await button(bar(page), "Undo").click();
    await expect(said(page)).toHaveText("Undone. SY-2 is waiting for you again.");
    await expect(rows(page)).toHaveCount(3);
    expect(d.item(hum).suggestion).toBe("open");
    // It comes up again, to be answered another way.
    await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  };
  await button(pane(page), "Add to backlog").click();
  await expect(said(page)).toHaveText("You added SY-2 to the backlog.");
  await expect(rows(page)).toHaveCount(2);
  // The one that takes its place comes up, and not what was just answered.
  await expect(title(page)).toHaveText(/A second voice/);
  expect(d.item(hum)).toMatchObject({ suggestion: "accepted", lane: "Next" });
  await back();

  await button(pane(page), "Keep for later").click();
  await expect(bar(page)).toContainText(
    "You kept SY-2 for later. You'll find it under Ideas on the board.",
  );
  await back();

  await (await reason(page)).fill("The lamp does it");
  await expect(pane(page)).toContainText("Builder will read this.");
  await button(pane(page), "Won't do").click();
  await expect(bar(page)).toContainText(
    "You decided not to do SY-2. You can still find it in Issues by its number.",
  );
  expect(d.sent.at(-1)).toEqual({
    type: "triage",
    id: hum,
    outcome: "drop",
    note: "The lamp does it",
  });
  await back();
  // What they had typed is in the form again (B166).
  await expect(why(page)).toHaveValue("The lamp does it");

  await chooseMore(pane(page), "Merge into another issue…");
  const what = pane(page).getByRole("textbox", { name: "What is it the same as?" });
  await expect(what).toBeFocused();
  await what.fill("supply");
  await shot(page, "merge");
  await button(pane(page), /Quiet the supply/).click();
  await expect(bar(page)).toContainText("You merged SY-2 into SY-1.");
  await back();
  await expectNeedYou(page, 3);
});

test("what the owner dropped, kept and accepted is where Hub says it is (B139)", async ({
  page,
}) => {
  const d = await desk();
  d.bug("Hum at 50 Hz", "", { minutes: -90 });
  d.bug("It buzzes", "", { minutes: -80 });
  d.bug("The knob sticks", "", { minutes: -70 });
  await open(page, d);
  for (const [name, answer, says] of [
    [
      "Hum at 50 Hz",
      "Won't do",
      "You decided not to do SY-1. You can still find it in Issues by its number.",
    ],
    [
      "It buzzes",
      "Keep for later",
      "You kept SY-2 for later. You'll find it under Ideas on the board.",
    ],
    ["The knob sticks", "Add to backlog", "You added SY-3 to the backlog."],
  ] as const) {
    await openRow(page, name);
    await button(pane(page), answer).click();
    await expect(bar(page)).toContainText(says);
  }
  await goTo(page, "Issues");
  await issuesView(page, "List");
  await view(page).getByRole("searchbox", { name: "Find in issues" }).fill("SY-1");
  const asked = view(page).locator(".issue-asked");
  await expect(asked).toContainText("SY-1 won't be done, so the filters leave it out.");
  await button(asked, "Show it").click();
  await expect(issueRow(page, "Hum at 50 Hz")).toBeVisible();
  await issue(page).getByRole("button", { name: "Close", exact: true }).click();
  await issuesView(page, "Epics");
  await expect(view(page).getByRole("region", { name: "Ideas" })).toContainText("It buzzes");
  await issuesView(page, "Backlog");
  await expect(issueRow(page, "The knob sticks")).toBeVisible();
  await expect(view(page).locator("[data-row]")).toHaveCount(1);
});

test("one press does what an agent advised, unless it says something else by then (B64)", async ({
  page,
}) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const hum = d.bug("Hum at 50 Hz", "", { minutes: -90 });
  const buzz = d.bug("It buzzes", "", { minutes: -80 });
  const same = "It is the same coil.";
  d.decide(hum, { outcome: "merge", into: power, note: same }, -30, "Scout");
  d.decide(buzz, { outcome: "drop", note: "The lamp does it." }, -30, "Scout");
  await open(page, d);
  await expect(pane(page)).toContainText("Scout suggests merging this into SY-1.");
  await expect(pane(page)).toContainText(same);
  await button(pane(page), "Merge into SY-1").click();
  await expect(bar(page)).toContainText("You merged SY-2 into SY-1.");
  expect(d.sent).toEqual([{ type: "triage", id: hum, outcome: "merge", into: power }]);

  // Another agent says otherwise while the owner reads what the first one said.
  await expect(pane(page)).toContainText("Scout suggests not doing this.");
  await meanwhile(page, () =>
    d.decide(buzz, { outcome: "accept", note: "I hear it as well." }, 1, "Tester"),
  );
  await expect(pane(page)).toContainText("Scout suggests not doing this.");
  await expect(pane(page)).toContainText("Tester changed this while you had it open.");
  await expect(pane(page)).not.toContainText("Tester suggests");
  // It keeps what the owner read, so a press isn't an answer to something else.
  await expect(button(pane(page), "Won't do")).toBeDisabled();
  await button(pane(page), "Won't do").click({ force: true });
  expect(d.sent).toHaveLength(1);
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText("Tester suggests adding this to the backlog.");
  await button(pane(page), "Add to backlog").click();
  await expect(bar(page)).toContainText("You added SY-3 to the backlog.");
});

test("what an agent suggests is one of the answers, and another one is how to say no (W26, B139)", async ({
  page,
}) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz", "It hums when the lamp is on.", { minutes: -90 });
  d.decide(hum, { outcome: "drop", note: "The new lamp ended it." }, -30, "Scout");
  await open(page, d);
  await rows(page).first().focus();
  await expect(pane(page).locator(".entry-advice")).toHaveText(
    "Scout suggests not doing this.The new lamp ended it.",
  );
  // It has its real name and stands first, and none of the others is missing.
  await expect(pane(page).locator(".work-answers > button, .work-answers em")).toHaveText([
    "Scout suggests this",
    "Add to backlog",
    "Keep for later",
  ]);
  await expect(button(pane(page), "Won't do")).toHaveCount(1);
  const next = pane(page).locator(".next-step");
  const dropped =
    "If you say no to this, nobody works on SY-1. You can still find it in Issues by its number.";
  await expect(next).toHaveText(dropped);
  await expect(button(pane(page), "Won't do")).toHaveAccessibleDescription(
    `Scout suggests this ${dropped}`,
  );
  await expect(pane(page).locator(".entry-why")).toHaveText(
    "Not what you want? Choose another answer. Scout and Builder can see what you chose, and why if you add a reason. Add a reason",
  );
  // The keys lead to the one that is suggested, and to the first that isn't. They answer nothing.
  await page.keyboard.press("a");
  await expect(button(pane(page), "Won't do")).toBeFocused();
  await page.keyboard.press("d");
  await expect(button(pane(page), "Add to backlog")).toBeFocused();
  // Choosing where it goes, the sentence is about that.
  await chooseMore(pane(page), "Merge into another issue…");
  await expect(next).toHaveText(
    "If you merge this, SY-1 becomes part of the issue you choose here.",
  );
  await button(pane(page), "Cancel").click();
  await expect(next).toHaveText(dropped);
  expect(d.sent).toEqual([]);

  await button(pane(page), "Add a reason").click();
  await expect(pane(page).getByLabel("Why? (optional)")).toBeFocused();
  await page.keyboard.type("It still hums at night.");
  await shot(page, "suggested");
  await button(pane(page), "Add to backlog").click();
  await expect(bar(page)).toContainText("You added SY-1 to the backlog.");
  const note = "It still hums at night.";
  expect(d.sent).toEqual([{ type: "triage", id: hum, outcome: "accept", note }]);
});

test("in the panel a suggestion has its name and a way to say no (W26, B139)", async ({ page }) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const hum = d.bug("Hum at 50 Hz", "It hums when the lamp is on.", { minutes: -90 });
  const merge = { outcome: "merge", into: power, note: "The same hum." } as const;
  d.decide(hum, merge, -30, "Scout");
  await open(page, d);
  await openRow(page, "Hum at 50 Hz");
  await expect(button(pane(page), "Merge into SY-1")).toBeVisible();
  await find(page, "SY-2");
  const what = ideaIn(page);
  await expect(says(what)).toHaveText(
    "Builder found this bug, and you decide whether agents fix it.",
  );
  // It is a bug here as well, and what it asks is asked right below, so nothing leads away.
  await expect(head(page).locator(".bug-mark")).toHaveText("Bug");
  await expect(what).toContainText("Scout suggests this");
  await expect(button(what, "Merge into SY-1")).toBeVisible();
  await meanwhile(page, () => d.decide(hum, { outcome: "drop", note: "It is gone." }, 1, "Tester"));
  await expect(what).toContainText("Tester changed this while you had it open.");
  await expect(button(what, "Merge into SY-1")).toBeDisabled();
  await button(what, "Show it").click();
  await expect(what).toContainText("Tester suggests this");
  await expect(what).toContainText(
    "Not what you want? Choose another answer. Tester and Builder can see what you chose, and why if you add a reason.",
  );
  // The one that is suggested isn't there a second time.
  await expect(button(what, "Won't do")).toHaveCount(1);
  await shot(page, "suggested-panel");
  await button(what, "Won't do").hover();
  await page.mouse.down();
  await meanwhile(page, () =>
    d.decide(hum, { outcome: "accept", note: "I hear it." }, 2, "Tester"),
  );
  await expect(what).toContainText("Tester changed this while you had it open.");
  await page.mouse.up();
  expect(d.sent).toEqual([]);
  await button(what, "Show it").click();
  await button(what, "Add to backlog").click();
  await expect.poll(() => d.item(hum).suggestion).toBe("accepted");
});

test("who passed it on and why stays in view, whatever is said after that (B129)", async ({
  page,
}) => {
  const d = await desk();
  const voice = d.idea("A second voice", "Two notes at once.", { minutes: -80 });
  const reason = "Three people asked, but it costs a rewrite";
  d.decide(voice, { leave: true, note: reason }, -30);
  await open(page, d);
  await rows(page).first().click();
  await expect(title(page)).toHaveText(/A second voice/);
  await expect(pane(page)).toContainText("Coordinator left this to you.");
  await expect(pane(page).getByText(reason)).toHaveCount(1);
  // Its author adds what it thinks of it, which doesn't take the place of that.
  await meanwhile(page, () =>
    d.decide(voice, { outcome: "accept", note: "Everybody wants this" }, 0, "Builder"),
  );
  await button(pane(page), "Show it").click();
  await expect(pane(page).locator(".entry-advice")).toHaveText([
    `Coordinator left this to you.${reason}`,
    /^Builder suggests adding this to the backlog\.Everybody wants this/,
  ]);
  await expect(pane(page).getByText("Coordinator left this to you.")).toHaveCount(1);
  await shot(page, "passed-on");
});

test("an answer goes only for what the owner read (B64)", async ({ page }) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz", "It hums.", { minutes: -90 });
  await open(page, d);
  await expect(pane(page)).toContainText("It hums.");
  await (await reason(page)).fill("Not ours");
  await meanwhile(page, () => d.retell(hum, "It hums, and the case gets hot."));
  await expect(pane(page)).not.toContainText("gets hot");
  // It is said beside the buttons, which answer nothing, and the text the owner read stays.
  await expect(pane(page)).toContainText("Builder changed this while you had it open.");
  for (const name of ["Won't do", "Add to backlog"]) {
    await expect(button(pane(page), name)).toBeDisabled();
    await button(pane(page), name).click({ force: true });
  }
  await expect(pane(page)).not.toContainText("gets hot");
  await shot(page, "refused");
  await expect(why(page)).toHaveValue("Not ours");
  expect(d.sent).toEqual([]);
  // They read it again, from the top.
  await button(pane(page), "Show it").click();
  await expect(title(page)).toBeFocused();
  await expect(pane(page)).toContainText("It hums, and the case gets hot.");
  await expect(pane(page)).toContainText("New from Builder");
  await expect(why(page)).toHaveValue("Not ours");

  // Changed again just before the press, which the page hasn't seen.
  d.retell(hum, "It hums, and the case smokes.", 2);
  await button(pane(page), "Won't do").click();
  await expect(line(page)).toContainText(changed);
  await expect(pane(page)).toContainText(changed);
  await expect(button(pane(page), "Won't do")).toBeDisabled();
  await expect(pane(page)).not.toContainText("the case smokes");
  expect(d.item(hum).suggestion).toBe("open");
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText("the case smokes");
  await meanwhile(page, () => d.retell(hum, "It hums, and the case glows.", 3));
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText("the case glows");
  await button(pane(page), "Add to backlog").click();
  await expect(bar(page)).toContainText("You added SY-1 to the backlog.");
  expect(d.item(hum)).toMatchObject({ suggestion: "accepted" });
});

test("a second Enter never answers a report that wasn't read (B64)", async ({ page }) => {
  const d = await desk();
  const [hum, hiss, pop] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(name, `${name}!`, { minutes: -90 + n }),
  ) as [string, string, string];
  d.decide(hiss, { outcome: "accept", note: "It is loud." }, -30, "Scout");
  await open(page, d);
  // The next has another button, and the one after that has none that fits.
  for (const [press, next] of [
    ["Add to backlog", "Hiss"],
    ["Add to backlog", "Pop"],
  ] as const) {
    await button(pane(page), press).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveText(next);
    await page.keyboard.press("Enter");
  }
  expect(d.item(hum).suggestion).toBe("accepted");
  expect(d.item(hiss).suggestion).toBe("accepted");
  expect(d.item(pop).suggestion).toBe("open");
  expect(d.sent).toHaveLength(2);
});

test("an entry an agent settled while it was open says so, and can go back (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const hum = d.bug("Hum at 50 Hz", "It hums.", { minutes: -90 });
  d.bug("It buzzes", "", { minutes: -80 });
  await open(page, d);
  // A coordinator decides on these, so they are no part of what needs the owner.
  await expectNeedYou(page, 0);
  await expect(waits(page)).toHaveText("Empty");
  await notSorted(page);
  const quiet = /Waiting for your coordinator/;
  await expect(rows(page)).toHaveText([/Hum at 50 Hz/, /It buzzes/]);
  await expect(rows(page).filter({ hasText: quiet })).toHaveCount(2);
  await rows(page).first().click();
  await expect(says(pane(page))).toHaveText(
    "Builder found this bug, your coordinator sorts it first, and you have nothing to do.",
  );
  await expect(inbox(page).locator("[data-tone=wait]")).toHaveCount(0);
  await meanwhile(page, () => d.decide(hum, { outcome: "drop", note: "The lamp does it." }, 1));
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await expect(pane(page)).toContainText("Coordinator decided not to do this.");
  await expect(button(pane(page), "Won't do")).toBeDisabled();
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText("The lamp does it.");
  await expect(button(pane(page), "Won't do")).toHaveCount(0);
  await expect(rows(page)).toHaveText([/It buzzes/]);
  await button(pane(page), "Put back").click();
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await expect(pane(page)).toContainText("You put this back, so agents leave it to you.");
  // It is the owner's now.
  await expect(waits(page)).toHaveText("1 waiting for you");
  await expectNeedYou(page, 1);
});

test("an entry accepted while it was open says what putting it back leaves waiting (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const hum = d.bug("Hum at 50 Hz", "It hums.");
  d.issue("Record it", { dependencies: [hum] });
  await open(page, d);
  await notSorted(page);
  await openRow(page, "Hum at 50 Hz");
  await meanwhile(page, () => d.decide(hum, { outcome: "accept", note: "It is loud." }, 1));
  await expect(pane(page)).toContainText("Coordinator added this to the plan.");
  await button(pane(page), "Show it").click();
  await expect(pane(page)).toContainText(
    "If you put this back, nobody can work on SY-2, which waits for it, until you plan or merge this again, or take that link away.",
  );
  await button(pane(page), "Put back").click();
  await expect(says(pane(page))).toHaveText(
    "Builder found this bug, and you decide whether agents fix it.",
  );
  await expect(pane(page)).toContainText("SY-2 waits for this.");
});

test("the list works by keyboard, and a key alone answers nothing (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  for (const [n, name] of ["Hum", "Hiss", "Buzz"].entries())
    d.bug(`${name} at night`, `${name}!`, { minutes: -90 + n });
  await open(page, d);
  await rows(page).first().focus();
  await page.keyboard.press("j");
  await expect(title(page)).toHaveText(/Hiss at night/);
  await expect(rows(page).nth(1)).toBeFocused();
  await page.keyboard.press("k");
  await expect(title(page)).toHaveText(/Hum at night/);
  // `a` and `d` go to their buttons and leave the press to the owner.
  await page.keyboard.press("d");
  await expect(button(pane(page), "Won't do")).toBeFocused();
  await rows(page).first().focus();
  await page.keyboard.press("a");
  await expect(button(pane(page), "Add to backlog")).toBeFocused();
  expect(d.sent).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(bar(page)).toContainText("You added SY-2 to the backlog.");
  await expect(title(page)).toHaveText(/Hiss at night/);
  // Merged by keyboard alone. Escape closes the box, not the page.
  await rows(page).first().focus();
  await page.keyboard.press("a");
  const menu = button(pane(page), "More to do with this");
  const merge = async () => {
    await expect(menu).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(button(pane(page), "Merge into another issue…")).toBeFocused();
    await page.keyboard.press("Enter");
  };
  for (const _ of ["Keep for later", "Won't do", "More"]) await page.keyboard.press("Tab");
  await merge();
  const what = pane(page).getByRole("textbox", { name: "What is it the same as?" });
  await expect(what).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(what).toHaveCount(0);
  await merge();
  await page.keyboard.type("supply");
  await page.keyboard.press("Enter");
  await expect(button(pane(page), /Quiet the supply/)).toBeFocused();
  await page.keyboard.press("Escape");
  await merge();
  await page.keyboard.type("supply");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(bar(page)).toContainText("You merged SY-3 into SY-1.");
  await expect(title(page)).toHaveText(/Buzz at night/);
  // The last one leaves the page with somewhere to be.
  await rows(page).first().focus();
  await page.keyboard.press("d");
  await page.keyboard.press("Enter");
  await expect(inbox(page)).toContainText("You've answered everything");
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("everything fits and can be pressed on a narrow page (B64)", async ({ page }) => {
  const d = await desk();
  const long = "Unterbrechungsfreieversorgungsspannungsüberwachung".repeat(2);
  const power = d.issue(`Quiet the supply ${long}`);
  const hum = d.bug(`Hum of the supply ${long}`, `${long}\n\n- One\n- Two`, { minutes: -90 });
  d.decide(hum, { outcome: "merge", into: power, note: long }, -30, "Scout");
  await open(page, d, 360);
  await fits(page, 360);
  await rows(page).first().click();
  await expect(title(page)).toBeInViewport();
  await fits(page, 360);
  for (const name of [
    "Add to backlog",
    "More to do with this",
    "Keep for later",
    "Won't do",
    "Merge into SY-1",
  ]) {
    const box = await button(pane(page), name).boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(40);
  }
  await shot(page, "narrow");
  await chooseMore(pane(page), "Merge into another issue…");
  await fits(page, 360);
  await page.keyboard.press("Escape");
  await button(pane(page), "Keep for later").click();
  await expect(bar(page)).toContainText(
    "You kept SY-2 for later. You'll find it under Ideas on the board.",
  );
  await expect(bar(page)).toBeInViewport();
  await button(bar(page), "Undo").click();
  await expect(title(page)).toHaveText(/^Hum of the supply/);
  await fits(page, 360);
  await openProject(page);
  await fits(page, 360);
  await shot(page, "narrow-project");
});

test("a project's card counts its reports, and leads to them alone in the Inbox (B64, B134)", async ({
  page,
}) => {
  const d = await desk();
  d.issue("Quiet the supply");
  for (const n of [1, 2, 3, 4]) d.bug(`Hum ${n}`, `Take ${n}`, { minutes: -90 + n });
  d.bug("Cold solder", "", { in: d.other });
  await open(page, d);
  // On the Inbox, many from one project are one row, and each of them counts.
  await expectNeedYou(page, 5);
  await expect(waits(page)).toHaveText("5 waiting for you");
  await expect(rows(page)).toHaveText([
    /New.*4 bugs to look at.*Synth/s,
    /New.*Cold solder.*Radio.*1 h/s,
  ]);
  await button(await projectCard(page, "Synth"), "4 waiting for you").click();
  // This project's alone, until the owner asks for the rest.
  await expect(waits(page)).toHaveText("4 of 5 waiting for you");
  await expect(title(page)).toHaveText("Hum 1");
  await button(inbox(page), /4 bugs to look at/).click();
  await expect(rows(page)).toHaveText([/4 bugs to look at/, /Hum 1/, /Hum 2/, /Hum 3/, /Hum 4/]);
  await button(topBar(page), "Remove Synth").click();
  await expect(rows(page)).toHaveCount(6);
  await button(inbox(page), /4 bugs to look at/).click();
  await expect(rows(page)).toHaveCount(2);
  await openRow(page, "Cold solder");
  await expect(title(page)).toHaveText("Cold solder");
});

test("what waits for a coordinator is quiet, until none is connected (B64)", async ({ page }) => {
  const d = await desk();
  d.delegate(-3 * day);
  d.connect();
  d.bug("Hum at 50 Hz", "", { minutes: -90 });
  await open(page, d);
  await expectNeedYou(page, 0);
  const card = await projectCard(page, "Synth");
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: /waiting for you/ })).toHaveCount(0);
  await goTo(page, "Inbox");
  await notSorted(page);
  await openRow(page, "Hum at 50 Hz");
  await expect(title(page)).toHaveText("Hum at 50 Hz");
  await expect(rows(page)).toHaveText([/Hum at 50 Hz.*Waiting for your coordinator.*1 h/s]);
  await expect(waits(page)).toHaveText("Empty");
  await meanwhile(page, () => d.idea("A second voice", "", { minutes: -2 * day }));
  await expect(rows(page)).toHaveText([
    /Idea: A second voice.*Waiting for your coordinator.*2 d/s,
    /Hum at 50 Hz/,
  ]);
  await expectNeedYou(page, 0);
  await expect(inbox(page).locator("[data-tone=wait]")).toHaveCount(0);
  await shot(page, "late");

  // With no coordinator connected the report is the owner's, and nobody sorts the idea (B129).
  await meanwhile(page, () => d.connect(false));
  await expectNeedYou(page, 1);
  await expect(waits(page)).toHaveText("1 waiting for you");
  await expect(inbox(page)).not.toContainText("Waiting for your coordinator");
  const unsorted = inbox(page).locator(".ip-rows summary");
  await expect(unsorted).toHaveText("1 idea isn't sorted yet");
  await notSorted(page);
  await expect(rows(page).filter({ hasText: "A second voice" })).toContainText("Not sorted yet");
  await expect(button(await projectCard(page, "Synth"), "1 waiting for you")).toBeVisible();
});

test("a report that looks like other work can be merged into it, and its requirement goes along (B64)", async ({
  page,
}) => {
  const d = await desk();
  const need = d.need("Play without a hum");
  const power = d.issue("Quiet power supply hum");
  const done = d.issue("Shield power supply hum", { stage: "Done" });
  const hum = d.bug("Power supply hum", "Listen to <img src=x onerror=window.hacked=1> it.", {
    cites: [need],
    minutes: -90,
  });
  await open(page, d);
  const near = pane(page).getByRole("list", { name: "This looks like" }).getByRole("listitem");
  await expect(near).toHaveText([/SY-1.*Quiet power supply hum.*Merge into SY-1/, /SY-2.*Shield/]);
  await expect(button(near.nth(1), /^Merge/)).toHaveCount(0);
  // What an agent wrote is text and nothing else.
  await expect(pane(page)).toContainText("<img src=x");
  await expect(pane(page).locator("img")).toHaveCount(0);
  await button(near.first(), "Merge into SY-1").click();
  await expect(bar(page)).toContainText("You merged SY-3 into SY-1.");
  await expect(bar(page)).toContainText("SY-3 was for SY-R1, and SY-1 isn't linked to it.");
  await button(bar(page), "Link SY-1").click();
  await expect(bar(page)).toContainText("You merged SY-3 into SY-1, and linked that to SY-R1.");
  expect(d.item(power).cites).toEqual([need]);
  expect(d.item(done).cites).toBeUndefined();

  // Whoever checks that work reads what was reported, too.
  await meanwhile(page, () => d.deliver(power, 1));
  await openRow(page, /^Check/);
  await expect(pane(page)).toContainText(
    "This also covers SY-3, “Power supply hum”, which Builder reported.",
  );
  await expect(pane(page)).toContainText("Listen to <img src=x");
  expect(d.item(hum).suggestion).toBe("dismissed");
});

test("an answer that fails says so, and says it elsewhere once the owner has left (B64)", async ({
  page,
}) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz", "", { minutes: -90 });
  await open(page, d);
  await (await reason(page)).fill("Not ours");
  d.down = 2;
  await button(pane(page), "Won't do").click();
  await expect(line(page)).not.toHaveText("");
  await expect(bar(page)).toHaveCount(0);
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  await expect(why(page)).toHaveValue("Not ours");
  expect(d.item(hum).suggestion).toBe("open");

  // Leaving while it is on its way.
  d.down = 2;
  const go = slowly(d);
  await button(pane(page), "Won't do").click();
  await expect(pane(page)).toContainText("Your answer is being saved.");
  await goTo(page, "Issues");
  go();
  await expect(bar(page)).toContainText("SY-1");
  await button(bar(page), "Open").click();
  await expect(title(page)).toHaveText(/Hum at 50 Hz/);
  // The bar has said it, so the page doesn't as well.
  await expect(line(page)).toHaveText("");
  await button(pane(page), "Won't do").click();
  await expect(bar(page)).toContainText("You decided not to do SY-1.");
});

test("an item's panel says where it stands, and brings it back (B64)", async ({ page }) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const [strap, hum] = [d.idea("A strap", "", { agent: "Scout" }), d.bug("Hum at 50 Hz")];
  d.decide(strap, { outcome: "park", note: "Next year" }, -20, "");
  d.decide(hum, { outcome: "merge", into: power }, -10, "");
  await open(page, d);
  await openProject(page);
  await projectIssues(page, true);
  const ticket = (name: string) => issueRow(page, name);
  const idea = ideaIn(page);
  const stands = issue(page).locator(".suggestion-row");
  await expect(ticket("A strap")).toContainText("Kept for later");
  await ticket("A strap").click();
  // Nobody has acted on it, so Undo is there, and nothing beside it does the same.
  const last = issue(page).locator(".last-answer");
  await expect(last).toContainText(/^You kept this for later at .+\.Undo$/);
  await expect(idea).toContainText("Next year");
  await button(last, "Undo").click();
  await expect(last).toHaveText("Undone. SY-2 isn't sorted yet, as before.");
  await expect(ticket("A strap").getByText("New", { exact: true })).toBeVisible();
  await expect(says(idea)).toHaveText(
    "Scout had this idea, nobody has sorted it yet, and you can decide about it.",
  );
  await expect(button(idea, "Add to backlog")).toBeVisible();

  await expect(ticket("Hum at 50 Hz")).toContainText("Merged");
  await ticket("Hum at 50 Hz").click();
  await expect(last).toContainText("You merged this into SY-1 at ");
  await button(stands, "Open SY-1").click();
  await fold(page, "Merged into this");
  await expect(issue(page)).toContainText(
    "This also covers SY-3, “Hum at 50 Hz”, which Builder reported.",
  );
});

test("a proposed requirement is read and answered on the Inbox like the rest (B62, B64)", async ({
  page,
}) => {
  const d = await desk();
  d.bug("Hum at 50 Hz", "", { minutes: -10 });
  d.propose({ title: "Play without a hum" }, "Three reports are about it.", undefined, -20);
  await open(page, d);
  await expect(rows(page)).toHaveText([
    /Decide.*New requirement: Play without a hum.*Synth/s,
    /New.*Hum at 50 Hz/s,
  ]);
  await expect(title(page)).toHaveText("Play without a hum");
  await expect(pane(page)).toContainText("Three reports are about it.");
  await button(pane(page), "Approve the requirement").click();
  // What came of it is said in the same place as for the reports, and the next one opens.
  await expect(said(page)).toContainText("You approved SY-R1.");
  await expect(title(page)).toHaveText("Hum at 50 Hz");
  await button(pane(page), "Add to backlog").click();
  await expect(said(page)).toHaveText("You added SY-1 to the backlog.");
  await expectNeedYou(page, 0);
});

const many = (page: Page) => inbox(page).getByRole("group", { name: "Several at once" });
const tick = (page: Page, name: string) =>
  inbox(page).getByRole("checkbox", { name: `Tick ${name}`, exact: true });
/** The fold with what agents decided, on the page of the agents or on a project's. */
const decided = (page: Page) => view(page).locator("details.decided");
/** What was merged into the work on the page. */
const also = (page: Page) => view(page).locator("[data-also]");
/** Whether something is in a fold, open or not. */
const folded = (one: Locator) => one.evaluate((e) => !!e.closest("details"));

test("eighty reports can be ticked and dropped at once (B64)", async ({ page }) => {
  const d = await desk();
  const ids = Array.from({ length: 80 }, (_, n) =>
    d.bug(`Hum ${n + 1}`, "", { minutes: -90 + n, agent: n % 2 ? "Scout" : "Builder" }),
  );
  await open(page, d);
  await expect(waits(page)).toHaveText("80 waiting for you");
  await unfold(page);
  await expect(rows(page)).toHaveCount(81);
  await expect(many(page).getByRole("button")).toHaveCount(0);
  await many(page).getByRole("checkbox", { name: "Select all" }).check();
  // Each has to be read to be accepted, and nobody advised anything.
  await expect(many(page).getByRole("button")).toHaveText(["Keep for later (80)", "Won't do (80)"]);
  await shot(page, "many");
  // One says something else by then, which the page hasn't seen.
  d.retell(ids[1] ?? "", "It smokes.", 1, "Scout");
  await button(many(page), "Won't do (80)").click();
  await expect(said(page)).toHaveText(
    "You marked 79 of 80 as won't do. SY-2 has changed since you looked, so it's still waiting for you.",
    { timeout: 20_000 },
  );
  await expect(rows(page)).toHaveText([/Hum 2/]);
  // One alone is answered in its pane.
  await expect(many(page)).toHaveCount(0);
  expect(d.item(ids[1] ?? "").suggestion).toBe("open");
  expect(d.item(ids[79] ?? "").suggestion).toBe("dismissed");
  await expect(button(bar(page), "Undo all 79")).toBeVisible();
});

test("a few can be ticked by key, and what was advised is done for each (B64)", async ({
  page,
}) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const [hum, hiss, pop] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "", { minutes: -90 + n }),
  ) as [string, string, string];
  d.decide(hum, { outcome: "merge", into: power, note: "Same coil" }, -30, "Scout");
  d.decide(pop, { outcome: "accept", note: "It is loud" }, -30, "Scout");
  const record = d.issue("Record it", { dependencies: [hiss] });
  several(d);
  await open(page, d);
  await unfold(page);
  await expect(rows(page)).toHaveText(each([/Hum/, /Hiss/, /Pop/]));
  await rows(page).nth(1).focus();
  await page.keyboard.press("x");
  await expect(tick(page, "Hum at night")).toBeChecked();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  // A key ticks and never answers.
  expect(d.sent).toEqual([]);
  await expect(many(page).getByRole("button")).toHaveText([
    "Do what's suggested (1)",
    "Keep for later (2)",
    "Won't do (2)",
  ]);
  await button(many(page), "Do what's suggested (1)").click();
  await expect(said(page)).toHaveText("You answered SY-2 as agents suggested.");
  expect(d.sent).toEqual([{ type: "triage", id: hum, outcome: "merge", into: power }]);
  // What an agent suggests accepting is still there to be read, and still ticked.
  await expect(tick(page, "Pop at night")).toBeChecked();
  await tick(page, "Hiss at night").check();
  await expect(many(page)).toContainText(
    "SY-5 needs something you ticked, so nobody can work on it until you plan that.",
  );
  await button(many(page), "Keep for later (2)").click();
  await expect(said(page)).toHaveText(
    "You kept both for later. SY-5 waits for SY-3, and can't go on now.",
  );
  await expect(rows(page)).toHaveText(each([]));
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
  await button(bar(page), "Undo all 2").click();
  await expect(said(page)).toHaveText("Undone. Both are waiting for you again.");
  await expect(rows(page)).toHaveText(each([/Hiss at night/, /Pop at night/]));
  // They are ticked as they were, so another answer to both is one press (B166).
  for (const name of ["Hiss", "Pop"]) await expect(tick(page, `${name} at night`)).toBeChecked();
  expect(d.item(record).suggestion).toBeUndefined();
});

test("what was ticked and changed since isn't answered until it is ticked again (B64)", async ({
  page,
}) => {
  const d = await desk();
  const [hum, hiss, pop] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "Every night.", { minutes: -90 + n }),
  ) as [string, string, string];
  for (const id of [hiss, pop]) d.decide(id, { outcome: "park", note: "Later" }, -30, "Scout");
  several(d);
  await open(page, d);
  await unfold(page);
  for (const name of ["Hum", "Hiss", "Pop"]) await tick(page, `${name} at night`).check();
  await expect(button(many(page), "Won't do (3)")).toBeVisible();
  // One gets a second paragraph, which the list doesn't show, and another agent speaks on another.
  await meanwhile(page, () => {
    d.retell(hum, "Every night.\n\nNever drop this: the case smokes.");
    d.decide(hiss, { outcome: "drop", note: "It is the lamp" }, 1, "Rival");
  });
  const again = "This has changed since you looked. Read it again.";
  await expect(rows(page).filter({ hasText: again })).toHaveText([/Hum at night/, /Hiss at night/]);
  await expect(tick(page, "Hum at night")).not.toBeChecked();
  await expect(tick(page, "Pop at night")).toBeChecked();
  await expect(many(page).getByRole("button")).toHaveText([
    "Do what's suggested (1)",
    "Keep for later (1)",
    "Won't do (1)",
  ]);
  await shot(page, "many-changed");
  await tick(page, "Hiss at night").check();
  await expect(rows(page).filter({ hasText: again })).toHaveText([/Hum at night/]);
  // The page hasn't seen this one yet, and says so once it has tried.
  d.decide(pop, { outcome: "drop", note: "It is the lamp" }, 2, "Rival");
  await button(many(page), "Do what's suggested (2)").click();
  await expect(said(page)).toHaveText(
    "You answered 1 of 2 as agents suggested. SY-3 has changed since you looked, so it's still waiting for you.",
  );
  await expect(tick(page, "Pop at night")).not.toBeChecked();
  expect([hum, hiss, pop].map((id) => d.item(id).suggestion)).toEqual([
    "open",
    "dismissed",
    "open",
  ]);
  await expect(many(page).getByRole("button")).toHaveCount(0);
});

test("what the owner typed and ticked, and where they were, is there when they come back (B64)", async ({
  page,
}) => {
  const d = await desk();
  const [hum, hiss] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "Every night.", { minutes: -90 + n }),
  ) as [string, string, string];
  several(d);
  await open(page, d);
  await unfold(page);
  await tick(page, "Hum at night").check();
  await tick(page, "Pop at night").check();
  await rows(page).nth(2).click();
  await (await reason(page)).fill("Not ours");
  const there = async () => {
    await expect(title(page)).toHaveText(/Hiss at night/);
    await expect(rows(page).nth(2)).toBeFocused();
    await expect(why(page)).toHaveValue("Not ours");
    await expect(tick(page, "Hum at night")).toBeChecked();
    await expect(tick(page, "Hiss at night")).not.toBeChecked();
    await expect(tick(page, "Pop at night")).toBeChecked();
  };
  // The issue opens beside all of this, and closes again.
  await find(page, "SY-2");
  await expect(issue(page).getByRole("heading", { name: "Hiss at night" })).toBeFocused();
  await expect(why(page)).toHaveValue("Not ours");
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await expect(title(page)).toHaveText(/Hiss at night/);
  // They are in the field for the reason again, where they were.
  await expect(why(page)).toBeFocused();
  await rows(page).nth(2).focus();
  // The same after the form for a requirement, whichever way the owner got to the row.
  await page.keyboard.press("k");
  await page.keyboard.press("j");
  await becomes(page);
  await button(view(page).locator("form.req-edit"), "Cancel").click();
  await there();
  // And after a page they opened from anywhere else, such as the search.
  await inbox(page).getByRole("combobox", { name: "Kind" }).focus();
  await leave(page);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(title(page)).toHaveText(/Hiss at night/);
  await expect(why(page)).toHaveValue("Not ours");
  // One changed while they were away, so its tick counts for nothing now.
  await leave(page);
  await meanwhile(page, () => d.retell(hum, "Every night.\n\nThe case smokes."));
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(tick(page, "Hum at night")).not.toBeChecked();
  await expect(rows(page).nth(1)).toContainText(
    "This has changed since you looked. Read it again.",
  );
  await expect(button(many(page), "Won't do (1)")).toBeVisible();
  // Saved, the note has gone out and is no start for the next answer.
  await button(pane(page), "Won't do").click();
  await expect(bar(page)).toContainText("You decided not to do SY-2.");
  expect(d.sent).toEqual([{ type: "triage", id: hiss, outcome: "drop", note: "Not ours" }]);
  await button(bar(page), "Undo").click();
  await expect(title(page)).toHaveText(/Hiss at night/);
  // Taken back, it is in the form again.
  await expect(why(page)).toHaveValue("Not ours");
});

test("a reason goes with its own report when several are answered at once (B64)", async ({
  page,
}) => {
  const d = await desk();
  const [hum, hiss, pop] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "Every night.", { minutes: -90 + n }),
  ) as [string, string, string];
  several(d);
  await open(page, d);
  await unfold(page);
  await rows(page).nth(2).click();
  await (await reason(page)).fill("Not ours");
  await rows(page).nth(3).click();
  await (await reason(page)).fill("Twice this week");
  for (const name of ["Hum", "Hiss", "Pop"]) await tick(page, `${name} at night`).check();
  // One says something else by then, which the page hasn't seen.
  d.retell(pop, "Every night.\n\nThe case smokes.");
  await button(many(page), "Won't do (3)").click();
  await expect(said(page)).toHaveText(
    "You marked 2 of 3 as won't do. SY-3 has changed since you looked, so it's still waiting for you.",
  );
  expect(d.sent).toContainEqual({ type: "triage", id: hum, outcome: "drop" });
  expect(d.sent).toContainEqual({ type: "triage", id: hiss, outcome: "drop", note: "Not ours" });
  expect(d.item(pop).suggestion).toBe("open");
  // The one that was refused keeps its reason, which is for what it said before.
  await expect(title(page)).toHaveText(/Pop at night/);
  await expect(why(page)).toHaveValue("Twice this week");
  // Taken back they have theirs again, as one taken back by itself does.
  await button(bar(page), "Undo all 2").click();
  await expect(said(page)).toHaveText("Undone. Both are waiting for you again.");
  await rows(page).nth(2).click();
  await expect(title(page)).toHaveText(/Hiss at night/);
  await expect(why(page)).toHaveValue("Not ours");
});

test("a report that changed since its reason was typed says so when the owner is back (B64)", async ({
  page,
}) => {
  const d = await desk();
  const [hum] = ["Hum", "Hiss"].map((name, n) =>
    d.bug(`${name} at night`, "Every night.", { minutes: -90 + n }),
  ) as [string, string];
  await open(page, d);
  const again = "This has changed since you looked. Read it again.";
  const stale = "This has changed since you wrote your reason. Check that it still fits.";
  await expect(title(page)).toHaveText(/Hum at night/);
  await (await reason(page)).fill("Not ours");
  await rows(page).nth(1).click();
  await expect(title(page)).toHaveText(/Hiss at night/);
  await rows(page).first().click();
  await expect(why(page)).toHaveValue("Not ours");
  await expect(pane(page)).not.toContainText("This has changed");
  await rows(page).nth(1).click();
  await expect(title(page)).toHaveText(/Hiss at night/);
  await meanwhile(page, () => d.retell(hum, "Every night.\n\nThe case smokes."));
  await expect(rows(page).filter({ hasText: again })).toHaveText([/Hum at night/]);
  await rows(page).first().click();
  await expect(pane(page)).toContainText("The case smokes.");
  await expect(pane(page)).toContainText(stale);
  await expect(why(page)).toHaveValue("Not ours");
  await shot(page, "reason-before");
  // From another page it is the same. Once they type on, the reason is for what it says now.
  await leave(page);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(pane(page)).toContainText(stale);
  await why(page).fill("Not ours, but hot");
  await expect(pane(page)).toContainText("The case smokes.");
  await expect(pane(page)).not.toContainText(stale);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).filter({ hasText: again })).toHaveCount(0);
  await button(pane(page), "Won't do").click();
  await expect(bar(page)).toContainText("You decided not to do SY-1.");
  expect(d.sent).toEqual([{ type: "triage", id: hum, outcome: "drop", note: "Not ours, but hot" }]);
});

test("what came of several is there after a look at another page, with Undo all (B64)", async ({
  page,
}) => {
  const d = await desk();
  const ids = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "Every night.", { minutes: -90 + n }),
  ) as [string, string, string];
  const stands = () => ids.map((id) => d.item(id).suggestion);
  const back = () => page.getByRole("button", { name: "Back", exact: true }).click();
  several(d);
  await open(page, d);
  await unfold(page);
  /** Drops all three, and leaves while the first is on its way. */
  const start = async () => {
    for (const name of ["Hum", "Hiss", "Pop"]) await tick(page, `${name} at night`).check();
    const go = slowly(d);
    await button(many(page), "Won't do (3)").click();
    await expect(many(page)).toContainText("Saving 1 of 3…");
    // Issues would read what Hub has by now, and this page wouldn't.
    await leave(page, ["Running work with agents", "How agents work"]);
    return go;
  };
  // Back before it is done, the page goes on where it was.
  let go = await start();
  d.retell(ids[2], "Every night.\n\nThe case smokes.");
  await back();
  await expect(many(page)).toContainText("Saving 1 of 3…");
  await expect(rows(page)).toHaveCount(8);
  await expect(button(many(page), "Won't do (3)")).toBeDisabled();
  go();
  await expect(said(page)).toHaveText(
    "You marked 2 of 3 as won't do. SY-3 has changed since you looked, so it's still waiting for you.",
  );
  await expect(rows(page)).toHaveText(each([/Pop at night/]));
  await expect(title(page)).toHaveText(/Pop at night/);
  await button(bar(page), "Undo all 2").click();
  await expect(said(page)).toHaveText("Undone. Both are waiting for you again.");
  expect(stands()).toEqual(["open", "open", "open"]);

  // Back after it is done, the line still waits for them, until they have seen it.
  go = await start();
  go();
  await expect.poll(stands).toEqual(["dismissed", "dismissed", "dismissed"]);
  await back();
  await expect(said(page)).toHaveText("You marked all 3 as won't do.");
  await expect(rows(page)).toHaveText(each([]));
  await button(bar(page), "Undo all 3").click();
  await expect(said(page)).toHaveText("Undone. All 3 are waiting for you again.");
  await expect(rows(page)).toHaveCount(8);
  // It stays until the next one, or until they close it.
  await leave(page);
  await back();
  await expect(rows(page)).toHaveCount(8);
  await expect(said(page)).toHaveText("Undone. All 3 are waiting for you again.");
  await button(bar(page), "Close this message").click();
  await expect(bar(page)).toHaveCount(0);
});

test("an earlier answer can be taken back while several are being saved (B64)", async ({
  page,
}) => {
  const d = await desk();
  const [hum, ...rest] = ["Hum", "Hiss", "Pop"].map((name, n) =>
    d.bug(`${name} at night`, "Every night.", { minutes: -90 + n }),
  ) as [string, string, string];
  several(d);
  await open(page, d);
  await unfold(page);
  let go = () => {};
  /** Takes the first one back on its issue, and lets go of what is being saved. */
  const firstBack = async () => {
    await page.evaluate(
      (name) => window.dispatchEvent(new CustomEvent(name, { detail: "SY-1" })),
      linkEvent,
    );
    await button(issue(page).locator(".last-answer"), "Undo").click();
    await expect(said(page)).toHaveText(["Taking it back…"]);
    go();
    await expect.poll(() => d.item(hum).suggestion).toBe("open");
    await button(issue(page), "Close").click();
  };
  await expect(title(page)).toHaveText(/Hum at night/);
  await button(pane(page), "Won't do").click();
  await expect(bar(page)).toContainText("You decided not to do SY-1.");
  for (const name of ["Hiss", "Pop"]) await tick(page, `${name} at night`).check();
  go = slowly(d);
  await button(many(page), "Keep for later (2)").click();
  await expect(many(page)).toContainText("Saving 1 of 2…");
  // The bar tells of the last thing the owner did. The one before has its Undo on its issue (B166).
  await expect(said(page)).toHaveText(["Saving 1 of 2…"]);
  await firstBack();
  await expect.poll(() => rest.map((id) => d.item(id).suggestion)).toEqual(["parked", "parked"]);
  await expect(rows(page)).toHaveText(each([/Hum at night/]));
  expect(d.item(hum).suggestion).toBe("open");
  await expect(said(page)).toHaveText(["You kept both for later."]);
  await button(bar(page), "Undo all 2").click();
  await expect(said(page)).toHaveText(["Undone. Both are waiting for you again."]);
  await expect(rows(page)).toHaveCount(8);

  // The same when the others are done before it.
  await rows(page).nth(1).click();
  await expect(title(page)).toHaveText(/Hum at night/);
  await button(pane(page), "Won't do").click();
  await expect(said(page)).toHaveText(/^You decided not to do SY-1\./);
  for (const name of ["Hiss", "Pop"]) await tick(page, `${name} at night`).check();
  go = slowly(d);
  await button(many(page), "Keep for later (2)").click();
  await expect(many(page)).toContainText("Saving 1 of 2…");
  go();
  go = slowly(d);
  await expect(many(page)).toContainText("Saving 2 of 2…");
  go();
  await expect(said(page)).toHaveText(["You kept both for later."]);
  // While those go back, no Undo is there that would do nothing.
  go = slowly(d);
  await button(bar(page), "Undo all 2").click();
  await expect(said(page)).toHaveText(["Taking them back, 1 of 2…"]);
  await expect(bar(page).getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  go();
  await expect(said(page)).toHaveText(["Undone. Both are waiting for you again."]);
  go = slowly(d);
  await firstBack();
  await expect(said(page)).toHaveText(["Undone. SY-1 is waiting for you again."]);
  await expect(rows(page)).toHaveCount(8);
});

test("a bug of the owner's that is in an agent's report is never put away unseen (B64)", async ({
  page,
}) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz", "", { minutes: -90 });
  d.bug("Pop at night", "", { minutes: -80 });
  d.decide(d.mine("It buzzes"), { outcome: "merge", into: hum }, -30, "");
  await open(page, d);
  const own = "Also covers SY-3, which you reported.";
  await expect(rows(page)).toHaveText([/Hum at 50 Hz/, /Pop at night/]);
  await openRow(page, "Pop at night");
  await expect(pane(page)).not.toContainText("lso covers");
  await openRow(page, "Hum at 50 Hz");
  await expect(pane(page)).toContainText(own);
  await goTo(page, "Agents");
  await meanwhile(page, () => several(d));
  await goTo(page, "Inbox");
  // It is open from before, so the list unfolds to it by itself.
  await expect(row(page, "Hum at 50 Hz")).toHaveAttribute("aria-current", "true");
  await expect(pane(page)).toContainText(own);
  for (const name of ["Hum at 50 Hz", "Pop at night"]) await tick(page, name).check();
  await expect(many(page)).toContainText("What you ticked also covers SY-3, which you reported.");
  await shot(page, "own");
  await button(many(page), "Won't do (2)").click();
  await expect(said(page)).toHaveText(
    "You marked both as won't do. They also cover SY-3, which you reported.",
  );
});

test("ticked reports fit a narrow page (B64)", async ({ page }) => {
  const d = await desk();
  const long = "Unterbrechungsfreieversorgungsspannungsüberwachung".repeat(2);
  const power = d.issue(`Quiet the supply ${long}`);
  const [hum] = [d.bug(`Hum ${long}`, long, { minutes: -90 }), d.bug("Hiss"), d.bug("Pop")];
  d.issue("Record it", { dependencies: [hum] });
  d.decide(hum, { outcome: "merge", into: power, note: long }, -30, "Scout");
  several(d);
  await open(page, d, 360);
  await unfold(page);
  await many(page).getByRole("checkbox", { name: "Select all" }).check();
  await fits(page, 360);
  const buttons = many(page).getByRole("button");
  await expect(buttons).toHaveText([
    "Do what's suggested (1)",
    "Keep for later (7)",
    "Won't do (7)",
  ]);
  for (const one of await buttons.all())
    expect((await one.boundingBox())?.height).toBeGreaterThanOrEqual(40);
  await shot(page, "many-narrow");
  await tick(page, "Hiss").uncheck();
  await expect(buttons).toHaveText([
    "Do what's suggested (1)",
    "Keep for later (6)",
    "Won't do (6)",
  ]);
});

for (const width of [1280, 360])
  test(`what agents decided this week is in a fold, and goes back from there, at ${width} (B64)`, async ({
    page,
  }) => {
    const d = await desk();
    d.delegate(-20 * day);
    d.connect();
    const power = d.issue("Quiet the supply");
    const [hum, buzz, pop] = [
      d.bug("Hum at 50 Hz", "", { agent: "Scout" }),
      d.mine("It buzzes"),
      d.bug("Pop at night", "", { minutes: -12 * day }),
    ];
    d.decide(pop, { outcome: "accept", note: "It is loud." }, -11 * day);
    d.decide(hum, { outcome: "drop", note: "I can't hear it." }, -40);
    d.decide(buzz, { outcome: "merge", into: power, note: "It is the same coil." }, -30);
    d.act({ type: "dismiss", id: pop }, -20, "Coordinator");
    await open(page, d, width);
    // It is no news that needs them.
    await expectNeedYou(page, 0);
    await overview(page);
    const fold = decided(page);
    await expect(fold.locator("summary")).toHaveText("Decided by agents this week (3)");
    await expect(button(fold, "Put back: Hum at 50 Hz")).toBeHidden();
    await fold.locator("summary").click();
    await expect(fold.getByRole("listitem")).toHaveText([
      /Pop at night.*Coordinator decided not to do this after it was planned.*Bring back/s,
      /It buzzes.*reported by you.*Coordinator merged this into SY-1.*It is the same coil.*Put back/s,
      /Hum at 50 Hz.*reported by Scout.*Coordinator decided not to do this.*I can't hear it.*Put back/s,
    ]);
    await expect(fold.locator("[data-tone=wait]")).toHaveCount(0);
    await fits(page, width);
    await shot(page, `decided-${width}`);
    await button(fold, "Put back: Hum at 50 Hz").click();
    await expect(line(page)).toContainText("You put SY-2 back. It's waiting for you again.");
    // It stays open, and the entry is the owner's now.
    await expect(button(fold, "Put back: It buzzes")).toBeVisible();
    await expectNeedYou(page, 1);
    await button(fold, "Bring back: Pop at night").click();
    await expect(line(page)).toContainText("You planned SY-4 again.");
    expect(d.item(pop).suggestion).toBe("accepted");

    await button(fold, "Put back: It buzzes").click();
    await expect(line(page)).toContainText("You put SY-3 back. It's waiting for you again.");
    await expect(fold).toHaveCount(0);
    await goTo(page, "Inbox");
    // Both were reported at the same time, so either can stand first.
    await expect(rows(page)).toHaveCount(2);
    for (const name of ["It buzzes", "Hum at 50 Hz"]) await expect(row(page, name)).toBeVisible();
  });

for (const width of [1280, 360])
  test(`the owner's pictures stand by their report, and by the work it went into, at ${width} (B64)`, async ({
    page,
  }) => {
    const d = await desk();
    const power = d.issue("Quiet the supply");
    const buzz = d.mine("It buzzes.", "Only when the lamp is on.", { pictures: 2 });
    const hum = d.bug("Hum at 50 Hz", "I measured it.");
    d.decide(hum, { outcome: "merge", into: power }, -20, "");
    await open(page, d, width);
    await rows(page).first().click();
    const own = pane(page).getByRole("region", { name: "Your pictures" });
    const first = own.getByRole("button", { name: /^Open picture 1,/ });
    await expect(first).toBeVisible();
    await expect(own.locator(".picture")).toHaveCount(2);
    await expect(more(page)).toContainText("Hub deletes these 7 days after the bug is closed");
    await fits(page, width);
    await shot(page, `pictures-${width}`);
    await first.click();
    const large = page.getByRole("dialog");
    await expect(large).toContainText("Your picture, 1 of 2");
    await expect(large.getByRole("heading", { name: "Picture 1", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(first).toBeFocused();

    // Whoever checks the work it went into sees all of it, before they answer.
    await chooseMore(pane(page), "Merge into another issue…");
    await button(pane(page), /Quiet the supply/).click();
    await expect(bar(page)).toContainText("You merged SY-2 into SY-1.");
    await meanwhile(page, () => d.deliver(power, 1));
    await openRow(page, /^Check/);
    const told = [
      /This also covers SY-2, “It buzzes\.”, which you reported\..*Only when the lamp is on/s,
      /This also covers SY-3, “Hum at 50 Hz”, which Builder reported\..*I measured it/s,
    ];
    await expect(also(page)).toHaveText(told.slice(0, 1));
    await expect(pane(page).getByRole("list", { name: "Also covered" })).toHaveText(
      "This also covers SY-3, “Hum at 50 Hz”, which Builder reported.",
    );
    await expect(
      also(page)
        .first()
        .getByRole("button", { name: /^Open picture [12],/ }),
    ).toHaveCount(2);
    expect(await folded(also(page).first())).toBe(false);
    await fits(page, width);
    await shot(page, `also-${width}`);

    // And so does whoever opens the work.
    await find(page, "SY-1");
    await fold(page, "Merged into this");
    const merged = issue(page).locator(".sheet-details [data-also]");
    await expect(merged).toHaveText(told);
    await expect(merged.first().getByRole("region", { name: "Your pictures" })).toBeVisible();
    const last = (await merged.last().boundingBox()) as { y: number; height: number };
    const next = issue(page).locator("details.fold:has([data-also]) + details.fold");
    const below = (await next.boundingBox()) as { y: number };
    expect(below.y - last.y - last.height).toBeGreaterThanOrEqual(12);
    // What was merged is no longer work to do, but it can still be found in the list.
    await issue(page).getByRole("button", { name: "Close", exact: true }).click();
    await goTo(page, "Inbox");
    await openProject(page);
    await projectIssues(page);
    await expect(issueRow(page, /./)).toHaveText([/Quiet the supply/]);
    await everyIssue(page);
    await expect(issueRow(page, "Merged")).toHaveCount(2);
    await fits(page, width);
    await shot(page, `also-panel-${width}`);
    expect(d.item(buzz).suggestion).toBe("dismissed");
  });

test("many reports merged into one piece fold, but never the owner's own (B64)", async ({
  page,
}) => {
  const d = await desk();
  const need = d.need("Play without a hum");
  const [power, coil] = [d.issue("Quiet the supply"), d.issue("Wind the coil")];
  for (const id of [power, coil]) d.link(id, need, undefined, -200);
  for (const n of [1, 2, 3, 4])
    d.decide(d.bug(`Hum ${n}`), { outcome: "merge", into: coil }, -30, "");
  d.decide(d.mine("It buzzes"), { outcome: "merge", into: coil }, -30, "");
  d.deliver(power, -20);
  d.deliver(coil, -10);
  await open(page, d);
  await openRow(page, /^Check/);
  // The two pieces are folded, and what went into one of them isn't.
  await expect(pane(page).locator("details.whole-piece")).toHaveCount(2);
  await expect(also(page).first()).toContainText("SY-2 also covers SY-7, “It buzzes”, which you");
  expect(await folded(also(page).first())).toBe(false);
  const lines = pane(page).getByRole("list", { name: "Also covered" }).getByRole("listitem");
  await expect(lines).toHaveText([/Hum 1/, /Hum 2/, /Hum 3/, "1 more that agents reported"]);
  await expect(also(page).filter({ hasText: "Hum 2" })).toBeHidden();
  await moreAbout(page);
  await expect(also(page).filter({ hasText: "Hum 2" })).toBeVisible();
  await expect(also(page).filter({ hasText: "Hum 4" })).toBeHidden();
});

test("a report becomes a requirement in the form the owner knows (B64)", async ({ page }) => {
  const d = await desk();
  const text = "Quiet in any room.\n\n- At night\n- With the lamp on";
  const quiet = d.bug("Play without a hum", text, { agent: "Scout", minutes: -90 });
  const other = d.bug("Pop at night");
  await open(page, d);
  await rows(page).filter({ hasText: "Play without a hum" }).click();
  await becomes(page);
  const form = view(page).locator("form.req-edit");
  await expect(form).toContainText("SY-1 becomes this requirement when you save it.");
  await expect(form.getByRole("textbox", { name: "Title" })).toHaveValue("Play without a hum");
  await expect(form.getByRole("textbox", { name: "What it has to do" })).toHaveValue(
    "Quiet in any room.",
  );
  await expect(form.getByRole("textbox", { name: "Criterion 2" })).toHaveValue("With the lamp on");
  // Thinking better of it leads back to the report, which still waits.
  await button(form, "Cancel").click();
  await expect(inbox(page)).toBeVisible();
  expect(d.item(quiet).suggestion).toBe("open");
  await rows(page).filter({ hasText: "Play without a hum" }).click();
  await becomes(page);
  await form.getByRole("textbox", { name: "Title" }).fill("Play in silence");
  await button(form, "Save").click();
  await expect(view(page)).toContainText("Play in silence");
  await expect(form).toHaveCount(0);
  expect(d.item(quiet)).toMatchObject({ suggestion: "dismissed", into: { type: "requirement" } });
  expect(d.item(other).suggestion).toBe("open");
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveText([/Pop at night/]);
});

test("a report that changes while its form is open is read before it is a requirement (B64)", async ({
  page,
}) => {
  const d = await desk();
  const quiet = d.bug("Play without a hum", "Quiet in any room.", { agent: "Scout" });
  await open(page, d);
  await becomes(page);
  const form = view(page).locator("form.req-edit");
  const field = (name: string) => form.getByRole("textbox", { name });
  await field("Title").fill("Play in silence");
  await meanwhile(page, () =>
    d.retell(quiet, "Quiet in any room. Leave out the lamp.", 1, "Scout"),
  );
  const moved = form.locator(".req-moved");
  await expect(moved.getByRole("alert")).toHaveText(
    "SY-1 changed while you had this open. What you typed is kept. It reads like this now.",
  );
  await expect(moved).toContainText("Leave out the lamp.");
  await expect(button(form, "Save")).toHaveCount(0);
  await shot(page, "form-changed");
  await button(moved, "Continue with what I typed").click();
  await expect(moved).toHaveCount(0);
  await expect(field("Title")).toBeFocused();
  await expect(field("Title")).toHaveValue("Play in silence");
  await expect(field("What it has to do")).toHaveValue("Quiet in any room.");

  // Changed just before the press, which the page hasn't seen: nothing is saved.
  d.retell(quiet, "Quiet in any room, the kitchen too.", 2, "Scout");
  await button(form, "Save").click();
  await expect(moved).toContainText("the kitchen too");
  expect(d.item(quiet).suggestion).toBe("open");
  await button(moved, "Continue with what I typed").click();
  await button(form, "Save").click();
  await expect(form).toHaveCount(0);
  await expect(view(page)).toContainText("Play in silence");
  expect(d.item(quiet)).toMatchObject({ into: { type: "requirement" } });
});

test("with nothing typed the form continues with the new text, once the owner says so (B64)", async ({
  page,
}) => {
  const d = await desk();
  const quiet = d.bug("Play without a hum", "Quiet in any room.", { agent: "Scout" });
  await open(page, d);
  await becomes(page);
  const form = view(page).locator("form.req-edit");
  await meanwhile(page, () => d.retell(quiet, "Quiet in the kitchen.", 1, "Scout"));
  await expect(form.getByRole("alert")).toHaveText(
    "SY-1 changed while you had this open. It reads like this now.",
  );
  const does = form.getByRole("textbox", { name: "What it has to do" });
  await expect(does).toHaveValue("Quiet in any room.");
  await button(form, "Continue with the new text").click();
  await expect(does).toHaveValue("Quiet in the kitchen.");
  await expect(button(form, "Save")).toBeVisible();
});

test("a parked idea opens from above the epics, and is planned there (B64, B132)", async ({
  page,
}) => {
  const d = await desk();
  const strap = d.idea("A strap", "", { agent: "Scout" });
  d.decide(strap, { outcome: "park", note: "Next year" }, -20, "");
  await open(page, d, 360);
  await openProject(page);
  await projectLink(page, "Epics");
  const ideas = view(page).getByRole("region", { name: /^Ideas/ });
  await button(ideas, "Show the ideas, 1").click();
  const idea = button(ideas, "A strap");
  // The whole card can be pressed.
  expect((await ideas.locator(".idea-note").boundingBox())?.height).toBeGreaterThanOrEqual(32);
  await fits(page, 360);
  await idea.click();
  const stands = ideaIn(page);
  await expect(issue(page).locator(".last-answer")).toContainText("You kept this for later");
  await fits(page, 360);
  await issue(page).getByRole("button", { name: "Back to the epics" }).click();
  await expect(issue(page)).toHaveCount(0);
  await expect(idea).toBeFocused();
  await idea.click();
  await button(stands, "Add to backlog").click();
  await expect(button(stands, "Add to backlog")).toHaveCount(0);
  await expect(status(page)).toHaveValue("To do");
  await expect(issue(page).locator(".last-answer")).toContainText(
    "You added this to the backlog at ",
  );
  expect(d.item(strap).suggestion).toBe("accepted");
});

test("Undo leaves a newer answer alone (B64)", async ({ page }) => {
  const d = await desk();
  d.delegate(-20 * day);
  d.connect();
  const hum = d.bug("Hum at 50 Hz");
  d.decide(hum, { outcome: "drop", note: "I can't hear it." }, -40);
  await open(page, d);
  await goTo(page, "Agents");
  const fold = decided(page);
  await fold.locator("summary").click();
  // The page hasn't seen that it was put back and accepted since.
  d.decide(hum, { outcome: "back" }, -3, "");
  d.decide(hum, { outcome: "accept" }, -2, "");
  await button(fold, "Put back: Hum at 50 Hz").click();
  await expect(line(page)).toHaveText("SY-1 has been decided again since, so it stays as it is.");
  expect(d.item(hum).suggestion).toBe("accepted");
});

test("a question an agent asked about a report says why it is with the owner (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  d.connect();
  const hum = d.bug("Hum at 50 Hz");
  d.ask(hum, "Which supply is it?", -6);
  await open(page, d);
  await openRow(page, /^New/);
  await expect(pane(page)).toContainText(
    "Builder asked you a question about this, so agents leave it to you.",
  );
});

test("work under a report is told before an answer leaves it stuck (B64)", async ({ page }) => {
  const d = await desk();
  const hum = d.bug("Hum at 50 Hz");
  d.issue("Wind the coil", { parent: hum });
  await open(page, d);
  await expect(pane(page)).toContainText(
    "SY-2 is under this. Nobody can work on it until you plan this or move it somewhere else.",
  );
  // It is told and never refused.
  await button(pane(page), "Keep for later").click();
  await expect(bar(page)).toContainText(
    "You kept SY-1 for later. You'll find it under Ideas on the board. SY-2 is still under SY-1. Move it somewhere else so that agents can work on it.",
  );
});

test("work above and below says what is stuck, before and after it goes back (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate(-20 * day);
  d.connect();
  const power = d.issue("Quiet the supply");
  const [hum, pop] = [d.bug("Hum at 50 Hz"), d.bug("Pop at night")];
  d.decide(hum, { outcome: "accept", note: "It is loud." }, -40);
  d.decide(pop, { outcome: "accept", under: power, note: "It is loud too." }, -30);
  d.issue("Wind the coil", { parent: hum });
  const record = d.issue("Record it", { dependencies: [hum] });
  d.act({ type: "dismiss", id: pop }, -20, "Coordinator");
  d.act({ type: "dismiss", id: power }, -10);
  await open(page, d);
  await goTo(page, "Agents");
  const gone = decided(page);
  await gone.locator("summary").click();
  await button(gone, "Bring back: Pop at night").click();
  await expect(line(page)).toContainText(
    "You planned SY-3 again. SY-1, which it is under, won't be done. No agent can work on it until you bring SY-1 back or move it somewhere else.",
  );
  // Both items say it for as long as it is so.
  const panel = issue(page);
  await button(gone, "Pop at night").click();
  await expect(says(panel)).toHaveText(
    "No agent can work on this until you bring SY-1 back or move this somewhere else.",
  );
  await expect(panel).toContainText("SY-1, which this is under, won't be done.");
  await button(says(panel), "SY-1").click();
  await expect(panel).toContainText(
    "SY-3 is under this. Nobody can work on it until you bring this back or move it somewhere else.",
  );
  // Agents is still as it was beside the panel.
  const leaves =
    "If you put this back, nobody can work on SY-4, which is under it, until you plan this again or move SY-4 somewhere else.";
  await expect(gone).toContainText(leaves);
  await button(gone, "Hum at 50 Hz").click();
  await fold(page, "About this issue");
  await expect(panel).toContainText(leaves);
  // So does what waits for it, before it goes back, after that, and on that work.
  await expect(panel).toContainText(
    "If you put this back, nobody can work on SY-5, which waits for it, until you plan or merge this again, or take that link away.",
  );
  await button(panel, "Put back").click();
  await expect(panel).toContainText(
    "SY-4 is under this. Nobody can work on it until you plan this or move it somewhere else.",
  );
  await expect(panel).toContainText(
    "SY-5 waits for this. Nobody can work on it until you plan or merge this, or take that link away.",
  );
  await goTo(page, "Inbox");
  await openProject(page);
  await projectIssues(page);
  await issueRow(page, d.item(record).title).click();
  await expect(says(panel)).toHaveText(
    "Nobody can work on this until you plan SY-2 or take that link away.",
  );
  await expect(panel).toContainText("This waits for SY-2, which isn't planned yet.");
  // The Inbox says it as well, where the owner can answer it.
  await goTo(page, "Inbox");
  await openRow(page, "Hum at 50 Hz");
  await expect(pane(page)).toContainText(
    "SY-4 is under this. Nobody can work on it until you plan this",
  );
});

test("a check says what was merged into a bug that its Pass closes (B64)", async ({ page }) => {
  const d = await desk();
  const power = d.issue("Quiet the supply");
  const failed = d.deliver(power, -100);
  const bug = { id: crypto.randomUUID(), title: "Too loud" };
  d.act({ type: "return", id: power, request: failed, note: "It hums", bug } as WorkInput, -90);
  const buzz = d.mine("It buzzes.", "Only when the lamp is on.", { pictures: 1 });
  d.decide(buzz, { outcome: "merge", into: bug.id }, -50, "");
  d.deliver(power, -20);
  await open(page, d);
  await openRow(page, /^Check/);
  await expect(pane(page)).toContainText("Close SY-2 too: Too loud");
  await expect(also(page)).toHaveText([
    /SY-2 also covers SY-3, “It buzzes\.”, which you reported\..*Only when the lamp is on/s,
  ]);
  await expect(also(page).getByRole("button", { name: /^Open picture 1,/ })).toBeVisible();
  expect(await folded(also(page))).toBe(false);
});

test("the lines of a report stand apart from its buttons (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  d.bug("Hum at 50 Hz");
  await open(page, d);
  await reason(page);
  await chooseMore(pane(page), "Merge into another issue…");
  const box = async (one: Locator) => {
    const { y = 0, height = 0 } = (await one.boundingBox()) ?? {};
    return { top: y, bottom: y + height };
  };
  const hint = await box(pane(page).getByText("Builder will read this."));
  const accept = await box(button(pane(page), "Add to backlog"));
  const label = await box(pane(page).getByText("What is it the same as?"));
  expect(accept.top - hint.bottom).toBeGreaterThanOrEqual(10);
  expect(label.top - accept.bottom).toBeGreaterThanOrEqual(10);
});
