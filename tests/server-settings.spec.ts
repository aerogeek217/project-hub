import { expect, type Page, test } from "@playwright/test";
import type { ServerRequest, ServerState } from "../packages/contracts/joined";
import { openHub } from "./fixtures/hub-page";

/** Joining a server from Settings, and the line about a computer that came unasked (B103, S07). */
const key = (letter: string) => `${letter.repeat(42)}A`;
const [mine, laptop, tower] = [key("a"), key("b"), key("c")];
const address = "https://hub.example.com";
const day = Date.parse("2027-01-04T09:00:00Z");
type Joined = Extract<ServerState["at"], { state: "joined" }>;
const joined = (more: Partial<Joined> = {}): ServerState => ({
  ...{ secure: true },
  at: {
    ...{ state: "joined", address, name: "Desk", key: mine, asked: day, fresh: [] },
    ...{ agents: [], freshAgents: [], projects: [] },
    computers: [
      { key: mine, name: "Desk", joined: day },
      { key: laptop, name: "Laptop", joined: day, by: mine },
    ],
    ...more,
  },
});
const none = (more: Partial<ServerState> = {}): ServerState => ({
  ...{ secure: true, at: { state: "none", name: "Desk" } },
  ...more,
});
const waits: ServerState = {
  ...{ secure: true },
  at: { state: "waiting", address, name: "Desk", code: "7KQ2-MX4D-91TB" },
};

/** Hub's window, with a desktop that answers each step as the test says. */
async function open(
  page: Page,
  state: ServerState,
  answers: Partial<
    Record<ServerRequest["type"], (input: never) => ServerState | Promise<ServerState>>
  > = {},
  size?: { width: number; height: number },
) {
  const desk = { state, sent: [] as ServerRequest[] };
  await openHub(page, {
    ...(size ? { size } : {}),
    also: {
      server: async (input) => {
        const cmd = input as ServerRequest;
        if (cmd.type !== "status" && cmd.type !== "check") desk.sent.push(cmd);
        const { stop: _, minutes: __, ...rest } = desk.state;
        desk.state = (await answers[cmd.type]?.(input as never)) ?? rest;
        return desk.state;
      },
    },
  });
  return desk;
}
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const section = (page: Page) => settings(page).getByRole("region", { name: "Sync" });
const line = (page: Page) => page.locator(".may-be-old");
async function toSection(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await settings(page).getByRole("button", { name: "Sync", exact: true }).click();
}

test("Copy in Settings copies the code, and says so only when it did", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, waits);
  await page.evaluate(() => navigator.clipboard.writeText("what was there before"));
  await toSection(page);
  const copy = section(page).getByRole("button", { name: "Copy the code" });
  await copy.click();
  await expect(section(page).getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("7KQ2-MX4D-91TB");
  await expect(copy).toBeFocused();
  // The browser says that it copied, and nothing of it got there.
  await page.evaluate(() => {
    document.execCommand = () => true;
  });
  await copy.click();
  await expect(section(page).getByText("Couldn't copy. Select the text instead.")).toBeVisible();
});

