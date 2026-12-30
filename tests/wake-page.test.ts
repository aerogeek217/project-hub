import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { fieldsOf } from "../packages/core/control";
import { epicView } from "../packages/core/epicPage";
import { inboxRows, inboxView } from "../packages/core/inboxPage";
import { issueStands, rowsOf } from "../packages/core/issueStands";
import { issueRows, noFilters, noteOf, whoWords } from "../packages/core/issuesPage";
import { issuesView } from "../packages/core/issuesView";
import { moving, needsYou } from "../packages/core/now";
import { inWork } from "../packages/core/project";
import type { There } from "../packages/core/trail";
import { workspace } from "../packages/core/work";
import { at, bench, nine, type Reply, setClock } from "./timed";

/*
 * What the owner sees of work that waits (B182, W31): in the Inbox, the list, the board and on the
 * page of the issue. What the agents see is in wake-ups.test.ts.
 */
setClock();
const runs = "The endurance run on the test bench";
async function desk(o: { lead?: boolean; silent?: boolean } = {}) {
  const names = o.silent ? ["Builder", "Nav"] : ["Lead", "Builder", "Nav"];
  const there: There = names.map((name) => ({ name, client: `g-${name}`, sessions: [] }));
  const b = await bench(
    ":memory:",
    () => true,
    () => there,
  );
  if (o.lead !== false)
    b.write(b.p, { type: "level", level: "delegated", ...{ coordinator: "Lead" } });
  const id = b.issue("Pump housing");
  const call = (who: string, operation: string, payload: object = {}) =>
    b.ask(b.p, who, operation, payload);
  const project = () => b.get(b.p) as Project;
  const item = () => workspace(project()).items.get(id) as NonNullable<ReturnType<typeof b.item>>;
  const edit = (fields: object, which = id) => {
    const was = workspace(project()).items.get(which);
    if (was) b.write(b.p, { type: "edit", id: which, fields: { ...fieldsOf(was), ...fields } });
  };
  const goesBy = () => ({ standard: { review: undefined, now: Date.now() }, there });
  const inbox = () =>
    inboxRows({ projects: [project()], now: Date.now(), standard: undefined, there });
  const needs = () =>
    needsYou({ projects: [project()], now: Date.now(), standard: undefined, there });
  const row = () => {
    const found = issueRows(project()).get(id);
    if (!found) throw new Error("gone");
    return found;
  };
  /** The page of the issue as it opens: with its row of the Inbox, where it has one. */
  const page = () => issueStands(project(), item(), goesBy(), rowsOf(inbox(), id)[0]);
  const letGo = (wait: object = {}) => {
    call("Builder/b", "claim", { id });
    return call("Builder/b", "release", { id, note: "Six hours", wait: { for: runs, ...wait } });
  };
  const note = () => noteOf(row(), goesBy());
  const who = () => whoWords(row().who);
  return { ...b, id, call, edit, project, item, inbox, needs, row, page, letGo, note, who, goesBy };
}
/** Nine o'clock, as this computer's own time zone shows it. */
const time = new Date(nine)
  .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  .replace(/\s/, "\\s");

test("what an agent has to wake for says so in the list, on the board and on its page (B182)", async () => {
  const d = await desk();
  d.letGo({ minutes: 300 });
  at(20);
  expect(d.note()?.text).toMatch(
    new RegExp(`^Waiting for a wake-up by Lead since (${time}): “${runs}”$`),
  );
  expect(d.note()).not.toHaveProperty("wait");
  expect(d.who()).toBe("Unassigned");
  expect(d.inbox()).toEqual([]);
  expect(d.needs()).toEqual([]);
  const is = d.page();
  expect(is).toMatchObject({ tone: "idle", turn: "Waiting for a wake-up", act: "ready" });
  expect(is.says.text).toBe(
    "Lead has to wake an agent once this can continue, so there's nothing for you to do.",
  );
  expect(is.more?.text).toMatch(
    new RegExp(
      `^Builder \\(session b\\) stopped at (${time}) to wait for “${runs}”. Check .+ at the latest.$`,
    ),
  );
  at(301);
  expect(d.page().says.text).toBe(
    "It's time for Lead to check whether this can continue, so there's nothing for you to do.",
  );
  d.store.close();
});

