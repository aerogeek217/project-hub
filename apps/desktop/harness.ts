import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { AnsweringState } from "../../packages/contracts/approvals";
import {
  defaultHarnessPort,
  type HarnessLink,
  type HarnessState,
  harnessLinks,
  harnessPollMs,
  harnessPort,
  harnessRequest,
  type SessionApp,
} from "../../packages/contracts/harness";
import { antigravityHooks, antigravityHooksFile, isWindows } from "../../packages/core/connect";
import { pruneLinks, readHealth, readSnapshot } from "../../packages/core/harness";
import {
  antigravitySessions,
  antigravitySource,
  antigravitySourceId,
  appWords,
  claudeSourceId,
  codexSourceId,
  mergeSources,
} from "../../packages/core/localSessions";
import { readEvents } from "../../packages/platform/antigravity";
import { getJson, HarnessUnavailable } from "../../packages/platform/harness";
import {
  type LocalRead,
  type LocalReader,
  withBranches,
} from "../../packages/platform/localSessions";
import { sessionName } from "../../packages/platform/sessionName";

const settings = z.strictObject({ enabled: z.boolean(), port: harnessPort });
type Settings = z.infer<typeof settings>;
/** Antigravity's hooks (ADR 0073). */
const heardSettings = z.strictObject({ enabled: z.boolean() });
/**
 * This computer's reader (ADR 0035), where a missing file means that the owner hasn't said yet.
 * `apps` names those that are on. Without it they are the two that the notice named at first, so an
 * app that came later is never read before the owner turns it on.
 */
const localSettings = z.strictObject({
  enabled: z.boolean(),
  apps: z.string().max(80).array().max(50).optional(),
});
const firstApps = [claudeSourceId, codexSourceId];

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
  /** The built-in reader for the apps whose session files are on this computer (ADR 0035). */
  local?: LocalReader;
  /** Answering an app's permission requests (ADR 0036). */
  answering?: { state(): AnsweringState; set(on: boolean): Promise<AnsweringState> };
  /** Hub's runtime and the script that Antigravity's hooks run (ADR 0073). */
  antigravity?: { runtime: string; script: string };
};

/**
 * Harness sessions from this computer's built-in reader (ADR 0035) and the
 * optional Agent Lookout source (ADR 0028). Settings and manual links are
 * device-local files; sessions stay in memory and are never logged.
 */
