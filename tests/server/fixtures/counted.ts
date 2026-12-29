import type { DurableObjectNamespace, DurableObjectState } from "cloudflare:workers";
import server, {
  HubAccess as Access,
  type Env,
  HubProject as Project,
} from "../../../apps/server/cloudflare";

export { HubPictures } from "../../../apps/server/cloudflare";

import { limits } from "../../../apps/server/limits";
import type { ProjectStore } from "../../../apps/server/project";

/*
 * The server as real.ts starts it, with one more address that says what its storage counted since
 * somebody last asked. The numbers are the program's, so they are what Cloudflare would count.
 */
type Cursor = { rowsRead: number; rowsWritten: number };
const done: { sql: string; cursor: Cursor }[] = [];
let objects = 0;
let patched = false;
/** Keeps what each statement counts. A cursor knows it once it was read to its end. */
function count(ctx: DurableObjectState) {
  if (patched) return;
  patched = true;
  const sql = Object.getPrototypeOf(ctx.storage.sql);
  const { exec } = sql;
  sql.exec = function (query: string, ...values: unknown[]) {
    const cursor = exec.call(this, query, ...values);
    done.push({ sql: query, cursor });
    return cursor;
  };
}
/** Each call from the way in to an object is one request to that object. */
const counted = <T>(names: DurableObjectNamespace<T>): DurableObjectNamespace<T> => ({
  idFromName: (name) => names.idFromName(name),
  get: (id) =>
    new Proxy(names.get(id), {
      get:
        (object, method) =>
        (...given: unknown[]) => {
          objects++;
          return (object as Record<PropertyKey, (...of: unknown[]) => unknown>)[method]?.(...given);
        },
    }),
});
export class HubProject extends Project {
  constructor(ctx: DurableObjectState, env: Env) {
    count(ctx);
    super(ctx, env);
  }
  /** Many calls, for a test that needs a project with much in it: as many at once as it takes. */
  async many(id: string, all: [string, ...Parameters<ProjectStore["asks"]>][]) {
    const done: unknown[] = [];
    const one = async ([, ...rest]: [string, ...Parameters<ProjectStore["asks"]>]) => {
      const said = await this.store(id).asks(...rest);
      return typeof said === "object" && "reply" in said ? said.reply : said;
    };
    for (let at = 0; at < all.length; at += limits.atOnce.key)
      done.push(...(await Promise.all(all.slice(at, at + limits.atOnce.key).map(one))));
    return done;
  }
  /** What the project says that it takes of the memory, which decides how much can be written. */
  weighs(id: string) {
    return this.store(id).weight;
  }
  /** How large the storage says it is before, in and after a write of a megabyte that is taken back. */
  sizes(): [before: number, within: number, after: number] {
    const { storage } = this.ctx;
    const before = storage.sql.databaseSize;
    let within = 0;
    try {
      storage.transactionSync(() => {
        storage.sql.exec("CREATE TABLE large(what BLOB)");
        storage.sql.exec("INSERT INTO large VALUES(?)", new Uint8Array(1_000_000));
        within = storage.sql.databaseSize;
        throw Error("Taken back");
      });
    } catch {}
    return [before, within, storage.sql.databaseSize];
  }
}
export class HubAccess extends Access {
  constructor(ctx: DurableObjectState, env: Env) {
    count(ctx);
    super(ctx, env);
  }
  /** What all keys paid today. */
  paid(): Counted["paid"] {
    const [row] = this.ctx.storage.sql.exec("SELECT what FROM used WHERE one=1").toArray();
    return JSON.parse(String(row?.what)).all;
  }
}
export type Counted = {
  read: number;
  written: number;
  requests: number;
  /** What all keys paid so far today. */
  paid: { requests: number; read: number; written: number };
  /** The same for each statement. */
  each: Record<string, { times: number; read: number; written: number }>;
};
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/many") {
      const { id, calls } = (await request.json()) as { id: string; calls: never };
      const object = env.PROJECT.get(env.PROJECT.idFromName(id));
      return Response.json(await (object as unknown as HubProject).many(id, calls));
    }
    if (pathname === "/sizes") {
      const object = env.PROJECT.get(env.PROJECT.idFromName(await request.text()));
      return Response.json(await (object as unknown as HubProject).sizes());
    }
    if (pathname === "/weight") {
      const id = await request.text();
      const object = env.PROJECT.get(env.PROJECT.idFromName(id));
      return Response.json(await (object as unknown as HubProject).weighs(id));
    }
    if (pathname === "/clean") {
      (globalThis as unknown as { gc(): void }).gc();
      return new Response();
    }
    if (pathname !== "/counted")
      return server.fetch(request, {
        ...env,
        PROJECT: counted(env.PROJECT),
        ACCESS: counted(env.ACCESS),
      });
    const access = env.ACCESS.get(env.ACCESS.idFromName("access")) as unknown as HubAccess;
    const [ran, requests] = [done.splice(0), objects];
    const all: Counted = { read: 0, written: 0, requests, paid: await access.paid(), each: {} };
    for (const { sql, cursor } of ran) {
      const { rowsRead: read, rowsWritten: written } = cursor;
      all.read += read;
      all.written += written;
      const had = all.each[sql] ?? { times: 0, read: 0, written: 0 };
      all.each[sql] = {
        times: had.times + 1,
        read: had.read + read,
        written: had.written + written,
      };
    }
    objects = 0;
    done.length = 0;
    return Response.json(all);
  },
};
