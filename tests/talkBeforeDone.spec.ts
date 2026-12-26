import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane } from "./fixtures/inbox";
import {
  entry,
  goTo,
  issue,
  issueRow,
  issuesView,
  markDone,
  move,
  moveButton,
  needYou,
  says,
  strip,
  sureDone,
  view,
} from "./fixtures/nav";

/* Nothing goes to Done past a question, wherever the owner does it and however it was asked (B150,
   W26), with a synthetic catalog and Hub's real rules. */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
/** One entry of what can be done with the open issue. */
const choice = (page: Page, name: string) =>
  strip(issue(page)).getByRole("button", { name, exact: true });
const thread = (page: Page, words: string) =>
  issue(page).locator(".sheet-talk .here-list > li").filter({ hasText: words });
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
const act = (hub: Hub, name: string, operation: string, id: string, more: object = {}) =>
  hub.agent(name, operation, { id, expectedRevision: revision(hub), ...more });
/** A question to the owner in the messages on some work. */
const writes = (hub: Hub, item: string, body: string) =>
  hub.agent("Nav", "discuss", {
    action: { type: "start", item, body, kind: "question", to: { kind: "Owner" } },
  });
const stageOf = (hub: Hub, id: string) => hub.item(id)?.stage;

/** The two ways an agent asks, and where the owner answers each. */
const kinds = {
  "in the messages": {
    ask: (hub: Hub, _id: string, key: string, says: string) => writes(hub, key, says),
    asked: "Nav asked you something here",
    opened: async (page: Page, says: string) => {
      const answer = thread(page, says).getByRole("form", { name: "Your answer" });
      await expect(answer.getByRole("textbox")).toBeFocused(soon);
    },
  },
  "with choices": {
    ask: (hub: Hub, id: string, _key: string, says: string) =>
      act(hub, "Nav", "decide", id, {
        ...{ question: says, why: "Both fit", default: "Brass", recommend: 0 },
        options: [{ title: "Brass" }, { title: "Steel" }],
      }),
    asked: "Nav asked you a question, and you have to answer it.",
    opened: async (page: Page, says: string) => {
      await expect(view(page)).toHaveAccessibleName("Inbox", soon);
      await expect(pane(page)).toContainText(says);
    },
  },
};

for (const [how, { ask, asked, opened }] of Object.entries(kinds)) {
  test(`Done in the panel and on the board opens a question ${how} instead (B150, W26)`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        id = hub.issue("Rear cover");
        ask(hub, id, "RA-1", "Blue or green?");
      },
    });
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
    await goTo(page, "Issues");
    await issueRow(page, "Rear cover").click();
    // The page has the question at its top. One in the messages is in the way of nothing but Done.
    if (how === "in the messages") {
      await moveButton(page).click();
      await expect(choice(page, "Mark as done")).toHaveAccessibleDescription(
        "It waits for your answer.",
      );
      await expect(choice(page, "Start it myself")).toBeEnabled();
    } else {
      await expect(issue(page).getByRole("radio", { name: /^Brass/ })).toBeVisible(soon);
      await expect(moveButton(page)).toHaveCount(0);
    }
    expect(stageOf(hub, id)).toBe("To do");

    await goTo(page, "Issues");
    await issuesView(page, "Board");
    await issueRow(page, "Rear cover").dragTo(
      view(page).getByRole("region", { name: "Done", exact: true }),
    );
    await opened(page, "Blue or green?");
    expect(stageOf(hub, id)).toBe("To do");
    hub.close();
  });

  test(`several to Done, and an epic, stay with a question ${how}, which is named (B150, W26)`, async ({
    page,
  }) => {
    let [epic, rear, front] = ["", "", ""];
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        epic = hub.issue("Cover", undefined, { kind: "Epic" });
        rear = hub.issue("Rear cover", undefined, { parent: epic });
        front = hub.issue("Front cover", undefined, { parent: epic });
        ask(hub, rear, "RA-2", "May I drill it?");
      },
    });
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
    await goTo(page, "Issues");
    await issuesView(page, "Epics");
    await view(page).getByRole("button", { name: "Cover", exact: true }).click();
    for (const name of ["RA-2 Rear cover", "RA-3 Front cover"])
      await view(page).getByRole("checkbox", { name }).check();
    const ticked = page.getByRole("region", { name: "Selected issues" });
    await ticked.getByRole("button", { name: "Status", exact: true }).click();
    const done = ticked.getByRole("button", { name: /^Mark as done/ });
    await expect(done).toContainText("1 of 2");
    await done.click();
    await sureDone(page);
    await expect(bar(page)).toContainText(
      "You closed 1 of 2 issues. RA-2 waits for your answer.",
      soon,
    );
    expect([rear, front].map((id) => stageOf(hub, id))).toEqual(["To do", "Done"]);
    await bar(page).getByRole("button", { name: "Open RA-2" }).click();
    await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
    await expect(says(issue(page))).toContainText(asked);
    await page.keyboard.press("Escape");

    // The epic says what comes first, for what is in it and for itself.
    await view(page).getByRole("button", { name: "Close epic", exact: true }).click();
    const closing = page.getByRole("dialog", { name: "Close “Cover”" });
    await expect(closing).toContainText("This has to be settled first.");
    await expect(closing.getByRole("listitem")).toContainText("It waits for your answer.");
    await closing.getByRole("button", { name: "OK" }).click();
    ask(hub, epic, "RA-1", "Is the epic blue?");
    await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(2), soon);
    await view(page).getByRole("button", { name: "Close epic", exact: true }).click();
    await expect(closing).toContainText("The epic itself waits for your answer.");
    expect(stageOf(hub, epic)).toBe("To do");
    hub.close();
  });
}

