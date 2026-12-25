import { expect, test } from "vitest";
import type { AccessState } from "../packages/contracts/clients";
import { defaults } from "../packages/contracts/preferences";
import type { Item } from "../packages/contracts/work";
import { type AgentAccess, agentsView } from "../packages/core/agentsPage";
import {
  type AgentsShown,
  aboutNow,
  agentsFrom,
  seenOf,
  showsAtOnce,
} from "../packages/core/agentsStill";
import type { CrewInput } from "../packages/core/crew";
import type { There } from "../packages/core/trail";
import { type AgentsHub, agentsHub } from "./fixtures/agents-hub";

/* When what is new on Agents waits until the owner has left (B131, W21, H27). Made-up agents only. */
const at = new Date(2026, 11, 22, 12);
const minute = 60_000;

function from(
  hub: AgentsHub,
  { minutes = 0, chosen = [] as string[], paused = false, there = [] as There, up = 0 } = {},
) {
  const projects = hub.desktop.list().projects;
  const now = at.getTime() + minutes * minute;
  const access = hub.desktop.access({ type: "status" }).grants as AccessState["grants"];
  const crew: CrewInput = {
    ...{ projects, told: [...hub.crew], runs: [...hub.runs], grants: access, now },
    today: new Date(at).setHours(0, 0, 0, 0),
  };
  const choice = new Set(chosen);
  return agentsFrom({
    ...{ crew, choice, paused, now, order: "stuck", rank: () => 0, inactive: new Map() },
    stops: paused ? undefined : { review: undefined, there, up },
    view: agentsView({ ...crew, access: access as AgentAccess }, [], choice),
    chosen: projects.filter((p) => !choice.size || choice.has(p.id)),
    access: access as AgentAccess,
  });
}
const overview = (more: Partial<NonNullable<AgentsShown["overview"]>> = {}): AgentsShown => ({
  list: false,
  overview: { most: () => 5, open: () => false, giving: false, ...more },
});
const list: AgentsShown = { list: true };

test("what the owner did or asked for shows at once, and what an agent did waits", () => {
  const hub = agentsHub(at);
  const had = from(hub);
  hub.synth.says(hub.ids.filter, "Builder", 0, "Both fit.");
  hub.orbit.asks(hub.ids.speed, "Tester", 0, "How slow?");
  expect(showsAtOnce(had, from(hub))).toBe(false);
  expect(showsAtOnce(had, from(hub, { minutes: 5 }))).toBe(false);
  expect(showsAtOnce(had, from(hub, { chosen: [hub.synth.p.id] }))).toBe(true);
  expect(showsAtOnce(had, from(hub, { paused: true }))).toBe(true);
  hub.notes.act({ type: "comment", id: hub.ids.inbox, note: "How is it?" }, 0);
  expect(showsAtOnce(had, from(hub))).toBe(true);
});

test("only what moves something in what shows is new", () => {
  const hub = agentsHub(at);
  const had = from(hub);
  const differs = (shown: AgentsShown) => seenOf(had, shown) !== seenOf(from(hub), shown);
  // A report, and time that passes, move nothing.
  hub.synth.says(hub.ids.filter, "Builder", 0, "Both fit.");
  expect(seenOf(had, list)).toBe(seenOf(from(hub, { minutes: 1 }), list));
  expect(seenOf(had, overview())).toBe(seenOf(from(hub, { minutes: 1 }), overview()));
  // The list is sorted by who is stuck. Nothing shows of that on one agent's page alone.
  hub.orbit.asks(hub.ids.speed, "Tester", 0, "How slow?");
  expect([differs(list), differs(overview()), differs({ list: false })]).toEqual([
    ...[true, false, false],
  ]);
  // What is free counts only while the owner gives out work.
  hub.synth.takes(hub.ids.noise, "Lead", 0);
  expect([differs(overview()), differs(overview({ giving: true }))]).toEqual([false, true]);
  hub.synth.give(hub.ids.click, "Tester", 0, "Planner");
  expect(differs(overview())).toBe(true);
});

