import { createHash } from "node:crypto";
import { z } from "zod";
import type { Project } from "../../packages/contracts";
import { agentEnvelope, type Grant, operations, tools } from "../../packages/contracts/clients";
import { type Told, told } from "../../packages/contracts/crew";
import type { Level } from "../../packages/contracts/server";
import { workCommand } from "../../packages/contracts/work";
import {
  dispatch,
  hiddenIn,
  type Owner,
  type Reach,
  refusalWords,
  whyNot,
} from "../../packages/core/clients";
import { cloudGuide, cloudWords, cloudWork } from "../../packages/core/cloud";
import { crewIn, saidBy, toldAlready, withTold } from "../../packages/core/crew";
import { fold } from "../../packages/core/discussions";
import { askWho } from "../../packages/core/guide";
import { hearsBack, takenBackIn } from "../../packages/core/hearsBack";
import { shortHistory } from "../../packages/core/known";
import { noChange, projectRow, projectSaid } from "../../packages/core/projectTool";
import type { There } from "../../packages/core/trail";
import { thereMs } from "../../packages/core/waits";
import { agentWork, workSaid, workWrong } from "../../packages/core/workTool";
import { wrongInput } from "../../packages/core/wrongInput";
import { limits } from "./limits";

/*
 * One call by an agent in the cloud, about one project (B105, ADR 0096): the issue tools through the
 * same rules as on a computer, and what else a computer answers without them. Which of them a key
 * may use at all is in packages/core/cloud.ts, and has been asked before.
 */

/** Another key for the projects of the one that asks, as the store for access knows it. */
export type Colleague = {
  key: string;
  name: string;
  level: Level;
  projects: readonly string[];
  made: number;
  /** When it was last heard from, in milliseconds, to within a minute. */
  last?: number | undefined;
  /** On a computer each session is an agent of its own, and these were heard from lately. */
  sessions?: readonly string[] | undefined;
};
/** Who is there in a project. One that coordinates is, for as long as it said something lately. */
export const thereOf = (crew: readonly Colleague[], project: string, now: number): There =>
  crew
    .filter(({ projects }) => projects.includes(project))
    .map(({ key, name, level, made, last, sessions }) => {
      const writes = level === "work" ? { writes: project } : {};
      if (sessions) {
        if (level !== "coordinate") return { name, limited: true, ...writes };
        const isThere = last !== undefined && now - last < thereMs;
        return isThere ? { name, sessions } : { name, since: last ?? made };
      }
      if (level === "coordinate")
        // Whatever is done with one key is one agent's, so its sessions don't count apart.
        return last !== undefined && now - last < thereMs
          ? { name, sessions: [], key }
          : { name, since: last ?? made, key };
      return { name, limited: true, key, ...writes };
    });
/** Whether somebody with that name could read something there. */
export const reachOf =
  (crew: readonly Colleague[]): Reach =>
  (name, project, discussions) =>
    crew.some(
      (one) =>
        (one.name === name || (discussions && fold(one.name) === fold(name))) &&
        one.projects.includes(project) &&
        (discussions || one.level !== "read"),
    );

/** A call without what only the way in needs: who asks is known from the key. */
export const asked = agentEnvelope.omit({ session: true, client: true });
export type Asked = z.infer<typeof asked>;
type Answer = { ok: boolean } & Record<string, unknown>;

