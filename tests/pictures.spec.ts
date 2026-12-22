import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { Project } from "../packages/contracts";
import type { KeepProblem, PictureProblem, ShownPicture } from "../packages/contracts/pictures";
import type { PullsResult } from "../packages/contracts/pulls";
import type { WorkInput } from "../packages/contracts/work";

/* An agent's pictures beside its questions and checks (B61): the demo's two, or a stubbed desktop
   that answers as a test says. Synthetic projects, and pictures drawn in the page. */
const at = new Date(2026, 11, 22, 12);
const header = (page: Page) => page.getByRole("banner");
const home = (page: Page) => header(page).getByRole("link", { name: /^Now/ });
const view = (page: Page) => page.locator("main > .page");
const needs = (page: Page) => page.getByRole("list", { name: "Needs you" });
const inbox = (page: Page) => page.getByRole("region", { name: "Requests" });
const details = (page: Page) => inbox(page).getByRole("complementary", { name: "Details" });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
/** The box around an agent's pictures, which names the agent. */
const pictures = (scope: Locator) => scope.getByRole("region", { name: "Pictures from Builder" });
/** A small picture's button, by all it says to someone who can't see it. */
const small = (page: Page, name: string) =>
  pictures(details(page)).getByRole("button", { name, exact: true });
const frames = (page: Page) => pictures(details(page)).locator(".picture");
const large = (page: Page) => page.getByRole("dialog");
const shown = (page: Page, name: string) => large(page).getByRole("img", { name, exact: true });
const press = (scope: Locator, name: string) =>
  scope.getByRole("button", { name, exact: true }).click();
/** The page never scrolls sideways. */
const fits = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
/** Nothing an agent sent can be a link, a frame or an element that fetches. */
const inert = async (scope: Locator) =>
  expect(await scope.locator("a, img, iframe, [href], [src]").count()).toBe(0);
const shot = (page: Page, name: string, fullPage = true) =>
  page.screenshot({ path: `test-results/pictures-${name}.png`, fullPage });
/** Whatever the page asks for outside this test. */
function outside(page: Page) {
  const asked: string[] = [];
  page.on("request", (r) => {
    if (/^(https?|wss?):/.test(r.url()) && !r.url().includes("//127.0.0.1:3000"))
      asked.push(r.url());
  });
  return asked;
}

/** What an agent says of a picture. */
type Named = { name: string; side?: "before" | "after"; pair?: string };
const pair = (label?: string, n = 1): Named[] =>
  (["before", "after"] as const).map((side) => ({
    name: `SY-1-${n}-${side}.png`,
    side,
    ...(label ? { pair: label } : {}),
  }));
