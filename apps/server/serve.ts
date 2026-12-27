import {
  approving,
  joining,
  removing,
  type SignedHead,
  signedHead,
  signedHeads,
} from "../../packages/contracts/computers";
import { endingKey, newKey } from "../../packages/contracts/keys";
import { agentCall } from "../../packages/contracts/server";
import type { Sending } from "../../packages/core/computers";
import { hashOf, looksLikeKey } from "../../packages/platform/agentKeys";
import { digestOf } from "../../packages/platform/signing";
import type { AccessStore } from "./access";
import { type Computers, computerWords } from "./computers";
import { type Entered, type Keys, keyWords, type Turned } from "./keys";
import { limits, nested } from "./limits";
import { refused, speak } from "./mcp";
import type { ProjectStore } from "./project";

/*
 * Every address of the server (B102, ADR 0094). It checks who asks and how much they send, and hands
 * the rest to the project, which can be in another process. It knows nothing of the host, so a
 * request and its answer are those of the web's own standard.
 */

/** The same methods from here, whether what has them is in this process or not. */
type Door<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => R | Promise<R>
    : never;
};
export interface Host {
  access: Door<Pick<AccessStore, "tools">>;
  keys: Door<Pick<Keys, "enter" | "holds" | "make" | "end" | "list" | "arrived" | "projects">>;
  computers: Door<
    Pick<Computers, "signed" | "isIn" | "join" | "waiting" | "approve" | "remove" | "list">
  >;
  project(
    id: string,
  ): Door<
    Pick<
      ProjectStore,
      "stands" | "ask" | "keyed" | "change" | "configure" | "after" | "copy" | "finish"
    >
  >;
  /** Something went wrong that nobody expects. It isn't given what was sent, or by whom. */
  failed(error: unknown): void;
}
export const serveWords = {
  nothing: "There's nothing at this address.",
  noKey: "Send the key that the owner made for you, as a bearer token in the Authorization header.",
  large: "That's too large.",
  json: "That isn't JSON.",
  deep: "That is nested deeper than anything Hub sends.",
  failed:
    "Something went wrong, and nobody knows whether this counted. Send it again with the same requestId, and it counts once.",
  computer: computerWords.unknown,
  changed: "What came isn't what was signed. Send it again.",
  name: "Say what this computer is called, in 60 characters or fewer.",
  which: "Say which computer.",
  number: "Say from which entry on, as a number.",
  key: "Say what the key is for: its hash, the agent's name, its level, its projects and when it ends.",
  ending: "Say which key.",
  browser: "This is for programs, and not for a web page.",
} as const;

const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
const json = (status: number, body: string, more: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { ...headers, "content-type": "application/json; charset=utf-8", ...more },
  });
const no = (status: number, reason: string, why: string, more?: Record<string, string>) =>
  json(status, JSON.stringify({ ok: false, reason, why }), more);

/** What was sent, or nothing when it is larger than that. It stops reading there. */
async function bodyOf(request: Request, most: number): Promise<Uint8Array | undefined> {
  if (Number(request.headers.get("content-length") ?? 0) > most) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > most) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
  return Buffer.concat(parts, size);
}
const parsed = (body: Uint8Array): { value: unknown } | { no: string } => {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    return nested(value, limits.deep) ? { no: serveWords.deep } : { value };
  } catch {
    return { no: serveWords.json };
  }
};
/** Once more when it fails, as when the host let go of the project. A write counts once by its request. */
async function twice<T>(host: Host, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    host.failed(error);
    return await run();
  }
}

