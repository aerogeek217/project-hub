import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { Sessions } from "../../apps/desktop/agents";
import { workflowStore } from "../../apps/desktop/workflow";
import { type Hub, talk } from "../../apps/runner/hub";
import { release, toolsLevel } from "../../packages/contracts/clients";
import { toldKeptMs } from "../../packages/contracts/crew";
import { type RunReport, run, runReport } from "../../packages/contracts/runs";
import { crew } from "../../packages/core/crew";
import { askWho } from "../../packages/core/guide";
import { callOwner } from "../../packages/platform/channel";
import { catalog, issue } from "../fixtures/requirements";

/*
 * What agents say of themselves on the way to the owner (B130, W24): over the real channel, into
 * a file of a made-up profile, and between a runner and a Hub of different levels.
 */
type Reply = Record<string, unknown> & { ok: boolean };
async function world() {
  const profile = mkdtempSync(join(tmpdir(), "hub-crew-"));
  const c = await catalog();
  let clock = Date.now();
  const open = (more: { readOnly?: boolean } = {}) =>
    workflowStore({ profile, now: () => clock, ...more });
  const store = open();
  const none = undefined;
  const sessions = new Sessions(c.store, async () => ({ ok: true }), none, none, none, none, store);
  const file = join(profile, "crew-v1.json");
  return {
    ...{ profile, c, store, sessions, file, open },
    later: (ms: number) => {
      clock += ms;
    },
    call: (secret: string, operation: string, payload: object = {}, more: object = {}) =>
      callOwner(secret, {
        ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
        client: { version: release, tools: toolsLevel },
        ...more,
      }) as Promise<Reply>,
    end: () => {
      sessions.close();
      c.store.close();
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
type World = Awaited<ReturnType<typeof world>>;
const trial = (name: string, run: (w: World) => Promise<void>) =>
  test(name, async () => {
    const w = await world();
    try {
      await run(w);
    } finally {
      w.end();
    }
  });
const grant = (projectId: string, name: string, write = true) =>
  ({ type: "grant", name, projectId, write }) as const;

trial("an agent says who it is, and only the profile and the owner's window have it", async (w) => {
  const { secret } = await w.sessions.open(grant(w.c.id, "Builder"));
  const { revision } = w.c.get();
  const said = { model: "Claude Opus 5.6", coordinator: "Conductor" };
  const reply = await w.call(secret, "me", said, { session: "one" });
  expect(reply).toMatchObject({ ok: true, you: { name: "Builder", session: "one", ...said } });
  expect(w.sessions.status().crew).toMatchObject([{ by: "Builder", session: "one", ...said }]);
  expect(JSON.parse(readFileSync(w.file, "utf8"))).toMatchObject([{ by: "Builder", ...said }]);
  // No project has it, and none is changed.
  expect(w.c.get().revision).toBe(revision);
  expect(JSON.stringify(w.c.get())).not.toContain("Opus");
  // What is left out stays, null takes it back, and nothing said is only a look.
  expect(await w.call(secret, "me", { coordinator: null }, { session: "one" })).toMatchObject({
    you: { name: "Builder", session: "one", model: said.model },
  });
  const before = readFileSync(w.file, "utf8");
  expect((await w.call(secret, "me", {}, { session: "one" })).you).not.toHaveProperty(
    "coordinator",
  );
  expect((await w.call(secret, "me", {}, { session: "two" })).you).toEqual({
    name: "Builder",
    session: "two",
  });
  expect(readFileSync(w.file, "utf8")).toBe(before);
  // It is still there after a restart, and gone after a week.
  expect(w.open().crew()).toMatchObject([{ model: said.model }]);
  w.later(toldKeptMs);
  expect(w.open().crew()).toEqual([]);
  expect(w.sessions.status().crew).toEqual([]);
});

trial("what isn't one plain line is refused with the reason, and nothing is kept", async (w) => {
  const { secret } = await w.sessions.open({ type: "session", name: "Conductor" });
  for (const bad of [
    { model: "x".repeat(61) },
    { model: "" },
    { model: "One\nTwo" },
    { model: "a\u202eb" },
    { coordinator: "  " },
    { model: "Codex", role: "owner" },
  ]) {
    const reply = await w.call(secret, "me", bad);
    expect(reply, JSON.stringify(bad)).toMatchObject({ ok: false, reason: "invalid" });
    expect(String(reply.why).length).toBeGreaterThan(20);
  }
  expect(w.store.crew()).toEqual([]);
  expect(existsSync(w.file)).toBe(false);
});

trial(
  "a project grant hears of no other project, and one that only reads says nothing",
  async (w) => {
    const other = w.c.store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title: "Secret plan" },
    }).id;
    const full = await w.sessions.open({ type: "session", name: "Conductor" });
    const mine = await w.sessions.open(grant(w.c.id, "Builder"));
    const reader = await w.sessions.open(grant(w.c.id, "Reader", false));
    await w.call(full.secret, "me", { model: "Opus", projectId: other }, { session: "lead" });
    const item = w.c.act(issue("Trim the oscillator"));
    const claim = { id: item, expectedRevision: w.c.get().revision };
    const session = { session: "one" };
    expect(await w.call(mine.secret, "claim", claim, session)).toMatchObject({ ok: true });
    const reply = await w.call(mine.secret, "me", { model: "Codex" }, session);
    // The lead said who it is, but nothing in this project shows it.
    const agents = [
      {
        name: "Builder",
        session: "one",
        model: "Codex",
        state: "working",
        works: [expect.any(String)],
        coordinator: "Owner",
      },
    ];
    expect(reply.agents).toEqual(agents);
    expect(JSON.stringify(reply)).not.toMatch(/Secret|Conductor|Opus/);
    const no = async (secret: string, payload: object) => await w.call(secret, "me", payload);
    for (const id of [other, crypto.randomUUID()])
      expect(await no(mine.secret, { projectId: id })).toMatchObject({ reason: "forbidden" });
    expect(await no(reader.secret, { model: "Haiku" })).toMatchObject({ reason: "forbidden" });
    expect(w.store.crew().map((one) => one.model)).toEqual(["Codex", "Opus"]);
    // Full access names the project it wants to know about, and without one there is no list.
    expect((await no(full.secret, { projectId: w.c.id })).agents).toEqual(agents);
    expect(await no(full.secret, {})).not.toHaveProperty("agents");
    expect(await no(full.secret, { projectId: crypto.randomUUID() })).toMatchObject({
      reason: "unavailable",
    });
  },
);

