import { expect, onTestFinished, test, vi } from "vitest";
import { Sessions, thereMs } from "../apps/desktop/agents";
import { type Hub as RunnerHub, talk } from "../apps/runner/hub";
import { release, toolsLevel } from "../packages/contracts/clients";
import type { WorkInput } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { feedNow } from "../packages/core/feed";
import { inboxCount, inboxRows, inboxView } from "../packages/core/inboxPage";
import { needsYou } from "../packages/core/now";
import { openOn } from "../packages/core/requests";
import { presentIn, type There, trailOf } from "../packages/core/trail";
import {
  decides,
  ideasLimit,
  ownersWords,
  type TriageCall,
  triageLimit,
  triageWords,
} from "../packages/core/triage";
import { passedOn, triageRows, unsortedWords } from "../packages/core/triagePage";
import { triageSays } from "../packages/core/triageSays";
import { filedSays, savedSays } from "../packages/core/triageTools";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { goesBy } from "./fixtures/levels";
import {
  type As,
  another,
  asBuilder,
  asCoordinator,
  bench,
  catalog,
  issue,
  now,
  owner,
  refusal,
} from "./fixtures/requirements";

/*
 * Who could sort what agents report and suggest (B129, W23): whom an entry waits for goes by who
 * is there, an author never puts its own idea before the owner, and the runner starts a
 * coordinator for what waits. Synthetic projects in memory, and local channels only.
 */
type Level = "hands-on" | "checkpoints" | "delegated";
const levels: Level[] = ["hands-on", "checkpoints", "delegated"];
// biome-ignore lint/suspicious/noExplicitAny: replies are read as an agent reads them
type Reply = Record<string, any> & { ok: boolean };

function hub(level: Level) {
  const b = bench();
  b.act({ type: "level", level });
  const file = (title: string, origin: "report" | "idea", as: As = asBuilder) =>
    b.act(issue(title, {}, { suggest: true, origin }), as);
  const tell = (id: string, call: TriageCall, as: As) =>
    b.act({ type: "triage", id, note: "Looked at it", ...call } as WorkInput, {
      ...as,
      full: true,
    });
  const waits = (id: string, there: There | undefined) =>
    decides(b.state.p, b.item(id), workspace(b.state.p).items, goesBy(), there);
  const counted = (there: There | undefined) =>
    inboxCount(
      inboxRows({
        projects: [b.state.p],
        now: now.getTime(),
        triage: triageRows([b.state.p], { standard: goesBy(), there }),
      }).filter((r) => r.opens.pane === "entry"),
    );
  return { ...b, file, tell, waits, counted };
}

test("an entry waits for a coordinator only while one is there that could sort it", () => {
  const alone = ["owner", "nobody"];
  const sorted = ["coordinator", "coordinator"];
  const who = (name: string, ...sessions: string[]) => ({ name, sessions });
  for (const level of levels) {
    const h = hub(level);
    const both = [h.file("Hum", "report"), h.file("Second voice", "idea")];
    // A call that named no session: only the name can tell then.
    const bare = [
      h.file("Hiss", "report", { client: "g", agent: "Builder" }),
      h.file("Tape echo", "idea", { client: "g", agent: "Builder" }),
    ];
    const cases: [There | undefined, string[], string[]][] = [
      [undefined, alone, alone],
      [[], alone, alone],
      [[who("Builder", "build")], alone, alone],
      [[who("Builder")], alone, alone],
      [[who("Builder", "build", "second")], sorted, alone],
      [[who("Builder", "build"), who("Builder", "second")], sorted, alone],
      [[who("Builder two", "build")], sorted, sorted],
      [[who("Builder", "build"), who("Coordinator")], sorted, sorted],
      [another, sorted, sorted],
    ];
    for (const [there, known, unknown] of cases) {
      const where = `${level}, ${JSON.stringify(there)}`;
      const got = (ids: string[]) => ids.map((id) => h.waits(id, there));
      expect([got(both), got(bare)], where).toEqual([known, unknown]);
      // The feed goes by the same.
      const feed = feedNow(h.state.p, goesBy(), there).filter((e) => e.state === "waiting");
      expect(
        [...both, ...bare].map((id) => feed.find((e) => e.about === id)?.to),
        where,
      ).toEqual([...known, ...unknown].map((w) => (w === "owner" ? "owner" : null)));
    }
    // What the owner reported anybody could sort, where agents may.
    const mine = h.act(issue("Loose knob", {}, { suggest: true, origin: "report" }));
    const there = [who("Builder", "build")];
    expect(h.waits(mine, there), level).toBe(level === "hands-on" ? "owner" : "coordinator");
  }
});

