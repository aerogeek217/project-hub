import { expect, type Page, test } from "@playwright/test";
import type { ServerState } from "../packages/contracts/joined";
import { openHub } from "./fixtures/hub-page";
import { fold, goTo, issue, issueRow } from "./fixtures/nav";

/** The checkbox that keeps an issue from agents in the cloud (B191, PH-123, ADR 0097). */
type Hub = Awaited<ReturnType<typeof openHub>>;
const day = Date.parse("2027-01-04T09:00:00Z");
const key = `${"a".repeat(42)}A`;
const joined: ServerState = {
  ...{ shown: true, secure: true },
  at: {
    ...{ state: "joined", address: "https://hub.example.com", name: "Desk", key, asked: day },
    ...{ fresh: [], agents: [], freshAgents: [], projects: [] },
    computers: [{ key, name: "Desk", joined: day }],
  },
};
const none: ServerState = { shown: true, secure: true, at: { state: "none", name: "Desk" } };
const box = (page: Page) =>
  issue(page).getByRole("checkbox", { name: "Only for agents on my computer", exact: true });
const open = async (page: Page, title: string) => {
  await goTo(page, "Issues");
  await issueRow(page, title).click();
  await expect(issue(page).getByRole("heading", { name: title })).toBeVisible();
  await fold(page, "Assignment");
};
/** An agent that coordinates on the computer changes one field of an issue. */
const groom = (hub: Hub, id: string, change: object) => {
  const [p] = hub.list().projects;
  const action = { type: "groom", id, change, note: "It needs a real synth" };
  const input = { projectId: p?.id, requestId: crypto.randomUUID(), action };
  expect(hub.work({ ...input, expectedRevision: p?.revision }, "Lead")).toMatchObject({ ok: true });
};
const marked = { field: "computerOnly", from: false, to: true };

for (const width of [1280, 580])
  test(`the owner keeps an issue for the computer and lets it go again, at ${width}`, async ({
    page,
  }) => {
    let id = "";
    const hub = await openHub(page, {
      size: { width, height: 900 },
      also: { server: () => joined },
      before: (hub) => {
        id = hub.issue("Tune it by ear");
        hub.issue("Write the manual");
      },
    });
    await open(page, "Tune it by ear");
    await expect(box(page)).not.toBeChecked();
    await expect(box(page)).toHaveAccessibleDescription(
      "Then agents in the cloud aren't offered this and can't start on it.",
    );
    await box(page).click();
    await expect(box(page)).toHaveAccessibleDescription(
      "Agents in the cloud aren't offered this and can't start on it.",
    );
    await expect.poll(() => hub.item(id)?.computerOnly).toBe(true);
    // The form changes other fields and leaves this one.
    await issue(page).getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Title", { exact: true }).fill("Tune it by hand");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => hub.item(id)?.title).toBe("Tune it by hand");
    expect(hub.item(id)?.computerOnly).toBe(true);
    await fold(page, "Assignment");
    await expect(box(page)).toBeChecked();
    await box(page).click();
    await expect.poll(() => hub.item(id)?.computerOnly).toBeUndefined();
    await expect(box(page)).not.toBeChecked();
  });

test("without agents in the cloud it only shows where it's set, and says what it goes with", async ({
  page,
}) => {
  const ids: string[] = [];
  const hub = await openHub(page, {
    also: { server: () => none },
    before: (hub) => {
      ids.push(hub.issue("Tune it by ear"), hub.issue("Write the manual"));
      const [parent = ""] = ids;
      ids.push(hub.issue("Low notes", undefined, { kind: "Subtask", parent }));
    },
  });
  const [parent = "", other = ""] = ids;
  await open(page, "Tune it by ear");
  await expect(issue(page).getByRole("checkbox", { name: "Require my review" })).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  // An agent sets it while the owner looks at it, and in the form they opened before.
  await issue(page).getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("Tune it by hand");
  groom(hub, parent, marked);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => hub.item(parent)?.title).toBe("Tune it by hand");
  expect(hub.item(parent)?.computerOnly).toBe(true);
  await fold(page, "Assignment");
  await expect(box(page)).toBeChecked();
  await expect(box(page)).toBeEnabled();
  // What is under it goes with it, and has no say of its own.
  await open(page, "Low notes");
  await expect(box(page)).toBeChecked();
  await expect(box(page)).toBeDisabled();
  await expect(box(page)).toHaveAccessibleDescription(
    "This goes with RA-1, which is only for agents on your computer.",
  );
  expect(hub.item(other)?.computerOnly).toBeUndefined();
});

test("it can't be changed while someone is working on it", async ({ page }) => {
  let id = "";
  const hub = await openHub(page, {
    also: { server: () => joined },
    before: (hub) => {
      hub.grants = [{ name: "Builder" }];
      id = hub.issue("Tune it by ear");
      const expectedRevision = hub.list().projects[0]?.revision;
      hub.agent("Builder", "claim", { id, expectedRevision });
    },
  });
  await open(page, "Tune it by ear");
  await expect(box(page)).toBeDisabled();
  await expect(box(page)).toHaveAccessibleDescription(
    "Someone is working on this now. You can change this once they're done.",
  );
  const expectedRevision = hub.list().projects[0]?.revision;
  hub.agent("Builder", "release", { id, expectedRevision, note: "Later" });
  await expect(box(page)).toBeEnabled();
  await box(page).click();
  await expect.poll(() => hub.item(id)?.computerOnly).toBe(true);
});
