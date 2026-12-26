import { expect, test, vi } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { type Project, project } from "../packages/contracts";
import { release, toolsLevel } from "../packages/contracts/clients";
import { defaults } from "../packages/contracts/preferences";
import type { Item, WorkInput } from "../packages/contracts/work";
import { dispatch, type Owner } from "../packages/core/clients";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { type As, asBuilder, asCoordinator, bench, catalog, issue } from "./fixtures/requirements";

/* How an agent finds its work in a project with `list` (B161, ADR 0083). Made-up projects only. */

type Row = Record<string, unknown> & { key: string; title: string; stage: string };
type Listed = Record<string, unknown> & {
  ok: boolean;
  items: Row[];
  next: number | null;
  count: number;
  finished?: number;
  says?: string;
  why?: string;
};
const agent = (name: string) => ({ kind: "Agent", name }) as const;
/** Asks as one agent. The grant can only read, unless it says other. */
const asks =
  (db: Owner, projectId: string, { as = "Builder", write = false } = {}) =>
  (payload: object = {}, operation = "list") =>
    dispatch(
      db,
      { client: `${as}/one`, name: as, projectId, write },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
    ) as Listed;
const titles = ({ items }: Listed) => items.map((row) => row.title);

/** One of each: every way an item can stand that a list must not mix up. */
async function mixed() {
  const c = await catalog(":memory:", () => true);
  const worker = (as: As) => agent(as.agent ?? "");
  const claim = (id: string, as = asBuilder) =>
    c.act({ type: "claim", id, worker: worker(as) }, as);
  const epic = (title: string, lane: string, more: object = {}) =>
    c.act({ type: "create", fields: { kind: "Epic", title, lane, ...more } } as WorkInput);
  const triaged = (title: string, outcome?: object) => {
    const id = c.act(
      { type: "create", fields: { kind: "Issue", title }, suggest: true } as never,
      asBuilder,
    );
    if (outcome) c.act({ type: "triage", id, note: "Looked at it", ...outcome } as WorkInput);
    return id;
  };
  const sound = epic("Sound", "Now");
  const keys = epic("Keys", "Next", { parent: sound });
  const box = epic("Case", "Later");
  const under = (title: string, parent: string, more: object = {}) =>
    c.act(issue(title, { parent, ...more }));
  const filter = under("Tune the filter", sound);
  claim(filter);
  const step = c.act(
    {
      type: "create",
      fields: { kind: "Subtask", title: "Measure it", parent: filter },
    } as WorkInput,
    asBuilder,
  );
  const spring = under("Fit a spring", keys);
  const held = under("Held up", sound);
  c.act({ type: "hold", id: held, reason: "Not yet" } as WorkInput);
  const waits = under("Waits for the filter", sound, { dependencies: [filter] });
  const lid = under("Draw the lid", box);
  const given = under("For Scout", keys, { assignee: agent("Scout") });
  const mine = under("For Builder", keys, { assignee: agent("Builder") });
  const review = under("Check the panel", sound);
  c.deliver(review, asCoordinator);
  const done = under("Paint the panel", sound);
  c.move(done, { stage: "Done" });
  const alone = c.act(issue("Write a manual"));
  const waiting = triaged("It hums");
  const parked = triaged("A second display", { outcome: "park" });
  const dropped = triaged("It is blue", { outcome: "drop" });
  const merged = triaged("It hums too", { outcome: "merge", into: filter });
  return {
    ...{ c, claim, sound, keys, box, filter, step, spring, held, waits, lid, given, mine },
    ...{ review, done, alone, waiting, parked, dropped, merged },
    ask: asks(c.store, c.id),
  };
}

