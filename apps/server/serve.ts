import { z } from "zod";
import { tools } from "../../packages/contracts/clients";
import {
  approving,
  computerKey,
  joining,
  removing,
  type SignedHead,
  signedHead,
  signedHeads,
} from "../../packages/contracts/computers";
import { asking, cloudRules } from "../../packages/contracts/desk";
import { changingKey, endingKey, newKey } from "../../packages/contracts/keys";
import { agentCall } from "../../packages/contracts/server";
import { type Listed, saying, settled } from "../../packages/contracts/sync";
import { nested } from "../../packages/core/arriving";
import { cloudWords } from "../../packages/core/cloud";
import type { Sending } from "../../packages/core/computers";
import { wrongInput } from "../../packages/core/wrongInput";
import { hashOf, looksLikeKey } from "../../packages/platform/agentKeys";
import { digestOf } from "../../packages/platform/signing";
import type { AccessStore } from "./access";
import { type Computers, computerWords } from "./computers";
import type { Desk } from "./desk";
import type { ProjectDoor } from "./door";
import { type Entered, elsewhere, type Keys, keyWords, type Turned, tooMany } from "./keys";
import { changes, limits, prices } from "./limits";
import { type Pays, refused, speak } from "./mcp";
import type { Paid } from "./meter";
import { type PictureStore, pictureLimits } from "./pictures";
import type { Moved } from "./project";
import { nextDay } from "./spent";
import { looks } from "./tools";
import { UnderWay } from "./turns";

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
  access: Door<Pick<AccessStore, "tools" | "left" | "compared">>;
  keys: Door<Pick<Keys, "enter" | "spend" | "make" | "end" | "change" | "list" | "changes">>;
  desk: Door<
    Pick<Desk, "lists" | "projects" | "settled" | "sets" | "rules" | "reads" | "connects"> &
      Pick<Desk, "says" | "said" | "hasRoom">
  >;
  /** What is new for a computer, of everything that belongs to no single project. */
  news: Door<Pick<AccessStore, "news">>["news"];
  computers: Door<
    Pick<Computers, "signed" | "isIn" | "join" | "waiting" | "approve" | "remove" | "list">
  >;
  project(id: string): Door<ProjectDoor>;
  pictures(project: string): Door<Pick<PictureStore, "misses" | "put" | "get" | "drop">>;
  /** Whether that went wrong because the host has nothing left for today, where a host has such a day. */
  spent?(error: unknown): Promise<boolean>;
  /** Something went wrong that nobody expects. It isn't given what was sent, or by whom. */
  failed(error: unknown): void;
}
export const serveWords = {
  nothing: "There's nothing at this address.",
  noKey: "Send the key that the owner made for you, as a bearer token in the Authorization header.",
  large: "That's too large.",
  projects: "This server has as many projects as it takes.",
  late: "The rest of this didn't come in time. Send it again.",
  json: "That isn't JSON.",
  many: "That has far more values in it than anything Hub takes.",
  deep: "That is nested deeper than anything Hub sends.",
  failed:
    "Something went wrong, and nobody knows whether this counted. Send it again with the same requestId, and it counts once.",
  today:
    "The server has used up what its host gives it for a day. It goes on after midnight UTC. Nobody knows whether this counted. Send it again then with the same requestId, and it counts once.",
  computer: computerWords.unknown,
  changed: "What came isn't what was signed. Send it again.",
  name: "Say what this computer is called, in 60 characters or fewer.",
  which: "Say which computer.",
  number: "Say from which entry on, as a number.",
  key: "Say what the key is for: its hash, the agent's name, its level, its projects and when it ends.",
  ending: "Say which key.",
  changing: "Say which key, and which projects it gets and which it loses.",
  settings: "Send the owner's lists and defaults, with their number and the signature.",
  rules: "Send the newest version of each of the owner's rules.",
  says: "Send all that this computer says of the others, with its number and the signature.",
  picture: "Say which picture, by its SHA-256.",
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

/**
 * What was sent, or nothing when it is larger than that. It stops reading there, and `late` is called
 * when all of it hasn't come after so many milliseconds.
 */
async function bodyOf(
  request: Request,
  most: number,
  { within, late }: { within?: number; late?: () => void } = {},
): Promise<Uint8Array | undefined> {
  if (Number(request.headers.get("content-length") ?? 0) > most) return undefined;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const timer =
    within &&
    setTimeout(() => {
      late?.();
      reader.cancel().catch(() => {});
    }, within);
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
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
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(parts, size);
}
/** The call of an agent, or the answer when there is too much of it or it doesn't come. */
async function callOf(
  request: Request,
  { most, within }: { most: number; within: number } = {
    most: limits.call,
    within: limits.arrives,
  },
): Promise<Uint8Array | Response> {
  let slow = false;
  const late = () => {
    slow = true;
  };
  const body = await bodyOf(request, most, { within, late });
  if (slow) return no(408, "late", serveWords.late);
  return body ?? no(413, "large", serveWords.large);
}
/**
 * Whether there are more than so many characters outside the texts of some JSON. Those say how many
 * values it has, each of which takes far more of the memory than of the line: 250 kB of empty objects
 * become 5 MB, and that several times on the way to a project.
 */
function hasMany(json: string, most: number): boolean {
  let outside = 0;
  let inText = false;
  for (let i = 0; i < json.length; i++) {
    const sign = json.charCodeAt(i);
    if (sign === 0x22) inText = !inText;
    else if (inText) i += sign === 0x5c ? 1 : 0;
    else if (sign > 0x20 && ++outside > most) return true;
  }
  return false;
}
/** `values` is how many characters it can have outside its texts, where that has a limit. */
const parsed = (body: Uint8Array, values?: number): { value: unknown } | { no: string } => {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    if (values !== undefined && hasMany(text, values)) return { no: serveWords.many };
    const value: unknown = JSON.parse(text);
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
    /^\/v1\/(?:(computers|keys|projects|news|settings|rules|says)|projects\/([A-Za-z0-9_-]{1,200}))(?:\/([a-z]+))?$/.exec(
      pathname,
    ) ?? [];
  // A page in somebody's browser has no business here, whatever key it found.
  if (request.headers.has("origin")) return no(403, "forbidden", serveWords.browser);
  const caller = { now, from: from ?? null };
  if (!about && !id && pathname !== "/mcp") return no(404, "unavailable", serveWords.nothing);
  const sending = { method, address: origin, path: pathname + search };
  try {
    if (pathname === "/mcp") return await spoken(request, host, caller);
    if (about === "computers")
      return await aboutComputers(request, host, `${method} ${what}`, sending, now);
    if (!id && (about === "keys" || about === "projects"))
      return await aboutKeys(request, host, `${method} ${about}/${what}`, sending, now);
    if (!id) return await aboutAll(request, host, `${method} ${about}${what}`, sending, now);
    if (method === "POST" && what === "calls") return await called(request, host, id, caller);
    return await fromComputer(request, host, id, `${method} ${what}`, sending, now);
  } catch (error) {
    host.failed(error);
    if (!(await host.spent?.(error))) return no(500, "internal", serveWords.failed);
    // A program with agents knows what to do with this one.
    if (pathname === "/mcp" || what === "calls") return turned(today());
    const until = nextDay(Date.now());
    return json(503, JSON.stringify({ ok: false, reason: "today", why: serveWords.today, until }));
  }
}
/** What an agent hears when the host has nothing left for today. */
const today = (now = Date.now()): Turned => ({
  ...{ ok: false, status: 429, why: serveWords.today },
  after: Math.ceil((nextDay(now) - now) / 1000),
});

type Agent = Extract<Entered, { ok: true }>["agent"];
type Caller = { now: number; from: string | null };
/** The calls of agents that are under way in this program, wherever they go. */
const underWay = new UnderWay(limits.atOnce, 2 * limits.arrives);
/** The same for keys that have used up their share, which take no place from the others. */
const turnedAway = new UnderWay(limits.over.atOnce, 2 * limits.over.arrives);
/**
 * Lets in whoever has a good key, for that project if one is named, and runs the rest. Only so many
 * calls are in here at once, each of which has what was sent in the memory. The others are turned away
 * before anything of theirs is read. One whose key has used up its share gets to `run` as well, since
 * an agent is told that in its own way, and only as long as few of those are here.
 */
async function entry(
  request: Request,
  host: Host,
  project: string | null,
  { now, from }: Caller,
  run: (entered: Entered) => Promise<Response>,
): Promise<Response> {
  const [, key = ""] = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "") ?? [];
  const ask = { "www-authenticate": "Bearer" };
  if (!key) return no(401, "unauthorized", serveWords.noKey, ask);
  if (!looksLikeKey(key)) return no(401, "unauthorized", keyWords.unknown, ask);
  const hash = hashOf(key);
  const entered = await enters(host, hash, project, from, now);
  if (!entered.ok && entered.status !== 429) return turned(entered);
  const done = (entered.ok ? underWay : turnedAway).enters(hash);
  if (!done) return turned(entered.ok ? tooMany : entered);
  try {
    return await run(entered);
  } finally {
    done();
  }
}
/** The look at the key, which already writes. So it's the first to meet the end of the host's day. */
async function enters(host: Host, ...said: Parameters<Keys["enter"]>): Promise<Entered> {
  try {
    return await host.keys.enter(...said);
  } catch (error) {
    if (!(await host.spent?.(error))) throw error;
    host.failed(error);
    return today();
  }
}
/** A key can't go on in the middle of a call: it ended, or its day is used up. */
class Stopped extends Error {
  readonly turned: Turned;
  constructor(turned: Turned) {
    super(turned.why);
    this.turned = turned;
  }
}
/**
 * What takes more than its call paid as it came in is paid for here, before it runs. `project` is the
 * one it's for, where that is known.
 */