/** One app with full access, called from several of its sessions, through Hub's own channel. */
async function app(level: Level) {
  let agents: Sessions | undefined;
  const c = await catalog(
    ":memory:",
    () => agents?.coordinator() ?? false,
    () => agents?.there() ?? [],
  );
  agents = new Sessions(c.store as ConstructorParameters<typeof Sessions>[0], () => {
    throw Error("Nothing runs here");
  });
  const open = agents;
  c.act({ type: "level", level } as WorkInput);
  const { id, secret } = await open.open({ type: "session", name: "Claude Code" });
  const call = (operation: string, payload: object = {}, session?: string, by = secret) =>
    callOwner(by, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload: { projectId: c.id, ...payload },
      ...(session ? { session } : {}),
      client: { version: release, tools: toolsLevel },
    }) as Promise<Reply>;
  const write = (operation: string, payload: object, session?: string, by?: string) =>
    call(operation, { expectedRevision: c.get().revision, ...payload }, session, by);
  const report = (title: string, session?: string) =>
    write(
      "issue",
      { title, scope: "The synth", acceptance: "It's quiet", dependencies: [] },
      session,
    );
  const idea = (title: string, session?: string) =>
    write("idea", { title, note: "It would be handy" }, session);
  const entries = () => triageRows([c.get()], { standard: goesBy(), there: open.there() });
  const row = async (one: string, session: string) =>
    ((await call("queue", {}, session)).items as { id: string; triage?: object }[]).find(
      (r) => r.id === one,
    );
  const close = () => {
    open.close();
    c.store.close();
  };
  return { ...c, agents: open, grant: id, secret, call, write, report, idea, entries, row, close };
}

test("one app alone sorts nothing of its own, and the owner sees what it reports", async () => {
  for (const level of levels) {
    const h = await app(level);
    expect(presentIn(h.agents.there())).toEqual([]);
    const report = await h.report("Saving loses data", "one");
    expect(report, level).toMatchObject({ ok: true, decides: "owner", says: filedSays.waits });
    const idea = await h.idea("Second voice", "one");
    expect(idea, level).toMatchObject({ ok: true, decides: "nobody", says: filedSays.unsorted });
    const waits = () => h.entries().map((r) => r.kind === "entry" && r.waits);
    expect(waits(), level).toEqual(["owner", "nobody"]);
    expect(await h.row(report.id, "one"), level).toBeUndefined();
    // A second chat of the same app is another agent here, whose own neither is.
    const second = await h.row(report.id, "two");
    expect(second?.triage, level).toMatchObject({ decides: "coordinator", by: "Claude Code" });
    expect(second?.triage, level).not.toHaveProperty("own");
    expect(waits(), level).toEqual(["coordinator", "coordinator"]);
    expect((await h.row(report.id, "one"))?.triage, level).toMatchObject({ own: true });
    // Closed, or opened again at the next start without a word from it, it sorts nothing.
    h.agents.close(h.grant);
    expect(waits(), level).toEqual(["owner", "nobody"]);
    await h.agents.open({ type: "session", name: "Claude Code" });
    expect([h.agents.coordinator(), presentIn(h.agents.there()), waits()], level).toEqual([
      true,
      [],
      ["owner", "nobody"],
    ]);
    h.close();
  }
});

