import { z } from "zod";
import type { BackupReply, BackupRequest } from "./backups";
import { type Access, type AccessState, session } from "./clients";
import type { CommitsRequest, CommitsResult } from "./commits";
import { keyId } from "./computers";
import type { DiscussionRequest, DiscussionResult, WaitingFound } from "./discussions";
import type { FindReply, FindRequest } from "./find";
import { launchEvent } from "./launches";
import { type Availability, type LocationAction, location, locationDelta } from "./locations";
import type { PlaceRequest, PlaceResult } from "./places";
import type { Command, PlanningEntry, PlanningResult } from "./planning";
import type { PlanReply, PlanRequest } from "./plans";
import { type Preferences, priorityKey, statusKey } from "./preferences";
import { standing } from "./takenBack";
import { type WorkCommand, workEvent } from "./work";

const labels = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^,\r\n]+$/),
  )
  .max(32)
  .refine((xs) => new Set(xs.map((x) => x.toLowerCase())).size === xs.length, "Duplicate label")
  .default([]);
export const coverKey = z.string().regex(/^[a-f0-9]{64}$/);
/** Issue key prefix (ADR 0029): 2 to 6 ASCII letters or digits, starting with a letter. */
export const prefixPattern = /^[A-Z][A-Z0-9]{1,5}$/;
export const projectKey = z.string().trim().toUpperCase().regex(prefixPattern);
export const fields = z.strictObject({
  cover: coverKey.optional(),
  key: projectKey.optional(),
  title: z.string().trim().min(1).max(160),
  status: statusKey.default("Planned"),
  priority: priorityKey.default("Normal"),
  categories: labels,
  tags: labels,
  brief: z.string().max(16000).default(""),
  nextAction: z.string().max(1000).default(""),
  resumeConditions: z.string().max(2000).default(""),
  revisitDate: z.iso.date().nullable().default(null),
});
export type Fields = z.infer<typeof fields>;
export const change = z
  .strictObject({
    version: z.literal(2),
    requestId: z.uuid(),
    id: z.string().min(1).optional(),
    expectedRevision: z.number().int().nonnegative(),
    fields,
  })
  .refine((v) => (v.id === undefined ? v.expectedRevision === 0 : v.expectedRevision > 0));
export type Change = z.infer<typeof change>;

import {
  aiState,
  category,
  type Discovery,
  design,
  remote,
  report,
  status,
  suggestedDetails,
  suggestedTitle,
} from "./discovery";
/** The agent a history entry is attributed to; owner and migration entries name none (B47). */
export const agentName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const event = z
  .strictObject({
    github: remote.nullable().optional(),
    revision: z.number().int().positive(),
    at: z.iso.datetime(),
    launch: launchEvent.optional(),
    work: workEvent.optional(),
    location: locationDelta.optional(),
    /**
     * That a folder was linked or a named launch did something, on a computer that has the rest
     * (B104). The catalog stores this in place of `location` and `launch`, and gives those back as
     * it reads an entry, so whoever finds this one finds that the rest isn't there.
     */
    computer: z.enum(["location", "launch"]).optional(),
    actor: z.enum(["Owner", "Migration", "Agent"]),
    agent: agentName.optional(),
    /** The session of the agent that wrote a work entry, when it had one (ADR 0043, B55). */
    session: session.optional(),
    /**
     * The key of the agent in the cloud that wrote it (B106). The server writes it, so that what was
     * done with a key counts as that on every computer too. An agent on a computer has none.
     */
    key: keyId.optional(),
    /**
     * The one answer or change of the owner that a work entry is part of (B166): the ID of the
     * write, or of the first one where it takes several. Entries from before schema 42 have none.
     */
    part: z.uuid().optional(),
    /** What the owner took back, and the entry that says so. Worked out as it is read, and never stored. */
    undone: z.strictObject({ work: workEvent, by: z.int().positive() }).optional(),
    before: fields.nullable(),
    after: fields,
  })
  .refine((e) => (e.actor === "Agent") === (e.agent !== undefined), {
    message: "Only agent entries name an agent",
    path: ["agent"],
  })
  .refine((e) => !e.computer || (!e.location && !e.launch), {
    message: "An entry has the marker or what it stands for",
    path: ["computer"],
  })
  .refine((e) => e.session === undefined || e.actor === "Agent", {
    message: "Only agent entries name a session",
    path: ["session"],
  })
  .refine((e) => e.key === undefined || e.actor === "Agent", {
    message: "Only agent entries name a key",
    path: ["key"],
  })
  .refine((e) => e.part === undefined || e.actor === "Owner", {
    message: "Only the owner's entries are part of an answer",
    path: ["part"],
  });
