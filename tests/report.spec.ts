import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runnerImport } from "vite";
import { linkEvent } from "../packages/contracts/links";
import type { FormDesk } from "./fixtures/form-desk";
import {
  everyIssue,
  goTo,
  ideaField,
  issue,
  issuesView,
  openProject,
  projectIssues,
  projectLink,
  ready,
  topBar,
  view,
} from "./fixtures/nav";
import { chunk } from "./fixtures/pictures";
import { suggests } from "./fixtures/suggests";

/* The form where the owner reports a bug or adds an idea (H37, B64). A stubbed desktop answers by
   the rules every write follows. Projects are synthetic, and every picture is made here. */
const at = new Date(2026, 11, 22, 12);
const bar = (page: Page) => page.getByRole("complementary", { name: "Your answers" });
const onProject = (page: Page, name: string | RegExp) => view(page).getByRole("region", { name });
const button = (scope: Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: true });
const form = (page: Page) =>
  page.getByRole("dialog", { name: /^(Report a bug in .|Add an idea$)/ });
const box = (page: Page, name: string) => form(page).getByRole("textbox", { name, exact: true });
const what = (page: Page) => box(page, "What happened?");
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
/**
 * Gives the form a photo as a phone takes it: 5712 × 4284, which phones call 24 megapixels, with a
 * film after the end of its picture. It is made of noise, and in the page, where that is quick.
 */
const phonePhoto = (page: Page, after: string) =>
  page.getByLabel("Pictures of the bug").evaluate(async (input, after) => {
    const on = (width: number, height: number) => {
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width, height });
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("No canvas");
      return { canvas, ctx };
    };
    const tile = on(256, 256);
    const image = tile.ctx.getImageData(0, 0, 256, 256);
    let next = 7;
    for (let i = 0; i < image.data.length; i += 4) {
      next = (Math.imul(next, 1664525) + 1013904223) >>> 0;
      image.data.fill(78 + (next >>> 24) * 0.4, i, i + 3);
      image.data[i + 3] = 255;
    }
    tile.ctx.putImageData(image, 0, 0);
    const { canvas, ctx } = on(5712, 4284);
    ctx.fillStyle = ctx.createPattern(tile.canvas, "repeat") ?? "";
    ctx.fillRect(0, 0, 5712, 4284);
    const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.9));
    const files = new DataTransfer();
    files.items.add(new File([made ?? "", after], "phone.jpg", { type: "image/jpeg" }));
    (input as HTMLInputElement).files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return made?.size ?? 0;
  }, after);
/** The start of a PNG of 81 megapixels. Its header is all Hub ever looks at. */
function huge(): Made {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(9000, 0);
  head.writeUInt32BE(9000, 4);
  head[8] = 8;
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const buffer = Buffer.concat([signature, chunk("IHDR", head), chunk("IDAT"), chunk("IEND")]);
  return { name: "huge.png", mimeType: "image/png", buffer };
}
const heavy = (): Made => ({
  name: "heavy.png",
  mimeType: "image/png",
  buffer: Buffer.alloc(32 * 1024 * 1024 + 1),
});
const tooLarge = "Pictures can be up to 32 MB, 67 megapixels and 32,768 pixels a side.";
const drawing: Made = {
  name: "drawing.png",
  mimeType: "image/png",
  buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
};
const choose = (page: Page, ...files: Made[] | string[]) =>
  page.getByLabel("Pictures of the bug").setInputFiles(files);
/**
 * The same files on the disk, for where one has many megabytes. The browser reads those there by
 * itself. Given as bytes they go to it in a message, which took 7 seconds for 32 MB on a busy
 * computer. What type each has is told by its name.
 */
const onDisk = (...files: Made[]) =>
  files.map(({ name, buffer }) => {
    const path = test.info().outputPath(name);
    writeFileSync(path, buffer);
    return path;
  });
