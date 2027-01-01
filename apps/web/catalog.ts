import { z } from "zod";
import {
  type CatalogNews,
  type Change,
  catalogNews,
  type Differing,
  type LocationResult,
  locationResult,
  notesResult,
  type Portfolio,
  type Project,
  project,
  type Result,
  result,
  type StateRequest,
  type StateResult,
  snapshot,
  stateResult,
  type WorkResult,
  workResult,
} from "../../packages/contracts";
import {
  type CommitsRequest,
  type CommitsResult,
  commitsResult,
} from "../../packages/contracts/commits";
import {
  type DiscussionRequest,
  type DiscussionResult,
  type DiscussionsWaiting,
  discussionEntry,
  discussionResult,
  discussionsWaiting,
  waitingFound,
} from "../../packages/contracts/discussions";
import { type ServerRequest, serverState } from "../../packages/contracts/joined";
import {
  type Location,
  type LocationAction,
  LocationError,
} from "../../packages/contracts/locations";
import {
  type PictureRequest,
  type PictureResult,
  pictureResult,
} from "../../packages/contracts/pictures";
import { type PlaceRequest, placeResult } from "../../packages/contracts/places";
import {
  type Action,
  type PlanningEntry,
  type PlanningResult,
  planningCommand,
  planningEntry,
  planningResult,
} from "../../packages/contracts/planning";
import {
  type ProjectsRequest,
  type ProjectsResult,
  projectsResult,
} from "../../packages/contracts/projects";
import { type PublishingRequest, publishingState } from "../../packages/contracts/publishing";
import {
  type GithubKeysRequest,
  githubKeysResult,
  type PullsRequest,
  type PullsResult,
  pullsResult,
} from "../../packages/contracts/pulls";
import { type WorkInput, workCommand } from "../../packages/contracts/work";
import { applyChange, by, Conflict } from "../../packages/core";
import { discussionDesk } from "../../packages/core/discussionDesk";
import { applyDiscussion } from "../../packages/core/discussions";
import { sortLater } from "../../packages/core/ideas";
import { keptOf } from "../../packages/core/images";
import { assignPrefixes, suggestPrefix, takenPrefixes } from "../../packages/core/keys";
import { applyLocation } from "../../packages/core/locations";
import { notesAtOnce } from "../../packages/core/notes";
import { InvalidPlan, isMove, preparePlan, putIn, replayPlan } from "../../packages/core/planning";
import { asRead, readAnew } from "../../packages/core/readings";
import { usesOf } from "../../packages/core/removedUses";
import { requests } from "../../packages/core/requests";
import { afterLook, type Finishing, type Held, lookTwice } from "../../packages/core/settle";
import { joined, revisionsOf } from "../../packages/core/since";
import { applyWork, WorkError, workspace } from "../../packages/core/work";
import { demoPicture, demoProjects, demoPulls, samples } from "./fixtures";

declare global {
  interface Window {
    portfolio?: Portfolio;
  }
}
export const demo = location.protocol !== "file:" && !window.portfolio;
const key = "hub.demo.v2";

import {
  defaults,
  inProgress,
  type Preferences,
  preferences,
  upgradePreferences,
} from "../../packages/contracts/preferences";
import { configure } from "../../packages/core/preferences";

