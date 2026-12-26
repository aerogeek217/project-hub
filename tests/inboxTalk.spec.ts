import { expect, type Page, test } from "@playwright/test";
import { openHub } from "./fixtures/hub-page";
import { openRow, pane, rows } from "./fixtures/inbox";
import { topic } from "./fixtures/messages";
import { goTo, issue, says, strip, view } from "./fixtures/nav";

/* What the Inbox says of messages that it has no row for (B150, W22): where a reply is that the
   owner began there, and whose messages Hub can't read. */
const soon = { timeout: 15_000 };
type Hub = Awaited<ReturnType<typeof openHub>>;
const grants = [{ name: "Builder" }, { name: "Nav" }];
const start = (more: object) => ({ action: { type: "start", kind: "question", ...more } });
const thread = (page: Page, words: string) =>
  issue(page).locator(".sheet-talk .here-list > li").filter({ hasText: words });
const line = (page: Page) => view(page).getByText("doesn't wait for you any more");
/** Whoever asked closes the topic themselves. */
function closes(hub: Hub, id: string) {
  const { length: seen } = hub.store.discussions(hub.id).find(([one]) => one?.id === id) ?? [];
  const action = { type: "resolve", text: "Never mind", rationale: "Found it", seen };
  const reply = hub.agent("Nav", "discuss", { discussion: id, action });
  if (!reply.ok) throw Error(JSON.stringify(reply));
}

for (const [where, size] of [
  ["beside its list", { width: 1280, height: 900 }],
  ["on a narrow page", { width: 390, height: 844 }],
] as const)
  test(`a line in the Inbox leads to a reply whose question went, ${where} (B150, W22)`, async ({
    page,
  }) => {
    let [on, whole] = ["", ""];
    const hub = await openHub(page, {
      size,
      before: (hub) => {
        hub.grants = grants;
        hub.issue("Rear cover");
        const ask = (more: object) => hub.agent("Nav", "discuss", start(more)).discussion;
        // It only names the owner, so whoever asked can close it.
        on = ask({ item: "RA-1", subject: "Blue or green?", body: "Which one, @Owner?" });
        whole = ask({ subject: "Paint", body: "Matte? @Owner", to: null, audience: "project" });
      },
    });
    const list = async () => {
      const back = view(page).getByRole("button", { name: "Back to the list" });
      if (await back.isVisible()) await back.click();
    };
    await goTo(page, "Inbox");
    await openRow(page, "Blue or green?");
    const said = pane(page).locator(".sheet-talk .here-list > li");
    await said.getByRole("button", { name: /^Reply/ }).click();
    const reply = said.getByRole("textbox");
    await reply.fill("Green, because of the sea");
    closes(hub, on);
    // What they read stays, with what they typed, and says how the issue stands now.
    await expect(says(pane(page))).toContainText("Nobody has started on this yet", soon);
    await expect(reply).toHaveValue("Green, because of the sea");
    await list();
    await openRow(page, "Paint");
    await pane(page).getByRole("textbox").fill("Matte, I think");
    closes(hub, whole);
    await expect(pane(page)).toContainText("This isn't waiting for you any more.", soon);

    // It is there after they were elsewhere too.
    await goTo(page, "Issues");
    await goTo(page, "Inbox");
    await expect(rows(page)).toHaveCount(0);
    await expect(line(page)).toHaveCount(2);
    for (const one of await line(page).all()) await expect(one).toBeInViewport({ ratio: 1 });
    const first = line(page).filter({ hasText: "Blue or green?" });
    await expect(first).toHaveText(
      "“Blue or green?” doesn't wait for you any more. What you haven't sent yet is still there, on RA-1 Rear cover.",
    );
    await expect(line(page).filter({ hasText: "Paint" })).toHaveText(
      "“Paint” doesn't wait for you any more. What you haven't sent yet is still there, among the topics about the whole project.",
    );
    await first.getByRole("button").click();
    await expect(issue(page).getByRole("heading", { name: "Rear cover" })).toBeVisible();
    const field = thread(page, "Blue or green?").getByRole("textbox");
    await expect(field).toHaveValue("Green, because of the sea");
    // Thrown away, it leaves nothing behind.
    await field.fill("");
    await page.keyboard.press("Escape");
    await goTo(page, "Inbox");
    await expect(line(page)).toHaveCount(1);
    await line(page).getByRole("button").click();
    await expect(topic(page).getByRole("textbox", { name: "Your reply" })).toHaveValue(
      "Matte, I think",
    );
    hub.close();
  });

test("a reply to a question on an issue that nobody will do is still found from the Inbox (B150)", async ({
  page,
}) => {
  let id = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      id = hub.issue("Rear cover");
      hub.issue("Front cover");
      const to = { kind: "Owner" };
      hub.agent("Nav", "discuss", start({ item: "RA-1", body: "Which hinge?", to }));
      hub.agent("Nav", "discuss", start({ item: "RA-2", body: "May I drill it?", to }));
    },
  });
  await goTo(page, "Inbox");
  await openRow(page, "Which hinge?");
  await expect(line(page)).toHaveCount(0);
  await strip(pane(page)).getByRole("button", { name: "Answer" }).click();
  await pane(page).locator(".here-list > li").getByRole("textbox").fill("Brass, please");
  const expectedRevision = hub.list().projects[0]?.revision;
  const command = { projectId: hub.id, requestId: crypto.randomUUID(), expectedRevision };
  expect(hub.work({ ...command, action: { type: "dismiss", id } }).ok).toBe(true);
  await expect(line(page)).toContainText("on RA-1 Rear cover", soon);
  await expect(line(page)).toBeInViewport({ ratio: 1 });
  await line(page).getByRole("button").click();
  await expect(thread(page, "Which hinge?")).toContainText("Which hinge?");
  await expect(thread(page, "Which hinge?").getByRole("textbox")).toHaveValue("Brass, please");
  hub.close();
});

test("the Inbox says whose messages Hub can't read, since questions there are missing (B150, W22)", async ({
  page,
}) => {
  let other = "";
  const hub = await openHub(page, {
    before: (hub) => {
      hub.grants = grants;
      hub.issue("Rear cover");
      other = hub.add("Synth", "SY");
      const to = { kind: "Owner" };
      hub.agent("Nav", "discuss", start({ item: "RA-1", body: "Blue or green?", to }));
      // What is stored for the other project is damaged.
      const { discuss } = hub;
      Object.assign(hub, {
        discuss: (input: { type: string; projectId?: string }) =>
          input.type === "read" && input.projectId === other
            ? { ok: false, reason: "storage" }
            : discuss(input),
        mended: () => Object.assign(hub, { discuss }),
      });
    },
  });
  await goTo(page, "Inbox");
  await expect(rows(page)).toHaveCount(1, soon);
  const says = view(page).getByText("Hub can't read the messages of");
  await expect(says).toHaveText(
    "Hub can't read the messages of “Synth”, so questions from there may be missing here. Try again",
    soon,
  );
  await expect(says).toBeInViewport({ ratio: 1 });
  // Once they can be read there is nothing to say.
  (hub as unknown as { mended: () => void }).mended();
  await says.getByRole("button", { name: "Try again" }).click();
  await expect(says).toHaveCount(0, soon);
  await expect(rows(page)).toHaveCount(1);
  hub.close();
});
