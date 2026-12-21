import { expect, type Page, test } from "@playwright/test";

/* B66: Docs from linked folders, with a stubbed desktop bridge and synthetic data only. */
const view = (page: Page) => page.locator("main > .page");
const links = (page: Page) =>
  view(page).getByRole("navigation", { name: "More about this project" });
const openFromNow = (page: Page, name: string) =>
  page.getByRole("region", { name: "Projects" }).getByRole("button", { name, exact: true }).click();

const at = "2026-12-20T12:00:00.000Z";
const hex = (n: number) => n.toString(16).padStart(32, "0");
const ids = {
  readme: hex(1),
  adr: hex(2),
  hostile: hex(3),
  big: hex(4),
  gone: hex(5),
  lamp: hex(6),
  other: hex(7),
  slow: hex(8),
};
const hostile = [
  "# Hostile sample",
  "<script>window.pwned = 1</script>",
  '<img src="https://tracker.invalid/raw.png" onerror="window.pwned = 2">',
  "[Click me](javascript:window.pwned=3) and [the ADR](docs/adr/0001-inert.md)",
  "![remote pixel](https://tracker.invalid/pixel.png)",
].join("\n\n");

/**
 * Two projects with linked folders, one without, and a stub that records every docs call.
 * With `slow`, Synth also has a document that takes seconds to format.
 */
async function bridge(page: Page, options: { slow?: boolean } = {}) {
  const { defaults } = await import("../packages/contracts/preferences");
  const location = (path: string, kind: "folder" | "git" = "folder") => ({
    id: crypto.randomUUID(),
    kind,
    path,
    platform: "linux",
    rootDevice: "1",
    device: "1",
    fileId: crypto.randomUUID(),
  });
  const make = (title: string, key: string, locations: unknown[], note?: string) => {
    const fields = { title, status: "Active", key };
    const history: unknown[] = [{ before: null, after: fields, revision: 1, actor: "Owner", at }];
    if (note)
      history.push({
        before: fields,
        after: fields,
        revision: 2,
        actor: "Owner",
        at,
        work: {
          type: "document",
          document: {
            id: crypto.randomUUID(),
            revision: 2,
            kind: "Decision",
            title: note,
            body: "Render every note inertly.",
            source: 1,
          },
        },
      });
    return { ...fields, id: crypto.randomUUID(), revision: history.length, locations, history };
  };
  const repo = location("/work/pocket-synth", "git");
  const old = location("/media/old-drive/synth-notes");
  const cloud = location("/home/me/OneDrive/lamp");
  const synth = make("Synth", "SY", [repo, old], "Inert decision");
  const lamp = make("Lamp", "LA", [cloud]);
  const radio = make("Radio", "RA", []);
  await page.addInitScript(
    ({ projects, synthId, lampId, prefs, ids, hostile, slow, repo, old, cloud }) => {
      const calls: Record<string, unknown>[] = [];
      const doc = (id: string, locationId: string, path: string, title: string, more = {}) => ({
        id,
        locationId,
        path,
        title,
        headings: [] as string[],
        size: 2048,
        modifiedAt: Date.now() - 3 * 86_400_000,
        ...more,
      });
      const synthIndex = (refresh: boolean) => ({
        projectId: synthId,
        builtAt: Date.now(),
        locations: [
          {
            locationId: repo,
            state: refresh ? "slow" : "available",
            refused: [
              { path: "docs/secret.md", reason: "link" },
              { path: "evil\uFFFDgnp.md", reason: "name" },
            ],
            limited: refresh,
          },
          { locationId: old, state: "offline", refused: [], limited: false },
        ],
        docs: [
          doc(ids.readme, repo, "README.md", "Pocket Synth", { headings: ["Build"] }),
          doc(ids.adr, repo, "docs/adr/0001-inert.md", "Inert notes"),
          doc(ids.hostile, repo, "docs/hostile.md", "Hostile sample"),
          doc(ids.big, repo, "docs/big.md", "Big log", { size: 600 * 1024, tooLarge: true }),
          doc(ids.gone, repo, "docs/gone.md", "Moved away"),
          ...(slow ? [doc(ids.slow, repo, "docs/slow.md", "Slow sample")] : []),
        ],
        limited: refresh,
      });
      const texts: Record<string, string> = {
        [ids.readme]: "# Pocket Synth\n\n## Build\n\nSolder the board.",
        [ids.adr]: "# Inert notes\n\nLinks stay text.",
        [ids.hostile]: hostile,
        // Nested emphasis that marked takes seconds to format: about 250 KB.
        [ids.slow]: `${"*a ".repeat(300)}b${" a*".repeat(300)}\n\n`.repeat(138),
      };
      const answer = (input: Record<string, unknown>) => {
        if (input.type === "list")
          return input.projectId === lampId
            ? {
                type: "list",
                index: {
                  projectId: lampId,
                  builtAt: Date.now(),
                  locations: [
                    {
                      locationId: cloud,
                      state: "available",
                      synced: "OneDrive",
                      refused: [],
                      limited: false,
                    },
                  ],
                  docs: [],
                  limited: false,
                },
              }
            : { type: "list", index: synthIndex(!!input.refresh) };
        if (input.type === "read") {
          const text = texts[String(input.id)];
          return text
            ? { type: "read", doc: { id: input.id, text, size: text.length, modifiedAt: 1 } }
            : { type: "read", problem: "gone" };
        }
        const query = String(input.query);
        const hits = query.includes("inert")
          ? [
              {
                projectId: synthId,
                id: ids.adr,
                title: "Inert notes",
                path: "docs/adr/0001-inert.md",
              },
            ]
          : query.includes("hinge")
            ? [{ projectId: lampId, id: ids.lamp, title: "Lamp hinge", path: "README.md" }]
            : [];
        return { type: "search", hits, searched: 1 };
      };
      Object.assign(window, {
        docsCalls: calls,
        portfolio: {
          list: async () => ({ version: 2, projects }),
          planning: async () => [],
          preferences: async () => prefs,
          checkLocations: async (id: string) =>
            Object.fromEntries(
              (projects.find((p) => p.id === id)?.locations ?? []).map((l) => [
                (l as { id: string }).id,
                "available",
              ]),
            ),
          access: async () => null,
          usage: async () => 0,
          discover: async () => ({ kind: "watches", roots: [] }),
          destinations: async () => ({ kind: "places", places: [] }),
          docs: async (input: Record<string, unknown>) => {
            calls.push(input);
            // An older search that answers late must not replace a newer one.
            if (String(input.query).includes("hinge"))
              await new Promise((resolve) => setTimeout(resolve, 600));
            // Refresh takes a moment, so the page shows that it is reading.
            if (input.refresh) await new Promise((resolve) => setTimeout(resolve, 400));
            return answer(input);
          },
        },
      });
    },
    {
      projects: [synth, lamp, radio],
      synthId: synth.id,
      lampId: lamp.id,
      prefs: defaults(),
      ids,
      hostile,
      slow: !!options.slow,
      repo: repo.id,
      old: old.id,
      cloud: cloud.id,
    },
  );
  return { synth, lamp, radio };
}
const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { docsCalls: Record<string, unknown>[] }).docsCalls);