/** `from` is the address that the request came from, where the host says it and nobody else can. */
export async function serve(
  request: Request,
  host: Host,
  now = Date.now(),
  from?: string,
): Promise<Response> {
  const { pathname, origin, search } = new URL(request.url);
  const { method } = request;
  // It says that the server runs, and nothing else.
  if (pathname === "/health")
    return method === "GET" ? json(200, `{"ok":true}`) : no(405, "invalid", serveWords.nothing);
  const [, about, id, what = ""] =
    /^\/v1\/(?:(computers|keys|projects)|projects\/([A-Za-z0-9_-]{1,200}))(?:\/([a-z]+))?$/.exec(
      pathname,
    ) ?? [];
  const caller = { now, from: from ?? null };
  if (!about && !id && pathname !== "/mcp") return no(404, "unavailable", serveWords.nothing);
  const sending = { method, address: origin, path: pathname + search };
  try {
    if (pathname === "/mcp") return await spoken(request, host, caller);
    if (about === "computers")
      return await aboutComputers(request, host, `${method} ${what}`, sending, now);
    if (!id) return await aboutKeys(request, host, `${method} ${about}/${what}`, sending, now);
    if (method === "POST" && what === "calls") return await called(request, host, id, caller);
    return await fromComputer(request, host, id, `${method} ${what}`, sending, now);
  } catch (error) {
    host.failed(error);
    return no(500, "internal", serveWords.failed);
  }
}

type Caller = { now: number; from: string | null };
/** Who an agent is by the key it sent, for that project if one is named, or the answer when it's nobody. */
async function entry(
  request: Request,
  host: Host,
  project: string | null,
  { now, from }: Caller,
): Promise<Entered | Response> {
  const [, key = ""] = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "") ?? [];
  const ask = { "www-authenticate": "Bearer" };
  if (!key) return no(401, "unauthorized", serveWords.noKey, ask);
  if (!looksLikeKey(key)) return no(401, "unauthorized", keyWords.unknown, ask);
  const entered = await host.keys.enter(hashOf(key), project, from, now);
  if (entered.ok || entered.status !== 401) return entered;
  return no(401, "unauthorized", entered.why, ask);
}
/** So long the rest of a call can take before its key is looked at again, in milliseconds. */
const atOnce = 1_000;
/**
 * The answer when a key stopped working while the rest of what came with it was on its way. Whoever
 * has it can hold back the end for minutes. What came at once isn't looked at twice, since a host
 * counts each look as another request.
 */
async function overSince(host: Host, { key }: { key: string }, began: number) {
  const now = Date.now();
  if (now - began < atOnce || (await host.keys.holds(key, now))) return undefined;
  return no(401, "unauthorized", keyWords.unknown, { "www-authenticate": "Bearer" });
}
const turned = ({ status, why, after }: Turned) => {
  if (status === 429) return no(429, "limited", why, { "retry-after": String(after ?? 60) });
  return no(status, status === 404 ? "unavailable" : "forbidden", why);
};
/** What a program with agents says, in the way that all of them speak. */
async function spoken(request: Request, host: Host, caller: Caller): Promise<Response> {
  // A page in somebody's browser has no business here, whatever key it found.
  if (request.headers.has("origin")) return no(403, "forbidden", serveWords.browser);
  if (request.method !== "POST") return no(405, "invalid", serveWords.nothing, { allow: "POST" });
  const began = Date.now();
  const entered = await entry(request, host, null, caller);
  if (entered instanceof Response) return entered;
  if (!entered.ok && entered.status !== 429) return turned(entered);
  const body = await bodyOf(request, limits.call);
  if (!body) return no(413, "large", serveWords.large);
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  if (!entered.ok) {
    // An agent reads what a tool says, and its program may keep any other refusal to itself.
    const { id, method } = Object(read.value) as { id?: unknown; method?: unknown };
    if (method !== "tools/call" || id === undefined) return turned(entered);
    const content = [{ type: "text", text: refused("limited", entered.why) }];
    return json(200, JSON.stringify({ jsonrpc: "2.0", id, result: { content, isError: true } }));
  }
  const { agent } = entered;
  const over = await overSince(host, agent, began);
  if (over) return over;
  const said = await speak(read.value, {
    ...{ agent, headers: request.headers },
    tools: (several) => host.access.tools(agent.level, several),
    keyed: (project, prefix) => host.project(project).keyed(prefix),
    async ask(project, call) {
      try {
        return await twice(host, () => host.project(project).ask(agent, call));
      } catch (error) {
        host.failed(error);
        return refused("internal", serveWords.failed);
      }
    },
  });
  return said.body === undefined
    ? new Response(null, { status: said.status, headers })
    : json(said.status, said.body);
}
/** A call by an agent. Its key is checked before what it sent is read. */
async function called(request: Request, host: Host, id: string, caller: Caller) {
  const began = Date.now();
  const entered = await entry(request, host, id, caller);
  if (entered instanceof Response) return entered;
  if (!entered.ok) return turned(entered);
  const body = await bodyOf(request, limits.call);
  if (!body) return no(413, "large", serveWords.large);
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  const { success, data } = agentCall.safeParse(read.value);
  if (!success) return no(400, "invalid", "Send a call, and the session it comes from.");
  const over = await overSince(host, entered.agent, began);
  if (over) return over;
  return json(200, await twice(host, () => host.project(id).ask(entered.agent, data)));
}

