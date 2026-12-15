import { parentPort, workerData } from "node:worker_threads";
import { scan } from "../../packages/platform/discovery";
import { gitStatus } from "../../packages/platform/git";

const result =
  workerData.kind === "scan"
    ? scan(workerData.root, workerData.exclusions, workerData.linked)
    : gitStatus(workerData.location);
result.then((value) => parentPort?.postMessage(value)).catch(() => parentPort?.postMessage(null));
