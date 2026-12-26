import { randomUUID } from "node:crypto";
import { z } from "zod";
import { change, coverKey, type Project, type WorkResult } from "../../packages/contracts";
import {
  type Access,
  type AccessState,
  type Activity,
  type AgentPause,
  agentEnvelope,
  isCommand,
  isRunner,
  longMethods,
  type Method,
  manyWait,
  operations,
  reads,
  release,
  type SessionInfo,
  tools,
  toolsLevel,
  wholeLevel,
} from "../../packages/contracts/clients";
import type { CommitsResult } from "../../packages/contracts/commits";
import { discovery } from "../../packages/contracts/discovery";
import { locationAction } from "../../packages/contracts/locations";
import { moveCommand } from "../../packages/contracts/moves";
import type { WaitReply } from "../../packages/contracts/news";
import {
  type PlanningEntry,
  type PlanningResult,
  planningCommand,
} from "../../packages/contracts/planning";
import { type Preferences, preferences } from "../../packages/contracts/preferences";
import { shortcut } from "../../packages/contracts/shortcuts";
import { waitCall } from "../../packages/contracts/wait";
import { type ReviewSetting, workCommand } from "../../packages/contracts/work";
import { type Catalog, Conflict, holderSession, list, storageWhy } from "../../packages/core";
import {
  changeAt,
  claimLost,
  dispatch,
  hiddenIn,
  historySince,
  keyForId,
  keyOf,
  namesImages,
  type Owner,
  type PictureSource,
  type Pictures,
  picturesFor,
  type Reach,
  refusalWords,
  whyNot,
} from "../../packages/core/clients";
import { closedSays } from "../../packages/core/coordinators";
import { crewIn, saidBy } from "../../packages/core/crew";
import { openQuestionsOn, ownOnly, readable } from "../../packages/core/discussionReading";
import { fold } from "../../packages/core/discussions";
import { askWho, guideWithoutLinks } from "../../packages/core/guide";
import { type HeardBack, hearsBack, takenBackIn } from "../../packages/core/hearsBack";
import { HowOften } from "../../packages/core/howOften";
import { Gate } from "../../packages/core/inbox";
import { prefixIn } from "../../packages/core/keys";
import { shortHistory } from "../../packages/core/known";
import { InvalidPlan, journalFor } from "../../packages/core/planning";
import { isSpot, requestRef, requests } from "../../packages/core/requests";
import { requirements } from "../../packages/core/requirements";
import { citedKeys, proposedReply } from "../../packages/core/requirementTools";
import { searchesMost, searchWords } from "../../packages/core/searchReply";
import { thereIn, withAsker } from "../../packages/core/trail";
import { stageSaid, triageReply } from "../../packages/core/triageTools";
import { endCommand, waitCommand, waitingGuide } from "../../packages/core/waiting";
import { waitReply } from "../../packages/core/waitNews";
import { thereMs } from "../../packages/core/waits";
import { whoChecks } from "../../packages/core/whoChecks";
import { leaseMs, WorkError, workspace } from "../../packages/core/work";
import { wrongInput } from "../../packages/core/wrongInput";
import { listen } from "../../packages/platform/channel";
import type { AgentRules } from "./agentRules";
import type { CommitsSource } from "./commits";
import { heardEvery, type WorkflowStore } from "./workflow";

/**
 * Ask the owner before a gated action. The owner's own calls prompt at once.
 * An agent's call waits in the inbox, and the native confirmation opens only
 * when the owner approves there (ADR 0032).
 */
export async function ask(
  gate: Gate,
  caller: Caller,
  message: string,
  detail: string,
  native: () => Promise<boolean>,
) {
  if (!caller.client) return native();
  if (caller.paused?.()) {
    caller.held = { decision: "paused" };
    caller.authorize();
    return false;
  }
  const { decision, comment } = await gate.hold(
    {
      client: caller.client,
      agent: caller.name ?? "Agent",
      action: caller.action ?? "Request",
      message,
      detail,
      projectId: caller.project?.id,
      project: caller.project?.title,
    },
    native,
  );
  if (decision !== "approved") caller.held = { decision, comment };
  caller.authorize();
  return decision === "approved";
}

export type Caller = {
  authorize: () => void;
  /** The grant; held requests and revocation go by it. */
  client?: string;
  /** Who holds a claim this call makes: the grant and its session (ADR 0043). */
  holder?: string;
  name?: string;
  /** Set for agent calls, to describe a held request (ADR 0032). */
  action?: string;
  project?: { id: string | null; title: string | null };
  /** True while the owner has paused agents; gated requests then fail at once. */
  paused?: () => boolean;
  /** Set when a held request ends without approval; the agent gets this reason. */
  held?: { decision: "denied" | "expired" | "paused"; comment?: string };
};
export type Handler = (caller: Caller, ...args: unknown[]) => unknown;
/** The agent a desktop write is attributed to; the owner's own calls have none (B47). */
export function agentName(caller: Caller) {
  return caller.client ? (caller.name ?? "Agent") : undefined;
}
/**
 * The desktop's reply to a work write that failed: the reason, and why in plain
 * words where the reason alone doesn't say what to do. They reach an agent through
 * `desktop` as they reach it through the issue tools (B60). The owner's window has
 * words of its own for a reason that comes without.
 */
export function workFailure(e: unknown, agent = true): WorkResult {
  if (e instanceof Conflict) return { ok: false, reason: "conflict" };
  if (!(e instanceof WorkError)) return { ok: false, reason: "storage", ...storageWhy(e) };
  const why = agent ? whyNot(e.reason, e.why) : e.why;
  return { ok: false, reason: e.reason, ...(why ? { why } : {}) };
}
/** Where the definitions are kept, as far as `definitionsReply` needs to know. */
type Definitions = {
  preferences: () => Preferences;
  configure: (input: unknown, agent: string | undefined) => Preferences;
};
/**
 * The definitions, or what a write leaves of them, by whoever calls. An agent that
 * tries to change how much the owner checks is told that it can't, as for any
 * refused write (B63). Every other failure says no more than it did.
 */