trial("it is asked once in a session, and never of a connector that can't answer", async (w) => {
  const { secret } = await w.sessions.open(grant(w.c.id, "Builder"));
  const reader = await w.sessions.open(grant(w.c.id, "Reader", false));
  const ask = async (operation: string, more: object = {}, key = secret) =>
    (await w.call(key, operation, {}, more)).me;
  expect(await ask("queue", { client: { version: "2.23.0", tools: 23 } })).toBeUndefined();
  expect(await ask("queue", { client: undefined })).toBeUndefined();
  expect(await ask("queue", {}, reader.secret)).toBeUndefined();
  expect(await ask("list", { session: "one" })).toBeUndefined();
  expect(await ask("queue", { session: "one" })).toBe(askWho);
  expect(await ask("standard", { session: "one" })).toBeUndefined();
  expect(await ask("standard", { session: "two" })).toBe(askWho);
  await w.call(secret, "me", { model: "Codex" }, { session: "three" });
  expect(await ask("standard", { session: "three" })).toBeUndefined();
  // Nothing is refused to one that doesn't answer.
  const item = w.c.act(issue("Trim the oscillator"));
  const claim = { id: item, expectedRevision: w.c.get().revision };
  expect(await w.call(secret, "claim", claim, { session: "two" })).toMatchObject({ ok: true });
  // While agents are paused it can still say it.
  w.sessions.pause(true);
  expect(await w.call(secret, "me", { model: "Opus" }, { session: "two" })).toMatchObject({
    ok: true,
  });
});

