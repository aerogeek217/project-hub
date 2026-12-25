import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { openTopic, replyText, says, start, topic as topicPane } from "./fixtures/messages";
import { fold, goTo, ideaIn, issue, issueRow, ready, status } from "./fixtures/nav";

/* The owner never answers something they haven't seen (B141, W21). */

type Hub = Awaited<ReturnType<typeof openHub>>;
const soon = { timeout: 3000 };
const toOwner = { to: { kind: "Owner" } };
const revision = (hub: Hub) => hub.list().projects[0]?.revision;
/** The last thing written to an issue. */
function last(hub: Hub, id: string) {
  const all = hub.list().projects[0]?.history ?? [];
  const work = all.map((e) => e.work).filter((w) => w && "item" in w && w.item.id === id);
  return work.at(-1) as { type: string; item: { stage: string; candidate?: string } };
}
/** Scout sends a version of an issue to check, which takes back the one before. */
function sends(hub: Hub, id: string, candidate: string) {
  hub.agent("Scout", "claim", { id, expectedRevision: revision(hub) });
  const said = { evidence: "Commit", verification: "Tests", remaining: "None", release: true };
  const more = { note: `Done as ${candidate}`, candidate, expectedRevision: revision(hub) };
  hub.agent("Scout", "review", { id, ...said, ...more });
}
async function oneIssue(page: Page, more: (hub: Hub, id: string) => void) {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      id = hub.issue("Filter sweep");
      more(hub, id);
    },
  });
  await ready(page);
  return { hub, id };
}
const openIssue = async (page: Page) => {
  await goTo(page, "Issues");
  await issueRow(page, "Filter sweep").first().click();
};
/** Where the pointer rests on something, for a press that asks nobody whether it may. */
async function restOn(button: ReturnType<Page["locator"]>) {
  await button.hover();
  const box = await button.boundingBox();
  if (!box) throw Error("Nothing to rest on");
  return box;
}
/** It hasn't moved. A page can only scroll by whole points of the screen. */
async function stands(one: ReturnType<Page["locator"]>, before: { x: number; y: number }) {
  const now = await one.boundingBox();
  expect(Math.abs((now?.y ?? 0) - before.y)).toBeLessThan(1);
  expect(now?.x).toBe(before.x);
}

test("a check in the panel takes no answer once a newer version came, until it is shown", async ({
  page,
}) => {
  const { hub, id } = await oneIssue(page, (hub, id) => sends(hub, id, "v1"));
  await openIssue(page);
  const checks = await fold(page, "Questions and checks");
  const approve = checks.getByRole("button", { name: "Approve and close", exact: true });
  const before = await restOn(approve);

  sends(hub, id, "v2");
  await expect(checks).toContainText("Scout sent a newer version.", soon);
  // What they read is still there, where it was, and answers nothing.
  await expect(approve).toHaveAttribute("aria-disabled", "true");
  await stands(approve, before);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(6000);
  expect(last(hub, id)).toMatchObject({ type: "review", item: { stage: "Review" } });

  await checks.getByRole("button", { name: "Show it" }).click();
  await expect(checks).toContainText("New from Scout, just now");
  await expect(checks).not.toContainText("sent a newer version");
  await approve.click();
  await expect.poll(() => last(hub, id).type, { timeout: 8000 }).toBe("close");
  expect(last(hub, id).item.candidate).toBe("v2");
  hub.close();
});

test("a check in the panel that an agent took back says so, and is put away", async ({ page }) => {
  const { hub, id } = await oneIssue(page, (hub, id) => sends(hub, id, "v1"));
  await openIssue(page);
  const checks = await fold(page, "Questions and checks");
  await expect(
    checks.getByRole("button", { name: "Approve and close", exact: true }),
  ).toBeVisible();
  hub.agent("Scout", "claim", { id, expectedRevision: revision(hub) });
  const close = checks.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeVisible(soon);
  await expect(
    checks.getByRole("button", { name: "Approve and close", exact: true }),
  ).toHaveAttribute("aria-disabled", "true");
  await close.click();
  await expect(checks.getByRole("button", { name: "Approve and close", exact: true })).toHaveCount(
    0,
  );
  hub.close();
});

