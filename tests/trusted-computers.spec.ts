import { expect, type Page, test } from "@playwright/test";
import type { JoinedComputer } from "../packages/contracts/computers";
import type { ServerRequest, ServerState } from "../packages/contracts/joined";
import type { Removal, TrustedComputer } from "../packages/contracts/trusted";
import { openHub } from "./fixtures/hub-page";

/** Settings, Sync: which computers count here, and how one was removed (B106, S07, S08). */
const key = (letter: string) => `${letter.repeat(42)}A`;
const [desk, laptop, tower, attic] = [key("a"), key("b"), key("c"), key("d")];
const names: Record<string, string> = {
  [desk]: "Desk",
  [laptop]: "Laptop",
  [tower]: "Tower",
  [attic]: "Attic",
};
const mine = "7KQ2-MX4D-91TB";
const others = "4ZRT-88QH-0VNC";
const address = "https://hub.example.com";
const day = Date.parse("2027-01-04T12:00:00Z");
type Joined = Extract<ServerState["at"], { state: "joined" }>;

const of = (one: string, more: Partial<TrustedComputer> = {}): TrustedComputer => ({
  ...{ key: one, name: names[one] ?? "?", code: one === desk ? mine : others },
  ...{ counts: one === desk ? "here" : "counts", confirmedBy: one === desk ? [] : [desk] },
  ...{ removedBy: [], confirmedThis: true, leaves: [], ...more },
});
const unknown = (one: string, more: Partial<TrustedComputer> = {}) =>
  of(one, { counts: "unknown", confirmedBy: [], confirmedThis: false, ...more });
const removed = (one: string, by: string) =>
  of(one, { counts: "removed", removedBy: [by], removedAt: day });
/** The state with these computers beside this one. The server says the same of them. */
function joined(
  computers: TrustedComputer[],
  { gone = [], ...more }: Partial<Joined> & { gone?: string[] } = {},
): ServerState {
  const all = [of(desk), ...computers];
  const listed = all.map((one): JoinedComputer => {
    const out = one.counts === "removed" && { removed: day, removedBy: one.removedBy[0] ?? desk };
    return { key: one.key, name: one.name, joined: day, by: desk, ...out };
  });
  const alone = computers.length > 0 && !computers.some(({ counts }) => counts === "counts");
  return {
    ...{ secure: true },
    at: {
      ...{ state: "joined", address, name: "Desk", key: desk, asked: day, fresh: [] },
      ...{ agents: [], freshAgents: [], projects: [], computers: listed },
      trust: { code: mine, alone, computers: all, gone },
      ...more,
    },
  };
}
const out = (removal: Partial<Removal> = {}): ServerState => ({
  ...{ secure: true },
  at: {
    ...{ state: "removed", address, name: "Desk" },
    removal: { by: "Tower", at: day, signed: true, read: false, ...removal },
  },
});

type Answers = Partial<Record<ServerRequest["type"], (input: never) => ServerState>>;
/** Hub's window, with a desktop that answers each step as the test says. */
async function open(
  page: Page,
  state: ServerState,
  answers: Answers = {},
  size?: { width: number; height: number },
) {
  const hub = { state, sent: [] as ServerRequest[] };
  await openHub(page, {
    ...(size ? { size } : {}),
    also: {
      server: async (input) => {
        const cmd = input as ServerRequest;
        if (cmd.type !== "status" && cmd.type !== "check") hub.sent.push(cmd);
        const { stop: _, ...rest } = hub.state;
        hub.state = answers[cmd.type]?.(input as never) ?? rest;
        return hub.state;
      },
    },
  });
  return hub;
}
const settings = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const section = (page: Page) => settings(page).getByRole("region", { name: "Sync" });
const line = (page: Page) => page.locator(".may-be-old");
const row = (page: Page, name: string) =>
  section(page).getByRole("listitem").filter({ hasText: name });
