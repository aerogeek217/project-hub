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