test("every row keeps its place, and says what has become of it (B141, W21)", () => {
  const hub = agentsHub(at);
  const { stages } = defaults();
  const sun = hub.orbit.issue("Light the sun");
  const check = hub.orbit.send(sun, "Tester", -4);
  const had = from(hub).about();
  const now = () => {
    const is = from(hub);
    return aboutNow(had, { ...is, stages, projects: is.chosen });
  };
  const says = ({ item, left }: { item?: Item; left?: string }) => [item?.title, left];
  const [first, ...rest] = had.next;
  expect(first && says(first)).toEqual(["The page opens at the bottom", undefined]);
  expect(had.finished.map(says)[0]).toEqual(["Light the sun", undefined]);
  hub.notes.takes(first?.item.id ?? "", "Fixer", 0);
  hub.synth.act({ type: "create", fields: { kind: "Issue", title: "Something else" } }, 0);
  hub.orbit.act({ type: "return", id: sun, request: check, note: "Too dim" }, 0);
  expect(now().next.map(says)).toEqual([
    ["The page opens at the bottom", "Fixer has started on it"],
    ...rest.map(says),
  ]);
  expect(now().finished.map(says)[0]).toEqual(["Light the sun", "Moved to Doing"]);
  // A project that is gone takes its issues with it.
  const is = from(hub);
  const none = aboutNow(had, { ...is, stages, projects: [] });
  expect(none.next[0]).toMatchObject({ gone: true, left: "This issue isn't in Hub any more" });
});

/** An epic with some issues, on which Tester worked last, so many minutes ago. */
function begun(desk: AgentsHub["synth"], title: string, minutes: number, more: string[] = []) {
  const epic = desk.issue(title, { kind: "Epic" });
  const [id = "", ...rest] = [`Part of ${title}`, ...more].map((one) =>
    desk.issue(one, { parent: epic }),
  );
  desk.takes(id, "Tester", -minutes);
  return { epic, id, rest };
}
type Epic = ReturnType<typeof begun>;
const back: There = [{ name: "Lead", sessions: ["one"] }];

test("work that has stopped keeps its line, and says what has become of it (B163, W21)", () => {
  const hub = agentsHub(at);
  const { stages } = defaults();
  const made = ["Sounds", "Knobs", "Shell", "Songs", "Cables"].map((title, i) =>
    begun(hub.synth, title, 100 + i, title === "Songs" ? ["More songs"] : []),
  );
  const [sounds, knobs, shell, songs, cables] = made as [Epic, Epic, Epic, Epic, Epic];
  const over = { kind: "Issue" as const, title: "Part of Songs", parent: songs.epic };
  hub.synth.act({ type: "edit", id: songs.id, fields: { ...over, stage: "Done" } }, -70);
  begun(hub.pad, "Lights", 120);
  hub.pad.act({ type: "level", level: null, coordinator: "Lead" }, -110);
  const had = from(hub);
  const now = (more: Parameters<typeof from>[1] = {}) => {
    const is = from(hub, more);
    return aboutNow(had.about(), { ...is, stages, projects: is.chosen }).stopped;
  };
  const says = (more: Parameters<typeof from>[1] = {}) =>
    now(more).map(({ item, left }) => [item?.title, left]);
  // The one that stopped last comes first.
  const stays = ["Songs", "Sounds", "Knobs", "Shell", "Cables", "Lights"].map((one) => [
    one,
    undefined,
  ]);
  expect(says()).toEqual(stays);
  // The computer slept for the night with the page open. Nobody has worked for that.
  const night = 9 * 60;
  const woke = { minutes: night, up: at.getTime() + night * minute };
  expect(from(hub, woke).about().stopped).toEqual([]);
  expect(says(woke)).toEqual(stays);
  expect(now(woke).map(({ groups }) => groups)).toEqual(
    had.about().stopped.map(({ groups }) => groups),
  );
  for (const more of [{}, woke])
    expect(says({ ...more, there: back }).at(-1)).toEqual(["Lights", "Lead is connected again"]);
  // Each of these says what became of it, also right after the computer woke.
  hub.synth.takes(sounds.id, "Tester", 0);
  hub.synth.act({ type: "hold", id: knobs.epic, reason: "Parts" }, 0);
  const epic = { kind: "Epic" as const };
  const later = { ...epic, title: "Shell", lane: "Later" as const };
  hub.synth.act({ type: "edit", id: shell.epic, fields: later }, 0);
  hub.synth.act({ type: "dismiss", id: songs.rest[0] ?? "" }, 0);
  const done = { ...epic, title: "Cables", stage: "Done" as const };
  hub.synth.act({ type: "edit", id: cables.epic, fields: done }, 0);
  const left = [
    ["Songs", "Nothing in it is open any more"],
    ["Sounds", "No longer stopped"],
    ["Knobs", "On hold now"],
    ["Shell", "Under Later now"],
    ["Cables", "Moved to Done"],
    ["Lights", undefined],
  ];
  expect(says()).toEqual(left);
  expect(says({ minutes: 5, up: at.getTime() + 5 * minute })).toEqual(left);
  // It is new only where the Overview shows.
  expect(seenOf(had, list)).toBe(seenOf(from(hub), list));
  expect(seenOf(had, overview())).not.toBe(seenOf(from(hub), overview()));
  expect(from(hub, { paused: true }).about().stopped).toEqual([]);
});

