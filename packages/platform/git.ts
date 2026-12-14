import { createHash } from "node:crypto";
import { opendir } from "node:fs/promises";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { repoName, type Status } from "../contracts/discovery";
import type { Location } from "../contracts/locations";
import { readBounded } from "./discovery";
import { validBranch } from "./github";
import { inspectLocation } from "./locations";

function sha(bytes: Buffer) {
  return createHash("sha1").update(bytes).digest();
}
function object(type: string, bytes: Buffer) {
  return sha(Buffer.concat([Buffer.from(`${type} ${bytes.length}\0`), bytes]));
}
interface Tree extends Map<string, Tree | { mode: string; oid: Buffer }> {}
function treeId(tree: Tree): Buffer {
  const rows = Array.from(tree, ([name, value]) => {
    const dir = value instanceof Map;
    const mode = dir ? "40000" : value.mode;
    return {
      key: Buffer.from(name + (dir ? "/" : "")),
      bytes: Buffer.concat([Buffer.from(`${mode} ${name}\0`), dir ? treeId(value) : value.oid]),
    };
  });
  return object(
    "tree",
    Buffer.concat(rows.sort((a, b) => a.key.compare(b.key)).map((r) => r.bytes)),
  );
}
function index(data: Buffer) {
  if (
    data.toString("ascii", 0, 4) !== "DIRC" ||
    data.readUInt32BE(4) !== 2 ||
    !sha(data.subarray(0, -20)).equals(data.subarray(-20))
  )
    throw Error("Unsupported index");
  const count = data.readUInt32BE(8);
  if (count > 5000) throw Error("Index too large");
  const root: Tree = new Map();
  const files = new Map<string, Buffer>();
  let pos = 12;
  for (let i = 0; i < count; i++) {
    const end = data.indexOf(0, pos + 62);
    if (
      end < 0 ||
      end >= data.length - 20 ||
      end - pos > 4096 ||
      data.readUInt16BE(pos + 60) & 0xf000
    )
      throw Error("Unsupported entry");
    const mode = data.readUInt32BE(pos + 24).toString(8);
    if (mode !== "100644" && mode !== "100755") throw Error("Unsupported mode");
    const path = new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(pos + 62, end));
    const parts = path.split("/");
    if (parts.length > 32 || parts.some((s) => !s || s === "." || s === ".."))
      throw Error("Invalid entry");
    const oid = data.subarray(pos + 40, pos + 60);
    files.set(path, oid);
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!node.has(part)) node.set(part, new Map());
      const child = node.get(part);
      if (!(child instanceof Map)) throw Error("Invalid tree");
      node = child;
    }
    node.set(parts.at(-1) ?? "", { mode, oid });
    pos += Math.ceil((end + 1 - pos) / 8) * 8;
  }
  return { files, tree: treeId(root).toString("hex") };
}
// Never use index paths for filesystem access. Walk actual entries, ignoring only root .git.
async function changed(ref: Location, files: Map<string, Buffer>) {
  let budget = 32 * 1024 * 1024,
    remaining = 5000;
  const queue = [{ dir: ref.path, prefix: "" }];
  for (const { dir, prefix } of queue) {
    const folder = await inspectLocation(dir, "folder");
    if (folder.device !== ref.device) throw Error("Device boundary");
    for await (const entry of await opendir(dir)) {
      if (!prefix && entry.name === ".git") continue;
      if (--remaining < 0) throw Error("Limit");
      const path = join(dir, entry.name),
        name = prefix + entry.name;
      if (entry.isDirectory()) {
        queue.push({ dir: path, prefix: `${name}/` });
        continue;
      }
      const expected = files.get(name);
      if (!expected) return true;
      if (!entry.isFile()) throw Error("Unsafe entry");
      const data = await readBounded(path, Math.min(budget, 8388608));
      budget -= data.length;
      if (!object("blob", data).equals(expected)) return true;
      files.delete(name);
    }
  }
  return files.size > 0;
}
export async function gitStatus(ref: Location): Promise<Status> {
  let info: Status["tracking"];
  let branch = "Unavailable";
  try {
    if (ref.kind !== "git" || ref.platform !== process.platform) throw Error("Invalid root");
    await inspectLocation(ref.path, "git", ref);
    const git = join(ref.path, ".git");
    let oid = (await readBounded(join(git, "HEAD"), 1024)).toString().trim();
    if (oid.startsWith("ref: refs/heads/")) {
      const name = oid.slice("ref: refs/heads/".length);
      if (
        !/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) ||
        name.includes("..") ||
        name.split("/").includes(".")
      )
        throw Error("Invalid branch");
      branch = name;
      const parts = name.split("/");
      const dir = join(git, "refs", "heads", ...parts.slice(0, -1));
      try {
        await inspectLocation(dir, "folder");
        oid = (await readBounded(join(dir, parts.at(-1) ?? ""), 128)).toString().trim();
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== "ENOENT" &&
          (error as { code?: string }).code !== "missing"
        )
          throw error;
        const packed = await readBounded(join(git, "packed-refs"), 2097152).catch(() => null);
        oid =
          packed
            ?.toString()
            .split(/\r?\n/)
            .find((line) => line.slice(40) === ` refs/heads/${name}`)
            ?.slice(0, 40) ?? "";
      }
    } else if (/^[a-f0-9]{40}$/.test(oid)) branch = `Detached ${oid.slice(0, 8)}`;

    const config = await readBounded(join(git, "config"), 131072).catch(() => null);
    if (config) {
      info = tracking(config.toString(), branch);
      if (info?.branch && /^[a-f0-9]{40}$/.test(oid)) info.tip = oid;
    }
    if (!/^[a-f0-9]{40}$/.test(oid)) throw Error("Invalid commit");
    const { files, tree } = index(await readBounded(join(git, "index"), 4194304));
    if (await changed(ref, files)) return { tracking: info, branch, state: "Changes" };
    const folder = join(git, "objects", oid.slice(0, 2));
    await inspectLocation(folder, "folder");
    const commit = inflateSync(await readBounded(join(folder, oid.slice(2)), 1048576), {
      maxOutputLength: 1048576,
    });
    const [header, body] = commit.toString().split("\0");
    if (!/^commit \d+$/.test(header ?? "")) throw Error("Invalid commit");
    const head = /^tree ([a-f0-9]{40})\n/.exec(body ?? "");
    if (!head || sha(commit).toString("hex") !== oid) throw Error("Invalid commit");
    return { tracking: info, branch, state: head[1] === tree ? "Clean" : "Changes" };
  } catch {
    return { tracking: info, branch, state: "Unknown" };
  }
}

