import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Project, project } from "../../packages/contracts";
import { type Item, type WorkInput, workCommand } from "../../packages/contracts/work";
import { Conflict, details } from "../../packages/core";
import { fieldsOf } from "../../packages/core/control";
import type { Notes } from "../../packages/core/notes";
import { type Request, requests } from "../../packages/core/requests";
import { requirements } from "../../packages/core/requirements";
import type { There } from "../../packages/core/trail";
import { applyWork, WorkError, workspace } from "../../packages/core/work";
import { openCatalog } from "../../packages/sqlite";
import { noDefault } from "./levels";
import { fromLines } from "./saved";

/* Synthetic projects with requirements, in memory or in temporary catalogs only (B62). */
export const now = new Date(2026, 11, 22, 12);
export const builder = { kind: "Agent", name: "Builder" } as const;
/**
 * Who writes: the owner, or an agent by its client, `<grant>/<session>`, and name. `full` is
 * whether that agent has full access, which core asks only for what it decides in triage (B64).
 */
export type As = { client: string; agent?: string; full?: boolean };
export const owner: As = { client: "desktop-owner" };
export const asBuilder: As = { client: "g/build", agent: "Builder" };
/** Another agent, with full access. */
export const asCoordinator: As = { client: "c/lead", agent: "Coordinator", full: true };

