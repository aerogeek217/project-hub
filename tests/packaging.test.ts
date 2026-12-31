import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const workflow = readFileSync(".github/workflows/verify.yml", "utf8");
const release = readFileSync(".github/workflows/release.yml", "utf8");

/* A tag can be moved to other code by whoever holds that repository. A commit can't. */
test("the workflows name whatever they take from elsewhere by its commit (B106)", () => {
  for (const text of [workflow, release]) {
    const all = [...text.matchAll(/uses: *(.*)/g)].map(([, one = ""]) => one);
    expect(all.length).toBeGreaterThan(1);
    for (const one of all) expect(one).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  }
});

test("the installer is for Windows and brings what agents need (B48, B208)", () => {
  const { win, mac, extraResources } = manifest.build;
  expect([win.target, mac]).toEqual(["nsis", undefined]);
  // The client, the hook for permissions (ADR 0036), the runner's programs and the skill.
  expect(extraResources.map((r: { to: string }) => r.to).sort()).toEqual([
    "client.cjs",
    "dictionaries/en-US-LICENSE.txt",
    "hook.cjs",
    "runner.cjs",
    "skills/project-hub/SKILL.md",
    "turn.cjs",
  ]);
});

test("CI verifies Linux and Windows and smoke tests the desktop app (B48, B208)", () => {
  expect(workflow).toContain("os: [ubuntu-latest, windows-latest]");
  // Its parts are the whole of `pnpm check`.
  expect(manifest.scripts.check).toBe("pnpm check:code && pnpm test:server && pnpm e2e");
  expect(workflow).toContain("part: [code, server, 1/2, 2/2]");
  expect(workflow).toContain("run: pnpm check:code");
  expect(workflow).toContain("run: pnpm test:server");
  expect(workflow).toMatch(/run: pnpm e2e --shard=\$\{\{ matrix\.part \}\}/);
  // It starts the app as a smoke run, and reads that it asked the network for nothing (B90).
  expect(workflow).toContain("run: node tests/start.mjs");
  expect(readFileSync("tests/start.mjs", "utf8")).toContain('[".", "--smoke", ');
  // Packaging runs on demand in release.yml (ADR 0042).
  expect(workflow).not.toContain("pnpm package:");
});

/* Release claims rest on the packaged smoke tests in the release workflow (ADR 0042). */
test("Release packages and smoke tests the installer and publishes only from a tag (B48, B208)", () => {
  expect(release).toContain("runs-on: windows-latest");
  expect(release).toContain("workflow_dispatch:");
  expect(release).toContain('tags: ["v*"]');
  expect(release).toContain("run: pnpm package:win");
  expect(release).toContain("'release/win-unpacked/Project Hub.exe' -ArgumentList '--smoke'");
  expect(release).toContain("(Join-Path $target 'Project Hub.exe') -ArgumentList '--smoke'");
  // Only the tag-gated publish job may write; the packaging job stays read-only.
  expect(release.match(/contents: write/g)).toHaveLength(1);
  expect(release).toContain("if: startsWith(github.ref, 'refs/tags/v')");
  // What it publishes is what was uploaded, from the folder that the download unpacks into.
  const [packaging = "", publishing = ""] = release.split("\n  publish:");
  expect(packaging).toMatch(/upload-artifact@.*\n +with:\n +name: project-hub-windows-x64\n/);
  expect(packaging.match(/^ +release\/\S+$/gm)?.map((line) => line.trim())).toEqual([
    "release/Project-Hub-Setup-*.exe",
    "release/Project-Hub-*-win-x64-no-setup.zip",
    "release/SHA256SUMS.txt",
  ]);
  expect(publishing).toMatch(
    /download-artifact@.*\n +with:\n(?: +#.*\n)? +name: project-hub-windows-x64\n +path: assets\n/,
  );
  expect(publishing).toContain("gh release create");
  expect(publishing.match(/\bassets\/\S+/g)).toEqual([
    "assets/Project-Hub-*",
    "assets/SHA256SUMS.txt",
  ]);
});

test("every file of unit tests is one that the checks run (S05)", () => {
  const { test, benchmark } = manifest.scripts;
  const run = `${test} ${benchmark}`.split(" ");
  const files = readdirSync("tests").filter((name) => name.endsWith(".test.ts"));
  expect(files.filter((name) => !run.includes(`tests/${name}`))).toEqual([]);
});

test("no script for unit tests takes a browser test along", () => {
  const browser = readdirSync("tests")
    .filter((name) => name.endsWith(".spec.ts"))
    .map((name) => `tests/${name}`);
  expect(browser.length).toBeGreaterThan(50);
  const scripts = Object.values<string>(manifest.scripts).filter((run) =>
    run.startsWith("vitest run "),
  );
  expect(scripts.length).toBeGreaterThan(3);
  // Vitest takes each file with one of these in its path.
  const parts = scripts.flatMap((run) => (run.split(" && ")[0] ?? "").split(" ").slice(2));
  expect(browser.filter((name) => parts.some((part) => name.includes(part)))).toEqual([]);
});
