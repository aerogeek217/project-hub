import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import type { Project } from "../contracts";
import { type ShortcutResult, shortcut, shortcuts } from "../contracts/shortcuts";
import { foldPath } from "../core/paths";
import { checkLocation, inspectLocation, validatePath } from "./locations";

const sizeLimit = 536870912;
/** Stream one regular file into the hash, failing if it changes size meanwhile. */
async function feed(hash: ReturnType<typeof createHash>, path: string, size: bigint | number) {
  let total = 0;
  for await (const chunk of createReadStream(path)) {
    total += chunk.length;
    if (total > Number(size)) throw Error();
    hash.update(chunk);
  }
  if (total !== Number(size)) throw Error();
}
/** A Windows executable: SHA-256 of the file. */
async function executableDigest(path: string) {
  if (extname(path).toLowerCase() !== ".exe") throw Error();
  const info = await lstat(path);
  if (!info.isFile() || info.size === 0 || info.size > sizeLimit) throw Error();
  const hash = createHash("sha256");
  await feed(hash, path, info.size);
  return hash.digest("hex");
}
/**
 * A macOS app bundle (ADR 0034): SHA-256 over Contents/Info.plist and every
 * regular file directly in Contents/MacOS, in name order, each preceded by its
 * name and size. Links, a bundle with no executable and oversized bundles fail.
 */
async function bundleDigest(path: string) {
  if (extname(path).toLowerCase() !== ".app") throw Error();
  if (!(await lstat(path)).isDirectory()) throw Error();
  const contents = join(path, "Contents");
  const macos = join(contents, "MacOS");
  if (!(await lstat(contents)).isDirectory() || !(await lstat(macos)).isDirectory()) throw Error();
  const names = (await readdir(macos)).sort();
  if (!names.length || names.length > 64) throw Error();
  const files = [
    { name: "Info.plist", path: join(contents, "Info.plist") },
    ...names.map((name) => ({ name: `MacOS/${name}`, path: join(macos, name) })),
  ];
  const hash = createHash("sha256");
  let total = 0;
  for (const file of files) {
    const info = await lstat(file.path);
    if (!info.isFile() || info.size === 0) throw Error();
    total += info.size;
    if (total > sizeLimit) throw Error();
    hash.update(`${file.name}\0${info.size}\0`);
    await feed(hash, file.path, info.size);
  }
  return hash.digest("hex");
}
async function digest(path: string, platform: string) {
  validatePath(path, process.platform);
  await inspectLocation(dirname(path), "folder");
  return platform === "darwin" ? bundleDigest(path) : executableDigest(path);
}
/**
 * How to start a picked application. On macOS, Launch Services opens the
 * bundle and hands it the folder as a document, so Gatekeeper still applies.
 */
export function launchCommand(path: string, args: string[], platform: string) {
  const keep =
    platform === "darwin"
      ? ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"]
      : [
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
        ];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) env[k] = process.env[k];
  if (platform === "darwin")
    return {
      file: "/usr/bin/open",
      args: ["-a", path, ...args],
      cwd: dirname(path),
      env: { ...env, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
    };
  return { file: path, args, cwd: dirname(path), env };
}
function openApp(path: string, args: string[]) {
  const command = launchCommand(path, args, process.platform);
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      cwd: command.cwd,
      shell: false,
      stdio: "ignore",
      env: command.env,
    });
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
  platform: string = process.platform,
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
        const key = await digest(path, platform);
        const same = (other: string) => foldPath(other, platform) === foldPath(path, platform);
        if (items.some((i) => same(i.path)) || items.length >= 64) throw Error();
        if (
          !(await p.confirm(
            `Keep this program as a shortcut?\n${path}\n\nHub asks you again each time before it opens the program, and won't open it any more once the program has changed.\n\nSHA-256: ${key}`,
          ))
        )
          return cancelled;
        items.push({ id: randomUUID(), path, digest: key });
      } else {
        const item = items.find((i) => i.id === cmd.id);
        if (!item) throw Error();
        if (cmd.type === "remove") {
          if (
            !(await p.confirm(
              `Remove this shortcut?\n${item.path}\n\nThe program itself stays on this computer.`,
            ))
          )
            return cancelled;
          items.splice(items.indexOf(item), 1);
        } else {
          const project = get(cmd.projectId);
          if (!project || project.revision !== cmd.revision) throw Error();
          const folder = project.locations.find((l) => l.id === cmd.locationId);
          if (cmd.locationId && !folder) throw Error();
          const expires = Date.now() + 60000;
          if (
            !(await p.confirm(
              `Open this program now?\n${item.path}\n\nIt starts in ${dirname(item.path)} and ${folder ? `opens ${folder.path}` : "opens no folder"}. It has the same rights on this computer as you, so it can change files and use the network. Only open programs and folders you trust.\n\nSHA-256: ${item.digest}`,
            ))
          )
            return cancelled;
          if (
            (await digest(item.path, platform)) !== item.digest ||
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
