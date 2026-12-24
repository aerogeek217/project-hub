import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { project } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import type { Item, WorkInput } from "../packages/contracts/work";
import { details } from "../packages/core";
import { comesNext } from "../packages/core/agentsPage";
import { alertsOf } from "../packages/core/alerts";
import { assignmentWords } from "../packages/core/assignments";
import { dispatch, type Owner } from "../packages/core/clients";
import { closingHandoff } from "../packages/core/closing";
import { contextPages } from "../packages/core/context";
import { queueFor, readyToDispatch } from "../packages/core/control";
import { bucket, focus } from "../packages/core/focus";
import { firstSort, issueList, noFilters, openCount } from "../packages/core/issuesPage";
import { areaChoices, itemLine } from "../packages/core/levelPage";
import { checkComes, levelSays, levelWords, planOn } from "../packages/core/levels";
import { needsYou, projectLines } from "../packages/core/now";
import { planCovers, startLine } from "../packages/core/planPage";
import { planAsk, planChoice, planWords } from "../packages/core/plans";
import { areaRows, ownerTasksOf } from "../packages/core/project";
import { concernLost } from "../packages/core/requests";
import { linkedRows, linkFinds, requirementRows } from "../packages/core/requirementPage";
import { lastPieceOf } from "../packages/core/requirements";
import { facts } from "../packages/core/rollup";
import { sessionBoard } from "../packages/core/sessionBoard";
import { paletteSearch } from "../packages/core/shell";
import { portfolioRow } from "../packages/core/table";
import { takenIn, waitsInTriage } from "../packages/core/tiers";
import { awayWords, triageRows } from "../packages/core/triagePage";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { crewRow } from "./fixtures/crew";
import { goesBy } from "./fixtures/levels";
import { asBuilder, asCoordinator, bench, issue, now, refusal } from "./fixtures/requirements";

/*
 * What the owner has taken in, and what waits in triage, is parked or was put away (B64). Five
 * items that differ in nothing else are put before everything in core that counts, lists, finds
 * or starts work. Synthetic projects in memory.
 */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now });
});
afterEach(() => vi.useRealTimers());

const states = ["none", "open", "accepted", "dismissed", "parked"] as const;
type State = (typeof states)[number];
type Bench = ReturnType<typeof bench>;
type Five = Record<State, string>;
/** What is planned work, and what anyone still finds: all but what was put away. */
const planned = ["none", "accepted"];
const inSight = ["none", "open", "accepted", "parked"];

/** Makes the five, each called after what will become of it. */
const five = (b: Bench, make: (title: string) => WorkInput, as?: typeof asBuilder) =>
  Object.fromEntries(states.map((s) => [s, b.act(make(`Knob ${s}`), as)])) as Five;
/** An item as it is with some changes, past the rules of the write: nothing parks one yet. */
function put(b: Bench, id: string, changes: Partial<Item>) {
  const { p } = b.state;
  const revision = p.revision + 1;
  const entry = {
    revision,
    at: now.toISOString(),
    actor: "Owner",
    before: details(p),
    after: details(p),
    work: { type: "edit", item: { ...b.item(id), ...changes, revision } },
  };
  b.state.p = project.parse({ ...p, revision, history: [...p.history, entry] });
}
/** Says of each what triage made of it, and nothing else: its lane and stage stay as they were. */
function sort(b: Bench, ids: Five) {
  for (const s of states) if (s !== "none") put(b, ids[s], { suggestion: s });
  for (const s of states) expect(b.item(ids[s]).suggestion).toBe(s === "none" ? undefined : s);
}
/** Which of the five are among some items or their IDs. */
const among = (ids: Five, list: Iterable<Item | string | null | undefined>) => {
  const has = new Set([...list].map((one) => (typeof one === "object" ? one?.id : one)));
  return states.filter((s) => has.has(ids[s]));
};
/** Which of them a text names. */
const named = (text: string) => states.filter((s) => text.includes(`Knob ${s}`));
/** What a question gives for each. */
const each = <T>(ids: Five, ask: (id: string) => T) =>
  Object.fromEntries(states.map((s) => [s, ask(ids[s])])) as Record<State, T>;