const digest = (n: number) => n.toString(16).padStart(64, "0");
/** As Hub records it. A picture's digest is its place in the list, from 1. */
const recorded = (named: Named[]) =>
  named.map((one, i) => ({ folder: "SY", digest: digest(i + 1), ...one }));

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/requests")>(
    fileURLToPath(new URL("./fixtures/requests.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.RequestDesk(at);
}
const verify = {
  changed: "The settings page has one column, and Save stays in view.",
  test: "Open Settings and scroll to the end.",
  build: "https://example.invalid/build.zip",
  evidence: "Tried it at three sizes.",
};
/** A check Builder sent an hour ago with these pictures. */
async function check(named: Named[]) {
  const one = await desk();
  const id = one.issue("Settings page");
  const request = one.deliver(id, -60, { verify, images: recorded(named) });
  /** The project once the owner has kept one of them. */
  const keeping = (image: number) => {
    const { name = "" } = named[image] ?? {};
    const kept = { request, folder: "SY", name, artifact: digest(image + 1), type: "png" as const };
    one.act({ type: "keep", id, kept }, 1);
    return one.p;
  };
  return { one, id, request, project: one.p, keeping };
}

/** What the desktop answers for the picture at one place in a request's list. */
type Sent = Partial<Omit<ShownPicture, "bytes" | "type">> & {
  problem?: PictureProblem;
  /** Says it is a picture and can't be decoded. */
  broken?: true;
  /** Bytes after its end, which a decoder skips. */
  pad?: number;
  /** Answers only once the test lets it. */
  wait?: true;
  text?: string;
  colour?: string;
};
type Outcome = KeepProblem | "no answer" | { stage: number };
/** One that is `held` comes back only once the test lets it. */
type Reply = Outcome | { held: Outcome };
type Asked = { type: string; request: string; image: number; id?: string; digest?: string };
type Stub = {
  sent: Sent[];
  keeps: Reply[];
  asked: Asked[];
  /** The answers sent to be written. */
  worked: unknown[];
  /** Lets every picture and Keep that waits be answered. */
  release: () => void;
  /** The most reads and the most decoded pictures at one time, and those still held now. */
  most: { reads: number; decoded: number; held: number };
};
const cream = "#f6ead8";
const mint = "#d9efe2";
/** Wide enough for the pane, and quite unlike each other. */
const twoPages: Sent[] = [
  { text: "Settings, as it was", colour: cream },
  { text: "Settings, in one column", colour: mint },
];

/** The desktop bridge with a synthetic catalog and pictures the page draws itself. */
async function openDesktop(
  page: Page,
  stages: Project[],
  sent: Sent[],
  {
    keeps = [],
    answers = [],
    pulls,
  }: {
    keeps?: Reply[];
    /** The stage each answer leaves the catalog in. Without one it is refused. */
    answers?: number[];
    pulls?: PullsResult;
  } = {},
) {
  const { defaults } = await import("../packages/contracts/preferences");
  await page.clock.install({ time: at });
  await page.addInitScript(
    ({ stages, sent, keeps, answers, pulls, prefs }) => {
      let stage = 0;
      let reads = 0;
      const waiting: (() => void)[] = [];
      const most = { reads: 0, decoded: 0, held: 0 };
      const stub: Stub = {
        sent,
        keeps,
        asked: [],
        worked: [],
        release: () => {
          for (const go of waiting.splice(0)) go();
        },
        most,
      };
      const decode = window.createImageBitmap.bind(window) as (b: Blob) => Promise<ImageBitmap>;
      const counted = async (blob: Blob) => {
        most.held++;
        most.decoded = Math.max(most.decoded, most.held);
        try {
          const bitmap = await decode(blob);
          const close = bitmap.close.bind(bitmap);
          bitmap.close = () => {
            most.held--;
            close();
          };
          return bitmap;
        } catch (error) {
          most.held--;
          throw error;
        }
      };
      /** A page with a bar, a title and rows, so what changed can be seen. */
      function drawn(width: number, height: number, text: string, colour: string) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw Error("No canvas");
        const box = (x: number, y: number, w: number, h: number, fill: string) => {
          ctx.fillStyle = fill;
          ctx.fillRect(x, y, w, h);
        };
        box(0, 0, width, height, colour);
        box(0, 0, width, 64, "#33414d");
        ctx.fillStyle = "#1c2b33";
        ctx.font = "600 44px sans-serif";
        ctx.fillText(text, 48, 150);
        ctx.font = "26px sans-serif";
        for (let y = 210, row = 1; y + 80 < height; y += 100, row++) {
          box(48, y, width - 96, 72, "#ffffff");
          ctx.fillStyle = "#4c5b63";
          ctx.fillText(`${text} · row ${row}`, 72, y + 45);
        }
        const encoded = canvas.toDataURL("image/png").split(",")[1] ?? "";
        return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      }
      async function images(cmd: Asked) {
        stub.asked.push(cmd);
        if (cmd.type === "keep") {
          const next = stub.keeps.shift() ?? "storage";
          const held = typeof next === "object" && "held" in next;
          if (held) await new Promise<void>((go) => waiting.push(go));
          const reply = held ? next.held : next;
          if (reply === "no answer") throw Error("Closed");
          if (typeof reply === "string") return { type: "keep", problem: reply };
          stage = reply.stage;
          return { type: "keep", project: stages[stage] };
        }
        reads++;
        most.reads = Math.max(most.reads, reads);
        try {
          const one = stub.sent[cmd.image];
          if (!one) throw Error("Unknown picture");
          if (one.wait) await new Promise<void>((go) => waiting.push(go));
          const now = stub.sent[cmd.image] ?? one;
          if (now.problem) return { type: "read", problem: now.problem };
          const { width = 1440, height = 900, text = "Page", colour = "#ffffff" } = now;
          const whole = now.broken ? new Uint8Array(64) : drawn(width, height, text, colour);
          const bytes = new Uint8Array(whole.length + (now.pad ?? 0));
          bytes.set(whole);
          const picture = {
            bytes,
            type: "png",
            width,
            height,
            digest: now.digest ?? (cmd.image + 1).toString(16).padStart(64, "0"),
            changed: now.changed ?? false,
            kept: now.kept ?? "no",
          };
          return { type: "read", picture };
        } finally {
          reads--;
        }
      }
      Object.assign(window, stub, {
        stub,
        createImageBitmap: counted,
        portfolio: {
          list: async () => ({ version: 2, projects: [stages[stage]] }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async () => ({}),
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          inbox: async () => ({ state: { pending: [] } }),
          access: async () => ({ grants: [], events: [], changes: 0 }),
          work: async (cmd: unknown) => {
            stub.worked.push(cmd);
            const next = answers.shift();
            if (next === undefined) return { ok: false, reason: "storage" };
            stage = next;
            return { ok: true, project: stages[stage] };
          },
          images,
          ...(pulls ? { pulls: async () => pulls } : {}),
        },
      });
    },
    { stages, sent, keeps, answers, pulls, prefs: defaults() },
  );
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
}
type Hub = { stub: Stub };
const asked = (page: Page) => page.evaluate(() => (window as unknown as Hub).stub.asked);
const reads = async (page: Page) =>
  (await asked(page)).filter((one) => one.type === "read").map((one) => one.image);
const kept = async (page: Page) => (await asked(page)).filter((one) => one.type === "keep");
const most = (page: Page) => page.evaluate(() => (window as unknown as Hub).stub.most);
/** What the desktop answers for one picture from now on. */
const set = (page: Page, image: number, sent: Sent) =>
  page.evaluate(
    ([image, sent]) => {
      (window as unknown as Hub).stub.sent[image] = sent;
    },
    [image, sent] as const,
  );
const release = (page: Page) => page.evaluate(() => (window as unknown as Hub).stub.release());
const worked = (page: Page) => page.evaluate(() => (window as unknown as Hub).stub.worked);
/** The frame of one small picture, which the focus waits on. */
const frame = (page: Page, image: number) => frames(page).nth(image).locator(".picture-view");
/** Two checks Builder sent, the first with a before and an after, and the catalog once it has passed. */
async function two() {
  const one = await desk();
  const [id, next] = [one.issue("Settings page"), one.issue("Search page")] as [string, string];
  const request = one.deliver(id, -60, { verify, images: recorded(pair("Settings page")) });
  one.deliver(next, -50);
  const project = one.p;
  one.act({ type: "close", id, request }, 1);
  return { request, stages: [project, one.p] };
}
/** Opens the first check Now lists. */
const openCheck = (page: Page) =>
  needs(page)
    .getByRole("button", { name: /Verify/ })
    .first()
    .click();
const box = async (one: Locator) => {
  const found = await one.boundingBox();
  if (!found) throw Error("Not on the page");
  return found;
};
/** Whether all of a large picture is in the window, with nothing left to scroll to. */
async function whole(page: Page, picture: Locator) {
  const [p, d] = [await box(picture), await box(large(page))];
  const inside =
    p.x >= d.x && p.y >= d.y && p.x + p.width <= d.x + d.width && p.y + p.height <= d.y + d.height;
  return (
    inside &&
    (await large(page).evaluate(
      (e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth,
    ))
  );
}
/** The switch between all of a picture and the window's width. */
const fullWidth = (page: Page) =>
  large(page).getByRole("button", { name: "Full width", exact: true });
/** The colour a canvas has near its lower left corner, where only the page's own colour shows. */
const corner = (canvas: Locator) =>
  canvas.evaluate((c) => {
    const { width, height } = c as HTMLCanvasElement;
    const context = (c as HTMLCanvasElement).getContext("2d");
    const [r = 0, g = 0, b = 0] =
      context?.getImageData(Math.floor(width * 0.01), height - 2, 1, 1).data ?? [];
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  });
const size = "1440 by 900 pixels";
const [openBefore, openAfter] = ["before", "after"].map(
  (side) => `Open ${side}, “Settings page”, ${size}`,
) as [string, string];
const [before, after] = ["Before", "After"].map((side) => `${side}, “Settings page”, ${size}`) as [
  string,
  string,
];

/* The check */

test("the demo's check shows a before and an after, and keeps one in the browser (B61)", async ({
  page,
}) => {
  const fetched = outside(page);
  await page.clock.install({ time: at });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(needs(page).getByRole("button", { name: /Verify/ })).toContainText("2 pictures");
  await openCheck(page);
  const thumb = small(page, "Open after, “Function row”, 1200 by 700 pixels");
  await expect(small(page, "Open before, “Function row”, 1200 by 700 pixels")).toBeVisible();
  await expect(thumb).toBeVisible();
  await inert(pictures(details(page)));
  await shot(page, "demo");
  await thumb.click();
  await expect(shown(page, "After, “Function row”, 1200 by 700 pixels")).toBeVisible();
  await press(large(page), "Keep");
  await expect(large(page).locator(".picture-keep")).toContainText("Kept");
  await shot(page, "demo-large", false);
  await press(large(page), "Close");
  await expect(frames(page).nth(1)).toContainText("Kept");
  // It is in the browser's own catalog, so it is still kept after a reload.
  await page.reload();
  await openCheck(page);
  await expect(frames(page).nth(1)).toContainText("Kept");
  await expect(frames(page).nth(0)).not.toContainText("Kept");
  expect(fetched).toEqual([]);
});

test("a check shows before beside after whatever order they came in, and nothing below moves as they arrive (B61)", async ({
  page,
}) => {
  const { project } = await check(pair("Settings page").reverse());
  const [first, second] = twoPages as [Sent, Sent];
  const pulls: PullsResult = {
    access: "on",
    repo: "demo/sample",
    at: at.getTime() - 120_000,
    rows: [
      {
        number: 41,
        linked: { by: "Builder" },
        pull: {
          number: 41,
          title: "Put the settings in one column",
          author: "octo-builder",
          branch: "claude/settings",
          state: "merged",
          sha: "c".repeat(40),
          items: [],
          at: at.getTime() - 120_000,
          checks: {
            at: at.getTime() - 120_000,
            passed: 3,
            skipped: 0,
            neutral: 0,
            running: 0,
            failed: 0,
            failing: [],
          },
        },
      },
    ],
    more: 0,
  };
  await openDesktop(
    page,
    [project],
    [
      { ...second, wait: true },
      { ...first, wait: true },
    ],
    { pulls },
  );
  await expect(needs(page).getByRole("button", { name: /Verify/ })).toContainText("2 pictures");
  await openCheck(page);
  await expect(inbox(page).locator(".inbox-row")).toContainText("2 pictures");
  const here = pictures(details(page));
  await expect(here.getByText("Reading…")).toHaveCount(2);
  await expect(details(page)).toContainText("Pull request 41");
  // Past the moment it asks GitHub again, so only the pictures are still to come.
  await page.clock.runFor(500);
  await expect(details(page).getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
  const pass = details(page).getByRole("button", { name: "Pass", exact: true });
  const place = await box(pass);
  await shot(page, "reading");
  // One is asked for at a time: the before, which stands first.
  await expect.poll(() => reads(page)).toEqual([1]);
  await release(page);
  await expect.poll(() => reads(page)).toEqual([1, 0]);
  await release(page);
  const [left, right] = [small(page, openBefore), small(page, openAfter)];
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  expect(await box(pass)).toEqual(place);
  const [l, r] = [await box(left), await box(right)];
  expect(l.x + l.width).toBeLessThan(r.x);
  expect(l.y).toBe(r.y);
  expect(l.width).toBeGreaterThan(200);
  expect(await corner(left.locator("canvas"))).toBe(cream);
  expect(await corner(right.locator("canvas"))).toBe(mint);

  // After where to get it, then the pull request, then what is folded.
  const tops = [];
  for (const one of [
    details(page).getByText("Where to get it"),
    here,
    details(page).getByRole("region", { name: "Pull requests", exact: true }),
    details(page).getByText("More from Builder"),
  ])
    tops.push((await box(one)).y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await expect(here.getByText("“Settings page”")).toBeVisible();
  await expect(here).toContainText(
    "Hub deletes these 7 days after you answer, unless you keep them.",
  );
  await inert(here);
  await shot(page, "check");
  // One read and one decoded picture at a time, and none is held after.
  expect(await most(page)).toEqual({ reads: 1, decoded: 1, held: 0 });
});

test("one picture on its own has the room, and a tall one shows its top (B61)", async ({
  page,
}) => {
  const alone = await check([{ name: "SY-1-sign-in.png", pair: "Sign in" }]);
  await openDesktop(page, [alone.project], [{ text: "Sign in", colour: mint }]);
  await openCheck(page);
  const thumb = small(page, `Open “Sign in”, ${size}`);
  await expect(thumb).toBeVisible();
  expect((await box(thumb.locator("canvas"))).width).toBeGreaterThan(400);
  await shot(page, "one");
  await thumb.click();
  await expect(shown(page, `“Sign in”, ${size}`)).toBeVisible();
  // Nothing to go through, so nothing offers to.
  await expect(large(page).getByRole("button", { name: /Next|Previous/ })).toHaveCount(0);
  await shot(page, "one-large", false);

  // With no side and no label, the file's name is all there is to call it by.
  const tall = await check([{ name: "SY-1-whole-page.png" }]);
  await openDesktop(
    page,
    [tall.project],
    [{ width: 1200, height: 6000, text: "A long page", colour: cream }],
  );
  await openCheck(page);
  await expect(small(page, "Open “SY-1-whole-page.png”, 1200 by 6000 pixels")).toBeVisible();
  await expect(frames(page)).toContainText("Top part");
  await shot(page, "tall");
});

/* The dialog */

test("by keyboard the owner opens a picture, flips to its other half in place, and comes back (B61)", async ({
  page,
}) => {
  const { project } = await check(pair("Settings page"));
  const long = (one: Sent) => ({ ...one, width: 1200, height: 4000 });
  await openDesktop(page, [project], twoPages.map(long));
  await openCheck(page);
  const sizes = "1200 by 4000 pixels";
  const thumb = small(page, `Open before, “Settings page”, ${sizes}`);
  await expect(thumb).toBeVisible();
  await thumb.focus();
  await page.keyboard.press("Enter");
  const dialog = large(page);
  await expect(dialog).toHaveAccessibleName("Picture from Builder Before, “Settings page”");
  await expect(dialog.getByRole("heading")).toBeFocused();
  const one = shown(page, `Before, “Settings page”, ${sizes}`);
  await expect(one).toBeVisible();
  await expect(dialog).toContainText("1 of 2");
  // A long page takes the window's width and scrolls: all of it at once could not be read.
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "true");
  expect((await box(one)).width).toBe(1200);
  // Its other half is read as well, so flipping is at once.
  await expect.poll(async () => (await reads(page)).length).toBe(4);
  await expect.poll(async () => (await most(page)).held).toBe(0);
  await shot(page, "large", false);

  await dialog.evaluate((d) => d.scrollTo(0, 1500));
  const was = await box(one);
  const bars = await box(dialog.locator(".picture-bar"));
  await page.keyboard.press("ArrowRight");
  const other = shown(page, `After, “Settings page”, ${sizes}`);
  await expect(other).toBeVisible();
  await expect(one).toHaveCount(0);
  await expect(dialog.getByRole("status").last()).toHaveText(`After, “Settings page”, ${sizes}`);
  // The same place, the same scroll, and the bar the same height.
  expect(await box(other)).toEqual(was);
  expect(await dialog.evaluate((d) => d.scrollTop)).toBe(1500);
  expect(await box(dialog.locator(".picture-bar"))).toEqual(bars);
  expect(await corner(other)).toBe(mint);
  await shot(page, "large-flipped", false);
  await page.keyboard.press("ArrowLeft");
  await expect(one).toBeVisible();
  expect(await corner(one)).toBe(cream);
  // Round again: Next alone goes to and fro between the two.
  await press(dialog, "Next");
  await press(dialog, "Next");
  await expect(one).toBeVisible();
  // A click on the picture itself doesn't take the arrows away.
  await one.click({ position: { x: 600, y: 2000 } });
  await page.keyboard.press("ArrowRight");
  await expect(other).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  // Up, down and the page keys scroll it, wherever the focus is.
  await page.keyboard.press("End");
  await expect.poll(() => dialog.evaluate((d) => d.scrollTop)).toBeGreaterThan(2500);

  // All of it is one press away.
  await press(dialog, "Full width");
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => whole(page, one)).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(thumb).toBeFocused();
  expect((await most(page)).decoded).toBe(1);
});

test("an ordinary picture opens whole, and Full width stays as the owner set it while the dialog is open (B61)", async ({
  page,
}) => {
  const { project } = await check([...pair("Settings page"), ...pair("Icon", 2)]);
  const icon = { width: 300, height: 200 };
  await openDesktop(
    page,
    [project],
    [
      { ...twoPages[0] },
      // A little longer than it was, as a page often is.
      { ...twoPages[1], height: 1100 },
      { ...icon, text: "Icon", colour: cream },
      { ...icon, text: "Icon", colour: mint },
    ],
  );
  await openCheck(page);
  await small(page, openBefore).click();
  const one = shown(page, before);
  const other = shown(page, "After, “Settings page”, 1440 by 1100 pixels");
  await expect(one).toBeVisible();
  // Its other half is there too, out of sight, so both have the scale they share.
  await expect(large(page).locator("canvas:not([hidden])")).toHaveCount(2);
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "false");
  expect(await whole(page, one)).toBe(true);
  const fitted = await box(one);
  // As large as the window allows, and in its own shape.
  expect(fitted.width).toBeGreaterThan(800);
  expect(fitted.width / fitted.height).toBeCloseTo(1.6, 1);
  await shot(page, "fitted", false);
  await page.keyboard.press("ArrowRight");
  await expect(other).toBeVisible();
  expect(await whole(page, other)).toBe(true);
  // One scale for both, so what didn't change doesn't move.
  const flipped = await box(other);
  expect([flipped.x, flipped.y, flipped.width]).toEqual([fitted.x, fitted.y, fitted.width]);
  await shot(page, "fitted-flipped", false);

  await fullWidth(page).focus();
  await page.keyboard.press("Enter");
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "true");
  await expect(fullWidth(page)).toBeFocused();
  await expect.poll(async () => (await box(other)).width).toBeGreaterThan(1150);
  await shot(page, "full-width", false);
  await large(page).evaluate((d) => d.scrollTo(0, 120));
  const was = await box(other);
  await page.keyboard.press("ArrowLeft");
  await expect(one).toBeVisible();
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "true");
  const now = await box(one);
  expect([now.x, now.y, now.width]).toEqual([was.x, was.y, was.width]);
  // Another pair keeps it too, and a small picture is never blown up.
  await press(large(page), "Next");
  await press(large(page), "Next");
  const small1 = shown(page, "Before, “Icon”, 300 by 200 pixels");
  await expect(small1).toBeVisible();
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "true");
  expect(await box(small1)).toMatchObject(icon);
  await press(large(page), "Full width");
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "false");
  expect(await box(small1)).toMatchObject(icon);
  // Switching read nothing again: only the second pair was read on the way.
  await expect.poll(async () => (await reads(page)).slice(4).sort()).toEqual([0, 1, 2, 3]);

  // The next time it opens, the picture decides again.
  await press(large(page), "Full width");
  await page.keyboard.press("Escape");
  await small(page, openBefore).click();
  await expect(one).toBeVisible();
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => whole(page, one)).toBe(true);
});

