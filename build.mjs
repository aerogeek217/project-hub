import { build } from "esbuild";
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