/** For which of them the answer is yes. */
const which = (ids: Five, ask: (id: string) => unknown) => states.filter((s) => ask(ids[s]));
const rank = () => 0;
/** An agent with full access that asks through its tools. A write is checked and then not made. */
async function agent(b: Bench) {
  const store = await openCatalog(":memory:");
  const db = {
    ...store,
    get: () => b.state.p,
    all: () => [b.state.p],
    work: (...[, , , check]: Parameters<Owner["work"]>) => {
      check?.(b.state.p);
      return b.state.p;
    },
  };
  const grant = { client: asBuilder.client, name: "Builder", write: true, full: true };
  return (operation: string, payload: object = {}) =>
    dispatch(
      db,
      { ...grant, projectId: b.state.p.id },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation, payload },
      // biome-ignore lint/suspicious/noExplicitAny: replies are read as an agent reads them
    ) as Record<string, any>;
}

test("only what the owner took in counts as planned, and what is parked stays in sight (B64)", async () => {
  const b = bench();
  const area = b.act({ type: "create", fields: { kind: "Epic", title: "Audio" } } as WorkInput);
  const [need, other] = [b.need("It hums along"), b.need("It runs for a day")];
  const ids = five(b, (title) =>
    issue(title, { parent: area, lane: "Next" }, { cites: [need as string] }),
  );
  sort(b, ids);
  const { p } = b.state;
  const { items } = workspace(p);
  const f = focus(p, rank, now);
  const [audio] = f.areas;
  const row = portfolioRow(p, { now, rank });

  // The two questions themselves, and where an item goes by its state, whatever its lane.
  expect(which(ids, (id) => takenIn(b.item(id)))).toEqual(planned);
  expect(which(ids, (id) => waitsInTriage(b.item(id)))).toEqual(["open"]);
  expect(each(ids, (id) => bucket(b.item(id)))).toEqual({
    none: "planned",
    open: "ideas",
    accepted: "planned",
    dismissed: "ideas",
    parked: "ideas",
  });

  // Counts: open issues, Portfolio, the areas, the bar and the line on Now.
  expect(openCount(p)).toBe(2);
  expect(row).toMatchObject({ open: 2, waiting: 0, next: { text: "Knob none" } });
  expect(audio?.counts).toEqual({ ideas: 2, planned: 2, inWork: 0, done: 0 });
  expect(facts(p).top).toEqual({ done: 0, total: 2 });
  const line = { now, rank, completed: () => false, needs: [], moving: [] };
  expect(projectLines([p], line)).toMatchObject([{ total: 2, next: { text: "Knob none" } }]);

  // Lists: what is next, what is offered to agents, and what an area shows.
  expect(among(ids, f.nextUp)).toEqual(planned);
  expect(among(ids, f.ideas)).toEqual(["parked"]);
  const waits = triageRows([p], { standard: goesBy(), there: undefined });
  expect(
    among(
      ids,
      waits.flatMap((row) => (row.kind === "entry" ? [row.item] : [])),
    ),
  ).toEqual(["open"]);
  expect(f.total).toBe(4);
  const ready = readyToDispatch([p], rank, now.getTime());
  expect(
    among(
      ids,
      ready.map((r) => r.item),
    ),
  ).toEqual(planned);
  const [chips] = areaRows(f.areas, items);
  expect(among(ids, chips?.chips.map((c) => c.item) ?? [])).toEqual(planned);
  expect(among(ids, ownerTasksOf(p, b.item(area)))).toEqual(planned);
  expect(
    among(
      ids,
      needsYou({ projects: [p] }).map((r) => r.itemId),
    ),
  ).toEqual(["open"]);
  // The pages in the context folder name no other, on any of them.
  const pages = contextPages([p], { now });
  const page = pages.get("projects/PS/context.md") ?? "";
  expect(named(page.split("## To do")[1] ?? "")).toEqual(planned);
  expect(named([...pages.values()].join("\n"))).toEqual(planned);
  expect(page).toContain("It hums along · Accepted, 0 of 2 pieces done");

  // Search finds all but what was put away.
  const found = paletteSearch([p], "knob", 20).map((h) => (h.kind === "item" ? h.item : null));
  expect(among(ids, found)).toEqual(inSight);

  // Requirements: which work counts, how the rest reads, and what can be linked.
  const view = b.view(need);
  expect(among(ids, view.work)).toEqual(planned);
  expect(among(ids, view.others)).toEqual(["open", "dismissed", "parked"]);
  const rows = linkedRows(p, view);
  expect(each(ids, (id) => rows.find((r) => r.item.id === id)?.text)).toEqual({
    none: "To do",
    open: "Not sorted yet",
    accepted: "To do",
    dismissed: "Dropped",
    parked: "Kept for later",
  });
  expect(among(ids, linkFinds(p, b.view(other), "knob"))).toEqual(planned);
  // Work that serves none is told of under its area, once the owner drops the one it was for.
  const loose = () => requirementRows(b.state.p, f.areas).find((r) => r.id === area)?.loose;
  expect(loose()).toBeUndefined();
  b.set(need, "dropped");
  expect(loose()).toBe(2);
  b.set(need, "accepted");
  // With one of the two done the other is the last piece, whatever the rest are.
  b.move(ids.accepted, { stage: "Done" });
  expect(which(ids, (id) => lastPieceOf(b.state.p, id).length)).toEqual(["none"]);

  // Who may close it is told of planned work alone.
  b.move(ids.accepted, { stage: "To do" });
  expect(which(ids, (id) => itemLine(b.state.p, b.item(id), items, goesBy()))).toEqual(planned);
});