export const project = fields.extend({
  locations: location.array().max(64).default([]),
  /**
   * What of this project's work that was handed out in the cloud agents on this computer may take
   * (B106): all of it, or single items, each as it was at that entry. Like the folders it belongs to
   * this computer, so no entry has it and it never leaves. Without it they may take none.
   */
  cloudWork: z
    .strictObject({
      all: z.literal(true).optional(),
      items: z.record(z.string(), z.int().positive()).optional(),
    })
    .optional(),
  id: z.string().min(1),
  revision: z.number().int().positive(),
  history: event.array().transform((all) => standing(all)),
});
export type Project = z.infer<typeof project>;
/**
 * `next` with the entries it adds to what it `had`. Only those are checked, since the others were as
 * they were read or written (B160). What is new can take back what is old, so that is worked out anew.
 */
export function extended(had: Project["history"], next: object, added: unknown[]): Project {
  const p = project.parse({ ...next, history: added });
  return { ...p, history: standing([...had, ...p.history]) };
}
export const snapshot = z.strictObject({ version: z.literal(2), projects: project.array() });
export type Snapshot = z.infer<typeof snapshot>;
/** Which projects a window has, each by its ID with the revision it has of it (B141). */
export const had = z.record(z.string().min(1).max(200), z.int().positive());
export type Had = z.infer<typeof had>;
/**
 * A project whose saved state isn't what its history gives (B160). With `lost` it is the details of
 * a folder or a launch that don't fit the history (B104), and nothing can work those out again.
 * With `damaged` the history can't be read, so there is nothing to compare the state with, and the
 * project comes from its state. With `changed` the state is as Hub wrote it, so that it is most
 * likely the history that isn't as it was (PH-141). The project comes from the history all the same.
 */
const differing = z.strictObject({
  id: z.string(),
  title: z.string(),
  lost: z.literal(true).optional(),
  damaged: z.literal(true).optional(),
  changed: z.literal(true).optional(),
});
export type Differing = z.infer<typeof differing>;
/**
 * The catalog for a window that has some of it already: only the projects that changed, each with
 * the entries it doesn't have yet. `order` names all there are, in their order. Without it, these
 * are all of them and whole. `more` says that others changed as well and didn't fit in one answer,
 * and `unread` names those that Hub can't read, which are left out. `differs` names those whose
 * saved state isn't what their history gives, which come from the history (B160). `checked` is the
 * desktop's word that each project was checked as it was read, so that the window doesn't do it again.
 */
export const catalogNews = snapshot.extend({
  order: z.string().array().optional(),
  more: z.literal(true).optional(),
  unread: z.strictObject({ id: z.string(), title: z.string() }).array().optional(),
  differs: differing.array().optional(),
  checked: z.literal(true).optional(),
});
export type CatalogNews = z.infer<typeof catalogNews>;
/**
 * The owner's question whether every saved state is what its history gives, or to work one out
 * again (B160). The answer names those that differ, and one that couldn't be worked out again is
 * among them.
 */