test("Docs lists linked-folder docs by folder with their states, reads one and refreshes", async ({
  page,
}) => {
  const { synth } = await bridge(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await openFromNow(page, "Synth");
  const d = view(page);
  // Hub cannot count folder docs without reading the folders, so the link has no count.
  const docsLink = links(page).getByRole("link", { name: "Docs", exact: true });
  await expect(docsLink).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await docsLink.click();
  await expect(d.getByRole("heading", { name: "From linked folders" })).toBeVisible();
  await expect(d.getByRole("heading", { name: "Notes in Hub" })).toBeVisible();
  await expect(d.getByLabel("Search knowledge")).toBeVisible();
  const repo = d.getByRole("region", { name: "pocket-synth · Git repository" });
  await expect(repo.getByRole("heading", { level: 4 })).toHaveText([
    "Top level",
    "docs",
    "docs/adr",
  ]);
  await expect(repo.locator(".doc-row")).toHaveText([
    /Pocket Synth\s*README\.md/,
    /Big log\s*big\.md · too large to show/,
    /Moved away\s*gone\.md/,
    /Hostile sample\s*hostile\.md/,
    /Inert notes\s*0001-inert\.md/,
  ]);
  await expect(d.getByRole("region", { name: "synth-notes · Folder" })).toContainText(
    "Drive offline. Not read.",
  );
  await repo.getByText("Left out (2)").click();
  await expect(repo.locator(".doc-left-out li")).toHaveText([
    "docs/secret.md · a link",
    "evil\uFFFDgnp.md · a name Hub won't read",
  ]);

  // Opening a doc is a Back step; Escape returns focus to the doc that was opened.
  const readme = repo.getByRole("button", { name: /^Pocket Synth/ });
  await readme.click();
  const reader = d.locator(".doc-reader");
  await expect(reader.getByRole("heading", { level: 3, name: "Pocket Synth" })).toBeFocused();
  await expect(reader).toContainText("README.md · 2 KiB · changed 3 days ago");
  await expect(reader).toContainText("Solder the board.");
  await expect(readme).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
  await expect(readme).toBeFocused();

  // Too large is never read; a gone document says so.
  await repo.getByRole("button", { name: /^Big log/ }).click();
  await expect(reader).toContainText("Too large to show here (600 KiB). Open it in your editor.");
  await repo.getByRole("button", { name: /^Moved away/ }).click();
  await expect(reader.getByRole("alert")).toHaveText(/no longer there/);
  // Back shows the previous doc again and returns focus to the doc that was opened.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(reader).toContainText("Too large to show here");
  await expect(repo.getByRole("button", { name: /^Moved away/ })).toBeFocused();

  // Refresh reads again: this time the folder was slow and the list limited.
  await d.getByRole("button", { name: "Refresh" }).click();
  await expect(d.getByRole("status")).toHaveText("Reading docs from linked folders…");
  await expect(d.getByRole("button", { name: "Refresh" })).toBeDisabled();
  await expect(repo).toContainText("Reading took too long. Showing what was read in time.");
  await expect(d).toContainText("Some folders are too large to read in full");

  // A cloud-synced location is read when Docs opens, and says why the palette leaves it alone.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("lamp");
  await page.keyboard.press("Enter");
  await links(page).getByRole("link", { name: "Docs", exact: true }).click();
  await expect(d.getByRole("region", { name: "lamp · Folder" })).toContainText(
    "This folder is in OneDrive. Hub reads it only when you open Docs, because reading can download files.",
  );
  await expect(d).toContainText("No docs found.");

  const sent = await calls(page);
  expect(sent).toEqual([
    { type: "list", projectId: synth.id },
    { type: "read", projectId: synth.id, id: ids.readme },
    { type: "read", projectId: synth.id, id: ids.gone },
    { type: "list", projectId: synth.id, refresh: true },
    { type: "list", projectId: expect.any(String) },
  ]);
  expect(sent.some((c) => c.id === ids.big)).toBe(false);
});

test("hostile Markdown in a linked doc renders inertly and loads nothing", async ({ page }) => {
  await bridge(page);
  const remote: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("tracker.invalid")) remote.push(r.url());
  });
  await page.goto("/");
  await openFromNow(page, "Synth");
  await links(page).getByRole("link", { name: "Docs", exact: true }).click();
  const d = view(page);
  await d.getByRole("button", { name: /^Hostile sample/ }).click();
  const reader = d.locator(".doc-reader");
  await expect(reader.getByRole("heading", { level: 3, name: "Hostile sample" })).toBeFocused();
  await expect(reader).toContainText("<script>window.pwned = 1</script>");
  await expect(reader).toContainText('<img src="https://tracker.invalid/raw.png"');
  await expect(reader).toContainText("Click me (javascript:window.pwned=3)");
  await expect(reader).toContainText("the ADR (docs/adr/0001-inert.md)");
  await expect(reader).toContainText("[image: remote pixel]");
  expect(await reader.locator("script, img, a, iframe").count()).toBe(0);
  const url = page.url();
  await reader.getByText("Click me").click();
  await reader.getByText("the ADR").click();
  expect(page.url()).toBe(url);
  await expect(reader.getByRole("heading", { level: 3, name: "Hostile sample" })).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { pwned?: number }).pwned),
  ).toBeUndefined();
  expect(remote).toEqual([]);
});

