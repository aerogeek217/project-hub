import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { PublishedPlace, PublishStop } from "../../packages/contracts/publishing";
import { PublishError, type ReadFiles } from "../../packages/platform/publishing";

/** Node worker startup needs a real file in packaged builds. */
export const inspectionFile = () =>
  join(__dirname, "inspection.cjs").replace(
    /app\.asar([\\/])dist([\\/])inspection\.cjs$/,
    "app.asar.unpacked$1dist$2inspection.cjs",
  );

export type PlaceToRead = Pick<PublishedPlace, "kind" | "path">;
export type PlaceTask = { kind: "publish"; place: PlaceToRead };
export type PlaceSaid = { read: ReadFiles } | { stopped: PublishStop; about?: string };
/**
 * What the owner picked to publish, read in a thread of its own (B212). Hub searches up to 16 MB of
 * each file for addresses, which can take seconds, and its window goes on meanwhile.
 */
export function readPlaceApart(
  { kind, path }: PlaceToRead,
  signal?: AbortSignal,
  script = inspectionFile(),
): Promise<ReadFiles> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new PublishError("stopped"));
    const task: PlaceTask = { kind: "publish", place: { kind, path } };
    const worker = new Worker(script, { workerData: task });
    const end = () => {
      reject(new PublishError("stopped"));
      void worker.terminate();
    };
    signal?.addEventListener("abort", end, { once: true });
    worker.once("message", (said: PlaceSaid) => {
      if ("read" in said) resolve(said.read);
      else reject(new PublishError(said.stopped, said.about));
    });
    // It ended without a word, so nothing is known of the files.
    const lost = () => reject(new PublishError("moved"));
    worker.once("error", lost);
    worker.once("exit", () => {
      signal?.removeEventListener("abort", end);
      lost();
    });
  });
}