/** Nobody can look for a question: this time, or never, as when what is stored there is damaged. */
const failing = () => {
  throw Error("Not now");
};
const never = (sure?: string) => (sure ? { unreadable: true as const } : []);
const check = (key: string) =>
  `Hub couldn't check whether an agent asked you something about ${key}, so nothing was changed.`;
const blind = (key: string) =>
  `Hub can't read the messages of “Radio”, so it can't tell whether someone asked you something about ${key} first. Nothing was changed.`;
/** An issue that waits for the owner without a check: only they put it in Review. */
const inReview = (hub: Hub) => hub.issue("Rear cover", undefined, { stage: "Review" });
/** The ways to finish a single issue, and what the button is called that goes on anyway. */
const ways = {
  "with its status": {
    make: (hub: Hub) => hub.issue("Rear cover"),
    async press(page: Page) {
      await goTo(page, "Issues");
      await issueRow(page, "Rear cover").click();
      await markDone(page);
    },
    anyway: "Set to Done anyway",
  },
  "on the board": {
    make: (hub: Hub) => hub.issue("Rear cover"),
    async press(page: Page) {
      await goTo(page, "Issues");
      await issuesView(page, "Board");
      const done = view(page).getByRole("region", { name: "Done", exact: true });
      await issueRow(page, "Rear cover").dragTo(done);
      await sureDone(page);
    },
    anyway: "Set to Done anyway",
  },
  "in the Inbox, without a check": {
    make: inReview,
    async press(page: Page) {
      await goTo(page, "Inbox");
      await openRow(page, /Rear cover/);
      await pane(page).getByRole("button", { name: "Approve and close" }).click();
    },
    anyway: "Approve anyway",
  },
  "on the issue, without a check": {
    make: inReview,
    async press(page: Page) {
      await goTo(page, "Issues");
      await issueRow(page, "Rear cover").click();
      await issue(page).getByRole("button", { name: "Approve and close" }).click();
    },
    anyway: "Approve anyway",
  },
};
for (const [how, { make, press, anyway }] of Object.entries(ways)) {
  test(`finishing it ${how} stops at a question that comes only then (B150, W26)`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        id = make(hub);
      },
    });
    // The window is a moment behind, so only the last look finds it.
    const was = hub.waiting;
    let late = true;
    Object.assign(hub, { waiting: (sure?: string) => (sure || !late ? was(sure) : []) });
    writes(hub, "RA-1", "Blue or green?");
    const before = stageOf(hub, id);
    await press(page);
    // A move only opens it, as when it knew before.
    if (how !== "on the board" && how !== "with its status")
      await expect(bar(page)).toContainText(
        "Nav asked you something about RA-1, so nothing was changed. Answer that first.",
        soon,
      );
    await expect(issue(page)).toBeVisible(soon);
    late = false;
    await kinds["in the messages"].opened(page, "Blue or green?");
    expect(stageOf(hub, id)).toBe(before);
    hub.close();
  });

  test(`finishing it ${how} waits for a look, and goes on anyway only where none can help (B150, W26)`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        id = make(hub);
      },
    });
    const was = hub.waiting;
    const before = stageOf(hub, id);
    Object.assign(hub, { waiting: failing });
    await press(page);
    await expect(bar(page)).toContainText(check("RA-1"), soon);
    const again = bar(page).getByRole("button", { name: "Try again" });
    const on = bar(page).getByRole("button", { name: anyway });
    await expect(again).toBeVisible();
    await expect(on).toHaveCount(0);
    expect(stageOf(hub, id)).toBe(before);
    // They look again, and it turns out that nobody ever can.
    Object.assign(hub, { waiting: never });
    await again.click();
    await expect(bar(page)).toContainText(blind("RA-1"), soon);
    await expect(again).toBeVisible();
    expect(stageOf(hub, id)).toBe(before);
    await on.click();
    await expect.poll(() => stageOf(hub, id), soon).toBe("Done");
    // It has Undo like any other answer, which needs no look at the messages (B166).
    await bar(page).getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => stageOf(hub, id), soon).toBe(before);
    Object.assign(hub, { waiting: was });
    hub.close();
  });
}

