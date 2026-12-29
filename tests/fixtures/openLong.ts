import { dispatch } from "../../packages/core/clients";
import { listSince } from "../../packages/core/since";
import { openCatalog } from "../../packages/sqlite";

/* Opens a catalog as Hub does, has an agent claim an issue in it, and says how long that took and how much memory (B160). */
const [file = "", projectId = ""] = process.argv.slice(2);
const peak = () => Math.round(process.resourceUsage().maxRSS / 1000);
const start = performance.now();
const store = await openCatalog(file);
const opened = performance.now();
const { projects } = listSince(store, {});
const loaded = performance.now();
const loadedMB = peak();
const grant = { client: "g/s1", projectId, write: true, name: "Builder" };
const ask = (operation: string, payload: object) =>
  dispatch(store, grant, {
    ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
  }) as { ok: boolean; items?: { id: string }[]; revision: number };
const first = ask("list", { stage: "To do" });
const listed = performance.now();
const id = first.items?.[0]?.id;
const claimed = ask("claim", { id, expectedRevision: first.revision });
const done = performance.now();
const again = ask("progress", {
  ...{ id, expectedRevision: claimed.revision, note: "The first half is done" },
});
const wrote = performance.now();
// It reads every long note from the history.
const found = ask("search", { words: "half done" });
const searched = performance.now();
store.close();
console.log(
  JSON.stringify({
    entries: projects[0]?.revision,
    ok: [first.ok, claimed.ok, again.ok, found.ok],
    openAndLoadMs: Math.round(loaded - start),
    openMs: Math.round(opened - start),
    listMs: Math.round(listed - loaded),
    claimMs: Math.round(done - listed),
    progressMs: Math.round(wrote - done),
    searchMs: Math.round(searched - wrote),
    loadedMB,
    peakMB: peak(),
  }),
);