const browserData = snapshot.extend({
  definitions: preferences.optional(),
  /** What Tools & runs left in an older demo, kept as it is (ADR 0067). */
  operations: z.unknown().optional(),
  planning: planningEntry.array().default([]),
  discussions: z
    .strictObject({ projectId: z.string(), entries: discussionEntry.array().min(1) })
    .array()
    .default([]),
  /** The projects the owner removed, as they were, the last one first (B145). */
  away: z.strictObject({ project, at: z.iso.datetime() }).array().default([]),
  /** Whether ideas in Later are kept as such, as the catalog does it once for schema 36 (B65). */
  sorted: z.literal(true).optional(),
  /** Whether Doing is called In progress, as the catalog does it once for schema 46 (B183). */
  named: z.literal(true).optional(),
});
type BrowserData = z.infer<typeof browserData>;
/** The demo before its first write, built once so its sample requests keep their times (B60). */
let fresh: Project[] | undefined;
/** What an older demo stored, sorted, so that later work in Later stays planned. */
function sortDemo(data: BrowserData): BrowserData {
  const linked = new Set(
    data.discussions.flatMap(({ entries }) =>
      entries.flatMap((e) => ("item" in e && e.item ? [e.item] : [])),
    ),
  );
  const now = new Date();
  const projects = data.projects.map((p) => sortLater(p, linked, now));
  return { ...data, projects, sorted: true };
}
/** What the catalog does once in an upgrade, for what an older demo stored, and stored at once. */
function upgradeDemo(data: BrowserData): BrowserData {
  const { definitions } = data;
  const upgraded = {
    ...(data.sorted ? data : sortDemo(data)),
    ...(definitions && !data.named ? { definitions: inProgress(definitions) } : {}),
    named: true as const,
  };
  try {
    localStorage.setItem(key, JSON.stringify(upgraded));
  } catch {
    // The browser has no room left. The demo still opens, and does this again the next time.
  }
  return upgraded;
}
function readDemo(): BrowserData {
  const raw = localStorage.getItem(key);
  if (raw) {
    const data = browserData.parse(JSON.parse(raw));
    return data.sorted && data.named ? data : upgradeDemo(data);
  }
  fresh ??= demoProjects(new Date());
  return {
    version: 2,
    projects: fresh,
    planning: [],
    discussions: [],
    away: [],
    sorted: true,
    named: true,
  };
}
export function demoSettings(input?: Preferences) {
  const data = readDemo();
  const legacy = localStorage.getItem("hub.definitions.v1");
  const current =
    ("definitions" in data && data.definitions) ||
    (legacy ? inProgress(upgradePreferences(JSON.parse(legacy))) : defaults());
  if (!input) return current;
  const updated = new Map<string, Project>();
  const write = (p: Project) => updated.set(p.id, p);
  const now = (p: Project) => updated.get(p.id) ?? p;
  // A removed project keeps up with the lists in Settings, so that it fits in when it is back.
  const all = [...data.projects, ...data.away.map((one) => one.project)];
  const definitions = configure(current, input, all, write, undefined);
  localStorage.setItem(
    key,
    JSON.stringify({
      ...data,
      definitions,
      projects: data.projects.map(now),
      away: data.away.map((one) => ({ ...one, project: now(one.project) })),
    }),
  );
  return definitions;
}
function writeDemo(projects: Project[], planning = readDemo().planning) {
  localStorage.setItem(key, JSON.stringify({ ...readDemo(), projects, planning }));
}
/** Read or write a project's discussions. The browser demo follows the same rules (PH-12). */
export async function discuss(request: DiscussionRequest): Promise<DiscussionResult> {
  try {
    if (!demo) {
      const result = discussionResult.parse(await window.portfolio?.discuss?.(request));
      // What waits on the owner may have changed with it (PH-15).
      return said(request, result);
    }
    const projects = await load();
    const get = (id: string) => projects.find((p) => p.id === id);
    const rows = () => readDemo().discussions;
    const result = discussionDesk({
      get,
      discussions: (id, only) =>
        rows().flatMap((d) =>
          d.projectId === id && (!only || d.entries[0]?.id === only) ? [d.entries] : [],
        ),
      shared: (id, only) =>
        rows().flatMap(({ projectId: home, entries }) =>
          home !== id &&
          get(home) &&
          (!only || entries[0]?.id === only) &&
          entries.some((e) => e.type === "share" && e.guest.project === id)
            ? [{ home, entries }]
            : [],
        ),
      discuss(cmd, client, by) {
        const all = rows();
        const p = get(cmd.projectId);
        if (!p) throw new Conflict("unknown");
        // One window and no agents: an ID already there is this write, sent again.
        if (all.some((d) => d.entries.some((e) => e.id === cmd.requestId))) return { project: p };
        const row = all.find((d) => d.entries[0]?.id === cmd.discussion) ?? {
          projectId: p.id,
          entries: [],
        };
        const { entry, project } = applyDiscussion(p, row.entries, cmd, {
          client,
          by,
          now: new Date(),
          guest: row.projectId !== p.id,
          known: (id) => !!get(id),
          // Only the owner writes here, so there is nobody to keep a question from.
          waits: () => false,
          // Only the owner writes here, whatever they set.
          judged: { standard: undefined, pick: false },
        });
        const next = { ...row, entries: [...row.entries, entry] };
        const discussions = [...all.filter((d) => d !== row), next];
        const saved = project ? projects.map((q) => (q.id === p.id ? project : q)) : projects;
        localStorage.setItem(key, JSON.stringify({ ...readDemo(), projects: saved, discussions }));
        return project ? { project } : {};
      },
    })(request);
    return said(request, result);
  } catch {
    return { ok: false, reason: "storage" };
  }
}
/** Said by this window when the owner wrote in a discussion, read one, or mutes it. */
export const discussed = "portfolio:discussed";
/** What it left: the discussions of the project it was written from, which has that one or shares it. */
export type Discussed = {
  projectId: string;
  discussion: string | null;
  result: Extract<DiscussionResult, { ok: true }>;
};
function said(request: DiscussionRequest, result: DiscussionResult) {
  if (result.ok && request.type !== "read") {
    const { projectId, discussion } = request.type === "write" ? request.command : request;
    const detail: Discussed = { projectId, discussion, result };
    window.dispatchEvent(new CustomEvent(discussed, { detail }));
  }
  return result;
}
/** What the window has of that now, for when Hub can't look. */
let waitsNow: DiscussionsWaiting = [];
const readsWaiting = () => (demo ? undefined : window.portfolio?.discussionsWaiting);
/** What waits on the owner in discussions, across projects (PH-15). The demo has no agents to ask. */
export async function loadDiscussionsWaiting(): Promise<DiscussionsWaiting> {
  const found = discussionsWaiting.parse((await readsWaiting()?.()) ?? []);
  waitsNow = found;
  return found;
}
/** The same for a last look before some work of a project is closed, which can be impossible. */
export const askedNow = (projectId: string) =>
  lookTwice(async () => waitingFound.parse((await readsWaiting()?.(projectId)) ?? []));