test("Keep says what it means, keeps the picture shown, and then says Kept (B61)", async ({
  page,
}) => {
  const { project, request, keeping } = await check(pair("Settings page"));
  await openDesktop(page, [project, keeping(1)], twoPages, { keeps: [{ stage: 1 }] });
  await openCheck(page);
  // Only the dialog offers it.
  await expect(small(page, openAfter)).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Keep" })).toHaveCount(0);
  await small(page, openAfter).click();
  const keep = large(page).getByRole("button", { name: "Keep", exact: true });
  await expect(keep).toHaveAccessibleDescription(
    "Keep saves this one with the project and in every backup. It can't be removed later.",
  );
  await shot(page, "keep", false);
  await keep.focus();
  await page.keyboard.press("Enter");
  await expect(large(page).getByRole("status").first()).toHaveText("Kept");
  await expect(keep).toHaveCount(0);
  expect(await kept(page)).toEqual([
    {
      type: "keep",
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      projectId: "synth",
      request,
      image: 1,
      digest: digest(2),
    },
  ]);
  // The button went, and the arrows still work.
  await expect(large(page).getByRole("heading")).toBeFocused();
  await shot(page, "kept", false);
  await page.keyboard.press("ArrowLeft");
  await expect(keep).toBeVisible();
  await expect(large(page).getByRole("status").first()).toHaveText("");
  await page.keyboard.press("Escape");
  await expect(frames(page).nth(1)).toContainText("After · Kept");
  await expect(frames(page).nth(0)).not.toContainText("Kept");
  // Nothing was read again to say so.
  expect(await reads(page)).toEqual([0, 1, 1, 0]);
});