const field = (page: Page) => section(page).getByLabel("The code of the other computer");
async function toSection(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await settings(page).getByRole("button", { name: "Sync", exact: true }).click();
}

test("a new computer asks for the code of another one first, and says that it needs its own there", async ({
  page,
}) => {
  const hub = await open(page, joined([unknown(laptop)]), {
    confirm: ({ code }: { code: string }) => {
      const now = joined([unknown(laptop)]);
      if (code === mine) return { ...now, stop: "ownCode" };
      return code === others
        ? joined([of(laptop, { confirmedThis: false })])
        : { ...now, stop: "noneHas" };
    },
  });
  await toSection(page);
  const first = section(page).getByRole("heading", { level: 4 }).first();
  await expect(first).toHaveText("Which other computer is yours?");
  await expect(first).toBeInViewport();
  await expect(row(page, "Laptop")).toContainText(
    "Not confirmed, so nothing done on one counts on the other.",
  );
  // The owner reads the other one's code there. Here it would only be the server's word.
  await expect(section(page)).not.toContainText(others);
  const confirm = section(page).getByRole("button", { name: "Confirm…" });
  await expect(confirm).toBeDisabled();
  const said = section(page)
    .locator("form", { has: page.getByLabel("The code of the other computer") })
    .getByRole("alert");
  await field(page).fill(mine);
  await confirm.click();
  await expect(said).toHaveText(
    "That's this computer's code. Enter the one you see on the other computer.",
  );
  await field(page).fill("0000-0000-0000");
  await field(page).press("Enter");
  await expect(said).toContainText("None of the computers that have joined has that code.");
  // It stands beside the field and nowhere else.
  await expect(section(page).getByText("None of the computers that have joined")).toHaveCount(1);
  await expect(field(page)).toHaveValue("0000-0000-0000");
  await field(page).fill(others);
  await field(page).press("Enter");
  await expect(row(page, "Laptop")).toContainText("Confirmed on this computer.");
  await expect(field(page)).toHaveCount(0);
  await expect(section(page).locator("p[role=status]")).toHaveText("“Laptop” is confirmed.");
  await expect(
    section(page).getByRole("heading", { name: "Sync between computers" }),
  ).toBeFocused();
  // Now it's the other one's turn, with this one's code.
  await expect(section(page).getByText(mine, { exact: true })).toBeVisible();
  await expect(
    section(page).getByRole("button", { name: "Copy this computer's code" }),
  ).toBeVisible();
  await expect(section(page)).toContainText("Enter it on “Laptop”, in Settings under Sync.");
  expect(hub.sent.map((cmd) => cmd.type)).toEqual(["confirm", "confirm", "confirm"]);
});

test("one more computer is confirmed under the list, and a no in the prompt keeps the code", async ({
  page,
}) => {
  const now = joined([of(laptop), unknown(tower)], { fresh: [tower] });
  let yes = false;
  await open(page, now, {
    confirm: () => (yes ? joined([of(laptop), of(tower)]) : now),
  });
  await toSection(page);
  await expect(section(page).getByText("Which other computer is yours?")).toHaveCount(0);
  await expect(section(page).getByRole("heading", { name: "Confirm a computer" })).toBeVisible();
  // It was me would sound as if that confirmed it.
  await expect(row(page, "Tower")).toContainText("New");
  await expect(row(page, "Tower").getByRole("button")).toHaveText(["Remove…"]);
  await field(page).fill(others);
  await field(page).press("Enter");
  await expect(section(page).getByRole("button", { name: "Confirm…" })).toBeEnabled();
  await expect(field(page)).toHaveValue(others);
  await expect(field(page)).toBeFocused();
  yes = true;
  await field(page).press("Enter");
  await expect(field(page)).toHaveCount(0);
  await expect(row(page, "Tower")).toContainText("Confirmed on this computer.");
  await expect(section(page)).toContainText("Your other computers have confirmed it.");
});

