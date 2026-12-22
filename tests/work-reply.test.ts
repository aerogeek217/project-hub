import { expect, test } from "vitest";
import { type Caller, workReply } from "../apps/desktop/agents";
import type { Project } from "../packages/contracts";
import { workspace } from "../packages/core/work";
import { at, bench, iso, setClock, uuid } from "./timed";

/* What the desktop answers to work writes with full access (PH-6). */
setClock();
const caller = (client: string, name: string) =>
  ({ client, holder: client, name, authorize: () => {} }) as unknown as Caller;

test("a claim sent again over the general way is confirmed only while it is held (PH-6)", async () => {
  const { store, p, issue } = await bench();
  const id = issue("Parser");
  const get = () => store.get(p) as Project;
  const claim = (name = "Builder") => ({
    projectId: p,
    requestId: uuid(),
    expectedRevision: get().revision,
    action: { type: "claim", id, worker: { kind: "Agent", name } },
  });
  const one = caller("g-1/a", "Builder");
  const two = caller("g-2/a", "Tester");
  const first = claim();
  expect(workReply(store, one, first)).toMatchObject({ ok: true });
  at(5);
  expect(workReply(store, one, first)).toMatchObject({ ok: true });
  at(31);
  const past = { ok: false, why: expect.stringContaining("not yours now") };
  expect(workReply(store, one, first)).toEqual({ ...past, reason: "expired" });
  expect(workReply(store, two, claim("Tester"))).toMatchObject({ ok: true });
  expect(workReply(store, one, first)).toEqual({ ...past, reason: "claimed" });
  expect(workspace(get()).items.get(id)?.lease).toMatchObject({ client: "g-2/a", until: iso(61) });
  // Another write that is sent again was made, whoever holds the item now.
  const note = {
    ...claim(),
    action: { type: "comment", id, note: "Half of it" },
  };
  expect(workReply(store, two, note)).toMatchObject({ ok: true });
  at(120);
  expect(workReply(store, two, note)).toMatchObject({ ok: true });
  expect(workReply(store, one, { nonsense: true })).toEqual({ ok: false, reason: "invalid" });
});

test("a repeated claim tells the time as it is after a renewal (PH-6)", async () => {
  const { ask, p, issue, store } = await bench();
  const id = issue("Parser");
  const send = (op: string, more: object, requestId: string, expectedRevision: number) =>
    ask(p, "Builder/one", op, { id, ...more }, { requestId, expectedRevision });
  const { revision } = store.get(p) as Project;
  const requestId = uuid();
  expect(send("claim", {}, requestId, revision)).toMatchObject({ claimedUntil: iso(30) });
  at(20);
  const next = (store.get(p) as Project).revision;
  expect(send("progress", { note: "Half" }, uuid(), next)).toMatchObject({ claimedUntil: iso(50) });
  expect(send("claim", {}, requestId, revision)).toMatchObject({ ok: true, claimedUntil: iso(50) });
});