test("several at once and an epic go on anyway too where the messages can't be read (B150, W26)", async ({
  page,
}) => {
  let [epic, rear, front] = ["", "", ""];
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      epic = hub.issue("Cover", undefined, { kind: "Epic" });
      rear = hub.issue("Rear cover", undefined, { parent: epic });
      front = hub.issue("Front cover", undefined, { parent: epic });
    },
  });
  await goTo(page, "Issues");
  await issuesView(page, "Epics");
  await view(page).getByRole("button", { name: "Cover", exact: true }).click();
  Object.assign(hub, { waiting: never });
  for (const name of ["RA-2 Rear cover", "RA-3 Front cover"])
    await view(page).getByRole("checkbox", { name }).check();
  const ticked = page.getByRole("region", { name: "Selected issues" });
  await ticked.getByRole("button", { name: "Status", exact: true }).click();
  await ticked.getByRole("button", { name: /^Mark as done/ }).click();
  await sureDone(page);
  await expect(bar(page)).toContainText(blind("them"), soon);
  expect([rear, front].map((id) => stageOf(hub, id))).toEqual(["To do", "To do"]);
  await bar(page).getByRole("button", { name: "Set to Done anyway" }).click();
  await expect(bar(page)).toContainText("You closed 2 issues.", soon);
  expect([rear, front].map((id) => stageOf(hub, id))).toEqual(["Done", "Done"]);

  await view(page).getByRole("button", { name: "Close epic", exact: true }).click();
  await expect(bar(page)).toContainText(blind("“Cover”"), soon);
  expect(stageOf(hub, epic)).toBe("To do");
  await bar(page).getByRole("button", { name: "Close epic anyway" }).click();
  await expect.poll(() => stageOf(hub, epic), soon).toBe("Done");
  hub.close();
});

test("a question in the messages holds back nothing but what finishes the work (B150, W26)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover", undefined, { stage: "Done" });
      writes(hub, "RA-1", "It broke again. May I open this?");
    },
  });
  await expect(entry(page, "Inbox")).toHaveAccessibleName(needYou(1), soon);
  await goTo(page, "Issues");
  await issuesView(page, "Board");
  await issueRow(page, "Rear cover").click();
  for (const [does, to] of [
    ["Reopen", "To do"],
    ["Start it myself", "Doing"],
    ["Move to Review", "Review"],
  ] as const) {
    await move(page, does);
    await expect.poll(() => stageOf(hub, id), soon).toBe(to);
  }
  await moveButton(page).click();
  await expect(choice(page, "Mark as done")).toHaveAccessibleDescription(
    "It waits for your answer.",
  );
  expect(stageOf(hub, id)).toBe("Review");
  hub.close();
});

test("an approval isn't saved when Hub can't look for questions, and goes on with Try again (B150, W26)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      act(hub, "Builder", "claim", id);
      act(hub, "Builder", "review", id, {
        ...{ note: "It fits.", evidence: "Photos", verification: "Fitted twice" },
        ...{ remaining: "None", test: "Fit it", expected: "It closes" },
      });
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, /Rear cover/);
  await pane(page).getByRole("button", { name: "Approve and close" }).click();
  const was = hub.waiting;
  Object.assign(hub, { waiting: failing });
  await expect(bar(page)).toContainText(
    "Your answer wasn't saved, because Hub couldn't check whether an agent asked you something about RA-1.",
    soon,
  );
  expect(stageOf(hub, id)).toBe("Review");
  // Messages that can never be read don't keep it for good.
  Object.assign(hub, { waiting: never });
  await bar(page).getByRole("button", { name: "Try again" }).click();
  await expect(bar(page)).toContainText(
    "Your answer wasn't saved. Hub can't read the messages of “Radio”, so it can't tell whether someone asked you something about RA-1 first.",
    soon,
  );
  await expect(bar(page).getByRole("button", { name: "Approve anyway" })).toBeVisible();
  hub.waiting = was;
  await bar(page).getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => stageOf(hub, id), soon).toBe("Done");
  hub.close();
});

