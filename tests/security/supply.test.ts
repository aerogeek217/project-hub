import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
// @ts-expect-error It is a script of the build, without types.
import { bundle } from "../../apps/server/bundle.mjs";

/*
 * Attacks on the hosted sync by way of the public repository, its workflows or a dependency (B108,
 * PH-25). Nobody can keep a dependency from being bad. This keeps the ways short on which one, or
 * somebody's pull request, would get to the server or to a secret.
 */
const read = (path: string) => readFileSync(path, "utf8");
const workflows = readdirSync(".github/workflows").map((name) => ({
  name,
  text: read(join(".github/workflows", name)),
}));

test("a pull request by a stranger gets no secret, no right to write and no way into a command", () => {
  expect(workflows.length).toBeGreaterThan(0);
  for (const { name, text } of workflows) {
    // This one runs a stranger's code with the repository's own rights.
    expect(text, name).not.toMatch(/pull_request_target|workflow_run/);
    expect(text, name).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(text, name).not.toMatch(/\$\{\{\s*secrets\./);
    // A title or a branch that somebody chose is never put into a command as it is.
    expect(text, name).not.toMatch(/\$\{\{[^}]*(?:github\.event\.|head_ref|github\.ref_name)/);
    const checkouts = text.split("actions/checkout@").length - 1;
    expect(text.split("persist-credentials: false").length - 1, name).toBe(checkouts);
    if (/pull_request/.test(text)) expect(text, name).not.toMatch(/: write$/m);
  }
});
test("no workflow brings anything to the server, so a merge never does", () => {
  for (const { name, text } of workflows)
    expect(text, name).not.toMatch(/wrangler|cloudflare|CLOUDFLARE|deploy/);
});

test("each package is the one in the lockfile, and only one of them runs a script of its own", () => {
  const lock = read("pnpm-lock.yaml");
  const packages = lock.slice(lock.indexOf("\npackages:"), lock.indexOf("\nsnapshots:"));
  const all = packages.match(/^ {4}resolution: .*$/gm) ?? [];
  expect(all.length).toBeGreaterThan(100);
  for (const one of all) expect(one).toMatch(/\{integrity: sha512-[A-Za-z0-9+/]{86}==\}$/);
  // The one address in it is within a word about a package that is out of date.
  expect(lock.replace(/^ {4}deprecated: .*$/gm, "")).not.toMatch(/git\+|github:|https?:\/\//);
  const builds = /^allowBuilds:\n((?: {2}.*\n)+)/m.exec(read("pnpm-workspace.yaml"))?.[1] ?? "";
  expect(builds.match(/^ {2}\S+: true$/gm)).toEqual(["  esbuild: true"]);
  // The catalog of packages is asked over HTTPS, and nothing in the repository says otherwise.
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
  expect(
    files.filter((name) => /(^|\/)\.(npmrc|env[^/]*|dev\.vars|pnpmfile\.c?js)$/.test(name)),
  ).toEqual([]);
});

test("the server has one package of somebody else's in it, and calls nobody", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-supply-"));
  try {
    const { metafile } = await bundle(dir);
    const others = Object.keys(metafile.inputs).flatMap(
      (path) => /node_modules\/((?:@[^/]+\/)?[^/]+)\/(?!.*node_modules)/.exec(path)?.[1] ?? [],
    );
    expect([...new Set(others)]).toEqual(["zod"]);
    const own = Object.keys(metafile.inputs).filter((path) => !path.includes("node_modules"));
    for (const path of own) {
      const text = read(path).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(text, path).not.toMatch(/(?<!async )(?<![\w.])fetch\(|new WebSocket|\bconnect\(/);
      expect(text, path).not.toMatch(/\beval\(|new Function|child_process|process\.env/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nothing that looks like a real key is in the repository", () => {
  const kinds = [
    ...[
      "-----BEGIN [A-Z ]*PRIVATE KEY-----",
      "gh[pousr]_[A-Za-z0-9]{36}",
      "github_pat_[A-Za-z0-9_]{50}",
    ],
    ...["sk-ant-[A-Za-z0-9_-]{40}", "sk-(proj-)?[A-Za-z0-9_-]{40}", "AKIA[0-9A-Z]{16}"],
    ...["hub_[A-Za-z0-9_-]{43}", "xox[abpr]-[0-9A-Za-z-]{20}", "MC4CAQAwBQYDK2Vw[A-Za-z0-9_-]{40}"],
  ];
  let found = "";
  try {
    found = execFileSync("git", ["grep", "-nIE", "-e", kinds.join("|")], { encoding: "utf8" });
  } catch (error) {
    // It ends with 1 when there is nothing.
    if ((error as { status?: number }).status !== 1) throw error;
  }
  // Two tests have made-up ones, to see that Hub hides them.
  const made = /^tests\/(security\/|closing\.test\.ts|publishing\.test\.ts)/;
  const real = found.split("\n").filter((line) => line && !made.test(line));
  expect(real.map((line) => line.split(":").slice(0, 2).join(":"))).toEqual([]);
});
