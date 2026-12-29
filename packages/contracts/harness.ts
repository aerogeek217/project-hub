import { z } from "zod";
import { answeringState } from "./approvals";

/**
 * Read-only harness sessions (ADR 0028). Hub reads Agent Lookout's loopback
 * snapshot, keeps only the fields below and never acts on a session.
 */
export const defaultHarnessPort = 4777;
export const harnessPollMs = 5000;
export const harnessTimeoutMs = 2000;
export const harnessLimit = 1024 * 1024;

export const harnessStatuses = [
  "needs-you",
  "working",
  "idle",
  "finished",
  "failed",
  "unknown",
] as const;
export type HarnessStatus = (typeof harnessStatuses)[number];
export const harnessSurfaces = ["terminal", "vscode", "desktop", "cloud", "browser"] as const;
/** Where the owner answers a session, as words only (ADR 0030). */
export const surfaceLabel: Record<(typeof harnessSurfaces)[number], string> = {
  terminal: "a terminal",
  vscode: "VS Code",
  desktop: "the desktop app",
  cloud: "the cloud session",
  browser: "the browser",
};

export const harnessPort = z.number().int().min(1024).max(65535);
export const harnessSessionId = z.string().min(1).max(300);

/** Text from other programs: control and direction characters removed, then capped. */
export function inert(value: string, max: number) {
  const clean = value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
const text = (max: number) => z.string().transform((s) => inert(s, max));
const time = z.number().int().nonnegative().max(8.64e15);

/** The fields of Agent Lookout's answers that Hub reads. Everything else is dropped. */
export const lookoutHealth = z.object({ ok: z.literal(true), version: text(40) });
const lookoutSession = z.object({
  id: harnessSessionId,
  source: text(60),
  agent: text(60).optional(),
  machine: text(60).optional(),
  surface: z.enum(harnessSurfaces).optional().catch(undefined),
  name: text(120),
  cwd: z.string().max(4096).nullable(),
  git: z.object({ branch: text(200).optional() }).optional(),
  status: z.enum(harnessStatuses).catch("unknown"),
  waitingReason: z.enum(["permission", "question", "other"]).optional().catch(undefined),
  waitingText: text(200).optional(),
  startedAt: time.nullable(),
  statusSince: time.nullable(),
  lastWriteAt: time.nullable().optional(),
  stale: z.boolean().optional(),
});
/**
 * The three things a source can say it reports (ADR 0030), by Agent Lookout's
 * capability key. A key the source omits or garbles reads as not reported.
 */
export const harnessCapabilities = [
  { id: "status", key: "status", label: "Whether it's working" },
  { id: "needsYou", key: "needs-you", label: "When it waits for you" },
  { id: "quietFor", key: "quiet-for", label: "How long it's been quiet" },
] as const;
const lookoutCapability = z
  .object({ level: z.enum(["yes", "no", "partly"]), reason: text(200).optional() })
  .optional()
  .catch(undefined);
const lookoutSource = z.object({
  id: text(80),
  label: text(60),
  state: text(20),
  machine: text(60).optional().catch(undefined),
  detail: text(200).optional().catch(undefined),
  advice: text(200).optional().catch(undefined),
  capabilities: z
    .object({
      status: lookoutCapability,
      "needs-you": lookoutCapability,
      "quiet-for": lookoutCapability,
    })
    .optional()
    .catch(undefined),
});
export const lookoutSnapshot = z.object({
  generatedAt: time,
  sources: lookoutSource.array().max(200),
  sessions: lookoutSession.array().max(1000),
});

export const harnessSession = z.strictObject({
  id: harnessSessionId,
  source: z.string(),
  agent: z.string().optional(),
  machine: z.string().optional(),
  surface: z.enum(harnessSurfaces).optional(),
  name: z.string(),
  /** The name is Hub's, after the folder or the program, because the program gives none. */
  unnamed: z.literal(true).optional(),
  /** The model, where the program names it. */
  model: z.string().optional(),
  cwd: z.string().nullable(),
  branch: z.string().optional(),
  status: z.enum(harnessStatuses),
  waitingReason: z.enum(["permission", "question", "other"]).optional(),
  waitingText: z.string().optional(),
  startedAt: time.nullable(),
  statusSince: time.nullable(),
  lastWriteAt: time.nullable().optional(),
  stale: z.boolean(),
});
export type HarnessSession = z.infer<typeof harnessSession>;
export const capabilityLevel = z.strictObject({
  level: z.enum(["yes", "no", "partly", "unknown"]),
  reason: z.string().optional(),
});
export const harnessSource = z.strictObject({
  id: z.string(),
  label: z.string(),
  state: z.string(),
  /** A machine Agent Lookout reads over SSH; absent for this computer. */
  machine: z.string().optional(),
  /** Read by Hub itself on this computer (ADR 0035), not by Agent Lookout. */
  local: z.literal(true).optional(),
  detail: z.string().optional(),
  advice: z.string().optional(),
  /** The source reports every wait for a person; otherwise Hub shows quiet time only. */
  reportsWaits: z.boolean(),
  capabilities: z.strictObject({
    status: capabilityLevel,
    needsYou: capabilityLevel,
    quietFor: capabilityLevel,
  }),
});
export type HarnessSource = z.infer<typeof harnessSource>;

/** A device-local manual link. Not catalog data and grants nothing. */
export const harnessLink = z.strictObject({
  projectId: z.string().min(1).max(200),
  itemId: z.string().min(1).max(200).optional(),
});
export type HarnessLink = z.infer<typeof harnessLink>;
export const harnessLinks = z.record(harnessSessionId, harnessLink);

export const harnessStates = [
  "off",
  "starting",
  "ok",
  "absent",
  "slow",
  "oversized",
  "invalid",
] as const;
/**
 * An app on this computer whose sessions Hub can show (ADR 0035, ADR 0073). The window shows this list
 * and knows none of them by name, so another app is added in the desktop alone (PH-97).
 */
export const sessionApp = z.strictObject({
  /** The ID of its source. */
  id: z.string(),
  name: z.string(),
  on: z.boolean(),
  /** What Hub learns from it and what it can't, for the owner to read before they turn it on. */
  about: z.string(),
  /** Where its session files are, when Hub reads them itself. */
  folder: z.string().optional(),
  /** What the owner adds to a file of the app once, when the app has to tell Hub. Hub never does it. */
  setup: z
    .strictObject({ file: z.string(), lines: z.string(), note: z.string().optional() })
    .optional(),
});
export type SessionApp = z.infer<typeof sessionApp>;

export const harnessState = z.strictObject({
  /** Agent Lookout is read. `state`, `port` and `version` describe it alone. */
  enabled: z.boolean(),
  port: harnessPort,
  /** The platform of this computer, for comparing folders with linked locations. */
  platform: z.string(),
  state: z.enum(harnessStates),
  version: z.string().optional(),
  checkedAt: time.optional(),
  generatedAt: time.optional(),
  sources: harnessSource.array(),
  sessions: harnessSession.array(),
  links: harnessLinks,
  apps: sessionApp.array(),
  /** The owner has said which apps to show, or that none should be. */
  asked: z.boolean(),
  /** When Hub last read the session files itself. */
  readAt: time.optional(),
  /** Answering an app's permission requests (ADR 0036); absent where unavailable. */
  answering: answeringState.optional(),
});
export type HarnessState = z.infer<typeof harnessState>;

export const harnessRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("status") }),
  /** Refresh: one poll while enabled, then the state (ADR 0030). */
  z.strictObject({ type: z.literal("refresh") }),
  z.strictObject({ type: z.literal("configure"), enabled: z.boolean(), port: harnessPort }),
  /** The answer to the one-time notice: read the apps that need no setup, or none (ADR 0035). */
  z.strictObject({ type: z.literal("local"), enabled: z.boolean() }),
  /** Show the sessions of one app, or stop and forget what it told Hub (ADR 0073). */
  z.strictObject({ type: z.literal("app"), id: z.string().max(80), enabled: z.boolean() }),
  /** Open or close the channel for permission requests (ADR 0036). */
  z.strictObject({ type: z.literal("answering"), enabled: z.boolean() }),
  z.strictObject({
    type: z.literal("link"),
    sessionId: harnessSessionId,
    link: harnessLink.nullable(),
  }),
]);
export type HarnessRequest = z.infer<typeof harnessRequest>;

/** Whether any source is on: Agent Lookout or an app on this computer. */
export function harnessOn(state: HarnessState | null | undefined): state is HarnessState {
  return !!state && (state.enabled || state.apps.some((app) => app.on));
}