test("without a filter finished work is left out, and the reply says how much there is and how to get it", async () => {
  const { c, ask } = await mixed();
  try {
    const all = ask();
    expect(titles(all)).toEqual([
      ...["Sound", "Keys", "Case", "Tune the filter", "Measure it", "Fit a spring", "Held up"],
      ...["Waits for the filter", "Draw the lid", "For Scout", "For Builder", "Check the panel"],
      ...["Write a manual", "It hums", "A second display", "It is blue", "It hums too"],
    ]);
    expect(all).toMatchObject({
      ...{ count: 17, finished: 1, next: null },
      says: 'Left out: 1 finished (stage: "Done").',
    });
    // The rows are what they were, with who may start and what is in the way.
    expect(all.items.find((row) => row.title === "Held up")).toMatchObject({ hold: "Not yet" });
    expect(all.items.find((row) => row.title === "Draw the lid")).toMatchObject({ later: "PS-3" });
    expect(all.items.find((row) => row.title === "It hums")).toMatchObject({
      triage: { state: "waiting" },
    });
    expect(titles(ask({ stage: "Done" }))).toEqual(["Paint the panel"]);
    expect(titles(ask({ stage: "Triage" }))).toEqual([
      ...["It hums", "A second display", "It is blue", "It hums too"],
    ]);
  } finally {
    c.store.close();
  }
});

test("a list can be narrowed by stage, epic, who has it and what is ready, all at once", async () => {
  const { c, ask, claim, alone } = await mixed();
  const scout = asks(c.store, c.id, { as: "Scout" });
  try {
    // An agent's own step is there too, and what waits in triage isn't at any stage.
    // The owner sees Doing as In progress (B183), and an agent can say either.
    for (const stage of ["Doing", "In progress", "in-progress"])
      expect(titles(ask({ stage }))).toEqual(["Tune the filter"]);
    const todo = ask({ stage: "To do" });
    expect(titles(todo)).toContain("Measure it");
    expect(titles(todo)).not.toContain("It hums");
    expect(todo.says).toBe('Left out: 4 that aren\'t planned (stage: "Triage").');
    expect(todo).not.toHaveProperty("finished");
    for (const stage of ["todo", "to-do", " TO DO "]) expect(ask({ stage }).count).toBe(todo.count);

    // An epic brings what is in it, and what is in an epic in it, and says itself what it is.
    const sound = ask({ epic: "PS-1" });
    expect(sound.epic).toEqual({ key: "PS-1", title: "Sound", stage: "To do", lane: "Now" });
    expect(titles(sound)).toEqual([
      ...["Keys", "Tune the filter", "Measure it", "Fit a spring", "Held up"],
      ...["Waits for the filter", "For Scout", "For Builder", "Check the panel"],
    ]);
    expect(sound.finished).toBe(1);
    expect(titles(ask({ epic: "ps-2" }))).toEqual(["Fit a spring", "For Scout", "For Builder"]);
    expect(titles(ask({ epic: "PS-1", stage: "Done" }))).toEqual(["Paint the panel"]);

    // Whoever works on it has it, or else whom it is for.
    expect(titles(ask({ who: "me" }))).toEqual(["Tune the filter", "For Builder"]);
    expect(titles(ask({ who: "scout" }))).toEqual(["For Scout"]);
    expect(titles(scout({ who: "me" }))).toEqual(["For Scout"]);
    expect(titles(ask({ who: "nobody", epic: "PS-2" }))).toEqual(["Fit a spring"]);

    // The same as `next` gives, for whoever asks. Nothing held, blocked, taken or under Later.
    for (const one of [ask, scout]) {
      const offered = one({}, "next").items.filter((row) => row.ready);
      expect(titles(one({ ready: true })).sort()).toEqual(offered.map((row) => row.title).sort());
    }
    expect(titles(ask({ ready: true }))).toEqual(["Fit a spring", "For Builder", "Write a manual"]);
    expect(titles(ask({ ready: true, who: "nobody", epic: "PS-1" }))).toEqual(["Fit a spring"]);
    const worker = asks(c.store, c.id, { write: true });
    for (const { id } of worker({ ready: true }).items) {
      const expectedRevision = c.get().revision;
      expect(worker({ id, expectedRevision }, "claim").ok).toBe(true);
    }
    expect(ask({ ready: true }).items).toEqual([]);
    expect(() => claim(alone, asCoordinator)).toThrow();
  } finally {
    c.store.close();
  }
});

