import { join } from "node:path";
import { repoName, type Status } from "../contracts/discovery";
import type { Location } from "../contracts/locations";
import { headOf, uncommitted } from "./commits";
import { Budget, Folder } from "./gitFiles";
import { Refs } from "./gitHistory";
import { validBranch } from "./github";
import { Objects } from "./gitObjects";
import { inspectLocation } from "./locations";

/** Whether everything in a linked Git folder is committed, read without running Git. */
export async function gitStatus(ref: Location): Promise<Status> {
  let info: Status["tracking"];
  let branch = "Unavailable";
  let objects: Objects | undefined;
  try {
    if (ref.kind !== "git" || ref.platform !== process.platform) throw Error("Invalid root");
    const device = BigInt((await inspectLocation(ref.path, "git", ref)).device);
    const git = new Folder(join(ref.path, ".git"), device, new Budget(15_000));
    const refs = new Refs(git);
    const head = headOf(git, refs);
    branch = head.branch ?? `Detached ${head.id?.slice(0, 8)}`;
    info = tracking(git.read("config", 1024 * 1024)?.data.toString() ?? "", branch);
    if (info?.branch && head.id) info.tip = head.id;
    objects = new Objects(git);
    const state = uncommitted(git, objects, refs, { path: ref.path, device });
    return { tracking: info, branch, state: state === "clean" ? "Clean" : "Changes" };
  } catch {
    return { tracking: info, branch, state: "Unknown" };
  } finally {
    objects?.close();
  }
}

/**
 * The repository on GitHub that a linked Git folder belongs to: its `origin`, or its first remote
 * where none has that name (PH-186). Nothing when it has none there. It throws when it can't be read.
 */
export async function repositoryOf(ref: Location): Promise<string | undefined> {
  if (ref.kind !== "git" || ref.platform !== process.platform) throw Error("Invalid root");
  const device = BigInt((await inspectLocation(ref.path, "git", ref)).device);
  const git = new Folder(join(ref.path, ".git"), device, new Budget(5_000));
  return tracking(git.read("config", 1024 * 1024)?.data.toString() ?? "", "")?.repo;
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
