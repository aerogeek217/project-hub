import { expect, test, vi } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item } from "../packages/contracts/work";
import { fieldsOf } from "../packages/core/control";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { bench, minute, newsIn, placeIn, wait } from "./waitBench";

/* The same with a running Hub: pauses, ended access, removed projects and the waiting command (B182). */
async function desk() {
  vi.useFakeTimers({ toFake: ["Date"] });
  const b = await bench();
  const lead = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  const codex = (await b.app("Codex")).grantFile;
  b.owner({ type: "level", level: "delegated", coordinator: "Claude" });
  await b.call("Claude", "waits", "queue");
  const id = b.issue("Pump housing");
  const project = () => b.store.get(b.project) as Project;
  const item = () => workspace(project()).items.get(id) as Item;
  const goBy = (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      vi.setSystemTime(Date.now() + minute);
      b.hub().tick();
    }
  };
  const keep = async () => {
    await b.call("Antigravity", "a1", "claim", { id });
    const wait = { for: "the run", minutes: 240 };
    await b.call("Antigravity", "a1", "progress", { id, note: "x", wait });
    goBy(5 * minute);
  };
  const letGo = async (more: object = {}) => {
    await b.call("Antigravity", "a1", "claim", { id });
    return b.call("Antigravity", "a1", "release", { id, wait: { for: "the run", ...more } });
  };
  /** How many minutes nobody else can take it any more. */
  const left = () => Math.round((Date.parse(item().lease?.until ?? "") - Date.now()) / minute);
  const place = async (grant: string, session: string) =>
    placeIn((await wait(b, grant, { minutes: 1, session })).text);
  const since = async (at: object, grant: string, session: string) =>
    newsIn((await wait(b, grant, { ...at, session, minutes: 1 })).lines).map((l) => l.slice(2));
  const revoke = (name: string) =>
    b.hub().close(
      b
        .hub()
        .status()
        .grants.find((g) => g.name === name)?.id,
    );
  return { b, id, lead, codex, project, item, goBy, keep, letGo, left, place, since, revoke };
}

for (const [what, ends] of [
  ["paused", (d: Awaited<ReturnType<typeof desk>>) => d.b.hub().pause(true)],
  ["without access", (d: Awaited<ReturnType<typeof desk>>) => d.revoke("Antigravity")],
] as const)
  test(`a hold taken back gives an agent that is ${what} no four hours (B182)`, async () => {
    const d = await desk();
    await d.keep();
    d.b.owner({ type: "hold", id: d.id, reason: "Not now" });
    const event = d.project().revision;
    ends(d);
    d.b.owner({ type: "undo", event });
    expect(d.left()).toBeLessThanOrEqual(25);
  });

test("access to one project that ended with the project keeps nothing once that is back (B182)", async () => {
  const d = await desk();
  const request = { type: "grant", name: "Guest", projectId: d.b.project, write: true };
  const { secret } = await d.b.hub().open(request as never);
  const call = (operation: string, payload: object) =>
    callOwner(secret, {
      ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, session: "g1" },
      payload: { projectId: d.b.project, expectedRevision: d.project().revision, ...payload },
    });
  await call("claim", { id: d.id });
  await call("progress", { id: d.id, note: "x", wait: { for: "the run", minutes: 240 } });
  d.goBy(5 * minute);
  // As the owner does it in the app, in this order: see `changed` in main.ts.
  d.b.store.remove(d.b.project);
  d.b.hub().leave(d.b.project);
  expect(
    d.b
      .hub()
      .status()
      .grants.map(({ name }) => name),
  ).not.toContain("Guest");
  d.b.store.putBack(d.b.project);
  d.goBy(2 * minute);
  expect(d.left()).toBeLessThanOrEqual(25);
});
test("nor does an agent whose access or whose pause fell in that time (B182)", async () => {
  const d = await desk();
  await d.keep();
  d.b.store.remove(d.b.project);
  d.b.hub().leave(d.b.project);
  d.revoke("Antigravity");
  d.b.store.putBack(d.b.project);
  d.goBy(2 * minute);
  expect(d.left()).toBeLessThanOrEqual(25);
});

