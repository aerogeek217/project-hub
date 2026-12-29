import { list } from "../../packages/core";
import { withNotes } from "../../packages/core/notes";
import { openCatalog } from "../../packages/sqlite";

async function run() {
  const store = await openCatalog(process.argv[2] ?? ":memory:");
  try {
    const { projects, ...all } = list(store);
    const whole = projects.map((p) => withNotes(p, store.notes));
    console.log(JSON.stringify({ ...all, projects: whole }));
  } finally {
    store.close();
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