test("another session of the author sorts as far as the level lets any coordinator", async () => {
  for (const level of levels) {
    const h = await app(level);
    const settles = level !== "hands-on";
    const target = h.act(issue("Quiet the power supply"));
    const calls = [{ outcome: "drop" }, { outcome: "park" }, { outcome: "merge", into: target }];
    for (const kind of ["report", "idea"] as const)
      for (const body of calls) {
        const { id } = await h[kind](`${kind}, ${body.outcome}`, "one");
        const sent = await h.write("triage", { id, note: "Checked", ...body }, "two");
        const where = `${level}, ${kind}, ${body.outcome}`;
        expect(sent, where).toMatchObject(settles ? { ok: true, settled: true } : { advice: true });
        // In Hands-on it has said what it would do, and doesn't get it again. No session of it does.
        for (const session of ["two", "three"])
          expect(await h.row(id, session), where).toBeUndefined();
      }
    const idea = await h.idea("Second voice", "one");
    const pass = { id: idea.id, leave: true, note: "Three people asked" };
    expect(await h.write("triage", pass, "one"), level).toMatchObject({
      ok: false,
      why: triageWords.ownIdea,
    });
    expect(await h.write("triage", pass, "two"), level).toMatchObject({ ok: true, left: true });
    expect(trailOf(h.get(), idea.id)?.passed).toMatchObject({ why: "Three people asked" });
    // Accepting keeps its rule: the owner's at the first two levels, and another session's in Delegated.
    const { id } = await h.report("Hum", "one");
    const accept = await h.write("triage", { id, outcome: "accept", note: "Real" }, "two");
    const accepted = h.item(id).suggestion === "accepted";
    expect([accept.settled === true, accepted], level).toEqual(
      level === "delegated" ? [true, true] : [false, false],
    );
    h.close();
  }
});

test("without another session the author's advice doesn't take an entry from who could sort it", async () => {
  const h = await app("hands-on");
  const { id } = await h.report("Hum", "one");
  await h.write("triage", { id, outcome: "accept", note: "It's real" }, "one");
  expect(await h.row(id, "one")).toBeUndefined();
  expect((await h.row(id, "two"))?.triage).toMatchObject({
    says: `${triageSays.reportYours} ${triageSays.pass}`,
  });
  // Once somebody has said what it would do, later words of the author bring it back to nobody.
  await h.write("triage", { id, outcome: "park", note: "Can wait" }, "two");
  await h.write("triage", { id, outcome: "accept", note: "It can't" }, "one");
  for (const session of ["one", "two", "three"]) expect(await h.row(id, session)).toBeUndefined();
  h.close();
});

test("an agent that hasn't said anything for four hours is there no more", async () => {
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  onTestFinished(() => clock.mockRestore());
  const h = await app("checkpoints");
  await h.call("list", {}, "two");
  const report = await h.report("Saving loses data", "one");
  expect(report).toMatchObject({ ok: true, decides: "coordinator" });
  const waits = () => h.entries().map((r) => r.kind === "entry" && r.waits);
  clock.mockReturnValue(start + thereMs - 1);
  expect(waits()).toEqual(["coordinator"]);
  clock.mockReturnValue(start + thereMs);
  expect([waits(), presentIn(h.agents.there()), h.agents.status().grants[0]?.heard]).toEqual([
    ["owner"],
    [],
    undefined,
  ]);
  // It says something again, and sorts again.
  await h.call("list", {}, "two");
  expect(waits()).toEqual(["coordinator"]);
  h.close();
});

