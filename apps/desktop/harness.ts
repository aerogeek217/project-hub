import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  defaultHarnessPort,
  type HarnessLink,
  type HarnessState,
  harnessLinks,
  harnessPollMs,
  harnessPort,
  harnessRequest,
} from "../../packages/contracts/harness";
import { pruneLinks, readHealth, readSnapshot } from "../../packages/core/harness";
import { getJson, HarnessUnavailable } from "../../packages/platform/harness";

const settings = z.strictObject({ enabled: z.boolean(), port: harnessPort });
type Settings = z.infer<typeof settings>;

function read<T>(file: string, schema: z.ZodType<T>, fallback: T): T {
  try {
    return existsSync(file) ? schema.parse(JSON.parse(readFileSync(file, "utf8"))) : fallback;
  } catch {
    return fallback;
  }
}
function write(file: string, value: unknown) {
  const temp = `${file}.${randomUUID()}`;
  writeFileSync(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  renameSync(temp, file);
}

export type HarnessOptions = {
  profile: string;
  platform: string;
  /** Whether a manual link names a project, and an item in it, that exist. */
  valid(link: HarnessLink): boolean;
  /** Smoke runs and other read-only profiles never write or poll. */
  readOnly?: boolean;
  get?: typeof getJson;
  now?: () => number;
};

/**
 * The optional Agent Lookout source (ADR 0028). Settings and manual links are
 * device-local files; the snapshot stays in memory and is never logged.
 */
export function harnessSource(o: HarnessOptions) {
  const get = o.get ?? getJson;
  const now = o.now ?? Date.now;
  const settingsFile = join(o.profile, "harness-v1.json");
  const linksFile = join(o.profile, "harness-links-v1.json");
  let config: Settings = o.readOnly
    ? { enabled: false, port: defaultHarnessPort }
    : read(settingsFile, settings, { enabled: false, port: defaultHarnessPort });
  let links: Record<string, HarnessLink> = o.readOnly ? {} : read(linksFile, harnessLinks, {});
  let snapshot: Omit<HarnessState, "enabled" | "port" | "platform" | "links"> = {
    state: config.enabled ? "starting" : "off",
    sources: [],
    sessions: [],
  };
  let timer: NodeJS.Timeout | undefined;
  let open = false;
  let run = 0;
  let polling: Promise<void> | null = null;

  const state = (): HarnessState => ({
    enabled: config.enabled,
    port: config.port,
    platform: o.platform,
    ...snapshot,
    links: { ...links },
  });

  async function poll() {
    if (!config.enabled) return;
    const id = run;
    const port = config.port;
    let next: typeof snapshot;
    try {
      const version = readHealth(await get(port, "/api/health"));
      const read = readSnapshot(await get(port, "/api/sessions"));
      next = { state: "ok", version, checkedAt: now(), ...read };
    } catch (error) {
      // Anything else, a schema mismatch included, reads as not Agent Lookout.
      const reason = error instanceof HarnessUnavailable ? error.reason : "invalid";
      next = { state: reason, checkedAt: now(), sources: [], sessions: [] };
    }
    // A poll that finished after the settings changed describes another port.
    if (id !== run) return;
    snapshot = next;
    if (next.state === "ok") {
      const kept = pruneLinks(links, next.sessions);
      if (Object.keys(kept).length !== Object.keys(links).length) {
        links = kept;
        if (!o.readOnly) write(linksFile, links);
      }
    }
  }
  function tick() {
    polling ??= poll().finally(() => {
      polling = null;
    });
    return polling;
  }
  function schedule() {
    clearInterval(timer);
    timer = undefined;
    if (!config.enabled || !open || o.readOnly) return;
    void tick();
    timer = setInterval(tick, harnessPollMs);
    timer.unref?.();
  }

  return {
    /** Poll only while a window is open (ADR 0028). */
    windowOpen(value: boolean) {
      open = value;
      schedule();
    },
    poll: tick,
    state,
    async request(input: unknown): Promise<HarnessState> {
      const parsed = harnessRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const cmd = parsed.data;
      if (cmd.type === "status") return state();
      if (o.readOnly) throw Error("Unavailable");
      if (cmd.type === "refresh") {
        // One poll, shared with any poll already running; never a second loop.
        if (config.enabled) await tick();
        return state();
      }
      if (cmd.type === "configure") {
        config = { enabled: cmd.enabled, port: cmd.port };
        write(settingsFile, config);
        run++;
        polling = null;
        snapshot = { state: config.enabled ? "starting" : "off", sources: [], sessions: [] };
        schedule();
        return state();
      }
      if (!snapshot.sessions.some((s) => s.id === cmd.sessionId)) throw Error("Unknown session");
      if (cmd.link && !o.valid(cmd.link)) throw Error("Unknown project");
      const nextLinks = { ...links };
      if (cmd.link) nextLinks[cmd.sessionId] = cmd.link;
      else delete nextLinks[cmd.sessionId];
      write(linksFile, nextLinks);
      links = nextLinks;
      return state();
    },
    stop() {
      open = false;
      run++;
      schedule();
    },
  };
}