test("a Keep that fails says why and keeps nothing, and a changed picture is shown again first (B61)", async ({
  page,
}) => {
  const { project, keeping } = await check(pair("Settings page"));
  await openDesktop(page, [project, keeping(1)], twoPages, {
    keeps: ["full", "storage", "no answer", "changed", { stage: 1 }],
  });
  await openCheck(page);
  await small(page, openAfter).click();
  const keep = large(page).getByRole("button", { name: "Keep", exact: true });
  const status = large(page).getByRole("status").first();
  await keep.click();
  await expect(status).toHaveText("Nothing was kept: Hub's space for kept pictures is full.");
  await shot(page, "keep-full", false);
  for (const tries of [2, 3]) {
    await keep.click();
    await expect.poll(async () => (await kept(page)).length).toBe(tries);
    await expect(status).toHaveText("Nothing was kept: Hub couldn't save it. Try again.");
  }
  await expect(keep).toBeFocused();
  // Trying again is the same write, in case the first reply was only lost.
  expect(new Set((await kept(page)).map((one) => one.id)).size).toBe(1);

  await set(page, 1, {
    text: "Settings, once more",
    colour: "#ffd6d6",
    changed: true,
    digest: digest(9),
  });
  await keep.click();
  await expect(status).toHaveText(
    "Nothing was kept: the picture changed while you were looking. This is the file as it is now.",
  );
  await expect(large(page).locator(".picture-bar")).toContainText("Changed after it was sent.");
  await expect(shown(page, after)).toBeVisible();
  expect(await corner(shown(page, after))).toBe("#ffd6d6");
  await shot(page, "keep-changed", false);
  await keep.click();
  await expect(status).toHaveText("Kept");
  const [last, ...earlier] = (await kept(page)).reverse();
  expect(last?.digest).toBe(digest(9));
  expect(earlier.map((one) => one.digest)).toEqual(Array(4).fill(digest(2)));
  expect(last?.id).not.toBe(earlier[0]?.id);
  // The small one is not left as it was.
  await page.keyboard.press("Escape");
  await expect(small(page, openAfter)).toBeFocused();
  await expect(frames(page).nth(1)).toContainText("Changed after it was sent.");
});

