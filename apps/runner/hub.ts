import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Project } from "../../packages/contracts";
import { runnerClient, type tools } from "../../packages/contracts/clients";
import { modelMost } from "../../packages/contracts/crew";
import type { RunReport } from "../../packages/contracts/runs";
import type { Item } from "../../packages/contracts/work";
import { shutAt } from "../../packages/core/fromCloud";
import { workspace } from "../../packages/core/work";
import { callOwner } from "../../packages/platform/channel";

/**
 * What the runner asks of Hub (B122). Every reply is read through a list of the few fields the
 * runner needs, so a title, a description or a note never gets past this file (rule 9).
 */
export type Who = { grantFile: string; session?: string };
type Operation = keyof typeof tools;
type Refused = { ok: false; reason: string; revision?: number };
type Reply = ({ ok: true } & Record<string, unknown>) | Refused;
/** One question to Hub under a grant. Tests put a made-up Hub here. */
export interface Hub {
  ask(who: Who, operation: Operation, payload: Record<string, unknown>): Promise<unknown>;
}
/** Hub is closed, or the grant is gone. Then nothing new starts, and what runs goes on. */
export class Unreachable extends Error {}
/** Hub answered, and this grant may not ask that. The owner has to change something. */
export class NotAllowed extends Error {}

/** Longer than Hub ever takes to answer these. A Hub that hangs must not stop the runner's clock. */
const patience = 20_000;

