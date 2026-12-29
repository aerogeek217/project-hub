import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// It exists only on Cloudflare, and the server's tests give a stand-in for what it does (B102).
const workers = { find: "cloudflare:workers", replacement: at("tests/server/fixtures/workers.ts") };

/**
 * With HUB_STORAGE, which names one of the server's two storage parts, the tests of the rules run
 * with every project read from the server's store in place of the catalog's (B102). Nothing in the
 * tests knows of it. Every test that opens a catalog is among them, also when a helper opens it for
 * them, so a new one joins by itself. These stay out, since they are about what only the catalog on
 * a computer has:
 */
const onlyThere = [
  /^state-/, // how it saves a project's state, and what it does when that is damaged
  /^long-notes/, // how much of a note it keeps there, which the server decides by age
  /^computer/, // what stays on the computer (ADR 0092)
  /^would-send/, // the rows it would send
  /\.bench\./, // how fast it is
];
const catalog = at("packages/sqlite/index.ts");
const stand = at("tests/server/fixtures/over-server.ts");
/** The file that an import without its ending means, among those a test can have. */
const fileOf = (from: string, path: string) =>
  [`${path}.ts`, `${path}/index.ts`]
    .map((one) => resolve(dirname(from), one))
    .find((one) => existsSync(one));
function overServer() {
  const known = new Map<string, boolean>();
  /** Whether a file of the tests opens a catalog, itself or by another file of the tests. */
  function opens(path: string): boolean {
    const had = known.get(path);
    if (had !== undefined) return had;
    known.set(path, false);
    const text = readFileSync(path, "utf8");
    const does = [...text.matchAll(/(?:from|import\() ?"(\.[^"]+)"/g)].some(([, name = ""]) => {
      const file = fileOf(path, name);
      return file === catalog || (!!file?.startsWith(at("tests/")) && opens(file));
    });
    known.set(path, does);
    return does;
  }
  const include = readdirSync(at("tests"), { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".test.ts") && !name.startsWith("server/"))
    .filter(
      (name) => !onlyThere.some((of) => of.test(basename(name))) && opens(at(`tests/${name}`)),
    )
    .map((name) => `tests/${name}`);
  const plugin: Plugin = {
    name: "over-server",
    enforce: "pre",
    resolveId(name, importer) {
      // Windows has either slash in a path, and the stand-in would import itself for ever.
      const here = importer && name.startsWith(".") && resolve(importer) !== stand;
      return here && fileOf(importer, name) === catalog ? stand : undefined;
    },
  };
  return { include, plugins: [plugin] };
}
const { include, plugins } = process.env.HUB_STORAGE
  ? overServer()
  : { include: undefined, plugins: [] };

// Windows with a slow or busy disk can take longer than five seconds for a test that is right, and
// longer than ten to get ready for one. On Linux both stay, so one that gets slow shows.
export default defineConfig({
  resolve: { alias: [workers] },
  plugins,
  test: {
    ...(include ? { include } : {}),
    testTimeout: process.platform === "linux" ? 5000 : 30000,
    hookTimeout: process.platform === "linux" ? 10000 : 60000,
    // Whatever a test writes, each store compares its saved states with the history as it closes (B160).
    env: { HUB_STRICT_STATE: "1" },
  },
});
