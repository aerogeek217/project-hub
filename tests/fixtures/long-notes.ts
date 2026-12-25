import { Sessions } from "../../apps/desktop/agents";
import { release, toolsLevel } from "../../packages/contracts/clients";
import { dispatch } from "../../packages/core/clients";
import { callOwner } from "../../packages/platform/channel";
import { openCatalog } from "../../packages/sqlite";
import { dice } from "./long-log";

/*
 * A made-up project whose issues have descriptions and notes as long as agents write them (B171):
 * of an `inspect` 64 percent were notes before, and 22 percent the description. In real use it was 57
 * and 25.
 */

// biome-ignore lint/suspicious/noExplicitAny: replies are read as an agent reads them
export type Reply = Record<string, any>;
const uuid = () => crypto.randomUUID();
const vocabulary =
  "the pump runs dry when tide is low so I moved its float up and checked again with both valves open test passes on second try but one seal still leaks".split(
    " ",
  );

export async function harbour({ issues = 24 } = {}) {
  const roll = dice(11);
  const some = (n: number) => Math.floor(roll() * n);
  const text = (length: number) => {
    let out = "";
    while (out.length < length)
      out += `${vocabulary[some(vocabulary.length)]}${roll() < 0.07 ? ".\n" : " "}`;
    return `${out.slice(0, length - 1).trimEnd()}.`;
  };
  /** Most notes are a paragraph or two, some a line, and a few as long as an agent may write them. */
  const note = () => {
    const kind = roll();
    if (kind < 0.25) return text(80 + some(170));
    if (kind < 0.75) return text(300 + some(700));
    return text(1000 + some(990));
  };
  const store = await openCatalog(":memory:");
  const sessions = new Sessions(store, async () => ({ status: "ok" }));
  const { id: projectId } = store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Harbour", key: "HB", brief: text(300) },
  });
  const get = () => store.get(projectId) as NonNullable<ReturnType<typeof store.get>>;
  const owner = (action: object, id = uuid()) => {
    const command = { projectId, requestId: id, expectedRevision: get().revision, action };
    store.work(command as never, "owner");
    return id;
  };
  /** An agent of this name writes, in a session of its own. */
  const agent = (who: string, operation: string, payload: object, writes = true) => {
    const grant = { client: `g-${who}/s1`, projectId, write: true, name: who, full: true };
    const reply = dispatch(store, grant, {
      ...{ schemaVersion: 1, requestId: uuid(), operation },
      payload: { ...(writes ? { expectedRevision: get().revision } : {}), ...payload },
    }) as Reply;
    if (!reply.ok) throw Error(`${operation}: ${JSON.stringify(reply)}`);
    return reply;
  };
  const ids: string[] = [];
  for (let n = 0; n < issues; n++) {
    const fields = { kind: "Issue", title: text(60).replaceAll("\n", ""), description: text(1300) };
    ids.push(owner({ type: "create", fields }));
  }
  /** One round of work on an issue, by whoever has it. */
  const round = (id: string, end: "deliver" | "return" | "go on") => {
    agent("Builder", "claim", { id, note: text(160) });
    for (let n = 0; n < 3; n++) agent("Builder", "progress", { id, note: note() });
    if (end === "go on") return agent("Builder", "release", { id, note: note() });
    const said = { evidence: text(300), verification: text(300), remaining: "Nothing." };
    agent("Builder", "review", { id, note: note(), ...said, release: true });
    if (end === "return") owner({ type: "return", id, note: text(700 + some(2500)) });
    return undefined;
  };
  for (const [n, id] of ids.entries())
    round(id, n % 4 === 0 ? "return" : n % 4 === 1 ? "deliver" : "go on");
  const access = await sessions.open({ type: "session", name: "Planner" });
  const client = { version: release, tools: toolsLevel };
  /** A call as the agent's program gets it answered, in one session of an agent with full access. */
  const ask = (operation: string, payload: object = {}, more: object = {}): Promise<Reply> =>
    callOwner(access.secret, {
      ...{ schemaVersion: 1, requestId: uuid(), operation, session: "s1", client },
      payload: { projectId, ...payload },
      ...more,
    }) as Promise<Reply>;
  const close = () => {
    sessions.close();
    store.close();
  };
  return {
    ...{ store, sessions, projectId, access, ids, get, owner, agent, round, note, text },
    ask,
    close,
  };
}

/**
 * What one session reads in a day of coordinating: each issue once, some of them again after more
 * was written there, and what changed in the project. `again` is what it passes the second time.
 */
export async function dayOfReading(
  h: Awaited<ReturnType<typeof harbour>>,
  again: (last: number) => object,
) {
  const size = { first: 0, second: 0, changes: 0 };
  const calls = { ...size };
  const read = async (what: keyof typeof size, operation: string, payload: object) => {
    const reply = await h.ask(operation, payload);
    if (!reply.ok) throw Error(JSON.stringify(reply));
    size[what] += JSON.stringify(reply).length;
    calls[what]++;
    return reply;
  };
  let seen = h.get().revision - 40;
  for (const [n, id] of h.ids.slice(0, 12).entries()) {
    const { revision } = await read("first", "inspect", { id });
    // Somebody goes on there, or on another one.
    h.round(h.ids[n % 2 ? n : n + 12] as string, "go on");
    if (n % 2) await read("second", "inspect", { id, ...again(revision) });
    if (n % 3 === 2) {
      await read("changes", "project", { since: seen });
      seen = h.get().revision;
    }
  }
  return { size, calls };
}
