import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
// @ts-expect-error It is a script of the build, without types.
import { bundle } from "../server/bundle.mjs";
import { type Settings, settingsOf } from "./config";
import { Refused } from "./tag";

/*
 * The folder that goes to Cloudflare, with exactly what goes there (B107): the server as `pnpm build`
 * makes it, and the settings.
 */
export type Where = {
  /** A server of its own for made-up data, which the drills use and which can be thrown away. */
  trial: boolean;
  /** The owner's own address for it, or nothing for the one that Cloudflare gives. */
  domain?: string | undefined;
};
/** A build says which files it was made from, and what its program has for others. */
export type Built = {
  metafile: { inputs: Record<string, unknown>; outputs: Record<string, { exports: string[] }> };
};
export type Build = (outdir: string, entries: string[]) => Promise<Built>;
export type Stage = {
  dir: string;
  config: string;
  settings: Settings & { workers_dev: boolean };
  /** Each file of the repository that is in it, and each package. */
  files: string[];
  packages: string[];
  size: number;
  packed: number;
  /** SHA-256 of the program. */
  hash: string;
};
/** Cloudflare takes a program of up to 64 MiB, on the free plan too (its docs, 22 December 2026). */
const most = 64 * 1024 * 1024;
/** What reads the tag and decides what goes up has to be the tag's as well. */
const own = [
  ...[
    ...["config.ts", "deploy.ts", "goes-back.mjs", "back.ts", "hub.mjs", "stage.ts", "tag.ts"],
    "wrangler.jsonc",
  ].map((name) => `apps/hosting/${name}`),
  // They find Git and start it.
  ...["find.ts", "git.ts", "keys.ts"].map((name) => `apps/runner/${name}`),
];

/**
 * Builds into `dist-server/<name>`. With `back` the module that puts a project back to an earlier
 * point goes on top of the server (goes-back.mjs).
 */
export async function stage(
  root: string,
  { trial, domain }: Where,
  { back = false, build = bundle as Build } = {},
): Promise<Stage> {
  const dir = join(root, "dist-server", back ? "back" : "deploy");
  rmSync(dir, { recursive: true, force: true });
  const { metafile } = await build(dir, [join(root, "apps/server/cloudflare.ts")]);
  const program = readFileSync(join(dir, "cloudflare.mjs"));
  if (program.length > most) throw new Refused("The server is larger than Cloudflare takes.");
  const settings = settingsOf(root);
  const classes = Object.keys(settings.exports).sort();
  const bound = settings.durable_objects.bindings.map((one) => one.class_name).sort();
  const has = new Set(Object.values(metafile.outputs).flatMap((one) => one.exports));
  if (String(classes) !== String(bound) || classes.some((name) => !has.has(name)))
    throw new Refused("The settings name other classes than the server has.");
  // Relative to where this runs, which is how the build names them.
  const inputs = Object.keys(metafile.inputs);
  const isPackage = (path: string) => /(^|\/)node_modules\//.test(path);
  const packages = inputs.filter(isPackage).map((path) => {
    const [, name = path] = /node_modules\/\.pnpm\/([^/]+)\//.exec(path) ?? [];
    return name;
  });
  const with_: Stage["settings"] = {
    ...settings,
    ...(trial ? { name: "project-hub-trial" as Settings["name"] } : {}),
    workers_dev: domain === undefined,
  };
  const more = back
    ? {
        main: "./goes-back.mjs",
        // The server is a second module beside it, exactly as it would be alone.
        find_additional_modules: true,
        rules: [{ type: "ESModule", globs: ["cloudflare.mjs"], fallthrough: false }],
      }
    : {};
  if (back) copyFileSync(join(root, "apps/hosting/goes-back.mjs"), join(dir, "goes-back.mjs"));
  const config = join(dir, "wrangler.json");
  writeFileSync(config, `${JSON.stringify({ ...with_, ...more }, null, 2)}\n`);
  return {
    ...{ dir, config, settings: with_ },
    files: [
      ...inputs.filter((path) => !isPackage(path)).map((path) => resolve(path)),
      ...["apps/server/bundle.mjs", "package.json", "pnpm-lock.yaml", ...own].map((name) =>
        join(root, name),
      ),
    ],
    packages: [...new Set(packages)].sort(),
    ...{ size: program.length, packed: gzipSync(program).length },
    hash: createHash("sha256").update(program).digest("hex"),
  };
}
/** Where wrangler is, once the owner has decided to have it here, and which one. */
export function wranglerIn(root: string): { run: string; version: string } | undefined {
  const at = join(root, "node_modules/wrangler");
  if (!existsSync(join(at, "package.json"))) return undefined;
  const { version, bin } = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
  return { run: join(at, typeof bin === "string" ? bin : bin.wrangler), version: String(version) };
}
