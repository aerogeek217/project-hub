import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { DiscoveryResult } from "../../packages/contracts";
import { type Candidate, discovery, report, status } from "../../packages/contracts/discovery";
import type { Location } from "../../packages/contracts/locations";
import { Conflict } from "../../packages/core";
import { readPreview } from "../../packages/platform/discovery";
import { github } from "../../packages/platform/github";
import { checkLocation } from "../../packages/platform/locations";
import type { openCatalog } from "../../packages/sqlite";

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
) {
  let items: Candidate[] = [];
  let expires = 0;
  let busy = false;
  return async (input: unknown, p: Prompts): Promise<DiscoveryResult> => {
    const parsed = discovery.safeParse(input);
    if (!parsed.success) return { kind: "error", reason: "invalid" };
    const cmd = parsed.data;
    if (busy) return { kind: "error", reason: "changed" };
    busy = true;
    const cancel = { kind: "error", reason: "cancelled" } as const;
    const changed = { kind: "error", reason: "changed" } as const;
    try {
      if (cmd.action === "discard" || cmd.action === "scan") {
        items = [];
        if (cmd.action === "discard") return { kind: "discard" };
        const root = await p.choose();
        if (!root) return cancel;
        p.authorize();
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
      const project = store.get(cmd.projectId);
      if (!project || project.revision !== cmd.revision) return changed;
      if (cmd.action === "status") {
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
        return { kind: "status", status: value };
      }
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
      busy = false;
    }
  };
}