test("a short row says what it is, where it stands and who has it, and no more", async () => {
  const { c, ask } = await mixed();
  try {
    const rows = ask({ short: true });
    expect(rows).not.toHaveProperty("workSession");
    const of = (title: string) => rows.items.find((row) => row.title === title);
    expect(of("Tune the filter")).toEqual({
      ...{ key: "PS-4", title: "Tune the filter", stage: "Doing", who: "Builder" },
    });
    expect(of("Fit a spring")).toEqual({
      ...{ key: "PS-6", title: "Fit a spring", stage: "To do", who: null },
    });
    // What isn't an issue, or isn't planned, can't be taken for one that is.
    expect(of("Measure it")).toMatchObject({ taskOf: "PS-4" });
    expect(of("Sound")).toMatchObject({ kind: "Epic", lane: "Now" });
    expect(of("It hums")).toMatchObject({ triage: "waiting" });
    expect(of("A second display")).toMatchObject({ triage: "parked" });
    const put = ask({ short: true, stage: "Triage" });
    expect(put.items.map((row) => row.triage)).toEqual(["waiting", "parked", "dropped", "merged"]);
  } finally {
    c.store.close();
  }
});

test("a stage or an epic that isn't there is refused with what there is", async () => {
  const { c, ask } = await mixed();
  try {
    expect(ask({ stage: "Testing" })).toMatchObject({
      ...{ ok: false, reason: "invalid" },
      why: "There is no stage “Testing”. The stages are To do, In progress (Doing), Review and Done, and Triage is for what isn't planned.",
    });
    const there = "The epics here are PS-1 “Sound”, PS-2 “Keys” and PS-3 “Case”.";
    expect(ask({ epic: "PS-99" })).toMatchObject({
      ...{ ok: false, reason: "unavailable" },
      why: `There is no epic “PS-99” here. ${there}`,
    });
    expect(ask({ epic: "Sound" }).why).toContain(there);
    expect(ask({ epic: "PS-4" }).why).toBe(`PS-4 is no epic. ${there}`);
    // A key of another project is answered like one that nobody ever gave.
    const other = c.store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title: "Lamp", key: "LA" },
    });
    const action = { type: "create", fields: { kind: "Epic", title: "Secret", lane: "Now" } };
    c.store.work(
      { projectId: other.id, requestId: crypto.randomUUID(), expectedRevision: 1, action },
      "owner",
    );
    expect(ask({ epic: "LA-1" }).why).toBe(`There is no epic “LA-1” here. ${there}`);
    expect(asks(c.store, other.id)({ epic: "LA-1" }).ok).toBe(true);
    // A name without work isn't wrong, but a slip would look like that.
    expect(ask({ who: "Scuot" })).toMatchObject({
      ...{ ok: true, items: [], count: 0 },
      says: "Nobody called “Scuot” has anything here. These do: “Builder”, “Coordinator” and “Scout”.",
    });
    expect(ask({ who: "Builder", stage: "Review" })).not.toHaveProperty("says");
  } finally {
    c.store.close();
  }
});

test("the owner's own names for a stage work as well as Hub's", async () => {
  const { c } = await mixed();
  try {
    const { stages, ...rest } = defaults();
    const own = [
      ...stages.map((s) => (s.id === "Doing" ? { ...s, name: "Building" } : s)),
      { id: "trying", name: "Trying it", semantic: "Review" as const },
    ];
    const db: Owner = Object.create(c.store, {
      preferences: { value: () => ({ ...rest, stages: own }) },
    });
    const ask = asks(db, c.id);
    for (const stage of ["Doing", "building"])
      expect(titles(ask({ stage }))).toEqual(["Tune the filter"]);
    expect(ask({ stage: "Trying it" })).toMatchObject({ ok: true, items: [] });
    expect(ask({ stage: "Nope" }).why).toContain(
      "The stages are To do, Building (Doing), Review, Done and Trying it, and Triage",
    );
  } finally {
    c.store.close();
  }
});