/** An agent writes to the project, so that what the owner pressed for is out of date. */
const wrote = (hub: Hub, action: object) => {
  const command = { projectId: hub.id, requestId: crypto.randomUUID(), action };
  const result = hub.work({ ...command, expectedRevision: revision(hub) }, "Nav");
  if (!result.ok) throw Error(JSON.stringify(result));
};

for (const where of ["closed", "on another issue"])
  test(`the bar says why Try again changed nothing, with the panel ${where} (B150, W26)`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        id = hub.issue("Rear cover");
        hub.issue("Front cover");
      },
    });
    const was = hub.waiting;
    await goTo(page, "Issues");
    await issueRow(page, "Rear cover").click();
    Object.assign(hub, { waiting: failing });
    await markDone(page);
    await expect(bar(page)).toContainText("Hub couldn't check", soon);
    await issue(page).getByRole("button", { name: "Close", exact: true }).click();
    if (where !== "closed") await issueRow(page, "Front cover").click();
    // Meanwhile it goes to somewhere else, so it is no longer what they pressed for.
    act(hub, "Builder", "claim", id);
    await expect(issueRow(page, "Rear cover")).toContainText("Builder", soon);
    hub.waiting = was;
    await bar(page).getByRole("button", { name: "Try again" }).click();
    await expect(bar(page)).toContainText(
      "Someone has moved RA-1 to In progress since, so it stays there.",
      soon,
    );
    expect(stageOf(hub, id)).toBe("Doing");
    if (where !== "closed") await expect(issue(page).getByRole("alert")).toHaveCount(0);
    await bar(page).getByRole("button", { name: "Open RA-1" }).click();
    await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
    hub.close();
  });

/** Where work that no check asks for is approved, besides the panel. */
const approves = {
  "the Inbox": async (page: Page) => {
    await goTo(page, "Inbox");
    await openRow(page, /^.*Cover/);
    return pane(page);
  },
  "the page of an epic": async (page: Page) => {
    await goTo(page, "Issues");
    await issuesView(page, "Epics");
    await view(page).getByRole("button", { name: "Cover", exact: true }).click();
    const about = view(page).locator('[data-part="about"]');
    await about.locator("> summary").click();
    await about.locator('details[data-fold="History"] > summary').click();
    return about;
  },
};
for (const [where, opened] of Object.entries(approves))
  test(`the bar says why Approve anyway changed nothing once ${where} is gone (B150, W26)`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      before: (hub) => {
        hub.grants = grants;
        id = hub.issue("Cover", undefined, { kind: "Epic", stage: "Review" });
      },
    });
    const place = await opened(page);
    Object.assign(hub, { waiting: never });
    await place.getByRole("button", { name: "Approve and close" }).click();
    await expect(bar(page)).toContainText("Hub can't read the messages", soon);
    await goTo(page, "Agents");
    wrote(hub, { type: "comment", id, note: "The lid is loose" });
    await bar(page).getByRole("button", { name: "Approve anyway" }).click();
    await expect(bar(page)).toContainText(
      "RA-1: Nav changed this just now, so nothing was saved.",
      soon,
    );
    expect(stageOf(hub, id)).toBe("Review");
    hub.close();
  });

test("what the owner adds to a note while an approval waits is still there after it (B150, W26)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Cover", undefined, { kind: "Epic", stage: "Review" });
    },
  });
  const about = await approves["the page of an epic"](page);
  const box = about.getByRole("textbox", { name: /^Note/ });
  await box.fill("Fine");
  Object.assign(hub, { waiting: never });
  await about.getByRole("button", { name: "Approve and close" }).click();
  await expect(bar(page)).toContainText("Hub can't read the messages", soon);
  await box.fill("Fine, but file the edge down next time");
  await bar(page).getByRole("button", { name: "Approve anyway" }).click();
  await expect.poll(() => stageOf(hub, id), soon).toBe("Done");
  // What they approved it with is saved, and what they wrote since isn't thrown away.
  expect(hub.list().projects[0]?.history?.at(-1)).toMatchObject({ work: { note: "Fine" } });
  await expect(box).toHaveValue("Fine, but file the edge down next time");
  hub.close();
});