export async function loadPlanning() {
  return demo
    ? readDemo().planning
    : planningEntry.array().parse(await window.portfolio?.planning());
}
export async function storePlan(
  entries: PlanningEntry[],
  action: Action,
  requestId: string = crypto.randomUUID(),
): Promise<PlanningResult> {
  const request = planningCommand.safeParse({
    requestId,
    expected: entries.length,
    action,
  });
  if (!request.success) return { ok: false, reason: "invalid" };
  try {
    if (!demo) return planningResult.parse(await window.portfolio?.plan(request.data));
    if (isMove(request.data)) {
      const cmd = request.data;
      const { planning } = readDemo();
      const projects = await load();
      const previous = replayPlan(planning, cmd);
      if (previous) return { ok: true, entry: previous };
      const current = projects.find((p) => p.id === cmd.action.projectId);
      const { entry, project } = putIn(planning, cmd, current, new Date());
      writeDemo(
        projects.map((p) => (p.id === project.id ? project : p)),
        [...planning, entry],
      );
      return { ok: true, entry };
    }
    const { entry, versions } = await preparePlan(
      entries,
      request.data,
      new Date(),
      by(),
      demoSettings(),
    );
    const latest = readDemo();
    const previous = replayPlan(latest.planning, request.data);
    if (previous) return { ok: true, entry: previous };
    const project = versions.at(-1);
    writeDemo(project ? [project, ...latest.projects] : latest.projects, [
      ...latest.planning,
      entry,
    ]);
    return { ok: true, entry };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Conflict
          ? "conflict"
          : error instanceof InvalidPlan
            ? "invalid"
            : "storage",
    };
  }
}
/** The catalog as it was read last. */
let read: Project[] = [];
/**
 * The projects as they are now. Hub is told what was read before, and sends only the rest (B141).
 * A big catalog comes in parts, and `heard` is called with each that isn't the last.
 */
let unread: { id: string; title: string }[] = [];
/** Those whose saved state differs from their history, as Hub said last (B160). */
let differs: Differing[] = [];
export const differingProjects = () => differs;
/**
 * What was read of a project before Hub said that it differs can come from the wrong state. So the
 * questions for the projects are numbered. `wholeAt` says with which one a project was last read
 * whole, and `doubted` from which one on that is enough, also once the state was rebuilt.
 */
let questions = 0;
const wholeAt = new WeakMap<Project, number>();
const doubted = new Map<string, number>();
/** What Hub reads a project from, or that it has only the markers of some details (B104). */
const readFrom = (id: string, of: readonly Differing[]) => {
  const one = of.find((p) => p.id === id);
  return !one || one.damaged ? "state" : one.lost ? "lost" : "history";
};
/**
 * Hub says which of them differ. What was asked before question `from` doesn't count for a new one,
 * and neither for one that has all of its details again. A state that was rebuilt gives what the
 * history gave.
 */
