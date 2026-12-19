import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const workflow = readFileSync(".github/workflows/verify.yml", "utf8");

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
    "hook.cjs",
    "skills/project-hub/SKILL.md",
  ]);
  expect(manifest.scripts["package:mac"]).toMatch(/electron-builder --mac --publish never$/);
});

test("CI verifies and smoke tests Linux, Windows and macOS (B38)", () => {
  expect(workflow).toContain("os: [ubuntu-latest, windows-latest, macos-latest]");
  expect(workflow).toMatch(/TMPDIR: \$\{\{ runner\.os == 'macOS' && runner\.temp/);
  expect(workflow).toContain('"$target/Project Hub.app/Contents/MacOS/Project Hub" --smoke');
  expect(workflow).toContain("name: project-hub-macos");
  // Ad hoc signing must also happen on PR builds, or the app has an invalid signature.
  expect(workflow).toContain('CSC_FOR_PULL_REQUEST: "true"');
  expect(workflow).toContain('codesign --verify --deep --strict "$app"');
});
