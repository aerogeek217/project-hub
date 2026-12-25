import { describe, expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import { defaults } from "../packages/contracts/preferences";
import type { WorkInput } from "../packages/contracts/work";
import { fieldsOf } from "../packages/core/control";
import { onNewest, waitsPressed, writeOn } from "../packages/core/onNewest";
import { Sends } from "../packages/core/sends";
import { workspace } from "../packages/core/work";
import { RequirementDesk } from "./fixtures/requirements-desk";

/*
 * What the owner does while agents write to the same project (B141, W21): it goes on the newest
 * state, and Hub asks only when the very same thing has changed. The fixture answers by the rules
 * every write follows, so the store is as strict as ever.
 */
const at = new Date(2026, 11, 22, 12);
const words = defaults();
const item = (p: Project, id: string) => {
  const found = workspace(p).items.get(id);
  if (!found) throw Error("No such issue");
  return found;
};
/** `between` runs before each write the page sends, as an agent that is a moment faster. */
function desk(between: ((d: RequirementDesk) => void)[] = []) {
  const d = new RequirementDesk(at);
  const sweep = d.issue("Filter sweep");
  const other = d.issue("Case");
  const sends = () =>
    new Sends(d.p, {
      submit: async (p, action, requestId): Promise<WorkResult> => {
        between.shift()?.(d);
        return d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action });
      },
      read: async () => d.p,
      show: () => {},
      words: ({ reason }) => reason,
    });
  /** What the owner does on what they read, by when the page has this. */
  const write = (
    read: Project,
    action: WorkInput,
    latest = read,
    opened?: ReturnType<typeof fieldsOf>,
  ) => writeOn(sends(), { read, latest, action, opened, words });
  const edit = (p: Project, fields: object): WorkInput => ({
    type: "edit",
    id: sweep,
    fields: { ...fieldsOf(item(p, sweep)), ...fields },
  });
  /** An agent changes some fields of an issue. */
  const agent = (id: string, fields: object) =>
    d.act({ type: "edit", id, fields: { ...fieldsOf(item(d.p, id)), ...fields } }, 0, "Scout");
  return { d, sweep, other, write, edit, agent };
}