function hear(now: Differing[], from: number) {
  for (const { id } of [...differs, ...now]) {
    const [before, after] = [readFrom(id, differs), readFrom(id, now)];
    if (before === after || (before === "history" && after === "state")) continue;
    doubted.set(id, from);
    readAnew(id);
  }
  differs = now;
}
/** What was read of a project until now doesn't count, since it changed without a new entry (B106). */
export function readsAnew(id: string) {
  doubted.set(id, questions + 1);
  readAnew(id);
}
const isSure = (p: Project) => (wholeAt.get(p) ?? 0) >= (doubted.get(p.id) ?? 0);
/** `joined`, and it keeps with which question each project was last read whole. */
function fitted(news: CatalogNews, had: readonly Project[], question: number) {
  const before = new Map(had.map((p) => [p.id, p]));
  const came = new Set(news.projects);
  const rows = joined(news, had);
  for (const p of rows ?? []) {
    const was = before.get(p.id);
    if (p === was) continue;
    // Where only what is new came, the rest of it is as old as before.
    wholeAt.set(p, was && !came.has(p) ? (wholeAt.get(was) ?? 0) : question);
  }
  return rows;
}
/** Those that can't be read stay as they were, at their place in `order` (B141). */
function withUnread(rows: Project[], news: CatalogNews, before: readonly Project[]) {
  const old = (news.unread ?? []).flatMap(
    ({ id }) => (!rows.some((p) => p.id === id) && before.find((p) => p.id === id)) || [],
  );
  if (!old.length || !news.order) return rows;
  const all = new Map([...rows, ...old].map((p) => [p.id, p]));
  return news.order.flatMap((id) => all.get(id) ?? []);
}
/** The whole notes of these entries, by revision (B160). The demo has no other. */
export async function readNotes(projectId: string, revisions: readonly number[]) {
  const read = new Map<number, string>();
  for (let from = 0; from < revisions.length; from += notesAtOnce) {
    const some = revisions.slice(from, from + notesAtOnce);
    for (const [revision, note] of notesResult.parse(
      await window.portfolio?.notes?.({ projectId, revisions: some }),
    ))
      read.set(revision, note);
  }
  return read;
}
const askStates = async (input: StateRequest) => {
  const answer = stateResult.parse(await window.portfolio?.states?.(input));
  // What was asked until now can have been answered before Hub knew.
  hear(answer.differs, questions + 1);
  return answer;
};
/** Compares every saved state with its history, and gives those that differ. */
export const checkStates = async () => (await askStates({ type: "check" })).differs;
/** Nothing once these have a saved state again that is what their history gives, or why they don't. */
export async function rebuildStates(ids: string[]): Promise<NotRebuilt | undefined> {
  const { differs: left, why } = await askStates({ type: "rebuild", ids });
  // Of one that lost details no rebuild helps, and the page says so (B104).
  return left.some(({ id, lost }) => !lost && ids.includes(id)) ? (why ?? "failed") : undefined;
}
export type NotRebuilt = NonNullable<StateResult["why"]>;
/** The projects that couldn't be read the last time, and whether they show as they were. */
export const unreadProjects = () =>
  unread.map(({ id, title }) => ({ title, shows: read.some((p) => p.id === id) }));
export async function load(heard?: () => void): Promise<Project[]> {
  if (!demo) {
    const from = async (rows: Project[]): Promise<Project[] | undefined> => {
      const had = rows.filter(isSure);
      const question = ++questions;
      const reply = await window.portfolio?.list(revisionsOf(had));
      // A long history takes a second to look through, and it was looked through as it was read.
      const news = reply?.checked
        ? { ...catalogNews.parse({ ...reply, projects: [] }), projects: reply.projects }
        : catalogNews.parse(reply);
      const fits = fitted(news, had, question);
      const now = fits && withUnread(fits, news, read);
      unread = news.unread ?? [];
      const settled = (p: Project) => isSure(p) || unread.some(({ id }) => id === p.id);
      hear(news.differs ?? [], question);
      for (const p of now ?? []) if (doubted.has(p.id) && isSure(p)) asRead(p.id, p.history);
      if (now && !now.every(settled)) return from(now);
      if (unread.length && unread.length === news.order?.length)
        throw Error("None of the projects can be read");
      if (!now || !news.more) return now;
      heard?.();
      return from(now);
    };
    const rows = (await from(read)) ?? (await from([]));
    if (!rows) throw Error("The catalog didn't fit together");
    read = rows;
    return rows;
  }
  // Older demo fixtures had no initial revision to cite.
  const projects = readDemo().projects.map((p) => {
    if (p.history.length || p.revision !== 1) return p;
    const sample = samples.find((row) => row.id === p.id);
    return sample ? { ...p, history: sample.history } : p;
  });
  // Like the schema 15 upgrade, give older demo projects prefixes in creation order.
  // Reading stays read-only: the next write stores them.
  return projects.every((p) => p.key) ? projects : assignPrefixes(projects);
}
/** Whether this window can show pull requests: the demo has a sample, and an older desktop can't. */
export const pullsReady = () => demo || !!window.portfolio?.pulls;
/** Pull requests for some work (B67). The demo makes one up and contacts nothing. */
export async function readPulls(input: PullsRequest): Promise<PullsResult> {
  if (demo) return demoPulls(input, Date.now());
  return pullsResult.parse(await window.portfolio?.pulls?.(input));
}
/** Whether this window can say what Git has of finished work: the demo and an older desktop can't. */
export const commitsReady = () => !demo && !!window.portfolio?.commits;
export const readCommits = async (input: CommitsRequest): Promise<CommitsResult> =>
  commitsResult.parse(await window.portfolio?.commits?.(input));
