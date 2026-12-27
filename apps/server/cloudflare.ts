import {
  DurableObject,
  type DurableObjectNamespace,
  type DurableObjectState,
  type DurableObjectStorage,
} from "cloudflare:workers";
import type { z } from "zod";
import type { agentCall, Level } from "../../packages/contracts/server";
import { AccessStore } from "./access";
import type { Computers } from "./computers";
import type { Keys } from "./keys";
import type { Paid } from "./meter";
import { type Agent, ProjectStore } from "./project";
import { type Host, serve, serveWords } from "./serve";
import type { Row, Storage, Value } from "./storage";

/*
 * The server on Cloudflare: its storage and its way in, and the only file that knows Cloudflare. Each
 * project is an object of its own there, with its own SQLite, and so is the store for access. The
 * rules run in a project's object and never in the Worker, which has 10 ms on the free plan.
 */
export function storageOf(storage: Pick<DurableObjectStorage, "sql" | "transactionSync">): Storage {
  const used = { read: 0, written: 0 };
  return {
    used,
    run(sql, ...values) {
      const cursor = storage.sql.exec(sql, ...values);
      const all = cursor.toArray();
      used.read += cursor.rowsRead;
      used.written += cursor.rowsWritten;
      // Bytes come as an ArrayBuffer, and everything else as it is.
      for (const row of all)
        for (const [name, value] of Object.entries(row))
          if (value instanceof ArrayBuffer) row[name] = new Uint8Array(value);
      return all as Row[] as { [name: string]: Value }[];
    },
    once: (write) => storage.transactionSync(write),
    get size() {
      return storage.sql.databaseSize;
    },
  };
}

export type Env = {
  PROJECT: DurableObjectNamespace<HubProject>;
  ACCESS: DurableObjectNamespace<HubAccess>;
  /** The code of the first computer, which the owner puts in the settings (B103). */
  HUB_SETUP_CODE?: string;
};
export class HubProject extends DurableObject<Env> {
  #kept: { id: string; store: ProjectStore } | undefined;
  /** The object's name is the project's ID, and whoever calls says it. */
  protected store(id: string) {
    if (this.#kept?.id !== id)
      this.#kept = { id, store: new ProjectStore(storageOf(this.ctx.storage), id) };
    return this.#kept.store;
  }
  stands(id: string) {
    return this.store(id).stands();
  }
  ask(id: string, agent: Agent, call: z.infer<typeof agentCall>, paid?: Paid) {
    return this.store(id).asks(agent, call, paid);
  }
  keyed(id: string, prefix: string) {
    return this.store(id).keyed(prefix);
  }
  change(id: string, input: unknown) {
    return this.store(id).change(input);
  }
  configure(id: string, input: unknown) {
    return this.store(id).configure(input);
  }
  after(id: string, revision: number, knows: number) {
    return this.store(id).after(revision, knows);
  }
  copy(id: string, from: number, packed: Uint8Array, knows: number) {
    return this.store(id).copy(from, packed, knows);
  }
  finish(id: string, input: unknown) {
    return this.store(id).finish(input);
  }
}
export class HubAccess extends DurableObject<Env> {
  readonly #store: AccessStore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#store = new AccessStore(storageOf(ctx.storage), env.HUB_SETUP_CODE);
  }
  tools(level: Level, several: boolean) {
    return this.#store.tools(level, several);
  }
  enter(...said: Parameters<Keys["enter"]>) {
    return this.#store.keys.enter(...said);
  }
  makeKey(...said: Parameters<Keys["make"]>) {
    return this.#store.keys.make(...said);
  }
  endKey(...said: Parameters<Keys["end"]>) {
    return this.#store.keys.end(...said);
  }
  spend(...said: Parameters<Keys["spend"]>) {
    return this.#store.keys.spend(...said);
  }
  keys(...said: Parameters<Keys["list"]>) {
    return this.#store.keys.list(...said);
  }
  arrived(...said: Parameters<Keys["arrived"]>) {
    return this.#store.keys.arrived(...said);
  }
  projects() {
    return this.#store.keys.projects();
  }
  signed(...said: Parameters<Computers["signed"]>) {
    return this.#store.computers.signed(...said);
  }
  join(...said: Parameters<Computers["join"]>) {
    return this.#store.computers.join(...said);
  }
  waiting(...said: Parameters<Computers["waiting"]>) {
    return this.#store.computers.waiting(...said);
  }
  approve(...said: Parameters<Computers["approve"]>) {
    return this.#store.computers.approve(...said);
  }
  remove(...said: Parameters<Computers["remove"]>) {
    return this.#store.computers.remove(...said);
  }
  isIn(key: string) {
    return this.#store.computers.isIn(key);
  }
  list() {
    return this.#store.computers.list();
  }
}

/** What the addresses are served from, in this environment. */
export function hostOf({ PROJECT, ACCESS }: Env): Host {
  const access = ACCESS.get(ACCESS.idFromName("access"));
  return {
    ...{ access, computers: access },
    keys: {
      enter: (...said) => access.enter(...said),
      spend: (...said) => access.spend(...said),
      make: (...said) => access.makeKey(...said),
      end: (...said) => access.endKey(...said),
      list: (...said) => access.keys(...said),
      arrived: (...said) => access.arrived(...said),
      projects: () => access.projects(),
    },
    project(id) {
      const object = PROJECT.get(PROJECT.idFromName(id));
      return {
        stands: () => object.stands(id),
        asks: (agent, call, paid) => object.ask(id, agent, call, paid),
        keyed: (prefix) => object.keyed(id, prefix),
        change: (input) => object.change(id, input),
        configure: (input) => object.configure(id, input),
        after: (revision, knows) => object.after(id, revision, knows),
        copy: (from, packed, knows) => object.copy(id, from, packed, knows),
        finish: (input) => object.finish(id, input),
      };
    },
    failed: (error) => console.error(error instanceof Error ? error.name : "failed"),
  };
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Cloudflare answers without encryption too. A key that came that way was open to read.
    const { protocol, hostname } = new URL(request.url);
    if (protocol !== "https:" && hostname !== "127.0.0.1")
      return new Response(serveWords.nothing, { status: 403 });
    // Cloudflare writes this one itself, over whatever a request brings.
    const from = request.headers.get("cf-connecting-ip") ?? undefined;
    return serve(request, hostOf(env), Date.now(), from);
  },
};
