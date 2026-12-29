import { AccessStore } from "../../../apps/server/access";
import type { Desk } from "../../../apps/server/desk";
import { type Asks, doorOf } from "../../../apps/server/door";
import { PictureStore } from "../../../apps/server/pictures";
import { ProjectStore } from "../../../apps/server/project";
import { type Host, serve } from "../../../apps/server/serve";
import type { Storage } from "../../../apps/server/storage";
import { tools } from "../../../packages/contracts/clients";
import { format } from "../../../packages/contracts/format";
import type { NewKey } from "../../../packages/contracts/keys";
import type { Adding, Listed, Shared } from "../../../packages/contracts/sync";
import { nothing } from "../../../packages/core/synced";
import {
  type ComputerKey,
  codeFor,
  newComputerKey,
  signedHeaders,
} from "../../../packages/platform/signing";
import { allNewer, computer, parts, shared } from "./computer";
import { keyWith } from "./keys";
import { type Original, packed } from "./original";
import { ownerDoes } from "./owner";

type Values = Record<string, unknown>;
// Replies are looked at in the tests, which say what has to be in them.
// biome-ignore lint/suspicious/noExplicitAny: A reply has whatever its tool gives.
export type Reply = any;
const usual = "https://hub.example";

/** What came back, when it has to have worked. */
export function good(reply: Reply): Reply {
  if (reply.ok) return reply;
  throw Error(JSON.stringify(reply));
}
/**
 * One joined computer and agents that speak with a server as their programs do, wherever it runs.
 * `ask` gives it a request, and `revision` says how far a project is.
 */