export const realHub: Hub = {
  async ask({ grantFile, session }, operation, payload) {
    let secret: string;
    try {
      // Read for each call, so a grant that was renewed or revoked needs no restart (ADR 0038).
      secret = readFileSync(grantFile, "utf8").slice(0, 200).trim();
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise((done) => {
      timer = setTimeout(() => done({ ok: false, reason: "unavailable" }), patience);
    });
    const asked = callOwner(secret, {
      schemaVersion: 1,
      requestId: randomUUID(),
      operation,
      payload,
      ...(session ? { session } : {}),
      client: runnerClient,
    });
    try {
      return await Promise.race([asked, late]);
    } finally {
      clearTimeout(timer);
    }
  },
};

const some = z.unknown().transform((v) => v !== undefined && v !== null);
const count = z
  .unknown()
  .array()
  .optional()
  .transform((v) => v?.length ?? 0);
/** What an item waits for since someone let go of it, and whether that is over (B182). */
const wakes = z
  .object({ from: z.string().optional(), until: z.string().optional(), over: some.optional() })
  .optional();
const queueRow = z.object({
  projectId: z.string(),
  id: z.string(),
  key: z.string(),
  revision: z.number(),
  stage: z.string(),
  plan: z.string().optional(),
  blocked: z.number().default(0),
  hold: some.optional(),
  timeGate: some.optional(),
  later: some.optional(),
  returned: some.optional(),
  triage: some.optional(),
  wait: wakes,
  answered: z.object({ request: z.string() }).array().optional(),
  review: z
    .object({
      request: z.string().optional(),
      own: z.boolean().optional(),
      wait: z.boolean().optional(),
    })
    .optional(),
  claimedUntil: z.string().nullish(),
  mine: z.boolean().optional(),
});
export type QueueRow = z.infer<typeof queueRow>;
const bar = z.object({ reason: z.string(), by: z.string().array().optional() });
const nextRow = z.object({
  projectId: z.string(),
  id: z.string(),
  key: z.string(),
  revision: z.number(),
  ready: z.boolean(),
  yours: z.boolean().optional(),
  bars: bar.array().optional(),
});
export type NextRow = z.infer<typeof nextRow>;
const nextReply = z.object({
  paused: z.boolean().default(false),
  items: nextRow.array(),
  next: z.number().nullable(),
});
const look = z
  .object({
    revision: z.number(),
    stage: z.string(),
    mine: z.boolean().default(false),
    holder: z.object({ name: z.string().nullish() }).nullish(),
    handedTo: some.optional(),
    hold: some.optional(),
    timeGate: some.optional(),
    later: some.optional(),
    readOnly: some.optional(),
    /** It was handed out in the cloud, whether or not the owner has allowed it here (B106). */
    fromCloud: some.optional(),
    plan: z.string().optional(),
    triage: some.optional(),
    wait: wakes,
    blockedBy: count,
    reservedBy: count,
    returned: z.object({ to: z.object({ worker: z.string().nullish() }) }).optional(),
    requests: z
      .object({
        id: z.string(),
        status: z.string(),
        blocks: z.boolean().optional(),
        by: z.string().optional(),
      })
      .array()
      .default([]),
    activity: z
      .object({ session: z.string().optional(), by: z.string().optional() })
      .array()
      .default([]),
  })
  .transform(({ holder, ...rest }) => ({
    ...rest,
    /** Someone has a live claim, and it isn't the caller. */
    taken: !!holder && !rest.mine,
    holderName: holder?.name ?? undefined,
    /** A question that nobody has answered holds it. */
    asked: !!rest.hold && rest.requests.some((r) => r.blocks && r.status === "open"),
  }));
/** One item as Hub has it now. */
export type Look = z.output<typeof look>;
const feedReply = z.object({
  revision: z.number(),
  events: count,
  discussions: count,
  alerts: z.object({ kind: z.string().optional() }).array().default([]),
});
/** What of a row in the queue says whether whoever asks could sort it. */
const toSort = z.object({
  triage: z.object({ decides: z.string(), own: z.boolean() }).partial().nullish().catch(undefined),
});
const history = z.object({
  revision: z.number(),
  history: z.object({ revision: z.number(), id: z.string().optional() }).array(),
  next: z.number().nullable(),
});
const plain = z.object({
  ok: z.literal(false),
  reason: z.string(),
  revision: z.number().optional(),
});

/** How often a write is tried again when someone else changed the project in between. */
const attempts = 5;
export type Written = {
  /**
   * "gone" when there is nothing left to write to: no such item, or no claim to release. "later"
   * when the project can only be read now, such as while Hub can't reach the owner's server (B106).
   */
  how: "done" | "gone" | "paused" | "later" | "refused";
  /** The project's revision after it, or as it was last seen. */
  revision: number;
};
const bare: ReadonlySet<Operation> = new Set(["project", "run", "desktop"]);
/** Everything the runner says to Hub and asks of it, in its own words. */
export function talk(hub: Hub) {
  /** Runs whose model this Hub wouldn't take, since it is from before tools level 24 (B130). */
  const noModel = new Set<string>();
  /** Asks once. Gives nothing when no answer came, or one that may stand for that. */
  async function once(who: Who, operation: Operation, payload: Record<string, unknown>) {
    let reply: unknown;
    try {
      reply = await hub.ask(who, operation, payload);
    } catch {
      return undefined;
    }
    const no = plain.safeParse(reply);
    if (no.success) {
      // Hub's own "unavailable", for an item that is gone, mostly repeats the request's ID.
      const answered = !!reply && typeof reply === "object" && Object.hasOwn(reply, "requestId");
      return no.data.reason === "unavailable" && !answered ? undefined : no.data;
    }
    if (reply && typeof reply === "object" && Reflect.get(reply, "ok") === true)
      return reply as Extract<Reply, { ok: true }>;
    return undefined;
  }
  async function send(who: Who, operation: Operation, payload: Record<string, unknown>) {
    const reply = await once(who, operation, payload);
    if (reply) return reply;
    // For these, a project that is gone and a Hub that is closed give the same answer. Hub is
    // open when it answers something else, and then the first is asked again, since it may have
    // been opened only just now.
    if (!bare.has(operation) || !(await once(who, "queue", {}))) throw new Unreachable();
    return (await once(who, operation, payload)) ?? { ok: false as const, reason: "unavailable" };
  }
  /** A read that this grant has to be allowed. */
  async function read<T>(schema: z.ZodType<T>, ...asked: Parameters<typeof send>): Promise<T> {
    const reply = await send(...asked);
    if (!reply.ok) throw new NotAllowed(reply.reason);
    const parsed = schema.safeParse(reply);
    if (!parsed.success) throw new NotAllowed("invalid");
    return parsed.data;
  }
  async function inspect(who: Who, projectId: string, id: string): Promise<Look | undefined> {
    const reply = await send(who, "inspect", { projectId, id });
    if (!reply.ok) {
      if (reply.reason === "unavailable") return undefined;
      throw new NotAllowed(reply.reason);
    }
    const parsed = look.safeParse(reply);
    if (!parsed.success) throw new NotAllowed("invalid");
    return parsed.data;
  }
  /** Whether something is so of an item, by the whole project. When that can't be read, it isn't. */
  async function itemSays(
    who: Who,
    projectId: string,
    id: string,
    says: (p: Project, item: Item) => boolean,
  ): Promise<boolean> {
    const reply = await send(who, "project", { projectId });
    if (!reply.ok) {
      if (reply.reason === "unavailable") return false;
      throw new NotAllowed(reply.reason);
    }
    try {
      const p = reply.project as Project;
      const item = workspace(p).items.get(id);
      return !!item && says(p, item);
    } catch {
      return false;
    }
  }
  /** Sends a write with the project's revision, and again when that was no longer right. */
  async function write(
    who: Who,
    projectId: string,
    id: string,
    send_: (revision: number) => ReturnType<typeof send>,
    mine: boolean,
  ): Promise<Written> {
    let revision = 0;
    for (let i = 0; i < attempts; i++) {
      const now = await inspect(who, projectId, id);
      revision = now?.revision ?? revision;
      if (!now || (mine && !now.mine)) return { how: "gone", revision };
      const reply = await send_(revision);
      // A write that Hub takes adds one entry, on exactly the revision that was sent.
      if (reply.ok) return { how: "done", revision: revision + 1 };
      if (reply.reason === "paused") return { how: "paused", revision };
      // It was there a moment ago, so it isn't gone.
      if (reply.reason === "unavailable") return { how: "later", revision };
      if (reply.reason !== "conflict") break;
    }
    return { how: "refused", revision };
  }
  return {
    inspect,
    queue: async (who: Who) =>
      (await read(z.object({ items: queueRow.array() }), who, "queue", {})).items,
    /** What is next, page by page, until `enough` has been read or there is no more. */
    async next(who: Who, enough: (rows: NextRow[]) => boolean) {
      const rows: NextRow[] = [];
      let offset: number | null = 0;
      let paused = false;
      while (offset !== null) {
        const page: z.output<typeof nextReply> = await read(
          nextReply,
          who,
          "next",
          offset ? { offset } : {},
        );
        rows.push(...page.items);
        paused ||= page.paused;
        // A page that leads nowhere further ends it, whatever it says.
        offset = page.next !== null && page.next > offset ? page.next : null;
        if (paused || enough(rows)) break;
      }
      return { rows, paused };
    },
    /** Ends the claim of a run's session with a note. "gone" when it holds none any more. */
    release: (who: Who, projectId: string, id: string, note: string) =>
      write(
        who,
        projectId,
        id,
        (expectedRevision) => send(who, "release", { projectId, id, expectedRevision, note }),
        true,
      ),
    /** Leaves a note on an item, for the owner. */
    comment: (who: Who, projectId: string, id: string, note: string) =>
      write(
        who,
        projectId,
        id,
        (expectedRevision) =>
          send(who, "desktop", {
            method: "work",
            input: {
              projectId,
              requestId: randomUUID(),
              expectedRevision,
              action: { type: "comment", id, note },
            },
          }),
        false,
      ),
    /**
     * Tells Hub how a run stands, and which model its settings name. Gives whether agents are
     * paused, or nothing if it wasn't taken. An older Hub refuses a report with a model in it, and
     * then hears it without.
     */
    async report(
      who: Who,
      report: RunReport,
      model?: string,
    ): Promise<{ paused: boolean } | undefined> {
      const named = model && !noModel.has(report.run) ? { model: model.slice(0, modelMost) } : {};
      let reply = await send(who, "run", { ...report, ...named });
      if (!reply.ok && reply.reason === "invalid" && named.model) {
        noModel.add(report.run);
        reply = await send(who, "run", report);
      }
      return reply.ok ? { paused: reply.paused === true } : undefined;
    },
    /**
     * Whether something in a project waits for the coordinator, and the project's revision: what
     * waits for it by name, and what it could sort of what others reported or suggested (B129).
     */
    async waiting(who: Who, projectId: string) {
      const f = await read(feedReply, who, "feed", { projectId, waiting: true, mine: true });
      // That work can start is the runner's own business. What has stopped starts nobody (B163): what
      // a coordinator could do about that is a reason of its own here, or work that is ready.
      const alerts = f.alerts.filter(({ kind }) => kind !== "ready" && kind !== "stopped").length;
      if (f.events + f.discussions + alerts > 0) return { revision: f.revision, waits: true };
      const rows = z.object({ items: toSort.array() });
      const { items } = await read(rows, who, "queue", { projectId });
      const sorts = items.some(({ triage: t }) => t?.decides === "coordinator" && !t.own);
      return { revision: f.revision, waits: sorts };
    },
    /** What was changed in a project after a revision, by item, and the revision now. */
    async changed(who: Who, projectId: string, since: number) {
      const entries: { revision: number; id?: string }[] = [];
      let after: number | null = since;
      let revision = since;
      while (after !== null) {
        const page: z.output<typeof history> = await read(history, who, "project", {
          projectId,
          since: after,
        });
        entries.push(...page.history);
        revision = page.revision;
        after = page.next !== null && page.next > after ? page.next : null;
      }
      return { entries, revision };
    },
    /**
     * Whether an item is assigned or handed to nobody but `me` (rule 3). `inspect` doesn't say
     * whom an item is assigned to, so this reads the project. When in doubt it is someone else's.
     */
    free: (who: Who, projectId: string, id: string, me: string | undefined) =>
      itemSays(who, projectId, id, (_p, item) => {
        const mine = (w: { kind: string; name: string } | null | undefined) =>
          !w || (w.kind === "Agent" && w.name === me);
        return mine(item.assignee) && mine(item.worker);
      }),
    /**
     * Whether the owner lets agents on this computer take an item that was handed out in the cloud
     * (B106). `inspect` says only where it was handed out. When in doubt they don't.
     */
    openHere: (who: Who, projectId: string, id: string) =>
      itemSays(who, projectId, id, (p, item) => shutAt(p, item) === undefined),
  };
}
export type Talk = ReturnType<typeof talk>;
/** The name under which a run's session did something to an item, if it did. */
export const nameIn = (look: Look | undefined, run: string | undefined) =>
  run ? agentNamed(look?.activity.find((a) => a.session === run)?.by) : undefined;
/** The name in "Name (agent, 1a2b3c4d)", as Hub writes who made an entry. */
export const agentNamed = (by: string | undefined) =>
  /^(.+) \(agent(?:, [^)]*)?\)$/.exec(by ?? "")?.[1];