/** The same text for the same call, in whatever order its fields came, without what differs by itself. */
export function digestOf({ operation, payload }: Asked): string {
  const inOrder = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(inOrder);
    if (!value || typeof value !== "object") return value;
    const fields = Object.entries(value).filter(([name]) => name !== "expectedRevision");
    return fields.sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => [name, inOrder(one)]);
  };
  const { requestId: _, ...input } = Object(payload.input) as Record<string, unknown>;
  const same = operation === "desktop" ? { ...payload, input } : payload;
  return createHash("sha256")
    .update(JSON.stringify([operation, inOrder(same)]))
    .digest("base64url");
}
/** The request that a write is stored under, which `desktop` has inside. */
export const requestOf = ({ operation, payload, requestId }: Asked): string => {
  const inside = operation === "desktop" ? Object(payload.input).requestId : undefined;
  return typeof inside === "string" ? inside : requestId;
};
/** The writes that put something beside what is there and change nothing of it. */
const adding = new Set(["ask", "comment", "create", "decide", "idea", "issue", "propose", "task"]);
/**
 * What the same write again means. One that `adds` a note, a question, a report or a message is
 * always the first one once more, since nobody says the same twice in three minutes. One that `sets`
 * something is meant anew once that has changed. The rest does no harm a second time.
 */
export function kindOf({ operation, payload }: Asked): "adds" | "sets" | undefined {
  const given = operation === "desktop" ? Object(payload.input).action : payload.action;
  const { type } = Object(given) as { type?: unknown };
  if (operation === "discuss") return type === "start" || type === "reply" ? "adds" : undefined;
  const [what, input] = operation === "desktop" ? [type, Object(given)] : [operation, payload];
  if (what === "progress") return input.wait === undefined ? "adds" : "sets";
  return adding.has(String(what)) ? "adds" : "sets";
}
/** The same call as another request. */
export const asRequest = (call: Asked, request: string): Asked =>
  call.operation === "desktop"
    ? {
        ...call,
        payload: { ...call.payload, input: { ...Object(call.payload.input), requestId: request } },
      }
    : { ...call, requestId: request };

/** The input of `work`, without what no key can do. */
function workSchema() {
  const schema = z.toJSONSchema(workCommand, { io: "input", unrepresentable: "any" });
  const action = schema.properties?.action;
  if (typeof action !== "object") throw Error("The input of work has another shape");
  const typeOf = (one: z.core.JSONSchema._JSONSchema) => {
    const type = typeof one === "object" ? one.properties?.type : undefined;
    return typeof type === "object" ? type.const : undefined;
  };
  const all = action.oneOf ?? action.anyOf ?? [];
  const kept = all.filter((one) => cloudWork.has(typeOf(one) as never));
  if (kept.length !== cloudWork.size) throw Error("An action of work isn't in its input");
  const { oneOf: _one, anyOf: _any, ...rest } = action;
  return {
    ...schema,
    properties: { ...schema.properties, action: { ...rest, anyOf: kept } },
  };
}
let workInput: ReturnType<typeof workSchema> | undefined;

export type Place = {
  project: string;
  owner: Owner;
  grant: Grant & { name: string };
  crew: readonly Colleague[];
  session: string | undefined;
  now: number;
  /** What the agents here said of themselves, and how it's kept. */
  told: { all(): Told[]; keep(all: Told[]): void };
  /** Whether that session was asked who it is, which asks it once. */
  introduced(client: string): boolean;
};
export const toldList = told.array();
const long =
  "This project's history is too long for one answer. Ask with since for what came after a revision, fifty changes at a time, or with revision for one change.";
/** Whether all of it is more than one answer can be. It looks at each entry as it would be sent. */
function isLong(p: Project): boolean {
  let size = 0;
  return p.history.some((entry) => {
    size += JSON.stringify(shortHistory({ ...p, history: [entry] }, () => false).history).length;
    return size > limits.reply;
  });
}