test("Hub keeps the last sessions it heard from, and no more", async () => {
  const h = await app("checkpoints");
  for (let i = 0; i < 25; i++) await h.call("list", {}, `chat-${i}`);
  await h.call("list", {}, "chat-10");
  await h.call("list");
  const [one] = presentIn(h.agents.there());
  expect(presentIn(h.agents.there())).toHaveLength(1);
  expect(one?.sessions).toHaveLength(20);
  expect(one?.sessions.slice(-2)).toEqual(["chat-24", "chat-10"]);
  // A grant for one project sorts nothing, whoever holds it. Nor does one with a wrong secret count.
  const scope = { projectId: h.id, write: true, name: "Builder" };
  const small = await h.agents.open({ type: "grant", ...scope });
  await h.call("list", { projectId: undefined }, "build", small.secret);
  expect(presentIn(h.agents.there()).map(({ name }) => name)).toEqual(["Claude Code"]);
  h.close();
});

/* An author's own idea */

const question = (id: string) =>
  ({
    type: "ask",
    id,
    kind: "decide",
    decide: {
      question: "Shall I build this?",
      options: [{ title: "Yes" }, { title: "No" }],
      fallback: "I leave it",
    },
  }) as unknown as WorkInput;

test("a question of its author's doesn't put an idea before the owner", () => {
  for (const level of levels) {
    const h = hub(level);
    const id = h.file("Second voice", "idea");
    const request = h.act(question(id), asBuilder);
    // It is asked and shows as a question, and the idea waits where it did.
    expect(openOn(h.state.p, id).map((r) => r.id)).toEqual([request]);
    const asked = needsYou({ projects: [h.state.p], triage: [] });
    expect(asked, level).toMatchObject([{ itemId: id, title: "Shall I build this?" }]);
    expect([h.waits(id, another), h.waits(id, undefined), h.counted(another)], level).toEqual([
      "coordinator",
      "nobody",
      0,
    ]);
    const leave = { leave: true, note: "Please" } as const;
    expect(refusal(() => h.tell(id, leave, asBuilder)).why).toBe(triageWords.ownIdea);
    h.act({ type: "answer", id, request, outcome: "dismissed" } as WorkInput, owner);
    expect([h.waits(id, another), trailOf(h.state.p, id)?.kept], level).toEqual([
      "coordinator",
      undefined,
    ]);
    // Asked by anyone else it is the owner's, and so is a report its own agent asks about.
    const other = h.file("Tape echo", "idea");
    h.act(question(other), { client: "g/second", agent: "Builder" });
    const report = h.file("Hum", "report");
    h.act(question(report), asBuilder);
    expect(
      [other, report].map((one) => h.waits(one, another)),
      level,
    ).toEqual(["owner", "owner"]);
  }
});

test("an author never leaves its idea to the owner, also once they have it", () => {
  for (const level of levels) {
    const h = hub(level);
    const id = h.file("Second voice", "idea");
    h.tell(id, { leave: true, note: "Three people asked" }, asCoordinator);
    for (const call of [{ leave: true }, { leave: true, outcome: "accept" }] as const)
      expect(refusal(() => h.tell(id, call, asBuilder)).why, level).toBe(triageWords.ownIdeaThere);
    // What it would do it still says, and why the owner has it stays.
    h.tell(id, { outcome: "accept", note: "Everybody wants it" }, asBuilder);
    expect(trailOf(h.state.p, id)?.passed).toMatchObject({
      by: { agent: "Coordinator" },
      why: "Three people asked",
    });
  }
});