export function definitionsReply(caller: Caller, store: Definitions, input: unknown) {
  const agent = agentName(caller);
  try {
    return input === undefined ? store.preferences() : store.configure(input, agent);
  } catch (e) {
    if (agent !== undefined && e instanceof WorkError && e.why) return workFailure(e);
    throw Error("Invalid or protected definitions");
  }
}
/** The ideas and plans, by whoever calls. An agent reads nothing of a removed project there (B145). */
export function planningReply(
  caller: Caller,
  store: { planning: () => PlanningEntry[]; isRemoved: (id: string) => boolean },
) {
  const entries = store.planning();
  return caller.client ? journalFor(entries, store.isRemoved) : entries;
}
/** Where ideas and plans are kept, as far as `planReply` needs to know. */
type Plans = {
  plan: (
    input: unknown,
    agent: string | undefined,
    authorize: () => void,
    session: string | undefined,
  ) => Promise<PlanningEntry>;
};
/**
 * What came of a write to the ideas and plans, by whoever calls. An agent that
 * decides what becomes of an idea is told why it can't, as for any refused write (B63, B65).
 */
export async function planReply(
  caller: Caller,
  store: Plans,
  input: unknown,
): Promise<PlanningResult> {
  const parsed = planningCommand.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  // The session comes from the connection, as for any write, and never from what was sent (B65).
  const session = caller.holder && holderSession(caller.holder);
  try {
    const entry = await store.plan(parsed.data, agentName(caller), caller.authorize, session);
    return { ok: true, entry };
  } catch (e) {
    if (e instanceof WorkError && e.reason === "forbidden" && e.why)
      return { ok: false, reason: "forbidden", why: e.why };
    if (e instanceof Conflict) return { ok: false, reason: "conflict" };
    if (e instanceof InvalidPlan) return { ok: false, reason: "invalid" };
    return { ok: false, reason: "storage", ...storageWhy(e) };
  }
}
/**
 * The desktop's reply to a work write, from the owner's window or from an agent
 * with full access. An agent whose claim is no longer its own is told so, as
 * by the `claim` tool, though the write that made it stands (PH-6).
 */
export function workReply(
  store: Pick<Owner, "get" | "work">,
  caller: Caller,
  ...args: unknown[]
): WorkResult {
  const input = workCommand.safeParse(args[0]);
  if (args.length !== 1 || !input.success) return { ok: false, reason: "invalid" };
  const by = caller.holder ?? caller.client ?? "desktop-owner";
  try {
    // An agent comes here only with full access, which settling something in triage needs (B64).
    const agent = agentName(caller);
    const full = agent !== undefined;
    const project = store.work(input.data, by, agent, undefined, undefined, full);
    const { action, projectId } = input.data;
    const lost =
      caller.client && action.type === "claim"
        ? claimLost(store.get(projectId) ?? project, action.id, by)
        : null;
    return lost ? { ok: false, ...lost } : { ok: true, project };
  } catch (e) {
    // A refusal an agent can't act on from its reason alone says why (B60).
    return workFailure(e, !!caller.client);
  }
}
/**
 * An agent gets a summary of the project it changed and the item it touched,
 * not the whole project and its history; `project` reads the rest (B47). A
 * work write also says which request it opened, whether it closed the owner's
 * work without the owner's check (B60), what requirements the item serves,
 * which requirement it proposed or would change, and that a review with
 * `criteria` closed the item without a check, so nobody reads them (B62).
 * `more` is what else a write came to: an answer in triage (B64), and who checks work that was
 * filed, claimed or changed (B155).
 */
function compact(
  result: unknown,
  itemId?: string,
  requestId?: string,
  criteria = false,
  more?: (changed: Project) => object | undefined,
) {
  const p = field(result, "project");
  if (!p || typeof p !== "object" || !Array.isArray(field(p, "history"))) return result;
  const changed = p as Project;
  const item = itemId ? workspace(changed).items.get(itemId) : undefined;
  const raised = requestId ? requests(changed).get(requestId) : undefined;
  // It isn't told that Hub picked its close for the owner to look at. `requests` shows it (B63).
  const opened = raised && !isSpot(raised) ? raised : undefined;
  const last = changed.history.at(-1)?.work;
  const about =
    requestId && last?.type === "requirement"
      ? requirements(changed).get(last.requirement.id)
      : undefined;
  return {
    ...(result as object),
    project: {
      id: changed.id,
      title: changed.title,
      key: changed.key,
      revision: changed.revision,
    },
    ...(item && itemId
      ? {
          item: {
            id: itemId,
            key: keyOf(changed, itemId),
            title: item.title,
            ...stageSaid(item),
            ...(item.kind === "Epic" ? { lane: item.lane } : {}),
            ...citedKeys(changed, item),
          },
        }
      : {}),
    // An agent only proposes, so what it touched waits for the owner.
    ...(about ? { requirement: proposedReply(changed, about) } : {}),
    ...(opened ? { request: requestRef(opened) } : {}),
    // Closed by this agent, not checked by the owner. That its own check counts it is told too.
    ...(last && "unchecked" in last && last.unchecked ? { unchecked: true, says: closedSays } : {}),
    ...(criteria && !opened ? { criteriaNote: refusalWords.criteriaNowhere } : {}),
    ...more?.(changed),
  };
}
type Invoke = (ctx: Caller, method: Method, ...args: unknown[]) => unknown;
type Approval = Extract<Access, { type: "grant" | "session" }>;
/** A remembered app's lasting identity and grant (ADR 0038), and when the owner gave it. */
export type Kept = { id: string; secret: string; grantFile: string; created?: number };
const cover = z.strictObject({ projectId: z.string().min(1), key: coverKey });
const empty = z.undefined();
export const inputs = {
  preferences: preferences.optional(),
  save: change,
  cover,
  planning: empty,
  plan: planningCommand,
  work: workCommand,
  discover: discovery,
  destinations: moveCommand,
  manageLocation: locationAction,
  checkLocations: z.string().min(1),
  shortcut,
  backup: empty,
} satisfies Record<Method, z.ZodType>;

