import { join, resolve } from "node:path";
import { restoreBackup, saveBackup } from "../../packages/sqlite/recovery";

async function run() {
  const [op, path, target] = process.argv.slice(2);
  if (op === "backup" && path && !target)
    console.log(await saveBackup(join(resolve(path), "catalog.sqlite")));
  else if (op === "restore" && path && target) {
    restoreBackup(resolve(path), resolve(target));
    console.log("Verified and restored to a new directory");
  } else throw Error("Use backup <profile> or restore <backup> <new-directory>");
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
