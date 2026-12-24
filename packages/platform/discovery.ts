import { randomUUID } from "node:crypto";
import { lstat, open, opendir } from "node:fs/promises";
import { basename, join } from "node:path";
import { type Candidate, type Report, report, type Signal } from "../contracts/discovery";
import { decisionKey, resolveFolders } from "../core/boundaries";
import { locationKeys } from "../core/locations";
import { inspectLocation, validatePath } from "./locations";

const markers: [RegExp, Signal][] = [
  [/^package\.json$/i, "JavaScript"],
  [/^(pyproject\.toml|requirements\.txt|setup\.py)$/i, "Python"],
  [/^cargo\.toml$/i, "Rust"],
  [/\.(sln|csproj)$/i, "C#"],
  [/\.(step|stp|fcstd|dxf)$/i, "CAD"],
  [/\.(stl|blend|3mf|obj)$/i, "3D"],
  [/\.kicad_pro$/i, "KiCad"],
  [/\.kicad_(pcb|pro|sch)$/i, "PCB"],
  [/\.ino$/i, "Arduino"],
  [/^readme(\.md|\.txt)?$/i, "Readme"],
];
function imageKind(name: string) {
  if (/render|cad|3d/i.test(name)) return "Render";
  if (/^(cover|preview|hero)\./i.test(name)) return "Cover";
  return /screen/i.test(name) ? "Screenshot" : "Image";
}
const scores = { Cover: 4, Screenshot: 3, Render: 2, Image: 1 };
function identity(info: {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}) {
  return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join(":");
}
export async function scan(
  root: string,
  exclusions: string[] = [],
  linked = new Set<string>(),
  ignored = new Set<string>(),
  /** How many levels below it. */
  depth = 10,
): Promise<Report> {
  const base = await inspectLocation(root, "folder");
  const directories: NonNullable<Report["directories"]> = [];
  const result: Report = { directories, items: [], limited: false, skipped: 0 };
  const excluded = new Set(exclusions.map((name) => name.toLowerCase()));
  const queue: [string, string[], string?][] = [[root, []]];
  const visited = new Set<string>();
  let remaining = 30000;
  for (const [path, folders, parent] of queue) {
    if (remaining <= 0) {
      result.limited = true;
      break;
    }
    try {
      const folder = await inspectLocation(path, "folder");
      const key = `${folder.device}:${folder.fileId}`;
      if (visited.has(key) || folder.device !== base.device) {
        result.skipped++;
        continue;
      }
      visited.add(key);
      const names = locationKeys(folder);
      const known = names.some((k) => linked.has(k));
      if ([decisionKey(folder), ...names].some((k) => ignored.has(k))) {
        directories.push({
          location: folder,
          title: basename(path).trim().slice(0, 160) || "Project",
          folders: folders.length ? [basename(root) || root, ...folders.slice(0, -1)] : [],
          parent,
          linked: known,
          signals: [],
          images: [],
          pruned: true,
        });
        result.skipped++;
        continue;
      }
      const signals = new Set<Signal>();
      const images: Candidate["images"] = [];
      let git = false;
      for await (const entry of await opendir(path)) {
        if (--remaining < 0) {
          result.limited = true;
          break;
        }
        const name = entry.name;
        if (entry.isSymbolicLink()) {
          result.skipped++;
          continue;
        }
        if (name === ".git") {
          git = entry.isDirectory();
          continue;
        }
        if (
          name.startsWith(".") ||
          /^(node_modules|dist|build|target|vendor|__pycache__)$/i.test(name)
        )
          continue;
        const child = join(path, name);
        try {
          validatePath(child, process.platform);
          if (entry.isDirectory()) {
            if (excluded.has(name.toLowerCase())) {
              result.skipped++;
              continue;
            }
            if (folders.length < depth && queue.length < 3000)
              queue.push([child, [...folders, name], folder.id]);
            else result.limited = true;
          } else if (!known && entry.isFile()) {
            for (const [pattern, label] of markers) if (pattern.test(name)) signals.add(label);
            if (/\.(png|jpe?g|webp)$/i.test(name) && name.length <= 255) {
              const info = await lstat(child);
              if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > 8388608) {
                result.skipped++;
                continue;
              }
              images.push({
                id: randomUUID(),
                name,
                kind: imageKind(name),
                identity: identity(info),
                size: info.size,
              });
            }
          }
        } catch {
          result.skipped++;
        }
      }
      if (known) result.skipped++;
      let location = folder;
      if (git && !known) {
        try {
          location = await inspectLocation(path, "git", folder);
          signals.add("Git");
        } catch {
          result.skipped++;
        }
      }
      if (!signals.size && images.length >= 2) signals.add("Photos");

      if (signals.has("3D") || signals.has("CAD"))
        for (const image of images) image.kind = "Render";
      images.sort((a, b) => scores[b.kind] - scores[a.kind] || a.name.localeCompare(b.name));
      directories.push({
        parent,
        linked: known,
        location,
        folders: folders.length ? [basename(root) || root, ...folders.slice(0, -1)] : [],
        title: basename(path).trim().slice(0, 160) || "Project",
        signals: [...signals],
        images: images.slice(0, 8),
      });
    } catch {
      result.skipped++;
    }
  }
  return report.parse(resolveFolders(result));
}
// Always bound the read, even if a file grows between stat and open.
export async function readBounded(path: string, max: number, expected?: string) {
  validatePath(path, process.platform);
  const info = await lstat(path);
  if (
    !info.isFile() ||
    info.nlink !== 1 ||
    info.size > max ||
    (expected && identity(info) !== expected)
  )
    throw Error("Unsafe file");
  const file = await open(path, "r");
  try {
    if (identity(await file.stat()) !== identity(info)) throw Error("Changed");
    const data = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw Error("Short read");
      offset += bytesRead;
    }
    if (identity(await file.stat()) !== identity(info)) throw Error("Changed");
    return data;
  } finally {
    await file.close();
  }
}
export async function readPreview(item: Candidate, id: string, approved: boolean) {
  const image = item.images.find((i) => i.id === id);
  if (!image || basename(image.name) !== image.name || (image.kind === "Render" && !approved))
    throw Error("Approval required");
  await inspectLocation(item.location.path, item.location.kind, item.location);
  return readBounded(join(item.location.path, image.name), 8388608, image.identity);
}
