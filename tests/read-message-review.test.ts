import { describe, expect, it } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item } from "../packages/contracts/work";
import { waitingForOwner } from "../packages/core/discussionDesk";
import { inboxRows } from "../packages/core/inboxPage";
import { besides, issueStands, rowsOf } from "../packages/core/issueStands";
import { waitsFor } from "../packages/core/topics";
import { workspace } from "../packages/core/work";
import { asks, remark, reply, talk } from "./fixtures/issue-talk";

/*
 * A second look at the strip that says "You don't have to answer." (B184, PH-98): what an agent
 * asks the owner in the way Hub tells agents to must not look as if it needed no answer.
 */
type Talk = Awaited<ReturnType<typeof talk>>;
const now = 0;
/** What waits on an issue, each with what the strip says while it is open. */
function strips(t: Talk, id: string) {
  const p = t.get(t.p) as Project;
  const discussions = waitingForOwner(t.store as never, t.store.discussedProjects());
  const rows = rowsOf(
    inboxRows({
      projects: [p],
      triage: [],
      left: [],
      owners: [],
      discussions,
      standard: undefined,
      there: undefined,
      now,
    } as unknown as Parameters<typeof inboxRows>[0]),
    id,
  );
  const item = workspace(p).items.get(id) as Item;
  const at = { standard: { review: undefined, now }, there: undefined };
  return rows.map((row) => {
    const stands = issueStands(p, item, at, row);
    const { says, turn } = rows.length > 1 ? besides(stands) : stands;
    const why = row.opens.pane === "discuss" ? waitsFor(row.opens.waiting) : row.opens.pane;
    return { why, turn, says: says.text, title: row.title };
  });
}
const without = "You don't have to answer.";

describe("a message that asks the owner something (B184, PH-98)", () => {
  // The tool says: "kind: question if you need an answer", and "Begin a body with @Owner to say
  // whom it is for". An agent that does just that has asked the owner.
  it("is a question when it is one that begins with @Owner and names nobody else", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Nav/a", asks(id, "@Owner, brass or steel?"));
    const [one] = strips(t, id);
    // It waits for their answer, and seeing it changes nothing about that.
    const [waits] = waitingForOwner(t.store as never, t.store.discussedProjects());
    t.mine({ type: "acknowledge", message: waits?.message }, waits?.discussion);
    expect(strips(t, id)).toEqual([one]);
    expect(one?.why).toBe("asks");
    expect(t.store.discussions(t.p)[0]?.some(({ type }) => type === "resolve")).toBe(false);
    expect(one?.says).not.toContain(without);
  });
  it("isn't one for them when it only names them, or something that begins like them", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    for (const body of ["@Ownership of the drill?", "@Owner-bot, brass?", "Brass? @Owner knows."])
      t.say("Nav/a", asks(id, body));
    expect(strips(t, id).map(({ why, says }) => [why, says])).toEqual([
      ["names", "Nav wrote to you. Read it to see if you have to answer."],
    ]);
  });
  it("is a question also from the agent that has the issue", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.ask(t.p, "Builder/a", "claim", { id });
    t.say("Builder/a", asks(id, "@Owner, brass or steel? I can't go on without that."));
    const [one] = strips(t, id);
    expect(one?.says).not.toContain(without);
  });
  it("is one also as a remark with a question for the owner in it", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Nav/a", remark(id, "@Owner, shall I use brass or steel?"));
    const [one] = strips(t, id);
    expect(one?.says).not.toContain(without);
  });
  it("doesn't say so of a reminder in a question that still waits for them", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    const { discussion } = t.say("Nav/a", asks(id, "Brass or steel?", { to: { kind: "Owner" } }));
    t.say("Nav/a", reply("@Owner, I need your answer today."), discussion);
    const all = strips(t, id);
    expect(all.map(({ why }) => why)).toEqual(["asks", "names"]);
    expect(all[1]?.says).not.toContain(without);
  });
});

describe("what needs no answer (B184)", () => {
  it("names who wrote it, also one from another project or with a name that misleads", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Owner/a", remark(id, "The hinge squeaks, @Owner."));
    expect(strips(t, id)[0]?.says).toBe("Owner (agent) wrote to you. You don't have to answer.");
  });
  it("says so of a remark, and of what became of their question", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Nav/a", remark(id, "The hinge squeaks, @Owner."));
    expect(strips(t, id)).toEqual([
      expect.objectContaining({
        turn: "New message",
        says: "Nav wrote to you. You don't have to answer.",
      }),
    ]);
  });
  it("puts what asks before what only has to be read, on every kind of issue", async () => {
    const t = await talk();
    const id = t.issue("Rear cover");
    t.say("Nav/a", remark(id, "The hinge squeaks, @Owner."));
    t.say("Nav/a", asks(id, "Brass or steel?", { to: { kind: "Owner" } }));
    expect(strips(t, id).map(({ why }) => why)).toEqual(["asks", "names"]);
    t.write(t.p, {
      type: "edit",
      id,
      fields: { kind: "Issue", title: "Rear cover", stage: "Done" },
    });
    expect(strips(t, id).map(({ why, turn }) => [why, turn])).toEqual([
      ["asks", "Your turn"],
      ["names", "New message"],
    ]);
  });
});
