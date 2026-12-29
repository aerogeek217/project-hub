import { randomUUID } from "node:crypto";
import { release } from "../../packages/contracts/clients";
import { cloudServerName } from "../../packages/contracts/keys";
import { refusalWords, whyNot } from "../../packages/core/clients";
import { cloudGuide } from "../../packages/core/cloud";
import { prefixIn } from "../../packages/core/keys";
import { instructionsWith } from "../../packages/core/rulesText";
import { sessionName } from "../../packages/platform/sessionName";
import { sum, times } from "./days";
import { type Entered, keyWords } from "./keys";
import { type Cost, changes, prices } from "./limits";
import type { Paid } from "./meter";
import type { ProjectStore } from "./project";
import { isTool, withoutId } from "./tools";

/*
 * What programs with agents speak with the server: MCP over HTTP (B105, ADR 0096). Each message is
 * answered by itself, and nothing is kept between two of them, so a host may let go of everything
 * after each. The older revisions begin with a handshake, and the newest says with each message what
 * the others agreed on there. Every tool ends in `ask` of one project, or of each in turn.
 */

type Values = Record<string, unknown>;
type Agent = Extract<Entered, { ok: true }>["agent"];
type Message = {
  id?: string | number | undefined;
  method: string;
  params: Values;
};
/** Takes what something costs from the day of a key, or stops the call. */
export type Pays = (cost: Cost) => Promise<void>;
export type Speaks = {
  headers: Headers;
  agent: Agent;
  /** The tools that key has, as JSON. */
  tools(several: boolean): string | Promise<string>;
  /**
   * One project's store, or what is there of it. The way in has paid for a look at one of them.
   * Whoever asks more of them pays for all before the first, and says so with `paid`.
   */
  ask(project: string, call: Parameters<ProjectStore["ask"]>[1], paid?: Paid): Promise<string>;
  pays: Pays;
  keyed(project: string, prefix: string): boolean | Promise<boolean>;
  /** The owner's rules, which stand before the guide as a program connects. */
  connects(): string | undefined | Promise<string | undefined>;
  /** Somebody has to hear of what went wrong, though the agent gets an answer. */
  failed(error: unknown): void;
};
type Said = { status: number; body?: string };

/** The newest says itself in each message which one it is. */
const newest = "2026-07-28";
const versions = [newest, "2025-11-25", "2025-06-18", "2025-03-26"];
const serverInfo = { name: cloudServerName, version: release };
/** How long a program may go by what it was told of the tools, in milliseconds. */
const fresh = { ttlMs: 60_000, cacheScope: "private" };
const isValues = (value: unknown): value is Values =>
  !!value && typeof value === "object" && !Array.isArray(value);
const field = (value: unknown, name: string): unknown =>
  isValues(value) && Object.hasOwn(value, name) ? value[name] : undefined;

const error = (
  status: number,
  id: string | number | null,
  code: number,
  message: string,
  data?: object,
): Said => ({
  status,
  body: JSON.stringify({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } }),
});
/** What was sent as a message, or nothing when it isn't one. */
function messageOf(sent: unknown): Message | undefined {
  const [id, method, params] = [field(sent, "id"), field(sent, "method"), field(sent, "params")];
  if (field(sent, "jsonrpc") !== "2.0" || typeof method !== "string") return undefined;
  if (id !== undefined && typeof id !== "string" && !Number.isSafeInteger(id)) return undefined;
  if (params !== undefined && !isValues(params)) return undefined;
  return { id: id as Message["id"], method, params: params ?? {} };
}
/** What a tool came to. The text is as the project gave it, and isn't read again. */
const outcome = (text: string) => ({
  content: [{ type: "text", text }],
  isError: !text.startsWith('{"ok":true'),
});
export const refused = (reason: string, why?: string) =>
  JSON.stringify({ ok: false, reason, ...(why ? { why } : {}) });