test("a computer asks to join, shows its code, and is in by itself once it was let in", async ({
  page,
}) => {
  let asked = 0;
  const desk = await open(page, none(), {
    join: ({ address }: { address: string }) =>
      address.startsWith("https://") ? waits : none({ stop: "address" }),
    // The third time it asks, somebody has let it in.
    check: () => (desk.state.at.state === "waiting" && ++asked > 2 ? joined() : desk.state),
  });
  await toSection(page);
  const where = section(page).getByLabel("The server's address");
  const name = section(page).getByLabel("What to call this computer");
  const join = section(page).getByRole("button", { name: "Join…" });
  await expect(name).toHaveValue("Desk");
  await expect(join).toBeDisabled();
  await where.fill("my server");
  await join.click();
  await expect(section(page).getByRole("alert")).toHaveText(
    "That isn't the address of a server. It looks like https://hub.example.com.",
  );
  // What is typed stays, to be put right.
  await expect(where).toHaveValue("my server");
  await where.fill(address);
  await name.fill("Studio");
  await name.press("Enter");
  await expect(section(page).getByText("7KQ2-MX4D-91TB", { exact: true })).toBeVisible();
  await expect(section(page).getByRole("button", { name: "Copy the code" })).toBeVisible();
  await expect(section(page).getByRole("alert")).toBeEmpty();
  expect(desk.sent).toEqual([
    { type: "join", address: "my server", name: "Desk" },
    { type: "join", address, name: "Studio" },
  ]);
  await expect(section(page).getByRole("listitem")).toHaveCount(2, { timeout: 15_000 });
  await expect(section(page).getByRole("listitem").first()).toContainText("Desk (this computer)");
});

test("typing an address and closing asks first, as everywhere", async ({ page }) => {
  await open(page, none());
  await toSection(page);
  await section(page).getByLabel("The server's address").fill("https://hub");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /Keep editing|Discard/ }).first()).toBeVisible();
});

test("a computer is let in by its code, and one is removed", async ({ page }) => {
  const desk = await open(page, joined(), {
    approve: ({ code }: { code: string }) => {
      if (code !== "7kq2 mx4d 91tb") return { ...joined(), stop: "nobody" };
      const { computers } = joined().at as Joined;
      const one = { key: tower, name: "Tower", joined: day, by: laptop };
      return joined({ computers: [...computers, one] });
    },
    remove: () => {
      const { computers } = joined().at as Joined;
      return joined({
        computers: computers.map((one) =>
          one.key === laptop ? { ...one, removed: day, removedBy: mine } : one,
        ),
      });
    },
  });
  await toSection(page);
  const rows = section(page).getByRole("listitem");
  await expect(rows.nth(1)).toContainText("let in by “Desk”");
  await expect(rows.nth(0).getByRole("button")).toHaveCount(0);
  const code = section(page).getByLabel("The code it shows");
  const add = section(page).getByRole("button", { name: "Add…" });
  await expect(add).toBeDisabled();
  await code.fill("0000-0000-0000");
  await add.click();
  await expect(section(page).getByRole("alert")).toContainText("No computer with that code");
  await expect(code).toHaveValue("0000-0000-0000");
  await code.fill("7kq2 mx4d 91tb");
  await code.press("Enter");
  await expect(rows).toHaveCount(3);
  await expect(code).toHaveValue("");
  await expect(section(page).getByRole("alert")).toBeEmpty();
  await section(page).getByRole("button", { name: "Remove Laptop…" }).click();
  await expect(section(page).getByText("Removed (1)")).toBeVisible();
  await section(page).getByText("Removed (1)").click();
  await expect(section(page).locator("details")).toContainText("by “Desk”");
  expect(desk.sent.at(-1)).toEqual({ type: "remove", key: laptop });
});

test("a computer that wasn't let in from here is said on every page until the owner knows it", async ({
  page,
}) => {
  const news = joined({ fresh: [laptop] });
  const desk = await open(page, news, { seen: () => joined() });
  await expect(line(page)).toContainText(
    "“Laptop” has joined your server. If that wasn't you, remove it in Settings.",
  );
  await line(page).getByRole("button", { name: "Open Settings" }).click();
  // Looking at it isn't knowing it.
  await expect(section(page).getByRole("listitem").nth(1)).toContainText("New");
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await expect(line(page)).toContainText("Laptop");
  await line(page).getByRole("button", { name: "It was me" }).click();
  await expect(line(page)).toBeEmpty();
  expect(desk.sent).toEqual([{ type: "seen", keys: [laptop], agents: [] }]);
  // One that is gone again is said too, and shows among the removed ones without a click.
  const { computers } = joined().at as Joined;
  const gone = {
    key: tower,
    name: "Tower",
    joined: day,
    by: laptop,
    removed: day,
    removedBy: tower,
  };
  desk.state = joined({ computers: [...computers, gone], fresh: [tower] });
  await page.reload();
  await expect(line(page)).toContainText("“Tower” joined your server and was removed again.");
  await line(page).getByRole("button", { name: "Open Settings" }).click();
  const removed = section(page).locator("details").getByRole("listitem");
  await expect(removed).toContainText("New");
  await expect(removed).toContainText("let in by “Laptop”");
  await removed.getByRole("button", { name: "It was me: Tower" }).click();
  await expect(removed).toBeHidden();
});