/** Desktop methods that change nothing and spend nothing; answered while paused. */
const desktopReads = new Set<Method>(["planning", "cover", "checkLocations"]);

/**
 * How many calls of one access may be open for another one that can take minutes to be taken. The
 * channel holds 16 connections, and the rest stays free for reads and issues, whatever waits.
 */
const longMost = 12;
/** Said with what is wrong in the input of a desktop method. */
const lookUp = "schema gives all that this method takes.";

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined;
}
function outcome(value: unknown) {
  const status = field(value, "status");
  if (
    value === null ||
    value === false ||
    field(value, "ok") === false ||
    field(value, "kind") === "error" ||
    status === "invalid" ||
    status === "unavailable" ||
    status === "cancelled"
  ) {
    return field(value, "reason") ?? status ?? "unavailable";
  }
}
/** How many of the owner's last levels for all projects Hub keeps, for whoever waits. */
const levelsMost = 10;
/** How many sessions Hub keeps for a grant. Two would do to tell that one isn't an entry's author. */
const heardMost = 20;
/** Hub looks at the clock each minute, so after a gap this long the computer slept (B163). */
const sleptMs = 10 * 60_000;

export { thereMs };
export class Sessions {
  private active = new Map<string, { info: SessionInfo; close: () => void }>();
  private running = new Map<Activity, string>();
  private recent: Activity[] = [];
  /** The project a request named, and with it the request is off the page while that is out of Hub (B145). */
  private about = new WeakMap<Activity, string>();
  private changes = 0;
  private changedIn = new Map<string, number>();
  private paused = false;
  private lastPause?: AgentPause;
  constructor(
    private db: Owner &
      Catalog & {
        /** Whether the owner took a project out of Hub (B145). */
        isRemoved?(id: string): boolean;
        /** Ends what agents keep their work for while they wait, by who holds it (B182). */
        endWaits?(whose: (client: string) => boolean): void;
      },
    private invoke: Invoke,
    private now = Date.now,
    private cleanup?: (id: string) => void,
    readonly gate = new Gate(now),
    /** Finds the pictures agents name (B61). Without one, images are refused. */
    private pictures?: PictureSource,
    /** Keeps the runs that are reported (B116). Without one, a report is refused. */
    private workflow?: Pick<
      WorkflowStore,
      | "report"
      | "runs"
      | "settings"
      | "crew"
      | "tell"
      | "heardAt"
      | "keepHeard"
      | "saidBack"
      | "keepSaidBack"
    >,
    /** Whether a link in a chat opens here now (B128). Agents hear it with `standard`. */
    private links?: () => boolean,
    /** Brings agents the owner's rules (B156). Without it there are none. */
    private rules?: AgentRules,
    /** Reads whether finished work is merged (B164). Without it an agent hears that Hub can't. */
    private commits?: Pick<CommitsSource, "list">,
    /** The program that runs the client, for the command that waits (B180). */
    private client?: { runtime: string; script: string },
  ) {}
  status(): AccessState {
    for (const { info } of this.active.values())
      if (info.scope && (this.now() >= info.scope.expires || this.left(info))) this.close(info.id);
    return {
      grants: this.infos(),
      events: [...this.running.keys(), ...this.recent].filter((event) => {
        const projectId = this.about.get(event);
        return projectId === undefined || !this.db.isRemoved?.(projectId);
      }),
      changes: this.changes,
      changedIn: Object.fromEntries(this.changedIn),
      paused: this.paused,
      ...(this.lastPause ? { pause: this.lastPause } : {}),
      ...(this.paused ? {} : { upSince: this.upSince() }),
      ...(this.workflow
        ? {
            runs: this.workflow.runs(),
            workflow: this.workflow.settings(),
            crew: this.workflow.crew(),
          }
        : {}),
    };
  }
  /** Access to one project that is out of Hub by now, also when another Hub took it out (B145). */
  private left({ scope }: SessionInfo) {
    return !!scope && !!this.db.isRemoved?.(scope.projectId);
  }
  /**
   * The owner takes a project out of Hub (B145): access to it alone ends, and so does what agents
   * have asked the owner about it. Putting it back gives nobody access again.
   */
  leave(projectId: string) {
    for (const { info } of this.active.values())
      if (info.scope?.projectId === projectId) this.close(info.id);
    this.gate.leave(projectId, (client) => this.active.has(client));
  }
  /** An agent changed something, in that project as far as it names one. */
  private changed(project: unknown) {
    this.changedIn.set(typeof project === "string" ? project : "", ++this.changes);
  }
  /** Whether any agent with full access is connected, so that finished work can wait for one (B63). */
  coordinator() {
    return [...this.active.values()].some(({ info }) => !info.scope);
  }
  /**
   * Who with access Hub has heard from lately, for what waits to be sorted (B129) or checked (B138).
   * A remembered app is open from the start, and counts by when Hub heard from it last, also before
   * that start (B89).
   */
  there() {
    return thereIn(this.infos());
  }
  /**
   * When Hub last heard from each session of a grant, and under "" a call that named none, or the
   * last one before Hub started, of which it keeps no session.
   */
  private lastHeard = new WeakMap<SessionInfo, Map<string, number>>();
  /** When that was last written down for a remembered app, by its ID. */
  private noted = new Map<string, number>();
  /** What the clock said when Hub last looked. */
  private latest = 0;
  /** Since when agents could work, but for a pause: Hub started, the computer woke, or a pause ended. */
  private free = 0;
  /**
   * What it says now. Once it was set back, everything Hub heard goes back with it. So nobody was
   * heard from in the future, or counts as there for longer. When it is set forward that looks like a
   * computer that slept, and the hours count.
   */
  private clock() {
    const at = this.now();
    const back = this.latest - at;
    if (Math.abs(back) > sleptMs) this.free = at;
    this.latest = at;
    if (back > 0)
      for (const { info } of this.active.values()) {
        info.started -= back;
        const times = this.lastHeard.get(info);
        for (const [session, was] of times ?? []) times?.set(session, was - back);
      }
    return at;
  }
  /** Looks at the clock, which `main` has it do each minute, and at which access is over by then. */
  tick() {
    this.clock();
    for (const { info } of this.active.values())
      if (info.scope && this.now() >= info.scope.expires) this.close(info.id);
  }
  /**
   * An agent that said it waits keeps its work for up to four hours, but not once it is paused or its
   * access is gone, also from before Hub started. Then its claim lasts as long as any other (B182).
   */
  endWaits() {
    try {
      this.db.endWaits?.(
        (client) => this.paused || !this.active.has(client.split("/")[0] ?? client),
      );
    } catch {
      // Agents are paused, and access is taken away, all the same. The claims run out by themselves.
    }
  }
  /**
   * Since when agents could work: without a break Hub ran, the computer was awake and they weren't
   * paused (B163). It isn't kept, so half an hour in which nobody works counts from Hub's start.
   */
  upSince() {
    this.clock();
    return this.paused ? Number.POSITIVE_INFINITY : this.free;
  }
  /** What the owner's level for all projects was, and since when, as calls came in (B180). */
  private levels: { at: number; review: ReviewSetting | undefined }[] = [];
  private noteLevel(at: number) {
    const { review } = this.db.preferences();
    const last = this.levels.at(-1);
    const same = (key: keyof ReviewSetting) => last?.review?.[key] === review?.[key];
    if (last && same("level") && same("coordinator")) return;
    this.levels = [...this.levels.slice(1 - levelsMost), { at, review }];
  }
  /** As it was at a time, or the first that Hub knows of since it started. */
  private reviewAt(at: number) {
    return (this.levels.filter((one) => one.at <= at).at(-1) ?? this.levels[0])?.review;
  }
  /** Hub's window waits while a project is searched, so nobody may keep Hub at that (B162). */
  private searches = new HowOften(searchesMost);
  /** Notes that a grant was used, and by which session. Only once the call was let through. */
  private hear(info: SessionInfo, session = "") {
    const at = this.clock();
    this.noteLevel(at);
    const times = this.lastHeard.get(info) ?? new Map<string, number>();
    times.delete(session);
    times.set(session, at);
    const named = [...times.keys()].filter(Boolean);
    for (const old of named.slice(0, -heardMost)) times.delete(old);
    this.lastHeard.set(info, times);
    // Most calls only read, so this reaches the disk once in a few minutes, and when Hub closes.
    const noted = this.noted.get(info.id);
    if (noted === undefined || Math.abs(at - noted) >= heardEvery) this.note([info]);
  }
  /** Writes down when Hub last heard from remembered apps, by the ID of the access alone (B89). */
  private note(infos: SessionInfo[]) {
    const times: Record<string, number> = {};
    for (const info of infos) {
      const last = this.lastOf(info);
      // The access of any other ends with Hub.
      if (info.grantFile === undefined || last === undefined) continue;
      times[info.id] = last;
      this.noted.set(info.id, this.latest);
    }
    try {
      if (Object.keys(times).length) this.workflow?.keepHeard(times);
    } catch {
      // The agent is answered all the same. After the next start it counts as silent for longer.
    }
  }
  private lastOf(info: SessionInfo) {
    const times = this.lastHeard.get(info);
    return times?.size ? Math.max(...times.values()) : undefined;
  }
  /** The open grants, each with the sessions that said something in the last hours. */
  private infos() {
    const now = this.clock();
    return Array.from(this.active.values(), ({ info }) => {
      const lately = [...(this.lastHeard.get(info) ?? [])]
        .filter(([, at]) => now - at < thereMs)
        .map(([session]) => session);
      if (lately.length) info.heard = lately.filter(Boolean);
      else delete info.heard;
      const last = this.lastOf(info);
      if (last !== undefined) info.last = last;
      return info;
    });
  }
  /**
   * Pause or resume every agent (ADR 0033). Reads stay answered; writes and
   * gated requests fail with `paused`, and held requests end now. Leases keep
   * their expiry. Pause lives in memory and ends when Hub exits. When it was is
   * for display: a claim that runs out in it makes nobody silent (`crew`). One
   * that begins while the last still counts there goes on with it.
   */
  pause(on: boolean) {
    const at = this.now();
    const had = this.lastPause;
    if (on && !this.paused)
      this.lastPause = { from: had?.to && at - had.to < leaseMs ? had.from : at };
    else if (!on && this.paused && had) this.lastPause = { ...had, to: at };
    if (!on && this.paused) this.free = at;
    this.paused = on;
    if (on) this.gate.close(undefined, "paused");
    if (on) this.endWaits();
  }
  /**
   * Whether an agent of this name has an open grant that can read a project's
   * feed (PH-8), or its discussions, which any grant for it can (PH-15).
   */
  private reaches(name: string, projectId: string, discussions = false) {
    return [...this.active.values()].some(
      ({ info: { name: held, scope } }) =>
        (held === name || (discussions && fold(held) === fold(name))) &&
        (!scope ||
          (scope.projectId === projectId &&
            (discussions || scope.write) &&
            scope.expires > this.now())),
    );
  }
  close(id?: string) {
    // Hub closes, or the owner takes the access from all, and then forgets these again.
    if (id === undefined) this.note([...this.active.values()].map(({ info }) => info));
    for (const [key, channel] of this.active) {
      if (id && key !== id) continue;
      this.active.delete(key);
      for (const holder of this.asked) if (holder.split("/")[0] === key) this.asked.delete(holder);
      channel.close();
      this.rules?.forget(key);
      // A revoked or expired grant ends its held requests.
      this.gate.close(key);
      this.cleanup?.(key);
      for (const [event, agent] of this.running) if (agent === key) event.status = "Revoked";
    }
    // Without an ID Hub closes, and remembered agents come back.
    if (id !== undefined) this.endWaits();
  }
  /**
   * Open a grant's channel. A remembered app (ADR 0038) brings its own ID and
   * secret, so its leases, its client's setup and when Hub last heard from it carry across restarts.
   */
  async open(request: Approval, kept?: Kept) {
    if (kept && request.type !== "session") throw Error("Only full access is remembered");
    const id = kept?.id ?? randomUUID();
    const started = this.clock();
    const before = kept && this.workflow?.heardAt(kept.id);
    const info: SessionInfo = {
      id,
      name: request.name,
      started,
      ...(kept ? { grantFile: kept.grantFile } : {}),
      scope:
        request.type === "grant"
          ? { projectId: request.projectId, write: request.write, expires: started + 3600000 }
          : undefined,
    };
    if (this.active.has(id)) throw Error("Already open");
    const channel = await listen(
      (input, authorize) => this.route(info, input, authorize),
      info.scope?.expires,
      this.now,
      kept?.secret,
    );
    if (before !== undefined) this.lastHeard.set(info, new Map([["", before]]));
    if (kept?.created !== undefined) this.given.set(info, kept.created);
    this.active.set(id, { info, close: channel.close });
    return { id, secret: channel.secret };
  }
  /**
   * Answer a request, then tell a connector what it cannot know by itself: that
   * it is older than this app, or that its claim named no session (B71).
   */
  private async route(info: SessionInfo, input: unknown, authorize: () => void) {
    if (field(input, "operation") === "wait") return this.waits(info, input, authorize);
    const parsed = agentEnvelope.safeParse(input);
    // Not a call of the agent's but of its connector, so nobody was heard from (B156).
    if (parsed.success && parsed.data.operation === "rules" && !this.left(info)) {
      const start = this.rules?.connect(info, parsed.data.payload);
      if (start) {
        authorize();
        return start;
      }
    }
    const reply: Record<string, unknown> = await this.answer(info, input, authorize);
    if (!parsed.success) return reply;
    const { client, session, operation } = parsed.data;
    return {
      ...reply,
      ...this.rules?.with(info, parsed.data, reply),
      ...(operation === "claim" && reply.ok && !session ? { noSession: true } : {}),
      ...(!client || (client.tools < toolsLevel && !isCommand(client))
        ? { outdated: true, hub: release, connector: client?.version ?? null }
        : {}),
    };
  }
  /**
   * Answers the command an agent waits with: what is new for it since the place it read to (B180,
   * ADR 0087). It comes every 20 seconds from each one that waits, so it isn't in the activity list.
   * The agent counts as there meanwhile, since news wakes it. In a pause nothing is news.
   */
  private waits(info: SessionInfo, input: unknown, authorize: () => void): WaitReply {
    if (this.left(info)) this.close(info.id);
    authorize();
    const parsed = waitCall.safeParse(input);
    if (!parsed.success)
      return { ok: false, reason: "invalid", why: wrongInput(parsed.error, input) };
    const { data } = parsed;
    const { requestId, session, payload } = data;
    const projectId = info.scope?.projectId ?? payload.projectId ?? "";
    if (info.scope && payload.projectId !== undefined && payload.projectId !== projectId)
      return { ok: false, reason: "forbidden", why: refusalWords.otherProject, requestId };
    this.hear(info, session);
    if (this.paused) return { ok: true, requestId, paused: true };
    const grant = {
      client: session ? `${info.id}/${session}` : info.id,
      projectId,
      write: info.scope?.write ?? true,
      name: info.name,
      full: !info.scope,
    };
    const db: Owner = Object.create(this.db, {
      upSince: { value: () => this.upSince() },
      reviewAt: { value: (at: number) => this.reviewAt(at) },
    });
    const reach: Reach = (name, id, discussions) => this.reaches(name, id, discussions);
    try {
      return waitReply(db, grant, data, reach);
    } catch {
      return { ok: false, reason: "failed", why: refusalWords.failed, requestId };
    }
  }
  /** The page about waiting, with the command for whoever asks. */
  private waitingPage(info: SessionInfo, session: string | undefined, project: string) {
    if (!this.client) return waitingGuide();
    const { grantFile } = info;
    const about = { ...this.client, grantFile, project: project || undefined };
    return waitingGuide({
      command: waitCommand({ ...about, session }),
      ...{ end: endCommand(about), file: !!grantFile },
    });
  }
  /** When the owner gave a remembered access, which is before Hub opened it now. */
  private given = new WeakMap<SessionInfo, number>();
  /**
   * What the sessions of an access were told of answers the owner took back, also before a restart
   * (B166). Null for the runner and for the command that ends a wait: what a program is told under
   * an agent's session wasn't given to that agent, which would miss it otherwise (B156, B186).
   */
  private heardBack(
    info: SessionInfo,
    client: Parameters<typeof isRunner>[0],
  ): HeardBack | null | undefined {
    if (isRunner(client) || isCommand(client)) return null;
    const { workflow } = this;
    if (!workflow) return undefined;
    return {
      since: this.given.get(info) ?? info.started,
      said: () => workflow.saidBack(info.id),
      // The access of any other ends with Hub, so nothing of it is written down.
      keep: (all) => workflow.keepSaidBack(info.id, all, info.grantFile !== undefined),
    };
  }
  /** The sessions that were asked who they are, so that each hears it once. */
  private asked = new Set<string>();
  /**
   * Asks an agent once in a session to say which model it is (B130). Nothing depends on the
   * answer. A connector from before tools level 24 can't give one, and nor can a reading grant.
   */
  private introduce(info: SessionInfo, session: string | undefined, level = 0) {
    const holder = session ? `${info.id}/${session}` : info.id;
    if (!this.workflow || level < 24 || info.scope?.write === false || this.asked.has(holder))
      return {};
    this.asked.add(holder);
    return saidBy(this.workflow.crew(), info.name, session).model ? {} : { me: askWho };
  }
  private async answer(info: SessionInfo, input: unknown, authorize: () => void) {
    const parsed = agentEnvelope.safeParse(input);
    const event: Activity = {
      id: randomUUID(),
      name: info.name,
      started: this.now(),
      status: "Running",
      action: parsed.success ? parsed.data.operation : "Invalid request",
    };
    this.running.set(event, info.id);
    // The issue tools and the work method give their own plain reasons. Any other
    // reason stands alone: a provider's `limited` is not Hub's (B60).
    const fail = (reason: unknown, extra: Record<string, unknown> = {}) => {
      event.status =
        reason === "cancelled"
          ? "Cancelled"
          : reason === "forbidden" || reason === "denied"
            ? "Denied"
            : reason === "expired"
              ? "Expired"
              : reason === "paused"
                ? "Paused"
                : "Failed";
      return { ok: false, reason, ...extra };
    };
    const paused = () => fail("paused", { why: refusalWords.paused });
    const missing = () => fail("unavailable", { why: refusalWords.unavailable });
    const failed = () => fail("unavailable", { why: refusalWords.failed });
    const names = (p: unknown) => {
      const [id, title] = [field(p, "id"), field(p, "title")];
      if (typeof id !== "string" || typeof title !== "string") return;
      event.project = title;
      this.about.set(event, id);
    };
    const project = (id: unknown) => {
      if (typeof id === "string") names(this.db.get(id));
    };
    try {
      if (this.left(info)) this.close(info.id);
      authorize();
      if (!parsed.success) return fail("invalid", { why: wrongInput(parsed.error, input) });
      const { session, client, ...request } = parsed.data;
      const { operation, payload, requestId } = request;
      // Sessions on one grant hold their own claims; the grant still authorizes (ADR 0043).
      const holder = session ? `${info.id}/${session}` : info.id;
      // A program that says when a test run is over runs on without its agent (B186).
      const command = operation === "endWait" && isCommand(client);
      if (!command) this.hear(info, session);
      const heard = this.heardBack(info, client);
      if (Object.hasOwn(operations, operation)) {
        const { projectId: target, ...args } = payload;
        if (info.scope && target !== undefined && target !== info.scope.projectId)
          return fail("forbidden", { why: refusalWords.otherProject });
        // An owner session may name an item or a requirement by key alone; its prefix
        // selects the project. A topic on an issue names that (B150), and a list may an epic.
        const named =
          operation === "propose"
            ? args.of
            : operation === "discuss"
              ? field(args.action, "item")
              : operation === "list"
                ? args.epic
                : operation === "search"
                  ? args.words
                  : args.id;
        const prefix = typeof named === "string" ? prefixIn(named) : undefined;
        const projectId =
          info.scope?.projectId ?? target ?? (prefix && this.db.keyOwner?.(prefix)) ?? "";
        if (
          typeof projectId !== "string" ||
          (!projectId && operation !== "standard" && operation !== "queue" && operation !== "next")
        )
          return fail("invalid", { why: refusalWords.whichProject });
        if (this.paused && !reads.has(operation)) return paused();
        if (operation === "search") {
          const wait = this.searches.wait(info, session ?? "", this.now());
          if (wait) return fail("limited", { why: searchWords.often(wait) });
        }
        project(projectId);
        const grant = {
          client: holder,
          projectId,
          write: info.scope?.write ?? true,
          name: info.name,
          full: !info.scope,
          // One from before it said so is older still.
          tools: client?.tools ?? 0,
          ...(command ? { command: true as const } : {}),
          ...(info.scope ? { ends: info.scope.expires } : {}),
        };
        const issued = { ...request, payload: args };
        const reach: Reach = (name, id, discussions) => this.reaches(name, id, discussions);
        // Nor does the runner's look take a message for given (B150).
        const db: Owner = Object.create(this.db, {
          upSince: { value: () => this.upSince() },
          heardBack: { value: heard },
          ...(isRunner(client) ? { receive: { value: undefined } } : {}),
        });
        const listed = operation === "list" ? operations.list.safeParse(args).data : undefined;
        const send = (found?: Pictures, unmerged?: CommitsResult | "failed") => {
          const reply = dispatch(db, grant, issued, found, reach, unmerged);
          if (!reply.ok) fail(field(reply, "reason"));
          else if (!reads.has(operation)) this.changed(projectId);
          const guide = operation === "standard" && !("topic" in args);
          if (guide && reply.ok && this.links?.() === false)
            Object.assign(reply, { standard: guideWithoutLinks });
          if (operation === "standard" && args.topic === "waiting" && reply.ok)
            Object.assign(reply, { standard: this.waitingPage(info, session, projectId) });
          const first = operation === "standard" || operation === "queue";
          // What the runner asks under an agent's session isn't the agent's (B156).
          if (first && reply.ok && !isRunner(client))
            Object.assign(reply, this.introduce(info, session, client?.tools));
          // Whoever takes the next item has to know that none may be taken now (B114).
          const starts = operation === "next" || listed?.ready;
          return starts && reply.ok ? { ...reply, paused: this.paused } : reply;
        };
        if (this.commits && listed?.unmerged && this.db.get(projectId)) {
          // Only of the project this grant reads. Reading takes a moment, and the owner may revoke
          // it meanwhile, or take the project out of Hub (B164).
          const found = await this.commits.list(projectId).catch(() => "failed" as const);
          authorize();
          return send(undefined, found);
        }
        const wanted = this.pictures && picturesFor(this.db, grant, issued);
        if (!this.pictures || !wanted) return send();
        // Hub waits for its turn and reads the disk first, and the owner may revoke or pause the
        // agent meanwhile. The desk asks for the grant when the turn comes and before it gives a
        // path, and both are asked again here before anything is written (B61).
        if (wanted === "folder") return send(await this.pictures.place(projectId, authorize));
        return await this.pictures.naming(wanted, authorize, (found) => {
          authorize();
          return this.paused ? paused() : send(found);
        });
      }
      if (operation === "me") {
        // It changes no project either, and every grant that may write can say it (B130).
        const found = tools.me.safeParse(payload);
        if (!found.success)
          return fail("invalid", { why: hiddenIn(found.error) ?? refusalWords.me });
        const { projectId = info.scope?.projectId, ...said } = found.data;
        if (info.scope && projectId !== info.scope.projectId)
          return fail("forbidden", { why: refusalWords.otherProject });
        if (info.scope && !info.scope.write)
          return fail("forbidden", { why: refusalWords.readOnly });
        const p = projectId === undefined ? undefined : this.db.get(projectId);
        if (projectId !== undefined && !p) return missing();
        if (!this.workflow) return failed();
        names(p);
        const who = { by: info.name, ...(session ? { session } : {}) };
        if (said.model !== undefined || said.coordinator !== undefined)
          this.workflow.tell(who, said);
        const { by: _by, ...words } = saidBy(this.workflow.crew(), info.name, session);
        const seen = {
          ...{ told: this.workflow.crew(), runs: this.workflow.runs(), now: this.now() },
          pause: this.lastPause,
        };
        return {
          ok: true,
          requestId,
          you: { name: info.name, ...(session ? { session } : {}), ...words },
          ...(p ? { agents: crewIn(p, seen) } : {}),
        };
      }
      if (operation === "rules" || operation === "suggest") {
        // Every access reads the owner's rules, also in a pause. Only the owner changes them (B156).
        if (!this.rules) return failed();
        if (operation === "suggest" && this.paused) return paused();
        project(info.scope?.projectId ?? payload.projectId);
        const { ok, reason, ...said } = this.rules[operation === "rules" ? "read" : "suggest"](
          info,
          parsed.data,
        );
        return ok ? { ok: true, requestId, ...said } : fail(reason, said);
      }
      if (info.scope)
        return fail("forbidden", {
          why: operation === "projects" ? refusalWords.oneProject : refusalWords.fullAccess,
        });
      const taken = tools[operation].safeParse(payload);
      if (!taken.success) {
        const takes = Object.keys(tools[operation].shape);
        return fail("invalid", { why: wrongInput(taken.error, payload, takes) });
      }
      if (operation === "run") {
        // It changes no project, so it is taken in a pause too: that a run stopped is news (B116).
        const report = tools.run.parse(payload);
        const p = this.db.get(report.projectId);
        if (!p) return missing();
        if (!this.workflow) return failed();
        names(p);
        if (report.item && !workspace(p).items.has(report.item))
          return fail("invalid", {
            why: "There is no such item in this project. item takes its ID.",
          });
        return this.workflow.report(report, info.name)
          ? { ok: true, requestId, paused: this.paused }
          : fail("forbidden", { why: "That run was reported by another agent." });
      }
      if (operation === "projects") {
        const { offset = 0 } = tools.projects.parse(payload);
        const rows = list(this.db).projects;
        const projects = rows
          .slice(offset, offset + 50)
          .map(({ id, title, revision, status, priority }) => ({
            id,
            title,
            revision,
            status,
            priority,
          }));
        return {
          ok: true,
          requestId,
          projects,
          next: offset + 50 < rows.length ? offset + 50 : null,
        };
      }
      if (operation === "project") {
        const { projectId, since, revision } = tools.project.parse(payload);
        const p = this.db.get(projectId);
        if (!p) return missing();
        names(p);
        const hears = takenBackIn(hearsBack(holder, p, requestId, heard));
        const head = { ok: true, requestId, id: p.id, title: p.title, revision: p.revision };
        if (revision !== undefined) {
          const change = changeAt(p, revision, this.db.notes);
          return change
            ? { ...head, change, ...hears }
            : fail("unavailable", { why: "The project has no change with that revision." });
        }
        // One from before can read whole only what `inspect` gives (B171).
        const whole = (client?.tools ?? 0) >= wholeLevel;
        if (since !== undefined)
          return { ...head, ...historySince(p, since, this.db.notes, 50, whole), ...hears };
        const project = shortHistory(p, (inspected) => !inspected && !whole);
        return { ok: true, requestId, project, ...hears };
      }
      if (operation === "schema") {
        const { method } = tools.schema.parse(payload);
        const schema = inputs[method];
        return {
          ok: true,
          requestId,
          schema:
            schema === empty
              ? null
              : z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }),
          optional: schema.isOptional(),
        };
      }
      if (operation !== "desktop") return fail("forbidden", { why: refusalWords.fullAccess });
      const { method, input: value, jpeg } = tools.desktop.parse(payload);
      if (jpeg !== undefined && method !== "save")
        return fail("invalid", { why: "Only save takes a jpeg." });
      // Images go through review and decide, where Hub reads and checks them (B61).
      if (method === "work" && namesImages(value))
        return fail("invalid", { why: refusalWords.imagesInWork });
      const { data, error } = inputs[method].safeParse(value);
      // Hub says it itself, of the command that ends a wait (B186).
      if (method === "work" && field(field(data, "action"), "command") !== undefined)
        return fail("invalid", { why: refusalWords.notCommand });
      if (error) {
        const why = hiddenIn(error) ?? (method === "work" ? keyForId(value, error) : undefined);
        return fail("invalid", { why: why ?? `${wrongInput(error, value)} ${lookUp}` });
      }
      const action = field(data, "action");
      const verb =
        typeof action === "string" ? action : (field(action, "type") ?? field(data, "type"));
      event.action = typeof verb === "string" ? [method, verb].join(" · ") : method;
      project(
        method === "checkLocations" ? data : field(data, method === "save" ? "id" : "projectId"),
      );
      if (
        this.paused &&
        !desktopReads.has(method) &&
        !(method === "preferences" && value === undefined)
      )
        return paused();
      // This one is among them.
      const open = [...this.running.values()].filter((id) => id === info.id).length;
      if (longMethods.has(method) && open > longMost) return fail("busy", { why: manyWait });
      const args = () => {
        if (method === "save") return [value, jpeg];
        if (method === "cover") {
          const { projectId, key } = cover.parse(value);
          return [projectId, key];
        }
        return inputs[method] === empty ? [] : [value];
      };
      const target =
        method === "checkLocations" ? data : field(data, method === "save" ? "id" : "projectId");
      const caller: Caller = {
        client: info.id,
        holder,
        name: info.name,
        authorize,
        paused: () => this.paused,
        action: event.action,
        project: {
          id: typeof target === "string" ? target : null,
          title: event.project ?? null,
        },
      };
      const result = await this.invoke(caller, method, ...args());
      if (caller.held) {
        const { decision, comment } = caller.held;
        if (decision === "paused") return paused();
        return fail(decision, {
          ...(comment ? { comment } : {}),
          ...(decision === "expired" ? { why: refusalWords.unconfirmed } : {}),
        });
      }
      authorize();
      const reason = outcome(result);
      // A refused work write says why in plain words (B60).
      const why = field(result, "why") ?? (reason === "unavailable" && refusalWords.failed);
      const written = method === "work" ? workCommand.parse(data) : undefined;
      const about = written && this.db.get(written.projectId);
      const hears =
        written && about ? takenBackIn(hearsBack(holder, about, written.requestId, heard)) : {};
      if (reason) return fail(reason, { ...(typeof why === "string" ? { why } : {}), ...hears });
      names(field(result, "project"));
      if (
        !["planning", "cover", "checkLocations", "backup"].includes(method) &&
        !(method === "preferences" && value === undefined)
      )
        this.changed(target ?? field(field(result, "project"), "id"));
      const cmd = written;
      const touched =
        cmd && "id" in cmd.action && typeof cmd.action.id === "string"
          ? cmd.action.id
          : cmd?.action.type === "create"
            ? cmd.requestId
            : undefined;
      const criteria = cmd?.action.type === "review" && !!cmd.action.verify?.criteria?.length;
      // The same words as from the `triage` tool: whether Hub settled it or kept it as advice.
      const asker = { agent: info.name, client: holder, full: true };
      const more = (changed: Project) => {
        const standard = { review: this.db.preferences().review, now: Date.now() };
        const type = cmd?.action.type;
        if (type === "triage") return triageReply(changed, asker, standard);
        // Closing an issue answers nothing that was asked there (B150).
        if (type === "close" && touched) {
          const as = { kind: "Agent" as const, name: info.name, grant: info.id, client: holder };
          const place = () => ({ key: changed.key ?? null, title: changed.title });
          // It is closed by now, so the reply says so also when Hub can't read this.
          try {
            const threads = readable(ownOnly(this.db), changed.id, info.name);
            return openQuestionsOn(changed, threads, touched, as, place);
          } catch {
            return { talkFailed: refusalWords.noTalk };
          }
        }
        if (type !== "create" && type !== "claim" && type !== "edit") return undefined;
        const { items } = workspace(changed);
        const item = touched ? items.get(touched) : undefined;
        const now = { standard, there: withAsker(this.there(), asker) };
        const says = item && whoChecks(changed, item, items, now, asker);
        return says ? { whoChecks: says } : undefined;
      };
      const reply = compact(result, touched, cmd?.requestId, criteria, more);
      return { ok: true, requestId, result: reply, ...hears };
    } catch (e) {
      if (!(e instanceof z.ZodError)) return failed();
      const why = hiddenIn(e);
      return fail("invalid", why ? { why } : {});
    } finally {
      if (!this.active.has(info.id)) event.status = "Revoked";
      if (event.status === "Running") event.status = "Completed";
      this.running.delete(event);
      this.recent.unshift(event);
      this.recent.length = Math.min(100, this.recent.length);
    }
  }
}