test("the page says which session let go, before the wait is over and after it (B187)", async () => {
  const d = await desk();
  const who = "Builder/0b7c1e52-4d1f-4a57-9a30-6f1f0f7a2c11";
  d.call(who, "claim", { id: d.id });
  d.call(who, "release", { id: d.id, wait: { for: runs } });
  expect(d.page().more).toMatchObject({
    text: expect.stringMatching(/^Builder \(session 0b7c1e52\) stopped at .+ to wait for /),
    names: ["Builder"],
  });
  at(5);
  d.call("Nav/n", "endWait", { id: d.id, note: "All passed" });
  expect(d.page().more).toMatchObject({
    text: expect.stringMatching(
      /^Builder \(session 0b7c1e52\) stopped working on this at .+\. Nav said at /,
    ),
    names: ["Builder", "Nav"],
  });
  at(10);
  d.call("Builder", "claim", { id: d.id });
  d.call("Builder", "release", { id: d.id, wait: { for: runs } });
  expect(d.page().more?.text).toMatch(/^Builder stopped at /);
  d.store.close();
});

test("what the owner has to wake an agent for is in the Inbox, and hurries once it's time (B182)", async () => {
  const d = await desk();
  d.letGo({ wake: "owner", minutes: 60 });
  at(20);
  expect(d.note()).toMatchObject({ wait: true });
  expect(d.note()?.text).toContain("Waiting for a wake-up by you since");
  const [row, ...more] = d.inbox();
  expect(more).toEqual([]);
  expect(row).toMatchObject({
    ...{ word: "Wake-up", title: "Pump housing", key: "DE-1", itemId: d.id, who: "Builder" },
    ...{ since: nine, stops: false },
  });
  expect(d.needs()).toMatchObject([{ kind: "wake", id: row?.id, itemId: d.id }]);
  expect(d.page()).toMatchObject({
    ...{ tone: "you", turn: "Waiting for a wake-up", act: "ready" },
    says: { text: "You have to wake an agent once this can continue." },
  });
  at(61);
  expect(d.inbox()[0]?.stops).toBe(true);
  expect(inboxView(d.inbox()).groups[0]?.id).toBe("stops");
  expect(d.page().says.text).toBe(
    "It's time to check whether this can continue, and to wake an agent if it can.",
  );
  d.store.close();
});

test("in the place of an agent that isn't there it's the owner's, and says why (B182)", async () => {
  const d = await desk({ silent: true });
  d.letGo();
  expect(d.inbox()).toHaveLength(1);
  expect(d.page().says.text).toBe(
    "No agent named Lead is connected, so you have to wake an agent once this can continue.",
  );
  d.store.close();
});

test("once it's over it stands out, and says that nobody is working on it (B182)", async () => {
  const d = await desk();
  d.letGo();
  at(30);
  d.call("Nav/n", "endWait", { id: d.id, note: "All 6 hours passed" });
  expect(d.note()).toEqual({ text: "Ready to continue, unassigned", ready: true });
  expect(d.inbox()).toEqual([]);
  expect(d.page()).toMatchObject({
    ...{ tone: "agent", turn: "Ready to continue", act: "takeOver" },
    says: { text: "Nobody is working on this, and Lead has to start an agent on it." },
  });
  expect(d.page().more?.text).toMatch(
    /^Builder \(session b\) stopped working on this at .+\. Nav said at .+ that it can continue: All 6 hours passed$/,
  );
  d.call("Nav/n", "claim", { id: d.id });
  expect(d.note()).toBeUndefined();
  expect(d.page().says.text).toBe("Nav is working on this, so there's nothing for you to do.");
  d.store.close();
});

test("the owner's row stays when an agent says it's over, until someone goes on (B182)", async () => {
  const d = await desk({ lead: false });
  d.letGo();
  at(10);
  const [was] = d.inbox();
  d.call("Nav/n", "endWait", { id: d.id, note: "It passed" });
  const [row] = d.inbox();
  expect(row).toMatchObject({ id: was?.id, who: "Nav", stops: true, since: nine + 600_000 });
  expect(d.note()).toEqual({
    text: "Ready to continue, unassigned",
    ready: true,
    wait: true,
  });
  expect(d.page()).toMatchObject({
    tone: "you",
    says: { text: "Nobody is working on this, and you have to start an agent on it." },
  });
  // They gave it to someone, who has to go on with it now.
  const nav = { kind: "Agent", name: "Nav" };
  d.edit({ assignee: nav, worker: nav });
  expect(d.inbox()).toEqual([]);
  expect(d.who()).toBe("Nav");
  expect(d.note()?.text).toBe("Ready to continue");
  expect(d.page().says.text).toBe(
    "Nav has this but hasn't started yet, so there's nothing for you to do.",
  );
  d.store.close();
});

test("what the owner says is over asks them for nothing more, and still stands out (B182)", async () => {
  const d = await desk({ lead: false });
  d.letGo();
  d.write(d.p, { type: "endWait", id: d.id });
  expect(d.inbox()).toEqual([]);
  expect(d.needs()).toEqual([]);
  expect(d.note()).toEqual({ text: "Ready to continue, unassigned", ready: true });
  expect(d.page().more?.text).toMatch(
    /^Builder \(session b\) stopped working on this at .+\. You said at .+ that it can continue\.$/,
  );
  d.store.close();
});

