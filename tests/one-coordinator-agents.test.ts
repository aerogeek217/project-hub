import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Hub, talk } from "../apps/runner/hub";
import type { ReviewLevel, WorkInput } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { dispatchAction } from "../packages/core/control";
import { waitsSays } from "../packages/core/coordinators";
import { agentGuide } from "../packages/core/guide";
import { agentWords, ledWords } from "../packages/core/levels";
import { openOn } from "../packages/core/requests";
import { type As, asBuilder, catalog, issue, refusal } from "./fixtures/requirements";
import { descriptions } from "./fixtures/toolTexts";

/*
 * What agents read of the one coordinator the owner chose (B138, W25): its name beside the level,
 * what that means for whoever reads it, and what waits for it. On synthetic projects in memory.
 */

type Catalog = Awaited<ReturnType<typeof catalog>>;
type Row = Record<string, unknown> & { id: string };
type Reply = Record<string, unknown> & { ok: boolean; items?: Row[]; events?: Row[] };
const tried = "Played it for an hour; tests pass";
const planner: As = { client: "p/plan", agent: "Planner", full: true };
const third: As = { client: "d/third", agent: "Third", full: true };
const choose = (coordinator: string | null, level: ReviewLevel | null = "delegated") =>
  ({ type: "level", level, coordinator }) as WorkInput;
const session = (items: string[], name = "Fixer", level: ReviewLevel = "delegated") =>
  ({
    type: "session",
    action: {
      type: "start",
      objectives: ["Finish the package"],
      coordinator: { kind: "Agent", name },
      timeZone: "America/New_York",
      length: { type: "minutes", minutes: 240 },
      package: { level, items },
    },
  }) as WorkInput;

/** A project with an epic, and its tools as an agent uses them. `heard` is who Hub hears from. */
async function hub(heard = ["Planner", "Third"]) {
  const c = await catalog(
    ":memory:",
    () => true,
    () => heard.map((name) => ({ name, sessions: [] })),
  );
  const ask = (as: As, operation: string, payload: object = {}) =>
    dispatch(
      c.store,
      { projectId: c.id, client: as.client, name: as.agent ?? "", write: true, full: !!as.full },
      {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation,
        payload,
      },
    ) as Reply;
  const row = (as: As, operation: string, id: string) =>
    ask(as, operation).items?.find((one) => one.id === id);
  const says = (as: As, id: string) => ask(as, "inspect", { id }).levelSays;
  const audio = c.act({ type: "create", fields: { kind: "Epic", title: "Audio" } } as WorkInput);
  return { c, ask, row, says, audio };
}
const closes = (c: Catalog, id: string, as: As, more: object = {}) => {
  const request = openOn(c.get(), id).find((r) => r.kind === "review")?.id;
  const action = { type: "close", id, note: tried, ...(request ? { request } : {}), ...more };
  return c.act(action as WorkInput, as);
};