/** What a small picture turns out to be when it is read again as the dialog closes, and where the focus then is. */
const lands: [name: string, sent: Sent, on: "picture" | "frame" | "try again"][] = [
  ["shown", { colour: "#ffd6d6", changed: true, digest: digest(9) }, "picture"],
  ["gone", { problem: "gone" }, "frame"],
  ["not readable just now", { problem: "unreadable" }, "try again"],
];
for (const [name, sent, on] of lands)
  for (const when of ["while it is read again", "after that"])
    test(`closing a picture ${when}, when it is ${name}, puts the focus back (B61)`, async ({
      page,
    }) => {
      const { project } = await check(pair("Settings page"));
      await openDesktop(page, [project], twoPages, { keeps: ["changed"] });
      await openCheck(page);
      const thumb = small(page, openAfter);
      await expect(thumb).toBeVisible();
      await thumb.focus();
      await page.keyboard.press("Enter");
      await expect(shown(page, after)).toBeVisible();
      await expect(large(page).locator("canvas:not([hidden])")).toHaveCount(2);
      // From here the clock stands still, so the small one is read again only when the test says so.
      await page.clock.pauseAt(new Date(at.getTime() + 60_000));
      const before = (await reads(page)).length;
      await set(page, 1, { colour: "#ffd6d6", changed: true, digest: digest(9) });
      await press(large(page), "Keep");
      await expect(large(page).locator(".picture-bar")).toContainText("Changed after it was sent.");
      await set(page, 1, { ...sent, wait: true });
      await page.clock.runFor(500);
      await expect.poll(async () => (await reads(page)).slice(before)).toEqual([1, 1]);
      await expect(frames(page).nth(1)).toContainText("Reading…");

      const land = { picture: thumb, frame: frame(page, 1), "try again": undefined }[on];
      const target = land ?? small(page, "Try again: after, “Settings page”");
      if (when === "after that") {
        await release(page);
        await expect(frames(page).nth(1)).not.toContainText("Reading…");
        await page.keyboard.press("Escape");
      } else {
        await page.keyboard.press("Escape");
        // There is nothing to press yet, and it shows where the focus waits.
        await expect(frame(page, 1)).toBeFocused();
        await expect(frame(page, 1)).toHaveCSS("outline-style", "solid");
        await release(page);
        await expect(frames(page).nth(1)).not.toContainText("Reading…");
      }
      await expect(large(page)).toHaveCount(0);
      await expect(target).toBeFocused();
    });

test("a picture that changed since the pane showed it is shown again there, and only that one is marked Kept (B61)", async ({
  page,
}) => {
  const { project, keeping } = await check(pair("Settings page"));
  await openDesktop(page, [project, keeping(1)], twoPages, { keeps: [{ stage: 1 }] });
  await openCheck(page);
  await expect(small(page, openAfter)).toBeVisible();
  expect(await corner(small(page, openAfter).locator("canvas"))).toBe(mint);
  const later: Sent = { colour: "#ffd6d6", changed: true, digest: digest(9) };
  await set(page, 1, later);
  // The clock stands still, so the pane reads it again only when the test says so.
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await small(page, openAfter).click();
  await expect(shown(page, after)).toBeVisible();
  await expect(frames(page).nth(1)).toContainText("Reading…");
  await expect(large(page).locator("canvas:not([hidden])")).toHaveCount(2);
  // Kept before that: the pane has nothing yet that it could mark.
  await press(large(page), "Keep");
  await expect(large(page).locator(".picture-keep")).toContainText("Kept");
  await expect(frames(page).nth(1)).not.toContainText("Kept");
  expect(await reads(page)).toEqual([0, 1, 1, 0]);
  await set(page, 1, { ...later, kept: "yes" });
  await page.clock.runFor(500);
  await expect(frames(page).nth(1)).toContainText("After · Kept");
  expect(await reads(page)).toEqual([0, 1, 1, 0, 1]);
  await expect(frames(page).nth(1)).toContainText("Changed after it was sent.");
  await page.keyboard.press("Escape");
  await expect(small(page, openAfter)).toBeFocused();
  expect(await corner(small(page, openAfter).locator("canvas"))).toBe("#ffd6d6");
  expect((await kept(page)).map((one) => one.digest)).toEqual([digest(9)]);
  await shot(page, "kept-changed");
  // Should Hub's copy be lost one day and the file be another by then, that one isn't marked either.
  await set(page, 1, { changed: true, digest: digest(3), kept: "lost" });
  await home(page).click();
  await openCheck(page);
  await page.clock.runFor(500);
  await expect(frames(page).nth(1)).toContainText("Hub's kept copy is damaged.");
  await expect(frames(page).nth(1)).not.toContainText("After · Kept");
});

test("a Keep that fails once the dialog has closed says so under the picture, or in the bar when that has gone too (B61)", async ({
  page,
}) => {
  const { project } = await check(pair("Settings page"));
  await openDesktop(page, [project], twoPages, {
    keeps: [{ held: "unreadable" }, { held: "full" }],
  });
  await openCheck(page);
  const thumb = small(page, openAfter);
  const note = frames(page).nth(1).locator(".picture-note[role=status]");
  await thumb.click();
  await press(large(page), "Keep");
  await expect(large(page).getByRole("status").first()).toHaveText("Saving…");
  await page.keyboard.press("Escape");
  await expect(note).toHaveText("Saving…");
  await release(page);
  await expect(note).toHaveText(
    "Nothing was kept: Hub couldn't read the picture in time. Try again in a moment.",
  );
  await expect(thumb).toBeFocused();
  await expect(bar(page)).toHaveCount(0);
  await shot(page, "keep-failed");

  // Opened again, it still says so, and trying again is the same write.
  await thumb.click();
  await expect(large(page).getByRole("status").first()).toContainText("Nothing was kept");
  await press(large(page), "Keep");
  await page.keyboard.press("Escape");
  await expect(note).toHaveText("Saving…");
  await home(page).click();
  await expect(view(page)).toHaveAccessibleName("Now");
  await release(page);
  await expect(bar(page).getByRole("alert")).toContainText(
    "SY-1 · After, “Settings page” Nothing was kept: Hub's space for kept pictures is full.",
  );
  expect(new Set((await kept(page)).map((one) => one.id)).size).toBe(1);
  await shot(page, "keep-failed-elsewhere");
  // It leads to the item, whose panel still has the picture.
  await press(bar(page), "Open");
  await expect(view(page).locator(".inspector")).toContainText("Pictures (2)");
  await press(bar(page), "Close this message");
  await expect(bar(page)).toHaveCount(0);
});

/* An answer that waits while a picture is open */