export async function speak(sent: unknown, to: Speaks): Promise<Said> {
  const message = messageOf(sent);
  if (!message) return error(400, null, -32600, "Send one JSON-RPC message.");
  const { id, method, params } = message;
  const said = to.headers.get("mcp-protocol-version");
  const own = field(params._meta, "io.modelcontextprotocol/protocolVersion");
  const isNew = own !== undefined || said === newest;
  const fail = (status: number, code: number, words: string, data?: object) =>
    error(status, id ?? null, code, words, data);
  if (said && !versions.includes(said)) {
    const data = { supported: versions, requested: said };
    return fail(400, isNew ? -32022 : -32000, "Unsupported protocol version", data);
  }
  if (isNew) {
    // What the headers say has to be what the message says, since others may go by the headers.
    if (own !== said) return fail(400, -32020, "The version isn't the one in the header");
    if (to.headers.get("mcp-method") !== method)
      return fail(400, -32020, "Mcp-Method isn't the method of the message");
    if (method === "tools/call" && to.headers.get("mcp-name") !== params.name)
      return fail(400, -32020, "Mcp-Name isn't the name in the message");
  }
  // Nobody waits for an answer to one without an ID.
  if (id === undefined) return { status: 202 };
  const done = (result: string): Said => ({
    status: 200,
    body: `{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":${result}}`,
  });
  const about = isNew
    ? { resultType: "complete", _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } }
    : {};
  const capabilities = { tools: {} };
  if (method === "ping") return done(JSON.stringify(about));
  const instructions = async () => instructionsWith(await to.connects(), cloudGuide);
  if (method === "server/discover")
    return done(
      JSON.stringify({
        ...{ ...about, supportedVersions: versions, capabilities },
        ...{ instructions: await instructions(), ...fresh },
      }),
    );
  if (method === "initialize") {
    const asked = String(params.protocolVersion);
    const known = versions.includes(asked) && asked !== newest;
    const protocolVersion = known ? asked : versions[1];
    return done(
      JSON.stringify({
        ...{ protocolVersion, capabilities, serverInfo },
        instructions: await instructions(),
      }),
    );
  }
  if (method === "tools/list") {
    const more = JSON.stringify({ ...about, ...(isNew ? fresh : {}) }).slice(1, -1);
    const tools = await to.tools(to.agent.projects.length > 1);
    return done(`{"tools":${tools}${more ? `,${more}` : ""}}`);
  }
  if (method !== "tools/call") return fail(isNew ? 404 : 200, -32601, "Method not found");
  const text = await called(params, to);
  return done(JSON.stringify({ ...about, ...outcome(text) }));
}

/** The name that says which project is meant, where a tool takes one. */
const namedIn = (tool: string, args: Values): unknown => {
  if (tool === "propose") return args.of;
  if (tool === "discuss") return field(args.action, "item");
  if (tool === "list") return args.epic;
  return tool === "search" ? args.words : args.id;
};
/**
 * Which project had a short name last, so that it's asked first. It's only a hint: each time that
 * project says itself whether it still has the name, and the key says whether it may be asked.
 */
