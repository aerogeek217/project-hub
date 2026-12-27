import { agentCall } from "../../packages/contracts/server";
import { type AccessStore, accessWords, hashOf, looksLikeKey } from "./access";
import { limits } from "./limits";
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
export type Computer = { id: string };
export interface Host {
  access: Door<Pick<AccessStore, "enter">>;
  project(
    id: string,
  ): Door<
    Pick<ProjectStore, "stands" | "ask" | "change" | "configure" | "after" | "copy" | "finish">
  >;
  /** The joined computer that sent this, or nothing. No computer can join before B103. */
  computer(request: Request, body: Uint8Array): Promise<Computer | undefined>;
  /** Something went wrong that nobody expects. It isn't given what was sent, or by whom. */
  failed(error: unknown): void;
}
export const serveWords = {
  nothing: "There's nothing at this address.",
  noKey: "Send the key that the owner made for you, as a bearer token in the Authorization header.",
  large: "That's too large.",
  json: "That isn't JSON.",
  failed:
    "Something went wrong, and nobody knows whether this counted. Send it again with the same requestId, and it counts once.",
  computer: "Only a computer that has joined this server can do that.",
  number: "Say from which entry on, as a number.",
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
const parsed = (body: Uint8Array): { value: unknown } | undefined => {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    return nested(value, limits.deep) ? undefined : { value };
  } catch {
    return undefined;
  }
};
/** Whether something is nested deeper than that. A host can't pass such a value on. */
const nested = (value: unknown, most: number): boolean =>
  value !== null &&
  typeof value === "object" &&
  (most === 0 || Object.values(value).some((one) => nested(one, most - 1)));
/** Once more when it fails, as when the host let go of the project. A write counts once by its request. */
async function twice<T>(host: Host, run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    host.failed(error);
    return await run();
  }
}

export async function serve(request: Request, host: Host, now = Date.now()): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const { method } = request;
  // It says that the server runs, and nothing else.
  if (pathname === "/health")
    return method === "GET" ? json(200, `{"ok":true}`) : no(405, "invalid", serveWords.nothing);
  const [, id, what = ""] =
    /^\/v1\/projects\/([A-Za-z0-9_-]{1,200})(?:\/([a-z]+))?$/.exec(pathname) ?? [];
  if (!id) return no(404, "unavailable", serveWords.nothing);
  try {
    if (method === "POST" && what === "calls") return await called(request, host, id, now);
    return await fromComputer(request, host, id, `${method} ${what}`, searchParams);
  } catch (error) {
    host.failed(error);
    return no(500, "internal", serveWords.failed);
  }
}

/** A call by an agent. Its key is checked before what it sent is read. */
async function called(request: Request, host: Host, id: string, now: number) {
  const [, key = ""] = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "") ?? [];
  const ask = { "www-authenticate": "Bearer" };
  if (!key) return no(401, "unauthorized", serveWords.noKey, ask);
  if (!looksLikeKey(key)) return no(401, "unauthorized", accessWords.unknown, ask);
  const entered = await host.access.enter(hashOf(key), id, now);
  if (!entered.ok) {
    const { status, why, after } = entered;
    if (status === 401) return no(401, "unauthorized", why, ask);
    if (status === 404) return no(404, "unavailable", why);
    return no(429, "limited", why, { "retry-after": String(after ?? 60) });
  }
  const body = await bodyOf(request, limits.call);
  if (!body) return no(413, "large", serveWords.large);
  const read = parsed(body);
  if (!read) return no(400, "invalid", serveWords.json);
  const { success, data } = agentCall.safeParse(read.value);
  if (!success) return no(400, "invalid", "Send a call, and the session it comes from.");
  return json(200, await twice(host, () => host.project(id).ask(entered.agent, data)));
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
  query: URLSearchParams,
) {
  const size = most[route];
  if (size === undefined) return no(404, "unavailable", serveWords.nothing);
  const body = await bodyOf(request, size);
  if (!body) return no(413, "large", serveWords.large);
  if (!(await host.computer(request, body))) return no(401, "unauthorized", serveWords.computer);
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
  if (!read) return no(400, "invalid", serveWords.json);
  if (route === "POST changes") return answer(await twice(host, () => project.change(read.value)));
  if (route === "PUT settings") return answer(await project.configure(read.value));
  return answer(await project.finish(read.value));
}
const statusOf: Record<string, number> = {
  gone: 404,
  invalid: 400,
  damaged: 500,
  older: 426,
  newer: 426,
};
