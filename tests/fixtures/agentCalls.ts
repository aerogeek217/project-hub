import { join } from "node:path";
import { AgentRules } from "../../apps/desktop/agentRules";
import {
  type Caller,
  definitionsReply,
  planningReply,
  planReply,
  Sessions,
  workReply,
} from "../../apps/desktop/agents";
import { discoverySession } from "../../apps/desktop/discovery";
import { pictureDesk } from "../../apps/desktop/evaluation";
import { manageLocation } from "../../apps/desktop/locations";
import { saveReply } from "../../apps/desktop/projects";
import { rulesHere } from "../../apps/desktop/rules";
import { workflowStore } from "../../apps/desktop/workflow";
import type { Method, tools } from "../../packages/contracts/clients";
import { generate } from "../../packages/core/inference";
import { callOwner } from "../../packages/platform/channel";
import { shortcutSession } from "../../packages/platform/shortcuts";
import { type RemovedHub, uuid } from "./removed";

/*
 * Hub's window and channel as agents reach them, with one call of every tool and method there is, so
 * that a test over all of them covers a new one by itself (B145, B156).
 */

export type Reply = Record<string, unknown>;
/** Hub's window as far as an agent reaches it, which says no to every question. */
export function windowOf(h: RemovedHub, dir: string) {
  const { store } = h;
  const no = async () => false;
  const prompts = (caller: Caller) => ({
    authorize: caller.authorize,
    choose: async () => undefined,
    confirm: no,
  });
  const discover = discoverySession(store);
  const shortcuts = shortcutSession(dir, store.get);
  const methods: Record<Method, (caller: Caller, ...args: never[]) => unknown> = {
    preferences: (caller, input) => definitionsReply(caller, store, input),
    save: (caller, input, jpeg) => saveReply(() => store.save(input, jpeg, caller.name)),
    cover: (_caller, id, key) => store.cover(id, key),
    planning: (caller) => planningReply(caller, store),
    plan: (caller, input) => planReply(caller, store, input),
    draft: async (_caller, input: { projectId: string }) => {
      const p = store.get(input.projectId);
      return p
        ? generate(p, input as never, store.ledger, {} as never)
        : { ok: false, reason: "conflict" };
    },
    usage: () => store.ledger.used(),
    work: (caller, input) => workReply(store, caller, input),
    discover: (caller, input) => discover(input, prompts(caller)),
    destinations: () => ({ kind: "places", places: [] }),
    manageLocation: (caller, input) => manageLocation(store, input, prompts(caller)),
    checkLocations: (_caller, id) => {
      if (!store.get(id)) throw Error("Project unavailable");
      return {};
    },
    shortcut: (caller, input) => shortcuts(input, prompts(caller) as never),
    backup: () => true,
  };
  const pictures = pictureDesk({ root: join(dir, "_hub"), catalog: store });
  const workflow = workflowStore({ profile: dir });
  const rules = rulesHere({ store, profile: dir });
  const sessions = new Sessions(
    store,
    (caller, method, ...args) => methods[method](caller, ...(args as never[])),
    Date.now,
    undefined,
    undefined,
    pictures,
    workflow,
    undefined,
    new AgentRules(rules, store),
  );
  return { sessions, workflow, pictures, rules };
}
export const asker =
  (secret: string, session = "one") =>
  (operation: string, payload: object = {}, requestId = uuid()) =>
    callOwner(secret, {
      schemaVersion: 1,
      ...{ requestId, operation, payload, session },
    }) as Promise<Reply>;

/** One call of every tool that is about a project, and of every method that is, for project `p`. */
export function calls(p: string, h: RemovedHub, key?: string) {
  const at = { projectId: p };
  const id = key ?? h.oscillator;
  const on = { ...at, id, expectedRevision: 5 };
  const digest = "a".repeat(64);
  const review = { note: "x", evidence: "x", verification: "x", remaining: "x" };
  const ofTools: Record<Exclude<keyof typeof tools, "schema" | "desktop">, object> = {
    ...{ list: at, standard: at, inspect: { ...at, id }, next: at, queue: at, requests: at },
    ...{ feed: { ...at, after: 0 }, closing: at, images: at, requirements: at },
    ...{ discussions: { ...at, id: h.ofSynth }, search: { ...at, words: "Moogle" } },
    issue: {
      ...at,
      expectedRevision: 5,
      title: "x",
      scope: "x",
      acceptance: "x",
      dependencies: [],
    },
    task: { ...at, expectedRevision: 5, parent: id, title: "x" },
    idea: { ...at, expectedRevision: 5, title: "x" },
    triage: { ...on, outcome: "park", note: "x" },
    ...{ claim: on, progress: { ...on, note: "x" }, release: on },
    review: { ...on, ...review },
    handoff: { ...on, note: "x", recipient: "Tester", kind: "Agent" },
    groom: { ...on, place: "top", note: "x" },
    decide: { ...on, question: "x?", default: "x" },
    acknowledge: { ...at, id, event: 1 },
    discuss: { ...at, discussion: h.ofSynth, action: { type: "reply", to: null, body: "x" } },
    propose: { ...at, expectedRevision: 5, title: "x", why: "x" },
    ...{ projects: {}, project: at, me: { ...at, model: "made-up" } },
    ...{ rules: at, suggest: { ...at, of: "project", version: 0, never: "x", why: "x" } },
    run: { ...at, run: uuid(), role: "worker", service: "claude", state: "running" },
  };
  const change = { version: 2, id: p, expectedRevision: 5, fields: { title: "x" } };
  const target = { projectId: p, revision: 5 };
  const ofMethods: Record<Method, unknown[]> = {
    ...{ preferences: [undefined], planning: [undefined], usage: [undefined], backup: [undefined] },
    save: [{ ...change, requestId: uuid() }],
    cover: [{ projectId: p, key: digest }],
    plan: [],
    draft: [
      { task: "resume", model: "fake", sources: ["brief"], projectId: p, expectedRevision: 5 },
    ],
    work: [
      {
        ...{ projectId: p, requestId: uuid(), expectedRevision: 5 },
        action: { type: "comment", id: h.oscillator, note: "x" },
      },
    ],
    discover: [
      { action: "status", ...target, locationId: uuid() },
      { action: "sync", ...target, repo: "demo/sample" },
    ],
    destinations: [],
    manageLocation: [{ action: "attach", kind: "folder", projectId: p, expectedRevision: 5 }],
    checkLocations: [p],
    shortcut: [{ type: "open", id: uuid(), projectId: p, revision: 5 }],
  };
  return [
    ...Object.entries(ofTools).map(([name, payload]) => ({ name, operation: name, payload })),
    ...Object.entries(ofMethods).flatMap(([method, all]) =>
      all.map((input) => ({
        name: `desktop ${method}`,
        operation: "desktop",
        payload: { method, ...(input === undefined ? {} : { input }) },
      })),
    ),
  ];
}
/** A reply without what is new in every one. */
export const plain = ({ requestId: _id, ...reply }: Reply) => JSON.stringify(reply);
