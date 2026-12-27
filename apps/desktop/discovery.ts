import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Worker } from "node:worker_threads";
import type { DiscoveryResult } from "../../packages/contracts";
import type { CommitsTask } from "../../packages/contracts/commits";
import {
  type Candidate,
  type Decisions,
  decisions,
  discovery,
  type Report,
  type Role,
  report,
  status,
  type WatchRoot,
  watches,
  watchRoot,
} from "../../packages/contracts/discovery";
import type { Location } from "../../packages/contracts/locations";
import { location as folder } from "../../packages/contracts/locations";
import { display } from "../../packages/contracts/preferences";
import { Conflict } from "../../packages/core";
import {
  decisionKey,
  FolderEdits,
  remember,
  resolveFolders,
  within,
} from "../../packages/core/boundaries";
import { masked } from "../../packages/core/closing";
import { duplicate, locationKeys } from "../../packages/core/locations";
import { hadFolder } from "../../packages/core/projectFolder";
import { titled } from "../../packages/core/pulls";
import { atOnce, SyncClosed, type Through } from "../../packages/core/syncing";
import { untouched } from "../../packages/core/untouched";
import { readPreview } from "../../packages/platform/discovery";
import { compareTip, github } from "../../packages/platform/github";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import { readme } from "../../packages/platform/readme";
import type { openCatalog } from "../../packages/sqlite";
import {
  ask,
  askDetails,
  askTitle,
  controlAI,
  type ProviderOptions,
  saveSetting,
} from "./housekeeping";

