import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { z } from "zod";
import {
  tools as available,
  longMethods,
  manyWait,
  operations,
  release,
  toolsLevel,
} from "../../packages/contracts/clients";
import { agentGuide } from "../../packages/core/guide";
import { listed } from "../../packages/core/listed";
import { toolTexts } from "../../packages/core/toolTexts";
import { callOwner, unreached } from "../../packages/platform/channel";
import { sessionName } from "../../packages/platform/sessionName";
import { connectWithin, startText } from "./connecting";

const automaticIds = new Set([
  "list",
  "search",
  "inspect",
  "standard",
  "projects",
  "project",
  "desktop",
  "schema",
  "queue",
  "next",
  "run",
  "me",
  "requests",
  "feed",
  "closing",
  "discussions",
  "images",
  "requirements",
  "rules",
]);
const given = process.env.PROJECT_HUB_GRANT;
delete process.env.PROJECT_HUB_GRANT;
/**
 * A remembered app passes `--grant-file <path>` instead (ADR 0038). The file
 * is read on every call, so a revoked or renewed grant needs no restart.
 */
const flag = process.argv.indexOf("--grant-file", 3);
const grantFile = flag > 0 ? process.argv[flag + 1] : undefined;
function grant() {
  if (!grantFile) return given;
  try {
    return readFileSync(grantFile, "utf8").slice(0, 200).trim();
  } catch {
    return undefined;
  }
}
const mcp = process.argv[2] === "mcp";
/**
 * The session this process speaks for, so sessions sharing a grant hold their
 * own claims (ADR 0043): a name the caller sets, else the harness's own session
 * ID, else one per MCP connection. A one-shot CLI call with neither speaks for
 * the grant, so its claim carries over to the next call.
 */
const named = process.env.PROJECT_HUB_SESSION || process.env.CLAUDE_CODE_SESSION_ID;
const sessionId = named ? sessionName(named) : mcp ? randomUUID() : undefined;
/**
 * The session one call speaks for. Antigravity can use one connection for several conversations, and
 * says with each call which one it is from (ADR 0073). A name the caller set comes first.
 */
function sessionOf(meta: unknown) {
  const from =
    meta && typeof meta === "object"
      ? Reflect.get(meta, "antigravity.google/root_conversation_id")
      : undefined;
  return typeof from === "string" && from && !process.env.PROJECT_HUB_SESSION
    ? sessionName(from)
    : sessionId;
}
const tools = Object.entries(available).map(([name, schema]) => ({
  name,
  description: toolTexts[name as keyof typeof available],
  inputSchema: listed(
    schema.extend({
      ...(Object.hasOwn(operations, name) && name !== "standard"
        ? { projectId: z.string().optional() }
        : {}),
      // `schema` lists the methods, and an agent asks it first.
      ...(name === "desktop" ? { method: z.string() } : {}),
      // Where Hub needs none from the agent, it isn't worth a word.
      ...(automaticIds.has(name) ? {} : { requestId: z.uuid() }),
    }),
  ),
}));
type Reply = { ok: boolean; reason?: string; why?: string };
/** What an app from before tools level 32 doesn't take in `list`, and refuses without a word (B161). */
const narrows = ["stage", "epic", "who", "ready", "short"];
/** What only this side knows of a refusal: that Hub never answered, or that it is older than this. */
function whyHere(reply: Reply, operation: string, payload: Record<string, unknown>) {
  if (reply === unreached)
    return "Hub didn't answer. It may be closed, or your access may have ended. What you sent may have gone through all the same.";
  if (reply.reason !== "invalid" || reply.why) return undefined;
  // An app from before tools level 33 doesn't know it (B162).
  if (operation === "search") return "This Hub is older and has no search. Look with list.";
  if (operation === "list")
    if (narrows.some((one) => Object.hasOwn(payload, one)))
      return `This Hub is older. Ask without ${narrows.slice(0, -1).join(", ")} and ${narrows.at(-1)}.`;
  return undefined;
}
async function invoke(operation: string, args: unknown, session = sessionId): Promise<Reply> {
  const input = z.record(z.string(), z.unknown()).safeParse(args);
  if (!input.success) return { ok: false, reason: "invalid" };
  const { requestId, ...payload } = input.data;
  const reply = (await callOwner(grant(), {
    schemaVersion: 1,
    requestId: requestId === undefined && automaticIds.has(operation) ? randomUUID() : requestId,
    operation,
    payload,
    ...(session ? { session } : {}),
    client: { version: release, tools: toolsLevel },
  })) as Reply;
  const why = whyHere(reply, operation, payload);
  return why ? { ...reply, why } : reply;
}
/** What `done` comes to, or "late" after a while. */
function soon<T>(done: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(resolve, ms, "late");
  });
  return Promise.race([done, late]).finally(() => clearTimeout(timer));
}
/**
 * How long a host waits for an answer, where its setup says so (ADR 0073). Without it every call is
 * answered before the next is read. With it calls still go to Hub one after the other. Only what can
 * wait for the owner is answered with `waiting` in time, and then the next call has its turn.
 */
const withinFlag = process.argv.indexOf("--answer-within", 3);
const within = mcp && withinFlag > 0 ? Number(process.argv[withinFlag + 1]) * 1000 : 0;
/** One that had to wait for its turn has this long, so that a few of them fit before the host gives up. */
const leastMs = within / 20;
/** Requests that stay open after `waiting`. Hub takes 16 connections for each access. */
const openMost = 4;
let open = 0;
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>) {
  const mine = turn.then(run);
  turn = mine.catch(() => {});
  return mine;
}
/**
 * The requests that can wait for the owner, from when they came until someone heard what came of
 * them. The same request that comes meanwhile isn't made again.
 */