/** Opens a file an agent named, or shows it in its folder (B140). Desktop only. */
export const canOpen = () => !demo && !!window.portfolio?.place;
export const openPlace = async (input: PlaceRequest) =>
  placeResult.parse(await window.portfolio?.place?.(input));
/** The server that this computer joins (B103). Desktop only. */
export const askServer = async (input: ServerRequest) =>
  serverState.parse(await window.portfolio?.server?.(input));
/** The owner's GitHub keys: which are saved, never a key. Desktop only. */
export const githubKeys = async (input: GithubKeysRequest) =>
  githubKeysResult.parse(await window.portfolio?.githubKeys?.(input));
/** Whether this window can publish a project (PH-113): the demo and an older desktop can't. */
export const publishingReady = () => !demo && !!window.portfolio?.publishing;
/** Told of each new or removed key, since what the tiles say of the website depends on it. */
export const keyChanged = "publishing:key";
export const publishing = async (input: PublishingRequest) => {
  const state = publishingState.parse(await window.portfolio?.publishing?.(input));
  if (input.type === "saveKey" || input.type === "removeKey") dispatchEvent(new Event(keyChanged));
  return state;
};
/** Reads or keeps a picture by its place in a request (B61). The demo draws its two and keeps them in the browser. */
export async function askPicture(input: PictureRequest): Promise<PictureResult> {
  if (!demo) return pictureResult.parse(await window.portfolio?.images?.(input));
  if (input.type === "report") throw Error("The demo has no picture folder");
  const p = (await load()).find((one) => one.id === input.projectId);
  const r = p && requests(p).get(input.request);
  const image = r?.raise.images?.[input.image];
  if (!p || !r || !image) throw Error("Unknown picture");
  const { folder, name, digest } = image;
  const picture = demoPicture(image.side === "after");
  if (input.type === "read") {
    const kept = keptOf(p, r.id, image) ? "yes" : "no";
    return { type: "read", picture: { ...picture, digest, changed: false, kept } };
  }
  const kept = { request: r.id, folder, name, artifact: digest, type: picture.type };
  const saved = await submitWork(p, { type: "keep", id: r.on, kept }, input.id);
  return saved.ok ? { type: "keep", project: saved.project } : { type: "keep", problem: "storage" };
}
export async function coverData(id: string, digest: string) {
  return demo ? localStorage.getItem(`hub.cover.${digest}`) : window.portfolio?.cover(id, digest);
}
/**
 * What a write gave, whole again. Hub sends only the entries after the revision that was written at,
 * and `had` is the project as the page had it then (B160).
 */
async function whole<T extends object>(reply: T, had: Project | undefined): Promise<T> {
  const { project: now } = reply as { project?: Project };
  if (!now || now.history[0]?.revision === 1) return reply;
  const news: CatalogNews = { version: 2, projects: [now], order: [now.id] };
  const [p] = (had && isSure(had) && joined(news, [had])) || [];
  // What the page has can be behind what it wrote at, as after two writes in a row.
  const project = p ?? (await load()).find(({ id }) => id === now.id);
  if (!project) throw Error("The project didn't fit together");
  return { ...reply, project };
}
const lastRead = (id: string | undefined) => read.find((p) => p.id === id);
export async function submit(command: Change, jpeg?: string): Promise<Result> {
  if (!demo)
    return whole(result.parse(await window.portfolio?.save(command, jpeg)), lastRead(command.id));
  return submitDemo(command, jpeg);
}
/** The demo's own, with the folder the project starts from, if it has one. */
async function submitDemo(command: Change, jpeg?: string, folder?: Location): Promise<Result> {
  const projects = await load();
  try {
    const existing = projects.find((p) => p.id === command.id);
    // A removed project keeps its letters.
    const all = [...projects, ...readDemo().away.map((one) => one.project)];
    const taken = takenPrefixes(all, command.id);
    const key =
      command.fields.key ??
      existing?.key ??
      suggestPrefix(command.fields.title, (k) => taken.has(k));
    if (taken.has(key)) return { ok: false, reason: "taken" } as const;
    const at = new Date().toISOString();
    const made = applyChange(
      existing,
      { ...command, fields: { ...command.fields, key } },
      crypto.randomUUID(),
      at,
    );
    const project = folder
      ? applyLocation(
          made,
          {
            ...{ action: "attach", kind: folder.kind },
            ...{ projectId: made.id, expectedRevision: made.revision },
          },
          folder,
          at,
        )
      : made;
    if (jpeg && project.cover) localStorage.setItem(`hub.cover.${project.cover}`, jpeg);
    writeDemo([project, ...projects.filter((p) => p.id !== project.id)]);
    return { ok: true, project } as const;
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" } as const;
    throw error;
  }
}