test("the command wakes the coordinator also when its name was written in another case (B182)", async () => {
  const d = await desk();
  const at = await d.place(d.lead, "waits");
  await d.letGo({ wake: "claude" });
  expect(await d.since(at, d.lead, "waits")).toHaveLength(1);
});
test("an access that only reads, or is to another project, isn't said to have it in its queue (B182)", async () => {
  const d = await desk();
  const request = { type: "grant", name: "Guest", projectId: "another", write: false };
  await d.b.hub().open(request as never);
  expect((await d.letGo({ wake: "Guest" })).says).not.toContain("top of its queue");
});
for (const waits of [false, true])
  test(`the command wakes an agent that is given ${waits ? "work that waits" : "released work"} (B182)`, async () => {
    const d = await desk();
    if (waits) await d.letGo();
    else {
      await d.b.call("Antigravity", "a1", "claim", { id: d.id });
      await d.b.call("Antigravity", "a1", "release", { id: d.id });
    }
    const at = await d.place(d.codex, "c1");
    vi.setSystemTime(Date.now() + 1000);
    const assignee = { kind: "Agent", name: "Codex" };
    d.b.owner({ type: "edit", id: d.id, fields: { ...fieldsOf(d.item()), assignee } });
    const { items } = (await d.b.call("Codex", "c1", "queue")) as unknown as { items: object[] };
    expect(items).toHaveLength(1);
    expect(await d.since(at, d.codex, "c1")).toEqual(["DE-1: assigned to you, by Owner"]);
  });
test("the coordinator isn't woken to look at work that the owner put on hold (B182)", async () => {
  const d = await desk();
  await d.letGo({ minutes: 5 });
  d.b.owner({ type: "hold", id: d.id, reason: "The bench is needed" });
  const at = await d.place(d.lead, "waits");
  d.goBy(6 * minute);
  expect(await d.since(at, d.lead, "waits")).toEqual([]);
});

test("access that ends in an hour isn't told that it keeps the work for four (B182)", async () => {
  const d = await desk();
  const request = { type: "grant", name: "Guest", projectId: d.b.project, write: true };
  const { secret } = await d.b.hub().open(request as never);
  const call = (operation: string, payload: object) =>
    callOwner(secret, {
      ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, session: "g1" },
      payload: { projectId: d.b.project, expectedRevision: d.project().revision, ...payload },
    }) as Promise<{ claimedUntil?: string }>;
  await call("claim", { id: d.id });
  const said = await call("progress", { id: d.id, note: "x", wait: { for: "run", minutes: 240 } });
  const ends = d.b
    .hub()
    .status()
    .grants.find(({ name }) => name === "Guest") as { expiresAt?: string };
  d.goBy(62 * minute);
  // By now Hub has taken the work back, so what it said wasn't so.
  expect(d.left()).toBeLessThanOrEqual(0);
  expect(Date.parse(said.claimedUntil ?? ""), JSON.stringify(ends)).toBeLessThan(Date.now());
});

for (const waits of [false, true])
  test(`a ${waits ? "wait" : "word"} that is sent again counts once and gets the first result (B182)`, async () => {
    const d = await desk();
    const request = { type: "grant", name: "Guest", projectId: d.b.project, write: true };
    const { secret } = await d.b.hub().open(request as never);
    const call = (operation: string, payload: object, requestId = crypto.randomUUID()) =>
      callOwner(secret, {
        ...{ schemaVersion: 1, requestId, operation, session: "g1" },
        payload: { projectId: d.b.project, expectedRevision: d.project().revision, ...payload },
      }) as Promise<Record<string, unknown>>;
    await call("claim", { id: d.id });
    const requestId = crypto.randomUUID();
    const wait = { for: "the run", minutes: 240 };
    const word = { id: d.id, note: "It runs", ...(waits ? { wait } : {}) };
    expect(await call("progress", word, requestId)).toMatchObject({ ok: true });
    // The reply got lost, so it sends the same once more, as CLIENTS.md says.
    d.goBy(minute);
    expect(await call("progress", word, requestId)).toMatchObject({ ok: true });
  });

test("a pause of all agents ends a wait for good, also once they go on (B182)", async () => {
  const d = await desk();
  await d.keep();
  d.b.hub().pause(true);
  d.b.hub().pause(false);
  expect(d.left()).toBeLessThanOrEqual(25);
});

for (const again of [false, true])
  test(`the command wakes an agent that work is given to again${again ? ", also when it had it before" : ""} (B182)`, async () => {
    const d = await desk();
    const give = (name: string | null) => {
      d.goBy(minute);
      const assignee = name && { kind: "Agent", name };
      d.b.owner({ type: "edit", id: d.id, fields: { ...fieldsOf(d.item()), assignee } });
    };
    const first = again ? "Codex" : "Antigravity";
    give(first);
    await d.b.call(first, "c1", "claim", { id: d.id });
    await d.b.call(first, "c1", "release", { id: d.id, wait: { for: "the run" } });
    const at = await d.place(d.codex, "c1");
    give(null);
    give("Codex");
    d.goBy(minute);
    expect(await d.since(at, d.codex, "c1")).toEqual(["DE-1: assigned to you, by Owner"]);
  });
test("taking back something else leaves a wait alone (B182)", async () => {
  const d = await desk();
  const other = d.b.issue("Other");
  await d.keep();
  d.b.owner({ type: "hold", id: other, reason: "Not now" });
  d.b.owner({ type: "undo", event: d.project().revision });
  expect(d.left()).toBe(235);
});
