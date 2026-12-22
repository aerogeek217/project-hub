import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import type { FormDesk } from "./fixtures/form-desk";
import { chunk } from "./fixtures/pictures";

/* The form where the owner reports a bug or adds an idea (H37, B64). A stubbed desktop answers by
   the rules every write follows. Projects are synthetic, and every picture is made here. */
const at = new Date(2026, 11, 22, 12);
const view = (page: Page) => page.locator("main > .page");
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const onProject = (page: Page, name: string | RegExp) => view(page).getByRole("region", { name });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const form = (page: Page) =>
  page.getByRole("dialog", { name: /^(Report a bug in|Add an idea to) / });
const box = (page: Page, name: string) => form(page).getByRole("textbox", { name, exact: true });
const what = (page: Page) => box(page, "What goes wrong?");
const priority = (page: Page) => form(page).getByRole("checkbox", { name: "This is a priority" });
const added = (page: Page) =>
  form(page).getByRole("list", { name: "Pictures added" }).getByRole("listitem");
const save = (page: Page, name = "Report bug") => button(form(page), name).click();
const small = 360;
/** The form as it stands, wide and narrow. Nothing scrolls sideways in either. */
async function shots(page: Page, name: string) {
  for (const width of [1280, small]) {
    await page.setViewportSize({ width, height: width === small ? 740 : 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const open = form(page);
    if (await open.count()) {
      const over = (dialog: Element) =>
        [dialog, ...dialog.querySelectorAll(".levels-body, .levels-foot")].map(
          (part) => part.scrollWidth - part.clientWidth,
        );
      for (const wider of await open.evaluate(over)) expect(wider).toBeLessThanOrEqual(0);
    }
    const end = width === small ? `-${small}` : "";
    await page.screenshot({ path: `test-results/report-${name}${end}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

type Made = { name: string; mimeType: string; buffer: Buffer };
/** A picture the page draws: 640 × 400, or grey noise that no PNG makes small. */
async function drawn(page: Page, name: string, type: "png" | "webp", noise = false): Promise<Made> {
  const url = await page.evaluate(
    ({ mime, noise }) => {
      const canvas = document.createElement("canvas");
      const [width, height] = noise ? [1600, 1000] : [640, 400];
      Object.assign(canvas, { width, height });
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("No canvas");
      ctx.fillStyle = "#f6ead8";
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = "#1c2b33";
      ctx.font = "600 56px sans-serif";
      ctx.fillText("The lamp hums", 40, 120);
      if (noise) {
        const image = ctx.getImageData(0, 0, width, height);
        let next = 7;
        for (let i = 0; i < image.data.length; i++) {
          next = (Math.imul(next, 1664525) + 1013904223) >>> 0;
          if (i % 4 !== 3) image.data[i] = next >>> 24;
        }
        ctx.putImageData(image, 0, 0);
      }
      return canvas.toDataURL(mime);
    },
    { mime: `image/${type}`, noise },
  );
  expect(url.startsWith(`data:image/${type};`)).toBe(true);
  const buffer = Buffer.from(url.split(",")[1] ?? "", "base64");
  return { name, mimeType: `image/${type}`, buffer };
}
const street = "12 Nowhere Lane";
/** A photo of 960 × 480 taken with the camera on its side, which says where: all of it made up. */
function photo(): Made {
  const jpeg = readFileSync(new URL("./fixtures/solid.jpg", import.meta.url));
  const words = Buffer.from(`${street}\0`, "latin1");
  /** Where the place starts: after the header, three entries and the words. */
  const place = 8 + 2 + 3 * 12 + 4 + words.length;
  const entry = (tag: number, type: number, count: number, value: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt16BE(tag, 0);
    head.writeUInt16BE(type, 2);
    head.writeUInt32BE(count, 4);
    return Buffer.concat([head, value, Buffer.alloc(4 - value.length)]);
  };
  const long = (n: number) => {
    const out = Buffer.alloc(4);
    out.writeUInt32BE(n);
    return out;
  };
  const list = (...entries: Buffer[]) =>
    Buffer.concat([Buffer.from([0, entries.length]), ...entries, long(0)]);
  /** Degrees, minutes and seconds, each as a fraction. */
  const angle = (...parts: number[]) => Buffer.concat(parts.flatMap((n) => [long(n), long(1)]));
  const angles = place + 2 + 4 * 12 + 4;
  const tiff = Buffer.concat([
    Buffer.from("MM\0*", "latin1"),
    long(8),
    list(
      entry(0x010e, 2, words.length, long(8 + 2 + 3 * 12 + 4)),
      entry(0x0112, 3, 1, Buffer.from([0, 6])),
      entry(0x8825, 4, 1, long(place)),
    ),
    words,
    list(
      entry(1, 2, 2, Buffer.from("N\0")),
      entry(2, 5, 3, long(angles)),
      entry(3, 2, 2, Buffer.from("E\0")),
      entry(4, 5, 3, long(angles + 24)),
    ),
    angle(1, 2, 3),
    angle(4, 5, 6),
  ]);
  const said = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(said.length + 2, 2);
  const buffer = Buffer.concat([jpeg.subarray(0, 2), head, said, jpeg.subarray(2)]);
  return { name: "photo.jpg", mimeType: "image/jpeg", buffer };
}
/** The start of a PNG of 30 megapixels. Its header is all Hub ever looks at. */
function huge(): Made {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(6000, 0);
  head.writeUInt32BE(5000, 4);
  head[8] = 8;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const buffer = Buffer.concat([signature, chunk("IHDR", head), chunk("IDAT"), chunk("IEND")]);
  return { name: "huge.png", mimeType: "image/png", buffer };
}
const heavy = (): Made => ({
  name: "heavy.png",
  mimeType: "image/png",
  buffer: Buffer.alloc(16 * 1024 * 1024 + 1),
});
const drawing: Made = {
  name: "drawing.png",
  mimeType: "image/png",
  buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
};
const choose = (page: Page, ...files: Made[]) =>
  page.getByLabel("Pictures of the bug").setInputFiles(files);
/** What a picture is once it is decoded, and the colour near its lower edge. */
const decoded = (page: Page, bytes: Uint8Array) =>
  page.evaluate(async (encoded) => {
    const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([raw]));
    const { width, height } = bitmap;
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width, height });
    const ctx = canvas.getContext("2d");
    ctx?.drawImage(bitmap, 0, 0);
    const colour = [...(ctx?.getImageData(width - 5, height - 5, 1, 1).data ?? [])];
    return { width, height, colour };
  }, Buffer.from(bytes).toString("base64"));
const isPng = (bytes: Uint8Array | undefined) =>
  Buffer.from(bytes ?? []).toString("latin1", 1, 4) === "PNG";

/**
 * Drags files, or some text, over a place and lets go, or pastes them there. Gives whether the
 * page kept the browser from doing its own thing with them: opening a file, or putting in text.
 */
const give = (
  target: Locator,
  how: "drop" | "paste",
  files: Made[],
  text: Record<string, string> = {},
) =>
  target.evaluate(
    (element, { how, files, text }) => {
      const data = new DataTransfer();
      for (const { name, mimeType, encoded } of files) {
        const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
        data.items.add(new File([bytes], name, { type: mimeType }));
      }
      for (const [type, said] of Object.entries(text)) data.setData(type, said);
      const like = { bubbles: true, cancelable: true };
      if (how === "paste")
        return !element.dispatchEvent(
          new ClipboardEvent("paste", { ...like, clipboardData: data }),
        );
      const over = element.dispatchEvent(
        new DragEvent("dragover", { ...like, dataTransfer: data }),
      );
      const drop = element.dispatchEvent(new DragEvent("drop", { ...like, dataTransfer: data }));
      return !over && !drop;
    },
    {
      how,
      text,
      files: files.map(({ name, mimeType, buffer }) => ({
        name,
        mimeType,
        encoded: buffer.toString("base64"),
      })),
    },
  );

/** Vite loads the fixture: Playwright's own loader can't resolve the core modules it builds on. */
async function desk() {
  const { module } = await runnerImport<typeof import("./fixtures/form-desk")>(
    fileURLToPath(new URL("./fixtures/form-desk.ts", import.meta.url)),
    { configFile: false, logLevel: "error" },
  );
  return new module.FormDesk(at);
}
/** What the page has for the test: to hold a picture while it is decoded, and to say that something changed. */
type Hub = { hold: () => void; go: (fail?: boolean) => void; changed: () => void };
async function open(page: Page, d: FormDesk) {
  await page.clock.install({ time: at });
  await page.exposeFunction("hubProjects", () => {
    if (d.unread) throw Error("Nothing answers");
    return d.projects();
  });
  await page.exposeFunction("hubWork", async (cmd: unknown) => {
    const result = d.work(cmd);
    await d.slow;
    return result;
  });
  await page.exposeFunction("hubGrants", () => d.grants());
  await page.exposeFunction("hubSettings", (input?: unknown) => d.settings(input ?? undefined));
  await page.exposeFunction("hubReport", (request: { pictures: string[] }) =>
    d.withPictures({
      ...request,
      pictures: request.pictures.map((one) => new Uint8Array(Buffer.from(one, "base64"))),
    }),
  );
  await page.addInitScript(() => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
      hubSettings: (input?: unknown) => Promise<unknown>;
      hubGrants: () => Promise<unknown[]>;
      hubReport: (request: unknown) => Promise<unknown>;
    };
    let changes = 0;
    let held: Promise<boolean | undefined> | undefined;
    let go: (fail?: boolean) => void = () => {};
    const decode = window.createImageBitmap.bind(window) as (from: Blob) => Promise<ImageBitmap>;
    const encoded = (bytes: Uint8Array) => {
      let text = "";
      for (let i = 0; i < bytes.length; i += 32768)
        text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    };
    /** What Hub reads of a picture that is stored: a plain one. */
    function stored(image: number) {
      const canvas = document.createElement("canvas");
      const [width, height] = [640, 400];
      Object.assign(canvas, { width, height });
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.fillStyle = "#d9efe2";
      ctx?.fillRect(0, 0, width, height);
      const data = canvas.toDataURL("image/png").split(",")[1] ?? "";
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const digest = `${image + 1}`.padStart(64, "0");
      return { bytes, type: "png", width, height, digest, changed: false, kept: "no" };
    }
    Object.assign(window, {
      createImageBitmap: async (from: Blob) => {
        if (await held) throw new DOMException("It can't be decoded", "InvalidStateError");
        return decode(from);
      },
      hold: () => {
        held = new Promise((done) => {
          go = done;
        });
      },
      go: (fail?: boolean) => {
        go(fail);
        held = undefined;
      },
      changed: () => {
        changes++;
      },
      portfolio: {
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings(input),
        checkLocations: async () => ({}),
        usage: async () => 0,
        discover: async () => ({ kind: "watches", roots: [] }),
        inbox: async () => ({ state: { pending: [] } }),
        access: async () => ({ grants: await hub.hubGrants(), events: [], changes }),
        images: async (input: { type: string; image: number; pictures: Uint8Array[] }) =>
          input.type === "report"
            ? hub.hubReport({ ...input, pictures: input.pictures.map(encoded) })
            : { type: "read", picture: stored(input.image) },
      },
    });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Now", exact: true, level: 1 })).toBeVisible();
}
const hub = (page: Page, what: keyof Hub, fail?: boolean) =>
  page.evaluate(({ what, fail }) => (window as unknown as Hub)[what](fail), { what, fail });
async function openProject(page: Page, name = "Synth") {
  await page
    .getByRole("region", { name: "Projects" })
    .getByRole("button", { name, exact: true })
    .click();
  await expect(view(page)).toHaveAccessibleName(name);
}
/** Opens the form from the project's page, by the button it goes back to. */
async function start(page: Page, name = "Report bug") {
  await button(view(page), name).click();
  await expect(form(page)).toBeVisible();
}
/** Something else happens while the page is open, and the page sees it at its next look. */
async function meanwhile(page: Page, write: () => void) {
  write();
  await hub(page, "changed");
  await page.clock.runFor(5000);
}
const created = (d: FormDesk) =>
  d.p.history.flatMap(({ work }) => (work?.type === "create" ? work.item.title : []));

test("the owner reports a bug on the project's page, and can take it back (B64)", async ({
  page,
}) => {
  const d = await desk();
  d.issue("Quiet the supply");
  await open(page, d);
  await openProject(page);
  await start(page);
  await expect(form(page)).toHaveAccessibleName("Report a bug in Synth");
  await expect(what(page)).toBeFocused();
  await expect(what(page)).toHaveAccessibleDescription("The first line becomes the title.");
  const goes = (said: string) => expect(priority(page)).toHaveAccessibleDescription(said);
  await goes("You decide where it goes.");
  await expect(form(page)).toContainText(
    "Agents working on this project can open your pictures. They aren't in backups unless you keep them.",
  );
  await shots(page, "empty");

  // Nothing is sent without words, and the form says what is missing.
  await save(page);
  await expect(form(page).getByRole("alert")).toHaveText("Say what goes wrong first.");
  await expect(what(page)).toBeFocused();
  await expect(what(page)).toHaveAttribute("aria-invalid", "true");
  await what(page).fill("The lamp hums\nOnly at night.");
  await expect(form(page).getByRole("alert")).toHaveCount(0);
  await box(page, "What should happen instead? (optional)").fill("It is quiet.");
  await box(page, "How can someone see it happen? (optional)").fill("1. Switch it on\n2. Wait");

  // The line under the box is true for who is connected, also when that changes meanwhile.
  await meanwhile(page, () => d.connect());
  await goes("An agent finds the work it belongs to.");
  await priority(page).check();
  await goes("It's accepted at once and stands first in Up next.");
  await priority(page).uncheck();
  await save(page);

  await expect(form(page)).toHaveCount(0);
  await expect(bar(page)).toContainText("Reported as SY-2.");
  await expect(button(view(page), "Report bug")).toBeFocused();
  await expect(onProject(page, /^Triage/)).toBeVisible();
  expect(d.sent).toMatchObject([
    {
      type: "create",
      fields: {
        title: "The lamp hums",
        description:
          "What goes wrong\nOnly at night.\n\nWhat should happen\nIt is quiet.\n\nHow to see it happen\n1. Switch it on\n2. Wait",
      },
      suggest: true,
      origin: "report",
    },
  ]);
  await shots(page, "saved");

  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Dropped SY-2. You'll find it in All work.");
  await expect(button(bar(page), "Undo")).toHaveCount(0);
  await button(bar(page), "Open SY-2").click();
  await expect(view(page)).toContainText("The lamp hums");
  await button(bar(page), "Close this message").click();
  await expect(bar(page)).toHaveCount(0);
  // The next bug starts empty.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await start(page);
  await expect(what(page)).toHaveValue("");
});

test("a priority stands first in Up next, and Undo takes it out (B64)", async ({ page }) => {
  const d = await desk();
  d.issue("Quiet the supply");
  await open(page, d);
  await openProject(page);
  await start(page);
  // By keyboard alone. Enter in the box to tick doesn't send the form by accident.
  await page.keyboard.type("Smoke from the plug");
  await priority(page).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(form(page)).toBeVisible();
  await expect(priority(page)).toBeChecked();
  await button(form(page), "Report bug").focus();
  await page.keyboard.press("Enter");
  await expect(bar(page)).toContainText("Added SY-2 to Up next.");
  const rows = view(page).locator(".next-up li .next-main > span:first-child");
  await expect(rows).toHaveText(["Smoke from the plug", "Quiet the supply"]);
  expect(d.sent).toMatchObject([{ first: true, origin: "report" }]);
  await button(bar(page), "Undo").click();
  await expect(rows).toHaveText(["Quiet the supply"]);
});

test("each picture is saved anew before it is sent, with nothing else that was in the file (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  const shotOf = await drawn(page, "shot.png", "png");
  const web = await drawn(page, "web.webp", "webp");
  const taken = photo();
  expect(taken.buffer.includes(street)).toBe(true);
  await choose(page, shotOf, drawing, taken, huge());
  await expect(added(page)).toHaveText([/^Picture 1/, /^Picture 2/]);
  await expect(added(page).nth(0).getByRole("img")).toHaveAccessibleName("640 × 400 pixels");
  // Turned the way the photo was taken, since what says so goes.
  await expect(added(page).nth(1).getByRole("img")).toHaveAccessibleName("480 × 960 pixels");
  await expect(form(page).getByRole("alert")).toHaveText(
    "A picture wasn't added. Hub takes PNG, JPEG and WebP pictures that don't move. A picture wasn't added. Hub takes pictures up to 16 MB, 24 megapixels and 32,768 pixels a side.",
  );
  await choose(page, web, heavy());
  await expect(added(page)).toHaveCount(3);
  await expect(form(page).getByRole("alert")).toHaveText(
    "A picture wasn't added. Hub takes pictures up to 16 MB, 24 megapixels and 32,768 pixels a side.",
  );
  // One that would be too large as a PNG goes as a JPEG, and a fifth has no room.
  const noise = await drawn(page, "noise.png", "png", true);
  expect(noise.buffer.length).toBeGreaterThan(4 * 1024 * 1024);
  await choose(page, noise, shotOf);
  await expect(added(page)).toHaveCount(4);
  await expect(added(page).nth(3).getByRole("img")).toHaveAccessibleName("1600 × 1000 pixels");
  await expect(form(page).getByRole("alert")).toHaveText(
    "A picture wasn't added. A bug can have up to 4 pictures.",
  );
  await expect(form(page)).toContainText("That's all 4. Remove one to add another.");
  await shots(page, "filled");

  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-1.");
  const sent = d.reports[0]?.pictures ?? [];
  expect(sent).toHaveLength(4);
  expect(sent.map(isPng)).toEqual([true, true, true, false]);
  expect([...(sent[3]?.subarray(0, 3) ?? [])]).toEqual([0xff, 0xd8, 0xff]);
  for (const bytes of sent) {
    expect(bytes.length).toBeLessThanOrEqual(4 * 1024 * 1024);
    for (const trace of [street, "Exif", "WEBP"])
      expect(Buffer.from(bytes).includes(trace)).toBe(false);
  }
  const [first = new Uint8Array(), second = first, third = first] = sent;
  expect(await decoded(page, first)).toEqual({
    width: 640,
    height: 400,
    colour: [0xf6, 0xea, 0xd8, 255],
  });
  expect(await decoded(page, second)).toMatchObject({ width: 480, height: 960 });
  const { colour, ...size } = await decoded(page, third);
  expect(size).toEqual({ width: 640, height: 400 });
  // WebP changes a colour a little by itself.
  for (const [i, part] of [0xf6, 0xea, 0xd8].entries())
    expect(Math.abs((colour[i] ?? 0) - part)).toBeLessThan(12);
  await shots(page, "saved-pictures");
});

test("pictures are pasted and dropped, text stays text, and no file opens in the window (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  const one = await drawn(page, "one.png", "png");
  const url = page.url();
  // A screenshot from the clipboard, with the cursor in a field.
  expect(await give(what(page), "paste", [one])).toBe(true);
  await expect(added(page)).toHaveCount(1);
  // Text is left to the browser, also when a program puts a picture of it beside it.
  const words = { "text/plain": "Volt\tAmpere" };
  expect(await give(what(page), "paste", [], words)).toBe(false);
  expect(await give(what(page), "paste", [one], words)).toBe(false);
  // A file is a picture wherever it lands, and text goes into a field.
  expect(await give(form(page), "drop", [one])).toBe(true);
  expect(await give(what(page), "drop", [one])).toBe(true);
  await expect(added(page)).toHaveCount(3);
  expect(await give(what(page), "drop", [], words)).toBe(false);
  expect(await give(form(page), "drop", [], { "text/uri-list": "https://example.invalid/" })).toBe(
    true,
  );
  expect(await give(button(form(page), "Report bug"), "drop", [drawing])).toBe(true);
  await expect(form(page).getByRole("alert")).toContainText("A picture wasn't added.");
  await expect(added(page)).toHaveCount(3);
  expect(page.url()).toBe(url);

  // Focus goes to the next Remove, and to the button that adds one after the last.
  await button(form(page), "Remove picture 3").click();
  await expect(button(form(page), "Remove picture 2")).toBeFocused();
  await button(form(page), "Remove picture 1").click();
  await expect(button(form(page), "Remove picture 1")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(added(page)).toHaveCount(0);
  await expect(button(form(page), "Choose a picture")).toBeFocused();
  await save(page, "Close");

  // An idea has no pictures. A file dropped there opens nowhere either.
  await start(page, "Add idea");
  await expect(form(page).getByRole("group", { name: "Pictures (optional)" })).toHaveCount(0);
  expect(await give(form(page), "drop", [one])).toBe(true);
  expect(page.url()).toBe(url);
  expect([d.sent, d.reports]).toEqual([[], []]);
});

test("what was typed and the pictures are still there when the form was closed (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await expect(form(page)).not.toContainText("This is what you had here before.");
  await what(page).fill("The lamp hums");
  // More than Hub can keep is said and never cut, and isn't sent.
  const steps = box(page, "How can someone see it happen? (optional)");
  await steps.fill("x".repeat(8001));
  const long = form(page).getByText("That's 22 characters more than Hub can keep.");
  await expect(long).toBeVisible();
  await save(page);
  await expect(long).toBeVisible();
  await steps.fill("");
  await expect(long).toHaveCount(0);
  await priority(page).check();
  await choose(page, await drawn(page, "one.png", "png"));
  await expect(added(page).getByRole("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(form(page)).toHaveCount(0);
  await expect(button(view(page), "Report bug")).toBeFocused();

  // An idea and another project have a form of their own.
  await start(page, "Add idea");
  await expect(box(page, "What's the idea?")).toHaveValue("");
  await save(page, "Close");
  await page.getByRole("banner").getByRole("link", { name: /^Now/ }).click();
  await openProject(page, "Radio");
  await start(page);
  await expect(what(page)).toHaveValue("");
  await expect(added(page)).toHaveCount(0);
  await save(page, "Cancel");
  await page.getByRole("banner").getByRole("link", { name: /^Now/ }).click();
  await openProject(page);
  await start(page);
  await expect(form(page)).toContainText("This is what you had here before. Cancel clears it.");
  await expect(what(page)).toHaveValue("The lamp hums");
  await expect(priority(page)).toBeChecked();
  await expect(added(page).getByRole("img")).toBeVisible();
  await save(page, "Cancel");
  await expect(form(page)).toHaveCount(0);
  await start(page);
  await expect(what(page)).toHaveValue("");
  await expect(priority(page)).not.toBeChecked();
  await expect(added(page)).toHaveCount(0);
  expect([d.sent, d.reports]).toEqual([[], []]);
});

test("a save nobody answered for can be sent again and makes one bug (B64)", async ({ page }) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  await choose(page, await drawn(page, "one.png", "png"));
  await expect(added(page).getByRole("img")).toBeVisible();
  // It is saved, but the answer is lost, the next one too, and nothing can be read.
  d.replies.push("lost", "no answer");
  d.unread = true;
  await save(page);
  const unsure = "Hub couldn't confirm that this was saved. Try again: it's never saved twice.";
  await expect(form(page).getByRole("alert")).toHaveText(unsure);
  await expect(what(page)).toHaveValue("The lamp hums");
  await expect(added(page)).toHaveCount(1);
  d.unread = false;
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-1.");
  expect(new Set(d.reports.map(({ id }) => id)).size).toBe(1);
  expect(created(d)).toEqual(["The lamp hums"]);

  // The same without pictures.
  await start(page);
  await what(page).fill("The dial sticks");
  d.lost = 2;
  d.unread = true;
  await save(page);
  await expect(form(page).getByRole("alert")).toHaveText(unsure);
  d.unread = false;
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-2.");
  expect(created(d)).toEqual(["The lamp hums", "The dial sticks"]);
});

test("a taken name gets another one, and without a picture folder the bug goes without pictures (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  await choose(page, await drawn(page, "one.png", "png"));
  await expect(added(page).getByRole("img")).toBeVisible();
  d.replies.push("taken");
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-1.");
  expect(new Set(d.reports.map(({ id }) => id)).size).toBe(2);
  expect(created(d)).toEqual(["The lamp hums"]);

  await start(page);
  await what(page).fill("The dial sticks");
  await choose(page, await drawn(page, "two.png", "png"));
  await expect(added(page).getByRole("img")).toBeVisible();
  d.replies.push("inside-project");
  await save(page);
  await expect(form(page).getByRole("alert")).toContainText(
    "You can still report the bug without pictures.",
  );
  await expect(added(page)).toHaveCount(1);
  await shots(page, "refused");
  await button(form(page), "Report it without the pictures").click();
  await expect(bar(page)).toContainText("Reported as SY-2.");
  expect(d.sent).toMatchObject([{ fields: { title: "The dial sticks" }, origin: "report" }]);
  expect(created(d)).toEqual(["The lamp hums", "The dial sticks"]);
});

test("a picture that is still being read is waited for, and never left out unsaid (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  const one = await drawn(page, "one.png", "png");
  await hub(page, "hold");
  await choose(page, one);
  await expect(added(page)).toHaveText(/Reading…/);
  await save(page);
  await expect(button(form(page), "Waiting for a picture…")).toBeVisible();
  // It can't be closed while it saves.
  await page.keyboard.press("Escape");
  await expect(form(page)).toBeVisible();
  expect(d.reports).toHaveLength(0);
  await hub(page, "go");
  await expect(bar(page)).toContainText("Reported as SY-1.");
  expect(d.reports.map(({ pictures }) => pictures.length)).toEqual([1]);

  // One that can't be opened keeps the bug from going out without it.
  await start(page);
  await what(page).fill("The dial sticks");
  await hub(page, "hold");
  await choose(page, one);
  await save(page);
  await expect(button(form(page), "Waiting for a picture…")).toBeVisible();
  await hub(page, "go", true);
  await expect(form(page).getByRole("alert")).toHaveText([
    "A picture wasn't added. It can't be opened. The file may be damaged.",
    "Nothing is saved yet, because a picture couldn't be added. Press Report bug again to go on without it.",
  ]);
  expect([d.reports.length, d.sent.length]).toEqual([1, 0]);
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-2.");
});

test("an idea is kept under Ideas, from the form and from the add box (B64)", async ({ page }) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page, "Add idea");
  await expect(form(page)).toHaveAccessibleName("Add an idea to Synth");
  await expect(form(page)).toContainText(
    "It's kept under Ideas. No agent works on it until you accept it.",
  );
  await expect(priority(page)).toHaveCount(0);
  await shots(page, "idea");
  await box(page, "What's the idea?").fill("A second voice");
  await box(page, "More about it (optional)").fill("An octave up.");
  await save(page, "Add idea");
  await expect(bar(page)).toContainText("Added SY-1 to Ideas.");
  await expect(button(view(page), "Add idea")).toBeFocused();
  const ideas = onProject(page, "Ideas");
  await expect(ideas).toContainText("A second voice");
  await view(page).getByLabel("Add to project").fill("Tape echo");
  await button(view(page), "Add").click();
  await expect(ideas).toContainText("Tape echo");
  await expect(onProject(page, "Up next")).not.toContainText("Tape echo");
  expect(d.sent).toMatchObject([
    { fields: { description: "An octave up." }, suggest: "park", origin: "idea" },
    { fields: { title: "Tape echo" }, suggest: "park", origin: "idea" },
  ]);
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Dropped SY-1. You'll find it in All work.");
  await expect(ideas).not.toContainText("A second voice");
});

test("the palette reports for the open project, and asks for one when none is open (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const command = async (name: string) => {
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill(name);
    await palette.getByRole("combobox").press("Enter");
  };
  await command("Report bug");
  const asks = page.getByRole("dialog", { name: "Which project has the bug?" });
  await expect(asks.getByRole("combobox")).toBeFocused();
  await expect(asks.getByRole("option")).toHaveText([/^Synth\s*SY$/, /^Radio\s*RA$/]);
  await page.screenshot({ path: "test-results/report-which.png" });
  await page.keyboard.press("Escape");
  await expect(asks).toHaveCount(0);
  await expect(form(page)).toHaveCount(0);

  await command("Report bug");
  await asks.getByRole("combobox").fill("rad");
  await expect(asks.getByRole("option")).toHaveCount(1);
  await asks.getByRole("combobox").press("Enter");
  await expect(form(page)).toHaveAccessibleName("Report a bug in Radio");
  await expect(what(page)).toBeFocused();
  await what(page).fill("The dial sticks");
  await save(page);
  await expect(bar(page)).toContainText("Reported as RA-1.");
  await button(bar(page), "Open RA-1").click();
  await expect(view(page)).toContainText("The dial sticks");

  await page.getByRole("banner").getByRole("link", { name: /^Now/ }).click();
  await openProject(page);
  await command("Add idea");
  await expect(form(page)).toHaveAccessibleName("Add an idea to Synth");
});

test("the demo's form takes no pictures, and saves in the browser (B64)", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  await start(page);
  await expect(form(page).getByRole("group", { name: "Pictures (optional)" })).toHaveCount(0);
  await what(page).fill("The lamp hums");
  await save(page);
  await expect(bar(page)).toContainText(/Reported as [A-Z]+-1\./);
  await expect(onProject(page, /^Triage/)).toContainText("The lamp hums");
});
