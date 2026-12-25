import { parentPort, workerData } from "node:worker_threads";
import { readCommits } from "../../packages/platform/commits";
import { scan } from "../../packages/platform/discovery";
import { indexDocs } from "../../packages/platform/docs";
import { gitStatus } from "../../packages/platform/git";

const result =
  workerData.kind === "scan"
    ? scan(
        workerData.root,
        workerData.exclusions,
        workerData.linked,
        workerData.ignored,
        workerData.depth,
      )
    : workerData.kind === "docs"
      ? indexDocs(workerData.projectId, workerData.locations, {
          synced: workerData.synced,
          limits: { milliseconds: workerData.milliseconds },
        })
      : workerData.kind === "commits"
        ? readCommits(workerData.task)
        : gitStatus(workerData.location);
result.then((value) => parentPort?.postMessage(value)).catch(() => parentPort?.postMessage(null));