export function talking({
  address,
  desk,
  ask,
  revision,
}: {
  address: string;
  desk: ComputerKey;
  ask(request: Request, from?: string): Promise<Response>;
  revision(project: string): number | undefined | Promise<number | undefined>;
}) {
  /** A signed request of a computer, and what came back. */
  async function signed(
    method: string,
    path: string,
    value?: object | Uint8Array<ArrayBuffer>,
    by: ComputerKey = desk,
  ): Promise<Reply> {
    const body = value && !(value instanceof Uint8Array) ? JSON.stringify(value) : value;
    const now = Date.now();
    const headers = signedHeaders(by, { method, address, path }, Buffer.from(body ?? ""), now);
    const more = { method, headers, ...(body === undefined ? {} : { body }) };
    const reply = await ask(new Request(address + path, more));
    return { status: reply.status, ...(await reply.json()) };
  }
  const me = computer(desk, address);
  /** The owner's lists, how many returns, and whether agents are paused, on top of what is there. */
  async function shares(more: Parameters<typeof shared>[0] = {}) {
    const { settings, passed } = good(await signed("GET", "/v1/settings"));
    const { n = 0, ...had } = settings?.settings ?? {};
    const next = me.shares(
      address,
      shared({ ...had, ...more, n: n + 1 }),
      settings && { settings, passed },
    );
    return good(await signed("PUT", "/v1/settings", next));
  }
  /** Sends what a computer signed of a copy, and that this is what it has. */
  async function ends(id: string, texts: string[], messages: string[] = [], by = me) {
    const path = `/v1/projects/${id}`;
    const end = by.ends(id, texts, messages);
    const wrote = [JSON.stringify(by.wrote(id, nothing, end.to))];
    const part = new Uint8Array(packed(wrote));
    good(await signed("PUT", `${path}/copy?from=1&format=${format}&what=written`, part, by));
    return signed("POST", `${path}/copied`, end, by);
  }
  const joins = (by: ComputerKey, name: string) => signed("POST", "/v1/computers", { name }, by);

  /** What a program sends for an agent, and what came back. */
  async function posted(
    key: string,
    body: unknown,
    headers: Record<string, string> = {},
    from?: string,
  ): Promise<Reply> {
    const sent = {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    };
    const reply = await ask(new Request(`${address}/mcp`, sent), from);
    const text = await reply.text();
    return { status: reply.status, headers: reply.headers, ...(text ? JSON.parse(text) : {}) };
  }
  const speaks = (key: string, method: string, params: Values = {}, from?: string) =>
    posted(key, { jsonrpc: "2.0", id: 1, method, params }, {}, from);

  return {
    ...{ desk, me, address, signed, joins, posted, speaks, shares, ends },
    /** Sends a whole project, as its computer does. */
    async copies(from: Original, more: Partial<Shared> = {}) {
      await shares(more);
      const texts = from.texts();
      const path = `/v1/projects/${from.id}`;
      await signed("PUT", `${path}/copy?from=1&format=${format}`, new Uint8Array(packed(texts)));
      good(await ends(from.id, texts));
    },
    /** Sends what was done to a project on its computer since, as one change. */
    async sends(from: Original): Promise<Reply> {
      const path = `/v1/projects/${from.id}`;
      const { at } = good(await signed("GET", path));
      return signed(
        "POST",
        `${path}/changes`,
        me.adds(from.id, at, from.texts().slice(at.revision)),
      );
    },
    /** All of a project, as a computer that has nothing of it reads it. */
    async reads(id: string, by = desk) {
      const all = parts();
      let next = all.next();
      while (!next.done) {
        const [after, said] = next.value;
        const query = `after=${after}&said=${said}&format=${format}`;
        const path = `/v1/projects/${id}/newer?${query}`;
        next = all.next(await signed("GET", path, undefined, by));
      }
      return next.value;
    },
    /** Sends one change of the owner's, on top of what is there. */
    async does(id: string, change: Adding): Promise<Reply> {
      return signed("POST", `/v1/projects/${id}/changes`, change);
    },
    /** Makes a key on the computer, and an agent that calls tools with it in one session. */
    async agent(more: Partial<NewKey> = {}) {
      const { key, sent } = keyWith(Date.now(), more);
      const made = await signed("POST", "/v1/keys", sent);
      if (!made.ok) throw Error(made.why);
      const inSession = (session: string | undefined) => {
        const call = async (name: string, args: Values = {}): Promise<Reply> => {
          const given = { ...(session === undefined ? {} : { session }), ...args };
          const reply = await speaks(key, "tools/call", { name, arguments: given });
          if (!reply.result) throw Error(JSON.stringify(reply));
          const said = JSON.parse(reply.result.content[0].text);
          if (reply.result.isError === said.ok) throw Error("The result says otherwise");
          return said;
        };
        /** The same with a request ID, and with the revision that the project is at. */
        const writes = async (
          name: keyof typeof tools,
          args: Values = {},
          requestId: string = crypto.randomUUID(),
        ) => {
          const at = sent.projects[0] ?? "";
          const now = await revision(at);
          const seen = "expectedRevision" in tools[name].shape ? { expectedRevision: now } : {};
          if (name !== "desktop") return call(name, { requestId, ...seen, ...args });
          const input = { projectId: at, requestId, expectedRevision: now, action: args };
          return call(name, { method: "work", input });
        };
        return Object.assign(call, { writes, in: inSession, key, id: String(made.id), sent });
      };
      return inSession(crypto.randomUUID());
    },
  };
}
/** The list of projects as a computer gets it. */
const listedIn = (all: Desk): Listed[] => all.news({}, "", usual, [], Date.now()).projects;
/** What a call took from the host. */
export type Took = { requests: number; read: number; written: number };
const less = (a: Took, b: Took): Took => ({
  requests: a.requests - b.requests,
  ...{ read: a.read - b.read, written: a.written - b.written },
});
/**
 * A server with one joined computer, in memory, and agents that speak with it as their programs do.
 * Each call by an agent has to have paid for what it took (ADR 0094), in every test that uses this.
 */
