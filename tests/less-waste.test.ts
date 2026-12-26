import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { entriesOf } from "../packages/core/assignments";
import { dispatch, type Owner } from "../packages/core/clients";
import { feedEvents } from "../packages/core/feed";
import { facts } from "../packages/core/rollup";
import { projectSessions } from "../packages/core/workSession";
import { at, bench, setClock } from "./timed";

/*
 * The rules work out once what many of them ask for, and go by the entries of the history
 * themselves instead of copies (B190). So nothing may write to an entry. Made-up projects only.
 */
setClock();

const freeze = (value: unknown): void => {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const one of Object.values(value)) freeze(one);
};

/** A project with a work session, a claim, reports, a question, a review and an undo. */
async function busy() {
  const hub = await bench();
  const { p, get, write, ask, issue, start } = hub;
  issue("Tune the filter");
  issue("Print the label");
  const find = (title: string) =>
    ask(p, "Lead/one", "list").items.find((i: { title: string }) => i.title === title).id as string;
  const [tune, label] = [find("Tune the filter"), find("Print the label")];
  start(240);
  at(1);
  expect(ask(p, "Builder/one", "claim", { id: tune, resources: ["bench-1"] })).toMatchObject({
    ok: true,
  });
  at(2);
  expect(ask(p, "Builder/one", "progress", { id: tune, note: "Half done" })).toMatchObject({
    ok: true,
  });
  at(3);
  const done = { note: "Done", evidence: "The log", verification: "Listen", remaining: "Nothing" };
  expect(ask(p, "Builder/one", "review", { id: tune, ...done, release: true })).toMatchObject({
    ok: true,
  });
  write(p, { type: "create", fields: { kind: "Subtask", title: "Cut the paper", parent: label } });
  at(4);
  return { ...hub, project: get(p) as Project, tune, label };
}

test("no answer writes to the history it goes by (B190)", async () => {
  const { store, p, project, tune } = await busy();
  // As it is read from the disk, with nothing worked out yet.
  const fresh = structuredClone(project);
  freeze(fresh);
  const frozen = new Proxy(store as Owner, {
    get: (all, name) =>
      name === "get" ? (id: string) => (id === p ? fresh : undefined) : Reflect.get(all, name, all),
  });
  const requestId = crypto.randomUUID();
  const ask = (of: Owner, operation: string, payload: object) =>
    dispatch(
      of,
      { client: "g-Lead/one", projectId: p, write: true, name: "Lead", full: true },
      { schemaVersion: 1, requestId, operation, payload },
    );
  for (const [operation, payload] of [
    ["list", {}],
    ["next", {}],
    ["queue", {}],
    ["feed", {}],
    ["feed", { progress: true }],
    ["inspect", { id: tune }],
    ["requests", {}],
  ] as const) {
    const said = ask(frozen, operation, payload);
    expect(said, operation).toMatchObject({ ok: true });
    expect(said, operation).toEqual(ask(store, operation, payload));
  }
});

test("what many rules ask for is worked out once for each state of a project (B190)", async () => {
  const { project } = await busy();
  for (const once of [projectSessions, facts, entriesOf, feedEvents])
    expect(once(project)).toBe(once(project));
  expect(projectSessions(project).size).toBe(1);
  // Who was last heard on an item is told in three fields, and not with all of the entry.
  for (const heard of facts(project).heard.values())
    expect(["at", "agent", "session"]).toEqual(expect.arrayContaining(Object.keys(heard)));
});
