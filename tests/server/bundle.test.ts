import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
// @ts-expect-error It is a script of the build, without types.
import { bundle } from "../../apps/server/bundle.mjs";

/** The build of the server refuses what only one host has, outside of that host's file (B102). */
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-bundle-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("each host's build needs that host and nothing of the other", async () => {
  const { metafile } = await bundle(dir);
  const needs = Object.fromEntries(
    Object.entries(
      metafile.outputs as Record<string, { imports: { path: string; external?: boolean }[] }>,
    ).map(([path, { imports }]) => [
      path.replace(/^.*\//, ""),
      [...new Set(imports.filter(({ external }) => external).map(({ path }) => path))].sort(),
    ]),
  );
  expect(needs["cloudflare.mjs"]).toEqual(["cloudflare:workers", "node:crypto", "node:zlib"]);
  expect(needs["node.mjs"]).toContain("node:sqlite");
  expect(needs["node.mjs"]?.some((path) => path.startsWith("cloudflare:"))).toBe(false);
  // Nothing of the app or of a computer's catalog comes along. The one file is what computers sign with.
  for (const input of Object.keys(metafile.inputs))
    expect(input).not.toMatch(
      /apps\/(web|desktop|service)|packages\/sqlite|packages\/platform\/(?!(signing|agentKeys|sessionName)\.ts$)|electron/,
    );
});
test.each(["node:sqlite", "node:fs", "fs", "cloudflare:workers", "electron"])(
  "a file that needs %s can't be built into the server",
  async (name) => {
    const entry = join(dir, "x.ts");
    writeFileSync(entry, `import * as one from "${name}";\nconsole.log(one);\n`);
    await expect(bundle(join(dir, "out"), [entry])).rejects.toThrow(name);
  },
);
test.each([
  ['import("node:" + name)', "worked out"],
  ["require(name)", "worked out"],
  ['process.getBuiltinModule("node:fs")', "getBuiltinModule"],
  ["caches.default", "caches"],
  ["new WebSocketPair()", "WebSocketPair"],
  ['Bun.file("x")', "Bun"],
  ['Deno.readTextFile("x")', "Deno"],
  ["import.meta.resolve(name)", "import.meta"],
  ["import.meta.url", "import.meta"],
  ["globalThis.caches", "caches"],
  ["(({ getBuiltinModule }) => getBuiltinModule(name))(process)", "getBuiltinModule"],
])("%s can't be built into the server, though nothing imports it", async (code, says) => {
  const entry = join(dir, "x.ts");
  writeFileSync(entry, `const name = String(Date.now());\nconsole.log(name, ${code});\n`);
  await expect(bundle(join(dir, "out"), [entry])).rejects.toThrow(says);
  expect(existsSync(join(dir, "out"))).toBe(false);
});
test("only the build itself begins with a host's file, and nothing imports one", async () => {
  const entry = join(dir, "x.ts");
  for (const host of ["node", "cloudflare"]) {
    const from = join(process.cwd(), "apps/server", host).replaceAll("\\", "/");
    const path = relative(dir, from).replaceAll("\\", "/");
    writeFileSync(entry, `import * as one from "${path}";\nconsole.log(one);\n`);
    await expect(bundle(join(dir, "out"), [entry])).rejects.toThrow("for one host");
  }
});
test("what only reads like it is no reason to refuse", async () => {
  const entry = join(dir, "x.ts");
  const says = "the import (it takes a while) of caches";
  const code = `import { randomInt } from "node:crypto";
class Files { import(name: string) { return name + ${JSON.stringify(says)}; } }
// import(name), caches, require(name)
console.log(new Files().import("x"), randomInt(2), (await import("node:crypto")).randomInt(2));\n`;
  writeFileSync(entry, code);
  await expect(bundle(join(dir, "out"), [entry])).resolves.toBeDefined();
});
test("nothing comes from an address on the web", async () => {
  const entry = join(dir, "x.ts");
  writeFileSync(entry, `import one from "https://example.com/one.js";\nconsole.log(one);\n`);
  await expect(bundle(join(dir, "out"), [entry])).rejects.toThrow("example.com");
});
test("the server's folder isn't the one that the app is packed from", () => {
  expect(readFileSync("build.mjs", "utf8")).toContain('bundle("dist-server")');
  const { build } = JSON.parse(readFileSync("package.json", "utf8"));
  expect(JSON.stringify(build.files)).not.toContain("dist-server");
});
