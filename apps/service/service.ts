import { list } from "../../packages/core";
import { openCatalog } from "../../packages/sqlite";

async function run() {
  const store = await openCatalog(process.argv[2] ?? ":memory:");
  try {
    console.log(JSON.stringify(list(store)));
  } finally {
    store.close();
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
