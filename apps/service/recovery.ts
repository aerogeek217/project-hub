import { join, resolve } from "node:path";
import { exportCatalog } from "../../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../../packages/sqlite/recovery";

async function run() {
  const [op, path, target] = process.argv.slice(2);
  if (op === "backup" && path && !target)
    console.log(await saveBackup(join(resolve(path), "catalog.sqlite")));
  else if (op === "restore" && path && target) {
    restoreBackup(resolve(path), resolve(target));
    console.log("Verified and restored to a new directory");
  } else if (op === "export" && path && target) {
    await exportCatalog(resolve(path), resolve(target));
    console.log("Exported JSON and Markdown");
  } else
    throw Error(
      "Use backup <profile>, restore <backup> <new-directory> or export <profile> <new-directory>",
    );
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
