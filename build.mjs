import { copyFileSync } from "node:fs";
import { build } from "esbuild";
import { bundle } from "./apps/server/bundle.mjs";
await build({
  entryPoints: ["apps/desktop/inspection.ts", "apps/desktop/main.ts", "apps/desktop/preload.ts", "apps/service/service.ts", "apps/service/recovery.ts", "apps/service/client.ts", "apps/service/hook.ts"],
  bundle: true,
  platform: "node",
  target: "node24",
  external: ["electron"],
  outdir: "dist",
  entryNames: "[name]",
  outExtension: { ".js": ".cjs" },
});
// Programs the owner may run beside Hub (ADR 0065). Each is a main.ts, so they are named here.
await build({
  entryPoints: { turn: "apps/turn/main.ts", runner: "apps/runner/main.ts" },
  bundle: true,
  platform: "node",
  target: "node24",
  outdir: "dist",
  outExtension: { ".js": ".cjs" },
});
// The spelling dictionary Hub brings along, so that Electron fetches none (B90), and its terms.
for (const name of ["en-US-10-2.bdic", "en-US-LICENSE.txt"])
  copyFileSync(`apps/desktop/dictionaries/${name}`, `dist/${name}`);
// The light server isn't part of the app, so it has a folder of its own (B102, ADR 0094).
await bundle("dist-server");
