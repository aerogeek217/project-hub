import { list } from "../../packages/core";
import { openCatalog } from "../../packages/sqlite";

const store = openCatalog(process.argv[2] ?? ":memory:");
try {
  console.log(JSON.stringify(list(store)));
} finally {
  store.close();
}