test("a document too slow to format is shown as written, and the window stays usable", async ({
  page,
}) => {
  await bridge(page, { slow: true });
  // Shorten the two-second limit, so the document is slow whatever the machine.
  await page.addInitScript(() => Object.assign(window, { hubFormatMs: 300 }));
  await page.goto("/");
  await openFromNow(page, "Synth");
  await links(page).getByRole("link", { name: "Docs", exact: true }).click();
  const d = view(page);
  await d.getByRole("button", { name: /^Slow sample/ }).click();
  const reader = d.locator(".doc-reader");
  await expect(reader.getByRole("heading", { level: 3, name: "Slow sample" })).toBeFocused();
  await expect(reader).toContainText(
    "This document took too long to format, so it is shown as written.",
  );
  await expect(reader.locator("pre.doc-plain")).toContainText("*a *a *a");
  expect(await reader.locator("em").count()).toBe(0);
  // With the usual limit back, another document formats as before.
  await page.evaluate(() => Object.assign(window, { hubFormatMs: undefined }));
  await d.getByRole("button", { name: /^Inert notes/ }).click();
  await expect(reader.getByRole("heading", { level: 3, name: "Inert notes" })).toBeFocused();
  await expect(reader.locator(".doc-text")).toContainText("Links stay text.");
  await expect(reader).not.toContainText("took too long");
});

