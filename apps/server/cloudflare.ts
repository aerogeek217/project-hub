import {
  DurableObject,
  type DurableObjectNamespace,
  type DurableObjectState,
  type DurableObjectStorage,
} from "cloudflare:workers";
import type { z } from "zod";
import type { agentCall } from "../../packages/contracts/server";
import { AccessStore } from "./access";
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
  };
}

export type Env = {
  PROJECT: DurableObjectNamespace<HubProject>;
  ACCESS: DurableObjectNamespace<HubAccess>;
};
export class HubProject extends DurableObject<Env> {
  #kept: { id: string; store: ProjectStore } | undefined;
  /** The object's name is the project's ID, and whoever calls says it. */
  #store(id: string) {
    if (this.#kept?.id !== id)
      this.#kept = { id, store: new ProjectStore(storageOf(this.ctx.storage), id) };
    return this.#kept.store;
  }
  stands(id: string) {
    return this.#store(id).stands();
  }
  ask(id: string, agent: Agent, call: z.infer<typeof agentCall>) {
    return this.#store(id).ask(agent, call);
  }
  change(id: string, input: unknown) {
    return this.#store(id).change(input);
  }
  configure(id: string, input: unknown) {
    return this.#store(id).configure(input);
  }
  after(id: string, revision: number, knows: number) {
    return this.#store(id).after(revision, knows);
  }
  copy(id: string, from: number, packed: Uint8Array, knows: number) {
    return this.#store(id).copy(from, packed, knows);
  }
  finish(id: string, input: unknown) {
    return this.#store(id).finish(input);
  }
}
export class HubAccess extends DurableObject<Env> {
  readonly #store: AccessStore;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#store = new AccessStore(storageOf(ctx.storage));
  }
  enter(hash: string, projectId: string, now: number) {
    return this.#store.enter(hash, projectId, now);
  }
}

/** What the addresses are served from, in this environment. */
export const hostOf = ({ PROJECT, ACCESS }: Env): Host => ({
  access: ACCESS.get(ACCESS.idFromName("access")),
  project(id) {
    const object = PROJECT.get(PROJECT.idFromName(id));
    return {
      stands: () => object.stands(id),
      ask: (agent, call) => object.ask(id, agent, call),
      change: (input) => object.change(id, input),
      configure: (input) => object.configure(id, input),
      after: (revision, knows) => object.after(id, revision, knows),
      copy: (from, packed, knows) => object.copy(id, from, packed, knows),
      finish: (input) => object.finish(id, input),
    };
  },
  computer: async () => undefined,
  failed: (error) => console.error(error instanceof Error ? error.name : "failed"),
});
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // Cloudflare answers without encryption too. A key that came that way was open to read.
    const { protocol, hostname } = new URL(request.url);
    if (protocol !== "https:" && hostname !== "127.0.0.1")
      return new Response(serveWords.nothing, { status: 403 });
    return serve(request, hostOf(env));
  },
};
