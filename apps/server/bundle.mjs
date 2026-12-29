import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { build } from "esbuild";
import { parseAst } from "vite";

/** What each host has that the other hasn't, by the one file that may use it (B102, ADR 0094). */
const hosts = {
  "apps/server/cloudflare.ts": /^cloudflare:/,
  "apps/server/node.ts": /^node:/,
};
/** Both hosts have these, and the same in both. */
const everywhere = new Set(["node:crypto", "node:zlib"]);
const root = resolve(import.meta.dirname, "../..");
/**
 * What only one host or a third one has without importing it, and what can bring in a module that no
 * check sees. This finds what somebody uses without thinking of the other host. Whoever hides it on
 * purpose gets past.
 */
const notShared = new Set([
  ...["caches", "WebSocketPair", "HTMLRewriter", "Bun", "Deno"],
  ...["getBuiltinModule", "binding", "dlopen"],
]);
/** Why a part of the finished code can't be, or nothing. Texts and comments aren't code. */
function wrong(node) {
  if (node.type === "ImportExpression" && !everywhere.has(node.source.value))
    return "a module by a name that is worked out";
  if (node.type === "MetaProperty") return "import.meta, which each host fills in differently";
  if (node.type !== "Identifier") return undefined;
  if (node.name.startsWith("__require")) return "a module by a name that is worked out";
  return notShared.has(node.name) ? `${node.name}, which only one host has` : undefined;
}
function findIn(node) {
  if (node === null || typeof node !== "object") return undefined;
  if (Array.isArray(node)) return node.map(findIn).find(Boolean);
  return (node.type && wrong(node)) || Object.values(node).map(findIn).find(Boolean);
}
const hostModules = {
  name: "host-modules",
  setup({ onResolve }) {
    onResolve({ filter: /^(?:https?:|data:|\/\/)/ }, ({ path }) => ({
      errors: [{ text: `Nothing may come from ${path}` }],
    }));
    // Also by its full path, as from a folder on another drive of Windows.
    onResolve({ filter: /^(?:\.|\/|[a-z]:)/i }, ({ path, importer, kind }) => {
      if (kind === "entry-point") return undefined;
      const name = relative(root, resolve(dirname(importer), path)).replaceAll("\\", "/");
      // A test may begin with more than the host's file has.
      if (relative(root, importer).replaceAll("\\", "/").startsWith("tests/")) return undefined;
      return hosts[`${name.replace(/\.ts$/, "")}.ts`]
        ? { errors: [{ text: `Nothing may import ${name}, which is for one host` }] }
        : undefined;
    });
    onResolve({ filter: /^(?:cloudflare|node):/ }, ({ path, importer }) => {
      const from = relative(root, importer).replaceAll("\\", "/");
      if (everywhere.has(path) || hosts[from]?.test(path)) return { path, external: true };
      return { errors: [{ text: `${from} may not use ${path}, which only one host has` }] };
    });
  },
};
/**
 * The server for each host, outside of `dist`, since the app is packed from there. It fails when
 * anything but a host's own file needs that host.
 */
export async function bundle(
  outdir,
  entryPoints = Object.keys(hosts).map((path) => resolve(root, path)),
) {
  const built = await build({
    ...{ entryPoints, outdir, bundle: true, metafile: true, logLevel: "silent" },
    // Modules named without `node:` aren't found, so nothing gets around the check that way.
    ...{ platform: "neutral", format: "esm", target: "es2024", mainFields: ["module", "main"] },
    ...{ outExtension: { ".js": ".mjs" }, legalComments: "none", plugins: [hostModules] },
    write: false,
  });
  for (const { path, text } of built.outputFiles) {
    const found = findIn(parseAst(text));
    if (found) throw Error(`${relative(outdir, path)} uses ${found}`);
  }
  mkdirSync(outdir, { recursive: true });
  for (const { path, contents } of built.outputFiles) writeFileSync(path, contents);
  return built;
}
