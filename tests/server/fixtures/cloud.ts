import { AccessStore } from "../../../apps/server/access";
import { ProjectStore } from "../../../apps/server/project";
import { type Host, serve } from "../../../apps/server/serve";
import type { Storage } from "../../../apps/server/storage";
import { tools } from "../../../packages/contracts/clients";
import type { NewKey } from "../../../packages/contracts/keys";
import { defaults } from "../../../packages/contracts/preferences";
import {
  type ComputerKey,
  codeFor,
  newComputerKey,
  signedHeaders,
} from "../../../packages/platform/signing";
import { keyWith } from "./keys";
import { chainOf, type Original, packed } from "./original";

type Values = Record<string, unknown>;
// Replies are looked at in the tests, which say what has to be in them.
// biome-ignore lint/suspicious/noExplicitAny: A reply has whatever its tool gives.
export type Reply = any;
const address = "https://hub.example";

/** What came back, when it has to have worked. */
export function good(reply: Reply): Reply {
  if (reply.ok) return reply;
  throw Error(JSON.stringify(reply));
}
/** A server with one joined computer, in memory, and agents that speak with it as their programs do. */
export async function cloud(make: () => Storage) {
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
  const host = (): Host => ({
    ...{ access, keys: access.keys, computers: access.computers, project },
    failed: (error) => failures.push(error),
  });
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
    const reply = await serve(new Request(address + path, more), host(), now);
    return { status: reply.status, ...(await reply.json()) };
  }
  const joins = (by: ComputerKey, name: string) => signed("POST", "/v1/computers", { name }, by);
  await joins(desk, "Desk");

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
    const reply = await serve(new Request(`${address}/mcp`, sent), host(), Date.now(), from);
    const text = await reply.text();
    return { status: reply.status, headers: reply.headers, ...(text ? JSON.parse(text) : {}) };
  }
  const speaks = (key: string, method: string, params: Values = {}, from?: string) =>
    posted(key, { jsonrpc: "2.0", id: 1, method, params }, {}, from);

  return {
    ...{ desk, signed, joins, posted, speaks, project, failures, storage },
    keys: () => access.keys,
    /** Everything in memory goes, as when the host lets go of the server. */
    restart() {
      stores = new Map();
      access = new AccessStore(storage("access"));
    },
    /** Sends a whole project, as its computer does. */
    async copies(from: Original, more: object = {}) {
      const texts = from.texts();
      const path = `/v1/projects/${from.id}`;
      const { format } = await import("../../../packages/contracts/format");
      await signed("PUT", `${path}/copy?from=1&format=${format}`, new Uint8Array(packed(texts)));
      const settings = { lists: defaults(), ...more };
      const end = { revision: texts.length, chain: chainOf(texts), settings };
      const done = await signed("POST", `${path}/copied`, end);
      if (!done.ok) throw Error(done.why);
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
        const writes = (
          name: keyof typeof tools,
          args: Values = {},
          at = sent.projects[0] ?? "",
        ) => {
          const now = project(at).look()?.revision;
          const requestId = crypto.randomUUID();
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
export type Cloud = Awaited<ReturnType<typeof cloud>>;
