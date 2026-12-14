import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join, parse, sep } from "node:path";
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