describe("an edit", () => {
  test("goes on what agents wrote elsewhere, and on other fields of the same issue", async () => {
    const { d, sweep, other, write, edit, agent } = desk();
    const read = d.p;
    agent(other, { title: "Case and lid" });
    agent(sweep, { lane: "Next", description: "From low to high" });
    const sent = await write(read, edit(read, { title: "Slow filter sweep" }), d.p);
    expect(sent.ok).toBe(true);
    expect(item(d.p, sweep)).toMatchObject({
      title: "Slow filter sweep",
      lane: "Next",
      description: "From low to high",
    });
    expect(item(d.p, other).title).toBe("Case and lid");
  });
  test("keeps up with agents that write as it is sent, up to three times", async () => {
    const busy = (n: number) => (d: RequirementDesk) => {
      const [, other] = [...workspace(d.p).items.values()];
      if (!other) return;
      const fields = { ...fieldsOf(other), description: `Step ${n}` };
      d.act({ type: "edit", id: other.id, fields }, 0, "Scout");
    };
    const { d, sweep, write, edit } = desk([busy(1), busy(2)]);
    const read = d.p;
    expect((await write(read, edit(read, { priority: "High" }))).ok).toBe(true);
    expect(item(d.p, sweep).priority).toBe("High");
    const lost = desk([busy(1), busy(2), busy(3)]);
    const [from, before] = [lost.d.p, lost.d.sent.length];
    const sent = await lost.write(from, lost.edit(from, { priority: "High" }));
    expect(sent).toMatchObject({ ok: false, reason: "conflict" });
    expect(lost.d.sent.length - before).toBe(3);
  });
  test("asks when an agent changed the same field, and writes nothing", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const read = d.p;
    agent(sweep, { title: "Sweep, slowly" });
    const { length } = d.sent;
    const sent = await write(read, edit(read, { title: "Slow sweep", priority: "High" }), d.p);
    expect(sent).toMatchObject({
      ok: false,
      clash: ["title"],
      text: "Scout just set Title to “Sweep, slowly”, so nothing was saved. Choose again if you want it different.",
    });
    expect(d.sent).toHaveLength(length);
    // Each is named with what they set, and a comment sets nothing.
    d.act({ type: "comment", id: sweep, note: "Fine" }, 0, "Builder");
    const more = { ...fieldsOf(item(d.p, sweep)), priority: "Low" };
    d.act({ type: "edit", id: sweep, fields: more }, 0, "Tester");
    const both = await write(read, edit(read, { title: "Slow sweep", priority: "High" }), d.p);
    expect(both).toMatchObject({
      clash: ["title", "priority"],
      text: "Scout just set Title to “Sweep, slowly” and Tester just set Priority to “Low”, so nothing was saved. Choose again if you want it different.",
    });
    // The agent is a moment faster than the write itself.
    const late = desk([(d) => agent2(d)]);
    const agent2 = (d: RequirementDesk) => {
      const fields = { ...fieldsOf(item(d.p, late.sweep)), stage: "Doing" as const };
      d.act({ type: "edit", id: late.sweep, fields }, 0, "Scout");
    };
    const from = late.d.p;
    const missed = await late.write(from, late.edit(from, { stage: "Done" }));
    expect(missed).toMatchObject({ ok: false, clash: ["stage"] });
    expect(item(late.d.p, late.sweep).stage).toBe("Doing");
  });
  test("has nothing left to write when an agent wrote the same", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const read = d.p;
    agent(sweep, { priority: "High" });
    const { length } = d.sent;
    expect((await write(read, edit(read, { priority: "High" }), d.p)).ok).toBe(true);
    expect(d.sent).toHaveLength(length);
  });
  test("never clears the files an agent named meanwhile", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const read = d.p;
    agent(sweep, { resources: ["src/sweep"] });
    expect((await write(read, edit(read, { title: "Slow sweep" }), d.p)).ok).toBe(true);
    expect(item(d.p, sweep).resources).toEqual(["src/sweep"]);
  });
  test("puts together what the owner and an agent add to the same list (B142)", async () => {
    const { d, sweep, other, write, edit, agent } = desk();
    const [knob, jack, panel] = ["Knob", "Jack", "Panel"].map((title) => d.issue(title));
    agent(sweep, { dependencies: [knob], resources: ["src/knob"] });
    const read = d.p;
    // The agent adds one and takes nothing away. The owner adds one and takes one out.
    agent(sweep, { dependencies: [knob, jack], resources: ["src/knob", "src/Sweep"] });
    const mine = { dependencies: [panel], resources: ["src/knob", "src/sweep", "docs"] };
    expect((await write(read, edit(read, mine), d.p)).ok).toBe(true);
    expect(item(d.p, sweep).dependencies).toEqual([jack, panel]);
    // The same file in other letters is one, as it is in the store.
    expect(item(d.p, sweep).resources).toEqual(["src/knob", "src/Sweep", "docs"]);
    // Both added the same, so there is nothing left to write.
    const again = d.p;
    agent(sweep, { dependencies: [jack, panel, other] });
    const { length } = d.sent;
    const same = await write(again, edit(again, { dependencies: [jack, panel, other] }), d.p);
    expect([same.ok, d.sent.length]).toEqual([true, length]);
  });
  test("asks about a list that one of them left empty, or that waits for another version (B142)", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const [knob, jack] = ["Knob", "Jack"].map((title) => d.issue(title));
    agent(sweep, { dependencies: [knob], resources: [] });
    const read = d.p;
    agent(sweep, { dependencies: [knob, jack], resources: ["src/sweep"] });
    const none = await write(read, edit(read, { dependencies: [] }), d.p);
    expect(none).toMatchObject({ ok: false, clash: ["dependencies"] });
    const files = await write(read, edit(read, { resources: null }), d.p);
    expect(files).toMatchObject({ ok: false, clash: ["resources"] });
    const tests = (candidate: string) => ({ retests: [{ dependency: knob, candidate }] });
    const before = d.p;
    agent(sweep, tests("a".repeat(40)));
    const other = await write(before, edit(before, tests("b".repeat(40))), d.p);
    expect(other).toMatchObject({ ok: false, clash: ["dependencies"] });
    // Only one of them chose a version, so it goes along with what the other put on the list.
    const pedal = d.issue("Pedal");
    const since = d.p;
    agent(sweep, tests("c".repeat(40)));
    const more = edit(since, { dependencies: [knob, jack, pedal] });
    expect((await write(since, more, d.p)).ok).toBe(true);
    expect(item(d.p, sweep)).toMatchObject({
      dependencies: [knob, jack, pedal],
      ...tests("c".repeat(40)),
    });
  });
  test("asks when the two together leave a list that neither of them wants (B142)", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const [knob, jack] = ["Knob", "Jack"].map((title) => d.issue(title));
    const version = (candidate: string) => [{ dependency: knob, candidate }];
    agent(sweep, {
      dependencies: [knob, jack],
      retests: version("v1"),
      resources: ["src/knob", "src/jack"],
    });
    const read = d.p;
    // Each takes out another one, so nothing would be left.
    agent(sweep, { dependencies: [knob], resources: ["src/knob"] });
    const { length } = d.sent;
    const empty = await write(
      read,
      edit(read, { dependencies: [jack], retests: [], resources: ["src/jack"] }),
      d.p,
    );
    expect(empty).toMatchObject({ ok: false, clash: ["dependencies", "resources"] });
    // The owner chose a version of something that the agent took out.
    agent(sweep, { dependencies: [jack], retests: [] });
    const lost = await write(read, edit(read, { retests: version("v2") }), d.p);
    expect(lost).toMatchObject({ ok: false, clash: ["dependencies"] });
    // Each list fits, and both together don't.
    const files = (name: string, n: number) => Array.from({ length: n }, (_, i) => `${name}/${i}`);
    agent(sweep, { resources: files("src", 20) });
    const before = d.p;
    agent(sweep, { resources: [...files("src", 20), ...files("docs", 7)] });
    const long = edit(before, { resources: [...files("src", 20), ...files("tests", 6)] });
    expect(await write(before, long, d.p)).toMatchObject({ ok: false, clash: ["resources"] });
    expect(d.sent.length).toBe(length);
    // Whoever took out all there was wants none, also when the agent took out one of them.
    agent(sweep, { dependencies: [knob, jack] });
    const all = d.p;
    agent(sweep, { dependencies: [knob] });
    expect((await write(all, edit(all, { dependencies: [] }), d.p)).ok).toBe(true);
    expect(item(d.p, sweep).dependencies).toEqual([]);
  });
  test("puts each press on the newest list, whatever the boxes said before (B142)", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const [knob, jack, lid] = [d.issue("Knob"), d.issue("Jack"), d.issue("Lid")];
    const pressed = (
      last: Project,
      boxes: Record<string, boolean>,
      versions: Parameters<typeof waitsPressed>[1]["versions"] = {},
    ) => {
      const { opened, typed } = waitsPressed(fieldsOf(item(last, sweep)), { boxes, versions });
      const action = edit(last, typed);
      return write(d.p, action, d.p, { ...fieldsOf(item(last, sweep)), ...opened });
    };
    agent(sweep, { dependencies: [knob] });
    // The owner ticked Lid first. Then the agent added Jack, which they took out.
    agent(sweep, { dependencies: [knob, jack] });
    expect((await pressed(d.p, { [lid]: true, [jack]: false })).ok).toBe(true);
    expect(item(d.p, sweep).dependencies).toEqual([knob, lid]);
    // The agent took Knob out, and the owner ticked it again.
    agent(sweep, { dependencies: [lid] });
    expect((await pressed(d.p, { [knob]: true })).ok).toBe(true);
    expect(item(d.p, sweep).dependencies).toEqual([lid, knob]);
    // They saw what the agent made of the list before they saved.
    const last = d.p;
    agent(sweep, { dependencies: [] });
    expect((await pressed(last, { [jack]: true })).ok).toBe(true);
    expect(item(d.p, sweep).dependencies).toEqual([jack]);
    // Both took out what was left for the other. Nobody wants it to wait for nothing.
    agent(sweep, { dependencies: [knob, jack] });
    const both = d.p;
    agent(sweep, { dependencies: [knob] });
    expect(await pressed(both, { [knob]: false })).toMatchObject({ clash: ["dependencies"] });
    // A version they typed keeps its issue on their list, also when it is off the newest one.
    const typed = await pressed(d.p, {}, { [jack]: { was: "v1", is: "v2" } });
    expect(typed).toMatchObject({ clash: ["dependencies"] });
  });
  test("goes by what the form said as the owner began, where that is older than the page", async () => {
    const { d, sweep, write, edit, agent } = desk();
    const began = fieldsOf(item(d.p, sweep));
    agent(sweep, { title: "Sweep, slowly" });
    const sent = await write(d.p, edit(d.p, { title: "Slow sweep" }), d.p, began);
    expect(sent).toMatchObject({ ok: false, clash: ["title"] });
  });
  test("answers no check that came meanwhile (B133)", async () => {
    const { d, sweep, write, edit } = desk();
    const read = d.p;
    d.deliver(sweep, 0);
    const sent = await write(read, edit(read, { stage: "Done" }), d.p);
    expect(sent.ok).toBe(false);
    expect(item(d.p, sweep).stage).toBe("Review");
  });
});