test("what holds up work nobody has taken in is no news, nor that it is gone (B64)", () => {
  const b = bench();
  const first = b.act(issue("Trim the oscillator"));
  const ids = five(b, (title) => issue(title, { lane: "Next", dependencies: [first] }));
  sort(b, ids);
  const row = portfolioRow(b.state.p, { now, rank });
  expect(named(row.blocked.map((i) => i.title).join())).toEqual(planned);
  expect(row).toMatchObject({ open: 3, attention: ["blocked"] });
  // Plan counts the same as Portfolio: neither what waits in triage nor what is parked.
  expect(focus(b.state.p, rank, now).areas[0]?.blocked).toBe(2);
  const ready = () => alertsOf(b.state.p, now, undefined).filter((a) => a.kind === "ready");
  expect(ready()).toEqual([]);
  b.move(first, { stage: "Done" });
  expect(
    among(
      ids,
      ready().map((a) => a.id),
    ),
  ).toEqual(planned);
  // Parked now, it is ready for nobody, and taken in again it is.
  put(b, ids.none, { suggestion: "parked" });
  expect(
    among(
      ids,
      ready().map((a) => a.id),
    ),
  ).toEqual(["accepted"]);
  put(b, ids.none, { suggestion: "accepted" });
  expect(
    among(
      ids,
      ready().map((a) => a.id),
    ),
  ).toEqual(planned);
});

test("no agent is offered work nobody has taken in, or puts a task under it (B64)", async () => {
  const b = bench();
  const builder = { kind: "Agent", name: "Builder" };
  const ids = five(b, (title) => issue(title, { lane: "Next", assignee: builder }));
  sort(b, ids);
  const ask = await agent(b);
  // What is assigned to an agent stays in its queue unless it was put away, and that says how it
  // stands. On Agents only what was taken in comes next for it (B65, B131).
  const rows = queueFor([b.state.p], "Builder", asBuilder.client, undefined, now.getTime());
  expect(
    among(
      ids,
      rows.map((r) => r.id),
    ),
  ).toEqual(inSight);
  expect(
    among(
      ids,
      ask("queue").items.map((r: Item) => r.id),
    ),
  ).toEqual(inSight);
  const row = crewRow([b.state.p], "Builder", now.getTime());
  expect(
    among(
      ids,
      (row ? comesNext(row) : []).map(({ item }) => item),
    ),
  ).toEqual(planned);
  expect(readyToDispatch([b.state.p], rank, now.getTime())).toEqual([]);
  // The list is of the whole project.
  expect(
    among(
      ids,
      ask("list").items.map((r: Item) => r.id),
    ),
  ).toEqual([...states]);
  // A task goes only under work that was taken in, where all it lacks here is a claim.
  const expectedRevision = b.state.p.revision;
  const task = (parent: string) => ask("task", { expectedRevision, title: "Measure it", parent });
  expect(each(ids, (id) => task(id).reason)).toEqual({
    none: "expired",
    open: "invalid",
    accepted: "expired",
    dismissed: "invalid",
    parked: "invalid",
  });
});