/** What a picture is once it is decoded, the colour near its lower edge, and a digest of every pixel. */
const decoded = (page: Page, bytes: Uint8Array) =>
  page.evaluate(async (encoded) => {
    const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([raw]));
    const { width, height } = bitmap;
    const canvas = document.createElement("canvas");
    Object.assign(canvas, { width, height });
    const ctx = canvas.getContext("2d");
    ctx?.drawImage(bitmap, 0, 0);
    const { data } = ctx?.getImageData(0, 0, width, height) ?? {};
    const colour = [...(ctx?.getImageData(width - 5, height - 5, 1, 1).data ?? [])];
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data ?? new Uint8Array()));
    return { width, height, colour, pixels: [...digest].join() };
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
type Hub = {
  hold: () => void;
  go: (fail?: boolean) => void;
  changed: () => void;
  /** Whether the page has told main last that something is being saved. */
  holds: () => boolean;
};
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
  await page.exposeFunction("hubReport", async (request: { pictures: string[] }) => {
    const result = d.withPictures({
      ...request,
      pictures: request.pictures.map((one) => new Uint8Array(Buffer.from(one, "base64"))),
    });
    await d.slowPictures;
    return result;
  });
  await page.addInitScript(() => {
    const hub = window as unknown as {
      hubProjects: () => Promise<unknown[]>;
      hubWork: (cmd: unknown) => Promise<unknown>;
      hubSettings: (input?: unknown) => Promise<unknown>;
      hubGrants: () => Promise<unknown[]>;
      hubReport: (request: unknown) => Promise<unknown>;
    };
    let changes = 0;
    let holds = false;
    // A file on a drive that doesn't answer.
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function () {
      return this instanceof File && this.name === "stuck.png"
        ? new Promise(() => {})
        : read.call(this);
    };
    // The browser saves a picture whenever the page has nothing else to do, which on a busy machine
    // is up to 7 seconds later. Here it's saved at once, by the same encoder.
    HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
      const [head = "", data = ""] = this.toDataURL(type, quality).split(",");
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      done(new Blob([bytes], { type: head.slice(5, head.indexOf(";")) }));
    };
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
      holds: () => holds,
      portfolio: {
        holding: async ({ saving }: { saving: boolean }) => {
          holds = saving;
        },
        list: async () => ({ version: 2, projects: await hub.hubProjects() }),
        work: (cmd: unknown) => hub.hubWork(cmd),
        planning: async () => [],
        preferences: (input?: unknown) => hub.hubSettings(input),
        checkLocations: async () => ({}),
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
  await ready(page);
}
const hub = (page: Page, what: keyof Hub, fail?: boolean) =>
  page.evaluate(({ what, fail }) => (window as unknown as Hub)[what](fail), { what, fail });
const newIssue = (page: Page) => topBar(page).getByRole("button", { name: "New issue" });
/** Opens the form with New issue, the button it goes back to. It is for the open project. */
async function start(page: Page, kind: "Bug" | "Idea" = "Bug") {
  await newIssue(page).click();
  await topBar(page).getByRole("button", { name: kind, exact: true }).click();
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

test("the owner reports a bug for the open project, and can take it back (B64)", async ({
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
  await goes("You decide what happens next.");
  await expect(form(page)).toContainText(
    "Agents working on this project can open your pictures. Backups only include the ones you keep.",
  );
  await shots(page, "empty");

  // Nothing is sent without words, and the form says what is missing.
  await save(page);
  await expect(form(page).getByRole("alert")).toHaveText("Describe what happened.");
  await expect(what(page)).toBeFocused();
  await expect(what(page)).toHaveAttribute("aria-invalid", "true");
  await what(page).fill("The lamp hums\nOnly at night.");
  await expect(form(page).getByRole("alert")).toHaveCount(0);
  await box(page, "Expected behavior (optional)").fill("It is quiet.");
  await box(page, "Steps to reproduce (optional)").fill("1. Switch it on\n2. Wait");

  // The line under the box is true for who is connected, also when that changes meanwhile.
  await meanwhile(page, () => d.connect());
  await goes("Your coordinator decides what happens next.");
  await priority(page).check();
  await goes("This bug goes to the top of the backlog right away.");
  await priority(page).uncheck();
  await save(page);

  await expect(form(page)).toHaveCount(0);
  await expect(bar(page)).toContainText("Reported as SY-2.");
  await expect(newIssue(page)).toBeFocused();
  expect(d.sent).toMatchObject([
    {
      type: "create",
      fields: {
        title: "The lamp hums",
        description:
          "What happened\nOnly at night.\n\nExpected behavior\nIt is quiet.\n\nSteps to reproduce\n1. Switch it on\n2. Wait",
      },
      suggest: true,
      origin: "report",
    },
  ]);
  await shots(page, "saved");

  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Undone. You can still find SY-2 in Issues by its number.");
  await expect(button(bar(page), "Undo")).toHaveCount(0);
  // Nothing else is to be pressed there. It is found by its number, as the line says.
  await expect(bar(page).getByRole("button", { name: /Open/ })).toHaveCount(0);
  await page.evaluate(
    (name) => window.dispatchEvent(new CustomEvent(name, { detail: "SY-2" })),
    linkEvent,
  );
  await expect(issue(page).getByRole("heading", { name: "The lamp hums" })).toBeFocused();
  await button(bar(page), "Close this message").click();
  await expect(bar(page)).toHaveCount(0);
  // The next bug starts empty.
  await page.keyboard.press("Escape");
  await expect(issue(page)).toHaveCount(0);
  await start(page);
  await expect(what(page)).toHaveValue("");
});

test("a priority stands first in the backlog, and Undo takes it out (B64)", async ({ page }) => {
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
  await expect(bar(page)).toContainText("Added SY-2 to the backlog.");
  await projectIssues(page);
  await issuesView(page, "Backlog");
  const rows = view(page).locator("[data-row] .pick");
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
  const left = form(page).getByRole("alert");
  await expect(left).toContainText(
    "“drawing.png” wasn't added. Pictures have to be PNG, JPEG or WebP, and can't be animated.",
  );
  await expect(left).toContainText(`“huge.png” wasn't added. ${tooLarge}`);
  await choose(page, ...onDisk(web, heavy()));
  await expect(added(page).nth(2).getByRole("img")).toBeVisible();
  await expect(left).toHaveText(`“heavy.png” wasn't added. ${tooLarge}`);
  // One that would be too large as a PNG goes as a JPEG, and a fifth has no room.
  const noise = await drawn(page, "noise.png", "png", true);
  expect(noise.buffer.length).toBeGreaterThan(4 * 1024 * 1024);
  await choose(page, ...onDisk(noise, shotOf));
  await expect(added(page)).toHaveCount(4);
  await expect(added(page).nth(3).getByRole("img")).toHaveAccessibleName("1600 × 1000 pixels");
  await expect(left).toHaveText("“shot.png” wasn't added. A bug can have up to 4 pictures.");
  await expect(form(page)).toContainText("You can add up to 4. Remove one to add another.");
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
  // A screenshot stays as it is, pixel for pixel.
  const shown = await decoded(page, first);
  expect(shown).toMatchObject({ width: 640, height: 400, colour: [0xf6, 0xea, 0xd8, 255] });
  expect(shown).toEqual(await decoded(page, shotOf.buffer));
  expect(await decoded(page, second)).toMatchObject({ width: 480, height: 960 });
  const { colour, ...size } = await decoded(page, third);
  expect(size).toMatchObject({ width: 640, height: 400 });
  // WebP changes a colour a little by itself.
  for (const [i, part] of [0xf6, 0xea, 0xd8].entries())
    expect(Math.abs((colour[i] ?? 0) - part)).toBeLessThan(12);
  await shots(page, "saved-pictures");
});

test("a phone's photo goes in as it comes, made smaller, and one odd file keeps none out (B64)", async ({
  page,
}) => {
  test.slow();
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  const film = `A film from ${street}`;
  const size = await phonePhoto(page, film);
  expect(size).toBeGreaterThan(4 * 1024 * 1024);
  await expect(added(page).getByRole("img")).toBeVisible({ timeout: 60_000 });
  await expect(form(page)).toContainText("Picture 1 was too large, so Hub made it smaller.");
  await expect(form(page).getByRole("alert")).toHaveCount(0);

  // Four more are given at once, and there is room for three. The one that is no picture takes none.
  const shotOf = await drawn(page, "shot.png", "png");
  const longer = { ...shotOf, buffer: Buffer.concat([shotOf.buffer, Buffer.from(film)]) };
  await choose(page, drawing, longer, shotOf, shotOf);
  await expect(added(page).getByRole("img")).toHaveCount(4);
  await expect(form(page).getByRole("alert")).toHaveText(
    "“drawing.png” wasn't added. Pictures have to be PNG, JPEG or WebP, and can't be animated.",
  );
  await shots(page, "smaller");
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-1.");
  const sent = d.reports[0]?.pictures ?? [];
  expect(sent.map(isPng)).toEqual([false, true, true, true]);
  for (const bytes of sent) {
    expect(bytes.length).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect(Buffer.from(bytes).includes(street)).toBe(false);
  }
  const [photo = new Uint8Array(), second = photo] = sent;
  const { width, height } = await decoded(page, photo);
  expect(width * height).toBeLessThanOrEqual(24_000_000);
  // Only as small as it has to be, and as wide for its height as it was.
  expect(width).toBeGreaterThan(2856);
  expect(width / height).toBeCloseTo(4 / 3, 2);
  expect(await decoded(page, second)).toEqual(await decoded(page, shotOf.buffer));
});

test("the focus isn't lost when a picture goes just as the form is drawn for something else (B64)", async ({
  page,
}) => {
  await open(page, await desk());
  await openProject(page);
  await start(page);
  await give(form(page), "drop", [await drawn(page, "one.png", "png")]);
  await expect(added(page)).toHaveCount(1);
  // A file that is held over the form colors it. The button is pressed right as that is drawn,
  // before what React does after it.
  await form(page).evaluate((dialog) => {
    const box = dialog.querySelector(".report-pictures") as HTMLElement;
    const remove = box.querySelector("li button") as HTMLButtonElement;
    const press = new MutationObserver(() => {
      press.disconnect();
      remove.focus();
      remove.click();
    });
    press.observe(box, { attributeFilter: ["data-over"] });
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["x"], "x.png", { type: "image/png" }));
    box.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await expect(added(page)).toHaveCount(0);
  await expect(button(form(page), "Choose a picture")).toBeFocused();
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
  await expect(form(page).getByRole("alert")).toContainText("“drawing.png” wasn't added.");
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
  await start(page, "Idea");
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
  await expect(form(page)).not.toContainText("This is your earlier draft.");
  await what(page).fill("The lamp hums");
  // More than Hub can keep is said and never cut, and isn't sent.
  const steps = box(page, "Steps to reproduce (optional)");
  await steps.fill("x".repeat(8001));
  const long = form(page).getByText("That's 20 characters too long.");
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
  await expect(newIssue(page)).toBeFocused();

  // An idea and another project have a form of their own.
  await start(page, "Idea");
  await expect(box(page, "What's the idea?")).toHaveValue("");
  await save(page, "Close");
  await openProject(page, "Radio");
  await start(page);
  await expect(what(page)).toHaveValue("");
  await expect(added(page)).toHaveCount(0);
  await save(page, "Cancel");
  await openProject(page);
  await start(page);
  await expect(form(page)).toContainText("This is your earlier draft. Cancel clears it.");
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
  await button(form(page), "Save without pictures").click();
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
  await expect(button(form(page), "Adding picture…")).toBeVisible();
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
  await expect(button(form(page), "Adding picture…")).toBeVisible();
  await hub(page, "go", true);
  await expect(form(page).getByRole("alert")).toHaveText([
    "“one.png” wasn't added. Hub couldn't open the file. It may be damaged.",
    "Nothing is saved yet, because a picture couldn't be added. Press Report bug again to go on without it.",
  ]);
  expect([d.reports.length, d.sent.length]).toEqual([1, 0]);
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-2.");
});

test("a bug the owner goes on with while a picture is read waits for another press (B64)", async ({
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
  await expect(button(form(page), "Adding picture…")).toBeVisible();
  const words =
    "You changed something, so nothing has been sent yet. Press Report bug when you're ready.";
  await expect(form(page)).not.toContainText(words);
  await what(page).fill("The lamp hums, and th");
  await expect(form(page)).toContainText(words);
  await expect(button(form(page), "Report bug")).toBeVisible();
  await shots(page, "went-on");
  await hub(page, "go");
  await expect(added(page).getByRole("img")).toBeVisible();
  await what(page).fill("The lamp hums, and then it stops");
  await expect(form(page)).toContainText(words);
  expect([d.sent.length, d.reports.length]).toEqual([0, 0]);
  await save(page);
  await expect(bar(page)).toContainText("Reported as SY-1.");
  expect(d.reports.map(({ pictures }) => pictures.length)).toEqual([1]);
  expect(created(d)).toEqual(["The lamp hums, and then it stops"]);
});

test("a picture that never finishes reading doesn't trap the owner (B64)", async ({ page }) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  const one = await drawn(page, "one.png", "png");
  await choose(page, { ...one, name: "stuck.png" }, one);
  // The one after it is read all the same.
  await expect(added(page)).toHaveText([/Reading…/, /^Picture 2/]);
  await expect(added(page).nth(1).getByRole("img")).toBeVisible();
  const waiting = button(form(page), "Adding picture…");
  for (const how of ["Escape", "Close"]) {
    await save(page);
    await expect(waiting).toBeVisible();
    await expect(form(page)).toContainText(
      "Nothing is sent until every picture is ready. Remove one to go on without it.",
    );
    if (how === "Escape") await shots(page, "waiting");
    if (how === "Escape") await page.keyboard.press("Escape");
    else await save(page, how);
    await expect(form(page)).toHaveCount(0);
    expect(await hub(page, "holds")).toBe(false);
    await start(page);
    await expect(what(page)).toHaveValue("The lamp hums");
    await expect(added(page)).toHaveCount(2);
    await expect(button(form(page), "Report bug")).toBeVisible();
  }
  expect([d.sent, d.reports]).toEqual([[], []]);
  // Without it, the bug goes at once.
  await save(page);
  await expect(waiting).toBeVisible();
  let answer = () => {};
  d.slowPictures = new Promise((done) => {
    answer = done;
  });
  await button(form(page), "Remove picture 1").click();
  await expect(button(form(page), "Saving…")).toBeVisible();
  expect(d.reports.map(({ pictures }) => pictures.length)).toEqual([1]);
  // Now it is on its way: the form stays, and so does the window.
  await page.keyboard.press("Escape");
  await expect(form(page)).toBeVisible();
  expect(await hub(page, "holds")).toBe(true);
  answer();
  await expect(bar(page)).toContainText("Reported as SY-1.");
  expect(await hub(page, "holds")).toBe(false);

  // Cancel works as well, and clears the form.
  await start(page);
  await what(page).fill("The dial sticks");
  await choose(page, { ...one, name: "stuck.png" });
  await save(page);
  await save(page, "Cancel");
  await expect(form(page)).toHaveCount(0);
  await start(page);
  await expect(what(page)).toHaveValue("");
  await expect(added(page)).toHaveCount(0);
});

test("when words were added to a bug that was saved after all, another Enter opens that one (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  d.lost = 2;
  d.unread = true;
  await save(page);
  await expect(form(page).getByRole("alert")).toContainText("Hub couldn't confirm");
  d.unread = false;
  await what(page).fill("The lamp hums at night");
  await button(form(page), "Report bug").focus();
  await page.keyboard.press("Enter");
  await expect(form(page).getByRole("alert")).toContainText(
    "This was already saved as SY-1, without your latest changes.",
  );
  await expect(button(form(page), "Open SY-1")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(form(page)).toHaveCount(0);
  await expect(issue(page)).toContainText("The lamp hums");
  expect(created(d)).toEqual(["The lamp hums"]);
});

test("a bug that was saved after all is named when the form opens again (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page);
  await what(page).fill("The lamp hums");
  await choose(page, await drawn(page, "one.png", "png"));
  await expect(added(page).getByRole("img")).toBeVisible();
  d.replies.push("lost", "no answer");
  d.unread = true;
  await save(page);
  await expect(form(page).getByRole("alert")).toContainText("Hub couldn't confirm");
  await save(page, "Close");
  await meanwhile(page, () => {
    d.unread = false;
  });
  await start(page);
  await expect(form(page)).toContainText("What you wrote here last time was saved as SY-1.");
  await expect(what(page)).toHaveValue("");
  await expect(what(page)).toBeFocused();
  await shots(page, "saved-before");
  await button(form(page), "Open SY-1").click();
  await expect(form(page)).toHaveCount(0);
  await expect(issue(page)).toContainText("The lamp hums");
  expect(created(d)).toEqual(["The lamp hums"]);
});

test("Undo of a bug gives way to the next one, and never drops what others went on with (B64, B166)", async ({
  page,
}) => {
  const d = await desk();
  d.delegate();
  await open(page, d);
  await openProject(page);
  const lines = bar(page).getByRole("status").locator(".answer");
  await start(page);
  await what(page).fill("The lamp hums");
  await save(page);
  await expect(lines).toContainText(["Reported as SY-1."]);
  // Nobody answers, so nobody can say. Undo is still there.
  d.down = 9;
  await button(bar(page), "Undo").click();
  await expect(lines).toContainText(["Hub couldn't confirm that this was undone."]);
  await shots(page, "undo-unsure");
  d.down = 0;
  // This one takes its time, and the owner reports the next bug meanwhile.
  let answer = () => {};
  d.slow = new Promise((done) => {
    answer = done;
  });
  await button(bar(page), "Try again").click();
  await expect(lines).toContainText(["Undoing…"]);
  await start(page);
  await what(page).fill("The dial sticks");
  await choose(page, await drawn(page, "one.png", "png"));
  await save(page);
  await expect(lines).toContainText(["Reported as SY-2."]);
  const [first] = d.p.history.flatMap(({ work }) =>
    work?.type === "create" ? [work.item.id] : [],
  );
  answer();
  await expect.poll(() => d.item(first ?? "").suggestion).toBe("dismissed");
  // What comes of the first one now doesn't take the line of the second.
  await expect(lines).toHaveCount(1);
  await expect(lines).toContainText(["Reported as SY-2."]);
  await expect(button(bar(page), "Undo")).toHaveCount(1);
  await shots(page, "undo-two");

  // A coordinator has accepted it by the time the owner thinks again.
  await meanwhile(page, () => {
    d.connect();
    const bug = d.p.history.flatMap(({ work }) => (work?.type === "create" ? work.item.id : []))[1];
    d.decide(bug ?? "", { outcome: "accept", note: "It sticks here too" }, 2);
  });
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText(
    "Hub kept SY-2, because Coordinator already added it to the plan.",
  );
  await expect(button(bar(page), "Undo")).toHaveCount(0);
  await expect(button(bar(page), "Open SY-2")).toBeVisible();
});

test("a title is suggested for a bug, and stays the owner's to change or take back (B146)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  const suggest = button(form(page), "Suggest a title");
  // Without an AI model to ask there is no such button.
  await start(page);
  await expect(what(page)).toBeFocused();
  await expect(suggest).toHaveCount(0);
  await save(page, "Cancel");
  const title = { kind: "title", title: "The lamp hums at night" };
  const ai = await suggests(page, "title", [
    title,
    title,
    { kind: "error", reason: "quota" },
    { kind: "title", title: "Night hum" },
  ]);
  await start(page);
  const line = form(page).locator(".suggest [role=status]");
  await expect(suggest).toHaveAccessibleDescription(
    "Write something first, then Claude can suggest a title.",
  );
  await expect(suggest).toHaveAttribute("aria-disabled", "true");
  await suggest.click({ force: true });
  await what(page).fill("It hums.\nOnly at night.");
  await expect(line).toHaveText("Sends this text to Claude.");
  await box(page, "Expected behavior (optional)").fill("Quiet.");
  await shots(page, "suggest");
  expect(ai.asked).toEqual([]);
  await suggest.click();
  await expect(line).toHaveText("Asking Claude…");
  await expect
    .poll(() => ai.asked)
    .toEqual([{ action: "title", of: "bug", text: "It hums.\nOnly at night.\n\nQuiet." }]);
  await expect(box(page, "Title")).toHaveCount(0);
  ai.answer();
  await expect(line).toHaveText("Suggested by Claude.");
  await expect(box(page, "Title")).toHaveValue("The lamp hums at night");
  await expect(what(page)).toHaveAccessibleDescription("All of this goes into the description.");
  await shots(page, "suggested");
  // Undo leaves the title to the first line again.
  await button(form(page), "Undo").click();
  await expect(box(page, "Title")).toHaveCount(0);
  await expect(what(page)).toHaveAccessibleDescription("The first line becomes the title.");
  // What they typed since they pressed stays, and the line says what the suggestion was.
  await suggest.click();
  await expect.poll(() => ai.asked.length).toBe(2);
  ai.answer();
  await box(page, "Title").fill("Hum");
  await expect(button(form(page), "Undo")).toHaveCount(0);
  await suggest.click();
  await expect.poll(() => ai.asked.length).toBe(3);
  ai.answer();
  await expect(line).toHaveText(/^This could take you past today's limit\./);
  await suggest.click();
  await expect.poll(() => ai.asked.length).toBe(4);
  await box(page, "Title").fill("Hum at night");
  ai.answer();
  await expect(line).toHaveText(
    "You typed your own title, so Hub kept it. Claude suggested “Night hum”.",
  );
  await expect(box(page, "Title")).toHaveValue("Hum at night");
  await save(page);
  await expect(bar(page)).toContainText("SY-1");
  expect(d.sent).toMatchObject([
    {
      fields: {
        title: "Hum at night",
        description: "What happened\nIt hums.\nOnly at night.\n\nExpected behavior\nQuiet.",
      },
    },
  ]);
});

test("an idea is kept under Ideas, from the form and from the add box (B64, B132)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  await openProject(page);
  await start(page, "Idea");
  await expect(form(page)).toHaveAccessibleName("Add an idea");
  await expect(form(page).getByLabel("Project").locator("option:checked")).toHaveText("Synth");
  await expect(form(page)).toContainText(
    "You'll find it under Ideas. Agents won't work on it until you plan it.",
  );
  await expect(priority(page)).toHaveCount(0);
  await shots(page, "idea");
  await box(page, "What's the idea?").fill("A second voice");
  await box(page, "More details (optional)").fill("An octave up.");
  await save(page, "Add idea");
  await expect(bar(page)).toContainText("Added SY-1 to Ideas.");
  await expect(newIssue(page)).toBeFocused();
  // The page of the epics has it, and the "+" of its ideas adds one as well (B132, B153).
  await projectLink(page, "Epics");
  const ideas = onProject(page, "Ideas");
  const field = await ideaField(page);
  await field.fill("Tape echo");
  await field.press("Enter");
  await expect(ideas).toContainText("A second voice");
  await expect(ideas).toContainText("Tape echo");
  expect(d.sent).toMatchObject([
    { fields: { description: "An octave up." }, suggest: "park", origin: "idea" },
    { fields: { title: "Tape echo" }, suggest: "park", origin: "idea" },
  ]);
  await button(bar(page), "Undo").click();
  await expect(bar(page)).toContainText("Undone. You can still find SY-2 in Issues by its number.");
  await expect(ideas).not.toContainText("Tape echo");
  // It is planned nowhere, and the list says what became of both, whatever their stage is.
  await issuesView(page, "Backlog");
  await expect(view(page)).toContainText("The backlog is empty.");
  await issuesView(page, "List");
  await everyIssue(page);
  const row = (name: string) => view(page).getByRole("row").filter({ hasText: name });
  await expect(row("A second voice")).toContainText("Kept for later");
  await expect(row("Tape echo")).toContainText("Won't do");
});

test("the palette reports for the open project, and asks for one when none is open (B64)", async ({
  page,
}) => {
  const d = await desk();
  await open(page, d);
  const palette = page.getByRole("dialog", { name: "Search" });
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

  await openProject(page);
  await command("Add idea");
  await expect(form(page)).toHaveAccessibleName("Add an idea");
  await expect(form(page).getByLabel("Project").locator("option:checked")).toHaveText("Synth");
});

test("the demo's form takes no pictures, and saves in the browser (B64)", async ({ page }) => {
  await page.goto("/");
  await openProject(page, "Pocket Synth");
  await start(page);
  await expect(form(page).getByRole("group", { name: "Pictures (optional)" })).toHaveCount(0);
  await what(page).fill("The lamp hums");
  await save(page);
  await expect(bar(page)).toContainText(/Reported as [A-Z]+-1\./);
  await goTo(page, "Inbox");
  await expect(view(page)).toContainText("The lamp hums");
});
