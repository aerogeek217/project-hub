import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Build } from "../../../apps/hosting/stage";

const here = resolve(import.meta.dirname, "../../..");
/** A small repository with the hosting part in it and a made-up server, checked out at a tag. */
export function checkout(tag: string) {
  const root = mkdtempSync(join(tmpdir(), "hub-repo-"));
  const git = (...args: string[]) => {
    const about = ["user.name=Test", "user.email=test@example.com", "commit.gpgsign=false"];
    const more = [...about, "tag.gpgsign=false", "core.autocrlf=false"].flatMap((one) => [
      "-c",
      one,
    ]);
    const run = spawnSync("git", ["-C", root, ...more, ...args], { encoding: "utf8" });
    if (run.status) throw Error(run.stderr);
    return run.stdout.trim();
  };
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  cpSync(join(here, "apps/hosting"), join(root, "apps/hosting"), { recursive: true });
  for (const name of [
    "package.json",
    "apps/server/bundle.mjs",
    ...["find.ts", "git.ts", "keys.ts"].map((one) => `apps/runner/${one}`),
  ])
    write(name, readFileSync(join(here, name), "utf8"));
  write("pnpm-lock.yaml", "packages: {}\n");
  write("node_modules/.pnpm/lock.yaml", "packages: {}\n");
  write("apps/server/cloudflare.ts", "export {};\n");
  write(".gitignore", "node_modules\ndist-server\nsecret.ts\n");
  git("init", "--quiet", "--initial-branch=main");
  git("add", ".");
  git("commit", "--quiet", "-m", "The first server");
  git("tag", tag);
  /** Files that go into the program, on top of the server's own. */
  const more: string[] = [];
  const build: Build = async (outdir, [entry = ""]) => {
    mkdirSync(outdir, { recursive: true });
    writeFileSync(join(outdir, "cloudflare.mjs"), "export {};\n");
    const names = [entry, ...more.map((name) => join(root, name))];
    const inputs = Object.fromEntries(names.map((name) => [name, {}]));
    const exports = ["HubAccess", "HubPictures", "HubProject", "default"];
    return { metafile: { inputs, outputs: { "cloudflare.mjs": { exports } } } };
  };
  return {
    ...{ root, git, write, build, more },
    /** As if the owner had decided to have wrangler. Nothing here ever runs it. */
    wrangler() {
      const about = { version: "4.177.0", bin: { wrangler: "./bin/wrangler.js" } };
      write("node_modules/wrangler/package.json", JSON.stringify(about));
    },
    close: () => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}
