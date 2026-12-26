import { afterEach, expect, test } from "vitest";
import { candidates, mayStart } from "../apps/runner/choose";
import { talk } from "../apps/runner/hub";
import { defaults } from "../packages/contracts/preferences";
import { planYes } from "../packages/core/answerNames";
import { alongWords, epicOf } from "../packages/core/later";
import { namesOf } from "../packages/core/names";
import { laterSays, nextWork } from "../packages/core/next";
import { epicIn } from "../packages/core/picture";
import { planPane, planSaved } from "../packages/core/planPage";
import { requests } from "../packages/core/requests";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";
import { bench, nine, type Reply, setClock } from "./timed";

/* Issues of an epic under Later are left alone by agents (B153), through the tools they have. */
setClock();
const open: { close: () => void }[] = [];
afterEach(() => {
  for (const one of open.splice(0)) one.close();
});
async function start() {
  const b = await bench();
  open.push(b.store);
  const { p, ask, write, get } = b;
  const add = (title: string, fields: object = {}, who = "") =>
    write(p, { type: "create", fields: { kind: "Issue", title, ...fields } }, who);
  const items = () => workspace(get(p)).items;
  const item = (id: string) => {
    const found = items().get(id);
    if (!found) throw Error("missing");
    return found;
  };
  /** An edit sends every field, so it starts from the item's own. */
  const change = (id: string, fields: object, who = "") => {
    const { kind, title, description, parent, lane, stage, priority, assignee } = item(id);
    const had = { kind, title, description, parent, lane, stage, priority, assignee };
    return write(p, { type: "edit", id, fields: { ...had, ...fields } }, who);
  };
  const claim = (id: string, who = "Builder/one") => ask(p, who, "claim", { id });
  const next = (who = "Builder/one") => ask(p, who, "next");
  const offered = (who?: string) => next(who).items.map((row: Reply) => row.id);
  const epic = add("Print the case", { kind: "Epic", lane: "Later" });
  return { ...b, add, item, items, change, claim, next, offered, epic };
}

test("work in an epic under Later isn't offered, and a claim there is refused in words", async () => {
  const { p, add, ask, change, claim, next, offered, epic, item } = await start();
  const lid = add("Draw the lid", { parent: epic });
  const step = add("Measure it", { kind: "Subtask", parent: lid });
  const inner = add("Hinges", { kind: "Epic", parent: epic });
  const pin = add("Turn a pin", { parent: inner });
  const free = add("Solder the board", { lane: "Later" });
  // The nearest epic decides, and an issue in none is anybody's, whatever lane it once had.
  expect(offered()).toEqual([pin, free]);
  expect(next()).toMatchObject({ later: 2, says: laterSays(2) });
  expect(laterSays(1)).toMatch(/^1 more waits for an epic that the owner has under Later\./);
  const why =
    "DE-2 belongs to the epic “Print the case” (DE-1), and the owner has that under Later. Leave it until they move the epic to Now or Next, or give this issue to you by name.";
  expect(claim(lid)).toMatchObject({ ok: false, reason: "forbidden", why });
  expect(claim(step)).toMatchObject({ ok: false, why: why.replace("DE-2", "DE-3") });
  expect(item(lid)).toMatchObject({ stage: "To do", worker: null });
  // Nor by an edit, and not by taking it out in the same write.
  for (const fields of [{ stage: "Doing" }, { stage: "Doing", parent: undefined }])
    expect(() => change(lid, fields, "Lead/one")).toThrow();
  expect(() => add("Paint it", { parent: epic, stage: "Doing" }, "Lead/one")).toThrow();
  // It says so wherever an agent reads of it.
  expect(ask(p, "Builder/one", "inspect", { id: lid }).later).toBe("DE-1");
  const rows: Reply[] = ask(p, "Builder/one", "list").items;
  expect(rows.filter((row) => row.later).map((row) => row.id)).toEqual([lid, step]);
  expect(claim(free)).toMatchObject({ ok: true });
  // Once the epic comes back, all of it does.
  change(epic, { lane: "Next" });
  expect(offered()).toEqual([pin, lid, step]);
  expect(next()).not.toHaveProperty("later");
  expect(claim(step)).toMatchObject({ ok: true });
});

