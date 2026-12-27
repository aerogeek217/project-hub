import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
// It exists only on Cloudflare, and the server's tests give a stand-in for what it does (B102).
const workers = { find: "cloudflare:workers", replacement: at("tests/server/fixtures/workers.ts") };

/**
 * With HUB_STORAGE, which names one of the server's two storage parts, the tests of the rules run
 * with every project read from the server's store in place of the catalog's (B102). Nothing in the
 * tests knows of it. Every test that opens a catalog is among them, so a new one joins by itself,
 * but for those about what only the catalog on a computer has:
 */
const onlyThere = [
  /^state-/, // how it saves a project's state, and what it does when that is damaged
  /^long-notes/, // how much of a note it keeps there, which the server decides by age
  /^computer/, // what stays on the computer (ADR 0092)
  /^would-send/, // the rows it would send
  /\.bench\./, // how fast it is
];
function overServer() {
  const reads = (path: string) => readFileSync(at(path), "utf8");
  const fixtures = readdirSync(at("tests/fixtures"))
    .filter((name) => /from "\.\.\/\.\.\/packages\/sqlite"/.test(reads(`tests/fixtures/${name}`)))
    .map((name) => name.replace(/\.ts$/, ""));
  const opens = new RegExp(`from "(\\.\\./packages/sqlite|\\./fixtures/(${fixtures.join("|")}))"`);
  const include = readdirSync(at("tests"))
    .filter((name) => name.endsWith(".test.ts") && !onlyThere.some((of) => of.test(name)))
    .map((name) => `tests/${name}`)
    .filter((path) => opens.test(reads(path)));
  const catalog = {
    find: /^(?:\.\.\/)+(?:packages\/)?sqlite$/,
    replacement: at("tests/server/fixtures/over-server.ts"),
  };
  return { include, alias: [workers, catalog] };
}
const { include, alias } = process.env.HUB_STORAGE
  ? overServer()
  : { include: undefined, alias: [workers] };

// A Mac that is short of memory and hosted Windows with its slow disk can take longer than five
// seconds for a test that is right. On Linux the five seconds stay, so one that gets slow shows.
export default defineConfig({
  resolve: { alias },
  test: {
    ...(include ? { include } : {}),
    testTimeout: process.platform === "linux" ? 5000 : 30000,
    // Whatever a test writes, each store compares its saved states with the history as it closes (B160).
    env: { HUB_STRICT_STATE: "1" },
  },
});