type Request = { came: number; reply: Promise<Reply> };
const requests = new Map<string, Request>();
const keptMs = 10 * 60_000;
function forget(name: string, request: Request) {
  if (requests.get(name) === request) requests.delete(name);
}
const inOrder = (_key: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;
const waits = {
  ok: false,
  reason: "waiting",
  why: "Hub isn't done with this yet. It may be waiting for the owner, who finds it in the Inbox. Send exactly the same call again to hear what came of it. That doesn't ask the owner twice.",
};
async function answer(operation: string, args: unknown, session: string | undefined) {
  if (!(within > 0)) return invoke(operation, args, session);
  const { requestId: _own, ...same } = Object(args) as Record<string, unknown>;
  if (operation !== "desktop" || !longMethods.has(same.method))
    return inTurn(() => invoke(operation, args, session));

  const name = JSON.stringify([session, same], inOrder);
  const earlier = requests.get(name);
  if (earlier) {
    // It starts nothing, so it has no turn to wait for.
    const reply = await soon(earlier.reply, within);
    if (reply === "late") return waits;
    forget(name, earlier);
    const at = new Date(earlier.came).toISOString().slice(0, 19).replace("T", " ");
    const words = `This is what came of the same request you made earlier, at ${at} UTC. Hub did nothing anew for this one. If you want it done again, send it once more.`;
    return { earlier: words, ...reply };
  }

  let settle = (_reply: Reply) => {};
  const reply = new Promise<Reply>((resolve) => {
    settle = resolve;
  });
  const request = { came: Date.now(), reply };
  requests.set(name, request);
  const first = await inTurn(async () => {
    if (open >= openMost) settle({ ok: false, reason: "busy", why: manyWait });
    else void invoke(operation, args, session).then(settle);
    const answered = await soon(reply, Math.max(request.came + within - Date.now(), leastMs));
    if (answered === "late") {
      open++;
      void reply.then(() => open--);
    }
    return answered;
  });
  if (first !== "late") {
    forget(name, request);
    return first;
  }
  void reply.then(() => setTimeout(forget, keptMs, name, request).unref());
  return waits;
}
const rpc = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number().int()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});
let state: "new" | "initializing" | "ready" = "new";
const methods = new Set(["ping", "initialize", "tools/list", "tools/call"]);
async function handle(input: unknown) {
  const parsed = rpc.safeParse(input);
  if (!parsed.success) return { id: null, error: { code: -32600, message: "Invalid request" } };
  const { id, method, params } = parsed.data;
  if (id === undefined) {
    if (method === "notifications/initialized" && state === "initializing") state = "ready";
    return;
  }
  // Before the handshake too: a newer host asks for `server/discover` first, and goes on with
  // `initialize` once it hears that there is no such method.
  if (!methods.has(method)) return { id, error: { code: -32601, message: "Unknown method" } };
  if (method === "ping") return { id, result: {} };
  if (method === "initialize" && state === "new") {
    state = "initializing";
    const ask = (payload: object) => soon(invoke("rules", payload), connectWithin);
    const version = String(params?.protocolVersion);
    return {
      id,
      result: {
        protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(version)
          ? version
          : "2025-11-25",
        instructions: await startText(ask, agentGuide),
        capabilities: { tools: {} },
        serverInfo: { name: "project-hub", version: release },
      },
    };
  }
  if (state !== "ready") return { id, error: { code: -32002, message: "Initialize first" } };
  if (method === "tools/list") return { id, result: { tools } };
  if (method !== "tools/call") return { id, error: { code: -32002, message: "Already started" } };
  if (typeof params?.name !== "string" || !Object.hasOwn(available, params.name))
    return { id, error: { code: -32602, message: "Unknown tool" } };
  const result = await answer(params.name, params.arguments ?? {}, sessionOf(params._meta));
  return {
    id,
    result: { content: [{ type: "text", text: JSON.stringify(result) }], isError: !result.ok },
  };
}
async function processLine(line: string) {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    if (!mcp) process.exitCode = 2;
    return mcp
      ? { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } }
      : { ok: false, reason: "invalid" };
  }
  if (mcp) {
    const response = await handle(value);
    return response && { jsonrpc: "2.0", ...response };
  }
  const reply = await invoke(process.argv[2] ?? "", value);
  process.exitCode = reply.ok
    ? 0
    : reply.reason === "invalid"
      ? 2
      : reply.reason === "forbidden"
        ? 3
        : reply.reason === "unavailable"
          ? 4
          : 5;
  return reply;
}
async function respond(line: string) {
  const response = await processLine(line);
  if (response && !process.stdout.write(`${JSON.stringify(response)}\n`))
    await once(process.stdout, "drain");
}
/** What is being answered while more is read, which only `--answer-within` allows. */
const answering = new Set<Promise<void>>();
const answeringMost = 100;
async function main() {
  let pending = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    pending += chunk;
    while (pending.includes("\n")) {
      const end = pending.indexOf("\n");
      if (end > 2 * 1024 * 1024) throw Error();
      const line = pending.slice(0, end);
      pending = pending.slice(end + 1);
      if (!(within > 0)) {
        await respond(line);
        if (!mcp) return;
        continue;
      }
      const done = respond(line)
        .catch(() => process.exit(2))
        .finally(() => answering.delete(done));
      answering.add(done);
      if (answering.size >= answeringMost) await Promise.race(answering);
    }
    if (pending.length > 2 * 1024 * 1024) throw Error();
  }
  if (!mcp) console.log(JSON.stringify(await processLine(pending || "{}")));
  if (!(within > 0)) return;
  await Promise.all(answering);
  // The host has gone, so nobody can hear what comes of a request that is still open.
  process.stdout.write("", () => process.exit());
}
main().catch(() => {
  process.exitCode = 2;
});