export async function changeLocation(
  action: LocationAction,
  sample?: Location,
): Promise<LocationResult> {
  if (!demo)
    return whole(
      locationResult.parse(await window.portfolio?.manageLocation(action)),
      lastRead(action.projectId),
    );
  const projects = await load();
  const current = projects.find((p) => p.id === action.projectId);
  if (!current) return { ok: false, reason: "conflict" };
  try {
    const project = applyLocation(current, action, sample ?? null, new Date().toISOString());
    writeDemo(projects.map((p) => (p.id === project.id ? project : p)));
    return { ok: true, project };
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" };
    if (error instanceof LocationError && error.code !== "available")
      return { ok: false, reason: error.code };
    throw error;
  }
}

/**
 * Every write to a project's work, of any page. `requestId` names it, so one that is sent again
 * stays the same write (B60). Before one that finishes work Hub looks for a question to the owner
 * in the messages, so there is no way around that (B150). `anyway` is their word to go on where the
 * messages can't be read. `part` is for one answer in several writes, which goes back as one (B166).
 */
export function submitWork(
  p: Project,
  action: Exclude<WorkInput, Finishing>,
  requestId?: string,
): Promise<WorkResult>;
export function submitWork(
  p: Project,
  action: WorkInput,
  requestId?: string,
  anyway?: boolean,
  part?: string,
): Promise<WorkResult | Held>;
export async function submitWork(
  p: Project,
  action: WorkInput,
  requestId: string = crypto.randomUUID(),
  anyway = false,
  part?: string,
): Promise<WorkResult | Held> {
  const parsed = workCommand.safeParse({
    action,
    ...(part ? { part } : {}),
    projectId: p.id,
    expectedRevision: p.revision,
    requestId,
  });
  if (!parsed.success) return { ok: false, reason: "invalid" };
  try {
    if (!demo)
      return await afterLook(
        p,
        action,
        { look: () => askedNow(p.id), known: () => waitsNow, anyway },
        async () => whole(workResult.parse(await window.portfolio?.work(parsed.data)), p),
      );
    const projects = await load();
    const current = projects.find((row) => row.id === p.id);
    if (!current) return { ok: false, reason: "conflict" };
    const project = applyWork(current, parsed.data, "demo-owner", new Date());
    writeDemo(projects.map((row) => (row.id === p.id ? project : row)));
    return { ok: true, project };
  } catch (error) {
    return {
      ok: false,
      reason:
        error instanceof Conflict
          ? "conflict"
          : error instanceof WorkError
            ? error.reason
            : "storage",
      ...(error instanceof WorkError && error.why ? { why: error.why } : {}),
    };
  }
}

import { type DiscoveryResult, discoveryResult } from "../../packages/contracts";
import {
  type Candidate,
  type Directory,
  type Discovery,
  discovery,
} from "../../packages/contracts/discovery";
import { FolderEdits, resolveFolders } from "../../packages/core/boundaries";
import { imported, recordRemote } from "../../packages/core/discovery";
import { duplicate } from "../../packages/core/locations";