export async function cloud(make: () => Storage, address = usual) {
  const desk = newComputerKey();
  const kept = new Map<string, Storage>();
  const storage = (name: string) => {
    const at = kept.get(name) ?? make();
    kept.set(name, at);
    return at;
  };
  let stores = new Map<string, ProjectStore>();
  let access = new AccessStore(storage("access"), codeFor(desk.key));
  const failures: unknown[] = [];
  const project = (id: string) => {
    const store = stores.get(id) ?? new ProjectStore(storage(id), id);
    stores.set(id, store);
    return store;
  };
  const pictures = (id: string) => new PictureStore(storage(`${id} pictures`));
  let requests = 0;
  /** Whatever the way in asks of a store is a request to it on Cloudflare. */
  const counted = <T extends object>(store: T): T =>
    new Proxy(store, {
      get: (of, name) => {
        const run = Reflect.get(of, name, of);
        if (typeof run !== "function") return run;
        return (...given: unknown[]) => {
          requests++;
          const said = run.apply(of, given);
          // Turning somebody away is a request that nobody pays for, here as at the door.
          if (name === "spend" && !said.ok) requests--;
          return said;
        };
      },
    });
  const asked: Asks = {
    isIn: (computer) => access.computers.isIn(computer),
    spend: (...said) => counted(access.keys).spend(...said),
  };
  const goes: { spent?: Host["spent"]; pictures?: (() => void) | undefined } = {};
  const host = (): Host => ({
    ...{ access: counted(access), keys: counted(access.keys), computers: access.computers },
    ...{ desk: counted(access.desk), news: (...said) => access.news(...said) },
    project: (id) => counted(doorOf(project(id), asked)),
    pictures: (id) => {
      goes.pictures?.();
      return pictures(id);
    },
    ...(goes.spent ? { spent: goes.spent } : {}),
    failed: (error) => failures.push(error),
  });
  /** What everything here took so far, and what all keys paid. */
  const took = (): Took => {
    const all = [...kept.values()].map(({ used }) => used);
    const sum = (what: "read" | "written") => all.reduce((n, used) => n + used[what], 0);
    return { requests, read: sum("read"), written: sum("written") };
  };
  const paid = (): Took => {
    const [row] = storage("access").run("SELECT what FROM used WHERE one=1");
    return JSON.parse(String(row?.what)).all;
  };
  let at = 0;
  /** Runs one call, and throws when it took more than it paid. Not where several run at once. */
  async function pays<T extends { status: number }>(run: () => Promise<T>): Promise<T> {
    const [had, before] = [paid(), took()];
    const alone = at++ === 0;
    let done: T;
    try {
      done = await run();
    } finally {
      at--;
    }
    if (!alone || at || [401, 403, 429].includes(done.status)) return done;
    const [now, after] = [took(), paid()];
    const [cost, spent] = [less(now, before), less(after, had)];
    server.last = { took: cost, paid: spent };
    // A new day began in the middle of a test.
    if (spent.requests <= 0) return done;
    for (const what of ["requests", "read", "written"] as const)
      if (cost[what] > spent[what])
        throw Error(`It took ${JSON.stringify(cost)} and paid ${JSON.stringify(spent)}`);
    return done;
  }
  const agents = talking({
    ...{ address, desk },
    ask: (request, from) => {
      const run = () => serve(request, host(), Date.now(), from);
      return new URL(request.url).pathname === "/mcp" ? pays(run) : run();
    },
    revision: (id) => project(id).look()?.revision,
  });
  await agents.joins(desk, "Desk");
  const server = {
    ...agents,
    /** What the server says to a request, whoever sends it. */
    ask: (request: Request, now = Date.now()) => serve(request, host(), now),
    /** What the last call by an agent took, and what it paid. */
    last: undefined as { took: Took; paid: Took } | undefined,
    ...{ project, pictures, failures, storage },
    keys: () => access.keys,
    about: () => access.desk,
    /** What the owner does now on the computer, signed, and the ID of what it creates. */
    owner: (id: string, action: object) => ownerDoes(agents.me, allNewer(project(id)), id, action),
    lists: (id: string) => listedIn(access.desk).find((one) => one.id === id),
    /** Keeps what a store has now, and gives what puts it back there, as a host does with a backup. */
    keeps(name: string) {
      const at = storage(name);
      const sql =
        "SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'";
      const tables = at.run(sql).map((one) => ({ name: String(one.name), sql: String(one.sql) }));
      const all = tables.map((one) => ({ ...one, rows: at.run(`SELECT * FROM "${one.name}"`) }));
      return () => {
        at.empties();
        for (const { name, sql, rows } of all) {
          at.run(sql);
          for (const row of rows) {
            const values = Object.values(row);
            at.run(`INSERT INTO "${name}" VALUES(${values.map(() => "?")})`, ...values);
          }
        }
        stores = new Map();
      };
    },
    /** What goes wrong in the host, when a test says so, and whether its day is used up. */
    goes,
    /** The host lets go of the projects, and not of the store for access. */
    cold() {
      stores = new Map();
    },
    /** Everything in memory goes, as when the host lets go of the server. */
    restart() {
      stores = new Map();
      access = new AccessStore(storage("access"));
    },
  };
  return server;
}
export type Cloud = Awaited<ReturnType<typeof cloud>>;
/** An agent with a key, in one session. */
export type Agent = Awaited<ReturnType<Cloud["agent"]>>;