test("an idea in the panel that an agent writes about is read before it is answered", async ({
  page,
}) => {
  const { hub } = await oneIssue(page, (hub) => void hub.idea("Glide between notes"));
  const { work } = hub.list().projects[0]?.history.at(-1) ?? {};
  const id = work && "item" in work ? work.item.id : "";
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("combobox").fill("ra-2");
  await page.keyboard.press("Enter");
  const idea = ideaIn(page);
  const drop = idea.getByRole("button", { name: "Won't do" });
  await expect(drop).toBeVisible();
  const before = await restOn(drop);
  // It may only suggest what becomes of it, which the owner should know before they decide.
  const why = "The hardware can't glide";
  hub.agent("Scout", "triage", { id, outcome: "park", note: why, expectedRevision: revision(hub) });
  await expect(idea).toContainText("Scout changed this while you had it open.", soon);
  await expect(idea).not.toContainText(why);
  await stands(drop, before);
  const asked = revision(hub);
  await expect(drop).toHaveAttribute("aria-disabled", "true");
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(revision(hub)).toBe(asked);
  await idea.getByRole("button", { name: "Show it" }).click();
  await expect(idea).toContainText(why);
  await drop.click();
  await expect.poll(() => last(hub, id).type, { timeout: 8000 }).toBe("triage");
  hub.close();
});

test("a message that is open in the Inbox shows what the agent adds, and an answer waits for it", async ({
  page,
}) => {
  let topic = "";
  const hub = await openHub(page, {
    size: { width: 1280, height: 640 },
    before: (hub) => {
      topic = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?", toOwner)).discussion;
      for (let n = 1; n < 9; n++) hub.agent("Nav", "discuss", says(topic, `Thought ${n}\nMore`));
    },
  });
  const adds = (body: string) => hub.agent("App", "discuss", says(topic, body));
  const stored = () => {
    const read = hub.discuss({ type: "read", projectId: hub.id });
    const entries = read.ok ? (read.discussions[0] ?? []) : [];
    return entries.flatMap((e) => (e.type === "reply" && e.by.kind === "Owner" ? [e] : []));
  };
  await ready(page);
  await openRow(page, "Which bus?");
  const words = pane(page).getByText("CAN or ARINC?");
  const send = pane(page).getByRole("button", { name: "Answer", exact: true });
  const before = await restOn(words);
  await pane(page).getByRole("textbox").fill("CAN");
  const at = await send.boundingBox();
  if (!at) throw Error("No button");

  adds("Forget CAN, the chip is gone. RS-485 or ARINC?");
  const said = pane(page).getByText("the chip is gone");
  await expect(said).toBeAttached(soon);
  const line = pane(page).getByRole("status").filter({ hasText: "wrote more" });
  await expect(line).toHaveText("App wrote more while you were writing. Show it");
  // What they read and what they are about to press stay where they are.
  await stands(words, before);
  await stands(send, at);
  await expect(said).not.toBeInViewport();

  // A double press is one, so it doesn't send what the first one held back.
  await send.dblclick();
  await expect(pane(page).getByRole("alert")).toHaveText(
    "App wrote more while you were writing, so your reply isn't sent yet. Read it, then press Answer again.",
  );
  await expect(said).toBeInViewport();
  await stands(send, at);
  expect(stored()).toEqual([]);
  await expect(pane(page).getByRole("textbox")).toHaveValue("CAN");
  await pane(page).getByRole("textbox").fill("RS-485");
  await send.click();
  await expect.poll(stored).toMatchObject([{ body: "RS-485", answer: true }]);
  await expect(rows(page).filter({ hasText: "Which bus?" })).toHaveCount(0);
  hub.close();
});

