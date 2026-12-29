import { expect, type Page, test } from "@playwright/test";
import type { PublishingRequest, PublishingState } from "../packages/contracts/publishing";
import { openHub } from "./fixtures/hub-page";
import { openProject, ready, settingsButton } from "./fixtures/nav";

/* Publishing a project (PH-113): the fold in its Details and the key in Settings. The desktop is made
   up, and so is the site. */

const domain = "made-up.example";
const path = "/work/boat/dist";
const at = "2026-12-21T12:00:00.000Z";
type Online = NonNullable<PublishingState["online"]>;
const online: Online = {
  ...{ name: "radio", title: "Radio", at, by: "Owner", digest: null, shared: "none" },
};
/** A made-up desktop that remembers what it was asked. `next` is what it says to the next call. */
function desktop(state: PublishingState) {
  const d = {
    state,
    asked: [] as PublishingRequest[],
    next: {} as Partial<Record<PublishingRequest["type"], Partial<PublishingState>>>,
    publishing: async (input: unknown) => {
      const cmd = input as PublishingRequest;
      d.asked.push(cmd);
      const { stopped: _stopped, about: _about, ...before } = d.state;
      d.state = { ...before, ...d.next[cmd.type] };
      return d.state;
    },
  };
  return d;
}
const place = { domain, name: "radio", kind: "folder", path } as const;
const fold = (page: Page) => page.locator('details[data-fold="Publishing"]');
async function details(page: Page, d: ReturnType<typeof desktop>, width = 1280) {
  await openHub(page, { also: { publishing: d.publishing }, size: { width, height: 900 } });
  await ready(page);
  await openProject(page, "Radio");
  await fold(page).locator("summary").click();
  return fold(page);
}

test("from no key to published, one step after the other", async ({ page }) => {
  const d = desktop({ secure: true, domain: null });
  const box = await details(page, d);
  await expect(box.locator("summary")).toContainText("not set up");
  await expect(box).toContainText("Put this project on your own website");
  // Nothing is asked of a site before there is one.
  expect(d.asked.every(({ type }) => type === "status")).toBe(true);

  d.next.saveKey = { stopped: "noclip" };
  await box.getByRole("button", { name: "Paste key" }).click();
  await expect(box.getByRole("status")).toContainText("There's no publishing key on the clipboard");
  d.next.saveKey = { domain };
  await box.getByRole("button", { name: "Paste key" }).click();

  const name = box.getByLabel("Address", { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("radio");
  await expect(box).toContainText(`${domain}/projects/`);
  await name.fill("My Radio");
  await box.getByRole("button", { name: "Choose folder…" }).click();
  await expect(box.getByRole("alert")).toContainText("lowercase letters");
  await expect(name).toBeFocused();
  expect(d.asked.some(({ type }) => type === "choose")).toBe(false);
  await name.fill("radio");
  d.next.choose = { place, online: null };
  await box.getByRole("button", { name: "Choose folder…" }).click();
  expect(d.asked.find(({ type }) => type === "choose")).toMatchObject({
    kind: "folder",
    name: "radio",
  });
  await expect(box).toContainText(`${domain}/projects/radio`);
  await expect(box).toContainText("Not published yet.");
  await expect(box).toContainText(path);

  d.next.publish = { sending: { sent: 1024 * 1024, total: 4 * 1024 * 1024 } };
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(box.getByRole("status")).toContainText("Uploading 1.0 of 4.0 MB");
  await expect(box.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  const { sending: _sending, ...done } = d.state;
  d.state = { ...done, online, changed: false };
  await expect(box).toContainText("by you. Nothing has changed since. It has no link yet");
  await expect(box.locator("summary")).toContainText("published");
  await expect(box.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(box).toContainText(`https://admin.${domain}/`);
});

test("it asks the site when it opens, and says what changed and what went wrong", async ({
  page,
}) => {
  const d = desktop({ secure: true, domain, place });
  d.next.look = { online: { ...online, by: "Scout", shared: "on" }, changed: true };
  const box = await details(page, d);
  await expect(box).toContainText(
    "by Scout. Your files have changed since. Anyone with the link can open it.",
  );
  d.next.publish = { stopped: "large", about: "clip.mp4" };
  await box.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(box.getByText(/^That's too large\..*\(clip\.mp4\)$/)).toHaveRole("status");
  // The words that only some need stand behind a button, for the keyboard too.
  await box.getByRole("button", { name: "About links" }).focus();
  await expect(page.getByRole("tooltip").filter({ visible: true })).toContainText("keeps the link");
  await box.getByRole("button", { name: "Change what is published…" }).click();
  await box.getByRole("button", { name: "Cancel" }).click();
  await expect(box).toContainText(`${domain}/projects/radio`);
});

test("the key in Settings is replaced and removed, on a narrow window too", async ({ page }) => {
  const d = desktop({ secure: true, domain });
  await openHub(page, { also: { publishing: d.publishing }, size: { width: 390, height: 780 } });
  await ready(page);
  await settingsButton(page).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Publishing", exact: true }).click();
  const part = dialog.getByRole("region", { name: "Publishing" });
  await expect(part).toContainText(`Hub can publish to ${domain} from this computer.`);
  await part.getByRole("button", { name: "Replace key" }).click();
  await expect(part.getByRole("button", { name: "Paste key" })).toBeVisible();
  expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  d.next.removeKey = { domain: null };
  await part.getByRole("button", { name: "Remove key" }).click();
  await expect(part).toContainText("With a key, Hub can put your projects on your own website");
});