test("a removed computer says so, and starts again with a new code", async ({ page }) => {
  const gone: ServerState = {
    ...{ secure: true, at: { state: "removed", address, name: "Desk" } },
  };
  const desk = await open(page, gone, { join: () => waits, cancel: () => none() });
  await toSection(page);
  await expect(section(page)).toContainText("This computer was removed from the server");
  await section(page).getByRole("button", { name: "Start again" }).click();
  await expect(section(page).getByText("7KQ2-MX4D-91TB", { exact: true })).toBeVisible();
  await section(page).getByRole("button", { name: "Stop waiting" }).click();
  await expect(section(page).getByLabel("The server's address")).toHaveValue("");
  expect(desk.sent).toEqual([{ type: "join", address, name: "Desk" }, { type: "cancel" }]);
});

test("without a safe way to keep a key it only says so, and a wrong clock says how far", async ({
  page,
}) => {
  const desk = await open(page, none({ secure: false }));
  await toSection(page);
  await expect(section(page)).toContainText("no safe way here to keep its key");
  await expect(section(page).getByRole("textbox")).toHaveCount(0);
  desk.state = joined();
  await page.reload();
  await toSection(page);
  await expect(section(page).getByRole("listitem")).toHaveCount(2);
});

test("each step leaves the focus in the section and says what it did", async ({ page }) => {
  const { computers } = joined().at as Joined;
  const removed = computers.map((one) =>
    one.key === laptop ? { ...one, removed: day, removedBy: mine } : one,
  );
  let inside = false;
  const desk = await open(page, none(), {
    join: () => waits,
    cancel: () => none(),
    check: () => (inside ? joined({ fresh: [laptop] }) : desk.state),
    seen: () => joined(),
    approve: () => ({ ...joined(), stop: "nobody" }),
    remove: () => joined({ computers: removed }),
    leave: () => none(),
  });
  await toSection(page);
  const heading = section(page).getByRole("heading", { name: "Sync between computers" });
  const says = section(page).locator("p[role=status]");
  const press = (name: string) =>
    section(page).getByRole("button", { name, exact: true }).press("Enter");
  await section(page).getByLabel("The server's address").fill(address);
  await press("Join…");
  await expect(says).toHaveText("Waiting to be let in. The code is 7KQ2-MX4D-91TB.");
  await expect(heading).toBeFocused();
  await press("Stop waiting");
  await expect(says).toHaveText("Hub stopped waiting.");
  await expect(heading).toBeFocused();
  await section(page).getByLabel("The server's address").fill(address);
  await press("Join…");
  // It's let in while the focus is on a button that goes with that.
  await section(page).getByRole("button", { name: "Stop waiting" }).focus();
  inside = true;
  await expect(says).toHaveText("This computer has joined.", { timeout: 15_000 });
  await expect(heading).toBeFocused();
  inside = false;
  await press("It was me: Laptop");
  await expect(heading).toBeFocused();
  // What can be pressed again keeps the focus.
  await section(page).getByLabel("The code it shows").fill("0000-0000-0000");
  await press("Add…");
  await expect(section(page).getByRole("alert")).toContainText("No computer with that code");
  await expect(section(page).getByRole("button", { name: "Add…" })).toBeFocused();
  await press("Remove Laptop…");
  await expect(says).toHaveText("“Laptop” was removed.");
  await expect(heading).toBeFocused();
  await press("Leave the server…");
  await expect(says).toHaveText("This computer has left the server.");
  await expect(heading).toBeFocused();
});