export const stateRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("check") }),
  z.strictObject({ type: z.literal("rebuild"), ids: z.string().min(1).max(200).array().max(500) }),
]);
export type StateRequest = z.infer<typeof stateRequest>;
export const stateResult = z.strictObject({
  differs: differing.array(),
  /** Why one couldn't be worked out again: no room, a damaged part of the file, or anything else. */
  why: z.enum(["full", "damaged", "failed"]).optional(),
});
export type StateResult = z.infer<typeof stateResult>;
/** The whole notes of some entries of a project, of which the window has the start (B160). */
export const notesRequest = z.strictObject({
  projectId: z.string().min(1).max(200),
  revisions: z.int().positive().array().min(1).max(50),
});
export type NotesRequest = z.infer<typeof notesRequest>;
export const notesResult = z.tuple([z.int().positive(), z.string()]).array().max(50);
export type NotesResult = z.infer<typeof notesResult>;
export const result = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), project }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum(["conflict", "invalid", "storage", "taken"]),
    why: z.string().optional(),
  }),
]);
export type Result = z.infer<typeof result>;
export const locationResult = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), project }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum([
      "cancelled",
      "conflict",
      "invalid",
      "storage",
      "duplicate",
      "unsafe",
      "missing",
      "offline",
      "changed",
      "invalid-git",
      "inaccessible",
      "limit",
    ]),
    why: z.string().optional(),
  }),
]);
export type LocationResult = z.infer<typeof locationResult>;
export const workResult = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    project,
  }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum([
      "storage",
      "invalid",
      "claimed",
      "expired",
      "blocked",
      "held",
      "reserved",
      "unscoped",
      "mismatch",
      "started",
      // Another work session is open; this one has ended (PH-2).
      "open",
      "over",
      // The work session this item is timed in is paused (PH-4).
      "sessionPaused",
      "conflict",
      "cycle",
      // Not yours to answer or close; too many open requests (B60).
      "forbidden",
      "limited",
    ]),
    /**
     * Why, in plain words, for `forbidden`, `limited`, a work session and its time (B60, PH-2, PH-4).
     * With `storage` it says that nothing was saved, and without it nobody knows.
     */
    why: z.string().min(1).max(500).optional(),
  }),
]);
export type WorkResult = z.infer<typeof workResult>;
export const discoveryResult = z.discriminatedUnion("kind", [
  aiState,
  z.strictObject({ kind: z.literal("scan"), report }),
  z.strictObject({ kind: z.literal("batch"), projects: project.array().max(500) }),
  z.strictObject({ kind: z.literal("tags"), tags: category.array().max(25) }),
  z.strictObject({ kind: z.literal("group"), categories: category.array().max(25) }),
  z.strictObject({ kind: z.literal("design"), design }),
  z.strictObject({ kind: z.literal("title"), title: suggestedTitle }),
  z.strictObject({ kind: z.literal("details"), details: suggestedDetails }),
  z.strictObject({ kind: z.literal("image"), bytes: z.instanceof(Uint8Array) }),
  z.strictObject({ kind: z.literal("project"), project }),
  z.strictObject({ kind: z.literal("status"), status }),
  z.strictObject({
    kind: z.literal("error"),
    reason: z.enum([
      // Why a provider was asked for a suggestion and none came: it refused, it doesn't have the model
      // (PH-105), it took too long, nobody got through to it, or its answer was cut off or nothing
      // Hub can use (PH-119).
      "provider",
      "gone",
      "late",
      "unreached",
      "cut",
      "unusable",
      "credential",
      "quota",
      "disabled",
      "cancelled",
      "denied",
      "limited",
      "offline",
      "unsafe",
      "changed",
      "invalid",
    ]),
    why: z.string().optional(),
  }),
  z.strictObject({ kind: z.literal("discard") }),
]);
export type DiscoveryResult = z.infer<typeof discoveryResult>;

import type { DocsRequest, DocsResult } from "./docs";
import type { HarnessRequest, HarnessState } from "./harness";
import type { InboxRequest, InboxResult } from "./inbox";
import type { ServerRequest, ServerState } from "./joined";
import type { LinksRequest, LinksState } from "./links";
import type { PictureRequest, PictureResult } from "./pictures";
import type { ProjectsRequest, ProjectsResult } from "./projects";
import type { PublishingRequest, PublishingState } from "./publishing";
import type { GithubKeysRequest, GithubKeysResult, PullsRequest, PullsResult } from "./pulls";
import type { RulesRequest, RulesResult } from "./rules";
import type { Shortcut, ShortcutResult } from "./shortcuts";
import type { SyncReply, SyncRequest } from "./syncing";
/**
 * The event main fires on the page when the owner closes a window that something holds (B60). Its
 * `detail` says whether Hub ends with that, or only hides the window.
 */
export const closingEvent = "portfolio:closing";
/**
 * What would be lost if the window went now: an answer on its way to be saved, or something the
 * owner typed and hasn't saved, which only matters when Hub ends. `asks` while the page asks them.
 */
export const held = z.strictObject({ saving: z.boolean(), typed: z.boolean(), asks: z.boolean() });
export type Held = z.infer<typeof held>;
/** The event main fires on the page when something was saved. It has nothing in it (B141). */
export const changedEvent = "portfolio:changed";
export interface Portfolio {
  /**
   * Desktop only. Tells main what the page would lose, so that main holds the window when the
   * owner closes it (B60, B91). Main then fires `closing` on the page's window. The page saves what
   * waits at once, and asks about the rest. `close` ends that: main closes the window now, or Hub
   * stays open.
   */
  holding?(what: Held, close?: boolean): Promise<void>;
  preferences(input?: Preferences): Promise<Preferences>;
  shortcut(input: Shortcut): Promise<ShortcutResult>;
  discover(input: Discovery): Promise<DiscoveryResult>;
  planning(): Promise<PlanningEntry[]>;
  plan(input: Command): Promise<PlanningResult>;
  access(input: Access): Promise<AccessState>;
  work(input: WorkCommand): Promise<WorkResult>;
  manageLocation(input: LocationAction): Promise<LocationResult>;
  checkLocations(id: string): Promise<Record<string, Availability>>;

