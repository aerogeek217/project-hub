import { randomUUID } from "node:crypto";
import { z } from "zod";
import { change, coverKey } from "../../packages/contracts";
import {
  type Access,
  type AccessState,
  type Activity,
  agentEnvelope,
  type Method,
  operations,
  type SessionInfo,
  tools,
} from "../../packages/contracts/clients";
import { discovery } from "../../packages/contracts/discovery";
import { draftRequest } from "../../packages/contracts/inference";
import { launchAction } from "../../packages/contracts/launches";
import { locationAction } from "../../packages/contracts/locations";
import { moveCommand } from "../../packages/contracts/moves";
import { operationRequest } from "../../packages/contracts/operations";
import { planningCommand } from "../../packages/contracts/planning";
import { preferences } from "../../packages/contracts/preferences";
import { shortcut } from "../../packages/contracts/shortcuts";
import { workCommand } from "../../packages/contracts/work";
import { type Catalog, list } from "../../packages/core";
import { dispatch, type Owner } from "../../packages/core/clients";
import { Gate } from "../../packages/core/inbox";
import { parseKey } from "../../packages/core/keys";
import { listen } from "../../packages/platform/channel";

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
  client?: string;
  name?: string;
  /** Set for agent calls, to describe a held request (ADR 0032). */
  action?: string;
  project?: { id: string | null; title: string | null };
  /** Set when a held request ends without approval; the agent gets this reason. */
  held?: { decision: "denied" | "expired"; comment?: string };
};
export type Handler = (caller: Caller, ...args: unknown[]) => unknown;
type Invoke = (ctx: Caller, method: Method, ...args: unknown[]) => unknown;
type Approval = Extract<Access, { type: "grant" | "session" }>;
const cover = z.strictObject({ projectId: z.string().min(1), key: coverKey });
const empty = z.undefined();
export const inputs = {
  preferences: preferences.optional(),
  save: change,
  cover,
  planning: empty,
  plan: planningCommand,
  draft: draftRequest,
  usage: empty,
  work: workCommand,
  operate: operationRequest,
  discover: discovery,
  destinations: moveCommand,
  manageLocation: locationAction,
  checkLocations: z.string().min(1),
  launch: launchAction,
  shortcut,
  backup: empty,
} satisfies Record<Method, z.ZodType>;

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
export class Sessions {
  private active = new Map<string, { info: SessionInfo; close: () => void }>();
  private running = new Map<Activity, string>();
  private recent: Activity[] = [];
  private changes = 0;
  constructor(
    private db: Owner & Catalog,
    private invoke: Invoke,
    private now = Date.now,
    private cleanup?: (id: string) => void,
    readonly gate = new Gate(now),
  ) {}
  status(): AccessState {
    for (const { info } of this.active.values())
      if (info.scope && this.now() >= info.scope.expires) this.close(info.id);
    return {
      grants: Array.from(this.active.values(), (x) => x.info),
      events: [...this.running.keys(), ...this.recent],
      changes: this.changes,
    };
  }
  close(id?: string) {
    for (const [key, channel] of this.active) {
      if (id && key !== id) continue;
      this.active.delete(key);
      channel.close();
      // A revoked or expired grant ends its held requests.
      this.gate.close(key);
      this.cleanup?.(key);
      for (const [event, agent] of this.running) if (agent === key) event.status = "Revoked";
    }
  }
  async open(request: Approval) {
    const id = randomUUID();
    const started = this.now();
    const info: SessionInfo = {
      id,
      name: request.name,
      started,
      scope:
        request.type === "grant"
          ? { projectId: request.projectId, write: request.write, expires: started + 3600000 }
          : undefined,
    };
    const channel = await listen(
      (input, authorize) => this.route(info, input, authorize),
      info.scope?.expires,
      this.now,
    );
    this.active.set(id, { info, close: channel.close });
    return { id, secret: channel.secret };
  }
  private async route(info: SessionInfo, input: unknown, authorize: () => void) {
    const parsed = agentEnvelope.safeParse(input);
    const event: Activity = {
      id: randomUUID(),
      name: info.name,
      started: this.now(),
      status: "Running",
      action: parsed.success ? parsed.data.operation : "Invalid request",
    };
    this.running.set(event, info.id);
    const fail = (reason: unknown, extra: Record<string, unknown> = {}) => {
      event.status =
        reason === "cancelled"
          ? "Cancelled"
          : reason === "forbidden" || reason === "denied"
            ? "Denied"
            : reason === "expired"
              ? "Expired"
              : "Failed";
      return { ok: false, reason, ...extra };
    };
    const project = (id: unknown) => {
      if (typeof id === "string") event.project = this.db.get(id)?.title;
    };
    try {
      authorize();
      if (!parsed.success) return fail("invalid");
      const { operation, payload, requestId } = parsed.data;
      if (Object.hasOwn(operations, operation)) {
        const { projectId: target, ...args } = payload;
        if (info.scope && target !== undefined && target !== info.scope.projectId)
          return fail("forbidden");
        // An owner session may name an item by key alone; its prefix selects the project.
        const key = typeof args.id === "string" ? parseKey(args.id) : null;
        const projectId =
          info.scope?.projectId ?? target ?? (key && this.db.keyOwner?.(key.prefix)) ?? "";
        if (typeof projectId !== "string" || (!projectId && operation !== "standard"))
          return fail("invalid");
        project(projectId);
        const reply = dispatch(
          this.db,
          { client: info.id, projectId, write: info.scope?.write ?? true, name: info.name },
          { ...parsed.data, payload: args },
        );
        if (!reply.ok) fail(field(reply, "reason"));
        else if (!["list", "standard", "inspect"].includes(operation)) this.changes++;
        return reply;
      }
      if (info.scope) return fail("forbidden");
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
        const { projectId } = tools.project.parse(payload);
        const p = this.db.get(projectId);
        if (!p) return fail("unavailable");
        event.project = p.title;
        return { ok: true, requestId, project: p };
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
      if (operation !== "desktop") return fail("forbidden");
      const { method, input: value, jpeg } = tools.desktop.parse(payload);
      if (jpeg !== undefined && method !== "save") return fail("invalid");
      const data = inputs[method].parse(value);
      const action = field(data, "action");
      const verb =
        typeof action === "string" ? action : (field(action, "type") ?? field(data, "type"));
      event.action = typeof verb === "string" ? [method, verb].join(" · ") : method;
      project(
        method === "checkLocations" ? data : field(data, method === "save" ? "id" : "projectId"),
      );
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
        name: info.name,
        authorize,
        action: event.action,
        project: {
          id: typeof target === "string" ? target : null,
          title: event.project ?? null,
        },
      };
      const result = await this.invoke(caller, method, ...args());
      if (caller.held)
        return fail(
          caller.held.decision,
          caller.held.comment ? { comment: caller.held.comment } : {},
        );
      authorize();
      const reason = outcome(result);
      if (reason) return fail(reason);
      const title = field(field(result, "project"), "title");
      if (typeof title === "string") event.project = title;
      if (
        !["planning", "usage", "cover", "checkLocations", "backup", "draft"].includes(method) &&
        !(method === "preferences" && value === undefined)
      )
        this.changes++;
      return { ok: true, requestId, result };
    } catch (e) {
      return fail(e instanceof z.ZodError ? "invalid" : "unavailable");
    } finally {
      if (!this.active.has(info.id)) event.status = "Revoked";
      if (event.status === "Running") event.status = "Completed";
      this.running.delete(event);
      this.recent.unshift(event);
      this.recent.length = Math.min(100, this.recent.length);
    }
  }
}
