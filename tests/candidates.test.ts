import { expect, test } from "vitest";
import { project } from "../packages/contracts";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { applyWork, blockedBy, recheck, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { noDefault } from "./fixtures/levels";
import { acceptAll } from "./fixtures/requirements";

const now = new Date(2026, 11, 21, 12);
const worker = { kind: "Agent", name: "Builder" } as const;
const A = "8c1941c0f0e4a9b1c2d3e4f5a6b7c8d9e0f1a2b3";
const B = "sha256:4f2a9c1e77d05b6a8e3c1d2f9b0a7c6e5d4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b";
function fixture() {
  const fields = { title: "Demo" };
  return project.parse({
    ...fields,
    id: "sample",
    revision: 1,
    history: [{ before: null, after: fields, revision: 1, actor: "Owner", at: now.toISOString() }],
  });
}
function bench() {
  const state = { p: fixture() };
  const act = (action: WorkInput, client = "owner", at = now) => {
    const cmd = workCommand.parse({
      projectId: state.p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: state.p.revision,
      action,
    });
    state.p = applyWork(
      state.p,
      cmd,
      client,
      at,
      client.includes("/") ? "Builder" : undefined,
      noDefault,
    );
    return cmd.requestId;
  };
  const items = () => workspace(state.p).items;
  const item = (id: string) => items().get(id);
  /** Claim, review and release in the provider's own session. */
  const deliver = (id: string, candidate?: string) => {
    act({ type: "claim", id, worker }, "g/provider");
    act(
      { type: "review", id, note: "Ready", release: true, ...(candidate ? { candidate } : {}) },
      "g/provider",
    );
  };
  return { state, act, item, items, deliver };
}
const issue = (title: string, more: object = {}) =>
  ({ type: "create", fields: { kind: "Issue", title, ...more } }) as WorkInput;
const retestOf = (provider: string, candidate: string) => ({
  dependencies: [provider],
  retests: [{ dependency: provider, candidate }],
});

test("a review records the candidate it delivers (B74)", () => {
  const { state, act, item } = bench();
  const id = act(issue("Shared core"));
  act({ type: "claim", id, worker }, "g/provider");
  expect(() =>
    act({ type: "review", id, note: "Ready", candidate: "two\nlines" }, "g/provider"),
  ).toThrow();
  act({ type: "review", id, note: "Ready", candidate: `  ${A} ` }, "g/provider");
  expect(item(id)).toMatchObject({ stage: "Review", candidate: A });
  // Each review's entry keeps what it delivered.
  expect(state.p.history.at(-1)?.work).toMatchObject({ type: "review", item: { candidate: A } });

  // A later review replaces it, and one that names none clears it: what was
  // recorded before is not what is in review now.
  act({ type: "review", id, note: "Rebased", candidate: B }, "g/provider");
  expect(item(id)?.candidate).toBe(B);
  act({ type: "review", id, note: "Typo fixed" }, "g/provider");
  expect(item(id)?.candidate).toBeUndefined();
  act({ type: "review", id, note: "Ready", candidate: B, release: true }, "g/provider");

  // An edit, a return, a new claim and acceptance keep it.
  act({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Shared core, renamed", stage: "Review", worker },
  });
  expect(item(id)).toMatchObject({ title: "Shared core, renamed", candidate: B });
  act({ type: "return", id, note: "One more thing" });
  act({ type: "claim", id, worker }, "g/provider");
  expect(item(id)?.candidate).toBe(B);
  act({ type: "review", id, note: "Done", candidate: A, release: true }, "g/provider");
  // Moved back into Review by hand, with no review to say what is delivered
  // now, the record is cleared.
  act({ type: "return", id, note: "Again" });
  expect(item(id)).toMatchObject({ stage: "Doing", candidate: A });
  act({
    type: "edit",
    id,
    fields: { kind: "Issue", title: "Shared core", stage: "Review", worker },
  });
  expect(item(id)?.candidate).toBeUndefined();
  act({ type: "return", id, note: "Say what is delivered" });
  act({ type: "claim", id, worker }, "g/provider");
  act({ type: "review", id, note: "Done", candidate: A, release: true }, "g/provider");
  act({ type: "close", id });
  expect(item(id)).toMatchObject({ stage: "Done", candidate: A });
  // The earlier deliveries are all still in the history.
  const delivered = state.p.history.flatMap((h) =>
    h.work && "item" in h.work && h.work.type === "review" ? [h.work.item.candidate ?? null] : [],
  );
  expect(delivered).toEqual([A, B, null, B, A, A]);
});

test("a retest starts in review only on the candidate that was delivered (B74)", () => {
  const { act, item, items, deliver } = bench();
  const provider = act(issue("Shared core"));
  const retest = act(issue("Retest the Garage", retestOf(provider, A)));
  const check = () => recheck(item(retest) as never, items());
  const blocked = () => blockedBy(item(retest) as never, items());
  const claim = (client = "g/tester") => act({ type: "claim", id: retest, worker }, client);

  // Before any review there is nothing to compare, and the retest waits as before.
  expect(check()).toEqual([]);
  expect(blocked()).toEqual([provider]);

  // In review with no candidate recorded: not met, and it says none was delivered.
  deliver(provider);
  expect(blocked()).toEqual([provider]);
  expect(check()).toEqual([{ dependency: provider, candidate: A, delivered: null }]);
  expect(claim).toThrow("blocked");

  // In review on another candidate: not met.
  act({ type: "return", id: provider, note: "Record the candidate" });
  deliver(provider, B);
  expect(check()).toEqual([{ dependency: provider, candidate: A, delivered: B }]);
  expect(claim).toThrow("blocked");
  // Starting it by an edit is refused the same way.
  expect(() =>
    act({
      type: "edit",
      id: retest,
      fields: {
        kind: "Issue",
        title: "Retest the Garage",
        stage: "Doing",
        ...retestOf(provider, A),
      },
    }),
  ).toThrow("blocked");

  // On the same candidate it is met. The owner's hold still closes it.
  act({ type: "return", id: provider, note: "Use the agreed commit" });
  deliver(provider, A);
  expect(check()).toEqual([]);
  act({ type: "hold", id: provider, reason: "Not yet" });
  expect(claim).toThrow("blocked");
  act({ type: "unhold", id: provider });
  claim();
  act({ type: "progress", id: retest, note: "Half way: 12 of 20 pass" }, "g/tester");

  // The provider is corrected and delivered again while the retest runs.
  act({ type: "return", id: provider, note: "Fix the selector" });
  expect(check()).toEqual([]);
  deliver(provider, B);
  expect(check()).toEqual([{ dependency: provider, candidate: A, delivered: B }]);
  // The holder may still report what it found, and submit it.
  act({ type: "progress", id: retest, note: "20 of 20 pass on the old candidate" }, "g/tester");
  act({ type: "review", id: retest, note: "Pass", candidate: A, release: true }, "g/tester");
  // But nobody starts on it again until it names what is in review now.
  act({ type: "return", id: retest, note: "Wrong candidate" });
  expect(claim).toThrow("blocked");
  act({
    type: "edit",
    id: retest,
    fields: {
      kind: "Issue",
      title: "Retest the Garage",
      stage: "Doing",
      worker,
      ...retestOf(provider, B),
    },
  });
  expect(check()).toEqual([]);
  claim("g/second");
});

test("a retest of another candidate stays flagged after Done, with its verdicts kept (B74)", () => {
  const { state, act, item, items, deliver } = bench();
  const provider = act(issue("Shared core"));
  const retest = act(issue("Retest the Garage", retestOf(provider, A)));
  const later = act(issue("Retest the trainer", retestOf(provider, A)));
  const check = (id: string) => recheck(item(id) as never, items());

  deliver(provider, A);
  act({ type: "claim", id: retest, worker }, "g/tester");
  act({ type: "review", id: retest, note: "Pass on A", candidate: A, release: true }, "g/tester");
  act({ type: "close", id: retest, note: "Accepted" });
  expect(check(retest)).toEqual([]);

  // The provider is sent back, delivered on B and accepted.
  act({ type: "return", id: provider, note: "Fix the selector" });
  deliver(provider, B);
  act({ type: "close", id: provider });

  // The finished retest is flagged: it passed, but on something else.
  expect(item(retest)?.stage).toBe("Done");
  expect(check(retest)).toEqual([{ dependency: provider, candidate: A, delivered: B }]);
  const notes = state.p.history.flatMap((h) =>
    h.work && "item" in h.work && h.work.item.id === retest && h.work.note ? [h.work.note] : [],
  );
  expect(notes).toEqual(["Pass on A", "Accepted"]);
  // One not started yet is flagged too. Its prerequisite is Done, so it may start.
  expect(check(later)).toEqual([{ dependency: provider, candidate: A, delivered: B }]);
  act({ type: "claim", id: later, worker }, "g/tester");

  // A fresh check: the retest is reopened on the delivered candidate.
  act({
    type: "edit",
    id: retest,
    fields: { kind: "Issue", title: "Retest the Garage", stage: "To do", ...retestOf(provider, B) },
  });
  expect(check(retest)).toEqual([]);

  // Work accepted with no candidate recorded, as all of it was before this
  // version, flags nothing: there is nothing to compare, and it cannot be reviewed again.
  const old = act(issue("Older core"));
  deliver(old);
  act({ type: "close", id: old });
  const older = act(issue("Retest the older core", retestOf(old, A)));
  expect(check(older)).toEqual([]);
});

test("issue tools record the candidate and say when a retest needs a fresh check (B74)", async () => {
  const store = await openCatalog(":memory:");
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const revision = () => store.get(p.id)?.revision as number;
  const send = (client: string, operation: string, payload: object) =>
    dispatch(
      store,
      { client, projectId: p.id, write: true, name: "Builder" },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
    ) as Record<string, unknown> & { items: Record<string, unknown>[] };
  const call = (client: string, operation: string, payload: object) =>
    send(client, operation, { expectedRevision: revision(), ...payload });
  const base = { scope: "Do it", acceptance: "Done" };
  const review = { note: "Ready", evidence: "PR 12", verification: "Pass", remaining: "None" };
  call("g/a", "issue", { ...base, title: "Shared core", dependencies: [] });
  call("g/a", "issue", {
    ...base,
    title: "Retest the Garage",
    dependencies: ["DE-1"],
    retests: [{ dependency: "DE-1", candidate: A }],
  });
  acceptAll(store, p.id);
  const row = (key: string) => send("g/b", "list", {}).items.find((i) => i.key === key);

  call("g/a", "claim", { id: "DE-1" });
  expect(
    call("g/a", "review", { ...review, id: "DE-1", candidate: B, release: true }),
  ).toMatchObject({ ok: true });
  expect(send("g/b", "inspect", { id: "DE-1" })).toMatchObject({ stage: "Review", candidate: B });
  expect(row("DE-1")).toMatchObject({ candidate: B });

  // The retest names A and B is in review: refused, with what was delivered.
  const wanted = { dependency: "DE-1", candidate: A, delivered: B };
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({
    ok: false,
    reason: "blocked",
    blockedBy: [{ key: "DE-1", stage: "Review", delivered: B }],
  });
  expect(row("DE-2")).toMatchObject({
    blockedBy: [{ key: "DE-1", delivered: B }],
    recheck: [wanted],
  });
  expect(send("g/b", "inspect", { id: "DE-2" })).toMatchObject({
    retests: [{ dependency: "DE-1", candidate: A }],
    recheck: [wanted],
  });

  // Delivered again on A: the flag goes and the claim is taken.
  const id = row("DE-1")?.id as string;
  store.work(
    {
      projectId: p.id,
      requestId: crypto.randomUUID(),
      expectedRevision: revision(),
      action: { type: "return", id, note: "Use the agreed commit" },
    },
    "owner",
  );
  call("g/a", "claim", { id: "DE-1" });
  call("g/a", "review", { ...review, id: "DE-1", candidate: A, release: true });
  expect(row("DE-2")).not.toHaveProperty("recheck");
  expect(row("DE-2")).not.toHaveProperty("blockedBy");
  expect(call("g/b", "claim", { id: "DE-2" })).toMatchObject({ ok: true });

  // A review that names no candidate records none, and says so to the retest.
  call("g/a", "claim", { id: "DE-1" });
  call("g/a", "review", { ...review, id: "DE-1", release: true });
  expect(send("g/b", "inspect", { id: "DE-1" })).not.toHaveProperty("candidate");
  expect(row("DE-2")).toMatchObject({ recheck: [{ ...wanted, delivered: null }] });
  store.close();
});