export function harnessSource(o: HarnessOptions) {
  const get = o.get ?? getJson;
  const now = o.now ?? Date.now;
  const settingsFile = join(o.profile, "harness-v1.json");
  const linksFile = join(o.profile, "harness-links-v1.json");
  const localFile = join(o.profile, "harness-local-v1.json");
  const readable = o.local?.apps ?? [];
  const saved = o.readOnly || !o.local ? null : read(localFile, localSettings.nullable(), null);
  let asked = saved !== null;
  /** The apps whose files Hub reads. */
  let reads = readable
    .map((app) => app.id)
    .filter((id) => saved?.enabled && (saved.apps ?? firstApps).includes(id));
  let localSnap: LocalRead & { checkedAt?: number } = { sources: [], sessions: [] };
  let localRun = 0;
  const heardFile = join(o.profile, "antigravity-v1.json");
  const heardDir = join(o.profile, "antigravity");
  const heardWanted = !o.readOnly && !!o.antigravity;
  let hears = heardWanted && read(heardFile, heardSettings, { enabled: false }).enabled;
  let heardSnap: LocalRead = { sources: [], sessions: [] };
  /** The hooks write only while the folder is there. */
  function keepFolder(on: boolean) {
    if (on) mkdirSync(heardDir, { recursive: true, mode: 0o700 });
    else if (heardWanted && lstatSync(heardDir, { throwIfNoEntry: false }))
      rmSync(heardDir, { recursive: true, force: true, maxRetries: 3 });
  }
  try {
    keepFolder(hears);
  } catch {
    // The hooks write nothing then, and the page says that Hub has heard nothing.
  }
  let config: Settings = o.readOnly
    ? { enabled: false, port: defaultHarnessPort }
    : read(settingsFile, settings, { enabled: false, port: defaultHarnessPort });
  let links: Record<string, HarnessLink> = o.readOnly ? {} : read(linksFile, harnessLinks, {});
  let snapshot: Omit<HarnessState, "enabled" | "port" | "platform" | "links" | "apps" | "asked"> = {
    state: config.enabled ? "starting" : "off",
    sources: [],
    sessions: [],
  };
  let timer: NodeJS.Timeout | undefined;
  let open = false;
  let run = 0;
  let polling: Promise<void> | null = null;

  const words = (id: string) => {
    const { name = id, about = "" } = appWords[id] ?? {};
    return { id, name, about };
  };
  const apps = (): SessionApp[] => [
    ...readable.map(({ id, folder }) => ({ ...words(id), on: reads.includes(id), folder })),
    ...(o.antigravity
      ? [
          {
            ...words(antigravitySourceId),
            on: hears,
            setup: {
              file: antigravityHooksFile(isWindows(o.antigravity.runtime)),
              lines: antigravityHooks({ ...o.antigravity, dir: heardDir }),
              note: appWords[antigravitySourceId]?.note,
            },
          },
        ]
      : []),
  ];
  const state = (): HarnessState => {
    const own = {
      sources: [...localSnap.sources, ...heardSnap.sources],
      sessions: [...localSnap.sessions, ...heardSnap.sessions],
    };
    const merged = mergeSources(own, snapshot);
    return {
      enabled: config.enabled,
      port: config.port,
      platform: o.platform,
      ...snapshot,
      ...merged,
      links: { ...links },
      apps: apps(),
      asked,
      ...(reads.length && localSnap.checkedAt !== undefined ? { readAt: localSnap.checkedAt } : {}),
      ...(o.answering ? { answering: o.answering.state() } : {}),
    };
  };
  const live = () => config.enabled || reads.length > 0 || hears;

  async function pollLocal() {
    if (!reads.length || !o.local) return true;
    const id = localRun;
    try {
      const next = await o.local.read(reads);
      if (id === localRun) localSnap = { ...next, checkedAt: now() };
      return true;
    } catch {
      if (id === localRun) localSnap = { sources: [], sessions: [], checkedAt: now() };
      return false;
    }
  }

  async function pollHeard() {
    if (!hears) return;
    const records = await readEvents(heardDir, now());
    const sessions = await withBranches(antigravitySessions(records, now(), sessionName));
    // It may have been turned off meanwhile.
    if (hears) heardSnap = { sources: [antigravitySource(records.length > 0)], sessions };
  }

  async function poll() {
    const [ok] = await Promise.all([pollLocal(), pollLookout(), pollHeard()]);
    // Links are forgotten only when every source that is on answered in full.
    const complete = ok && (!config.enabled || snapshot.state === "ok");
    if (complete && live()) {
      // Nor is one to a session of an app that is off now, which may come back. Agent Lookout
      // reports those too, so with it on they are known to be gone.
      const off = readable
        .filter((app) => !config.enabled && !reads.includes(app.id))
        .map((app) => `${app.id}:`);
      const resting = Object.entries(links).filter(([id]) => off.some((one) => id.startsWith(one)));
      const kept = { ...pruneLinks(links, state().sessions), ...Object.fromEntries(resting) };
      if (Object.keys(kept).length !== Object.keys(links).length) {
        links = kept;
        if (!o.readOnly) write(linksFile, links);
      }
    }
  }
  async function pollLookout() {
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
    if (!live() || !open || o.readOnly) return;
    void tick();
    timer = setInterval(tick, harnessPollMs);
    timer.unref?.();
  }

  /** Reads the files of these apps from now on, and of no other. */
  async function readFrom(ids: string[]) {
    const known = ids.length === firstApps.length && ids.every((id) => firstApps.includes(id));
    write(localFile, {
      enabled: ids.length > 0,
      // Left out where an older Hub means the same.
      ...(ids.length && !known ? { apps: ids } : {}),
    });
    reads = ids;
    asked = true;
    localRun++;
    polling = null;
    localSnap = { sources: [], sessions: [] };
    schedule();
    if (ids.length) await tick();
    return state();
  }
  /** Takes what Antigravity's hooks tell, or stops and forgets it (ADR 0073). */
  async function hear(on: boolean) {
    keepFolder(on);
    write(heardFile, { enabled: on });
    hears = on;
    heardSnap = { sources: [], sessions: [] };
    // What Hub kept of its conversations goes, also the ID in a link the owner made.
    const kept = Object.entries(links).filter(
      ([id]) => hears || !id.startsWith(`${antigravitySourceId}:`),
    );
    if (kept.length !== Object.keys(links).length) {
      links = Object.fromEntries(kept);
      write(linksFile, links);
    }
    polling = null;
    schedule();
    if (hears) await tick();
    return state();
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
        if (live()) await tick();
        return state();
      }
      if (cmd.type === "answering") {
        if (!o.answering) throw Error("Unavailable");
        await o.answering.set(cmd.enabled);
        return state();
      }
      if (cmd.type === "local") {
        if (!o.local) throw Error("Unavailable");
        return readFrom(cmd.enabled ? readable.map((app) => app.id) : []);
      }
      if (cmd.type === "app") {
        const { id, enabled } = cmd;
        if (id === antigravitySourceId && o.antigravity) return hear(enabled);
        if (!readable.some((app) => app.id === id)) throw Error("Unavailable");
        return readFrom(
          readable
            .map((app) => app.id)
            .filter((one) => (one === id ? enabled : reads.includes(one))),
        );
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
      if (!state().sessions.some((s) => s.id === cmd.sessionId)) throw Error("Unknown session");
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
      localRun++;
      schedule();
    },
  };
}
