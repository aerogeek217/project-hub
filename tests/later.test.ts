import { afterEach, expect, test } from "vitest";
import { defaults } from "../packages/contracts/preferences";
import { epicOf } from "../packages/core/later";
import { laterSays, nextWork } from "../packages/core/next";
import { pictureOf } from "../packages/core/picture";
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
  const { cards } = pictureOf({
    ...{ projects: [d.p], needs: [], triage: [], moves: [], lanes: defaults().lanes },
  });
  const counted = new Map(cards.flatMap((c) => c.issues.map((i) => [i.id, c.item.id])));
  const { items } = workspace(d.p);
  const issues = [...items.values()].filter((i) => i.kind === "Issue");
  expect(issues.length).toBeGreaterThan(6);
  for (const issue of issues)
    expect([issue.title, epicOf(d.p, issue, items)?.id]).toEqual([
      issue.title,
      counted.get(issue.id),
    ]);
  const held = nextWork(d.p, () => 0, nine).waits.map(({ item }) => item.title);
  expect(held).toEqual(["Draw the lid", "Measure it", "Thicken the wall", "Line the lid"]);
});
