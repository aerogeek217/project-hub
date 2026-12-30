import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join, normalize, parse, sep } from "node:path";
import { type Availability, type Location, LocationError } from "../contracts/locations";

function unsafe(): never {
  throw new LocationError("unsafe");
}

export function validatePath(path: string, platform: string) {
  if (!path || path.length > 32767 || /[\p{Cc}\p{Cf}]/u.test(path)) unsafe();
  const win = platform === "win32";
  if (win ? !/^[a-z]:\\/i.test(path) : !path.startsWith("/")) unsafe();
  const tail = path.slice(win ? 3 : 1);
  if (!tail) return;
  for (const part of tail.split(win ? "\\" : "/")) {
    if (!part || part === "." || part === "..") unsafe();
    if (
      win &&
      (/[<>:"/|?*]|[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))
    )
      unsafe();
  }
}
/** A path as an agent may write it, with `/` on Windows or a separator at the end, as Hub keeps it. */
export function plainPath(path: string) {
  const plain = normalize(path);
  const { root } = parse(plain);
  return plain.length > root.length && plain.endsWith(sep) ? plain.slice(0, -1) : plain;
}
function absent(error: unknown) {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR" || code === "ENODEV" || code === "ENXIO";
}
async function stat(path: string) {
  const info = await lstat(path, { bigint: true });
  if (info.isSymbolicLink()) unsafe();
  return info;
}
async function gitRoot(path: string) {
  // Ordinary working trees only. Never follow gitdir pointers or read configuration.
  try {
    const git = join(path, ".git");
    if (
      !(await stat(git)).isDirectory() ||
      !(await stat(join(git, "HEAD"))).isFile() ||
      !(await stat(join(git, "objects"))).isDirectory() ||
      !(await stat(join(git, "refs"))).isDirectory()
    )
      throw new LocationError("invalid-git");
  } catch (error) {
    if (absent(error)) throw new LocationError("invalid-git");
    throw error;
  }
}
async function inspect(
  path: string,
  kind: Location["kind"],
  previous?: Location,
): Promise<Location> {
  validatePath(path, process.platform);
  const root = parse(path).root;
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(root);
  } catch (error) {
    if (absent(error)) throw new LocationError("offline");
    throw error;
  }
  const rootDevice = String(info.dev);
  if (previous && previous.rootDevice !== rootDevice) throw new LocationError("changed");
  let component = root;
  for (const part of path.slice(root.length).split(sep).filter(Boolean)) {
    component = join(component, part);
    try {
      info = await stat(component);
    } catch (error) {
      if (absent(error))
        throw new LocationError(
          previous && String(info.dev) !== previous.device ? "offline" : "missing",
        );
      throw error;
    }
    if (!info.isDirectory()) throw new LocationError("changed");
  }
  if (!info.ino) unsafe();
  const device = String(info.dev),
    fileId = String(info.ino);
  if (previous && (previous.device !== device || previous.fileId !== fileId))
    throw new LocationError("changed");
  if (kind === "git") await gitRoot(path);
  return {
    path,
    kind,
    device,
    fileId,
    rootDevice,
    platform: process.platform,
    id: previous?.id ?? randomUUID(),
  };
}
/** Whether a folder's `.git` is a file, as in a worktree or a submodule. */
export async function isWorktree(path: string) {
  try {
    return (await lstat(join(path, ".git"))).isFile();
  } catch {
    return false;
  }
}
/** What tells a folder from any other, for it and each one above it, however the path is written. */
async function chain(path: string) {
  const all: string[] = [];
  for (let at = path; ; at = dirname(at)) {
    const { dev, ino } = await lstat(at, { bigint: true });
    all.push(`${dev}:${ino}`);
    if (dirname(at) === at) return all;
  }
}
/**
 * Why an agent can't link a folder by itself (PH-186): it is a whole drive, it is or holds the
 * owner's home folder, or it is, holds or lies in one of Hub's own. A folder of those that isn't
 * there is passed over. If one can't be looked at, this throws, and nothing is linked.
 */
export async function ownPlace(
  folder: Pick<Location, "path">,
  places: { home: string; hub: readonly string[] },
): Promise<"drive" | "home" | "hub" | undefined> {
  if (parse(folder.path).root === folder.path) return "drive";
  const above = await chain(folder.path);
  const at = above[0] ?? "";
  const real = async (path: string) => {
    try {
      return await chain(await realpath(path));
    } catch (error) {
      if (absent(error)) return undefined;
      throw error;
    }
  };
  if ((await real(places.home))?.includes(at)) return "home";
  for (const path of places.hub) {
    const hub = await real(path);
    if (hub && (hub.includes(at) || above.includes(hub[0] ?? ""))) return "hub";
  }
  return undefined;
}
export async function inspectLocation(path: string, kind: Location["kind"], previous?: Location) {
  try {
    return await inspect(path, kind, previous);
  } catch (error) {
    if (error instanceof LocationError) throw error;
    throw new LocationError("inaccessible");
  }
}
export async function checkLocation(ref: Location): Promise<Availability> {
  if (ref.platform !== process.platform) return "offline";
  try {
    await inspectLocation(ref.path, ref.kind, ref);
    return "available";
  } catch (error) {
    if (error instanceof LocationError && error.code !== "duplicate" && error.code !== "limit")
      return error.code;
    return "inaccessible";
  }
}