test("what only adds something goes on whatever changed", async () => {
  const { d, sweep, write, agent } = desk();
  const read = d.p;
  agent(sweep, { title: "Sweep, slowly" });
  expect((await write(read, { type: "comment", id: sweep, note: "Nice" })).ok).toBe(true);
  agent(sweep, { title: "Sweep, very slowly" });
  const create: WorkInput = { type: "create", fields: { kind: "Issue", title: "Knobs" } as never };
  expect((await write(read, create)).ok).toBe(true);
  expect((await write(read, { type: "snooze", date: "2027-01-02" })).ok).toBe(true);
});

test("who works on it, and why it waits, is only changed as the owner read it", async () => {
  const { d, sweep, other, write, agent } = desk();
  const read = d.p;
  agent(other, { title: "Case and lid" });
  expect((await write(read, { type: "hold", id: sweep, reason: "Parts" }, d.p)).ok).toBe(true);
  const held = d.p;
  d.act({ type: "unhold", id: sweep }, 0, "Scout");
  d.act({ type: "hold", id: sweep, reason: "No power" }, 0, "Scout");
  const sent = await write(held, { type: "unhold", id: sweep }, d.p);
  expect(sent).toMatchObject({
    ok: false,
    text: "Scout changed this just now, so nothing was saved. Look at what's there now, then do it again if you still want to.",
  });
  expect(item(d.p, sweep).hold).toBe("No power");
});