type Task =
  | {
      kind: "scan";
      root: string;
      exclusions?: string[];
      linked?: Set<string>;
      ignored?: Set<string>;
      /** How many levels below it. Ten without this. */
      depth?: number;
    }
  | { kind: "status"; location: Location }
  /** Docs from linked folders (B66): one project's index, within the reader's own time budget. */
  | {
      kind: "docs";
      projectId: string;
      locations: Location[];
      synced: "read" | "skip";
      milliseconds: number;
    }
  /** What a project's Git folders say of the commits its issues delivered (B164). */
  | { kind: "commits"; task: CommitsTask };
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
/** What Hub does with a folder it was told about, after "From the next scan on, Hub" */
const roleWords: Record<Role, string> = {
  Auto: "works out by itself what this folder is",
  Container: "treats this as a folder with projects in it",
  Project: "treats this folder as a project",
  Ignore: "excludes this folder",
};
interface Prompts {
  choose(): Promise<string | undefined>;
  /** `yes` is what the button says that agrees. */
  confirm(message: string, detail: string, yes?: string): Promise<boolean>;
  authorize(): void;
}
export function readWatches(watchFile?: string): WatchRoot[] {
  if (!watchFile || !existsSync(watchFile)) return [];
  const data = JSON.parse(readFileSync(watchFile, "utf8"));
  if (Array.isArray(data)) return watches.parse(data);
  return [
    watchRoot.parse({ location: folder.parse(data), enabled: true, minutes: 5, exclusions: [] }),
  ];
}
export function discoverySession(
  store: Awaited<ReturnType<typeof openCatalog>>,
  inspect = inspectTask,
  request: typeof fetch = fetch,
  options?: ProviderOptions,
  /** The folder the owner chose for a new project, by its ID (B145). */
  chosen: (id: string) => Location | undefined = () => undefined,
  /** Sends what changes a project that syncs to the server first (B106). */
  through: Through = atOnce,
) {
  const watchFile = options && join(options.profile, "watch-v1.json");
  const getWatches = () => readWatches(watchFile);
  function save(roots: WatchRoot[]) {
    if (!watchFile) throw Error();
    if (!roots.length) rmSync(watchFile, { force: true });
    else saveSetting(watchFile, watches.parse(roots));
  }
  function describe(
    row: {
      status?: string;
      priority?: string;
      category?: string;
      categories?: string[];
      tags?: string[];
    },
    prefs = store.preferences(),
  ) {
    return [
      display(prefs.statuses, row.status ?? prefs.defaultStatus),
      display(prefs.priorities, row.priority ?? prefs.defaultPriority),
      ...(row.categories ?? (row.category ? [row.category] : [])).map((id) =>
        display(prefs.categories, id),
      ),
      ...(row.tags ?? []).map((id) => `#${display(prefs.tags, id)}`),
    ].join(", ");
  }
  const rulesFile = options && join(options.profile, "folder-roles-v1.json");
  function readRules(): Decisions {
    return rulesFile && existsSync(rulesFile)
      ? decisions.parse(JSON.parse(readFileSync(rulesFile, "utf8")))
      : [];
  }
  /**
   * The folders of projects the owner removed, which a watched folder leaves out as if they had said
   * so there (B145). What they did say about one goes first, and so does another project that has it.
   */
  function leftOut(saved: Decisions) {
    const keys = store.linkedKeys(true);
    for (const k of store.linkedKeys()) keys.delete(k);
    for (const r of saved) for (const k of locationKeys(r.location)) keys.delete(k);
    return keys;
  }
  /** What holds for the folders that were found while Hub watches them, and is not all saved. */
  function watchRules(found: Report, saved: Decisions): Decisions {
    const left = leftOut(saved);
    const out = (found.directories ?? []).filter(({ location }) =>
      locationKeys(location).some((k) => left.has(k)),
    );
    return [...saved, ...out.map(({ location }) => ({ location, role: "Ignore" as const }))];
  }
  let source: Report | undefined;
  let edits = new FolderEdits();
  let watchReview = false;
  let items: Candidate[] = [];
  function clear() {
    source = undefined;
    items = [];
    edits = new FolderEdits();
    watchReview = false;
    expires = 0;
  }
  let expires = 0;
  let busy = false;
  let polling = false;
  let suggesting = false;
  return async (input: unknown, p: Prompts): Promise<DiscoveryResult> => {
    const parsed = discovery.safeParse(input);
    if (!parsed.success) return { kind: "error", reason: "invalid" };
    const cmd = parsed.data;
    if (cmd.action === "title" || cmd.action === "details") {
      // They touch nothing the others do, so they neither wait for a scan nor hold one up.
      if (suggesting) return { kind: "error", reason: "changed" };
      suggesting = true;
      try {
        if (cmd.action === "title") return await askTitle(cmd, options, p, request);
        const { title, brief, nextAction, projectId, folder } = cmd;
        const picked = folder ? chosen(folder) : undefined;
        const from = projectId ? store.get(projectId)?.locations : picked ? [picked] : [];
        if (!from) return { kind: "error", reason: "changed" };
        const { categories, tags } = store.preferences();
        const about = {
          ...{ title, whatItsFor: brief, nextAction },
          categories: categories.map(({ name }) => name),
          tags: tags.map(({ name }) => name),
          readme: masked(await readme(from)),
        };
        return await askDetails(about, options, p, request);
      } catch {
        return { kind: "error", reason: "provider" };
      } finally {
        suggesting = false;
      }
    }
    const poll = cmd.action === "poll";
    if (busy || (poll && polling)) return { kind: "error", reason: "changed" };
    if (poll) polling = true;
    else busy = true;
    const cancel = { kind: "error", reason: "cancelled" } as const;
    const changed = { kind: "error", reason: "changed" } as const;
    try {
      if (
        cmd.action === "ai" ||
        cmd.action === "saveAI" ||
        cmd.action === "storeKey" ||
        cmd.action === "removeKey" ||
        cmd.action === "testAI"
      ) {
        if (!options) return { kind: "error", reason: "unsafe" };
        return await controlAI(cmd, options, p, request);
      }
      const empty = {
        kind: "watch",
        path: null,
        count: 0,
        available: true,
        limited: false,
      } as const;
      if (cmd.action === "watches") return { kind: "watches", roots: getWatches() };
      if (cmd.action === "discard") {
        clear();
        return { kind: "discard" };
      }
      if (cmd.action === "arrange") {
        if (!source?.directories || expires < Date.now()) return changed;
        const saved = watchReview ? watchRules(source, readRules()) : [];
        const linked = store.linkedLocations();
        p.authorize();
        const visible = resolveFolders(source, saved, edits.overrides, linked).directories;
        if (!visible || !edits.correct(visible, cmd.operation, cmd.ids)) return changed;
        const resolved = resolveFolders(source, saved, edits.overrides, linked);
        items = resolved.items;
        return { kind: "scan", report: resolved };
      }
      if (cmd.action === "boundary" || cmd.action === "resetBoundaries") {
        if (!watchReview) return changed;
        const node = source?.directories?.find((c) => c.location.id === cmd.id);
        if (!source || !node || expires < Date.now()) return changed;
        const location = node.location;
        const reset = cmd.action === "resetBoundaries";
        let saved = readRules();
        const next = edits.overrides;
        if (reset || cmd.remember) {
          if (!rulesFile) return changed;
          if (
            !(await p.confirm(
              reset
                ? "Clear the corrections for this folder?"
                : cmd.role === "Auto"
                  ? "Clear the correction for this folder?"
                  : "Remember this correction?",
              [
                location.path,
                "",
                reset
                  ? "This also clears the corrections for the folders in it."
                  : `From the next scan on, Hub ${roleWords[cmd.role]}.`,
                "This changes nothing in your folders.",
              ].join("\n"),
              reset || cmd.role === "Auto" ? "Clear" : "Remember",
            ))
          )
            return cancel;
          if ((await checkLocation(location)) !== "available" || expires < Date.now())
            return changed;
          p.authorize();
          saved = decisions.parse(remember(saved, location, reset ? undefined : cmd.role));
          if (reset) {
            for (const c of source.directories ?? [])
              if (within(location, c.location)) next.delete(c.location.id);
          } else next.delete(cmd.id);
        } else next.set(cmd.id, cmd.role);
        const rules = watchRules(source, saved);
        const resolved = resolveFolders(source, rules, next, store.linkedLocations());
        p.authorize();
        if (rulesFile && (reset || cmd.remember)) saveSetting(rulesFile, saved);
        edits.resetOverrides(next);
        items = resolved.items;
        return { kind: "scan", report: resolved };
      }
      if (
        cmd.action === "scan" ||
        cmd.action === "watch" ||
        cmd.action === "poll" ||
        cmd.action === "watched" ||
        cmd.action === "unwatch" ||
        cmd.action === "configureWatch"
      ) {
        const roots = cmd.action === "scan" ? [] : getWatches();
        let watch: WatchRoot | undefined;
        let root: string;
        if (cmd.action === "scan" || cmd.action === "watch") {
          clear();
          const picked = await p.choose();
          if (!picked) return cancel;
          p.authorize();
          root = picked;
          if (cmd.action === "watch") {
            if (
              !watchFile ||
              !(await p.confirm(
                "Watch this folder while Hub is open?",
                `${root}\n\nHub scans it every five minutes, up to ten levels deep. It adds no project by itself and sends nothing over the network.`,
                "Watch",
              ))
            )
              return cancel;
            const location = await inspectLocation(root, "folder");
            p.authorize();
            if (roots.some((r) => duplicate(r.location, location)) || roots.length >= 32)
              return { kind: "error", reason: "invalid" };
            watch = watchRoot.parse({ location, minutes: 5, enabled: true, exclusions: [] });
            roots.push(watch);
            save(roots);
          }
        } else {
          const id = "id" in cmd ? cmd.id : undefined;
          watch = id ? roots.find((r) => r.location.id === id) : roots[0];
          if (!watch) return empty;
          root = watch.location.path;
          if (cmd.action === "unwatch") {
            save(roots.filter((r) => r !== watch));
            return empty;
          }
          if (cmd.action === "configureWatch") {
            const { minutes, enabled, exclusions } = cmd;
            if (
              enabled &&
              !(await p.confirm(
                "Scan this folder automatically?",
                [
                  root,
                  "",
                  `Hub scans it ${minutes === 1 ? "every minute" : `every ${minutes} minutes`} while Hub is open.`,
                  exclusions.length
                    ? `It excludes every folder with one of these names: ${exclusions.join(", ")}.`
                    : "It excludes no folder.",
                ].join("\n"),
                "Allow",
              ))
            )
              return cancel;
            p.authorize();
            Object.assign(watch, { minutes, enabled, exclusions });
            save(roots);
            return { kind: "watches", roots };
          }
          if (poll && !watch.enabled) return empty;
          if (!poll) clear();
        }
        function record(available: boolean, count: number, limited: boolean) {
          const result = { kind: "watch" as const, path: root, count, available, limited };
          if (watch) {
            p.authorize();
            const latest = getWatches();
            const target = latest.find((r) => r.location.id === watch?.location.id);
            if (!target) throw new Conflict();
            // The startup poll may finish while a manual review is scanning.
            // Compare the entire watch configuration, independent of scan summaries.
            const { last: previous, ...original } = watch;
            const { last: current, ...settings } = target;
            if (!isDeepStrictEqual(settings, original)) throw new Conflict();
            // A late poll must not overwrite the newer review's summary.
            if (poll && !isDeepStrictEqual(current, previous)) return result;
            target.last = { available, count, limited, at: new Date().toISOString() };
            save(latest);
          }
          return result;
        }
        let found: import("../../packages/contracts/discovery").Report;
        const saved = watch ? readRules() : [];
        const ignored = saved
          .filter((r) => r.role === "Ignore")
          .map((r) => decisionKey(r.location));
        try {
          if (watch && (await checkLocation(watch.location)) !== "available")
            return record(false, 0, false);
          found = report.parse(
            await inspect({
              kind: "scan",
              root,
              exclusions: watch?.exclusions,
              linked: store.linkedKeys(),
              ignored: new Set([...ignored, ...(watch ? leftOut(saved) : [])]),
            }),
          );
          if (watch && (await checkLocation(watch.location)) !== "available")
            return record(false, 0, false);
        } catch (error) {
          if (watch) return record(false, 0, false);
          throw error;
        }
        p.authorize();
        const resolved = resolveFolders(
          found,
          watch ? watchRules(found, readRules()) : [],
          poll ? undefined : edits.overrides,
          store.linkedLocations(),
        );
        const result = record(true, resolved.items.length, resolved.limited);
        if (poll) return result;
        watchReview = !!watch;
        source = found;
        items = resolved.items;
        expires = Date.now() + 1800000;
        return { kind: "scan", report: resolved };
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
                "Show this rendering?",
                `${join(item.location.path, image.name)}\n\nHub only reads this picture. It starts no other program.`,
                "Show",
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
            `Add ${titled(cmd.selection.title)} to Hub?`,
            [
              item.location.path,
              describe(cmd.selection),
              hadFolder(store.holders(item.location)),
              cmd.selection.cover
                ? "It gets the cover you chose. Its files stay where they are."
                : "It gets no cover. Its files stay where they are.",
            ]
              .filter(Boolean)
              .join("\n\n"),
            "Add",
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
        const byId = new Map(items.map((i) => [i.location.id, i]));
        const chosen = ids.map((id) => {
          const item = byId.get(id);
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
            cmd.feature,
          );
        }
        const rows = chosen.map(({ location, title }, i) => ({
          location,
          title,
          ...cmd.rows[i],
        }));
        const prefs = store.preferences();
        if (
          !(await p.confirm(
            `Add ${rows.length === 1 ? "this project" : `these ${rows.length} projects`} to Hub?`,
            [
              ...rows
                .slice(0, 12)
                .map((r) =>
                  [
                    `${titled(r.title)}: ${describe(r, prefs)}`,
                    r.location.path,
                    hadFolder(store.holders(r.location)),
                  ]
                    .filter(Boolean)
                    .join("\n"),
                ),
              ...(rows.length > 12 ? [`And ${rows.length - 12} more that you selected.`] : []),
              "They get no covers, and all files stay where they are.",
            ].join("\n\n"),
            "Add",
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
      const what = cmd.action === "sync" || cmd.action === "unlink" ? "github" : "location";
      // What agents write about the project meanwhile is no reason to refuse this (B141).
      const newest = () => untouched(store.get(cmd.projectId), cmd.revision, what);
      const project = newest();
      if (!project) return changed;
      if (cmd.action === "design")
        return await ask(cmd.provider, project.title, options, p, request);
      if (cmd.action === "status" || cmd.action === "compare") {
        const location = project.locations.find((l) => l.kind === "git" && l.id === cmd.locationId);
        if (!location) return changed;
        if (
          !(await p.confirm(
            "Check this Git repository for changes?",
            `${location.path}\n\nHub reads what Git has saved about it and compares your files with that. It runs no Git command and doesn't use the network.`,
            "Check",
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
                ? "Compare with GitHub, using the token you copied?"
                : "Compare with GitHub?",
              [
                `Hub asks api.github.com about the branch ${t.branch} of ${t.repo}, so GitHub gets those two names. It uploads no files and runs no Git command.`,
                ...(cmd.token
                  ? [
                      "Hub takes a token that starts with github_pat_ from the clipboard, uses it for this request only and clears the clipboard. A token that may only read contents is enough. The clipboard's history may keep a copy.",
                    ]
                  : []),
              ].join("\n\n"),
              "Compare",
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
          sync ? `Read ${cmd.repo} from GitHub?` : "Unlink this GitHub repository?",
          sync
            ? `Hub asks https://api.github.com/repos/${cmd.repo} and sends nothing but that name: no key and no files. It links the repository to ${titled(project.title)} and keeps the public numbers it gets in the project's history.`
            : `${titled(project.title)}\n\nWhat Hub has read from GitHub stays in the project's history.`,
          sync ? "Read" : "Unlink",
        ))
      )
        return cancel;
      p.authorize();
      if (!newest()) return changed;
      const data = sync ? await github(cmd.repo, request) : null;
      if (typeof data === "string") return { kind: "error", reason: data };
      const saved = await through(() => {
        p.authorize();
        const now = newest();
        return now && store.recordRemote(now.id, now.revision, data);
      });
      return saved ? { kind: "project", project: saved } : changed;
    } catch (error) {
      if (error instanceof SyncClosed)
        return { kind: "error", reason: "offline", why: error.message };
      return error instanceof Conflict ? changed : { kind: "error", reason: "unsafe" };
    } finally {
      if (poll) polling = false;
      else busy = false;
    }
  };
}
