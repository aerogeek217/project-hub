import * as crypto_ from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { closingHandoff } from "../packages/core/closing";
import { itemKeys } from "../packages/core/keys";
import { isSpot, requests } from "../packages/core/requests";
import { boardLines, sessionBoard, startWords } from "../packages/core/sessionBoard";
import { workspace } from "../packages/core/work";
import { openSession, projectSessions } from "../packages/core/workSession";
import { at, bench, type Reply, setClock } from "./timed";

/* Work sessions where the owner sets how much they check (B63 with PH-5, PH-8, PH-9, PH-13). */
setClock();
vi.mock("node:crypto", async (load) => {
  const real = await load<typeof import("node:crypto")>();
  // Every close by an agent is picked, so each test knows what it gets.
  return { ...real, randomInt: vi.fn(() => 0) };
});
afterEach(() => vi.mocked(crypto_.randomInt).mockClear());

const report = { evidence: "Commit", verification: "Tests", remaining: "None" };
type Bench = Awaited<ReturnType<typeof bench>>;
const level = (b: Bench, to: string) => b.write(b.p, { type: "level", level: to });
/** What the panel and the item's detail say of some work, below its title. */
function said({ get, p, store }: Bench, id: string) {
  const board = sessionBoard(get(p), new Date(), store.preferences().review);
  const row = board?.rows.find((r) => r.item.id === id);
  const names = { time: () => "then", key: (one: string) => itemKeys(get(p)).get(one) ?? "?" };
  return row && boardLines(get(p), row, new Date(), names).map((l) => l.text);
}
/** Some work, delivered and waiting for the owner's check. */
function delivered({ p, ask, issue }: Bench, title: string) {
  const id = issue(title);
  ask(p, "Tester/one", "claim", { id });
  ask(p, "Tester/one", "review", { id, note: "Ready", ...report, release: true });
  return id;
}
const ready = ({ ask, p }: Bench) =>
  ask(p, "Lead/one", "feed").alerts.flatMap((a: Reply) => (a.kind === "ready" ? [a.id] : []));

test("work isn't free to start before the owner has approved its plan (B63, PH-5, PH-8)", async () => {
  const b = await bench();
  const { p, ask, issue, start, assign, write } = b;
  const first = delivered(b, "First");
  const next = issue("Next", { lane: "Now", dependencies: [first] });
  const session = start(300);
  assign(next, session);
  level(b, "hands-on");
  expect(said(b, next)).toContain("Waits for DE-1");
  write(p, { type: "close", id: first });
  // What held it back is gone, and still nobody may start it.
  expect(said(b, next)).toContain("Needs a plan you've approved");
  expect(ready(b)).toEqual([]);
  const plan = (question: string) => {
    const { request, ...reply } = ask(p, "Builder/one", "decide", {
      id: next,
      question,
      why: "One step.",
      plan: true,
    });
    expect(reply).toMatchObject({ ok: true });
    return request.id ?? request;
  };
  const once = plan("Swap the parser");
  expect(said(b, next)?.filter((line) => line.includes("answer"))).toEqual([
    "Its plan waits for your answer",
  ]);
  expect(ready(b)).toEqual([]);
  const answer = (request: string, choice: number, note?: string) =>
    write(p, { type: "answer", id: next, request, outcome: "answered", choice, note });
  answer(once, 1, "Keep the parser");
  expect(said(b, next)).toContain("Needs a new plan, as you turned down the last one");
  expect(ready(b)).toEqual([]);
  answer(plan("Mend the parser"), 0);
  expect(said(b, next)).toContain("Free to start since then");
  expect(ready(b)).toEqual([next]);
  expect(ask(p, "Builder/one", "claim", { id: next })).toMatchObject({ ok: true });
});

test("the owner's default counts there too, and Checkpoints asks for no plan (B63)", async () => {
  const b = await bench();
  const { p, issue, start, assign, write, store } = b;
  const first = delivered(b, "First");
  const next = issue("Next", { lane: "Now", dependencies: [first] });
  assign(next, start(300));
  write(p, { type: "close", id: first });
  expect(ready(b)).toEqual([next]);
  store.configure({ ...store.preferences(), review: { level: "hands-on" } }, undefined);
  expect(ready(b)).toEqual([]);
  expect(said(b, next)).toContain("Needs a plan you've approved");
  level(b, "checkpoints");
  expect(ready(b)).toEqual([next]);
});

test("where to go on says which work needs a plan first (B63, PH-9)", async () => {
  const b = await bench();
  const { get, p, ask, issue, start, assign } = b;
  const left = issue("Left over");
  const session = start(60);
  // What is to follow has no time limit, so later only a plan can stand in its way.
  const after = issue("After that");
  assign(left, session, { minutes: 30, followUp: after });
  at(61);
  const next = () => {
    const rows: Reply[] = ask(p, "Lead/one", "closing").next;
    return [left, after].map((id) => rows.find((row) => row.id === id));
  };
  expect(next()).toMatchObject([{ ready: false }, { ready: true }]);
  for (const row of next()) expect(row).not.toHaveProperty("plan");
  level(b, "hands-on");
  expect(next()).toMatchObject([
    { ready: false, plan: "needed" },
    { ready: false, plan: "needed" },
  ]);
  const item = workspace(get(p)).items.get(left) as never;
  const words = (plan?: "needed") => startWords(get(p), item, new Date(), () => "", plan);
  // The session is over, which comes first. An agent can't start timed work whatever the plan.
  expect(words("needed")).toBe(words());
});

test("a spot check waits on nobody in the handoff, and the owner's Pass accepts the work (B63, PH-9)", async () => {
  const b = await bench();
  const { get, p, start, write } = b;
  level(b, "delegated");
  const session = start(60);
  const built = delivered(b, "Built");
  write(p, { type: "close", id: built, note: "Ran the tests" }, "Lead/one");
  const spot = [...requests(get(p)).values()].find(isSpot);
  expect(spot).toMatchObject({ on: built });
  expect(spot?.resolution).toBeUndefined();
  write(p, { type: "session", action: { type: "finish", id: session } });
  expect(openSession(projectSessions(get(p)), new Date())).toBeFalsy();
  const row = () => closingHandoff(get(p), session, new Date())?.rows[0];
  expect(row()).toMatchObject({ outcome: "closed", waits: [] });
  write(p, { type: "close", id: built, request: spot?.id });
  expect(row()).toMatchObject({ outcome: "accepted", waits: [], accepted: { by: "Owner" } });
});

test("work an agent files from a discussion waits for triage at every level (B63, PH-13)", async () => {
  for (const to of ["hands-on", "checkpoints", "delegated"]) {
    const b = await bench();
    const { get, p, store } = b;
    level(b, to);
    const requestId = crypto.randomUUID();
    const by = { kind: "Agent", name: "Builder", grant: "g-Builder" } as const;
    const started = {
      projectId: p,
      requestId: crypto.randomUUID(),
      discussion: null,
      action: {
        type: "start",
        kind: "question",
        subject: "Which parser?",
        body: "The old one drops lines.",
        to: null,
        audience: "project",
      },
    };
    const { entry } = store.discuss(started, "g-Builder/one", by);
    store.discuss(
      {
        projectId: p,
        requestId,
        discussion: entry.id,
        action: { type: "followUp" },
        item: {
          expectedRevision: get(p).revision,
          fields: { kind: "Issue", title: "Mend the parser" },
        },
      },
      "g-Builder/one",
      by,
    );
    expect(workspace(get(p)).items.get(requestId)?.suggestion).toBe("open");
  }
});