test("where the owner's own stages are alike, no work in them is left out unseen", async () => {
  const c = await catalog(":memory:", () => true);
  try {
    const { stages, ...rest } = defaults();
    const [like, twice, once, small] = Array.from({ length: 4 }, () => crypto.randomUUID());
    const own = [
      ...stages,
      { id: like, name: "Triage", semantic: "To do" as const },
      { id: twice, name: "In review", semantic: "Review" as const },
      { id: once, name: "In-review", semantic: "Doing" as const },
      { id: small, name: "in review", semantic: "Doing" as const },
    ];
    const db: Owner = Object.create(c.store, {
      preferences: { value: () => ({ ...rest, stages: own }) },
    });
    c.act(issue("A report", {}), { client: "owner" });
    const [plain] = c.get().history.flatMap(({ work }) => (work?.type === "create" ? [work] : []));
    // At a stage of the owner's own, as they would put it there.
    const at = (title: string, stage: string, stageId: string) => ({
      ...(plain?.item as Item),
      ...{ id: crypto.randomUUID(), title, stage, stageId },
    });
    const p = c.get();
    const last = p.history.at(-1) as Project["history"][number];
    const more = [
      at("Placed under Triage", "To do", like ?? ""),
      at("Looked at", "Review", twice ?? ""),
      at("With a hyphen", "Doing", once ?? ""),
      at("In small letters", "Doing", small ?? ""),
    ].map((item, i) => ({ ...last, revision: p.revision + i + 1, work: { ...plain, item } }));
    const suggested = at("It hums", "To do", like ?? "");
    const waits = { ...suggested, stageId: undefined, suggestion: "open" };
    more.push({ ...last, revision: p.revision + 5, work: { ...plain, item: waits } as never });
    const whole = project.parse({
      ...p,
      revision: p.revision + 5,
      history: [...p.history, ...more],
    });
    const ask = asks(Object.create(db, { get: { value: () => whole } }), c.id);
    // Hub's own Triage and the owner's are both called that.
    expect(titles(ask({ stage: "Triage" }))).toEqual(["Placed under Triage", "It hums"]);
    // As it is written, where one is written like that.
    expect(titles(ask({ stage: "In review" }))).toEqual(["Looked at"]);
    expect(titles(ask({ stage: "In-review" }))).toEqual(["With a hyphen"]);
    // Otherwise every one that it can mean.
    expect(titles(ask({ stage: "IN REVIEW" }))).toEqual([
      ...["Looked at", "With a hyphen", "In small letters"],
    ]);
    // An own stage works like one of Hub's, and is part of that.
    expect(titles(ask({ stage: "doing" }))).toEqual(["With a hyphen", "In small letters"]);
    // Triage is named once, though the owner has one as well.
    expect(ask({ stage: "Nope" }).why).toBe(
      "There is no stage “Nope”. The stages are To do, In progress (Doing), Review, Done, In review, In-review and in review, and Triage is for what isn't planned.",
    );
  } finally {
    c.store.close();
  }
});