test("a work session goes on only with what was taken in (B64)", async () => {
  const b = bench();
  // What follows each piece, and what each piece is.
  const after = five(b, (title) => issue(`After ${title}`));
  const ids = five(b, (title) => issue(title));
  const loose = five(b, (title) => issue(title));
  const session = b.act({
    type: "session",
    action: {
      type: "start",
      objectives: ["Ship the panel"],
      coordinator: null,
      timeZone: "UTC",
      length: { type: "minutes", minutes: 120 },
    },
  } as WorkInput);
  const assign = (id: string, followUp: string | null = null) =>
    b.act({
      type: "assign",
      id,
      to: { kind: "Agent", name: "Builder" },
      was: null,
      terms: { session, objective: "Fit it", verification: "It turns", minutes: 60, followUp },
    } as WorkInput);
  for (const s of states) assign(ids[s], after[s]);
  // Reported while it was open, and then settled each in its own way.
  const reports = five(b, (title) => issue(title, {}, { suggest: true }), asCoordinator);
  const ready = await agent(b);
  const follows = (id: string) => ready("inspect", { id }).assignment.followUp.ready;
  expect(which(ids, follows)).toEqual([...states]);
  sort(b, after);
  expect(which(ids, follows)).toEqual(planned);
  // Neither assigned nor named as what follows.
  sort(b, loose);
  const refused = (id: string, next?: string) => {
    try {
      assign(id, next);
    } catch (e) {
      return (e as Error).message;
    }
    return undefined;
  };
  const helper = b.act(issue("Drill the panel"));
  expect(assignmentWords.invalid).toContain("an accepted issue or subtask");
  const kept = b.state.p;
  const wrong = { open: "invalid", dismissed: "invalid", parked: "invalid" };
  expect(each(loose, (id) => refused(id))).toEqual({
    ...wrong,
    none: undefined,
    accepted: undefined,
  });
  b.state.p = kept;
  const names = (id: string) => {
    b.state.p = kept;
    return refused(helper, id);
  };
  expect(each(loose, names)).toEqual({ ...wrong, none: undefined, accepted: undefined });
  b.state.p = kept;

  // On the board it stays while it can still come to be done in the session, so not parked (B65),
  // and the handoff goes on without what nobody took in.
  sort(b, ids);
  for (const s of states) if (s !== "none") put(b, reports[s], { suggestion: s });
  put(b, reports.none, { suggestion: "accepted" });
  const board = sessionBoard(b.state.p, now, undefined);
  expect(among(ids, board?.rows.map((r) => r.item) ?? [])).toEqual(["none", "open", "accepted"]);
  b.act({ type: "session", action: { type: "finish", id: session } } as WorkInput);
  const handoff = closingHandoff(b.state.p, session, now);
  expect(handoff?.rows).toHaveLength(5);
  expect(among(ids, handoff?.next ?? [])).toEqual(planned);
  expect(among(after, handoff?.next ?? [])).toEqual(planned);
  expect(handoff?.next).toHaveLength(4);
  // The clock stands still here, so all of these were filed while it was open.
  for (const filed of [after, loose, ids, reports])
    expect(among(filed, handoff?.triage ?? [])).toEqual(["open"]);
  // The timed pieces need a new assignment first, and what follows them can start.
  const told: { id: string; ready: boolean }[] = ready("closing", { session }).next;
  expect(which(after, (id) => told.find((i) => i.id === id)?.ready)).toEqual(planned);
});