test("on hold, or after work that isn't done, it's nobody's turn to wake an agent (B182)", async () => {
  const d = await desk({ lead: false });
  const other = d.issue("The bench itself");
  d.edit({ stage: "Done" }, other);
  d.edit({ dependencies: [other] });
  d.letGo();
  d.write(d.p, { type: "hold", id: d.id, reason: "The bench is being repaired" });
  expect(d.inbox()).toEqual([]);
  expect(d.note()).toEqual({ text: "On hold" });
  expect(d.page().turn).toBe("On hold");
  d.write(d.p, { type: "unhold", id: d.id });
  expect(d.inbox()).toHaveLength(1);
  d.edit({ stage: "To do" }, other);
  d.call("Nav/n", "endWait", { id: d.id, note: "It passed" });
  expect(d.inbox()).toEqual([]);
  expect(d.note()?.text).toBe("Blocked by DE-2");
  expect(d.page().says.text).toContain("This can start when");
  d.store.close();
});

test("an agent that keeps its work while it waits says until when, and isn't quiet or stuck (B182)", async () => {
  const d = await desk();
  d.call("Builder/b", "claim", { id: d.id });
  d.call("Builder/b", "progress", {
    ...{ id: d.id, note: "The run is on" },
    wait: { for: runs, minutes: 180 },
  });
  at(100);
  expect(d.who()).toBe("Builder");
  expect(d.note()?.text).toMatch(new RegExp(`^Waiting until .+ for “${runs}”$`));
  const is = d.page();
  expect(is.tone).toBe("agent");
  expect(is.says.text).toMatch(
    /^Builder is waiting until \d+:\d\d\s[AP]M, so there's nothing for you to do\.$/,
  );
  expect(is.more?.text).toBe(`Waiting for “${runs}”`);
  const [moves] = moving([d.project()], Date.now());
  expect(moves).toMatchObject({ agent: "Builder", state: "working", text: d.note()?.text });
  at(181);
  expect(d.page()).toMatchObject({ tone: "stuck", act: "takeOver" });
  expect(moving([d.project()], Date.now())[0]?.state).toBe("lapsed");
  d.store.close();
});

test("what was put back without a word of waiting is nobody's in the list, on the board and in its epic (B182)", async () => {
  const d = await desk();
  const epic = d.issue("Pumps", { kind: "Epic" });
  d.edit({ parent: epic });
  d.call("Builder/b", "claim", { id: d.id });
  expect(d.who()).toBe("Builder");
  expect(inWork(d.project(), Date.now()).get(d.id)?.text).toBe("Working");
  d.call("Builder/b", "release", { id: d.id, note: "I can't get at the bench" });
  expect(d.item()).toMatchObject({ stage: "Doing", worker: { name: "Builder" } });
  expect(d.who()).toBe("Unassigned");
  expect(d.note()).toEqual({ text: "Unassigned" });
  expect(inWork(d.project(), Date.now()).get(d.id)?.text).toBe("Unassigned");
  const view = epicView({
    ...{ project: d.project(), epic, needs: [], triage: [], steps: false, now: Date.now() },
    ...{ priorities: [], standard: undefined, there: d.goesBy().there },
  });
  const rows: Reply[] = view.parts.flatMap((part: Reply) => part.rows);
  expect(rows.find(({ item }) => item.id === d.id)?.says).toBe("Unassigned");
  // The filters find it with nobody, and not with the agent that had it.
  const shown = (who: string) => {
    const seen = issuesView({
      ...{ tab: "list", projects: [d.project()], choice: new Set(), now: Date.now() },
      ...{ filters: { ...noFilters, who }, sort: { by: "key", down: false }, steps: true, most: 9 },
      ...{
        today: "2026-12-21",
        prefs: { stages: [], priorities: [], statuses: [], lanes: [], kinds: [] },
      },
    } as unknown as Parameters<typeof issuesView>[0]);
    return seen.tab === "list" ? seen.list.rows.map(({ key }) => key) : [];
  };
  expect(shown("nobody")).toContain("DE-1");
  expect(shown("Agent:Builder")).not.toContain("DE-1");
  d.store.close();
});

test("a claim that ran out keeps the name of whoever had it, since Hub can't tell (B182)", async () => {
  const d = await desk();
  d.call("Builder/b", "claim", { id: d.id });
  at(45);
  expect(d.who()).toBe("Builder");
  expect(d.note()).toEqual({ text: "Builder went quiet 45 minutes ago", stuck: true });
  d.store.close();
});