test("a short row says when nobody has the work any more, and nobody finds it", async () => {
  const c = await catalog(":memory:", () => true);
  const builder = { client: "Builder/one", agent: "Builder" };
  const claim = (id: string) => c.act({ type: "claim", id, worker: agent("Builder") }, builder);
  try {
    const add = (title: string, more: object = {}) => {
      const id = c.act(issue(title, more));
      claim(id);
      return id;
    };
    const released = add("Released");
    c.act({ type: "release", id: released, note: "Halfway" }, builder);
    const lapsed = add("Ran out");
    const passed = add("Passed on");
    c.act({ type: "handoff", id: passed, worker: agent("Scout"), note: "Yours" }, builder);
    // What the owner gave somebody is theirs, claimed or not.
    const given = add("Given", { assignee: agent("Builder") });
    c.act({ type: "release", id: given, note: "Later" }, builder);
    const sent = add("Sent in");
    c.act({ type: "review", id: sent, note: "Done", release: true }, builder);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 60_000 });
    const held = add("Held");
    const step = c.act(
      {
        type: "create",
        fields: { kind: "Subtask", title: "A step", parent: held },
      } as WorkInput,
      builder,
    );
    claim(step);
    c.act({ type: "release", id: step, note: "Halfway" }, builder);
    c.act(issue("New"));
    const ask = asks(c.store, c.id, { as: "Scout" });
    const rows = ask({ short: true }).items;
    expect(rows.filter((row) => row.free).map(({ title, who }) => [title, who])).toEqual([
      ["Released", "Builder"],
      ["Ran out", "Builder"],
    ]);
    // Only where it is so, since a row has to stay short.
    expect(rows.filter((row) => "free" in row)).toHaveLength(2);
    expect(titles(ask({ who: "nobody" }))).toEqual(["Released", "Ran out", "New"]);
    // It is found by whoever had it as well.
    expect(titles(ask({ who: "Builder" }))).toContain("Ran out");
    expect(titles(ask({ who: "me" }))).toEqual(["Passed on"]);
    // Whoever takes it up has it.
    const write = asks(c.store, c.id, { as: "Scout", write: true });
    expect(write({ id: lapsed, expectedRevision: c.get().revision }, "claim").ok).toBe(true);
    const now = ask({ short: true }).items.find((row) => row.title === "Ran out");
    expect(now).toEqual({ key: "PS-2", title: "Ran out", stage: "Doing", who: "Scout" });
  } finally {
    vi.useRealTimers();
    c.store.close();
  }
});

test("whatever has happened in a project, no filter loses an item or offers one that next doesn't", async () => {
  for (let run = 0; run < 6; run++) {
    let seed = run * 7919 + 3;
    const chance = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const any = <T>(all: readonly T[]) => all[Math.floor(chance() * all.length)] as T;
    const c = await catalog(":memory:", () => true);
    try {
      const [epics, all]: [string[], string[]] = [[], []];
      /** Does it if Hub lets it, and keeps the ID of what it made. */
      const attempt = (action: object, as?: As, made?: string[][]) => {
        try {
          const id = c.act(action as WorkInput, as);
          for (const list of made ?? []) list.push(id);
        } catch {}
      };
      attempt({ type: "level", level: any(["hands-on", "checkpoints", "delegated"]) });
      for (let i = 0; i < 70; i++) {
        const [id, epic, as] = [any(all), any(epics), any([asBuilder, asCoordinator])];
        const [kind, title] = [chance(), `Item ${i}`];
        const parent = epic && chance() < 0.6 ? { parent: epic } : {};
        if (kind < 0.12) {
          const lane = any(["Now", "Next", "Later"]);
          const fields = { kind: "Epic", title, lane, ...parent };
          attempt({ type: "create", fields }, undefined, [epics, all]);
        } else if (kind < 0.42 || !id) {
          const waits = id && chance() < 0.2 ? { dependencies: [id] } : {};
          const given = chance() < 0.2 ? { assignee: agent(any(["Builder", "Scout"])) } : {};
          attempt(issue(title, { ...parent, ...waits, ...given }), undefined, [all]);
        } else if (kind < 0.5) {
          const fields = { kind: "Issue", title };
          attempt({ type: "create", fields, suggest: true }, as, [all]);
          const outcome = any(["accept", "park", "drop"]);
          attempt({ type: "triage", id: all.at(-1), note: "Looked at it", outcome });
        } else if (kind < 0.7) attempt({ type: "claim", id, worker: agent(as.agent ?? "") }, as);
        else if (kind < 0.76) {
          const fields = { kind: "Subtask", title, parent: id };
          attempt({ type: "create", fields }, as, [all]);
        } else if (kind < 0.84) attempt({ type: "review", id, note: "Done", release: true }, as);
        else if (kind < 0.88) attempt({ type: "hold", id, reason: "Not yet" });
        else if (kind < 0.94) attempt({ type: "release", id, note: "Halfway" }, as);
        else
          try {
            c.move(id, { stage: "Done" });
          } catch {}
      }
      const ask = asks(c.store, c.id);
      const keys = (payload: object, operation?: string) => {
        const found: string[] = [];
        for (let offset: number | null = 0; offset !== null; ) {
          const page = ask({ ...payload, offset }, operation);
          expect(page.ok).toBe(true);
          found.push(...page.items.filter((r) => !operation || r.ready).map((r) => r.key));
          offset = page.next;
        }
        return found;
      };
      const each = all.map((_, i) => `PS-${i + 1}`);
      const order = (list: string[]) => [...list].sort();
      // Each item is at one stage or in triage, and what isn't finished is there without asking.
      const stages = ["To do", "Doing", "Review", "Triage"].flatMap((stage) => keys({ stage }));
      const done = keys({ stage: "Done" });
      expect(order([...stages, ...done])).toEqual(order(each));
      expect(order(keys({}))).toEqual(order(stages));
      expect(keys({ short: true })).toEqual(keys({}));
      expect(ask().finished ?? 0).toBe(done.length);
      expect(order(keys({ ready: true }))).toEqual(order(keys({}, "next")));
      // What has a name is found by that, and all else as nobody's.
      const named = ["Builder", "Coordinator", "Scout"].flatMap((who) => keys({ who }));
      expect(new Set([...named, ...keys({ who: "nobody" })])).toEqual(new Set(stages));
    } finally {
      c.store.close();
    }
  }
});