test("an answer in the Inbox to what an agent added this moment is held back as well", async ({
  page,
}) => {
  let topic = "";
  const hub = await openHub(page, {
    before: (hub) => {
      topic = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?", toOwner)).discussion;
    },
  });
  await ready(page);
  await openRow(page, "Which bus?");
  await pane(page).getByRole("textbox").fill("CAN");
  // The window can't read it before the owner presses, so only the store knows.
  let go = () => {};
  hub.held.read = new Promise<void>((done) => {
    go = done;
  });
  hub.agent("App", "discuss", says(topic, "Forget CAN"));
  const send = pane(page).getByRole("button", { name: "Answer", exact: true });
  await send.click();
  await page.waitForTimeout(300);
  go();
  await expect(pane(page).getByRole("alert")).toContainText("App wrote more while you were");
  await expect(pane(page)).toContainText("Forget CAN");
  const count = () => {
    const read = hub.discuss({ type: "read", projectId: hub.id });
    return read.ok ? read.discussions[0]?.length : 0;
  };
  expect(count()).toBe(2);
  await send.click();
  await expect.poll(count).toBe(3);
  hub.close();
});

test("in Messages a reply waits for what came while it was written, and one more press sends it", async ({
  page,
}) => {
  let topic = "";
  const hub = await openHub(page, {
    before: (hub) => {
      topic = hub.agent("App", "discuss", start("Which bus?", "CAN or ARINC?", toOwner)).discussion;
    },
  });
  await ready(page);
  await openTopic(page, "Which bus?");
  const talk = topicPane(page);
  await replyText(page).fill("CAN");
  hub.agent("App", "discuss", says(topic, "Forget CAN, the chip is gone"));
  await expect(talk).toContainText("App wrote more while you were writing. Show it", soon);
  // It answers the question once, and after that it's a reply.
  const send = talk.getByRole("button", { name: /^(Answer|Reply)$/ });
  const count = () => {
    const read = hub.discuss({ type: "read", projectId: hub.id });
    return read.ok ? read.discussions[0]?.length : 0;
  };
  await send.click();
  await expect(talk.getByRole("alert")).toContainText("so your reply isn't sent yet");
  await expect(talk.getByText("the chip is gone")).toBeInViewport();
  expect(count()).toBe(2);
  await send.click();
  await expect.poll(count).toBe(3);

  // Once they have asked to see it, there is nothing left to wait for.
  await replyText(page).fill("ARINC then");
  hub.agent("App", "discuss", says(topic, "Fine with me"));
  await talk.getByRole("button", { name: "Show it" }).click();
  await expect(talk).not.toContainText("while you were writing");
  await send.click();
  await expect.poll(count).toBe(5);
  hub.close();
});

test("the search keeps its mark on the same issue, and each row in its place", async ({ page }) => {
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = [];
      for (let n = 1; n <= 4; n++) hub.issue(`Part ${n}`);
    },
  });
  await ready(page);
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search" });
  await search.getByRole("combobox").fill("part");
  const marked = search.locator('[aria-selected="true"]');
  await page.keyboard.press("ArrowDown");
  await expect(marked).toContainText(/RA-\d Part \d/);
  const mine = (await marked.locator("span").innerText()).trim();
  const all = search.getByRole("option");
  const before = await all.allInnerTexts();
  hub.report("Part zero");
  hub.issue("Part 0");
  await expect(all.filter({ hasText: "Part 0" })).toBeVisible(soon);
  await expect(marked).toContainText(mine);
  // What came is below what was there.
  expect((await all.allInnerTexts()).slice(0, before.length)).toEqual(before);
  await page.keyboard.press("Enter");
  await expect(issue(page).getByRole("heading", { level: 2 })).toContainText(mine.slice(5));
  hub.close();
});

test("what an agent asks shows in the panel without moving what the pointer is on", async ({
  page,
}) => {
  const { hub, id } = await oneIssue(page, () => {});
  await openIssue(page);
  const box = await restOn(status(page));
  hub.agent("Scout", "decide", {
    ...{ id, expectedRevision: revision(hub), question: "Which filter?", default: "Low" },
    options: [{ title: "Low" }, { title: "Band" }],
  });
  await expect(issue(page)).toContainText("A question from Scout", soon);
  await stands(status(page), box);
  // A moment later too, once everything that belongs to it is drawn.
  await page.waitForTimeout(1000);
  await stands(status(page), box);
  hub.close();
});
