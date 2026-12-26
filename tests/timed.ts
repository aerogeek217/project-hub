import { afterEach, beforeEach, vi } from "vitest";
import type { Project } from "../packages/contracts";
import { dispatch } from "../packages/core/clients";
import type { There } from "../packages/core/trail";
import { WorkError, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { knewBefore } from "./fixtures/finished";

/* A synthetic catalog with a work session, on a clock the test sets (PH-3, PH-4). */
export const nine = Date.parse("2026-12-21T14:00:00.000Z");
const minute = 60_000;
export const iso = (minutes: number) => new Date(nine + minutes * minute).toISOString();
export const at = (minutes: number) => vi.setSystemTime(nine + minutes * minute);
/** The clock of every test in the file that calls this. */
export function setClock() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at(0);
  });
  afterEach(() => vi.useRealTimers());
}

// biome-ignore lint/suspicious/noExplicitAny: replies are read as an agent reads them
export type Reply = Record<string, any>;
export const uuid = () => crypto.randomUUID();
/** `coordinator` is whether an agent with full access is connected, and `there` who Hub hears from. */
export async function bench(path = ":memory:", coordinator?: () => boolean, there?: () => There) {
  const store = await openCatalog(path, undefined, coordinator, undefined, there);
  const get = (id: string) => store.get(id) as Project;
  /** The owner, or a full-access agent's session such as `Lead/one`, through the work method. */
  const write = (projectId: string, action: object, who = "", requestId = uuid()) => {
    const [name] = who.split("/");
    const was = get(projectId);
    store.work(
      { projectId, requestId, expectedRevision: was.revision, action },
      who ? `g-${who}` : "owner",
      name || undefined,
    );
    if (!who) knewBefore(was, action, get(projectId));
    return requestId;
  };
  /** One of the agent tools, called by a session such as `Builder/one`. */
  const ask = (
    projectId: string,
    who: string,
    operation: string,
    payload: object = {},
    more: Reply = {},
  ) => {
    const { requestId = uuid(), reach, ...grant } = more;
    // These take no project revision.
    const reads = [
      "list",
      "inspect",
      "queue",
      "requests",
      "next",
      "feed",
      "acknowledge",
      "closing",
      "discussions",
      "discuss",
      "search",
    ].includes(operation);
    return dispatch(
      store,
      { client: `g-${who}`, projectId, write: true, name: who.split("/")[0], full: true, ...grant },
      {
        schemaVersion: 1,
        requestId,
        operation,
        payload: { ...(reads ? {} : { expectedRevision: get(projectId).revision }), ...payload },
      },
      undefined,
      reach,
    ) as Reply;
  };
  // The project of a catalog that is opened again, or a new one.
  const p =
    (store.all() as Project[])[0]?.id ??
    store.save({
      version: 2,
      requestId: uuid(),
      expectedRevision: 0,
      fields: { title: "Demo", key: "DE" },
    }).id;
  const issue = (title: string, fields: object = {}) =>
    write(p, { type: "create", fields: { kind: "Issue", title, ...fields } });
  const start = (minutes: number) =>
    write(p, {
      type: "session",
      action: {
        type: "start",
        objectives: ["Ship the importer"],
        coordinator: null,
        timeZone: "UTC",
        length: { type: "minutes", minutes },
      },
    });
  const assign = (id: string, session: string, terms: object = {}, more: Reply = {}) => {
    const { who = "Lead/one", to = "Builder", was = null, ...rest } = more;
    return write(
      p,
      {
        type: "assign",
        id,
        to: to && { kind: "Agent", name: to },
        was,
        terms: {
          session,
          objective: "Check the parser",
          verification: "The parser tests pass",
          minutes: 120,
          ...terms,
        },
        ...rest,
      },
      who,
    );
  };
  const seen = (id: string) => ask(p, "Lead/one", "inspect", { id }).assignment as Reply;
  const row = (id: string) =>
    ask(p, "Lead/one", "list").items.find((i: Reply) => i.id === id) as Reply;
  const item = (id: string) => workspace(get(p)).items.get(id);
  return { store, p, get, write, ask, issue, start, assign, seen, row, item };
}
export const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (e) {
    if (e instanceof WorkError) return { reason: e.reason, why: e.why };
    throw e;
  }
  return null;
};
