import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { z } from "zod";
import { Sessions } from "../apps/desktop/agents";
import { release, tools, toolsLevel } from "../packages/contracts/clients";
import { dispatch, historySince } from "../packages/core/clients";
import { issueStandard } from "../packages/core/standard";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";

/* Synthetic projects in memory only (B71). */
async function catalog() {
  const store = await openCatalog(":memory:");
  const p = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Demo", key: "DE" },
  });
  const id = crypto.randomUUID();
  const owner = (action: object, requestId = crypto.randomUUID()) =>
    store.work(
      { projectId: p.id, requestId, expectedRevision: store.get(p.id)?.revision, action },
      "owner",
    );
  owner({ type: "create", fields: { kind: "Issue", title: "Sweep" } }, id);
  return { store, p, id, owner };
}

test("a long note is marked cut and reads back whole by its revision (B71)", async () => {
  const { store, p, id, owner } = await catalog();
  const grant = (write: boolean) => ({ client: "g/a", projectId: p.id, write, name: "Builder" });
  const read = (operation: string, payload: object, write = true) =>
    dispatch(store, grant(write), {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload,
    }) as Record<string, unknown> & { activity: Record<string, unknown>[] };
  // The size of the comment that AircraftMX AI-14 lost at revision 246.
  const long = `${"Requirement. ".repeat(228)}END`;
  expect(long).toHaveLength(2967);
  owner({ type: "comment", id, note: "Short" });
  const at = owner({ type: "comment", id, note: long }).revision;

  const [short, cut] = read("inspect", { id: "DE-1" }).activity;
  expect(short).toMatchObject({ note: "Short" });
  expect(short).not.toHaveProperty("cut");
  expect(cut).toMatchObject({ revision: at, cut: true, length: 2967 });
  expect(cut?.note).toHaveLength(1500);

  // One note, whole, through the same scoped tool.
  const whole = read("inspect", { id: "DE-1", revision: at });
  expect(whole).toMatchObject({
    ok: true,
    key: "DE-1",
    revision: store.get(p.id)?.revision,
    note: { revision: at, by: "Owner", type: "comment", note: long },
  });
  expect(whole).not.toHaveProperty("activity");
  expect(whole).not.toHaveProperty("description");

  // A revision with no note on this item, and a read-only grant.
  expect(read("inspect", { id: "DE-1", revision: 2 })).toMatchObject({ reason: "unavailable" });
  expect(read("inspect", { id: "DE-1", revision: 999 })).toMatchObject({ reason: "unavailable" });
  owner({ type: "create", fields: { kind: "Issue", title: "Other" } });
  expect(read("inspect", { id: "DE-2", revision: at })).toMatchObject({ reason: "unavailable" });
  expect(read("inspect", { id: "DE-1", revision: at }, false)).toMatchObject({
    reason: "forbidden",
  });

  // History lines mark the cut as well.
  const lines = historySince(store.get(p.id) as never, 0, store.notes).history as Record<
    string,
    unknown
  >[];
  expect(lines.find((l) => l.revision === at)).toMatchObject({ cut: true, length: 2967 });
  expect(lines.find((l) => l.note === "Short")).not.toHaveProperty("cut");
  store.close();
});

test("a connector older than the app is told so, and a claim with no session says so (B71)", async () => {
  const { store, p } = await catalog();
  const sessions = new Sessions(store, async () => {
    throw Error("unexpected");
  });
  try {
    const agent = await sessions.open({ type: "session", name: "Builder" });
    const call = (operation: string, payload: object, more: object = {}) =>
      callOwner(agent.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload: { projectId: p.id, ...payload },
        ...more,
      }) as Promise<Record<string, unknown>>;
    const current = { client: { version: release, tools: toolsLevel } };

    // A connector from before B71 sends no version.
    const old = await call("list", {});
    expect(old).toMatchObject({ ok: true, outdated: true, hub: release, connector: null });
    expect(
      await call("list", {}, { client: { version: "0.18.0", tools: toolsLevel - 1 } }),
    ).toMatchObject({ ok: true, outdated: true, hub: release, connector: "0.18.0" });
    // A refusal carries the warning too, so the agent sees why a new argument failed.
    expect(await call("inspect", { id: "DE-9" })).toMatchObject({ ok: false, outdated: true });

    // A current connector gets no extra fields.
    const fresh = await call("list", {}, current);
    expect(fresh).toMatchObject({ ok: true });
    for (const field of ["outdated", "hub", "connector", "noSession"])
      expect(fresh).not.toHaveProperty(field);
    expect(await call("standard", {}, current)).toMatchObject({ ok: true, hub: release });

    // A claim that names no session speaks for the whole grant.
    const revision = () => store.get(p.id)?.revision;
    const bare = await call("claim", { id: "DE-1", expectedRevision: revision() }, current);
    expect(bare).toMatchObject({ ok: true, noSession: true });
    await call("release", { id: "DE-1", expectedRevision: revision() }, current);
    const named = await call(
      "claim",
      { id: "DE-1", expectedRevision: revision() },
      { ...current, session: "s1" },
    );
    expect(named).toMatchObject({ ok: true });
    expect(named).not.toHaveProperty("noSession");

    // Conflicts are checked for the whole project, as before.
    expect(
      await call(
        "progress",
        { id: "DE-1", expectedRevision: 1, note: "Late" },
        {
          ...current,
          session: "s1",
        },
      ),
    ).toMatchObject({ ok: false, reason: "conflict", cause: "stale", revision: revision() });
  } finally {
    sessions.close();
    store.close();
  }
});

test("the tools level rises with the tools, and the release matches the package (B71, B60, B61, B62, B63, B64, B65, B137, B161)", () => {
  const shape = createHash("sha256")
    .update(
      JSON.stringify(Object.entries(tools).map(([name, schema]) => [name, z.toJSONSchema(schema)])),
    )
    .digest("hex")
    .slice(0, 16);
  // When this fails the tools changed: raise `toolsLevel` and record the new pair here.
  expect({ level: toolsLevel, shape }).toEqual({ level: 38, shape: "0215cfb6b4ca9e40" });
  expect(release).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
});

test("the standard says how to catch up after a stale conflict (B71)", () => {
  expect(issueStandard).toContain("read `project` with `since`, your last revision");
  expect(issueStandard).toContain("outdated");
});
