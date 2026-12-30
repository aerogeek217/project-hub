import { expect, type Page, test } from "@playwright/test";
import type { BackupFolder, BackupReply, BackupRequest } from "../packages/contracts/backups";
import { openHub } from "./fixtures/hub-page";
import { ready } from "./fixtures/nav";

/** The Backup part of Settings, with made-up folders (B227, PH-158). */
const usual: BackupFolder = {
  id: "aaaaaaaaaaaaaaaa",
  folder: "C:\\Users\\sam\\AppData\\Roaming\\Project Hub\\catalog.sqlite.backups",
  ...{ usual: true, away: false, backups: 12, missing: 0, bytes: 3.4 * 1024 ** 3 },
};
const disk: BackupFolder = {
  id: "bbbbbbbbbbbbbbbb",
  folder: "D:\\Safe\\Project Hub backups",
  ...{ usual: false, away: false, backups: 0, missing: 0, bytes: 0 },
};
/** Settings on its Backup part, and what the desktop was asked. */
async function open(page: Page, answer: (input: BackupRequest) => BackupReply) {
  const asked: BackupRequest[] = [];
  const hub = await openHub(page, {
    also: {
      backups(input: unknown) {
        asked.push(input as BackupRequest);
        return answer(input as BackupRequest);
      },
    },
    before: (hub) => {
      hub.grants = [];
      hub.issue("Filter sweep");
    },
  });
  await ready(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("button", { name: "Backup", exact: true }).click();
  const press = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  return { hub, dialog, press, asked: () => asked.filter((one) => one.do !== "look") };
}
const shot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/backup-folder-${name}.png` });

test("Settings shows where the backups are, and another folder can be chosen", async ({ page }) => {
  const last = Date.now() - 2 * 60 * 60_000;
  let folders: BackupReply["folders"] = [{ ...usual, last }];
  const { hub, dialog, press, asked } = await open(page, (input) => {
    if (input.do === "save") return { folders, saved: true };
    if (input.do === "choose") folders = [disk, { ...usual, last, missing: 12 }];
    if (input.do === "copy") {
      folders = [
        { ...disk, backups: 12, bytes: usual.bytes, last },
        { ...usual, last },
      ];
      return { folders, copied: 12 };
    }
    return { folders };
  });
  await expect(dialog).toContainText(usual.folder);
  await expect(dialog).toContainText("12 backups, 3.4 GB. The last one was made 2 h ago.");
  await expect(dialog.getByRole("button", { name: "Use the usual folder" })).toHaveCount(0);
  await shot(page, "usual");
  await press("Back up now");
  await expect(dialog.getByRole("status").first()).toHaveText("The backup is saved.");
  await press("Open folder");
  await press("Change folder…");
  await expect(dialog).toContainText(disk.folder);
  await expect(dialog).toContainText("No backups here yet.");
  await expect(dialog.getByRole("heading", { name: "Older backups" })).toBeVisible();
  await shot(page, "chosen");
  await press("Copy to the new folder");
  await expect(dialog.getByRole("status").first()).toHaveText("Hub copied 12 backups.");
  await expect(dialog).toContainText("These are in the new folder too.");
  await expect(dialog.getByRole("button", { name: "Copy to the new folder" })).toHaveCount(0);
  // The window never names a path.
  expect(asked()).toEqual([
    { do: "save" },
    { do: "open", id: usual.id },
    { do: "choose" },
    { do: "copy", id: usual.id },
  ]);
  hub.close();
});

test("it says when the folder is away, and asks before one that is uploaded", async ({ page }) => {
  const last = Date.now() - 60_000;
  const away: BackupFolder = { ...disk, away: true };
  let reply: BackupReply = { folders: [away, { ...usual, last, missing: 12 }] };
  const drive = "C:\\Users\\sam\\OneDrive\\Hub";
  const { hub, dialog, press, asked } = await open(page, (input) => {
    if (input.do === "save") return { ...reply, saved: true, elsewhere: true };
    if (input.do === "choose") reply = { ...reply, asks: { folder: drive, service: "OneDrive" } };
    if (input.do === "use") reply = { folders: [{ ...disk, folder: drive }] };
    return reply;
  });
  await expect(dialog).toContainText(
    "Hub can't find this folder right now. Until it's back, backups go to the usual folder.",
  );
  // There is nowhere to copy them to now.
  await expect(dialog.getByRole("button", { name: "Copy to the new folder" })).toHaveCount(0);
  await press("Back up now");
  await expect(dialog.getByRole("status").first()).toHaveText(
    "The backup is saved in the usual folder.",
  );
  await press("Change folder…");
  await expect(dialog.getByRole("alert")).toContainText(
    `OneDrive uploads everything in ${drive}, and backups aren't encrypted. Use this folder anyway?`,
  );
  await shot(page, "asks");
  await press("Use it anyway");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog).toContainText(drive);
  expect(asked().map((one) => one.do)).toEqual(["save", "choose", "use"]);
  // At the size of a phone nothing runs out at the side.
  await page.setViewportSize({ width: 390, height: 844 });
  const wide = await dialog.evaluate((d) => d.scrollWidth - d.clientWidth);
  expect(wide).toBeLessThanOrEqual(0);
  hub.close();
});

test("it says what couldn't be copied, and that the last one is in the usual folder", async ({
  page,
}) => {
  const last = Date.now() - 60_000;
  const reply: BackupReply = {
    folders: [disk, { ...usual, last, missing: 12 }],
    elsewhere: true,
  };
  let left = 1;
  const { hub, dialog, press } = await open(page, (input) => {
    if (input.do === "copy") return { ...reply, copied: 11, left: left++ };
    if (input.do === "usual") return { folders: [{ ...usual, last }], forgot: true };
    return reply;
  });
  await expect(dialog).toContainText(
    "Hub couldn't save the last backup in this folder, so it's in the usual one.",
  );
  const status = dialog.getByRole("status").first();
  await press("Copy to the new folder");
  await expect(status).toHaveText(
    "Hub copied 11 backups. It couldn't copy 1 more, probably because that one is damaged.",
  );
  await press("Copy to the new folder");
  await expect(status).toHaveText(
    "Hub copied 11 backups. It couldn't copy 2 more, probably because those are damaged.",
  );
  await press("Use the usual folder");
  await expect(dialog).toContainText(
    "Hub can't read which folder you chose for backups, so they go to this one. If you had another one, choose it again.",
  );
  await expect(dialog).not.toContainText("Hub couldn't save the last backup");
  // That line goes once they say that the usual one is right.
  await expect(dialog.getByRole("button", { name: "Use the usual folder" })).toBeVisible();
  hub.close();
});
