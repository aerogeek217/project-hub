import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import type { Exit } from "../contracts/launches";
import type { Location } from "../contracts/locations";
import type { NamedLaunch } from "../core/launches";
import { checkLocation, inspectLocation } from "./locations";

export async function resolveLaunch(root: Location, item: NamedLaunch) {
  if ((await checkLocation(root)) !== "available") throw Error("Unavailable");
  return inspectLocation(join(root.path, item.cwd), "folder");
}

// Fixed child code. Never interpolate arguments or start the runtime inside an untrusted tree.
const checkFiles = `
const fs=require("node:fs")
const {path,device,fileId,argv}=JSON.parse(Buffer.from(process.argv[1],"base64url"))
process.chdir(path)
const current=fs.lstatSync(".",{bigint:true})
if(String(current.dev)!==device||String(current.ino)!==fileId)process.exit(2)
process.exit(argv.every(name=>fs.lstatSync(name,{throwIfNoEntry:false})?.isFile())?0:1)
`;
export function execute(directory: Location, argv: string[]): Promise<Exit> {
  const { path, device, fileId } = directory;
  const input = Buffer.from(JSON.stringify({ path, device, fileId, argv })).toString("base64url");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", checkFiles, "--", input], {
      cwd: dirname(process.execPath),
      shell: false,
      windowsHide: true,
      stdio: "ignore",
      env: { SystemRoot: process.env.SystemRoot, ELECTRON_RUN_AS_NODE: "1", ELECTRON_NO_ASAR: "1" },
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, 5000);
    child.once("error", () => {
      clearTimeout(timer);
      resolve("failed");
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve(timedOut ? "timeout" : (code ?? "failed"));
    });
  });
}