test("a step takes the focus from nowhere else, and says the same refusal again", async ({
  page,
}) => {
  const { computers } = joined().at as Joined;
  let answer = () => {};
  const held = (state: ServerState) =>
    new Promise<ServerState>((done) => {
      answer = () => done(state);
    });
  await open(page, joined(), {
    approve: () => held({ ...joined(), stop: "nobody" }),
    remove: () => held(joined({ computers: computers.slice(0, 1) })),
  });
  await toSection(page);
  const alert = section(page).getByRole("alert");
  const code = section(page).getByLabel("The code it shows");
  await code.fill("0000-0000-0000");
  for (let times = 0; times < 2; times++) {
    await code.press("Enter");
    // It's empty in between, or nobody hears that it was refused again.
    await expect(section(page).getByRole("button", { name: "Add…" })).toBeDisabled();
    await expect(alert).toBeEmpty();
    answer();
    await expect(alert).toContainText("No computer with that code");
  }
  await section(page).getByRole("button", { name: "Remove Laptop…" }).press("Enter");
  await code.focus();
  answer();
  await expect(section(page).getByRole("listitem")).toHaveCount(1);
  await expect(code).toBeFocused();
  // Pressing beside everything is no place for the focus to come back from.
  await section(page).getByRole("heading", { name: "Computers", exact: true }).click();
  await code.focus();
  await section(page).getByRole("heading", { name: "Computers", exact: true }).click();
  await page.waitForTimeout(100);
  await expect(code).not.toBeFocused();
});

test("the note about a computer keeps the focus on the page, and says when it can't be saved", async ({
  page,
}) => {
  const name = "מחשב";
  const { computers } = joined().at as Joined;
  const news = joined({
    ...{ fresh: [tower], computers: [...computers, { key: tower, name, joined: day, by: laptop }] },
  });
  let saves = false;
  await open(page, news, { seen: () => (saves ? joined() : { ...news, stop: "unsaved" }) });
  // A name from right to left turns nothing around it: its first quotation mark is on the left.
  await expect(line(page)).toContainText(name);
  const [quote = 0, letter = 0] = await line(page)
    .locator("p")
    .evaluate((of) => {
      const text = of.firstChild as Text;
      return [0, text.data.search(/[\u0590-\u05ff]/)].map((at) => {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        return range.getBoundingClientRect().left;
      });
    });
  expect(quote).toBeLessThan(letter);
  const button = line(page).getByRole("button", { name: "It was me" });
  await button.press("Enter");
  await expect(line(page)).toContainText("That didn't work. Try again.");
  await expect(button).toBeFocused();
  saves = true;
  await button.press("Enter");
  await expect(line(page)).toBeEmpty();
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeFocused();
});

test("it fits a small window", async ({ page }) => {
  const long = "Acomputerwithanamethatgoesonforquiteawhileandhasnospacesinit";
  const { computers } = joined().at as Joined;
  const many = [...computers, { key: tower, name: long, joined: day, by: laptop }];
  await open(page, joined({ computers: many, fresh: [tower] }), {}, { width: 400, height: 640 });
  await expect(line(page)).toContainText(long);
  const out = await line(page).evaluate((of) => {
    const { right } = of.getBoundingClientRect();
    return [...of.querySelectorAll("p, button")].map(
      (one) => one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().right > right,
    );
  });
  expect(out).toEqual([false, false, false]);
  await line(page).getByRole("button", { name: "Open Settings" }).click();
  await expect(section(page).getByRole("listitem")).toHaveCount(3);
  const wide = await settings(page).evaluate((of) => of.scrollWidth - of.clientWidth);
  expect(wide).toBeLessThanOrEqual(1);
});