test("what is begun goes on when its epic goes under Later", async () => {
  const { p, ask, write, change, add, claim, epic, item, offered } = await start();
  change(epic, { lane: "Now" });
  const [lid, knob, dial] = [
    add("Draw the lid", { parent: epic }),
    add("Print a knob", { parent: epic }),
    add("Label the dial", { parent: epic }),
  ];
  expect(claim(lid)).toMatchObject({ ok: true });
  expect(claim(knob)).toMatchObject({ ok: true });
  const review = { note: "Printed", evidence: "abc", verification: "It fits", remaining: "None" };
  expect(ask(p, "Builder/one", "review", { id: knob, ...review })).toMatchObject({ ok: true });
  change(epic, { lane: "Later" });
  const task = ask(p, "Builder/one", "task", { parent: lid, title: "Measure it" });
  expect(task).toMatchObject({ ok: true });
  expect(claim(task.id)).toMatchObject({ ok: true });
  expect(ask(p, "Builder/one", "progress", { id: lid, note: "Half done" }).ok).toBe(true);
  expect(ask(p, "Builder/one", "release", { id: lid, note: "Go on here" }).ok).toBe(true);
  // Whoever goes on with it may, and what comes back from its check is taken up again.
  expect(claim(lid, "Tester/one")).toMatchObject({ ok: true });
  write(p, { type: "return", id: knob, note: "Too tight" });
  expect(item(knob).stage).toBe("Doing");
  expect(claim(knob)).toMatchObject({ ok: true });
  expect(claim(dial)).toMatchObject({ ok: false, reason: "forbidden" });
  expect(offered()).toEqual([]);
});

test("the page of an epic under Later says what agents still do there, and nothing else (B152)", async () => {
  const { get, p, add, change, epic, item, items, write } = await start();
  const says = (names = namesOf()) => alongWords(get(p), item(epic), items(), { now: nine, names });
  const alone = "Agents leave these issues alone while the epic is under Later.";
  const lid = add("Draw the lid", { parent: epic });
  add("Measure it", { kind: "Subtask", parent: lid });
  const hinge = add("Fit a hinge", { parent: epic });
  const other = add("Hinges", { kind: "Epic", parent: epic, lane: "Next" });
  add("Turn a pin", { parent: other, stage: "Doing" });
  expect(says()).toBe(alone);
  change(lid, { stage: "Doing" });
  const words = "Agents finish what has been started here, and start nothing else while the epic";
  expect(says()).toBe(`${words} is under Later.`);
  expect(says(namesOf({ lanes: [{ id: "Later", name: "Someday" }] }))).toBe(
    `${words} is under Someday.`,
  );
  change(hinge, { assignee: { kind: "Agent", name: "Builder" } });
  expect(says()).toBe(
    "Agents finish what has been started here and work on what you've assigned to them. They start nothing else while the epic is under Later.",
  );
  change(lid, { stage: "Done" });
  expect(says()).toBe(
    "Agents work on what you've assigned to them here, and on nothing else while the epic is under Later.",
  );
  change(hinge, { assignee: null });
  expect(says()).toBe(alone);
  // What the owner does themselves is no agent's.
  write(p, { type: "claim", id: hinge, worker: { kind: "Human", name: "Owner" } });
  expect(item(hinge).stage).toBe("Doing");
  expect(says()).toBe(alone);
});