describe("an answer", () => {
  test("never goes to work that an agent changed since the owner read it", () => {
    const { d, sweep, other, agent } = desk();
    d.claim(sweep, -2);
    d.act({ type: "review", id: sweep, note: "Ready", release: true }, -1, "Builder");
    const read = d.p;
    const close: WorkInput = { type: "close", id: sweep };
    agent(other, { title: "Case and lid" });
    expect(onNewest(read, d.p, close)).toEqual({ action: close });
    d.act({ type: "comment", id: sweep, note: "Wait, one more thing" }, 0, "Builder");
    expect(onNewest(read, d.p, close)).toEqual({ moved: true });
  });
  test("to an idea goes only for what the owner read of it", () => {
    const { d } = desk();
    const fields = { kind: "Issue" as const, title: "Glide" };
    const idea = d.act({ type: "create", fields, suggest: true } as WorkInput, -5, "Scout");
    const read = d.p;
    const drop: WorkInput = { type: "triage", id: idea, outcome: "drop" };
    expect(onNewest(read, d.p, drop)).toEqual({ action: drop });
    d.act(
      { type: "edit", id: idea, fields: { ...fieldsOf(item(d.p, idea)), title: "Glide and bend" } },
      0,
      "Scout",
    );
    expect(onNewest(read, d.p, drop)).toEqual({ moved: true });
  });
});

test("a document takes what the owner changed in it, and asks for the same part", () => {
  const { d } = desk();
  const fields = { kind: "Decision" as const, title: "Filter", body: "741", source: 1 };
  const id = d.act({ type: "document", fields }, -5);
  const read = d.p;
  const now = { ...fields, body: "TL072" };
  d.act({ type: "document", id, fields: now }, 0, "Scout");
  const mine = (more: object): WorkInput => ({
    type: "document",
    id,
    fields: { ...fields, ...more },
  });
  expect(onNewest(read, d.p, mine({ title: "Which filter" }))).toEqual({
    action: { type: "document", id, fields: { ...now, title: "Which filter" } },
  });
  expect(onNewest(read, d.p, mine({ body: "LM13700" }))).toEqual({ clash: ["body"] });
  expect(onNewest(read, d.p, mine({ body: "TL072" }))).toMatchObject({ action: { fields: now } });
});
