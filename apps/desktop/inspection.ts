import { parentPort, workerData } from "node:worker_threads";
import { readCommits } from "../../packages/platform/commits";
import { scan } from "../../packages/platform/discovery";
import { indexDocs } from "../../packages/platform/docs";
import { gitStatus, repositoryOf } from "../../packages/platform/git";
import { PublishError, readPlace } from "../../packages/platform/publishing";
import type { PlaceSaid, PlaceToRead } from "./readApart";

const publish = (place: PlaceToRead): Promise<PlaceSaid> =>
  readPlace(place).then(
    (read) => ({ read }),
    (error: unknown) =>
      error instanceof PublishError
        ? { stopped: error.reason, about: error.about }
        : { stopped: "moved" },
  );
const result: Promise<unknown> =
  workerData.kind === "scan"
    ? scan(workerData.root, workerData.linked, workerData.depth)
    : workerData.kind === "docs"
      ? indexDocs(workerData.projectId, workerData.locations, {
          synced: workerData.synced,
          limits: { milliseconds: workerData.milliseconds },
        })
      : workerData.kind === "commits"
        ? readCommits(workerData.task)
        : workerData.kind === "publish"
          ? publish(workerData.place)
          : workerData.kind === "repository"
            ? repositoryOf(workerData.location).then((repo) => ({ repo }))
            : gitStatus(workerData.location);
result.then((value) => parentPort?.postMessage(value)).catch(() => parentPort?.postMessage(null));