/** What the headers say of who signed this, or nothing when a computer couldn't have written them. */
function headOf(request: Request): SignedHead | undefined {
  const read = Object.entries(signedHeads).map(([part, name]) => {
    const text = request.headers.get(name) ?? "";
    return [part, part === "time" && /^\d{1,15}$/.test(text) ? Number(text) : text];
  });
  return signedHead.safeParse(Object.fromEntries(read)).data;
}
/** What was sent, or the answer when it's too large or not what was signed. */
async function signedBody(request: Request, most: number, head: SignedHead) {
  const body = await bodyOf(request, most);
  if (!body) return no(413, "large", serveWords.large);
  return digestOf(body) === head.digest ? body : no(400, "changed", serveWords.changed);
}
/** Who signed this has joined, or the answer when they haven't. Nothing else is read before. */
async function joined(request: Request, host: Host, sending: Sending, now: number) {
  const head = headOf(request);
  if (!head) return no(401, "unauthorized", serveWords.computer);
  const signed = await host.computers.signed(head, sending, now);
  return signed.ok ? head : json(401, JSON.stringify(signed));
}
/**
 * The answer when that computer was removed while the rest of what it sent was on its way. Whoever
 * sends it can hold back its end for as long as they like.
 */
async function goneSince(request: Request, host: Host, head: SignedHead) {
  if (!request.body || (await host.computers.isIn(head.key))) return undefined;
  return json(401, JSON.stringify({ ok: false, reason: "removed", why: computerWords.removed }));
}
const small = 2_000;
/** The keys of agents, and the projects they can be for. Only joined computers come here. */
async function aboutKeys(
  request: Request,
  host: Host,
  route: string,
  sending: Sending,
  now: number,
) {
  const { keys } = host;
  if (!["GET keys/", "POST keys/", "POST keys/end", "GET projects/"].includes(route))
    return no(404, "unavailable", serveWords.nothing);
  const head = await joined(request, host, sending, now);
  if (head instanceof Response) return head;
  const body = await signedBody(request, route.startsWith("GET") ? 0 : limits.key, head);
  if (body instanceof Response) return body;
  const gone = await goneSince(request, host, head);
  if (gone) return gone;
  if (route === "GET keys/")
    return json(200, JSON.stringify({ ok: true, keys: await keys.list(now) }));
  if (route === "GET projects/")
    return json(200, JSON.stringify({ ok: true, projects: await keys.projects() }));
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  const said = (done: { ok: boolean; reason?: string }) =>
    json(done.ok ? 200 : done.reason === "removed" ? 401 : 409, JSON.stringify(done));
  if (route === "POST keys/end") {
    const { data } = endingKey.safeParse(read.value);
    if (!data) return no(400, "invalid", serveWords.ending);
    return said(await keys.end(data.id, head.key, now));
  }
  const { data } = newKey.safeParse(read.value);
  if (!data) return no(400, "invalid", serveWords.key);
  return said(await keys.make(data, head.key, now));
}
/** Joining, letting in and removing. Only asking to join is open to a computer that isn't in. */
async function aboutComputers(
  request: Request,
  host: Host,
  route: string,
  sending: Sending,
  now: number,
) {
  const { computers } = host;
  const said = (done: { ok: boolean; reason?: string }) =>
    json(
      done.ok ? 200 : ["unauthorized", "removed"].includes(done.reason ?? "") ? 401 : 409,
      JSON.stringify(done),
    );
  if (!["POST ", "GET ", "GET waiting", "POST approve", "POST remove"].includes(route))
    return no(404, "unavailable", serveWords.nothing);
  const head = route === "POST " ? headOf(request) : await joined(request, host, sending, now);
  if (!head) return no(401, "unauthorized", serveWords.computer);
  if (head instanceof Response) return head;
  const body = await signedBody(request, small, head);
  if (body instanceof Response) return body;
  const gone = route === "POST " ? undefined : await goneSince(request, host, head);
  if (gone) return gone;
  if (route === "GET ") return said({ ok: true, ...{ computers: await computers.list() } });
  if (route === "GET waiting") {
    const code = new URLSearchParams(sending.path.split("?")[1]).get("code") ?? "";
    const computer = await computers.waiting(code, now);
    return said({ ok: true, ...(computer ? { computer } : {}) });
  }
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  const { value } = read;
  if (route === "POST ") {
    const { data } = joining.safeParse(value);
    if (!data) return no(400, "invalid", serveWords.name);
    return said(await computers.join(head, sending, data.name, now));
  }
  if (route === "POST approve") {
    const { data } = approving.safeParse(value);
    if (!data) return no(400, "invalid", serveWords.which);
    return said(await computers.approve(data.key, data.name, head.key, now));
  }
  const { data } = removing.safeParse(value);
  if (!data) return no(400, "invalid", serveWords.which);
  return said(await computers.remove(data.key, head.key, now));
}