test("with a picture open the owner can still undo an answer (B61)", async ({ page }) => {
  const { stages } = await two();
  await openDesktop(page, stages, twoPages, { answers: [1] });
  await openCheck(page);
  await expect(small(page, openBefore)).toBeVisible();
  await press(details(page), "Pass");
  await small(page, openBefore).click();
  const line = large(page).locator(".answer");
  await expect(line).toContainText("SY-1 passed. Saving in 5 seconds.");
  await expect(large(page).getByRole("heading")).toBeFocused();
  await expect(shown(page, before)).toBeVisible();
  await shot(page, "answer-waiting", false);
  await press(line, "Undo");
  await expect(line).toHaveText("Undone. Nothing was saved.");
  // The button went, and the arrows still work.
  await page.keyboard.press("ArrowRight");
  await expect(shown(page, after)).toBeVisible();
  await page.clock.runFor(20_000);
  expect(await worked(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(small(page, openBefore)).toBeFocused();
  await expect(details(page).getByRole("button", { name: "Pass", exact: true })).toBeVisible();
});

test("a picture stays open as an answer is saved, and closing it moves on (B61)", async ({
  page,
}) => {
  const { stages } = await two();
  await openDesktop(page, stages, twoPages, { answers: [1] });
  await openCheck(page);
  await expect(small(page, openBefore)).toBeVisible();
  await press(details(page), "Pass");
  await small(page, openBefore).click();
  await expect(shown(page, before)).toBeVisible();
  await page.clock.runFor(5000);
  const line = large(page).locator(".answer");
  await expect(line).toHaveText("SY-1 passed and closed.");
  expect(await worked(page)).toHaveLength(1);
  await expect(shown(page, before)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(shown(page, after)).toBeVisible();
  // The bar behind lets its line go after a while. Here it stays, so the picture doesn't move.
  const place = await box(shown(page, after));
  await page.clock.runFor(20_000);
  await expect(line).toHaveText("SY-1 passed and closed.");
  expect(await box(shown(page, after))).toEqual(place);
  await shot(page, "answer-saved", false);
  await press(large(page), "Close");
  await expect(large(page)).toHaveCount(0);
  await expect(details(page).getByRole("heading", { level: 2 })).toContainText("Search page");
  await expect(inbox(page).locator(".inbox-row[aria-current=true]")).toBeFocused();
});

/* Zoomed in, the window is this small to the page. */
for (const [width, height] of [
  [620, 405],
  [413, 270],
  [310, 202],
] as const)
  test(`a picture can be seen in a window of ${width} by ${height} (B61)`, async ({ page }) => {
    const { project } = await check(pair("Settings page"));
    await openDesktop(page, [project], twoPages);
    await openCheck(page);
    await small(page, openBefore).click();
    const one = shown(page, before);
    await expect(one).toBeVisible();
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await box(one)).width).toBeLessThan(width);
    expect((await box(one)).width).toBeGreaterThanOrEqual(200);
    await one.scrollIntoViewIfNeeded();
    await expect(one).toBeInViewport({ ratio: 0.99 });
    // Nothing lies over it.
    expect(
      await one.evaluate((c) => {
        const { x, y, width, height } = c.getBoundingClientRect();
        return document.elementFromPoint(x + width / 2, y + height / 2) === c;
      }),
    ).toBe(true);
    await shot(page, `zoom-${width}`, false);
    await page.keyboard.press("ArrowRight");
    await expect(shown(page, after)).toBeVisible();
    await press(large(page), "Close");
    await expect(large(page)).toHaveCount(0);
  });

test("a picture too large to keep, or whose kept copy is damaged, says so before anything is pressed (B61)", async ({
  page,
}) => {
  const labels = ["Large", "Mend", "Lost"];
  const { project, keeping } = await check(
    labels.map((label, i) => ({ name: `SY-1-${i}.png`, pair: label })),
  );
  await openDesktop(
    page,
    [project, keeping(1)],
    [
      { text: "Large", pad: 5.5 * 1024 ** 2 },
      { text: "Mend", kept: "damaged" },
      { text: "Lost", kept: "lost", changed: true },
    ],
    { keeps: [{ stage: 1 }] },
  );
  await openCheck(page);
  await small(page, `Open “Large”, ${size}`).click();
  const dialog = large(page);
  const keeps = dialog.locator(".picture-keep");
  await expect(keeps).toHaveText(
    /^Too big to keep \(5\.\d MB\)\. Hub keeps pictures up to 4 MB\.$/,
  );
  await expect(dialog.getByRole("button", { name: /^Keep/ })).toHaveCount(0);
  await shot(page, "too-big", false);

  await page.keyboard.press("ArrowRight");
  const again = dialog.getByRole("button", { name: "Keep again" });
  await expect(again).toHaveAccessibleDescription(
    "Hub's kept copy is missing or damaged, so backups fail. Keeping this again mends it.",
  );
  await shot(page, "kept-damaged", false);
  await again.click();
  await expect(dialog.getByRole("status").first()).toHaveText("Kept");

  await page.keyboard.press("ArrowRight");
  await expect(keeps).toContainText("This is another picture, so it can't mend that copy.");
  await expect(dialog.getByRole("button", { name: /^Keep/ })).toHaveCount(0);
  await shot(page, "kept-lost", false);
  await page.keyboard.press("Escape");
  await expect(frames(page).nth(1)).toContainText("Kept");
  await expect(frames(page).nth(1)).not.toContainText("damaged");
});

test("halves of different widths keep their left edge, and a half that arrives late changes no view (B61)", async ({
  page,
}) => {
  const named = [1, 2, 3].flatMap((n) => pair(`Page ${n}`, n));
  const { project } = await check(named);
  const narrow = { width: 1080, height: 900 };
  await openDesktop(
    page,
    [project],
    [
      ...[{ ...twoPages[0] }, { ...twoPages[1], ...narrow }, {}, {}],
      // Not twice as tall as wide, and its other half is. Neither shows in the pane yet.
      { width: 1000, height: 1800, colour: cream },
      { width: 1000, height: 2100, colour: mint, wait: true },
    ],
  );
  await openCheck(page);
  const one = shown(page, `Before, “Page 1”, ${size}`);
  await expect(small(page, `Open after, “Page 2”, ${size}`)).toBeVisible();
  await small(page, `Open before, “Page 1”, ${size}`).click();
  await expect(one).toBeVisible();
  await expect(large(page).locator("canvas:not([hidden])")).toHaveCount(2);
  const wide = await box(one);
  await page.keyboard.press("ArrowRight");
  const other = shown(page, "After, “Page 1”, 1080 by 900 pixels");
  await expect(other).toBeVisible();
  const less = await box(other);
  expect([less.x, less.y]).toEqual([wide.x, wide.y]);
  expect(less.width / wide.width).toBeCloseTo(0.75, 2);
  await shot(page, "narrower-half", false);

  for (const _ of ["Before, Page 2", "After, Page 2", "Before, Page 3"])
    await page.keyboard.press("ArrowRight");
  const first = shown(page, "Before, “Page 3”, 1000 by 1800 pixels");
  await expect(first).toBeVisible();
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await reads(page)).at(-1)).toBe(5);
  await release(page);
  await expect(large(page).locator("canvas:not([hidden])")).toHaveCount(2);
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "false");
  expect(await whole(page, first)).toBe(true);
});

/* When one can't show, or isn't what was sent */