export function fixture(key: string | undefined = "PS") {
  const fields = { title: "Pocket Synth", ...(key ? { key } : {}) };
  return project.parse({
    ...fields,
    // Its own ID, since what is worked out of a project is kept by ID.
    id: crypto.randomUUID(),
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
export const issue = (title: string, more: object = {}, extra: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more }, ...extra }) as WorkInput;
/** Several criteria from their texts. */
export const texts = (...list: string[]) => list.map((text) => ({ text }));

/** What the tests ask of a project, wherever it is kept. */
function reads(get: () => Project) {
  const item = (id: string) => workspace(get()).items.get(id) as Item;
  const view = (id: string) => {
    const found = requirements(get()).get(id);
    if (!found) throw Error("No such requirement");
    return found;
  };
  return {
    item,
    view,
    status: (id: string) => view(id).status,
    record: (id: string) => view(id).record,
    request: (id: string) => requests(get()).get(id) as Request,
  };
}
type Act = (action: WorkInput, as?: As, requestId?: string) => string;
/** The writes the tests make, by whoever makes them. */
function writes(act: Act, get: () => Project) {
  const { item } = reads(get);
  /** The owner writes a requirement. */
  const need = (title: string, more: object = {}) =>
    act({ type: "requirement", fields: { title, ...more } });
  const change = (id: string, fields: object, more: object = {}, as = owner) =>
    act({ type: "requirement", id, fields, ...more } as WorkInput, as);
  const set = (id: string, state: "accepted" | "deferred" | "dropped", as = owner) =>
    act({ type: "requirement", id, state }, as);
  const propose = (fields: object, of?: string, as = asBuilder) =>
    act({ type: "propose", ...(of ? { of } : {}), fields, why: "It came up" } as WorkInput, as);
  const cite = (id: string, add: string[], as = owner) => act({ type: "cite", id, add }, as);
  /** The owner moves work by hand. */
  const move = (id: string, fields: object, as = owner) =>
    act({ type: "edit", id, fields: { ...fieldsOf(item(id)), ...fields } }, as);
  /** An agent claims the work and sends it to review. */
  const deliver = (id: string, as = asBuilder) => {
    act({ type: "claim", id, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
    return act({ type: "review", id, note: "Ready", release: true }, as);
  };
  /** The owner answers what is proposed for a requirement now, having read it as it is now. */
  const settle = (id: string, outcome: "accept" | "drop" | "keep", more: object = {}) => {
    const view = requirements(get()).get(id);
    const proposal = view?.proposal?.revision ?? 1;
    const read = outcome === "accept" ? { read: view?.record.revision ?? 1 } : {};
    return act({ type: "settle", id, proposal, outcome, ...read, ...more } as WorkInput);
  };
  /** Checks whole requirements as they read now: all met, unless `more` or an answer says other. */
  const verify = (
    ids: (string | { id: string; met?: boolean; unmet?: number[]; wording?: number })[],
    list: string[] = [],
    more: object = {},
    as = owner,
  ) => {
    const views = requirements(get());
    const answers = ids.map((one) => {
      const answer = typeof one === "string" ? { id: one } : one;
      return { wording: views.get(answer.id)?.wording ?? 1, met: true, ...answer };
    });
    const action = { type: "verify", requests: list, requirements: answers, ...more };
    return act(action as WorkInput, as);
  };
  return { need, change, set, propose, cite, move, deliver, settle, verify };
}
export function bench(key?: string) {
  /**
   * `standard` is the default for every project, which the owner may change at any time,
   * and `pick` the draw for the writes to come: whether a close may be a spot check (B63).
   * `coordinator` is whether an agent with full access is connected, `there` who with full access
   * Hub has heard from, and `now` the clock.
   */
  const state = {
    p: fixture(key),
    coordinator: false,
    there: undefined as There | undefined,
    now,
    /** Every write that went through, to send it to another project as well. */
    sent: [] as { action: WorkInput; as: As; requestId: string; now: Date }[],
    ...noDefault,
  };
  const whole = new Map<number, string>();
  /** The whole notes of the project, as the catalog reads them from its history. */
  const notes: Notes = () => whole;
  const act: Act = (action, as, requestId) => write(action, undefined, as, requestId);
  /** A write that is one of several which are one answer of the owner's (B166). */
  const part = (action: WorkInput, of: string, as = owner) => write(action, of, as);
  const write = (
    action: WorkInput,
    of: string | undefined,
    as = owner,
    requestId: string = crypto.randomUUID(),
  ) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId,
      expectedRevision: state.p.revision,
      ...(of ? { part: of } : {}),
      action,
    });
    const { standard, pick, coordinator, there } = state;
    const judged = { standard, pick, coordinator, there, full: !!as.full };
    // The next one goes by what Hub saved of it, as in the catalog (B160).
    state.p = fromLines(applyWork(state.p, cmd, as.client, state.now, as.agent, judged), whole);
    state.sent.push({ action, as, requestId, now: state.now });
    return cmd.requestId;
  };
  const read = reads(() => state.p);
  /**
   * What an agent did on something in triage, or put away from there, before B64: it could still
   * begin work on that, and add steps. `run` finds the item planned, and the history then reads
   * as Hub wrote it. A changed time keeps what was worked out of the one history from the other.
   */
  const early = <T>(id: string, run: () => T): T => {
    const { suggestion } = read.item(id);
    const had = state.p.history;
    const written = (history: Project["history"], as: Item["suggestion"]) =>
      history.map((e) => {
        if (!e.work || !("item" in e.work) || e.work.item.id !== id) return e;
        const { suggestion: _, ...item } = e.work.item;
        return { ...e, work: { ...e.work, item: as ? { ...item, suggestion: as } : item } };
      });
    const swap = (history: object[]) => {
      const last = history.at(-1) as Project["history"][number];
      const at = new Date(Date.parse(last.at) + 1).toISOString();
      state.p = project.parse({ ...state.p, history: [...history.slice(0, -1), { ...last, at }] });
    };
    swap(written(had, undefined));
    const result = run();
    swap([...had, ...written(state.p.history.slice(had.length), suggestion)]);
    return result;
  };
  /** An entry of a check put into the history as it stands, whoever's it is: past the rules of the write. */
  const check = (id: string, act: "verify" | "fail" = "verify", agent?: string) => {
    const revision = state.p.revision + 1;
    const entry = {
      revision,
      at: now.toISOString(),
      ...(agent ? { actor: "Agent", agent } : { actor: "Owner" }),
      before: details(state.p),
      after: details(state.p),
      work: {
        type: "requirement",
        act,
        requirement: { ...read.record(id), revision },
        check: { requests: [], ...(act === "fail" ? { unmet: [1] } : {}) },
      },
    };
    state.p = project.parse({ ...state.p, revision, history: [...state.p.history, entry] });
  };
  return { state, notes, act, part, early, check, ...read, ...writes(act, () => state.p) };
}
/** How a write was refused: a work reason with its words, or a conflict. */
export function refusal(write: () => unknown): {
  reason?: string;
  why?: string;
  conflict?: string | undefined;
} {
  try {
    write();
  } catch (e) {
    if (e instanceof WorkError) return { reason: e.reason, ...(e.why ? { why: e.why } : {}) };
    if (e instanceof Conflict) return { conflict: e.why };
    throw e;
  }
  throw Error("Not refused");
}
/** The owner accepts all that waits in triage, as an agent works on none of it before (B64). */
export function acceptAll(
  store: Pick<Awaited<ReturnType<typeof openCatalog>>, "get" | "work">,
  projectId: string,
) {
  const { items } = workspace(store.get(projectId) as Project);
  for (const { id, suggestion } of items.values())
    if (suggestion === "open")
      store.work(
        {
          projectId,
          requestId: crypto.randomUUID(),
          expectedRevision: store.get(projectId)?.revision,
          action: { type: "accept", id },
        },
        owner.client,
      );
}
export const temp = () => mkdtempSync(join(tmpdir(), "hub-requirements-"));
/** Another agent with full access that Hub has heard from, which could sort anything here (B129). */
export const another: There = [{ name: "Another", sessions: [] }];
/** Who is there when a coordinator is connected, when none is, and before Hub has said so. */
export const thereWhen = (connected: boolean | undefined): There | undefined =>
  connected === undefined ? undefined : connected ? another : [];
/** `there` is who could sort what waits in triage: another agent, while one is connected at all. */
export async function catalog(
  path = ":memory:",
  coordinator?: () => boolean,
  there = () => (coordinator?.() ? another : []),
) {
  const store = await openCatalog(path, undefined, coordinator, undefined, there);
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS" },
  });
  const get = () => store.get(p.id) as Project;
  const send = (
    action: WorkInput,
    as: As = owner,
    requestId: string = crypto.randomUUID(),
    expectedRevision = get().revision,
  ) => store.work({ projectId: p.id, requestId, expectedRevision, action }, as.client, as.agent);
  const act: Act = (action, as = owner, requestId = crypto.randomUUID()) => {
    send(action, as, requestId);
    return requestId;
  };
  const read = reads(get);
  return { store, id: p.id, get, send, act, ...read, ...writes(act, get) };
}
