import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { type Agent, type Cloud, cloud, good } from "./fixtures/cloud";
import { type Original, original } from "./fixtures/original";
import { parts } from "./fixtures/parts";

/**
 * No key closes what was done with it, whatever it said of that and how, also where the owner chose
 * its agent as the coordinator (B105, PH-22).
 */
const sends = {
  ...{ note: "It hangs.", evidence: "Commit abc1234", verification: "Shut it twice." },
  ...{ remaining: "Nothing.", candidate: "abc1234", release: true },
};
const did: Record<string, (lead: Agent, id: string) => Promise<unknown>> = {
  "after a note": async (lead, id) => {
    good(await lead.writes("claim", { id }));
    good(await lead.writes("progress", { id, note: "I hung it." }));
    return lead.writes("release", { id });
  },
  "after a note on a step of it": async (lead, id) => {
    good(await lead.writes("claim", { id }));
    const { id: step } = good(await lead.writes("task", { parent: id, title: "Hinges" }));
    good(await lead.writes("release", { id }));
    good(await lead.writes("claim", { id: step }));
    good(await lead.writes("progress", { id: step, note: "Both are on." }));
    return lead.writes("release", { id: step });
  },
  "after a handoff": async (lead, id) => {
    good(await lead.writes("claim", { id }));
    const to = { recipient: "Builder", kind: "Agent" };
    return lead.writes("handoff", { id, note: "It hangs, send it in.", ...to });
  },
  "after a release with a note": async (lead, id) => {
    good(await lead.writes("claim", { id }));
    return lead.writes("release", { id, note: "It hangs, somebody send it in." });
  },
  "after a claim with a note": async (lead, id) => {
    good(await lead.writes("claim", { id, note: "I hung it already, only the lock is left." }));
    return lead.writes("release", { id });
  },
  "after a release that waits for something": async (lead, id) => {
    good(await lead.writes("claim", { id }));
    return lead.writes("release", { id, wait: { for: "the glue, it hangs" } });
  },
  "after a release with a note on a step of it": async (lead, id) => {
    good(await lead.writes("claim", { id }));
    const { id: step } = good(await lead.writes("task", { parent: id, title: "Hinges" }));
    good(await lead.writes("release", { id }));
    good(await lead.writes("claim", { id: step }));
    return lead.writes("release", { id: step, note: "Both are on." });
  },
};

