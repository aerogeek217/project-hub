import { relative, resolve } from "node:path";
import { build } from "esbuild";

/** What each host has that the other hasn't, by the one file that may use it (B102, ADR 0094). */
const hosts = {
  "apps/server/cloudflare.ts": /^cloudflare:/,
  "apps/server/node.ts": /^node:/,
};
/** Both hosts have these, and the same in both. */
const everywhere = new Set(["node:crypto", "node:zlib"]);
const root = resolve(import.meta.dirname, "../..");
const hostModules = {
  name: "host-modules",
  setup({ onResolve }) {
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
export const bundle = (
  outdir,
  entryPoints = Object.keys(hosts).map((path) => resolve(root, path)),
) =>
  build({
    ...{ entryPoints, outdir, bundle: true, metafile: true, logLevel: "silent" },
    // Modules named without `node:` aren't found, so nothing gets around the check that way.
    ...{ platform: "neutral", format: "esm", target: "es2024", mainFields: ["module", "main"] },
    ...{ outExtension: { ".js": ".mjs" }, legalComments: "none", plugins: [hostModules] },
  });
