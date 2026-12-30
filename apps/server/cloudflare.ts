import {
  DurableObject,
  type DurableObjectNamespace,
  type DurableObjectState,
  type DurableObjectStorage,
} from "cloudflare:workers";
import type { Level } from "../../packages/contracts/server";
import { AccessStore } from "./access";
import type { Computers } from "./computers";
import type { Desk } from "./desk";
import { doorOf, type ProjectDoor } from "./door";
import type { Keys } from "./keys";
import { PictureStore } from "./pictures";
import { ProjectStore } from "./project";
import { type Host, serve, serveWords } from "./serve";
import { isSpent } from "./spent";
import type { Row, Storage, Value } from "./storage";

/*
 * The server on Cloudflare: its storage and its way in, and the only file that knows Cloudflare. Each
 * project is an object of its own there, with its own SQLite, and so is the store for access. The
 * rules run in a project's object and never in the Worker, which has 10 ms on the free plan.
 */
export function storageOf(
  storage: Pick<DurableObjectStorage, "sql" | "transactionSync" | "deleteAll">,
): Storage {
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
    empties() {
      // It's gone from here on. That it's stored too comes later, and no answer leaves before that.
      storage.deleteAll().catch(() => {});
    },
    get size() {
      return storage.sql.databaseSize;
    },
  };
}

export type Env = {
  PROJECT: DurableObjectNamespace<HubProject>;
  PICTURES: DurableObjectNamespace<HubPictures>;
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
  /** The way into it for whoever was let in a moment ago. */
  #door(id: string) {
    const access = accessOf(this.env);
    return doorOf(this.store(id), {
      isIn: (computer) => access.isIn(computer),
      spend: (...said) => access.spend(...said),
    });
  }
  stands(id: string) {
    return this.store(id).stands();
  }
  asks(id: string, ...said: Parameters<ProjectDoor["asks"]>) {
    return this.#door(id).asks(...said);
  }
  listed(id: string) {
    return this.store(id).listed();
  }
  keyed(id: string, prefix: string) {
    return this.store(id).keyed(prefix);
  }
  add(id: string, input: unknown, key: string) {
    return this.#door(id).add(input, key);
  }
  page(id: string, ...said: Parameters<ProjectStore["page"]>) {
    return this.store(id).page(...said);
  }
  copy(id: string, ...said: Parameters<ProjectStore["copy"]>) {
    return this.#door(id).copy(...said);
  }
  finish(id: string, ...said: Parameters<ProjectStore["finish"]>) {
    return this.#door(id).finish(...said);
  }
  moves(id: string, ...said: Parameters<ProjectStore["moves"]>) {
    return this.#door(id).moves(...said);
  }
  stops(id: string, key: string) {
    return this.#door(id).stops(key);
  }
  leaves(id: string, key: string) {
    return this.#door(id).leaves(key);
  }
}
/** The pictures of a project, by the same name. */
export class HubPictures extends DurableObject<Env> {
  readonly #store = new PictureStore(storageOf(this.ctx.storage));
  misses(digests: readonly string[]) {
    return this.#store.misses(digests);
  }
  put(digest: string, bytes: Uint8Array) {
    return this.#store.put(digest, bytes);
  }
  get(digest: string) {
    return this.#store.get(digest);
  }
  drop() {
    return this.#store.drop();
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
  changeKey(...said: Parameters<Keys["change"]>) {
    return this.#store.keys.change(...said);
  }
  keyChanges(...said: Parameters<Keys["changes"]>) {
    return this.#store.keys.changes(...said);
  }
  spend(...said: Parameters<Keys["spend"]>) {
    return this.#store.keys.spend(...said);
  }
  keys(...said: Parameters<Keys["list"]>) {
    return this.#store.keys.list(...said);
  }
  news(...said: Parameters<AccessStore["news"]>) {
    return this.#store.news(...said);
  }
  lists(...said: Parameters<Desk["lists"]>) {
    return this.#store.desk.lists(...said);
  }
  compared(...said: Parameters<AccessStore["compared"]>) {
    return this.#store.compared(...said);
  }
  tries(now: number) {
    return this.#store.desk.tries(now);
  }
  left(...said: Parameters<AccessStore["left"]>) {
    return this.#store.left(...said);
  }
  projects() {
    return this.#store.desk.projects();
  }
  hasRoom(...said: Parameters<Desk["hasRoom"]>) {
    return this.#store.desk.hasRoom(...said);
  }
  settled() {
    return this.#store.desk.settled();
  }
  sets(...said: Parameters<Desk["sets"]>) {
    return this.#store.desk.sets(...said);
  }
  rules(...said: Parameters<Desk["rules"]>) {
    return this.#store.desk.rules(...said);
  }
  reads(...said: Parameters<Desk["reads"]>) {
    return this.#store.desk.reads(...said);
  }
  connects(...said: Parameters<Desk["connects"]>) {
    return this.#store.desk.connects(...said);
  }
  says(...said: Parameters<Desk["says"]>) {
    return this.#store.desk.says(...said);
  }
  said(...said: Parameters<Desk["said"]>) {
    return this.#store.desk.said(...said);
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

const accessOf = ({ ACCESS }: Pick<Env, "ACCESS">) => ACCESS.get(ACCESS.idFromName("access"));
/** What the addresses are served from, in this environment. */
export function hostOf(env: Env): Host {
  const { PROJECT, PICTURES } = env;
  const access = accessOf(env);
  return {
    ...{ access, computers: access, desk: access },
    news: (...said) => access.news(...said),
    keys: {
      enter: (...said) => access.enter(...said),
      spend: (...said) => access.spend(...said),
      make: (...said) => access.makeKey(...said),
      end: (...said) => access.endKey(...said),
      change: (...said) => access.changeKey(...said),
      list: (...said) => access.keys(...said),
      changes: (...said) => access.keyChanges(...said),
    },
    project(id) {
      const object = PROJECT.get(PROJECT.idFromName(id));
      return {
        stands: () => object.stands(id),
        listed: () => object.listed(id),
        asks: (...said) => object.asks(id, ...said),
        keyed: (prefix) => object.keyed(id, prefix),
        add: (input, key) => object.add(id, input, key),
        page: (...said) => object.page(id, ...said),
        copy: (...said) => object.copy(id, ...said),
        finish: (...said) => object.finish(id, ...said),
        moves: (...said) => object.moves(id, ...said),
        stops: (key) => object.stops(id, key),
        leaves: (key) => object.leaves(id, key),
      };
    },
    pictures: (id) => PICTURES.get(PICTURES.idFromName(id)),
    spent: (error) =>
      isSpent(error, { writes: () => access.tries(Date.now()), reads: () => access.isIn("") }),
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
