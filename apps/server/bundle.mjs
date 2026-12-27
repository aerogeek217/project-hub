import { mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { build, transform } from "esbuild";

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
 * check sees. The build writes the first ones as a name that nothing else has, and finds that.
 */
const mark = "onlyOnOneHost";
const names = [
  ...["caches", "WebSocketPair", "HTMLRewriter", "Bun", "Deno"],
  ...["process.getBuiltinModule", "process.binding", "import.meta.resolve", "import.meta.dirname"],
  ...["import.meta.filename", "import.meta.url"],
];
const define = Object.fromEntries(names.map((name) => [name, `${mark}.${name.replace(/\W/g, "_")}`]));
const unseen = {
  "a module by a name that is worked out": /\bimport\s*\(|\b__require\w*\(/,
  "what only one host has": new RegExp(`\\b${mark}\\d*\\.(\\w+)`),
};
const hostModules = {
  name: "host-modules",
  setup({ onResolve }) {
    onResolve({ filter: /^(?:https?:|data:|\/\/)/ }, ({ path }) => ({
      errors: [{ text: `Nothing may come from ${path}` }],
    }));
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
    ...{ outExtension: { ".js": ".mjs" }, legalComments: "none", plugins: [hostModules], define },
    write: false,
  });
  for (const { path, text } of built.outputFiles) {
    // Without its comments, which can say anything.
    const { code } = await transform(text, { minifyWhitespace: true, format: "esm" });
    for (const [what, pattern] of Object.entries(unseen)) {
      const [found, name = ""] = pattern.exec(code) ?? [];
      if (found) throw Error(`${relative(outdir, path)} uses ${what}: ${name || found}`);
    }
  }
  mkdirSync(outdir, { recursive: true });
  for (const { path, contents } of built.outputFiles) writeFileSync(path, contents);
  return built;
}