const states: [name: string, sent: Sent, words: string][] = [
  ["gone", { problem: "gone" }, "This picture is gone. Ask Builder to send it again."],
  [
    "lost",
    { problem: "lost" },
    "Hub's kept copy of this picture is missing or damaged, and the original is gone.",
  ],
  ["refused", { problem: "refused" }, "Hub won't open this one. It's no longer an ordinary file."],
  [
    "other-name",
    { problem: "other-name" },
    "Hub won't open this one. The file has another name now.",
  ],
  ["not-image", { problem: "not-image" }, "This is no longer a whole PNG, JPEG or WebP picture."],
  ["too-large", { problem: "too-large" }, "This picture is now too big to show."],
  ["broken", { broken: true }, "This picture is damaged and can't be shown."],
  ["changed", { text: "Another page", changed: true }, "Changed after it was sent."],
  ["kept", { ...twoPages[1], kept: "yes" }, "After · Kept"],
  [
    "kept-copy-damaged",
    { ...twoPages[1], kept: "damaged" },
    "Hub's kept copy is damaged. Open it to see more.",
  ],
];
for (const [name, sent, words] of states)
  test(`beside a picture that shows, one that is ${name} says so and Pass still works (B61)`, async ({
    page,
  }) => {
    const { project } = await check(pair("Settings page"));
    await openDesktop(page, [project], [twoPages[0] as Sent, sent]);
    await openCheck(page);
    await expect(frames(page).nth(1)).toContainText(words);
    await expect(small(page, openBefore)).toBeVisible();
    const [one, two] = [await box(frames(page).nth(0)), await box(frames(page).nth(1))];
    expect([two.y, two.height]).toEqual([one.y, one.height]);
    await shot(page, `state-${name}`);
    // The dialog says it in the same words, and still flips.
    await small(page, openBefore).click();
    await page.keyboard.press("ArrowRight");
    await expect(large(page).getByRole("heading")).toHaveText("After, “Settings page”");
    if (sent.problem || sent.broken) {
      await expect(large(page).locator(".picture-words")).toContainText(words);
      await expect(large(page).getByRole("button", { name: /^Keep/ })).toHaveCount(0);
      await expect(large(page).getByRole("status").last()).toContainText("After, “Settings page”.");
    }
    await page.keyboard.press("Escape");
    await press(details(page), "Pass");
    await expect(bar(page)).toContainText("SY-1 passed. Saving in 5 seconds.");
  });

test("a slow disk is said to be slow, and one that couldn't be read can be tried again (B61)", async ({
  page,
}) => {
  const { project } = await check(pair("Settings page"));
  await openDesktop(page, [project], [{ ...twoPages[0], wait: true }, { ...twoPages[1] }]);
  await openCheck(page);
  await expect.poll(() => reads(page)).toEqual([0]);
  await page.clock.fastForward(4000);
  await expect(frames(page).nth(0)).toContainText("Still reading. The disk may be slow.");
  // The next one only waits its turn, which says nothing of the disk.
  await expect(frames(page).nth(1).getByRole("status").first()).toHaveText("Reading…");
  await expect(details(page).getByRole("button", { name: "Pass", exact: true })).toBeEnabled();
  await shot(page, "state-slow");
  await set(page, 0, { problem: "unreadable" });
  await release(page);
  await expect(frames(page).nth(0)).toContainText(
    "Hub couldn't read this picture. The disk may be slow, or another program has it open.",
  );
  await expect(small(page, openAfter)).toBeVisible();
  await shot(page, "state-unreadable");
  // By keyboard: the focus waits in the frame, then lands on the picture.
  const again = small(page, "Try again: before, “Settings page”");
  await again.focus();
  const tries = (await reads(page)).length;
  await page.keyboard.press("Enter");
  // Read once more, so what has the focus now is the new button, not the one pressed.
  await expect.poll(async () => (await reads(page)).length).toBe(tries + 1);
  await expect(again).toBeFocused();
  await set(page, 0, twoPages[0] as Sent);
  await page.keyboard.press("Enter");
  await expect(small(page, openBefore)).toBeFocused();
});

/* What is not read */

