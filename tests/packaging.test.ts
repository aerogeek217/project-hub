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

/* The release claims in ADR 0034 rest on this configuration (B38). */
test("macOS images are ad hoc signed dmg and zip builds for both architectures (B38)", () => {
  const { mac, win, extraResources } = manifest.build;
  const targets = mac.target.map((t: { target: string; arch: string[] }) => [
    t.target,
    [...t.arch].sort(),
  ]);
  expect(targets).toEqual([
    ["dmg", ["arm64", "x64"]],
    ["zip", ["arm64", "x64"]],
  ]);
  expect(mac).toMatchObject({
    identity: "-",
    hardenedRuntime: false,
    notarize: false,
    minimumSystemVersion: "13.0",
  });
  expect(mac.artifactName).toMatch(/\$\{arch\}/);
  expect(win.target).toBe("nsis");
  // Both platforms ship the same harness client, permission hook (ADR 0036) and skill.
  expect(extraResources.map((r: { to: string }) => r.to).sort()).toEqual([
    "client.cjs",
    "dictionaries/en-US-LICENSE.txt",
    "hook.cjs",
    "runner.cjs",
    "skills/project-hub/SKILL.md",
    "turn.cjs",
  ]);
  expect(manifest.scripts["package:mac"]).toMatch(/electron-builder --mac --publish never$/);
});

test("CI verifies Linux, Windows and macOS and smoke tests the desktop app (B38, B48)", () => {
  expect(workflow).toContain("os: [ubuntu-latest, windows-latest, macos-latest]");
  expect(workflow).toMatch(/TMPDIR: \$\{\{ runner\.os == 'macOS' && runner\.temp/);
  // Its parts are the whole of `pnpm check`.
  expect(manifest.scripts.check).toBe("pnpm check:code && pnpm e2e");
  expect(workflow).toContain("part: [code, 1/2, 2/2]");
  expect(workflow).toContain("run: pnpm check:code");
  expect(workflow).toMatch(/run: pnpm e2e --shard=\$\{\{ matrix\.part \}\}/);
  // It starts the app as a smoke run, and reads that it asked the network for nothing (B90).
  expect(workflow).toContain("run: node tests/start.mjs");
  expect(readFileSync("tests/start.mjs", "utf8")).toContain('[".", "--smoke", ');
  // Packaging runs on demand in release.yml (ADR 0042).
  expect(workflow).not.toContain("pnpm package:");
});

/* Release claims rest on the packaged smoke tests in the release workflow (ADR 0042). */
test("Release packages and smoke tests both platforms and publishes only from a tag (B48)", () => {
  expect(release).toContain("os: [windows-latest, macos-latest]");
  expect(release).toContain("workflow_dispatch:");
  expect(release).toContain('tags: ["v*"]');
  expect(release).toContain("run: pnpm package:win");
  expect(release).toContain("run: pnpm package:mac");
  expect(release).toContain("'release/win-unpacked/Project Hub.exe' -ArgumentList '--smoke'");
  expect(release).toContain('"$target/Project Hub.app/Contents/MacOS/Project Hub" --smoke');
  expect(release).toContain('codesign --verify --deep --strict "$app"');
  expect(release).toContain("name: project-hub-windows-x64");
  expect(release).toContain("name: project-hub-macos");
  // Only the tag-gated publish job may write; the packaging jobs stay read-only.
  expect(release.match(/contents: write/g)).toHaveLength(1);
  expect(release).toContain("if: startsWith(github.ref, 'refs/tags/v')");
  expect(release).toContain("gh release create");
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