const payer =
  (host: Host, agent: Agent, project?: string): Pays =>
  async (cost) => {
    const done = await host.keys.spend(agent.key, cost, Date.now(), agent.projects);
    if (!done.ok) throw new Stopped(done);
    // The owner can have paused all agents while the rest of the call was on its way, or removed a
    // project from this key.
    agent.paused = !!done.paused;
    agent.projects = done.projects ?? agent.projects;
    if (project !== undefined && !agent.projects.includes(project)) throw new Stopped(elsewhere);
  };
/**
 * Stops a call whose key stopped working while the rest of what came with it was on its way. Whoever
 * has it can hold back the end for minutes. What came at once isn't looked at twice, since a host
 * counts each look as another request. Gives when the key was last looked at.
 */
async function still(pays: Pays, began: number): Promise<number> {
  const now = Date.now();
  if (now - began <= limits.seen) return began;
  await pays(prices.again);
  return now;
}
/** What was paid for one call to a project that only looks. */
const look: Paid = { read: prices.look.read, written: 0, bytes: 0 };
type Listens = { failed(error: unknown): void; lists(now: Listed): Promise<void> };
/** Who hears of what went wrong, and of what is new in a project. */
const listens = (host: Host): Listens => ({
  failed: (error) => host.failed(error),
  async lists(now) {
    // What was written counts all the same. The list is compared with each project now and then.
    try {
      await host.desk.lists(now);
    } catch (error) {
      host.failed(error);
    }
  },
});
/**
 * What the owner's rules for agents say, which are in no project. It's only a look, and the way in has
 * paid for that. A call that names no project of the key's gets what counts in all of them.
 */
