import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane } from "./fixtures/inbox";
import { entry, goTo, issue, issueRow, issuesView, needYou, status, view } from "./fixtures/nav";

/* Nothing goes to Done past a question, wherever the owner does it and however it was asked (B150,
   W26), with a synthetic catalog and Hub's real rules. */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const thread = (page: Page, says: string) =>
  issue(page).locator('details[data-fold="Messages"] .here-list > li').filter({ hasText: says });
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
    opened: async (page: Page, says: string) => {
      await expect(view(page).getByRole("heading", { name: "Inbox", level: 1 })).toBeVisible(soon);
      await expect(pane(page)).toContainText(says);
    },
  },
};

for (const [how, { ask, opened }] of Object.entries(kinds)) {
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
    await status(page).selectOption({ label: "Done" });
    await opened(page, "Blue or green?");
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
    const ticked = page.getByRole("region", { name: "What is ticked" });
    await ticked.getByRole("button", { name: "Status", exact: true }).click();
    const done = ticked.getByRole("button", { name: /^Done/ });
    await expect(done).toContainText("1 of 2");
    await done.click();
    await expect(bar(page)).toContainText(
      "Moved 1 of 2 issues to Done. RA-2 waits for your answer.",
      soon,
    );
    expect([rear, front].map((id) => stageOf(hub, id))).toEqual(["To do", "Done"]);
    await bar(page).getByRole("button", { name: "Open RA-2" }).click();
    await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
    await expect(issue(page).locator(".panel-asks")).toContainText("A question from Nav");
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

test("a question that comes as the owner closes something still stops it, and so does not knowing (B150, W26)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
    },
  });
  await goTo(page, "Issues");
  await issueRow(page, "Rear cover").click();
  const was = hub.waiting;
  hub.waiting = () => {
    throw Error("Not now");
  };
  await status(page).selectOption({ label: "Done" });
  await expect(issue(page).getByRole("alert")).toHaveText(
    "Hub couldn't check whether an agent asked you something about RA-1, so nothing was changed. Try again.",
  );
  expect(stageOf(hub, id)).toBe("To do");
  await expect(status(page)).toHaveValue("To do");
  hub.waiting = was;
  await status(page).selectOption({ label: "Done" });
  await expect(status(page)).toHaveValue("Done", soon);
  await expect(issue(page).getByRole("alert")).toHaveCount(0);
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
  hub.waiting = () => {
    throw Error("Not now");
  };
  await expect(bar(page)).toContainText(
    "Your answer wasn't saved, because Hub couldn't check whether an agent asked you something about RA-1.",
    soon,
  );
  expect(stageOf(hub, id)).toBe("Review");
  hub.waiting = was;
  await bar(page).getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => stageOf(hub, id), soon).toBe("Done");
  hub.close();
});