test("filters a program fills in with nothing change nothing", async () => {
  const { c, ask } = await mixed();
  try {
    const { requestId: _a, ...all } = ask();
    const empty = { stage: "", epic: " ", who: "", ready: false, short: false, unmerged: false };
    const { requestId: _b, ...same } = ask({ ...empty, offset: 0 });
    expect(same).toEqual(all);
    for (const bad of [{ stage: 3 }, { ready: "yes" }, { state: "Doing" }])
      expect(ask(bad)).toMatchObject({ ok: false, reason: "invalid" });
  } finally {
    c.store.close();
  }
});

/** A project of so many issues, written straight into its history, with some at other stages. */
function large(many: number, at: (i: number) => Partial<Item>): Project {
  const b = bench("PS");
  b.act(issue("Issue"));
  const last = b.state.p.history.at(-1) as Project["history"][number];
  const work = last.work as { type: "create"; item: Item };
  const history = Array.from({ length: many }, (_, i) => {
    const title = `${i + 1}. Say in the manual what each knob on the panel does`;
    const item = { ...work.item, id: crypto.randomUUID(), revision: i + 2, title, ...at(i) };
    return { ...last, revision: i + 2, work: { ...work, item } };
  });
  return project.parse({
    ...b.state.p,
    revision: many + 1,
    history: [...b.state.p.history.slice(0, 1), ...history],
  });
}
const worker = agent("Builder");
const doing = (i: number): Partial<Item> =>
  i % 25 === 7 ? { stage: "Doing", worker } : i % 25 < 15 ? { stage: "Done" } : {};

test("what is in Doing takes one call and at most 5,000 characters in a project of 500", async () => {
  const p = large(500, doing);
  const store = await openCatalog(":memory:");
  const db = Object.create(store, {
    get: { value: () => p },
    all: { value: () => [p] },
    keyOwner: { value: (prefix: string) => (prefix === "PS" ? p.id : undefined) },
  });
  const sessions = new Sessions(db, async () => undefined);
  try {
    const { secret } = await sessions.open({ type: "session", name: "Builder" });
    const reply = (await callOwner(secret, {
      ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation: "list" },
      payload: { projectId: p.id, stage: "Doing", short: true },
      client: { version: release, tools: toolsLevel },
    })) as Listed;
    expect(reply).toMatchObject({ ok: true, count: 20, next: null });
    expect(reply.items).toHaveLength(20);
    expect(JSON.stringify(reply).length).toBeLessThanOrEqual(5_000);
    // What is ready may still not be started while the owner has paused every agent, as in `next`.
    const ready = { projectId: p.id, ready: true, short: true };
    const paused = async () =>
      (
        (await callOwner(secret, {
          ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation: "list" },
          payload: ready,
        })) as Listed
      ).paused;
    expect(await paused()).toBe(false);
    sessions.pause(true);
    expect(await paused()).toBe(true);
    // By the key of an epic alone Hub knows the project, as by that of any item.
    const named = { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "list" };
    expect(await callOwner(secret, { ...named, payload: { epic: "PS-1" } })).toMatchObject({
      why: "PS-1 is no epic. There are no epics here.",
    });
    expect(await callOwner(secret, { ...named, payload: { stage: "Doing" } })).toMatchObject({
      ...{ ok: false, reason: "invalid" },
    });
  } finally {
    sessions.close();
    store.close();
  }
});