test("a computer that others depend on goes only once the owner said which are theirs", async ({
  page,
}) => {
  const leaves: TrustedComputer["leaves"] = [
    { key: tower, was: "confirmed" },
    { key: attic, was: "removed" },
  ];
  const before = joined([
    of(laptop, { leaves }),
    of(tower, { confirmedBy: [laptop] }),
    removed(attic, laptop),
  ]);
  let yes = false;
  const hub = await open(page, before, {
    remove: () => (yes ? joined([removed(laptop, desk), of(tower), unknown(attic)]) : before),
  });
  await toSection(page);
  await expect(row(page, "Tower").first()).toContainText("Confirmed on “Laptop”.");
  const remove = section(page).getByRole("button", { name: "Remove Laptop…" });
  await remove.click();
  // Nothing went out yet, and nothing is selected.
  expect(hub.sent).toEqual([]);
  const ask = section(page).getByRole("group", { name: "Which of these are yours too?" });
  await expect(ask.locator("legend")).toBeFocused();
  await expect(ask.getByRole("checkbox")).toHaveCount(2);
  await expect(ask.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(ask).toContainText("Only “Laptop” confirmed it.");
  await expect(ask).toContainText("Only “Laptop” removed it.");
  await section(page).getByRole("button", { name: "Cancel" }).click();
  await expect(ask).toHaveCount(0);
  await expect(remove).toBeFocused();
  await remove.press("Enter");
  await expect(ask.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await ask.getByRole("checkbox", { name: /Tower/ }).check();
  const go = section(page).getByRole("button", { name: "Remove Laptop…" });
  await go.click();
  // After a no in the native prompt the question is still there, as it was answered.
  await expect(go).toBeEnabled();
  await expect(ask.getByRole("checkbox", { name: /Tower/ })).toBeChecked();
  yes = true;
  await go.click();
  await expect(ask).toHaveCount(0);
  await expect(section(page).getByText("Removed (1)")).toBeVisible();
  const sent = { type: "remove", key: laptop, stays: [tower] };
  expect(hub.sent).toEqual([sent, sent]);
});

test("one that nobody depends on goes without a question of the page's own", async ({ page }) => {
  const hub = await open(page, joined([of(laptop), of(tower)]), {
    remove: () => joined([removed(laptop, desk), of(tower)]),
  });
  await toSection(page);
  await section(page).getByRole("button", { name: "Remove Laptop…" }).click();
  await section(page).getByText("Removed (1)").click();
  await expect(section(page).locator("details")).toContainText(
    "by this computer. What was done on it before that still counts.",
  );
  expect(hub.sent).toEqual([{ type: "remove", key: laptop }]);
});

test("two that removed each other, and one removed elsewhere, say what to do", async ({ page }) => {
  const now = [
    of(laptop, { counts: "disputed", removedBy: [tower] }),
    of(tower, { counts: "disputed", removedBy: [laptop] }),
    removed(attic, tower),
  ];
  const hub = await open(page, joined(now, { gone: [attic] }), { seen: () => joined(now) });
  await toSection(page);
  await expect(row(page, "Laptop").first()).toContainText(
    "It and “Tower” removed each other, so nothing new from either counts here. Remove the one that isn't yours.",
  );
  const note = section(page).getByText("“Attic” was removed on “Tower”.");
  await expect(note).toHaveText(
    "“Attic” was removed on “Tower”. If that wasn't you, remove “Tower”.",
  );
  await section(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(note).toHaveCount(0);
  await expect(
    section(page).getByRole("heading", { name: "Sync between computers" }),
  ).toBeFocused();
  expect(hub.sent).toEqual([{ type: "seen", keys: [attic] }]);
});

test("one that left by itself can still be removed where Hub asks about it (PH-174)", async ({
  page,
}) => {
  const left = { key: tower, name: "Tower", joined: day, by: desk, removed: day, removedBy: tower };
  const listed = [desk, laptop].map((one) => ({ key: one, name: names[one] ?? "", joined: day }));
  const computers = [...listed, left];
  const now = joined([of(laptop), unknown(tower, { unsettled: true })], { computers });
  let yes = false;
  const hub = await open(page, now, {
    remove: () => (yes ? joined([of(laptop), removed(tower, desk)], { computers }) : now),
  });
  await toSection(page);
  // The list is open, since that's where the note on every page leads.
  await expect(row(page, "Tower")).toContainText("remove it here too");
  const button = row(page, "Tower").getByRole("button", { name: "Remove Tower…" });
  await page.screenshot({ path: "test-results/trusted-left.png" });
  await button.click();
  await expect(button).toBeVisible();
  yes = true;
  await button.click();
  await expect(section(page).locator("p[role=status]")).toHaveText("“Tower” was removed.");
  await section(page).getByText("Removed (1)").click();
  await expect(row(page, "Tower")).toContainText("by this computer");
  await expect(row(page, "Tower").getByRole("button")).toHaveCount(0);
  expect(hub.sent).toEqual([1, 2].map(() => ({ type: "remove", key: tower })));
});

test("a computer that was removed says so on every page until the owner puts it away", async ({
  page,
}) => {
  let saves = false;
  const hub = await open(page, out(), {
    read: () => (saves ? out({ read: true }) : { ...out(), stop: "unsaved" }),
  });
  await expect(line(page)).toContainText(
    "“Tower” removed this computer from your server, so its projects no longer sync.",
  );
  await expect(line(page).getByRole("button", { name: "It was me" })).toHaveCount(0);
  await line(page).getByRole("button", { name: "Open Settings" }).click();
  await expect(section(page)).toContainText("If that wasn't you, remove “Tower” on another");
  await expect(section(page).getByRole("button", { name: "Start again" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  const dismiss = line(page).getByRole("button", { name: "Dismiss" });
  await dismiss.press("Enter");
  await expect(line(page)).toContainText("That didn't work. Try again.");
  await expect(dismiss).toBeFocused();
  saves = true;
  await dismiss.press("Enter");
  await expect(line(page)).toBeEmpty();
  expect(hub.sent).toEqual([{ type: "read" }, { type: "read" }]);
  // Settings goes on saying it.
  await toSection(page);
  await expect(section(page)).toContainText("“Tower” removed this computer from the server");
});

test("where only the server says that this computer was removed, the page says that", async ({
  page,
}) => {
  await open(page, out({ signed: false }));
  await expect(line(page)).toContainText("none of your computers confirms that");
  await toSection(page);
  await expect(section(page)).toContainText(
    "Check on another of your computers before you join again.",
  );
});

for (const size of [
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
])
  test(`it fits at ${size.width}, also with a long name`, async ({ page }) => {
    const long = "Acomputerwithanamethatgoesonforquiteawhileandhasnospacesinit";
    const leaves: TrustedComputer["leaves"] = [{ key: tower, was: "confirmed" }];
    const all = [
      of(laptop, { name: long, leaves, confirmedThis: false }),
      of(tower, { confirmedBy: [laptop], name: `${long.slice(0, 50)}2` }),
      unknown(attic),
    ];
    await open(page, joined(all, { gone: [attic], fresh: [attic] }), {}, size);
    await toSection(page);
    await section(page)
      .getByRole("button", { name: `Remove ${long}…` })
      .click();
    await expect(section(page).getByRole("group")).toBeVisible();
    const wide = await settings(page).evaluate((of) => of.scrollWidth - of.clientWidth);
    expect(wide).toBeLessThanOrEqual(1);
    const outside = await section(page).evaluate((of) => {
      const { right } = of.getBoundingClientRect();
      return [...of.querySelectorAll("p, button, input, li, small, form")]
        .filter((one) => one.getBoundingClientRect().right > right + 1)
        .map((one) => one.textContent);
    });
    expect(outside).toEqual([]);
  });