test("the owner gives it away by name, starts it, or puts it in a work session", async () => {
  const { p, ask, write, add, change, claim, epic, offered, item } = await start();
  const agent = (name: string) => ({ kind: "Agent", name });
  const [lid, knob, dial, foot] = ["Lid", "Knob", "Dial", "Foot"].map((title) =>
    add(title, { parent: epic }),
  ) as [string, string, string, string];
  // By name it is that agent's, with what is under it, and nobody else's.
  change(lid, { assignee: agent("Builder") });
  const step = add("Measure it", { kind: "Subtask", parent: lid });
  expect(offered()).toEqual([lid, step]);
  expect(ask(p, "Tester/one", "inspect", { id: step }).later).toBe("DE-1");
  expect(claim(lid, "Tester/one")).toMatchObject({ ok: false, reason: "forbidden" });
  expect(claim(lid)).toMatchObject({ ok: true });
  // An agent can't let another one in by that.
  change(knob, { assignee: agent("Tester") }, "Lead/one");
  expect(claim(knob, "Tester/one")).toMatchObject({ ok: false, reason: "forbidden" });
  const queue = (who: string) => ask(p, who, "queue").items.map((row: Reply) => row.id);
  expect(queue("Tester/one")).toEqual([]);
  // Nor keep it once the owner has taken it back.
  change(dial, { assignee: agent("Tester") });
  expect(queue("Tester/one")).toEqual([dial]);
  change(dial, { assignee: null });
  expect(claim(dial, "Tester/one")).toMatchObject({ ok: false, reason: "forbidden" });
  // The owner starts one themselves.
  write(p, { type: "claim", id: dial, worker: { kind: "Human", name: "Owner" } });
  expect(item(dial).stage).toBe("Doing");
  // Or picks some for a work session, which they do for any agent.
  expect(claim(foot, "Tester/one")).toMatchObject({ ok: false });
  write(p, {
    type: "session",
    action: {
      type: "start",
      objectives: ["Print the foot"],
      coordinator: agent("Lead"),
      timeZone: "UTC",
      length: { type: "minutes", minutes: 120 },
      package: { items: [foot], level: "checkpoints" },
    },
  });
  expect(offered("Tester/one")).toContain(foot);
  expect(claim(foot, "Tester/one")).toMatchObject({ ok: true });
});

test("a yes to a plan under Later promises no start, and no agent or runner takes it for one (W21, H33)", async () => {
  const { p, store, get, ask, write, add, change, claim, epic } = await start();
  // The owner has their own names, and everything says those.
  const named = { Later: "Someday", Now: "This month", Next: "Soon" };
  const prefs = {
    ...defaults(),
    lanes: defaults().lanes.map((lane) => ({
      ...lane,
      name: named[lane.id as keyof typeof named] ?? lane.name,
    })),
  };
  store.configure(prefs, undefined);
  write(p, { type: "level", level: "hands-on" });
  const lid = add("Draw the lid", { parent: epic });
  const step = add("Measure it", { kind: "Subtask", parent: lid });
  const look = (who = "Builder/one") => ask(p, who, "inspect", { id: lid });
  const leave =
    "DE-2 belongs to the epic “Print the case” (DE-1), and the owner has that under Someday (Later). Leave it until they move the epic to This month (Now) or Soon (Next), or give this issue to you by name.";
  expect(look()).toMatchObject({ later: "DE-1", plan: "needed", levelSays: leave });
  const plan = { id: lid, question: "Draw it in CAD", why: "Then print it.", plan: true };
  const sent = ask(p, "Builder/one", "decide", plan).request.id;
  expect(look()).toMatchObject({ plan: "waiting", levelSays: leave });

  const pane = () => {
    const r = requests(get(p)).get(sent);
    const standard = { review: undefined, now: Date.now(), names: namesOf(prefs) };
    const says = r && planPane(get(p), r, standard);
    if (!says) throw Error("No plan");
    return { button: planYes(says.starts), next: says.next, also: says.also };
  };
  const once =
    "Builder can start on DE-2 once the epic “Print the case” is under This month or Soon, or you give DE-2 to Builder by name.";
  expect(pane()).toEqual({
    button: "Approve the plan",
    next: `If you approve, ${once} You review the result before it's done.`,
    also: "Approving it also covers DE-3.",
  });
  // With something else in the way both are said.
  const first = add("Buy plastic");
  const { title, kind } = { title: "Draw the lid", kind: "Issue" };
  const waits = (dependencies: string[]) =>
    write(p, {
      ...{ type: "edit", id: lid },
      fields: { kind, title, parent: epic, dependencies, retests: [] },
    });
  waits([first]);
  expect(pane().next).toContain(
    "once DE-4 is done, and the epic “Print the case” is under This month or Soon or you give DE-2 to Builder by name.",
  );
  waits([]);

  write(p, { type: "answer", id: lid, request: sent, outcome: "answered", choice: 0 });
  const r = requests(get(p)).get(sent);
  expect(r && planSaved(get(p), r, 0, namesOf(prefs))).toBe(once);
  const says =
    "The owner said go ahead to a plan for this. Nobody can claim it now, so read the plan with requests and claim the work once the owner has moved its epic DE-1 from Someday (Later) to This month (Now) or Soon (Next), or given it to you by name.";
  expect(look()).toMatchObject({ later: "DE-1", plan: "approved", levelSays: says });
  expect(claim(lid)).toMatchObject({ ok: false, reason: "forbidden", why: leave });
  // A second plan for it isn't asked for either, and that says the same.
  expect(ask(p, "Builder/one", "decide", plan).why).toContain(
    "Claim it once the owner has moved its epic DE-1",
  );

  const runner = async () => {
    const hub = talk({
      ask: async (_: unknown, operation: string, { projectId: _p, ...payload }: Reply) =>
        ask(p, "Builder/one", operation, payload),
    } as never);
    const who = { grantFile: "made up" } as never;
    const queue = await hub.queue(who);
    const { rows } = await hub.next(who, () => false);
    const { can, not } = candidates({
      ...{ now: Date.now(), projects: new Set([p]), worker: "claude" },
      ...{ busy: new Set<string>(), again: [], queue, checks: [], next: rows },
    });
    return {
      can: can.map(({ key }) => key),
      not: not.filter(({ key }) => key === "DE-2").map(({ why }) => why),
      verdict: mayStart("worker", await hub.inspect(who, p, lid), "answered"),
    };
  };
  const row = () => ask(p, "Builder/one", "queue").items.find((one: Reply) => one.id === lid);
  expect(row()).toMatchObject({ later: "DE-1", plan: "approved" });
  expect(await runner()).toEqual({
    can: [],
    not: ["it belongs to an epic whose turn hasn't come"],
    verdict: "wait",
  });
  // Given by name it can start, and nothing says otherwise any more.
  change(lid, { assignee: { kind: "Agent", name: "Builder" } });
  expect(look()).not.toHaveProperty("later");
  expect(row()).not.toHaveProperty("later");
  expect(look().levelSays).toMatch(/^The owner said go ahead to a plan for this\. Read it/);
  expect(await runner()).toEqual({ can: ["DE-2", "DE-3"], not: [], verdict: "go" });
  // Not for anybody else.
  expect(look("Lead/one")).toMatchObject({ later: "DE-1" });
  expect(claim(lid)).toMatchObject({ ok: true });
  expect(ask(p, "Builder/one", "inspect", { id: step })).not.toHaveProperty("later");
});