test("where the owner approves plans, only what they took in has one or is covered by one (B64)", () => {
  const b = bench();
  b.act({ type: "level", level: "hands-on" });
  const above = b.act(issue("Trim the oscillator"));
  const ids = five(b, (title) => issue(title, { kind: "Subtask", parent: above }));
  sort(b, ids);
  const items = () => workspace(b.state.p).items;
  const state = (id: string) => planOn(b.state.p, b.item(id), items(), goesBy())?.state;
  const needed = { none: "needed", accepted: "needed" };
  expect(each(ids, state)).toEqual({
    ...needed,
    open: undefined,
    dismissed: undefined,
    parked: undefined,
  });
  expect(which(ids, (id) => startLine(b.state.p, b.item(id), items(), goesBy()))).toEqual(planned);
  const reader = { agent: "Builder", client: asBuilder.client, full: true, now: now.getTime() };
  const told = (id: string) => levelSays(b.state.p, b.item(id), items(), goesBy(), reader);
  expect(told(ids.parked)).toBe(told(ids.open));
  expect(told(ids.parked)).toContain("Only the owner takes in work here");

  // Neither a plan nor a claim gets past it, and what is parked reads as put away.
  const decide = planAsk("Swap the op-amp", "A TL072 for the 741.");
  const plan = (id: string) =>
    b.act({ type: "ask", id, kind: "decide", decide } as WorkInput, asBuilder);
  const worker = { kind: "Agent", name: "Builder" } as const;
  const claim = (id: string) => b.act({ type: "claim", id, worker }, asBuilder);
  for (const write of [plan, claim]) {
    expect(refusal(() => write(ids.open)).why).toBe(levelWords.triage);
    // What the owner put away they bring back themselves.
    expect(refusal(() => write(ids.dismissed)).why).toBe(levelWords.ownersAway);
    expect(refusal(() => write(ids.parked)).why).toBe(levelWords.restore);
  }

  // A go-ahead for the work above covers what was taken in by then.
  const request = plan(above);
  expect(among(ids, planCovers(b.state.p, b.request(request)))).toEqual(planned);
  const choice = planChoice.go;
  b.act({ type: "answer", id: above, request, outcome: "answered", choice });
  expect(each(ids, state)).toMatchObject({ none: "approved", accepted: "approved" });
  // Parked and taken in again, it needs one of its own.
  put(b, ids.none, { suggestion: "parked" });
  put(b, ids.none, { suggestion: "accepted" });
  expect(each(ids, state)).toMatchObject({ none: "needed", accepted: "approved" });
});

test("moved to where the owner approves plans, what is parked reads as put away (B64)", () => {
  const b = bench();
  const epic = (title: string) =>
    ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput;
  const [audio, docs] = [b.act(epic("Audio")), b.act(epic("Docs"))];
  b.act({ type: "level", level: "hands-on", capability: audio });
  const ids = five(b, (title) => issue(title, { parent: docs }));
  sort(b, ids);
  const why = each(
    ids,
    (id) => refusal(() => b.move(id, { parent: audio, stage: "Doing" }, asBuilder)).why,
  );
  expect(why).toEqual({
    none: planWords.movedIn("PS-3"),
    open: planWords.findingIn("PS-4"),
    accepted: planWords.movedIn("PS-5"),
    dismissed: planWords.putAwayIn("PS-6"),
    parked: planWords.putAwayIn("PS-7"),
  });
});