trial("a file that is damaged or can't be written stops nothing", async (w) => {
  for (const text of ["not JSON", '{"by":"x"}', '[{"by":"Builder","at":1,"full":true}]']) {
    writeFileSync(w.file, text);
    expect(w.open().crew(), text).toEqual([]);
  }
  // A try-out leaves the profile as it is.
  w.open({ readOnly: true }).tell({ by: "Builder" }, { model: "Opus" });
  expect(readFileSync(w.file, "utf8")).toContain("full");
  // A sign of life that says the same isn't written each time, but in time so that it stays.
  const store = w.open();
  store.tell({ by: "Builder" }, { model: "Opus" });
  const first = readFileSync(w.file, "utf8");
  w.later(60_000);
  store.tell({ by: "Builder" }, { model: "Opus" });
  expect(readFileSync(w.file, "utf8")).toBe(first);
  w.later(3_600_000);
  store.tell({ by: "Builder" }, { model: "Opus" });
  expect(readFileSync(w.file, "utf8")).not.toBe(first);
});

const about = (more: Partial<RunReport> = {}): RunReport => ({
  ...{ run: crypto.randomUUID(), projectId: "p", role: "worker", service: "claude" },
  state: "running",
  ...more,
});

trial(
  "a run's model comes from its settings, and the runs file stays as the build before reads it",
  async (w) => {
    const { secret } = await w.sessions.open({ type: "session", name: "Runner" });
    const one = about({ projectId: w.c.id, model: "opus" });
    expect(await w.call(secret, "run", one)).toMatchObject({ ok: true });
    const kept = JSON.parse(readFileSync(join(w.profile, "runs-v1.json"), "utf8"));
    expect(kept).toHaveLength(1);
    expect(kept[0]).not.toHaveProperty("model");
    expect(run.array().safeParse(kept).success).toBe(true);
    const row = () =>
      crew({
        projects: [w.c.get()],
        told: w.store.crew(),
        runs: w.store.runs(),
        ...{ now: Date.now(), today: 0 },
      })[0];
    expect(row()).toMatchObject({
      name: "Runner",
      session: one.run,
      model: { text: "opus", by: "run" },
    });
    // The agent of that run says better what it is, and it isn't asked before.
    const queue = await w.call(secret, "queue", {}, { session: one.run });
    expect(queue).not.toHaveProperty("me");
    await w.call(secret, "me", { model: "Claude Opus 5.6" }, { session: one.run });
    expect(row()?.model).toEqual({ text: "Claude Opus 5.6", by: "agent" });
    // Another agent can't speak for that run, nor name its model.
    const stranger = await w.sessions.open({ type: "session", name: "Stranger" });
    expect(await w.call(stranger.secret, "run", { ...one, model: "x" })).toMatchObject({
      ok: false,
    });
    expect(w.store.crew().map((said) => said.by)).toEqual(["Runner", "Runner"]);
    expect(await w.call(secret, "run", { ...one, model: "x".repeat(61) })).toMatchObject({
      reason: "invalid",
    });
    // A runner of the level before names none.
    expect(await w.call(secret, "run", about({ projectId: w.c.id }))).toMatchObject({ ok: true });
  },
);

test("a runner names the model to a Hub that knows it, and does without for one that doesn't", async () => {
  const before = runReport.omit({ model: true });
  const heard: Record<string, unknown>[] = [];
  const hub = (schema: { safeParse(x: unknown): { success: boolean } }): Hub => ({
    async ask(_who, operation, payload) {
      expect(operation).toBe("run");
      heard.push(payload);
      const taken = schema.safeParse(payload).success;
      return taken
        ? { ok: true, requestId: "r", paused: false }
        : { ok: false, reason: "invalid", requestId: "r" };
    },
  });
  const who = { grantFile: "x" };
  const one = about();
  const old = talk(hub(before));
  for (let i = 0; i < 2; i++) expect(await old.report(who, one, "opus")).toEqual({ paused: false });
  // It is refused once for each run, so that a Hub that was updated hears of the next one.
  expect(heard.map((h) => h.model)).toEqual(["opus", undefined, undefined]);
  heard.length = 0;
  const now = talk(hub(runReport));
  expect(await now.report(who, one, "m".repeat(100))).toEqual({ paused: false });
  expect(await now.report(who, about())).toEqual({ paused: false });
  expect(heard.map((h) => h.model)).toEqual(["m".repeat(60), undefined]);
  // What is refused for another reason stays refused.
  expect(await now.report(who, { ...one, service: "NO" }, "opus")).toBeUndefined();
});