test("the palette finds indexed docs and notes, opens the reader, and Back restores focus", async ({
  page,
}) => {
  const { synth } = await bridge(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await openFromNow(page, "Synth");
  const docsLink = links(page).getByRole("link", { name: "Docs", exact: true });
  await docsLink.focus();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  // Under three characters nothing is asked.
  await input.fill("in");
  await page.waitForTimeout(300);
  expect(await calls(page)).toEqual([]);
  // A slow answer for an older query is dropped for the newer one.
  await input.fill("hinge");
  await page.waitForTimeout(250);
  await input.fill("inert");
  const doc = palette.getByRole("option", { name: /Inert notes\s*Doc · Synth/ });
  const note = palette.getByRole("option", { name: /Inert decision\s*Note · Synth/ });
  await expect(doc).toBeVisible();
  await expect(note).toBeVisible();
  await page.waitForTimeout(700);
  await expect(palette.getByRole("option", { name: /Lamp hinge/ })).toHaveCount(0);
  // Docs rows come after projects and items, before commands.
  const options = await palette.getByRole("option").allTextContents();
  expect(options.findIndex((o) => o.includes("Inert notes"))).toBeLessThan(
    options.findIndex((o) => o.includes("Inert decision")),
  );
  await input.press("Enter");
  await expect(palette).toHaveCount(0);
  const d = view(page);
  const reader = d.locator(".doc-reader");
  await expect(reader.getByRole("heading", { level: 3, name: "Inert notes" })).toBeFocused();
  await expect(reader).toContainText("Links stay text.");
  await expect(d.getByRole("link", { name: "Docs", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.keyboard.press("Escape");
  await expect(reader).toHaveCount(0);
  await expect(links(page).getByRole("link", { name: "Docs", exact: true })).toBeFocused();

  // A note opens Docs with that note selected.
  await page.keyboard.press("Control+k");
  await input.fill("inert decision");
  await note.click();
  await expect(d.locator(".inspector")).toContainText("Render every note inertly.");

  // The palette sends only the query and the open project: never a path, never a list.
  const sent = await calls(page);
  for (const call of sent.filter((c) => c.type === "search"))
    expect(Object.keys(call).sort()).toEqual(["projectId", "query", "type"]);
  const searches = sent.filter((c) => c.type === "search");
  expect(searches.slice(0, 2).map((c) => [c.query, c.projectId])).toEqual([
    ["hinge", synth.id],
    ["inert", synth.id],
  ]);
  expect(searches.every((c) => c.projectId === synth.id)).toBe(true);
});

test("at 360 pixels the reader stacks above the list without sideways scrolling", async ({
  page,
}) => {
  await bridge(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await openFromNow(page, "Synth");
  await links(page).getByRole("link", { name: "Docs", exact: true }).click();
  const d = view(page);
  await d.getByRole("button", { name: /^Hostile sample/ }).click();
  const reader = d.locator(".doc-reader");
  await expect(reader).toContainText("[image: remote pixel]");
  const [r, list] = await Promise.all([
    reader.boundingBox(),
    d.locator(".doc-locations").boundingBox(),
  ]);
  expect(r && list && r.y + r.height <= list.y).toBe(true);
  expect(r && r.x >= 0 && r.x + r.width <= 360).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({ path: "test-results/docs-narrow.png", fullPage: true });
});

test("the browser demo keeps Hub's notes and says the desktop app reads linked folders", async ({
  page,
}) => {
  await page.goto("/");
  await openFromNow(page, "Pocket Synth");
  const d = view(page);
  await links(page)
    .getByRole("link", { name: /^Docs \(\d+\)$/ })
    .click();
  await expect(d.getByLabel("Search knowledge")).toBeVisible();
  await expect(d).not.toContainText("Docs from linked folders");
  await links(page).getByRole("link", { name: "Details and locations" }).click();
  await d.getByRole("button", { name: "Add folder" }).click();
  await d.getByLabel("Sample location").selectOption("Design");
  await d.getByRole("button", { name: "Confirm attachment" }).click();
  await expect(d.getByText("D:\\Studio\\Design")).toBeVisible();
  await links(page)
    .getByRole("link", { name: /^Docs \(\d+\)$/ })
    .click();
  await expect(d.getByText("Docs from linked folders are read by the desktop app.")).toBeVisible();
  await expect(d.getByRole("heading", { name: "Notes in Hub" })).toBeVisible();
  await expect(d.getByLabel("Search knowledge")).toBeVisible();
  await expect(d.locator(".doc-row")).toHaveCount(0);
});