// Read only simple local remote and upstream declarations. Never resolve includes or rewrites.
export function tracking(config: string, branch: string): Status["tracking"] {
  const urls = new Map<string, string>();
  let section = "",
    key = "",
    remote = "",
    merge = "";
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      const match = /^\[(remote|branch)\s+"([\w./-]+)"\]$/i.exec(line);
      section = match?.[1]?.toLowerCase() ?? "";
      key = match?.[2] ?? "";
      continue;
    }
    const pair = /^(url|remote|merge)\s*=\s*(\S+)$/i.exec(line);
    const field = pair?.[1]?.toLowerCase(),
      value = pair?.[2] ?? "";
    if (section === "remote" && field === "url" && !urls.has(key)) urls.set(key, value);
    if (section === "branch" && key === branch) {
      if (field === "remote") remote = value;
      if (field === "merge") merge = value;
    }
  }
  const name = remote || (urls.has("origin") ? "origin" : urls.keys().next().value);
  if (!name || !urls.has(name)) return { name: urls.size ? "No matching upstream" : "No remote" };
  const slug =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)\/?$/i
      .exec(urls.get(name) ?? "")?.[1]
      ?.replace(/\.git$/i, "");
  const target = merge.startsWith("refs/heads/") ? merge.slice(11) : "";
  return {
    name,
    ...(repoName.safeParse(slug).success ? { repo: slug } : {}),
    ...(remote && validBranch(target) ? { branch: target } : {}),
  };
}
