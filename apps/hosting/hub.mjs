import { join, resolve } from "node:path";
import { runnerImport } from "vite";

/*
 * What a person runs to put the light server on Cloudflare, to put a project back, and to try both
 * (B107). It is no part of the app or of the server. docs/b107-hosting-2026-12-27.md has the steps.
 */
const root = resolve(import.meta.dirname, "../..");
// The build names its files from here, and they are part of the program.
process.chdir(root);
const parts = {
  deploy: "apps/hosting/deploy.ts",
  back: "apps/hosting/back.ts",
  drill: "tests/server/hosting/drill.ts",
};
const [what = "", ...args] = process.argv.slice(2);
/** The repository's own TypeScript, without a build before. */
const load = async (path) =>
  (await runnerImport(join(root, path), { root, configFile: false, logLevel: "error" })).module;
if (!Object.hasOwn(parts, what)) {
  console.log("node apps/hosting/hub.mjs deploy | back | drill");
  process.exit(what ? 1 : 0);
}
const { start } = await load(parts.deploy);
const person = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !process.env.CI;
try {
  const part = await load(parts[what]);
  process.exitCode = await part[what](args, { root, person, start, say: (line) => console.log(line) });
} catch (error) {
  // Each part has its own copy of the class, so this goes by what it has in common.
  if (error?.constructor?.name !== "Refused") throw error;
  console.error(error.message);
  process.exitCode = 1;
}
