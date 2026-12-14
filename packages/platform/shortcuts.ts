import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { Project } from "../contracts";
import { type ShortcutResult, shortcut, shortcuts } from "../contracts/shortcuts";
import { checkLocation, inspectLocation, validatePath } from "./locations";

async function digest(path: string) {
  validatePath(path, process.platform);
  if (extname(path).toLowerCase() !== ".exe") throw Error();
  await inspectLocation(dirname(path), "folder");
  const info = await lstat(path);
  if (!info.isFile() || info.size === 0 || info.size > 536870912) throw Error();
  const hash = createHash("sha256");
  let total = 0;
  for await (const chunk of createReadStream(path)) {
    total += chunk.length;
    if (total > info.size) throw Error();
    hash.update(chunk);
  }
  if (total !== info.size) throw Error();
  return hash.digest("hex");
}
function openApp(path: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const env: NodeJS.ProcessEnv = {};
    for (const k of [
      "SystemRoot",
      "WINDIR",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "ProgramFiles",
      "ProgramData",
      "PATH",
      "HOMEDRIVE",
      "HOMEPATH",
    ])
      env[k] = process.env[k];
    const child = spawn(path, args, { cwd: dirname(path), shell: false, stdio: "ignore", env });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
interface Prompts {
  choose(): Promise<string | undefined>;
  confirm(detail: string): Promise<boolean>;
  authorize(): void;
}
export function shortcutSession(
  profile: string,
  get: (id: string) => Project | undefined,
  open = openApp,
) {
  const file = join(profile, "shortcuts.json");
  let busy = false;
  return async (input: unknown, p: Prompts): Promise<ShortcutResult> => {
    const req = shortcut.safeParse(input);
    if (!req.success || busy) return { status: "invalid", items: [] };
    busy = true;
    try {
      const items = existsSync(file) ? shortcuts.parse(JSON.parse(readFileSync(file, "utf8"))) : [];
      const cmd = req.data;
      const cancelled = { items, status: "cancelled" } as const;
      if (cmd.type === "list") return { items, status: "ok" };
      if (cmd.type === "add") {
        const path = await p.choose();
        if (!path) return cancelled;
        const key = await digest(path);
        if (items.some((i) => i.path.toLowerCase() === path.toLowerCase()) || items.length >= 64)
          throw Error();
        if (
          !(await p.confirm(
            `Remember this application on this computer?\n${path}\nSHA-256 · ${key}\nEvery launch requires another approval.`,
          ))
        )
          return cancelled;
        items.push({ id: randomUUID(), path, digest: key });
      } else {
        const item = items.find((i) => i.id === cmd.id);
        if (!item) throw Error();
        if (cmd.type === "remove") {
          if (!(await p.confirm(`Remove shortcut only?\n${item.path}`))) return cancelled;
          items.splice(items.indexOf(item), 1);
        } else {
          const project = get(cmd.projectId);
          if (!project || project.revision !== cmd.revision) throw Error();
          const folder = project.locations.find((l) => l.id === cmd.locationId);
          if (cmd.locationId && !folder) throw Error();
          const expires = Date.now() + 60000;
          if (
            !(await p.confirm(
              `Open this application once?\n${item.path}\nSHA-256 · ${item.digest}\nWorking directory · ${dirname(item.path)}\nFolder argument · ${folder?.path ?? "None"}\nThe application runs with your Windows permissions and may write files or access the network. Only open trusted applications and folders.`,
            ))
          )
            return cancelled;
          if (
            (await digest(item.path)) !== item.digest ||
            (folder && (await checkLocation(folder)) !== "available") ||
            get(project.id)?.revision !== cmd.revision ||
            Date.now() >= expires
          )
            throw Error();
          p.authorize();
          await open(item.path, folder ? [folder.path] : []);
          return { items, status: "opened" };
        }
      }
      p.authorize();
      const temp = `${file}.${randomUUID()}`;
      writeFileSync(temp, JSON.stringify(items), { flag: "wx", mode: 0o600 });
      renameSync(temp, file);
      return { items, status: "ok" };
    } catch {
      return { status: "unavailable", items: [] };
    } finally {
      busy = false;
    }
  };
}