  /** The catalog, or only what came since for a window that says what it has (B141). */
  list(had?: Had): Promise<CatalogNews>;
  save(input: Change, jpeg?: string): Promise<Result>;
  cover(id: string, key: string): Promise<string | null>;
  /** Saving a backup, and the folder for them (PH-158); desktop only, not a client method. */
  backups?(input: BackupRequest): Promise<BackupReply>;
  /** The owner's search in what is written (PH-107); desktop only, not a client method. */
  find?(input: FindRequest): Promise<FindReply>;
  /** A project's plan as a file (PH-144); desktop only, not a client method. */
  exportPlan?(input: PlanRequest): Promise<PlanReply>;
  /** Whether the saved states are what the histories give (B160); desktop only, not a client method. */
  states?(input: StateRequest): Promise<StateResult>;
  /** Long notes of a history, whole (B160); desktop only, since agents have reads of their own. */
  notes?(input: NotesRequest): Promise<NotesResult>;
  /** Read-only harness sessions; optional so test doubles may leave it out. */
  harness?(input: HarnessRequest): Promise<HarnessState>;
  /** Owner inbox of held agent requests (ADR 0032); desktop only, not a client method. */
  inbox?(input: InboxRequest): Promise<InboxResult>;
  /**
   * Docs from linked folders (ADR 0044, B66); desktop only, not a client method.
   * Takes a project ID, an opaque document ID or a query, never a path.
   */
  docs?(input: DocsRequest): Promise<DocsResult>;
  /** A project's discussions (ADR 0052, PH-12); desktop only, not a client method. */
  discuss?(input: DiscussionRequest): Promise<DiscussionResult>;
  /**
   * What waits on the owner in discussions, across projects (PH-15); desktop only as well. `sure` is
   * a project it has to have read. It fails when that can't be read now, and says so when its
   * messages never can be (B150).
   */
  discussionsWaiting?(sure?: string): Promise<WaitingFound>;
  /**
   * Pictures agents name on requests (ADR 0044, B61), and those the owner adds to
   * a bug (B64); desktop only, not a client method. Takes a project, a request or
   * a bug and a place in its list, or a new bug's text and its pictures as bytes,
   * never a path.
   */
  images?(input: PictureRequest): Promise<PictureResult>;
  /**
   * Opens a file an agent named in where to get its work, or shows it in its folder (ADR 0069,
   * B140); desktop only, not a client method. Takes a request and which of its paths, never a path.
   */
  place?(input: PlaceRequest): Promise<PlaceResult>;
  /**
   * Pull requests of the linked repository (ADR 0044, B67); desktop only, not a
   * client method. Takes a project ID and item IDs, never a repository, an
   * address or a pull request.
   */
  pulls?(input: PullsRequest): Promise<PullsResult>;
  /**
   * Which finished issues have a commit that isn't in the main branch, on a remote or all committed
   * (ADR 0081, B164); desktop only, not a client method. Takes a project and an issue, never a path.
   */
  commits?(input: CommitsRequest): Promise<CommitsResult>;
  /**
   * The owner's GitHub keys for private repositories (ADR 0044, B67); desktop
   * only, not a client method. Saves the clipboard's key, or removes one, after a
   * native prompt. A key never crosses the bridge.
   */
  githubKeys?(input: GithubKeysRequest): Promise<GithubKeysResult>;
  /**
   * Whether links from a chat open here, and the owner's switch for that (B128); desktop only,
   * not a client method. When a link opens, main fires `linkEvent` on the page's window.
   */
  links?(input: LinksRequest): Promise<LinksState>;
  /**
   * The server that this computer joins, and the computers that have joined it (B103, ADR 0095);
   * desktop only, not a client method. Main asks the owner in a native prompt before it joins,
   * leaves, lets one in or removes one. No key crosses the bridge.
   */
  server?(input: ServerRequest): Promise<ServerState>;
  /**
   * The projects that sync, and what the owner does about that (B106, PH-23); desktop only, not a
   * client method. Main asks them in a native prompt before it sends, moves or replaces a project,
   * or lets agents on this computer take what was handed out in the cloud.
   */
  sync?(input: SyncRequest): Promise<SyncReply>;
  /**
   * Puts a project on the owner's own site, and says how it stands there (PH-113, ADR 0201); desktop
   * only, not a client method. Takes no path, address or key: the owner picks the files in the
   * system's own window, and the key comes from the clipboard after a native prompt.
   */
  publishing?(input: PublishingRequest): Promise<PublishingState>;
  /**
   * Starts a project from a folder, takes one out of Hub and puts it back (B145, ADR 0072);
   * desktop only, not a client method. Takes the ID of a folder that main read, never a path.
   */
  projects?(input: ProjectsRequest): Promise<ProjectsResult>;
  /**
   * The owner's rules for agents, with the documents and what agents suggest (ADR 0080, B156). It is
   * no client method, so no agent has a way to it, whatever its access.
   */
  rules?(input: RulesRequest): Promise<RulesResult>;
}