test("nobody hears of a problem or sees a fix through work that is parked or was put away (B64)", () => {
  const b = bench();
  const ids = five(b, (title) => issue(title));
  const bugs = {} as Five;
  for (const s of states) {
    const id = ids[s];
    b.act({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
    const fields = { kind: "Subtask", title: "Measure it", parent: id };
    const step = b.act({ type: "create", fields } as WorkInput, asBuilder);
    b.act({ type: "review", id: step, note: "Done", concerns: ["security"] }, asBuilder);
    const request = b.act({ type: "review", id, note: "Ready", release: true }, asBuilder);
    bugs[s] = crypto.randomUUID();
    const bug = { id: bugs[s], title: "It hums" };
    b.act({ type: "return", id, note: "It hums", request, bug } as WorkInput);
  }
  b.act({ type: "level", level: "hands-on" });
  // The owner hears of a step's problem through the work above it.
  const { items } = workspace(b.state.p);
  const lost = each(ids, (id) => {
    const item = items.get(id) as Item;
    const suggestion = states.find((s) => s !== "none" && ids[s] === id) as Item["suggestion"];
    const after = new Map(items).set(id, { ...item, suggestion });
    return concernLost(b.state.p, { before: items, after }, undefined)?.on.id === id;
  });
  expect(states.filter((s) => lost[s])).toEqual(["dismissed", "parked"]);
  // A bug closes with its fix only when a check of the work it was found in is still to come.
  sort(b, ids);
  const comes = (id: string) =>
    checkComes(b.state.p, b.item(id), workspace(b.state.p).items, goesBy());
  expect(which(bugs, comes)).toEqual(["none", "open", "accepted"]);
});

test("only an epic that was taken in is an area to set how much is checked, or a capability (B64)", () => {
  const b = bench();
  const ids = five(
    b,
    (title) => ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput,
  );
  sort(b, ids);
  const start = b.state.p;
  const refused = (write: (id: string) => unknown) =>
    each(ids, (id) => {
      b.state.p = start;
      try {
        write(id);
      } catch (e) {
        return (e as { why?: string }).why;
      }
      return "taken";
    });
  const area = levelWords.area;
  const wrong = { open: area, dismissed: area, parked: area };
  expect(refused((capability) => b.act({ type: "level", level: "hands-on", capability }))).toEqual({
    ...wrong,
    none: "taken",
    accepted: "taken",
  });
  const answers = refused((capability) => b.need("It hums along", { capability }));
  expect(states.filter((s) => answers[s] === "taken")).toEqual(planned);
  b.state.p = start;
  const chosen = { own: null, areas: {} };
  expect(
    among(
      ids,
      areaChoices(b.state.p, chosen).map((c) => c.id),
    ),
  ).toEqual(planned);
});

test("the list of issues says what is new, kept for later or dropped (B64, B133)", async () => {
  // The page reads the window as it loads.
  vi.stubGlobal("location", { protocol: "file:" });
  vi.stubGlobal("window", {});
  const { IssueList } = await import("../apps/web/IssueList");
  const b = bench();
  const ids = five(b, (title) => issue(title));
  sort(b, ids);
  const { p } = b.state;
  const list = issueList(
    {
      ...{ projects: [p], choice: new Set<string>(), steps: false, today: "2026-01-01" },
      filters: { ...noFilters, type: "all", status: "any" },
      stages: defaults().stages,
      priorities: defaults().priorities,
    },
    firstSort,
  );
  const props = {
    ...{ rows: list.rows, most: 50, sort: firstSort, now: now.getTime(), today: "2026-01-01" },
    ...{ more: () => {}, setSort: () => {}, isOpen: () => false, open: () => {} },
    several: false,
    box: { current: null },
    asks: new Map(),
  };
  const rows = renderToStaticMarkup(createElement(IssueList, props)).split("<tr").slice(2);
  const says = (s: State) => {
    const row = rows.find((one) => one.includes(`Knob ${s}`)) ?? "";
    return /class="issue-state"[^>]*>([^<]+)/.exec(row)?.[1];
  };
  const away = (s: State) => awayWords(workspace(p).items.get(ids[s]) as Item);
  expect(Object.fromEntries(states.map((s) => [s, says(s)]))).toEqual({
    none: "To do",
    open: away("open"),
    accepted: "To do",
    dismissed: "Dropped",
    parked: away("parked"),
  });
  expect(new Set(states.map(says)).size).toBe(4);
  expect(rows).toHaveLength(5);
});
