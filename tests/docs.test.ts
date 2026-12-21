import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { docsSource } from "../apps/desktop/docs";
import {
  type DocsIndex,
  docLimits,
  docPath,
  docPathLength,
  docsIndex,
  docsRequest,
  docsResult,
} from "../packages/contracts/docs";
import type { Location } from "../packages/contracts/locations";
import {
  docGroups,
  docOutline,
  docPathRule,
  docSearch,
  docVerdict,
  plainName,
} from "../packages/core/docs";
import { docIdOf, indexDocs, readDoc } from "../packages/platform/docs";
import { inspectLocation } from "../packages/platform/locations";

/* B66: synthetic folders under the system temp folder only. No real project is read. */
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
/** A temporary folder by its real path, since macOS keeps temp under a link. */
function temp() {
  const r = realpathSync(mkdtempSync(join(tmpdir(), "hub-docs-")));
  roots.push(r);
  return r;
}
function put(root: string, rel: string, text = `# ${rel}\n`) {
  const path = join(root, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
const paths = (index: DocsIndex) => index.docs.map((d) => d.path).sort();
const refused = (index: DocsIndex, at = 0) =>
  (index.locations[at]?.refused ?? []).map((r) => `${r.path} ${r.reason}`).sort();
/** Every name, size, time and content under a folder, to show reading changed nothing. */
function tree(path: string): string[] {
  return readdirSync(path, { withFileTypes: true, recursive: true })
    .map((e) => {
      const full = join(e.parentPath, e.name);
      if (e.isSymbolicLink()) return `${full} link`;
      const s = statSync(full);
      const body = e.isFile() ? createHash("sha256").update(readFileSync(full)).digest("hex") : "";
      return `${full} ${s.size} ${s.mtimeMs} ${body}`;
    })
    .sort();
}

test("the limits are the ones SECURITY and the plan quote", () => {
  expect(docLimits).toEqual({
    documents: 300,
    folders: 500,
    entries: 2000,
    docDepth: 4,
    readmeDepth: 2,
    headBytes: 64 * 1024,
    projectBytes: 16 * 1024 * 1024,
    showBytes: 256 * 1024,
    headings: 32,
    headingLength: 120,
    milliseconds: 20_000,
    refused: 50,
  });
});

test("what counts as a doc: top-level Markdown, nested READMEs and docs folders, within depth", async () => {
  const repo = temp();
  for (const rel of [
    "README.md",
    "ARCHITECTURE.md",
    "notes.markdown",
    "CHANGELOG.MD",
    "packages/core/README.md",
    "packages/README.markdown",
    "docs/guide.md",
    "docs/adr/0040-inert.md",
    "Design/sketch.md",
    "rfcs/a/b/c/deep.md",
  ])
    put(repo, rel);
  for (const rel of [
    "LICENSE",
    "package.json",
    "src/notes.md",
    "src/index.ts",
    "packages/core/src/README.md",
    "packages/core/notes.md",
    "docs/a/b/c/d/too-deep.md",
    "docs/image.png",
    ".github/README.md",
    ".hidden.md",
    "node_modules/pkg/README.md",
    "dist/README.md",
    "vendor/README.md",
    "target/README.md",
  ])
    put(repo, rel);
  const location = await inspectLocation(repo, "folder");
  const before = tree(repo);
  const index = await indexDocs("p1", [location]);
  expect(paths(index)).toEqual(
    [
      "ARCHITECTURE.md",
      "CHANGELOG.MD",
      "Design/sketch.md",
      "README.md",
      "docs/adr/0040-inert.md",
      "docs/guide.md",
      "notes.markdown",
      "packages/README.markdown",
      "packages/core/README.md",
      "rfcs/a/b/c/deep.md",
    ].sort(),
  );
  expect(index.locations).toEqual([
    { locationId: location.id, state: "available", refused: [], limited: false },
  ]);
  expect(index.limited).toBe(false);
  // IDs are opaque, stable across rebuilds and carry no path.
  const again = await indexDocs("p1", [location]);
  expect(again.docs.map((d) => d.id)).toEqual(index.docs.map((d) => d.id));
  for (const doc of index.docs) {
    expect(doc.id).toMatch(/^[a-f0-9]{32}$/);
    expect(doc.id).toBe(docIdOf(location.id, doc.path));
    expect(doc.path.startsWith("/")).toBe(false);
  }
  // Nothing anywhere in the result names the folder's own path.
  expect(JSON.stringify(index)).not.toContain(repo);
  await readDoc(location, "README.md");
  expect(tree(repo)).toEqual(before);
});

test("the name rule refuses Windows device, stream and alias names and odd characters on every OS", () => {
  for (const name of [
    "CON.md",
    "con",
    "nul.markdown",
    "COM1.md",
    "lpt¹.md",
    "a:b.md",
    "notes.md.",
    "notes.md ",
    "evil\u202egnp.md",
    "tab\t.md",
    "line\u2028.md",
    "a\\b.md",
    "a/b.md",
    'quote".md',
    "star*.md",
    "x".repeat(256),
    "",
    "..",
  ])
    expect(plainName(name), JSON.stringify(name)).toBe(false);
  for (const name of ["README.md", "Ünïcode notes.md", "com10.md", "console.md", "x".repeat(255)])
    expect(plainName(name), name).toBe(true);

  expect(docVerdict([], "CON.md", "file")).toBe("name");
  expect(docVerdict([], "notes.txt", "file")).toBe("skip");
  expect(docVerdict([], "notes.txt\u202e", "file")).toBe("skip");
  expect(docVerdict([], ".secret.md", "file")).toBe("skip");
  expect(docVerdict([], "node_modules", "folder")).toBe("skip");
  expect(docVerdict([], "src", "folder")).toBe("enter");
  expect(docVerdict(["packages", "core"], "src", "folder")).toBe("skip");
  expect(docVerdict(["docs", "a", "b"], "c", "folder")).toBe("enter");
  expect(docVerdict(["docs", "a", "b", "c"], "d", "folder")).toBe("skip");
  expect(docVerdict([], "CLAUDE.md", "link")).toBe("link");
  expect(docVerdict([], "bin", "link")).toBe("link");
  expect(docVerdict(["src"], "lib", "link")).toBe("link");
  expect(docVerdict(["src", "lib"], "x", "link")).toBe("skip");
  expect(docVerdict([], "pipe.md", "other")).toBe("not-plain");
  expect(docVerdict([], "pipe", "other")).toBe("skip");

  for (const path of [
    "README.md",
    "docs/adr/0040.md",
    "packages/core/README.md",
    "rfcs/a/b/c/x.md",
  ])
    expect(docPathRule(path), path).toBe(true);
  for (const path of [
    "",
    "../x.md",
    "docs/../README.md",
    "docs/./x.md",
    "/etc/x.md",
    "docs//x.md",
    "docs\\x.md",
    "C:\\x.md",
    "C:x.md",
    "docs/a\u202eb.md",
    "docs/CON.md",
    "src/x.md",
    "secret.txt",
    "docs/a/b/c/d/x.md",
    ".git/README.md",
    `docs/${"a/".repeat(600)}x.md`,
  ])
    expect(docPathRule(path), path).toBe(false);
});

test("links to files and folders outside the root are left out and never read", async () => {
  const outside = temp();
  put(outside, "secret.md", "# TOP SECRET\nkey");
  put(outside, "README.md", "# TOP SECRET folder");
  const repo = temp();
  put(repo, "AGENTS.md", "# Agents");
  put(repo, "docs/guide.md", "# Guide");
  symlinkSync(join(outside, "secret.md"), join(repo, "docs", "secret.md"), "file");
  symlinkSync(outside, join(repo, "docs", "linked"), "dir");
  symlinkSync(outside, join(repo, "packages"), "dir");
  symlinkSync(join(repo, "AGENTS.md"), join(repo, "CLAUDE.md"), "file");
  const location = await inspectLocation(repo, "folder");
  const index = await indexDocs("p1", [location]);
  expect(paths(index)).toEqual(["AGENTS.md", "docs/guide.md"]);
  expect(refused(index)).toEqual([
    "CLAUDE.md link",
    "docs/linked link",
    "docs/secret.md link",
    "packages link",
  ]);
  expect(JSON.stringify(index)).not.toContain("SECRET");
  expect(await readDoc(location, "docs/secret.md")).toEqual({ problem: "refused" });
  expect(await readDoc(location, "docs/linked/README.md")).toEqual({ problem: "refused" });
  expect(await readDoc(location, "packages/README.md")).toEqual({ problem: "refused" });
  expect(await readDoc(location, "CLAUDE.md")).toEqual({ problem: "refused" });
});

// Junctions exist only on Windows. Elsewhere Node makes a plain symlink for
// "junction", which the test above already covers, so this runs on Windows only.
test.runIf(process.platform === "win32")(
  "a junction to a folder outside the root is left out (Windows only)",
  async () => {
    const outside = temp();
    put(outside, "secret.md", "# TOP SECRET");
    const repo = temp();
    put(repo, "docs/guide.md", "# Guide");
    symlinkSync(outside, join(repo, "docs", "junction"), "junction");
    symlinkSync(outside, join(repo, "design"), "junction");
    const location = await inspectLocation(repo, "folder");
    const index = await indexDocs("p1", [location]);
    expect(paths(index)).toEqual(["docs/guide.md"]);
    expect(refused(index)).toEqual(["design link", "docs/junction link"]);
    expect(JSON.stringify(index)).not.toContain("SECRET");
    expect(await readDoc(location, "docs/junction/secret.md")).toEqual({ problem: "refused" });
  },
);

test("a hard link and, off Windows, a FIFO are left out without hanging", async () => {
  const outside = temp();
  put(outside, "secret.md", "# TOP SECRET");
  const repo = temp();
  put(repo, "docs/guide.md", "# Guide");
  linkSync(join(outside, "secret.md"), join(repo, "docs", "hard.md"));
  const fifo = process.platform !== "win32";
  if (fifo) execFileSync("mkfifo", [join(repo, "docs", "pipe.md")]);
  const location = await inspectLocation(repo, "folder");
  const index = await indexDocs("p1", [location]);
  expect(paths(index)).toEqual(["docs/guide.md"]);
  expect(refused(index)).toEqual(
    ["docs/hard.md not-plain", ...(fifo ? ["docs/pipe.md not-plain"] : [])].sort(),
  );
  expect(JSON.stringify(index)).not.toContain("SECRET");
  expect(await readDoc(location, "docs/hard.md")).toEqual({ problem: "refused" });
  if (fifo) expect(await readDoc(location, "docs/pipe.md")).toEqual({ problem: "refused" });
});

test("odd names are listed as left out with their characters made visible", async () => {
  const repo = temp();
  put(repo, "README.md", "# Readme");
  put(repo, "evil\u202egnp.md", "# Evil");
  // Windows cannot create these names, so they are made elsewhere only.
  const posix = process.platform !== "win32";
  if (posix) for (const rel of ["CON.md", "docs /guide.md", "docs/a:b.md"]) put(repo, rel);
  const location = await inspectLocation(repo, "folder");
  const index = await indexDocs("p1", [location]);
  expect(paths(index)).toEqual(["README.md"]);
  expect(refused(index)).toEqual(
    [
      "evil\uFFFDgnp.md name",
      ...(posix ? ["CON.md name", "docs  name", "docs/a:b.md name"] : []),
    ].sort(),
  );
  expect(JSON.stringify(index)).not.toContain("\u202e");
});

// Linux only: macOS cannot open a path this long at all, and Windows long paths depend on the runner.
test.runIf(process.platform === "linux")(
  "a path longer than an index holds is left out alone, not the whole project",
  async () => {
    const repo = temp();
    put(repo, "README.md", "# Readme");
    // docs/ and three folders and a file of 255 characters each: 1,028 characters inside the folder.
    const name = (end: string) => "n".repeat(255 - end.length) + end;
    const long = ["docs", name("1"), name("2"), name("3"), name(".md")].join("/");
    expect(long.length).toBeGreaterThan(docPathLength);
    put(repo, long, "# Deep");
    const index = await indexDocs("p1", [await inspectLocation(repo, "folder")]);
    expect(index.locations[0]?.state).toBe("available");
    expect(paths(index)).toEqual(["README.md"]);
    expect(index.locations[0]?.refused).toEqual([
      { path: long.slice(0, docPathLength), reason: "name" },
    ]);
  },
);

test("documents, folders and folder entries are capped and the index says so", async () => {
  const many = temp();
  for (let i = 0; i < 301; i++) put(many, `docs/d${String(i).padStart(3, "0")}.md`, "# D");
  let index = await indexDocs("p1", [await inspectLocation(many, "folder")]);
  expect(index.docs).toHaveLength(300);
  expect(index.limited).toBe(true);
  expect(index.locations[0]?.limited).toBe(true);
  unlinkSync(join(many, "docs", "d300.md"));
  index = await indexDocs("p1", [await inspectLocation(many, "folder")]);
  expect(index.docs).toHaveLength(300);
  expect(index.limited).toBe(false);

  // 503 folders: the root, docs and 501 below it. 500 are listed.
  const wide = temp();
  for (let i = 0; i < 501; i++)
    mkdirSync(join(wide, "docs", `f${String(i).padStart(3, "0")}`), { recursive: true });
  put(wide, "docs/f000/first.md");
  put(wide, "docs/f500/last.md");
  index = await indexDocs("p1", [await inspectLocation(wide, "folder")]);
  expect(paths(index)).toEqual(["docs/f000/first.md"]);
  expect(index.limited).toBe(true);

  const crowded = temp();
  for (const name of ["a.md", "b.md", "c.md", "d.md"]) put(crowded, name);
  const location = await inspectLocation(crowded, "folder");
  index = await indexDocs("p1", [location], { limits: { entries: 3 } });
  expect(index.docs).toHaveLength(3);
  expect(index.limited).toBe(true);
  index = await indexDocs("p1", [location], { limits: { entries: 4 } });
  expect(index.limited).toBe(false);
});

test("the byte budget lists later docs by name, and a large file is listed but never shown", async () => {
  const repo = temp();
  put(repo, "docs/a.md", `# Alpha\n## One\n${"a".repeat(40)}`);
  put(repo, "docs/b.md", `# Beta\n## Two\n${"b".repeat(40)}`);
  const location = await inspectLocation(repo, "folder");
  let index = await indexDocs("p1", [location], { limits: { projectBytes: 100 } });
  expect(index.docs.map((d) => [d.path, d.title, d.headings])).toEqual([
    ["docs/a.md", "Alpha", ["One"]],
    ["docs/b.md", "b", []],
  ]);
  expect(index.limited).toBe(true);

  // 300 KiB: over the 256 KiB a document may be shown at. Headings past 64 KiB are not read.
  put(repo, "docs/big.md", `# Big\n## Early\n${"x".repeat(300 * 1024)}\n## Late\n`);
  put(repo, "docs/edge.md", `# Edge\n${"e".repeat(256 * 1024 - 7)}`);
  index = await indexDocs("p1", [location]);
  const big = index.docs.find((d) => d.path === "docs/big.md");
  expect(big).toMatchObject({ title: "Big", headings: ["Early"], tooLarge: true });
  expect(big?.size).toBeGreaterThan(300 * 1024);
  expect(index.docs.find((d) => d.path === "docs/edge.md")?.tooLarge).toBeUndefined();
  expect(await readDoc(location, "docs/big.md")).toEqual({ problem: "too-large" });
  const edge = await readDoc(location, "docs/edge.md");
  expect("text" in edge && edge.text.length).toBe(256 * 1024);
});

test("the time limit stops the walk and marks the project slow", async () => {
  const repo = temp();
  for (let i = 0; i < 20; i++) put(repo, `docs/d${String(i).padStart(2, "0")}.md`);
  const other = temp();
  put(other, "README.md");
  const locations = [await inspectLocation(repo, "folder"), await inspectLocation(other, "folder")];
  let clock = 0;
  const index = await indexDocs("p1", locations, {
    limits: { milliseconds: 10 },
    now: () => clock++,
  });
  expect(index.docs.length).toBeLessThan(20);
  expect(index.limited).toBe(true);
  expect(index.locations.map((l) => [l.state, l.limited])).toEqual([
    ["slow", true],
    ["slow", true],
  ]);
});

test("a missing, replaced, other-platform or UNC location is reported and not read", async () => {
  const base = temp();
  const gone = join(base, "gone");
  put(gone, "README.md");
  const missing = await inspectLocation(gone, "folder");
  rmSync(gone, { recursive: true });
  const swapped = join(base, "swapped");
  put(swapped, "README.md", "# Old");
  const changed = await inspectLocation(swapped, "folder");
  renameSync(swapped, join(base, "moved"));
  put(swapped, "README.md", "# Impostor");
  const home = join(base, "home");
  put(home, "README.md", "# Home");
  const here = await inspectLocation(home, "folder");
  const remote: Location = { ...here, id: crypto.randomUUID(), platform: "plan9" };
  const unc: Location = { ...here, id: crypto.randomUUID(), path: "\\\\server\\share\\repo" };
  const index = await indexDocs("p1", [missing, changed, remote, unc]);
  expect(index.locations.map((l) => l.state)).toEqual(["missing", "changed", "offline", "unsafe"]);
  expect(index.docs).toEqual([]);
  expect(JSON.stringify(index)).not.toContain("Impostor");
  for (const location of [missing, changed, remote, unc])
    expect(await readDoc(location, "README.md")).toEqual({ problem: "unavailable" });
});

test("an empty folder gives an empty, available index", async () => {
  const location = await inspectLocation(temp(), "folder");
  expect(await indexDocs("p1", [location])).toMatchObject({
    projectId: "p1",
    docs: [],
    limited: false,
    locations: [{ locationId: location.id, state: "available", refused: [], limited: false }],
  });
  expect(await indexDocs("p1", [])).toMatchObject({ docs: [], locations: [], limited: false });
});

test("a cloud-synced location is read only when asked, never for a background build", async () => {
  const repo = join(temp(), "OneDrive", "repo");
  put(repo, "README.md", "# Synced");
  const location = await inspectLocation(repo, "folder");
  const skipped = await indexDocs("p1", [location], { synced: "skip" });
  expect(skipped.locations).toEqual([
    { locationId: location.id, state: "synced", synced: "OneDrive", refused: [], limited: false },
  ]);
  expect(skipped.docs).toEqual([]);
  const opened = await indexDocs("p1", [location]);
  expect(opened.locations[0]).toMatchObject({ state: "available", synced: "OneDrive" });
  expect(paths(opened)).toEqual(["README.md"]);
});

test("nested locations list a shared file once, under the first", async () => {
  const repo = temp();
  put(repo, "README.md", "# Repo");
  put(repo, "docs/guide.md", "# Guide");
  const outer = await inspectLocation(repo, "folder");
  const inner = await inspectLocation(join(repo, "docs"), "folder");
  const index = await indexDocs("p1", [outer, inner]);
  expect(index.docs.map((d) => [d.locationId, d.path]).sort()).toEqual([
    [outer.id, "README.md"],
    [outer.id, "docs/guide.md"],
  ]);
  expect(index.locations.map((l) => l.state)).toEqual(["available", "available"]);
  expect(
    docGroups(index).map((g) => [g.location.locationId, g.folders.map((f) => f.folder)]),
  ).toEqual([
    [outer.id, ["", "docs"]],
    [inner.id, []],
  ]);
});

test("readDoc reads by stored path only after every check, and refuses forged paths", async () => {
  const repo = temp();
  put(repo, "README.md", "\uFEFF# Readme\n<script>alert(1)</script>\n");
  put(repo, "docs/guide.md", "# Guide v1");
  put(repo, "docs/gone.md", "# Gone");
  put(repo, "docs/swap.md", "# Swap");
  put(repo, "secret.txt", "TOP SECRET");
  const outside = temp();
  put(outside, "secret.md", "# TOP SECRET");
  const location = await inspectLocation(repo, "folder");
  const read = await readDoc(location, "README.md");
  expect(read).toMatchObject({ text: "# Readme\n<script>alert(1)</script>\n" });
  expect("size" in read && read.size).toBe(
    Buffer.byteLength(readFileSync(join(repo, "README.md"))),
  );

  for (const forged of [
    "../secret.md",
    "docs/../secret.txt",
    "secret.txt",
    "/etc/passwd",
    `${outside}/secret.md`,
    "docs\\..\\secret.txt",
    "docs/a\u202eb.md",
    "src/x.md",
    "",
  ])
    await expect(readDoc(location, forged), forged).rejects.toThrow();

  // Saved by rename, as editors do: a fresh file at the same path is read.
  writeFileSync(join(repo, "docs", ".guide.tmp"), "# Guide v2");
  renameSync(join(repo, "docs", ".guide.tmp"), join(repo, "docs", "guide.md"));
  expect(await readDoc(location, "docs/guide.md")).toMatchObject({ text: "# Guide v2" });

  unlinkSync(join(repo, "docs", "gone.md"));
  expect(await readDoc(location, "docs/gone.md")).toEqual({ problem: "gone" });

  // Swapped for a link after it was listed.
  unlinkSync(join(repo, "docs", "swap.md"));
  symlinkSync(join(outside, "secret.md"), join(repo, "docs", "swap.md"), "file");
  expect(await readDoc(location, "docs/swap.md")).toEqual({ problem: "refused" });
  // The docs folder itself swapped for a link.
  renameSync(join(repo, "docs"), join(repo, "old-docs"));
  symlinkSync(outside, join(repo, "docs"), "dir");
  expect(await readDoc(location, "docs/secret.md")).toEqual({ problem: "refused" });
});

test("headings: ATX and setext, code fences and front matter skipped, inline Markdown dropped", () => {
  const text = [
    "---",
    "title: Front matter",
    "---",
    "Intro line",
    "# Pocket *Synth* `v2` [docs](https://example.invalid) ![logo](x.png)",
    "Setext Two",
    "----------",
    "```js",
    "# not a heading",
    "```",
    "~~~~",
    "## also not",
    "~~~",
    "~~~~",
    "## Build\u202e steps ##",
    "####### seven hashes",
    "    # indented code",
    "#hashtag",
    "- list item",
    "---",
    "Paragraph",
    "=========",
    "### **Bold** and `a ** b` and \\*escaped\\*",
  ].join("\r\n");
  expect(docOutline(text, "README.md")).toEqual({
    title: "Pocket Synth v2 docs logo",
    headings: ["Setext Two", "Build steps", "Paragraph", "Bold and a ** b and *escaped*"],
  });
  expect(docOutline("No headings here", "CHANGELOG.md")).toEqual({
    title: "CHANGELOG",
    headings: [],
  });
  expect(docOutline("", "notes.markdown").title).toBe("notes");
  expect(docOutline("# \u0007\u200f\n", "x.md").title).toBe("x");

  const many = Array.from({ length: 40 }, (_, i) => `## H${i}`).join("\n");
  const outline = docOutline(`# T\n${many}\n## ${"long ".repeat(100)}`, "x.md");
  expect(outline.headings).toHaveLength(32);
  expect(outline.headings.at(-1)).toBe("H31");
  expect(docOutline(`# ${"word ".repeat(100)}`, "x.md").title.length).toBeLessThanOrEqual(120);

  // Hostile lines stay linear: a 64 KiB run of brackets or stars returns at once.
  for (const line of [
    "[".repeat(65536),
    "*".repeat(65536),
    "![](".repeat(16384),
    "#".repeat(65536),
  ]) {
    const started = performance.now();
    docOutline(`# ${line}\n## ${line}\n${line}\n===`, "x.md");
    expect(performance.now() - started).toBeLessThan(1000);
  }
});

test("search covers only the indexes it is given, every word, ranked title, path, heading", async () => {
  const repo = temp();
  put(repo, "README.md", "# Pocket Synth\n## Résumé of the build\n## Inert Markdown notes");
  put(
    repo,
    "docs/adr/0040-inert-markdown.md",
    "# Markdown rendered as inert elements\n## Why marked",
  );
  put(repo, "docs/guide.md", "# Owner guide\n## Docs from linked folders");
  const synth = await indexDocs("synth", [await inspectLocation(repo, "folder")]);
  const lampRepo = temp();
  put(lampRepo, "README.md", "# Lamp hinge\n## Inert finish");
  const lamp = await indexDocs("lamp", [await inspectLocation(lampRepo, "folder")]);

  expect(docSearch([synth], "in")).toEqual([]);
  expect(docSearch([synth], "  ab  ")).toEqual([]);
  expect(docSearch([synth], "inert markdown").map((h) => [h.path, h.heading ?? null])).toEqual([
    ["docs/adr/0040-inert-markdown.md", null],
    ["README.md", "Inert Markdown notes"],
  ]);
  expect(docSearch([synth], "resume")).toEqual([
    {
      projectId: "synth",
      id: docIdOf(synth.locations[0]?.locationId ?? "", "README.md"),
      title: "Pocket Synth",
      path: "README.md",
      heading: "Résumé of the build",
    },
  ]);
  expect(docSearch([synth], "guide linked").map((h) => h.heading)).toEqual([
    "Docs from linked folders",
  ]);
  expect(docSearch([synth], "adr").map((h) => h.path)).toEqual(["docs/adr/0040-inert-markdown.md"]);
  // Only what is indexed: the lamp's docs are found only when its index is passed.
  expect(docSearch([synth], "hinge")).toEqual([]);
  expect(docSearch([synth, lamp], "hinge").map((h) => h.projectId)).toEqual(["lamp"]);
  expect(docSearch([synth, lamp], "inert").map((h) => [h.projectId, h.path])).toEqual([
    ["synth", "docs/adr/0040-inert-markdown.md"],
    ["lamp", "README.md"],
    ["synth", "README.md"],
  ]);
  expect(docSearch([synth, lamp], "inert", 1)).toHaveLength(1);
});

test("the contract takes no paths from the renderer and checks every reply", async () => {
  const id = "a".repeat(32);
  for (const ok of [
    { type: "list", projectId: "p1" },
    { type: "list", projectId: "p1", refresh: true },
    { type: "read", projectId: "p1", id },
    { type: "search", query: "inert" },
    { type: "search", query: "inert", projectId: "p1" },
  ])
    expect(docsRequest.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
  expect(docsRequest.parse({ type: "search", query: "  adr  " })).toEqual({
    type: "search",
    query: "adr",
  });
  for (const bad of [
    { type: "list" },
    { type: "list", projectId: "p1", path: "/etc" },
    { type: "read", projectId: "p1", id: "../README.md" },
    { type: "read", projectId: "p1", id: id.toUpperCase() },
    { type: "read", projectId: "p1", path: "README.md" },
    { type: "search", query: "ab" },
    { type: "search", query: "x".repeat(241) },
    { type: "search", query: "inert", all: true },
    { type: "index", projectId: "p1" },
  ])
    expect(docsRequest.safeParse(bad).success, JSON.stringify(bad)).toBe(false);

  for (const bad of ["/abs.md", "a/../b.md", "C:\\x.md", "a//b.md", "a\u202e.md", "./a.md"])
    expect(docPath.safeParse(bad).success, bad).toBe(false);
  const text = { id, text: "# Hi", size: 4, modifiedAt: 1 };
  expect(docsResult.safeParse({ type: "read", doc: text }).success).toBe(true);
  expect(docsResult.safeParse({ type: "read", problem: "gone" }).success).toBe(true);
  expect(docsResult.safeParse({ type: "read" }).success).toBe(false);
  expect(docsResult.safeParse({ type: "read", doc: text, problem: "gone" }).success).toBe(false);
  expect(
    docsResult.safeParse({ type: "read", doc: { ...text, text: "x".repeat(256 * 1024 + 1) } })
      .success,
  ).toBe(false);

  const repo = temp();
  put(repo, "README.md", "# Hi");
  const index = await indexDocs("p1", [await inspectLocation(repo, "folder")]);
  expect(docsIndex.parse(index)).toEqual(index);
  expect(
    docsResult.parse({ type: "search", hits: docSearch([index], "readme"), searched: 1 }),
  ).toMatchObject({ hits: [{ path: "README.md" }] });
});

/* Step 2: the desktop source, with the reader called directly in place of the worker. */
function source(projects: Map<string, Location[]>, clock = { now: 1_000_000 }) {
  const builds: [string, "read" | "skip"][] = [];
  const reads: string[] = [];
  const docs = docsSource({
    locations: (id) => projects.get(id),
    build: (projectId, locations, synced) => {
      builds.push([projectId, synced]);
      return indexDocs(projectId, locations, { synced });
    },
    read: (location, path) => {
      reads.push(path);
      return readDoc(location, path);
    },
    now: () => clock.now,
  });
  return { docs, builds, reads, clock };
}
const list = async (docs: ReturnType<typeof docsSource>, projectId: string, refresh?: boolean) => {
  const r = await docs.request({ type: "list", projectId, ...(refresh ? { refresh } : {}) });
  if (r.type !== "list") throw Error("Not a list");
  return r.index;
};

test("the docs channel throws for malformed requests, unknown projects and unknown documents", async () => {
  const repo = temp();
  put(repo, "README.md", "# Readme");
  const { docs, builds } = source(new Map([["p1", [await inspectLocation(repo, "folder")]]]));
  for (const bad of [
    undefined,
    null,
    "list",
    {},
    { type: "list" },
    { type: "list", projectId: "p1", path: repo },
    { type: "list", projectId: "p1", refresh: "yes" },
    { type: "read", projectId: "p1", id: "README.md" },
    { type: "read", projectId: "p1", id: `../${"a".repeat(29)}` },
    { type: "read", projectId: "p1", path: "README.md", id: "a".repeat(32) },
    { type: "search", query: "re" },
    { type: "search", query: "readme", projectIds: ["p1"] },
    { type: "index", projectId: "p1" },
  ])
    await expect(docs.request(bad), JSON.stringify(bad)).rejects.toThrow("Invalid request");
  await expect(docs.request({ type: "list", projectId: "nope" })).rejects.toThrow(
    "Unknown project",
  );
  await expect(
    docs.request({ type: "search", query: "readme", projectId: "nope" }),
  ).rejects.toThrow("Unknown project");
  await expect(
    docs.request({ type: "read", projectId: "nope", id: "a".repeat(32) }),
  ).rejects.toThrow("Unknown project");
  // A well-formed ID that no index of this project holds, before and after a list.
  await expect(docs.request({ type: "read", projectId: "p1", id: "a".repeat(32) })).rejects.toThrow(
    "Unknown document",
  );
  const index = await list(docs, "p1");
  await expect(docs.request({ type: "read", projectId: "p1", id: "a".repeat(32) })).rejects.toThrow(
    "Unknown document",
  );
  const id = index.docs[0]?.id ?? "";
  expect(await docs.request({ type: "read", projectId: "p1", id })).toMatchObject({
    type: "read",
    doc: { id, text: "# Readme" },
  });
  expect(builds).toEqual([["p1", "read"]]);
});

test("opening Docs indexes the project once, reuses it, and refresh is rate-limited", async () => {
  const repo = temp();
  put(repo, "README.md", "# Readme");
  const first = await inspectLocation(repo, "folder");
  const projects = new Map([
    ["p1", [first]],
    ["empty", [] as Location[]],
  ]);
  const { docs, builds, clock } = source(projects);
  // A project without locations answers at once and reads nothing.
  expect(await list(docs, "empty")).toMatchObject({ locations: [], docs: [], limited: false });
  expect(builds).toEqual([]);

  // Concurrent opens share one build.
  const [a, b] = await Promise.all([list(docs, "p1"), list(docs, "p1")]);
  expect(a).toEqual(b);
  expect(builds).toHaveLength(1);
  clock.now += 60_000;
  await list(docs, "p1");
  expect(builds).toHaveLength(1);
  clock.now += 61_000;
  await list(docs, "p1");
  expect(builds).toHaveLength(2);
  await list(docs, "p1", true);
  expect(builds).toHaveLength(2);
  clock.now += 5000;
  await list(docs, "p1", true);
  expect(builds).toHaveLength(3);

  // A relink or detach drops the index at once; a read through it is gone.
  const id = a.docs[0]?.id ?? "";
  projects.set("p1", []);
  expect(await docs.request({ type: "read", projectId: "p1", id })).toEqual({
    type: "read",
    problem: "gone",
  });
  expect(await list(docs, "p1")).toMatchObject({ locations: [], docs: [] });
  projects.set("p1", [first]);
  await list(docs, "p1");
  expect(builds).toHaveLength(4);
  docs.clear();
  await expect(docs.request({ type: "read", projectId: "p1", id })).rejects.toThrow(
    "Unknown document",
  );
  expect(docs.indexed()).toEqual([]);
});

test("palette search reads only the open project and searches what was indexed this session", async () => {
  const projects = new Map<string, Location[]>();
  for (const [id, title] of [
    ["synth", "Synth wiring"],
    ["lamp", "Lamp wiring"],
    ["boat", "Boat wiring"],
  ] as const) {
    const repo = temp();
    put(repo, "README.md", `# ${title}`);
    projects.set(id, [await inspectLocation(repo, "folder")]);
  }
  const { docs, builds } = source(projects);
  const search = async (query: string, projectId?: string) => {
    const r = await docs.request({ type: "search", query, ...(projectId ? { projectId } : {}) });
    if (r.type !== "search") throw Error("Not a search");
    return r;
  };
  // Nothing indexed and no open project: no reads at all.
  expect(await search("wiring")).toEqual({ type: "search", hits: [], searched: 0 });
  expect(builds).toEqual([]);
  // The open project is read for the search, cloud-synced locations skipped.
  let r = await search("wiring", "synth");
  expect(r.hits.map((h) => h.projectId)).toEqual(["synth"]);
  expect(r.searched).toBe(1);
  expect(builds).toEqual([["synth", "skip"]]);
  // The owner opens the lamp's Docs; the boat is never read by any search.
  await list(docs, "lamp");
  r = await search("wiring");
  expect(r.hits.map((h) => h.projectId).sort()).toEqual(["lamp", "synth"]);
  expect(r.searched).toBe(2);
  r = await search("wiring", "lamp");
  expect(r.searched).toBe(2);
  expect(builds).toEqual([
    ["synth", "skip"],
    ["lamp", "read"],
  ]);
  expect(builds.some(([id]) => id === "boat")).toBe(false);
  // A project whose locations changed since its index drops out of search until listed again.
  projects.set("lamp", []);
  r = await search("wiring");
  expect(r.hits.map((h) => h.projectId)).toEqual(["synth"]);
  expect(builds).toHaveLength(2);
});

test("a synced location is left for Docs, and a file swapped for a link reads as refused", async () => {
  const synced = join(temp(), "Dropbox", "repo");
  put(synced, "README.md", "# Synced notes");
  const repo = temp();
  put(repo, "docs/guide.md", "# Guide");
  put(repo, "docs/big.md", `# Big\n${"x".repeat(300 * 1024)}`);
  const outside = temp();
  put(outside, "secret.md", "# TOP SECRET");
  const [cloud, plain] = [
    await inspectLocation(synced, "folder"),
    await inspectLocation(repo, "folder"),
  ];
  const { docs, builds, reads } = source(new Map([["p1", [cloud, plain]]]));
  const r = await docs.request({ type: "search", query: "notes", projectId: "p1" });
  expect(r).toEqual({ type: "search", hits: [], searched: 1 });
  // Opening Docs reads the synced location, so the search-built index is not reused.
  const index = await list(docs, "p1");
  expect(builds).toEqual([
    ["p1", "skip"],
    ["p1", "read"],
  ]);
  expect(index.locations.map((l) => [l.state, l.synced ?? null])).toEqual([
    ["available", "Dropbox"],
    ["available", null],
  ]);
  expect(await docs.request({ type: "search", query: "notes", projectId: "p1" })).toMatchObject({
    hits: [{ path: "README.md", title: "Synced notes" }],
  });
  expect(builds).toHaveLength(2);

  const id = (path: string) => index.docs.find((d) => d.path === path)?.id ?? "";
  expect(await docs.request({ type: "read", projectId: "p1", id: id("docs/big.md") })).toEqual({
    type: "read",
    problem: "too-large",
  });
  expect(reads).toEqual([]);
  rmSync(join(repo, "docs", "guide.md"));
  symlinkSync(join(outside, "secret.md"), join(repo, "docs", "guide.md"), "file");
  const refusedRead = await docs.request({
    type: "read",
    projectId: "p1",
    id: id("docs/guide.md"),
  });
  expect(refusedRead).toEqual({ type: "read", problem: "refused" });
  expect(JSON.stringify(refusedRead)).not.toContain("SECRET");
});

test("a worker that stops, fails or answers for another project marks the locations and lists nothing", async () => {
  const repo = temp();
  put(repo, "README.md", "# Readme");
  const location = await inspectLocation(repo, "folder");
  let answer: (projectId: string) => Promise<unknown> = () => Promise.reject(Error("Timeout"));
  const docs = docsSource({
    locations: () => [location],
    build: (projectId) => answer(projectId),
    now: () => 5_000_000,
  });
  expect(await list(docs, "p1")).toEqual({
    projectId: "p1",
    builtAt: 5_000_000,
    locations: [{ locationId: location.id, state: "slow", refused: [], limited: true }],
    docs: [],
    limited: true,
  });
  answer = () => Promise.resolve(null);
  expect((await list(docs, "p2")).locations[0]?.state).toBe("inaccessible");
  answer = (projectId) => indexDocs(`${projectId}-other`, [location]);
  expect((await list(docs, "p3")).locations[0]?.state).toBe("inaccessible");
});