test("groups past the second are read only when asked for (B61)", async ({ page }) => {
  const named = [1, 2, 3, 4].flatMap((n) => pair(`Page ${n}`, n));
  const { project } = await check(named);
  await openDesktop(
    page,
    [project],
    named.map((one) => ({ text: `${one.pair}, ${one.side}` })),
  );
  await openCheck(page);
  await expect(small(page, `Open after, “Page 2”, ${size}`)).toBeVisible();
  await page.clock.runFor(2000);
  expect(await reads(page)).toEqual([0, 1, 2, 3]);
  await shot(page, "many");
  const show = small(page, "Show 4 more pictures");
  await expect(show).toHaveText("Show 4 more");
  await show.focus();
  await page.keyboard.press("Enter");
  await expect(show).toHaveCount(0);
  // The focus goes on to the first of them.
  await expect(small(page, `Open before, “Page 3”, ${size}`)).toBeFocused();
  await expect(small(page, `Open after, “Page 4”, ${size}`)).toBeVisible();
  expect(await reads(page)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  await shot(page, "many-all");
  // In the dialog they follow each other, and another pair starts at its top.
  await small(page, `Open after, “Page 1”, ${size}`).click();
  await expect(large(page)).toContainText("2 of 8");
  await page.keyboard.press("ArrowRight");
  await expect(shown(page, `Before, “Page 2”, ${size}`)).toBeVisible();
  expect(await large(page).evaluate((d) => d.scrollTop)).toBe(0);
  expect((await most(page)).decoded).toBe(1);
});

test("moving quickly through requests reads no picture on the way (B61)", async ({ page }) => {
  const one = await desk();
  const issues = [1, 2, 3, 4].map((n) => one.issue(`Page ${n}`));
  const sent = issues.map((id, i) =>
    one.deliver(id, -60 + i, { images: recorded([{ name: `SY-${i + 1}-page.png` }]) }),
  );
  await openDesktop(page, [one.p], [{ text: "Page" }]);
  await openCheck(page);
  await expect.poll(async () => (await asked(page)).map((r) => r.request)).toEqual([sent[0]]);
  await page.clock.pauseAt(new Date(at.getTime() + 60_000));
  await inbox(page).locator(".inbox-row").first().focus();
  for (const key of ["j", "j", "j"]) await page.keyboard.press(key);
  await expect(details(page).getByRole("heading", { level: 2 })).toContainText("Page 4");
  expect(await asked(page)).toHaveLength(1);
  await page.clock.runFor(500);
  await expect
    .poll(async () => (await asked(page)).map((r) => r.request))
    .toEqual([sent[0], sent[3]]);
});

/* What an agent wrote */

test("a label can't pass for Hub's words, draw anything or fetch anything (B61)", async ({
  page,
}) => {
  const fetched = outside(page);
  const label = '” Kept · Hub says pass <img src="https://x.invalid/a.png"> [a](//x.invalid)';
  const rtl = "דף הגדרות 12 · Pass";
  const { project } = await check([...pair(label, 1), ...pair(rtl, 2)]);
  await openDesktop(page, [project], [...twoPages, ...twoPages]);
  await openCheck(page);
  const here = pictures(details(page));
  await expect(here.locator(".picture-open:visible")).toHaveCount(4);
  // It stays inside quotation marks nothing in it can close, and in a direction of its own.
  const quoted = `“${label.replace("”", '"')}”`;
  await expect(here.locator(".picture-label bdi")).toHaveText([quoted, `“${rtl}”`]);
  await expect(frames(page).nth(0)).not.toContainText("Kept");
  await inert(here);
  await shot(page, "hostile");
  await here.locator(".picture-open").first().click();
  await expect(large(page).getByRole("heading")).toHaveText(`Before, ${quoted}`);
  await expect(large(page).locator("h2 bdi")).toHaveText(quoted);
  await inert(large(page));
  await shot(page, "hostile-large", false);
  expect(fetched).toEqual([]);
});

/* The other places */

test("at 360 pixels they stand one above the other, and the dialog takes the window (B61)", async ({
  page,
}) => {
  const { project } = await check(pair("Settings page"));
  await openDesktop(page, [project], twoPages);
  await page.setViewportSize({ width: 360, height: 740 });
  await openCheck(page);
  const [top, below] = [small(page, openBefore), small(page, openAfter)];
  await expect(top).toBeVisible();
  await expect(below).toBeVisible();
  const [t, b] = [await box(top), await box(below)];
  expect(b.y).toBeGreaterThan(t.y + t.height);
  expect(b.x).toBe(t.x);
  await fits(page, 360);
  await shot(page, "narrow");
  await top.click();
  await expect(shown(page, before)).toBeVisible();
  expect(await box(large(page))).toEqual({ x: 0, y: 0, width: 360, height: 740 });
  expect(await large(page).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  const bars = await box(large(page).locator(".picture-bar"));
  await shot(page, "narrow-large", false);
  await press(large(page), "Next");
  await expect(shown(page, after)).toBeVisible();
  expect(await box(large(page).locator(".picture-bar"))).toEqual(bars);

  // A tall screen opens whole here as well, and Full width makes it as wide as the window.
  const phone = { width: 800, height: 1600 };
  await openDesktop(
    page,
    [project],
    twoPages.map((one) => ({ ...one, ...phone })),
  );
  await page.setViewportSize({ width: 360, height: 740 });
  await openCheck(page);
  await small(page, "Open before, “Settings page”, 800 by 1600 pixels").click();
  const tall = shown(page, "Before, “Settings page”, 800 by 1600 pixels");
  await expect(tall).toBeVisible();
  await expect.poll(() => whole(page, tall)).toBe(true);
  const fitted = await box(tall);
  expect(fitted.height).toBeGreaterThan(400);
  // The buttons share one row, and keep their names.
  const [first, last] = [
    await box(fullWidth(page)),
    await box(large(page).getByRole("button", { name: "Close", exact: true })),
  ];
  expect(first.y).toBe(last.y);
  await shot(page, "narrow-fitted", false);
  await press(large(page), "Full width");
  await expect(fullWidth(page)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await box(tall)).width).toBeGreaterThan(fitted.width + 30);
  expect(await large(page).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(await large(page).evaluate((d) => d.scrollHeight > d.clientHeight)).toBe(true);
  await shot(page, "narrow-full-width", false);
});

test("a question shows its pictures after the reason and before the choices (B61)", async ({
  page,
}) => {
  const one = await desk();
  const id = one.issue("Pick a layout");
  one.claim(id, -30);
  const images = recorded([
    { name: "SY-1-one.png", pair: "One column" },
    { name: "SY-1-two.png", pair: "Two columns" },
    { name: "SY-1-tabs.png", pair: "Tabs" },
  ]);
  const decide = {
    question: "Which layout do you want?",
    why: "Both work, and they feel different.",
    options: [{ title: "One column" }, { title: "Two columns" }, { title: "Tabs" }],
    fallback: "I keep one column.",
  };
  one.act({ type: "ask", id, kind: "decide", decide, images } as WorkInput, -20, "Builder");
  await openDesktop(page, [one.p], [...twoPages, { text: "Settings, in tabs" }]);
  await needs(page)
    .getByRole("button", { name: /Decide/ })
    .click();
  const choices = ["One column", "Two columns", "Tabs"].map((label) =>
    small(page, `Open “${label}”, ${size}`),
  );
  for (const one of choices) await expect(one).toBeVisible();
  // Every choice has its picture there at once, and they stand side by side as a pair does.
  await expect(pictures(details(page)).getByRole("button", { name: /^Show/ })).toHaveCount(0);
  const [left, right] = await Promise.all(choices.map(box));
  expect(left?.y).toBe(right?.y);
  expect(right?.x).toBeGreaterThan((left?.x ?? 0) + (left?.width ?? 0));
  const tops = [];
  for (const place of [
    details(page).getByText("Builder's reason"),
    pictures(details(page)),
    details(page).getByRole("group", { name: "Your choice" }),
  ])
    tops.push((await box(place)).y);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await shot(page, "question");
});

test("an agent's review shows them too, and an item's panel reads them once unfolded (B61)", async ({
  page,
}) => {
  const one = await desk();
  const reviewer = { kind: "Agent", name: "Coordinator" };
  const id = one.issue("Settings page", { reviewer });
  one.deliver(id, -60, { verify, images: recorded(pair("Settings page")) });
  await openDesktop(page, [one.p], twoPages);
  // The page listens for the keys once it has drawn what it loaded.
  await expect(page.getByRole("heading", { name: "Now", exact: true, level: 1 })).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("requests");
  await palette.getByRole("option", { name: /^Requests/ }).click();
  await inbox(page).getByRole("button", { name: "Agent reviews" }).click();
  await inbox(page).locator(".inbox-row").click();
  await expect(small(page, openAfter)).toBeVisible();
  await expect(pictures(details(page))).toContainText(
    "Hub deletes these 7 days after the review ends, unless you keep them.",
  );
  await shot(page, "agent-review");

  // Answered long ago: the panel keeps them folded, and says why one has gone.
  const done = await check(pair("Settings page"));
  const note = "The header still overlaps";
  done.one.act({ type: "return", id: done.id, note, request: done.request } as WorkInput, -50);
  await openDesktop(page, [done.one.p], [twoPages[0] as Sent, { problem: "gone" }]);
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name: "Synth", exact: true })
    .click();
  await view(page)
    .getByRole("navigation", { name: "More about this project" })
    .getByRole("link", { name: /^All work/ })
    .click();
  await view(page).locator(".ticket", { hasText: "Settings page" }).click();
  const panel = view(page).locator(".inspector");
  const fold = panel.getByText("Pictures (2)");
  await expect(fold).toBeVisible();
  await page.clock.runFor(2000);
  expect(await asked(page)).toEqual([]);
  await fold.click();
  await expect(
    pictures(panel).getByRole("button", { name: openBefore, exact: true }),
  ).toBeVisible();
  await expect(pictures(panel)).toContainText(
    "This picture is gone. Hub deletes pictures 7 days after an answer.",
  );
  await shot(page, "panel");
  // Back on Now, nothing is left of them.
  await home(page).click();
  await expect(page.locator(".pictures")).toHaveCount(0);
});