test("a page of short rows stays near 5,000 characters, however much there is", async () => {
  const store = await openCatalog(":memory:");
  const now = { p: large(2_000, () => ({ title: "“Long” ".repeat(22), worker })) };
  const ask = asks(Object.create(store, { get: { value: () => now.p } }), now.p.id);
  try {
    const seen: string[] = [];
    let offset = 0;
    for (let calls = 0; ; calls++) {
      const page = ask({ short: true, offset });
      expect(JSON.stringify(page).length).toBeLessThanOrEqual(5_000);
      expect(page.items.length).toBeGreaterThan(0);
      seen.push(...page.items.map((row) => row.key));
      if (page.next === null) break;
      offset = page.next;
      expect(calls).toBeLessThan(200);
    }
    expect(seen).toEqual(now.p.history.slice(1).map((_, i) => `PS-${i + 1}`));
    // Full rows come 25 at a time, as they always have.
    expect(ask().items).toHaveLength(25);
    expect(ask().next).toBe(25);
    expect(ask({ offset: 9_999 })).toMatchObject({ ok: true, items: [], next: null });
  } finally {
    store.close();
  }
});

test("a page goes on at the right place when something was finished meanwhile", async () => {
  const store = await openCatalog(":memory:");
  const p = large(200, () => ({}));
  const now = { p };
  const ask = asks(Object.create(store, { get: { value: () => now.p } }), p.id);
  try {
    const finish = (keep: (i: number) => boolean) => {
      const history = p.history.map((e, i) => {
        const { work } = e;
        if (!work || !("item" in work) || keep(i)) return e;
        return { ...e, work: { ...work, item: { ...work.item, stage: "Done" as const } } };
      });
      now.p = project.parse({ ...p, history });
    };
    for (const short of [true, false]) {
      now.p = p;
      const first = ask({ short });
      // Everything on the first page is finished before the next one is read, and more is added.
      finish((i) => i > first.items.length);
      const second = ask({ short, offset: first.next });
      expect(second.items[0]?.key).toBe(`PS-${first.items.length + 1}`);
      expect(second.finished).toBe(first.items.length);
    }
  } finally {
    store.close();
  }
});

test("a connector from before gets all it did, since it can't ask for what is finished", async () => {
  const { c } = await mixed();
  const sessions = new Sessions(c.store, async () => undefined);
  try {
    const { secret } = await sessions.open({
      ...{ type: "grant", name: "Builder", projectId: c.id, write: true },
    });
    for (const level of [28, 24, 0])
      for (const payload of [{}, { offset: 0 }, { offset: 12 }]) {
        const reply = (await callOwner(secret, {
          ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation: "list", payload },
          client: { version: "0.18.0", tools: level },
        })) as Listed;
        expect(reply).toMatchObject({
          ok: true,
          outdated: true,
          next: null,
          title: "Pocket Synth",
        });
        expect(titles(reply)).toContain("Paint the panel");
        expect(reply).not.toHaveProperty("finished");
        expect(reply).not.toHaveProperty("says");
        for (const row of reply.items)
          for (const field of ["kind", "id", "tier", "parent", "dependencies", "holder", "worker"])
            expect(row).toHaveProperty(field);
      }
    const now = (await callOwner(secret, {
      ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation: "list", payload: {} },
      client: { version: release, tools: toolsLevel },
    })) as Listed;
    expect(titles(now)).not.toContain("Paint the panel");
    expect(now).toMatchObject({ finished: 1 });
  } finally {
    sessions.close();
    c.store.close();
  }
});
