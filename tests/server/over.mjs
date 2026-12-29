import { spawnSync } from "node:child_process";

// The tests of the rules over the server's store, once with each storage part (B102).
for (const HUB_STORAGE of ["Node", "Cloudflare"]) {
  console.log(`The rules over the server's store, with the storage of ${HUB_STORAGE}`);
  const { status } = spawnSync(
    process.execPath,
    ["node_modules/vitest/vitest.mjs", "run"],
    { stdio: "inherit", env: { ...process.env, HUB_STORAGE } },
  );
  if (status) process.exit(status);
}