const lastIn = new Map<string, string>();
/** So many projects are asked for a short name before the next ones are paid for. */
const atOnce = 8;
/** The project with that short name, of those that the key has. */
async function withName(prefix: string, { agent, pays, keyed, failed }: Speaks) {
  const last = lastIn.get(prefix);
  const first = agent.projects.filter((id) => id === last);
  const rest = agent.projects.filter((id) => id !== last);
  const groups = [first, ...Array.from(rest, (_, i) => rest.slice(i, i + atOnce))].filter(
    (some, i) => some.length && (!i || (i - 1) % atOnce === 0),
  );
  for (const some of groups) {
    await pays(sum(another, times(some.length, prices.find)));
    for (const id of some)
      try {
        if (!(await keyed(id, prefix))) continue;
        if (lastIn.size >= 1_000) lastIn.clear();
        lastIn.set(prefix, id);
        return { id };
      } catch (error) {
        // One that can't be read is in nobody's way. Whoever means it says so with projectId, and
        // hears what is wrong with it.
        failed(error);
      }
  }
  return undefined;
}
/** The project a call is about, or why nobody can say. */
async function projectOf(tool: string, args: Values, to: Speaks): Promise<{ id: string } | string> {
  const { projects } = to.agent;
  const [first = ""] = projects;
  const said = args.projectId ?? (tool === "desktop" ? field(args.input, "projectId") : undefined);
  if (said !== undefined)
    return typeof said === "string" && projects.includes(said)
      ? { id: said }
      : refused("unavailable", keyWords.elsewhere);
  // These say the same in each project, or don't ask one at all.
  if (projects.length === 1 || ["standard", "rules", "schema"].includes(tool)) return { id: first };
  const name = namedIn(tool, args);
  const prefix = typeof name === "string" ? prefixIn(name) : undefined;
  const found = prefix && (await withName(prefix, to));
  return found || refused("invalid", refusalWords.whichProject);
}
/** So many projects are in one answer of `projects`. */
const page = 50;
/** Taking something from the day is a request itself, and writes what is left. */
const another: Cost = { requests: 1, read: 0, written: 1, bytes: 0 };
/** Pays for a look at that many projects, where each can change so many rows. */
async function forEach({ pays }: Speaks, many: number, written = 0): Promise<Paid> {
  const { read } = prices.look;
  const each = { requests: 1, read, written, bytes: 0 };
  // The way in has paid for one of them.
  if (many > 1 || written)
    await pays(sum(another, { ...times(many, each), requests: many - 1, read: read * (many - 1) }));
  return { read, written, bytes: 0 };
}

/** One tool, as the text of its reply. */
async function called({ name, arguments: given, _meta }: Values, to: Speaks): Promise<string> {
  if (typeof name !== "string" || !isTool(name)) return refused("invalid", "There's no such tool.");
  if (given !== undefined && !isValues(given)) return refused("invalid", "arguments is an object.");
  const { session: own, requestId, workSession, ...args } = given ?? {};
  // Antigravity says itself which conversation a call is from (ADR 0073). Hub on a computer goes by
  // that as well, so it comes before what the agent says.
  const theirs = field(_meta, "antigravity.google/root_conversation_id");
  const from = theirs ?? own;
  if (from !== undefined && typeof from !== "string")
    return refused("invalid", "session is a text: your own session ID, the same in every call.");
  const session = from ? { session: sessionName(from) } : {};
  const call = (project: string, payload: Values, paid?: Paid) => {
    const said = {
      ...{ schemaVersion: 1, operation: name },
      requestId: requestId === undefined && withoutId(name) ? randomUUID() : requestId,
      payload,
    };
    return to.ask(project, { ...session, call: said }, paid);
  };
  const { projects } = to.agent;
  if (name === "projects") {
    const { offset = 0 } = args;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)
      return refused("invalid", "offset is a number, as next gives it.");
    const rows: unknown[] = [];
    const some = projects.slice(offset, offset + page);
    const paid = await forEach(to, some.length);
    for (const id of some) {
      const reply = JSON.parse(await call(id, {}, paid)) as { projects?: unknown[] };
      rows.push(...(reply.projects ?? []));
    }
    const next = offset + page < projects.length ? offset + page : null;
    return JSON.stringify({ ok: true, projects: rows, next });
  }
  if (name === "me" && args.projectId === undefined && projects.length > 1) {
    // An agent says once who it is, and it's the same one in each of them. Where it says nothing,
    // one of them knows what it said before.
    const says = Object.keys(args).length > 0;
    const all = says ? projects : projects.slice(-1);
    const paid = await forEach(to, all.length, says ? changes.look : 0);
    let last = refused("unavailable", whyNot("unavailable"));
    for (const id of all) last = await call(id, args, paid);
    const { agents: _agents, ...reply } = JSON.parse(last) as Values;
    return JSON.stringify(reply);
  }
  const project = await projectOf(name, args, to);
  if (typeof project === "string") return project;
  const { projectId: _projectId, ...payload } = args;
  return call(project.id, {
    ...payload,
    ...(name === "closing" && workSession !== undefined ? { session: workSession } : {}),
  });
}