const most: Record<string, number> = {
  "GET ": 0,
  "GET history": 0,
  "POST changes": limits.call,
  "PUT settings": limits.settings,
  "PUT copy": limits.part,
  "POST copied": limits.settings,
};
/** Whatever else there is, which is for joined computers only. */
async function fromComputer(
  request: Request,
  host: Host,
  id: string,
  route: string,
  sending: Sending,
  now: number,
) {
  const size = most[route];
  if (size === undefined) return no(404, "unavailable", serveWords.nothing);
  const head = await joined(request, host, sending, now);
  if (head instanceof Response) return head;
  const body = await signedBody(request, size, head);
  if (body instanceof Response) return body;
  const gone = await goneSince(request, host, head);
  if (gone) return gone;
  const query = new URLSearchParams(sending.path.split("?")[1]);
  const project = host.project(id);
  const number = (name: string, least: number) => {
    const value = Number(query.get(name) ?? Number.NaN);
    return Number.isSafeInteger(value) && value >= least ? value : undefined;
  };
  const answer = (done: { ok: boolean; reason?: string }) =>
    json(done.ok ? 200 : (statusOf[done.reason ?? ""] ?? 409), JSON.stringify(done));
  if (route === "GET ") {
    const now = await project.stands();
    return answer(now.ok ? { ok: true, ...now.at } : now);
  }
  if (route === "GET history") {
    const [after, knows] = [number("after", 0), number("format", 1)];
    if (after === undefined || knows === undefined) return no(400, "invalid", serveWords.number);
    const read = await project.after(after, knows);
    if (!read.ok) return answer(read);
    const { page, revision } = read;
    const at = { "hub-revision": String(revision) };
    if (!page) return new Response(null, { status: 204, headers: { ...headers, ...at } });
    return new Response(page.packed as Uint8Array<ArrayBuffer>, {
      headers: {
        ...{ ...headers, ...at, "content-type": "application/gzip" },
        ...{ "hub-first": String(page.first), "hub-last": String(page.last) },
        "hub-chain": page.chain,
      },
    });
  }
  if (route === "PUT copy") {
    const [from, knows] = [number("from", 1), number("format", 1)];
    if (from === undefined || knows === undefined) return no(400, "invalid", serveWords.number);
    return answer(await project.copy(from, body, knows));
  }
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  if (route === "POST changes") return answer(await twice(host, () => project.change(read.value)));
  if (route === "PUT settings") return answer(await project.configure(read.value));
  const finished = await project.finish(read.value);
  // A computer asks again until it hears that all is there, so this isn't missed for good.
  if (finished.ok) await host.keys.arrived(id, now);
  return answer(finished);
}
const statusOf: Record<string, number> = {
  gone: 404,
  invalid: 400,
  damaged: 500,
  older: 426,
  newer: 426,
};