test("each issue in such a line keeps its place, and what is so by now comes after them (B163, W21)", () => {
  const hub = agentsHub(at);
  const { synth } = hub;
  const { stages } = defaults();
  const { epic, id, rest } = begun(synth, "Sounds", 118, ["Second", "Third", "Fourth", "Fifth"]);
  const [second, third, fourth, fifth] = rest as [string, string, string, string];
  synth.act({ type: "hold", id: fifth, reason: "Parts" }, -100);
  const had = from(hub);
  const row = () => {
    const is = from(hub);
    return aboutNow(had.about(), { ...is, stages, projects: is.chosen }).stopped[0];
  };
  const [was] = had.about().stopped;
  const keys = [["PS-10"], ["PS-11", "PS-12", "PS-13"], ["PS-14"]];
  expect(was?.groups.map(({ issues }) => issues)).toEqual(keys);
  expect(was).toMatchObject({ more: 0 });
  expect(was).not.toHaveProperty("says");
  // One is dropped, one isn't on hold any more, and two are new.
  synth.act({ type: "dismiss", id: second }, 0);
  synth.act({ type: "unhold", id: fifth }, 0);
  for (const title of ["Sixth", "Seventh"]) synth.issue(title, { parent: epic });
  expect(row()?.groups).toEqual(was?.groups);
  expect([...(row()?.gone ?? [])]).toEqual([second]);
  expect([...(row()?.other ?? [])]).toEqual([fifth]);
  expect(row()).toMatchObject({
    says: [
      { text: "PS-11 isn't part of this any more." },
      { text: "PS-14 waits for somebody to take it now." },
    ],
    more: 2,
  });
  // More of the same is said once.
  synth.act({ type: "dismiss", id: third }, 0);
  for (const one of [fourth, id]) synth.act({ type: "hold", id: one, reason: "Parts" }, 0);
  expect(row()?.groups).toEqual(was?.groups);
  expect(row()?.says?.map(({ text }) => text)).toEqual([
    "PS-10 and PS-13 wait for a hold to end: “Parts” now.",
    "PS-11 and PS-12 aren't part of this any more.",
    "PS-14 waits for somebody to take it now.",
  ]);
  // That is news, which the owner can have in its place.
  expect(seenOf(had, overview())).not.toBe(seenOf(from(hub), overview()));
  // A work session starts with it. The epic isn't stopped for a while, but nobody has worked yet.
  const before = row();
  synth.act(
    {
      type: "session",
      action: {
        type: "start",
        objectives: ["Sounds"],
        coordinator: { kind: "Agent", name: "Lead" },
        package: { items: [epic], level: "checkpoints" },
        timeZone: "UTC",
        length: { type: "minutes", minutes: 60 },
      },
    },
    0,
  );
  expect(from(hub).about().stopped).toEqual([]);
  expect(row()).toMatchObject({ groups: before?.groups, says: before?.says, more: before?.more });
  expect(row()).not.toHaveProperty("left");
  synth.takes(fifth, "Tester", 1);
  expect(row()).toMatchObject({ left: "No longer stopped" });
});

test("a line that opens in place counts only while it is open, but always when it comes", () => {
  const hub = agentsHub(at);
  const run = {
    ...{ projectId: hub.pad.p.id, role: "worker" as const, service: "claude", by: "Builder" },
    ...{ state: "running" as const, started: at.getTime(), seen: at.getTime() },
  };
  const none = from(hub);
  hub.runs.push({ ...run, run: "one" });
  const one = from(hub);
  expect(seenOf(none, overview())).not.toBe(seenOf(one, overview()));
  hub.runs.push({ ...run, run: "two" });
  const two = from(hub);
  const open = overview({ open: (fold) => fold === "runs" });
  expect(seenOf(one, overview())).toBe(seenOf(two, overview()));
  expect(seenOf(one, open)).not.toBe(seenOf(two, open));
});