async function ruled(host: Host, agent: Agent, call: unknown): Promise<string | undefined> {
  const { operation, payload, requestId } = Object(call) as Record<string, unknown>;
  if (operation !== "rules") return undefined;
  const { data, error } = tools.rules.safeParse(payload);
  if (!data) return refused("invalid", wrongInput(error, payload));
  const { document, projectId } = data;
  if (projectId !== undefined && !agent.projects.includes(projectId))
    return refused("unavailable", keyWords.elsewhere);
  const only = agent.projects.length === 1 ? agent.projects[0] : undefined;
  const { ok, ...said } = await host.desk.reads(projectId ?? only, document);
  const none = said.rules === null ? { says: cloudWords.rules } : {};
  return JSON.stringify({ ok, requestId, ...said, ...none });
}
/**
 * One call to one project. When it needs more than was paid for it, that is paid first and it's asked
 * again. When it fails, it's asked once more, as when the host let go of the project in the middle.
 * A write counts once by its request.
 */
async function asks(
  ask: (paid: Paid, seen: number) => ReturnType<ReturnType<Host["project"]>["asks"]>,
  pays: Pays,
  { paid, began }: { paid: Paid; began: number },
  { failed, lists }: Pick<Listens, "failed" | "lists">,
): Promise<string> {
  let has = paid;
  let seen = began;
  let first: unknown;
  for (let tries = 0; tries < 6; tries++) {
    try {
      const said = await ask(has, seen);
      if (typeof said === "string") return said;
      if ("reply" in said) {
        await lists(said.now);
        return said.reply;
      }
      if ("stopped" in said) throw new Stopped(said.stopped);
      const { needs } = said;
      const [written, bytes] = [needs.written - has.written, needs.bytes - has.bytes];
      seen = Date.now();
      await pays({ requests: 2, read: needs.read, written: written + 1, bytes });
      has = needs;
    } catch (error) {
      // Once a try has failed, nobody knows whether it counted, and that is what has to be said,
      // also when the key has ended since or can't pay for the next one.
      if (first) throw error instanceof Stopped ? first : error;
      if (error instanceof Stopped) throw error;
      first = error;
      failed(error);
      seen = Date.now();
      try {
        await pays({ ...has, requests: 2, written: has.written + 1 });
      } catch {
        throw first;
      }
    }
  }
  throw Error("A call needed more each time");
}
/** Pays for a write, which is any call that doesn't only look. */
async function forWrite(pays: Pays, operation: unknown): Promise<Paid> {
  if (looks(operation)) return look;
  const { bytes } = prices.write;
  await pays({ ...prices.write, written: prices.write.written + changes.write });
  return { ...look, written: changes.write, bytes };
}
const turned = ({ status, why, after }: Turned) => {
  if (status === 401) return no(401, "unauthorized", why, { "www-authenticate": "Bearer" });
  if (status === 429) return no(429, "limited", why, { "retry-after": String(after ?? 60) });
  return no(status, status === 404 ? "unavailable" : "forbidden", why);
};
/** What a program with agents says, in the way that all of them speak. */
async function spoken(request: Request, host: Host, caller: Caller): Promise<Response> {
  if (request.method !== "POST") return no(405, "invalid", serveWords.nothing, { allow: "POST" });
  const began = Date.now();
  return entry(request, host, null, caller, (entered) => tells(request, host, entered, began));
}
async function tells(request: Request, host: Host, entered: Entered, began: number) {
  const { most, arrives: within } = limits.over;
  const body = await callOf(request, entered.ok ? undefined : { most, within });
  if (body instanceof Response) return entered.ok ? body : turned(entered);
  const read = parsed(body, limits.values);
  if ("no" in read) return no(400, "invalid", read.no);
  const stops = (why: Turned) => {
    // An agent reads what a tool says, and its program may keep any other refusal to itself.
    const { id, method } = Object(read.value) as { id?: unknown; method?: unknown };
    const reason = ({ 404: "unavailable", 429: "limited" } as const)[Number(why.status)];
    if (!reason || method !== "tools/call" || id === undefined) return turned(why);
    const content = [{ type: "text", text: refused(reason, why.why) }];
    return json(200, JSON.stringify({ jsonrpc: "2.0", id, result: { content, isError: true } }));
  };
  if (!entered.ok) return stops(entered);
  const { agent } = entered;
  const pays = payer(host, agent);
  const to = listens(host);
  let said: Awaited<ReturnType<typeof speak>>;
  try {
    const seen = await still(pays, began);
    said = await speak(read.value, {
      ...{ agent, headers: request.headers, pays },
      tools: (several) => host.access.tools(agent.level, several),
      keyed: (project, prefix) => host.project(project).keyed(prefix),
      connects: () => host.desk.connects(agent.projects),
      failed: to.failed,
      async ask(project, call, prepaid) {
        try {
          if (!agent.projects.includes(project)) throw new Stopped(elsewhere);
          const rules = await ruled(host, agent, call.call);
          if (rules) return rules;
          const pays = payer(host, agent, project);
          const paid = prepaid ?? (await forWrite(pays, Object(call.call).operation));
          const ask = (has: Paid, at: number) => host.project(project).asks(agent, call, has, at);
          return await asks(ask, pays, { paid, began: seen }, to);
        } catch (error) {
          // It has others left, and hears of this one what it would hear at its next call.
          if (error instanceof Stopped && error.turned.status === 404)
            return refused("unavailable", error.turned.why);
          if (error instanceof Stopped) throw error;
          host.failed(error);
          if (await host.spent?.(error)) return refused("limited", serveWords.today);
          return refused("internal", serveWords.failed);
        }
      },
    });
  } catch (error) {
    if (error instanceof Stopped) return stops(error.turned);
    throw error;
  }
  return said.body === undefined
    ? new Response(null, { status: said.status, headers })
    : json(said.status, said.body);
}
/** A call by an agent. Its key is checked before what it sent is read. */
async function called(request: Request, host: Host, id: string, caller: Caller) {
  const began = Date.now();
  return entry(request, host, id, caller, (entered) => calls(request, host, id, entered, began));
}
async function calls(request: Request, host: Host, id: string, entered: Entered, began: number) {
  if (!entered.ok) return turned(entered);
  const body = await callOf(request);
  if (body instanceof Response) return body;
  const read = parsed(body, limits.values);
  if ("no" in read) return no(400, "invalid", read.no);
  const { success, data } = agentCall.safeParse(read.value);
  if (!success) return no(400, "invalid", "Send a call, and the session it comes from.");
  const { agent } = entered;
  const pays = payer(host, agent, id);
  try {
    const seen = await still(pays, began);
    const rules = await ruled(host, agent, data.call);
    if (rules) return json(200, rules);
    const paid = await forWrite(pays, Object(data.call).operation);
    const ask = (has: Paid, at: number) => host.project(id).asks(agent, data, has, at);
    return json(200, await asks(ask, pays, { paid, began: seen }, listens(host)));
  } catch (error) {
    if (error instanceof Stopped) return turned(error.turned);
    throw error;
  }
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
  const routes = ["GET keys/", "POST keys/", "POST keys/end", "POST keys/projects"];
  if (![...routes, "GET projects/"].includes(route))
    return no(404, "unavailable", serveWords.nothing);
  const head = await joined(request, host, sending, now);
  if (head instanceof Response) return head;
  const body = await signedBody(request, route.startsWith("GET") ? 0 : limits.key, head);
  if (body instanceof Response) return body;
  const gone = await goneSince(request, host, head);
  if (gone) return gone;
  if (route === "GET keys/") {
    // A Hub from before PH-181 doesn't ask for them, and takes no answer that has them.
    const asked = new URLSearchParams(sending.path.split("?")[1]).has("changes");
    const changes = asked ? { changes: await keys.changes(now) } : {};
    return json(200, JSON.stringify({ ok: true, keys: await keys.list(now), ...changes }));
  }
  if (route === "GET projects/")
    return json(200, JSON.stringify({ ok: true, projects: await host.desk.projects() }));
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  const said = (done: { ok: boolean; reason?: string }) =>
    json(done.ok ? 200 : done.reason === "removed" ? 401 : 409, JSON.stringify(done));
  if (route === "POST keys/end") {
    const { data } = endingKey.safeParse(read.value);
    if (!data) return no(400, "invalid", serveWords.ending);
    return said(await keys.end(data.id, head.key, now));
  }
  if (route === "POST keys/projects") {
    const { data } = changingKey.safeParse(read.value);
    if (!data) return no(400, "invalid", serveWords.changing);
    return said(await keys.change(data, head.key, now));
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

/**
 * What belongs to no single project: what is new in all of them, the owner's lists and rules, and what
 * each computer says of the others.
 */
const sizes: Record<string, number> = {
  "POST news": limits.news,
  "GET settings": 0,
  "PUT settings": limits.settings,
  "PUT rules": limits.rules,
  "GET says": 0,
  "POST says": limits.says,
};
async function aboutAll(
  request: Request,
  host: Host,
  route: string,
  sending: Sending,
  now: number,
) {
  const size = sizes[route];
  if (size === undefined) return no(404, "unavailable", serveWords.nothing);
  const head = await joined(request, host, sending, now);
  if (head instanceof Response) return head;
  const body = await signedBody(request, size, head);
  if (body instanceof Response) return body;
  const gone = await goneSince(request, host, head);
  if (gone) return gone;
  const { desk } = host;
  const { key } = head;
  const { address } = sending;
  const said = (done: { ok: boolean; reason?: string }) =>
    json(done.ok ? 200 : done.reason === "removed" ? 401 : 409, JSON.stringify(done));
  if (route === "GET settings") {
    return said({ ok: true, ...(await desk.settled()) });
  }
  if (route === "GET says") {
    const of = new URLSearchParams(sending.path.split("?")[1]).get("of") ?? undefined;
    return said({ ok: true, ...(await desk.said(of)) });
  }
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  const { value } = read;
  if (route === "POST news") {
    const { data } = asking.safeParse(value);
    if (!data) return no(400, "invalid", serveWords.which);
    const { news, due } = await host.news(data, key, address, now);
    if (!(await compares(host, due))) return said(news);
    return said((await host.news({}, key, address, now)).news);
  }
  if (route === "PUT settings") {
    const { data } = settled.safeParse(value);
    if (!data) return no(400, "invalid", serveWords.settings);
    const { lists, returns, copies } = data.settings.settings;
    const text = JSON.stringify({ lists, returns, copies });
    if (new TextEncoder().encode(text).length > limits.lists)
      return no(413, "large", serveWords.large);
    return said(await desk.sets(data, key, address));
  }
  if (route === "PUT rules") {
    const { data } = cloudRules.safeParse(value);
    if (!data) return no(400, "invalid", serveWords.rules);
    return said(await desk.rules(data, key, now));
  }
  const { data } = saying.safeParse(value);
  if (!data) return no(400, "invalid", serveWords.says);
  return said(await desk.says(data, key, address));
}

/** Asks the projects how far they are, and puts the list right. Says whether anything was wrong. */
async function compares(host: Host, due: Awaited<ReturnType<Host["news"]>>["due"]) {
  const wrong = await Promise.all(
    due.map(async (one) => {
      try {
        const is = await host.project(one.id).listed();
        return is !== "copying" && (await host.access.compared(one, is, Date.now()));
      } catch (error) {
        // Whoever reads that project hears what is wrong with it.
        host.failed(error);
        return false;
      }
    }),
  );
  return wrong.includes(true);
}

const most: Record<string, number> = {
  "GET ": 0,
  "GET newer": 0,
  "POST changes": limits.adding,
  "PUT copy": limits.part,
  "POST copied": limits.call,
  "POST moves": limits.call,
  "DELETE copy": 0,
  "DELETE ": 0,
  "POST pictures": limits.call,
  "PUT pictures": pictureLimits.one,
  "GET pictures": 0,
};
/** What a computer is called now. */
const nameOf = async (host: Host, computer: string): Promise<string> =>
  (await host.computers.list()).find(({ key }) => key === computer)?.name ?? "";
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
  // Whether it's still joined by the time it changes something, the way into the project asks. The
  // pictures have none of those.
  const gone = route.endsWith("pictures") && (await goneSince(request, host, head));
  if (gone) return gone;
  const query = new URLSearchParams(sending.path.split("?")[1]);
  const project = host.project(id);
  const number = (name: string, least: number) => {
    const value = Number(query.get(name) ?? Number.NaN);
    return Number.isSafeInteger(value) && value >= least ? value : undefined;
  };
  const answer = (done: { ok: boolean; reason?: string }) =>
    json(done.ok ? 200 : (statusOf[done.reason ?? ""] ?? 409), JSON.stringify(done));
  /** What a change came to. How the project is listed then isn't for the one that made it. */
  const changed = async (done: Moved, anew = false) => {
    if (!done.ok || !done.now) return answer(done);
    // Not until this is known too is a first copy complete, since keys are made for what is listed.
    if (anew) await host.desk.lists(done.now, true);
    else await listens(host).lists(done.now);
    return answer({ ok: true, ...{ at: done.at } });
  };
  if (route === "GET ") {
    const now = await project.stands();
    return answer(now.ok ? { ok: true, ...{ at: now.at } } : now);
  }
  if (route === "GET newer") {
    const [after, said, knows] = [number("after", 0), number("said", 0), number("format", 1)];
    if (after === undefined || said === undefined || knows === undefined)
      return no(400, "invalid", serveWords.number);
    const read = await project.page(after, said, knows);
    return "text" in read ? json(200, read.text) : answer(read);
  }
  if (route === "PUT copy") {
    const [from, knows] = [number("from", 1), number("format", 1)];
    if (from === undefined || knows === undefined) return no(400, "invalid", serveWords.number);
    const { data: what } = parts.safeParse(query.get("what") ?? "entries");
    const { data: instead, success } = replaced
      .optional()
      .safeParse(
        query.has("instead")
          ? [
              query.get("instead"),
              ...["seen", "seenSaid"].map((name) => number(name, 0)),
              query.get("home") ?? undefined,
            ]
          : undefined,
      );
    if (!what || !success) return no(400, "invalid", serveWords.number);
    if (from === 1 && !(await host.desk.hasRoom(id))) return no(507, "full", serveWords.projects);
    const by = { key: head.key, ...(instead ? { instead } : {}) };
    return answer(await project.copy(from, body, knows, what, by));
  }
  if (route === "DELETE copy") {
    const done = await project.stops(head.key);
    if (!done.ok) return answer(done);
    // The pictures of a complete one are still needed.
    if (done.all) await host.pictures(id).drop();
    return answer({ ok: true });
  }
  if (route === "DELETE ") {
    const done = await project.leaves(head.key);
    if (!done.ok) return answer(done);
    await host.pictures(id).drop();
    // When it stopped after the first step and is asked again, nothing is there to say whose it was.
    const home = done.home ?? {
      ...{ key: head.key, name: await nameOf(host, head.key), at: Date.now() },
    };
    await host.access.left(id, home, now);
    return answer({ ok: true });
  }
  if (route.endsWith("pictures") && route !== "POST pictures") {
    const digest = query.get("digest") ?? "";
    if (!/^[a-f0-9]{64}$/.test(digest)) return no(400, "invalid", serveWords.picture);
    if (route === "PUT pictures") {
      // Only for a project that is here, so that none are left of one that isn't.
      const before = await project.stands();
      if (!before.ok) return answer(before);
      const done = await host.pictures(id).put(digest, body);
      const after = await project.stands();
      if (after.ok || after.reason !== "gone") return answer(done);
      // It was deleted meanwhile, maybe before this one was stored.
      await host.pictures(id).drop();
      return answer(after);
    }
    const found = await host.pictures(id).get(digest);
    if (!found.ok) return answer(found);
    return new Response(found.bytes as Uint8Array<ArrayBuffer>, {
      headers: { ...headers, "content-type": "application/octet-stream" },
    });
  }
  const read = parsed(body);
  if ("no" in read) return no(400, "invalid", read.no);
  const { value } = read;
  if (route === "POST changes")
    return changed(await twice(host, () => project.add(value, head.key)));
  if (route === "POST pictures") {
    const { data } = pictures.safeParse(value);
    if (!data) return no(400, "invalid", serveWords.picture);
    return answer({ ok: true, ...{ misses: await host.pictures(id).misses(data.digests) } });
  }
  if (route === "POST moves") {
    const by = { key: head.key, name: await nameOf(host, head.key) };
    return changed(await project.moves(value, by));
  }
  if (!(await host.desk.hasRoom(id))) return no(507, "full", serveWords.projects);
  // A computer asks again until it hears that all is there, so this isn't missed for good.
  return changed(await project.finish(value, head.key, sending.address), true);
}
/**
 * The copy that another one takes the place of, how far the owner's computer saw it, and which
 * computer had it to itself then.
 */
const replaced = z
  .tuple([z.uuid(), z.int(), z.int(), computerKey.optional()])
  .transform(([id, revision, said, home]) => ({ id, revision, said, ...(home ? { home } : {}) }));
/** What a part of a first copy has in it. */
const parts = z.enum(["entries", "messages", "written"]);
const pictures = z.strictObject({
  digests: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .array()
    .max(pictureLimits.asked),
});
const statusOf: Record<string, number> = {
  gone: 404,
  removed: 401,
  invalid: 400,
  damaged: 500,
  older: 426,
  newer: 426,
  full: 507,
};