function sampleMatch(title: string, git: boolean): Candidate {
  const uuid = () => crypto.randomUUID();
  return {
    title,
    folders: ["Projects", "Completed", git ? "Software" : "Electronics"],
    location: {
      id: uuid(),
      device: "4",
      rootDevice: "4",
      platform: "win32",
      path: ["D:", "Projects", "Completed", git ? "Software" : "Electronics", title].join("\\"),
      kind: git ? "git" : "folder",
      fileId: git ? "820" : "821",
    },
    signals: git ? ["Git", "JavaScript"] : ["CAD", "3D"],
    images: [
      {
        id: uuid(),
        name: git ? "screenshot.png" : "render.png",
        kind: git ? "Screenshot" : "Render",
        identity: "sample",
        size: 1024,
      },
      { id: uuid(), name: "damaged.png", kind: "Image", identity: "damaged", size: 3 },
    ],
  };
}
function samplesForReview() {
  const rows: Directory[] = [];
  function add(title: string, parent?: Directory, source?: Candidate): Directory {
    const path = parent ? `${parent.location.path}\\${title}` : `D:\\${title}`;
    const row: Directory = source ?? {
      title,
      signals: [],
      images: [],
      folders: parent ? [...(parent.folders ?? []), parent.title] : [],
      location: {
        platform: "win32",
        path,
        id: crypto.randomUUID(),
        kind: "folder",
        device: "4",
        rootDevice: "4",
        fileId: String(900 + rows.length),
      },
    };
    if (parent) row.parent = parent.location.id;
    rows.push(row);
    return row;
  }
  const root = add("Projects"),
    completed = add("Completed", root);
  add("Orbit Planner", add("Software", completed), sampleMatch("Orbit Planner", true));
  const lamp = add("Desk Lamp", add("Electronics", completed), sampleMatch("Desk Lamp", false));
  add("Firmware", lamp).signals.push("Arduino");
  add("Photos", lamp).signals.push("Photos");
  add("Workbench", root);
  return rows;
}
const examples = samplesForReview();
let edits = new FolderEdits();
export async function discover(input: Discovery): Promise<DiscoveryResult> {
  try {
    const cmd = discovery.parse(input);
    if (!demo) return discoveryResult.parse(await window.portfolio?.discover(cmd));
    const { projects } = readDemo();
    const now = new Date().toISOString();
    function review() {
      return resolveFolders(
        { directories: examples, items: [], limited: false, skipped: 1 },
        edits.overrides,
        (l) => projects.some((p) => p.locations.some((r) => duplicate(l, r))),
      );
    }
    switch (cmd.action) {
      case "batch": {
        const created = cmd.rows.map(({ id, ...metadata }) => {
          const item = review().items.find((c) => c.location.id === id);
          if (!item || projects.some((p) => p.locations.some((l) => duplicate(l, item.location))))
            throw new Conflict();
          return imported(item.location, { title: item.title, ...metadata }, now).linked;
        });
        if (new Set(cmd.rows.map((r) => r.id)).size !== created.length) throw new Conflict();
        writeDemo([...created, ...projects]);
        return { kind: "batch", projects: created };
      }
      case "ai":
      case "saveAI":
      case "storeKey":
      case "removeKey":
      case "testAI":
      case "group":
      case "design":
      case "title":
      case "details":
        return { kind: "error", reason: "invalid" };
      case "discard":
        edits = new FolderEdits();
        return { kind: "discard" };
      case "scan":
        edits = new FolderEdits();
        return { kind: "scan", report: review() };
      case "arrange":
        if (!edits.correct(review().directories ?? [], cmd.operation, cmd.ids))
          throw new Conflict();
        return { kind: "scan", report: review() };
      case "compare":
      case "status":
        return {
          kind: "status",
          status: {
            branch: "main",
            state: "Changes",
            tracking: {
              name: "origin",
              repo: "demo/sample",
              branch: "main",
              tip: "demo",
              result: cmd.action === "compare" ? "Up to date" : undefined,
            },
          },
        };
      case "image": {
        const image = examples
          .find((c) => c.location.id === cmd.candidateId)
          ?.images.find((i) => i.id === cmd.imageId);
        if (!image || (image.kind === "Render" && !cmd.approveRender))
          return { kind: "error", reason: "invalid" };
        if (image.identity === "damaged") return { kind: "image", bytes: new Uint8Array(3) };
        const canvas = document.createElement("canvas");
        canvas.width = 960;
        canvas.height = 480;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw Error();
        ctx.fillStyle = "#123e45";
        ctx.fillRect(0, 0, 960, 480);
        ctx.translate(480, 240);
        ctx.strokeStyle = "#8ddfbc";
        ctx.lineWidth = 4;
        for (let i = 0; i < 9; i++) {
          ctx.rotate(Math.PI / 9);
          ctx.beginPath();
          ctx.ellipse(0, 0, 210, 80, 0, 0, 2 * Math.PI);
          ctx.stroke();
        }
        // Fixed-size synthetic preview. Avoid waiting on an idle canvas callback offline.
        const encoded = canvas.toDataURL("image/png").split(",")[1];
        if (!encoded) throw Error();
        return { kind: "image", bytes: Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)) };
      }
      case "import": {
        const item = review().items.find((c) => c.location.id === cmd.candidateId);
        if (!item || projects.some((p) => p.locations.some((l) => duplicate(l, item.location))))
          throw new Conflict();
        const { linked } = imported(item.location, cmd.selection, now);
        if (cmd.selection.cover)
          localStorage.setItem(`hub.cover.${linked.cover}`, cmd.selection.cover.jpeg);
        writeDemo([linked, ...projects]);
        return { kind: "project", project: linked };
      }
      default: {
        const value =
          cmd.action === "sync"
            ? { repo: cmd.repo, branch: "main", at: now, issues: 3, stars: 17 }
            : null;
        const project = recordRemote(
          projects.find((p) => p.id === cmd.projectId),
          cmd.revision,
          value,
          now,
        );
        writeDemo(projects.map((p) => (p.id === project.id ? project : p)));
        return { kind: "project", project };
      }
    }
  } catch (error) {
    return { kind: "error", reason: error instanceof Conflict ? "changed" : "unsafe" };
  }
}