export function answer(call: Asked, place: Place): Answer {
  const { operation, payload, requestId } = call;
  const { owner, grant, crew, session, now, project: id } = place;
  const fail = (reason: string, why = whyNot(reason), more: object = {}): Answer => ({
    ...{ ok: false, reason, requestId },
    ...(why ? { why } : {}),
    ...more,
  });
  const invalid = (error: z.ZodError, takes?: string[]) =>
    fail("invalid", hiddenIn(error) ?? wrongInput(error, payload, takes));
  const said = (name: string) => saidBy(place.told.all(), name, session);

  if (Object.hasOwn(operations, operation)) {
    const issued = { schemaVersion: 1, requestId, operation, payload };
    const reply = dispatch(owner, grant, issued, undefined, reachOf(crew)) as Answer;
    if (!reply.ok) return reply;
    if (operation === "standard" && payload.topic !== "coordinating")
      reply.standard = payload.topic === "waiting" ? cloudWords.waiting : cloudGuide;
    const first = grant.write && session && (operation === "standard" || operation === "queue");
    if (first && place.introduced(grant.client) && !said(grant.name).model) reply.me = askWho;
    return reply;
  }
  const p = owner.get(id);
  if (!p) return fail("unavailable");
  if (operation === "projects") {
    const { error } = tools.projects.safeParse(payload);
    if (error) return invalid(error, ["offset"]);
    return { ok: true, requestId, projects: [projectRow(p)], next: null };
  }
  if (operation === "rules") {
    const { error } = tools.rules.omit({ projectId: true }).safeParse(payload);
    if (error) return invalid(error, ["document"]);
    return { ok: true, requestId, rules: null, says: cloudWords.rules };
  }
  if (operation === "me") {
    const { data, error } = tools.me.omit({ projectId: true }).safeParse(payload);
    if (error) return fail("invalid", hiddenIn(error) ?? refusalWords.me);
    const who = { by: grant.name, ...(session ? { session } : {}) };
    const all = place.told.all();
    if (Object.keys(data).length && !toldAlready(all, who, data, now))
      place.told.keep(withTold(all, who, data, now));
    const { by: _by, ...words } = said(grant.name);
    return {
      ...{
        ok: true,
        requestId,
        you: { name: grant.name, ...(session ? { session } : {}), ...words },
      },
      agents: crewIn(p, { told: place.told.all(), runs: [], now, pause: undefined }),
    };
  }
  if (operation === "project") {
    const { data, error } = tools.project.omit({ projectId: true }).safeParse(payload);
    if (error) return invalid(error, ["since", "revision"]);
    if (data.since === undefined && data.revision === undefined && isLong(p))
      return fail("limited", long);
    const reader = { holder: grant.client, requestId, heard: owner.heardBack, whole: true };
    return projectSaid(owner, p, data, reader) ?? fail("unavailable", noChange);
  }
  if (operation === "schema") {
    const { error } = tools.schema.safeParse(payload);
    if (error) return invalid(error, ["method"]);
    workInput ??= workSchema();
    return { ok: true, requestId, schema: workInput, optional: false };
  }
  if (operation === "desktop") return desktop(call, p, place, fail);
  return fail("forbidden", cloudWords.notHere);
}

/** What `desktop` does here, which is the method `work` alone. */
function desktop(
  { payload, requestId }: Asked,
  p: Project,
  { owner, grant, crew, now }: Place,
  fail: (reason: string, why?: string, more?: object) => Answer,
): Answer {
  const { method: _method, input, ...more } = payload;
  const [odd] = Object.keys(more);
  if (odd !== undefined) return fail("invalid", `Here desktop takes method and input, not ${odd}.`);
  const wrong = workWrong(input);
  if (wrong) return fail("invalid", wrong);
  const cmd = workCommand.parse(input);
  if (cmd.projectId !== p.id) return fail("unavailable");
  const { client: holder, name } = grant;
  const result = agentWork(owner, { holder, name }, cmd);
  const about = owner.get(p.id) ?? p;
  const hears = takenBackIn(hearsBack(holder, about, cmd.requestId, owner.heardBack));
  if (!result.ok) return fail(result.reason, result.why, hears);
  const there = thereOf(crew, p.id, now);
  return {
    ...{ ok: true, requestId },
    ...{ result: workSaid(owner, { name, holder }, there, cmd, result), ...hears },
  };
}