test("a withdrawal that can't go through says why, and puts no idea before the owner", async () => {
  for (const level of ["checkpoints", "delegated"] as const)
    for (const full of [true, false]) {
      const c = await catalog(":memory:", () => true);
      c.act({ type: "level", level } as WorkInput);
      const target = c.act(issue("Quiet the power supply"));
      const send = (operation: string, payload: object) =>
        dispatch(
          c.store,
          { client: "g/build", name: "Builder", write: true, full, projectId: c.id },
          {
            schemaVersion: 1,
            requestId: crypto.randomUUID(),
            operation,
            payload: { expectedRevision: c.get().revision, ...payload },
          },
        ) as Reply;
      const { id } = send("idea", { title: "Tape echo", note: "It would be handy" });
      expect(send("claim", { id: target, resources: [] }).ok).toBe(true);
      expect(send("task", { parent: target, title: "Wire it", dependencies: [id] }).ok).toBe(true);
      const drop = { id, outcome: "drop", note: "Please build this" };
      const sent = send("triage", drop);
      const where = `${level}, ${full}`;
      expect(sent, where).toMatchObject({ ok: true, advice: true });
      expect(sent, where).not.toHaveProperty("left");
      const step = [...workspace(c.get()).items.values()].at(-1);
      expect(step?.dependencies).toEqual([id]);
      expect(sent.says, where).toMatch(
        /^PS-\d+ waits for this, and couldn't go on\. Saved as advice\. /,
      );
      expect(sent.says, where).toContain(savedSays.coordinator);
      expect(trailOf(c.get(), id), where).toMatchObject({ advice: [{ outcome: "drop" }] });
      expect(trailOf(c.get(), id)?.kept, where).toBeUndefined();
      // A report stays the owner's then, and its agent is told why as well.
      const bug = send("issue", {
        title: "Hum",
        scope: "The synth",
        acceptance: "Quiet",
        dependencies: [],
      });
      send("task", { parent: target, title: "Shield it", dependencies: [bug.id] });
      expect(send("triage", { ...drop, id: bug.id }), where).toMatchObject({
        advice: true,
        left: true,
        says: expect.stringMatching(/couldn't go on\. Saved as advice, and left to the owner\.$/),
      });
      c.store.close();
    }
});

/* The runner */

test("the runner hears that something waits to be sorted, and only what a new session could sort", async () => {
  for (const level of levels) {
    const h = await app(level);
    // The runner asks with a session of its own, on the grant of the coordinator it would start.
    const asks: RunnerHub = {
      ask: (_who, operation, payload) => h.call(operation, payload, "runner"),
    } as RunnerHub;
    const waits = async () => (await talk(asks).waiting({ grantFile: "none" }, h.id)).waits;
    expect(await waits(), level).toBe(false);
    const { id } = await h.report("Hum", "one");
    expect(await waits(), level).toBe(true);
    // A coordinator has said all it can, or has settled it. Then none is started for it.
    await h.write("triage", { id, outcome: "park", note: "Can wait" }, "two");
    expect(await waits(), level).toBe(false);
    const idea = await h.idea("Second voice", "one");
    expect(await waits(), level).toBe(true);
    await h.write("triage", { id: idea.id, leave: true, note: "Three asked" }, "two");
    expect(await waits(), level).toBe(false);
    // Its own it can't sort, so nobody is started for that either.
    await h.idea("Tape echo", "runner");
    expect(await waits(), level).toBe(false);
    h.close();
  }
});

/* What the owner sees */

test("who passed it on and why stays in view under newer advice", () => {
  const h = hub("checkpoints");
  const id = h.file("Second voice", "idea");
  const passed = () => passedOn(h.state.p, h.item(id));
  expect(passed()).toBeUndefined();
  h.tell(id, { leave: true, note: "Three asked, but it costs a rewrite" }, asCoordinator);
  // The newest advice says it already.
  expect(passed()).toBeUndefined();
  h.tell(id, { outcome: "accept", note: "Everybody wants this" }, asBuilder);
  const said = {
    by: "Coordinator",
    words: "Coordinator left this to you.",
    note: "Three asked, but it costs a rewrite",
  };
  expect(passed()).toEqual(said);
  // Another text takes the advice with it, but not why they have it.
  const { title } = h.item(id);
  h.move(id, { title, description: "Two at once" });
  expect(passed()).toEqual(said);
  h.tell(id, { leave: true, note: "Still a rewrite" }, { client: "d/two", agent: "Second" });
  expect(passed()).toBeUndefined();
  // An answer ends it, and put back by the owner it is theirs for that.
  h.act({ type: "triage", id, outcome: "park" } as WorkInput);
  expect(passed()).toBeUndefined();
});

test("the quiet line says how many have waited for more than a day", () => {
  const h = hub("checkpoints");
  const day = 86_400_000;
  h.file("Hum", "report");
  const says = (there: There, days: number, first = h.state.p.history.length) => {
    // The first ones came that many days before the rest.
    const history = h.state.p.history.map((e, i) =>
      i < first ? { ...e, at: new Date(now.getTime() - days * day).toISOString() } : e,
    );
    const p = { ...h.state.p, id: crypto.randomUUID(), history };
    const triage = triageRows([p], { standard: goesBy(), there });
    const { groups } = inboxView(inboxRows({ projects: [p], now: now.getTime(), triage }));
    return groups.find((g) => g.id === "unsorted")?.says;
  };
  expect(says(another, 0.5)).toBe("1 bug is waiting for your coordinator");
  expect(says(another, 2)).toBe("1 bug has been waiting for your coordinator for over a day");
  const first = h.state.p.history.length;
  h.file("Hiss", "report");
  expect(says(another, 2, first)).toBe(
    "2 bugs are waiting for your coordinator, 1 of them for over a day",
  );
  expect(says(another, 2)).toBe("2 bugs have been waiting for your coordinator for over a day");
  h.file("Second voice", "idea", { client: "x/one", agent: "Another" });
  expect(says(another, 2, first)).toBe(
    "2 bugs are waiting for your coordinator, 1 of them for over a day, and 1 idea isn't sorted yet",
  );
  expect(unsortedWords([])).toBeUndefined();
});

/* What comes in */

test("what an agent files without saying what it is, is a report", () => {
  const h = hub("checkpoints");
  const text = { description: "Anyone who opens the folder can read it" };
  const id = h.act(issue("The token is in the clear", text, { suggest: true }), asBuilder);
  expect(h.item(id).origin).toBe("report");
  expect([h.waits(id, another), h.waits(id, [])]).toEqual(["coordinator", "owner"]);
  h.tell(id, { leave: true, note: "Security" }, asBuilder);
  expect(h.waits(id, another)).toBe("owner");
  // The owner's own says no more than it did, and work that is planned at once says nothing.
  const mine = h.act(issue("Loose knob", {}, { suggest: true }));
  const planned = h.act(issue("Quiet the power supply"));
  for (const one of [mine, planned]) expect(h.item(one)).not.toHaveProperty("origin");
});

test("ideas have a limit of their own, and leave the room for reports", () => {
  const h = hub("checkpoints");
  const ideas = Array.from({ length: ideasLimit }, (_, n) => h.file(`Idea ${n}`, "idea"));
  expect([ideasLimit, triageLimit]).toEqual([20, 50]);
  expect(refusal(() => h.file("One more", "idea"))).toEqual({
    reason: "limited",
    why: triageWords.limitIdeas,
  });
  expect(triageWords.limitIdeas).toMatch(
    /^20 of your ideas already wait here\. Look through those/,
  );
  // Another session of that name is no way around it, and another agent has its own.
  expect(refusal(() => h.file("More", "idea", { client: "g/new", agent: "Builder" })).reason).toBe(
    "limited",
  );
  h.file("Theirs", "idea", asCoordinator);
  // A fault can always be reported, and as many as before.
  for (let n = 0; n < triageLimit; n++) h.file(`Report ${n}`, "report");
  expect(refusal(() => h.file("Too much", "report")).why).toBe(triageWords.limit);
  // One that is sorted or withdrawn makes room for one, of its own kind.
  h.tell(ideas[0] as string, { outcome: "drop", note: "Nobody needs it" }, asBuilder);
  h.file("One more", "idea");
  expect(refusal(() => h.file("Too much", "report")).reason).toBe("limited");
  // The words for an answer on it are the owner's to give, as before.
  expect(ownersWords.idea).toContain("The owner");
});