/** Whether this window can start a project from a folder and remove one: an older desktop can't. */
export const wholeProjects = () => demo || !!window.portfolio?.projects;
/** What the demo gives when a folder is chosen, one after the other. The last one is empty. */
const demoFolders = ["Desk Lamp", "Orbit Planner", "Workbench"].flatMap(
  (name) => examples.find(({ title }) => title === name) ?? [],
);
let demoChoice = -1;
/** What only the window does with a whole project (B145). The demo has its own made-up folders. */
export async function askProjects(input: ProjectsRequest): Promise<ProjectsResult> {
  if (!demo) return projectsResult.parse(await window.portfolio?.projects?.(input));
  const { projects, away, ...rest } = readDemo();
  const keep = (next: Partial<BrowserData>) =>
    localStorage.setItem(key, JSON.stringify({ ...rest, projects, away, ...next }));
  function folder(): ProjectsResult {
    const { location, title, signals } = demoFolders[demoChoice] as Directory;
    const has = (p: Project) => p.locations.some((l) => duplicate(l, location));
    const there = projects.filter(has).map(({ id, title }) => ({ id, title }));
    const gone = away.filter((one) => has(one.project));
    const holders = there.length
      ? there
      : gone.map(({ project: { id, title }, at }) => ({ id, title, removed: at }));
    return {
      type: "folder",
      folder: { id: location.id, path: location.path, title, signals, holders },
    };
  }
  if (input.type === "folder") {
    demoChoice = (demoChoice + 1) % demoFolders.length;
    return folder();
  }
  if (input.type === "start") {
    const chosen = demoFolders[demoChoice];
    if (chosen?.location.id !== input.folder) return { type: "problem", problem: "changed" };
    const found = folder();
    if (found.type === "folder" && found.folder.holders.some(({ removed }) => !removed))
      return found;
    return { type: "started", result: await submitDemo(input.change, input.jpeg, chosen.location) };
  }
  if (input.type === "drop") return { type: "dropped" };
  if (input.type === "uses")
    return { type: "uses", projects: away.map((one) => usesOf(one.project)) };
  if (input.type === "removed")
    return {
      type: "removed",
      projects: away.map(({ project: p, at }) => ({
        ...{ id: p.id, title: p.title, at, issues: workspace(p).items.size },
        ...(p.key ? { key: p.key } : {}),
        folders: p.locations.map(({ path }) => path),
      })),
    };
  const had = projects.find((p) => p.id === input.projectId);
  const gone = away.find((one) => one.project.id === input.projectId);
  if (input.type === "remove") {
    if (!had) return gone ? { type: "gone" } : { type: "error", reason: "unknown" };
    // As it is read, so an older demo's sample doesn't lose its first change with it.
    const project = (await load()).find((p) => p.id === had.id) ?? had;
    keep({
      projects: projects.filter((p) => p !== had),
      away: [{ project, at: new Date().toISOString() }, ...away],
    });
    return { type: "gone" };
  }
  const back = had ?? gone?.project;
  if (!back) return { type: "error", reason: "unknown" };
  if (gone) keep({ projects: [back, ...projects], away: away.filter((one) => one !== gone) });
  const has = (p: Project) =>
    p.locations.some((l) => back.locations.some((mine) => duplicate(l, mine)));
  const also = projects.filter((p) => p.id !== back.id && has(p)).map(({ title }) => title);
  return { type: "back", project: back, also };
}