describe.each(parts)("a coordinator with a key, over %s", (_, make) => {
  let from: Original;
  let server: Cloud;
  beforeEach(async () => {
    from = await original();
    server = await cloud(make);
  });
  afterEach(() => {
    from.close();
    expect(server.failures).toEqual([]);
  });
  for (const level of ["delegated", "checkpoints"] as const)
    for (const coordinator of ["Lead", undefined])
      for (const [how, does] of Object.entries(did))
        test(`${coordinator ? "that the owner chose" : "that nobody chose"} closes nothing at ${level} ${how}`, async () => {
          const chosen = coordinator ? { coordinator } : {};
          from.work({ type: "level", level, ...chosen });
          const id = from.issue("Hang the door", { stage: "To do" });
          await server.copies(from);
          const of = (name: string, level: "work" | "coordinate") =>
            server.agent({ name, level, projects: [from.id] });
          const [lead, builder] = [await of("Lead", "coordinate"), await of("Builder", "work")];
          good((await does(lead, id)) as never);
          good(await builder.writes("claim", { id }));
          good(await builder.writes("review", { id, ...sends }));
          for (const session of [lead, lead.in("fresh")]) {
            const said = await session.writes("desktop", { type: "close", id, note: "Fine." });
            expect(said).toMatchObject({ ok: false, reason: "forbidden" });
            // Its queue either leaves it out or says that it's the agent's.
            const { items } = await session("queue");
            for (const row of items)
              if (row.id === id) expect(row.review).toMatchObject({ own: true });
          }
          // It isn't left with nobody: it waits for another agent that may close it, or the owner.
          const other = await of("Second lead", "coordinate");
          const [open] = (await other("requests")).requests;
          const closes = level === "delegated" && !coordinator;
          expect(open).toMatchObject({ kind: closes ? "review" : "verify", status: "open" });
          const close = { type: "close", id, request: open.request ?? open.id, note: "Fine." };
          expect(await lead.writes("desktop", close)).toMatchObject({ ok: false });
          if (closes) good(await other.writes("desktop", close));
        });

  /** A project with Lead as the coordinator that the owner chose, and the agents of it. */
  async function led(more: object = {}) {
    from.work({ type: "level", level: "delegated", coordinator: "Lead" });
    const id = from.issue("Hang the door", { stage: "To do", ...more });
    await server.copies(from);
    const of = (name: string, level: "work" | "coordinate") =>
      server.agent({ name, level, projects: [from.id] });
    const [lead, builder] = [await of("Lead", "coordinate"), await of("Builder", "work")];
    const second = await of("Second", "coordinate");
    // Hub goes by who it has heard from.
    for (const one of [lead, second]) await one("queue");
    return { id, lead, builder, second };
  }
  /** Closes some work with the review that is open on it, or as it is when there is none. */
  async function closes(agent: Agent, id: string) {
    const row = (await agent("queue")).items.find((one: { id: string }) => one.id === id);
    const request = row?.review?.request ? { request: row.review.request } : {};
    return agent.writes("desktop", { type: "close", id, ...request, note: "Fine." });
  }
  /** The owner's write, straight on the server. It gives the ID of what it creates. */
  const owner = (action: object) => {
    const project = server.project(from.id);
    const requestId = crypto.randomUUID();
    const at = { projectId: from.id, expectedRevision: project.look()?.revision, requestId };
    expect(project.change({ ...at, action })).toMatchObject({ ok: true });
    // What it creates has the ID of the request.
    return requestId;
  };

  test("whoever is only given work by name can review it, and so can the coordinator", async () => {
    const reviewer = { kind: "Agent", name: "Second" };
    const { id, lead, builder, second } = await led({ reviewer });
    good(await builder.writes("claim", { id }));
    good(await builder.writes("review", { id, ...sends, release: false }));
    const to = { recipient: "Second", kind: "Agent" };
    good(await builder.writes("handoff", { id, note: "Yours to look at.", ...to }));
    const [row] = (await second("queue")).items;
    expect(row).toMatchObject({ id, review: { request: expect.any(String) } });
    const passes = { type: "answer", id, request: row.review.request, outcome: "approved" };
    good(await second.writes("desktop", { ...passes, note: "It shuts." }));
    good(await closes(lead, id));
  });

  test("a claim without a word isn't doing the work, once another agent has done it", async () => {
    const { id, lead, builder } = await led();
    good(await lead.writes("claim", { id }));
    good(await lead.writes("release", { id }));
    expect((await lead("inspect", { id })).levelSays).toContain("Once another agent sends this");
    good(await builder.writes("claim", { id }));
    good(await builder.writes("review", { id, ...sends }));
    good(await closes(lead, id));
    // It is a new round once the owner puts it back, also for whoever sent it in before.
    owner({ type: "edit", id, fields: { kind: "Issue", title: "Hang the door", stage: "To do" } });
    good(await lead.writes("claim", { id }));
    good(await lead.writes("review", { id, ...sends }));
    expect(await closes(lead, id)).toMatchObject({ ok: false, reason: "forbidden" });
    owner({ type: "edit", id, fields: { kind: "Issue", title: "Hang the door", stage: "To do" } });
    good(await builder.writes("claim", { id }));
    good(await builder.writes("review", { id, ...sends }));
    good(await closes(lead, id));
  });

  test("everyone reads that the owner closes what the coordinator did some of", async () => {
    const { id, lead, builder } = await led();
    const read = async () => {
      const { levelSays, whoChecks } = await builder("inspect", { id });
      return { levelSays, whoChecks };
    };
    expect((await read()).levelSays).toContain("Lead reviews and closes it");
    good(await lead.writes("claim", { id }));
    good(await lead.writes("release", { id, note: "The hinges are on." }));
    const { levelSays, whoChecks } = await read();
    expect(levelSays).toContain("did some of this one, so it goes to the owner");
    expect(whoChecks).toContain("to the owner, because Lead coordinates here");
    good(await builder.writes("claim", { id }));
    good(await builder.writes("review", { id, ...sends }));
    expect((await read()).levelSays).toBe(
      "This is in review, and only the owner closes it, so go on with something else.",
    );
  });

  test("the same for an epic, which the coordinator closes when it only handed it out", async () => {
    from.work({ type: "level", level: "delegated", coordinator: "Lead" });
    const [noted, given] = ["Doors", "Windows"].map((title) =>
      String(
        from
          .work({ type: "create", fields: { kind: "Epic", title, lane: "Now" } })
          .history.map(({ work }) => (work && "item" in work ? work.item.id : ""))
          .at(-1),
      ),
    ) as [string, string];
    for (const parent of [noted, given]) from.issue("One of it", { parent, stage: "To do" });
    await server.copies(from);
    const lead = await server.agent({ name: "Lead", level: "coordinate", projects: [from.id] });
    const builder = await server.agent({ name: "Builder", level: "work", projects: [from.id] });
    await lead("queue");
    good(await lead.writes("claim", { id: noted }));
    good(await lead.writes("release", { id: noted, note: "I hung two of them." }));
    good(await builder.writes("claim", { id: given }));
    const to = { recipient: "Lead", kind: "Agent" };
    good(await builder.writes("handoff", { id: given, note: "All in.", ...to }));
    const checks = async (id: string) => (await builder("inspect", { id })).whoChecks;
    expect(await checks(noted)).toContain("to the owner, because Lead coordinates here");
    expect(await checks(given)).toContain("to Lead, who coordinates here, to review as a whole");
    for (const { id } of (await builder("list", { stage: "To do" })).items) {
      if (id === noted || id === given) continue;
      good(await builder.writes("claim", { id }));
      good(await builder.writes("review", { id, ...sends }));
      good(await closes(lead, id));
    }
    expect(await closes(lead, noted)).toMatchObject({ ok: false, reason: "forbidden" });
    good(await closes(lead, given));
    // Once the owner has closed it and starts it anew, what Lead wrote before counts no longer.
    const doors = { kind: "Epic", title: "Doors", lane: "Now" };
    owner({ type: "edit", id: noted, fields: { ...doors, stage: "Done" } });
    owner({ type: "edit", id: noted, fields: { ...doors, stage: "To do" } });
    const more = owner({
      type: "create",
      fields: { kind: "Issue", title: "One more", parent: noted, stage: "To do" },
    });
    good(await builder.writes("claim", { id: more }));
    good(await builder.writes("review", { id: more, ...sends }));
    good(await closes(lead, more));
    good(await closes(lead, noted));
  });

  for (const how of ["noted", "finished"])
    test(`a part of it that the owner made counts too, also when it was only ${how}`, async () => {
      const { id, lead, builder, second } = await led();
      const hinges = { kind: "Subtask", title: "Hinges", parent: id, stage: "To do" };
      const part = owner({ type: "create", fields: hinges });
      good(await lead.writes("claim", { id: part }));
      if (how === "noted") {
        good(await lead.writes("progress", { id: part, note: "Both are on." }));
        good(await lead.writes("release", { id: part }));
        good(await builder.writes("claim", { id: part }));
        good(await builder.writes("review", { id: part, ...sends }));
      } else good(await lead.writes("review", { id: part, ...sends }));
      expect(await closes(lead, part)).toMatchObject({ ok: false, reason: "forbidden" });
      owner({ type: "edit", id: part, fields: { ...hinges, stage: "Done" } });
      good(await builder.writes("claim", { id }));
      good(await builder.writes("review", { id, ...sends }));
      for (const agent of [lead, second])
        expect(await closes(agent, id)).toMatchObject({ ok: false, reason: "forbidden" });
      expect((await builder("inspect", { id })).levelSays).toContain("only the owner closes it");
    });

  test("a part that was moved into newer work after it was done counts there", async () => {
    const { id, lead, builder } = await led();
    const hinges = { kind: "Subtask", title: "Hinges", parent: id, stage: "To do" };
    const part = owner({ type: "create", fields: hinges });
    good(await lead.writes("claim", { id: part }));
    good(await lead.writes("review", { id: part, ...sends }));
    const newer = owner({ type: "create", fields: { kind: "Issue", title: "All of it" } });
    owner({ type: "edit", id: part, fields: { ...hinges, parent: newer, stage: "Done" } });
    good(await builder.writes("claim", { id: newer }));
    good(await builder.writes("review", { id: newer, ...sends }));
    expect(await closes(lead, newer)).toMatchObject({ ok: false, reason: "forbidden" });
  });

  test("work that was only moved to Review by hand is the owner's when the coordinator began it", async () => {
    const { id, lead, builder, second } = await led();
    good(await lead.writes("claim", { id }));
    good(await lead.writes("release", { id }));
    const fields = { kind: "Issue", title: "Hang the door", stage: "Review" };
    good(await second.writes("desktop", { type: "edit", id, fields }));
    expect(await closes(lead, id)).toMatchObject({ ok: false, reason: "forbidden" });
    expect((await lead("queue")).items.map((one: { id: string }) => one.id)).not.toContain(id);
    expect((await builder("inspect", { id })).levelSays).toContain("only the owner closes it");
    // Once somebody says what was done, it's the coordinator's to look at.
    good(await builder.writes("claim", { id }));
    good(await builder.writes("review", { id, ...sends }));
    good(await closes(lead, id));
  });
});