test("the epic an issue waits for is the one whose card counts it", () => {
  const d = new IdeaDesk(new Date(nine));
  const epic = (title: string, more: object = {}) => d.issue(title, { kind: "Epic", ...more });
  const [sound, print] = [epic("Sound"), epic("Print the case", { lane: "Later" })];
  const inner = epic("Hinges", { parent: print });
  const quiet = d.need("Quiet when idle", { capability: sound });
  const strong = d.need("Survives a fall", { capability: print });
  const lid = d.issue("Draw the lid", { parent: print });
  d.issue("Measure it", { kind: "Subtask", parent: lid });
  d.issue("Turn a pin", { parent: inner });
  // By its requirement where nothing above it is an epic, and else by what is above it.
  d.piece("Shield the coil", [quiet]);
  d.piece("Thicken the wall", [strong, quiet]);
  d.piece("Line the lid", [quiet], { parent: print });
  d.issue("Loose");
  // An epic that is only an idea has no card, so nothing waits for it.
  const idea = d.idea("A second voice", "", { agent: "", fields: { kind: "Epic", lane: "Later" } });
  d.issue("Read about chords", { parent: idea });
  const { items } = workspace(d.p);
  const issues = [...items.values()].filter((i) => i.kind === "Issue");
  expect(issues.length).toBeGreaterThan(6);
  for (const issue of issues)
    expect([issue.title, epicOf(d.p, issue, items)?.id]).toEqual([
      issue.title,
      epicIn(d.p, issue.id),
    ]);
  const held = nextWork(d.p, () => 0, nine).waits.map(({ item }) => item.title);
  expect(held).toEqual(["Draw the lid", "Measure it", "Thicken the wall", "Line the lid"]);
});