test("list, inspect and queue name the coordinator beside the level, wherever the owner chose one", async () => {
  const { c, ask, row, audio } = await hub();
  try {
    const inside = c.act(issue("Trim the oscillator", { parent: audio }));
    const outside = c.act(issue("Write the manual"));
    for (const id of [inside, outside]) c.act(dispatchAction(c.item(id), "Builder"));
    const names = (id: string) => {
      const reads = [
        row(asBuilder, "list", id),
        ask(asBuilder, "inspect", { id }),
        row(asBuilder, "queue", id),
      ];
      const [first, ...rest] = reads.map((one) => one?.coordinator);
      for (const name of rest) expect(name).toBe(first);
      return first;
    };
    // Nobody is chosen, so nothing is said of it.
    expect(row(asBuilder, "list", inside)).not.toHaveProperty("coordinator");
    expect(ask(asBuilder, "inspect", { id: inside })).not.toHaveProperty("coordinator");
    c.act(choose("Planner"));
    expect([names(inside), names(outside)]).toEqual(["Planner", "Planner"]);
    // In Hands-on nobody closes, so it names nobody.
    c.act({ type: "level", level: "hands-on", capability: audio });
    expect(names(inside)).toBeUndefined();
    c.act({ type: "level", level: null, capability: audio });
    // A session has one of its own for its package, and names what is in it by key.
    const id = c.act(session([audio], "Fixer", "checkpoints"));
    expect([names(inside), names(outside)]).toEqual(["Fixer", "Planner"]);
    const { workSession } = ask(asBuilder, "list");
    expect(workSession).toMatchObject({
      coordinator: { kind: "Agent", name: "Fixer" },
      package: { level: "checkpoints", items: ["PS-1"] },
    });
    c.act({ type: "session", action: { type: "finish", id } } as WorkInput);
    expect(ask(asBuilder, "list").workSession).not.toHaveProperty("package");
    expect([names(inside), names(outside)]).toEqual(["Planner", "Planner"]);
    // An agent's own step closes with its review, so neither is said of it.
    c.act({ type: "claim", id: inside, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
    const fields = { kind: "Subtask", title: "Pick a crystal", parent: inside };
    const step = c.act({ type: "create", fields } as WorkInput, asBuilder);
    for (const said of [row(asBuilder, "list", step), ask(asBuilder, "inspect", { id: step })])
      expect(said).not.toHaveProperty("coordinator");
  } finally {
    c.store.close();
  }
});

test("what each agent is told is what Hub then does", async () => {
  for (const level of ["delegated", "checkpoints"] as const) {
    const { c, says } = await hub();
    try {
      c.act(choose("Planner", level));
      const id = c.act(issue("Trim the oscillator"));
      // Whoever takes it up hears who checks it, with full access or without.
      const words = ledWords[level]("Planner");
      for (const as of [asBuilder, third]) expect(says(as, id)).toBe(words);
      expect(says(planner, id)).toBe(level === "delegated" ? ledWords.yours : agentWords.small);
      c.deliver(id);
      for (const as of [asBuilder, third]) {
        expect(says(as, id)).toBe(ledWords.sent("Planner"));
        expect(refusal(() => closes(c, id, as)).reason).toBe("forbidden");
      }
      if (level === "delegated")
        expect(says(planner, id)).toBe(
          `${waitsSays.close} Pass request: ${openOn(c.get(), id)[0]?.id}.`,
        );
      closes(c, id, planner);
      expect(c.item(id).stage).toBe("Done");
      // Its own it is never told that it may close, but for what a helper did in Delegated.
      const own = c.act(issue("Tune the filter"));
      c.act({ type: "claim", id: own, worker: { kind: "Agent", name: "Planner" } }, planner);
      const begun = level === "delegated" ? ledWords.begunDelegated : ledWords.begun;
      expect(says(planner, own)).toBe(begun);
      c.act({ type: "review", id: own, note: "Ready", release: true }, planner);
      expect(openOn(c.get(), own)[0]?.kind).toBe("verify");
      expect(says(planner, own)).toBe(
        level === "delegated" ? waitsSays.ownWithOwner : ledWords.own,
      );
      expect(refusal(() => closes(c, own, planner)).reason).toBe("forbidden");
      if (level === "delegated") closes(c, own, planner, { doneBy: "Scout" });
    } finally {
      c.store.close();
    }
  }
});

test("while Hub hasn't heard from the coordinator, agents are told that their work goes to the owner", async () => {
  const heard = ["Third"];
  const { c, says, ask } = await hub(heard);
  try {
    c.act(choose("Planner"));
    const id = c.act(issue("Trim the oscillator"));
    for (const as of [asBuilder, third]) expect(says(as, id)).toBe(ledWords.away("Planner"));
    const deliver = (one: string) => {
      const expectedRevision = () => c.get().revision;
      ask(asBuilder, "claim", { id: one, expectedRevision: expectedRevision() });
      const said = { note: "Ready", evidence: "a1b2c3", verification: "Tests pass" };
      return ask(asBuilder, "review", {
        ...{ id: one, ...said, remaining: "Nothing", release: true },
        expectedRevision: expectedRevision(),
      });
    };
    const away = deliver(id);
    expect(away).toMatchObject({ ok: true, request: { kind: "verify", for: "owner" } });
    expect(away).not.toHaveProperty("coordinator");
    // Heard from again, it gets what is sent from then on, and the reply says whose it is.
    heard.push("Planner");
    const next = c.act(issue("Tune the filter"));
    expect(says(asBuilder, next)).toBe(ledWords.delegated("Planner"));
    expect(deliver(next)).toMatchObject({
      request: { kind: "review", for: "coordinator" },
      coordinator: "Planner",
    });
    // And it may still be first with what went to the owner.
    expect(says(planner, id)).toBe(waitsSays.first);
  } finally {
    c.store.close();
  }
});

test("only the coordinator finds finished work in its queue, and the feed waits for it by name", async () => {
  const { c, row, ask } = await hub();
  try {
    c.act(choose("Planner"));
    const id = c.act(issue("Trim the oscillator"));
    c.deliver(id);
    const to = (as: As, mine = true) =>
      (ask(as, "feed", { waiting: true, mine }).events ?? []).map((e) => [e.id, e.to]);
    expect(row(planner, "queue", id)?.review).toMatchObject({ by: "Builder (agent, build)" });
    expect(row(third, "queue", id)).toBeUndefined();
    expect(to(planner)).toEqual([[id, "Planner"]]);
    expect(to(third)).toEqual([]);
    expect(to(third, false)).toEqual([[id, "Planner"]]);
    // It goes by the choice as it is now, with nothing written about the check.
    c.act(choose("Third"));
    expect(row(planner, "queue", id)).toBeUndefined();
    expect(row(third, "queue", id)?.review).toBeDefined();
    expect([to(planner), to(third)]).toEqual([[], [[id, "Third"]]]);
    c.act(choose(null));
    expect([to(planner), to(third, false)]).toEqual([[], [[id, null]]]);
    // What waits for an agent it names is in the feed of both, unless the coordinator did it.
    c.act(choose("Planner"));
    closes(c, id, planner);
    const named = (title: string, as: As) => {
      const one = c.act(issue(title, { reviewer: { kind: "Agent", name: "Third" } }));
      c.deliver(one, as);
      return one;
    };
    const [theirs, own] = [named("Tune the filter", asBuilder), named("Print the box", planner)];
    expect(to(planner)).toEqual([[theirs, "Third"]]);
    expect(to(third)).toEqual([
      [theirs, "Third"],
      [own, "Third"],
    ]);
  } finally {
    c.store.close();
  }
});

test("a waiting check starts the runner's coordinator if it is the one the owner chose", async () => {
  const { c, ask } = await hub();
  try {
    // Hub as the runner sees it, with each name's grant told apart by its file.
    const asked: Hub = {
      ask: async ({ grantFile }, operation, { projectId: _, ...payload }) =>
        ask({ client: `r/${grantFile}`, agent: grantFile, full: true }, operation, payload),
    };
    const waits = async (grantFile: string) =>
      (await talk(asked).waiting({ grantFile }, c.id)).waits;
    c.act(choose("Planner"));
    const id = c.act(issue("Trim the oscillator"));
    expect(await waits("Planner")).toBe(false);
    c.deliver(id);
    expect([await waits("Planner"), await waits("Third")]).toEqual([true, false]);
    // As a reviewer it has the check in its queue, and nobody else's reviewer has.
    const checks = async (grantFile: string) =>
      (await talk(asked).queue({ grantFile })).filter((r) => r.review).map((r) => r.id);
    expect([await checks("Planner"), await checks("Third")]).toEqual([[id], []]);
  } finally {
    c.store.close();
  }
});

test("the guide, the skill and the tools say what a coordinator beside the level means", async () => {
  const skill = readFileSync("skills/project-hub/SKILL.md", "utf8");
  const clients = readFileSync("CLIENTS.md", "utf8");
  const rule = "only that agent or the owner closes what others finish.";
  for (const text of [agentGuide, skill]) {
    expect(text).toContain(rule);
    expect(text).toContain("Nobody will ask you to. While a question waits for the owner, go on");
  }
  expect(clients).toContain("Only that agent or the owner closes what others finish there");
  expect(readFileSync("docs/runner.md", "utf8")).toContain("choose the reviewer's name");
  const told = await descriptions();
  for (const tool of ["list", "inspect", "queue", "review"])
    expect(told[tool], tool).toMatch(/\bcoordinator\b/);
  // No name of the owner's gets into words that Hub gives to everyone, and none is long.
  for (const words of Object.values(ledWords)) {
    const said = typeof words === "function" ? words("Planner") : words;
    expect(said.length).toBeLessThan(200);
  }
});
