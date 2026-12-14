import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { DiscoveryResult } from "../../packages/contracts";
import { type Candidate, discovery, report, status } from "../../packages/contracts/discovery";
import type { Location } from "../../packages/contracts/locations";
import { location as folder } from "../../packages/contracts/locations";
import { Conflict } from "../../packages/core";
import { readPreview } from "../../packages/platform/discovery";
import { compareTip, github } from "../../packages/platform/github";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import type { openCatalog } from "../../packages/sqlite";
import { ask, saveSetting } from "./housekeeping";

type Task = { kind: "scan"; root: string } | { kind: "status"; location: Location };
export function inspectTask(workerData: Task) {
  return new Promise<unknown>((resolve, reject) => {
    // Node worker startup needs a real file in packaged builds.
    const script = join(__dirname, "inspection.cjs").replace(
      /app\.asar([\\/])dist([\\/])inspection\.cjs$/,
      "app.asar.unpacked$1dist$2inspection.cjs",
    );
    const worker = new Worker(script, { workerData });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(Error("Timeout"));
    }, 20000);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Stopped"));
    });
  });
}
interface Prompts {
  choose(): Promise<string | undefined>;
  confirm(message: string, detail: string): Promise<boolean>;
  authorize(): void;
}
export function discoverySession(
  store: Awaited<ReturnType<typeof openCatalog>>,
  inspect = inspectTask,
  request: typeof fetch = fetch,
  options?: { profile: string; key?: () => string | Promise<string> },
) {
  const watchFile = options && join(options.profile, "watch-v1.json");
  let items: Candidate[] = [];
  let expires = 0;
  let busy = false;
  let polling = false;
  return async (input: unknown, p: Prompts): Promise<DiscoveryResult> => {
    const parsed = discovery.safeParse(input);
    if (!parsed.success) return { kind: "error", reason: "invalid" };
    const cmd = parsed.data;
    const poll = cmd.action === "poll";
    if (busy || (poll && polling)) return { kind: "error", reason: "changed" };
    if (poll) polling = true;
    else busy = true;
    const cancel = { kind: "error", reason: "cancelled" } as const;
    const changed = { kind: "error", reason: "changed" } as const;
    try {
      const empty = {
        kind: "watch",
        path: null,
        count: 0,
        available: true,
        limited: false,
      } as const;
      if (cmd.action === "unwatch") {
        if (watchFile) rmSync(watchFile, { force: true });
        return empty;
      }
      if (cmd.action === "poll" || cmd.action === "watched") {
        if (!watchFile || !existsSync(watchFile)) return empty;
        const saved = folder.parse(JSON.parse(readFileSync(watchFile, "utf8")));
        if (saved.kind !== "folder" || (await checkLocation(saved)) !== "available")
          return { ...empty, path: saved.path, available: false };
        const found = report.parse(await inspect({ kind: "scan", root: saved.path }));
        if ((await checkLocation(saved)) !== "available") return changed;
        p.authorize();
        const linked = store.linkedLocations();
        const fresh = found.items.filter((i) => !linked(i.location));
        if (cmd.action === "poll")
          return { ...empty, path: saved.path, count: fresh.length, limited: found.limited };
        items = fresh;
        expires = Date.now() + 600000;
        return {
          kind: "scan",
          report: { ...found, items, skipped: found.skipped + found.items.length - items.length },
        };
      }
      if (cmd.action === "discard" || cmd.action === "scan" || cmd.action === "watch") {
        items = [];
        if (cmd.action === "discard") return { kind: "discard" };
        const root = await p.choose();
        if (!root) return cancel;
        p.authorize();
        if (cmd.action === "watch") {
          if (
            !watchFile ||
            !(await p.confirm(
              "Watch this folder while Hub is open?",
              `${root}\nReplace any previous watch. Check names locally up to five levels deep every five minutes. No automatic imports or network requests.`,
            ))
          )
            return cancel;
          const saved = await inspectLocation(root, "folder");
          p.authorize();
          saveSetting(watchFile, saved);
        }
        const found = report.parse(await inspect({ kind: "scan", root }));
        p.authorize();
        const linked = store.linkedLocations();
        items = found.items.filter((item) => !linked(item.location));
        expires = Date.now() + 600000;
        return {
          kind: "scan",
          report: { ...found, items, skipped: found.skipped + found.items.length - items.length },
        };
      }
      if (cmd.action === "image" || cmd.action === "import") {
        const item = items.find((c) => c.location.id === cmd.candidateId);
        if (!item || expires < Date.now()) return changed;
        if (cmd.action === "image") {
          const image = item.images.find((i) => i.id === cmd.imageId);
          if (!image) return changed;
          if (
            image.kind === "Render" &&
            (!cmd.approveRender ||
              !(await p.confirm(
                "Preview an existing render?",
                `${join(item.location.path, image.name)}\nRead this image only. No modeling software will run.`,
              )))
          )
            return cancel;
          p.authorize();
          if (expires < Date.now()) return changed;
          const bytes = await readPreview(item, image.id, cmd.approveRender);
          p.authorize();
          return { kind: "image", bytes: new Uint8Array(bytes) };
        }
        if (
          !(await p.confirm(
            "Import one project?",
            [
              item.location.path,
              cmd.selection.title,
              cmd.selection.category,
              cmd.selection.cover ? "Save the selected cover." : "No cover.",
            ]
              .filter(Boolean)
              .join("\n"),
          ))
        )
          return cancel;
        if (expires < Date.now() || (await checkLocation(item.location)) !== "available")
          return changed;
        p.authorize();
        const project = store.importCandidate(item.location, cmd.selection);
        items = items.filter((c) => c !== item);
        return { kind: "project", project };
      }
      if (cmd.action === "batch" || cmd.action === "group") {
        const ids = cmd.action === "batch" ? cmd.rows.map((r) => r.id) : cmd.ids;
        if (expires < Date.now() || new Set(ids).size !== ids.length) return changed;
        const chosen = ids.map((id) => {
          const item = items.find((c) => c.location.id === id);
          if (!item) throw new Conflict();
          return item;
        });
        if (cmd.action === "group") {
          return await ask(
            cmd.provider,
            chosen.map(({ title, signals }) => ({ title, signals })),
            options,
            p,
            request,
          );
        }
        const rows = chosen.map(({ location, title }, i) => ({
          location,
          title,
          category: cmd.rows[i]?.category ?? "",
        }));
        if (
          !(await p.confirm(
            "Import these projects without covers?",
            rows.map((r) => `${r.title} · ${r.category}\n${r.location.path}`).join("\n\n"),
          ))
        )
          return cancel;
        for (const row of rows)
          if ((await checkLocation(row.location)) !== "available") return changed;
        if (expires < Date.now()) return changed;
        p.authorize();
        const projects = store.importBatch(rows);
        items = items.filter((i) => !chosen.includes(i));
        return { kind: "batch", projects };
      }
      if (!("projectId" in cmd)) return changed;
      const project = store.get(cmd.projectId);
      if (!project || project.revision !== cmd.revision) return changed;
      if (cmd.action === "design")
        return await ask(cmd.provider, project.title, options, p, request);
      if (cmd.action === "status" || cmd.action === "compare") {
        const location = project.locations.find((l) => l.kind === "git" && l.id === cmd.locationId);
        if (!location) return changed;
        if (
          !(await p.confirm(
            "Inspect local Git status?",
            `${location.path}\nRead Git metadata and compare local file contents offline. No Git commands will run.`,
          ))
        )
          return cancel;
        p.authorize();
        const value = status.parse(await inspect({ kind: "status", location }));
        p.authorize();
        const t = value.tracking;
        if (cmd.action === "compare" && t?.repo && t.branch && t.tip) {
          if (
            !(await p.confirm(
              cmd.token
                ? "Compare with a fine-grained GitHub token?"
                : "Compare public GitHub branch?",
              `${t.repo} · ${t.branch}\nSend repository and branch to api.github.com. ${cmd.token ? "Read and clear a github_pat_ token from the clipboard for this request. Use read-only Contents access. Clipboard history may retain it." : ""} No Git commands or uploads.`,
            ))
          )
            return cancel;
          p.authorize();
          const token = cmd.token ? await options?.key?.() : undefined;
          if (cmd.token && !/^github_pat_[a-zA-Z0-9_]{20,}$/.test(token ?? ""))
            return { kind: "error", reason: "credential" };
          p.authorize();
          t.result = await compareTip(t.repo, t.branch, t.tip, request, token);
          t.at = new Date().toISOString();
          p.authorize();
        }
        return { kind: "status", status: value };
      }
      if (cmd.action !== "sync" && cmd.action !== "unlink") return changed;
      const sync = cmd.action === "sync";
      if (
        !(await p.confirm(
          sync ? "Contact GitHub and link this public repository?" : "Unlink GitHub?",
          sync
            ? `GET https://api.github.com/repos/${cmd.repo}\nOnly the repository name is sent. Save public statistics in project history for ${project.title}. No credentials or local files are sent.`
            : `${project.title}\nPast snapshots remain in history.`,
        ))
      )
        return cancel;
      p.authorize();
      if (store.get(project.id)?.revision !== cmd.revision) return changed;
      const data = sync ? await github(cmd.repo, request) : null;
      if (typeof data === "string") return { kind: "error", reason: data };
      p.authorize();
      return { kind: "project", project: store.recordRemote(project.id, project.revision, data) };
    } catch (error) {
      return error instanceof Conflict ? changed : { kind: "error", reason: "unsafe" };
    } finally {
      if (poll) polling = false;
      else busy = false;
    }
  };
}
