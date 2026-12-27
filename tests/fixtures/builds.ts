import { execFileSync } from "node:child_process";
import { dirname, join, posix } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import type { openCatalog } from "../../packages/sqlite";

/* Other builds of Hub, and what is in a data file, for the tests of an upgrade. */

/** Hub's store as another commit has it, without a file of that commit on the disk. */
export async function storeAt(
  commit: string,
  dir: string,
): Promise<{ openCatalog: typeof openCatalog }> {
  const root = join(__dirname, "../..");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, maxBuffer: 1e9, encoding: "utf8" });
  const files = new Set(git("ls-tree", "-r", "--name-only", commit, "packages").split("\n"));
  const outfile = join(dir, "old.mjs");
  await build({
    stdin: { contents: `export * from "./packages/sqlite/index";`, resolveDir: root, loader: "ts" },
    ...{ bundle: true, platform: "node", format: "esm", outfile, logLevel: "error" },
    plugins: [
      {
        name: "commit",
        setup(b) {
          b.onResolve({ filter: /^\./ }, ({ namespace, importer, path }) => {
            const base = posix.join(namespace === "old" ? dirname(importer) : "", path);
            const all = [base, `${base}.ts`, `${base}/index.ts`];
            const found = all.find((name) => files.has(name));
            return found ? { path: found, namespace: "old" } : undefined;
          });
          b.onResolve({ filter: /^[^.]/ }, ({ namespace, path, kind }) =>
            namespace === "old" && !path.startsWith("node:")
              ? b.resolve(path, { resolveDir: root, kind })
              : undefined,
          );
          b.onLoad({ filter: /.*/, namespace: "old" }, ({ path }) => ({
            ...{ contents: git("show", `${commit}:${path}`), loader: "ts" as const },
          }));
        },
      },
    ],
  });
  return import(outfile);
}
const raw = <T>(path: string, run: (db: DatabaseSync) => T) => {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
};
/** The number of the data format in a file. */
export const versionOf = (path: string) =>
  raw(path, (db) => Number(db.prepare("PRAGMA user_version").get()?.user_version));
/** Every row of every table. */
export const allRows = (path: string) =>
  raw(path, (db) =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all()
      .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
