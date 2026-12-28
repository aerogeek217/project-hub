import { expect, test } from "vitest";
import { agentName, Sessions, workFailure } from "../apps/desktop/agents";
import { type Change, type Project, project } from "../packages/contracts";
import { release, toolsLevel } from "../packages/contracts/clients";
import { requestLimits, textLimits } from "../packages/contracts/requests";
import {
  proposalLimits,
  requirementLimits,
  requirementText,
} from "../packages/contracts/requirements";
import { type WorkInput, workCommand } from "../packages/contracts/work";
import { dispatch, type Owner, refusalWords } from "../packages/core/clients";
import { fieldsOf } from "../packages/core/control";
import { agentGuide } from "../packages/core/guide";
import { requirements } from "../packages/core/requirements";
import { inspectText } from "../packages/core/requirementTools";
import { issueStandard } from "../packages/core/standard";
import { applyWork } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { noDefault } from "./fixtures/levels";
import { catalog, fixture, issue, now, owner, texts } from "./fixtures/requirements";
import { allThere } from "./fixtures/saved";

/* The agents' tools for requirements, on synthetic projects in memory only (B62). */
type Row = Record<string, unknown>;
type Reply = Row & {
  ok: boolean;
  reason?: string;
  why?: string;
  key?: string;
  items?: (Row & { key: string })[];
  requirements?: (Row & { key: string })[];
  requirement?: Row;
  request?: Row & { id: string };
  result?: Row;
};
type Grant = { client: string; projectId: string; write: boolean; name: string; full?: boolean };

/** A project in a catalog, and the tools as an agent with write access to it uses them. */
async function tools() {
  const c = await catalog();
  const grant = (more: Partial<Grant> = {}): Grant => ({
    client: "g/one",
    projectId: c.id,
    write: true,
    name: "Builder",
    ...more,
  });
  const send = (
    operation: string,
    payload: object = {},
    g = grant(),
    requestId: string = crypto.randomUUID(),
  ) => dispatch(c.store, g, { schemaVersion: 1, requestId, operation, payload }) as Reply;
  const write = (operation: string, payload: object, g = grant(), requestId?: string) =>
    send(operation, { expectedRevision: c.get().revision, ...payload }, g, requestId);
  /** An issue of the owner's, linked to what it serves. */
  const work = (title: string, ...cites: string[]) =>
    c.act(issue(title, {}, cites.length ? { cites } : {}));
  const report = {
    note: "Built",
    evidence: "abc123",
    verification: "Tests pass",
    remaining: "None",
  };
  return { ...c, grant, send, write, work, report };
}
const readOnly = { write: false, client: "r/one", name: "Reader" };
const why = (reply: Reply) => reply.why ?? "";
const x = (n: number) => "x".repeat(n);

test("a project with no requirements answers every tool (B62)", async () => {
  const c = await tools();
  try {
    c.work("Filter sweep");
    expect(c.send("requirements")).toMatchObject({
      ok: true,
      revision: 2,
      title: "Pocket Synth",
      total: 0,
      requirements: [],
      next: null,
    });
    expect(c.send("requirements", { id: "PS-R1" })).toMatchObject({ reason: "unavailable" });
    // Nothing about requirements anywhere else.
    for (const reply of [c.send("list"), c.send("queue"), c.send("inspect", { id: "PS-1" })])
      expect(JSON.stringify(reply)).not.toContain("equirement");
    expect(c.write("propose", { of: "PS-R1", title: "New", why: "Asked" })).toMatchObject({
      reason: "unavailable",
    });
    expect(c.get().revision).toBe(2);
  } finally {
    c.store.close();
  }
});

test("an agent proposes a requirement, once, and the owner's text is what counts (B62)", async () => {
  const c = await tools();
  try {
    c.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    const id = crypto.randomUUID();
    const proposal = {
      expectedRevision: 2,
      title: "Presets survive a restart",
      statement: "Turning it off keeps the sound.",
      criteria: texts("The last preset loads", "No click"),
      capability: "PS-1",
      why: "The owner asked for it in PS-1",
    };
    const made = c.send("propose", proposal, c.grant(), id);
    expect(made).toEqual({
      ok: true,
      requestId: id,
      key: "PS-R1",
      revision: 3,
      status: "proposed",
      waitsFor: "owner",
    });
    // A retry writes once, also at a newer revision.
    c.work("Meanwhile");
    expect(c.send("propose", proposal, c.grant(), id)).toEqual(made);
    expect(c.send("propose", { ...proposal, expectedRevision: 4 }, c.grant(), id)).toEqual(made);
    expect(c.get().revision).toBe(4);
    expect(
      c.send("propose", { ...proposal, title: "Something else" }, c.grant(), id),
    ).toMatchObject({ reason: "conflict", cause: "replayed" });

    expect(c.send("requirements", { id: "PS-R1" }).requirement).toMatchObject({
      key: "PS-R1",
      status: "proposed",
      for: "user",
      capability: { key: "PS-1", title: "Sound" },
      proposal: { by: "Builder", why: proposal.why },
    });
    c.settle(id, "accept");
    // A change: criteria that stay go by number, and only rewritten ones carry text.
    const change = c.write("propose", {
      of: "ps-r1",
      criteria: [
        { n: 2 },
        { n: 1, text: "The last preset loads within a second" },
        { text: "No hum" },
      ],
      why: "A slow start reads as broken",
    });
    expect(change).toMatchObject({
      ok: true,
      key: "PS-R1",
      status: "accepted",
      changeProposed: true,
      waitsFor: "owner",
    });
    expect(change).not.toHaveProperty("removes");
    // Nothing has changed until the owner accepts it.
    const shown = c.send("requirements", { id: "PS-R1" }).requirement;
    expect(shown).toMatchObject({
      changeProposed: true,
      criteria: [
        { n: 1, text: "The last preset loads" },
        { n: 2, text: "No click" },
      ],
    });
    expect(shown?.proposal).toMatchObject({
      by: "Builder",
      why: "A slow start reads as broken",
      changes: {
        criteria: [
          { n: 1, now: "The last preset loads", proposed: "The last preset loads within a second" },
          { proposed: "No hum" },
        ],
      },
    });
    expect(c.write("propose", { of: "PS-R1", title: "Another", why: "x" })).toMatchObject({
      reason: "limited",
      why: "A change to PS-R1 already waits for the owner.",
    });
  } finally {
    c.store.close();
  }
});

test("a proposed change is shown against the text as it is now (B62)", async () => {
  const c = await tools();
  try {
    const sound = c.act({ type: "create", fields: { kind: "Epic", title: "Sound" } });
    c.act({ type: "create", fields: { kind: "Epic", title: "Case" } });
    const id = c.need("Presets", {
      statement: "Kept",
      criteria: texts("Loads", "No click", "No hum"),
      capability: sound,
      ref: "H33",
    });
    const reply = c.write("propose", {
      of: "h33",
      title: "Presets last",
      statement: null,
      criteria: [{ n: 1 }, { n: 3, text: "No hum at all" }],
      for: "technical",
      capability: "PS-2",
      why: "Clearer",
    });
    // Leaving a number out proposes to remove it, and the reply says so.
    expect(reply).toMatchObject({ ok: true, key: "H33", removes: [2] });
    const read = () => c.send("requirements", { id: "H33" }).requirement as Row;
    expect(read()).toMatchObject({ key: "H33", hubKey: "PS-R1", title: "Presets" });
    expect((read().proposal as Row).changes).toEqual({
      title: { now: "Presets", proposed: "Presets last" },
      statement: { now: "Kept", proposed: null },
      criteria: [
        { n: 2, now: "No click", proposed: null },
        { n: 3, now: "No hum", proposed: "No hum at all" },
      ],
      for: { now: "user", proposed: "technical" },
      capability: { now: "PS-1", proposed: "PS-2" },
    });
    // The owner rewords what the agent would change, and takes a part of it over.
    c.change(id, {
      title: "Presets last",
      criteria: [{ n: 1 }, { n: 2 }, { n: 3, text: "No buzz" }],
    });
    expect((read().proposal as Row).changes).toMatchObject({
      criteria: [
        { n: 2, now: "No click", proposed: null },
        { n: 3, now: "No buzz", proposed: "No hum at all" },
      ],
    });
    expect((read().proposal as Row).changes).not.toHaveProperty("title");
    // What an accept writes is what was shown.
    c.settle(id, "accept");
    expect(c.record(id)).toMatchObject({
      title: "Presets last",
      criteria: [
        { n: 1, text: "Loads" },
        { n: 3, text: "No hum at all" },
      ],
      for: "technical",
    });
    expect(read()).not.toHaveProperty("proposal");
  } finally {
    c.store.close();
  }
});

test("a proposal at every limit is taken, and one past it hears which limit and the number (B62)", async () => {
  const c = await tools();
  try {
    const eight = Array.from({ length: proposalLimits.criteria }, () => ({
      text: x(proposalLimits.criterion),
    }));
    const full = {
      title: x(requirementText.title),
      statement: x(proposalLimits.statement),
      criteria: eight,
      why: x(requirementText.why),
    };
    expect(c.write("propose", full)).toMatchObject({ ok: true, key: "PS-R1" });
    const id = [...requirements(c.get()).keys()][0] as string;
    c.settle(id, "accept");
    const more = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `More ${i}` }));
    c.change(id, { criteria: [...eight.map((_, i) => ({ n: i + 1 })), ...more(12)] });
    const all = Array.from({ length: requirementLimits.criteria }, (_, i) => ({ n: i + 1 }));

    const revision = c.get().revision;
    for (const [payload, words] of [
      [{ ...full, title: x(161) }, ["title", "160", "161"]],
      [{ ...full, title: "Two\nlines" }, ["A title is one line that shows something."]],
      [{ ...full, title: " " }, ["A title is one line that shows something."]],
      [{ ...full, title: undefined }, ["needs a title"]],
      [{ ...full, statement: x(1001) }, ["statement", "1,000", "1,001"]],
      [{ ...full, statement: "\u2800" }, ["has to show something"]],
      [{ ...full, why: x(1001) }, ["why", "1,000", "1,001"]],
      [{ ...full, why: " " }, ["has to show something"]],
      [{ ...full, why: "Read \u202Ethis" }, ["hidden characters"]],
      [{ ...full, criteria: [...eight, { text: "Ninth" }] }, ["8 criteria", "9"]],
      [{ ...full, criteria: [{ text: "Fine" }, { text: x(201) }] }, ["200", "number 2", "201"]],
      [{ ...full, criteria: [{ text: "" }] }, ["has to show something"]],
      [{ ...full, criteria: [{}] }, ["text", "number"]],
      [{ of: "PS-R1", criteria: [...all, { text: "One more" }], why: "x" }, ["20 criteria", "21"]],
      [{ of: "PS-R1", criteria: [{ n: 1 }, { n: 1 }], why: "x" }, ["Criterion 1", "twice"]],
      [{ of: "PS-R1", criteria: [{ n: 21 }], why: "x" }, ["PS-R1 has no criterion 21."]],
      [{ of: "PS-R1", why: "x" }, ["changes nothing about PS-R1"]],
      [{ of: "PS-R1", criteria: "all of them", why: "x" }, [refusalWords.proposal]],
      [{ title: "New" }, [refusalWords.proposal]],
      [{ title: "New", why: "x", state: "accepted" }, [refusalWords.proposal]],
    ] as [object, string[]][]) {
      const reply = c.write("propose", payload);
      expect(reply, words.join()).toMatchObject({ ok: false });
      expect(["invalid", "limited"]).toContain(reply.reason);
      for (const word of words) expect(why(reply)).toContain(word);
      expect(why(reply).length).toBeLessThan(300);
    }
    expect(c.get().revision).toBe(revision);
    // Text it leaves alone doesn't count: 19 stay by number and one is rewritten.
    const one = all.map((k) => (k.n === 20 ? { ...k, text: x(proposalLimits.criterion) } : k));
    expect(c.write("propose", { of: "PS-R1", criteria: one, why: "x" })).toMatchObject({
      ok: true,
    });
  } finally {
    c.store.close();
  }
});

test("requirements are named by key or own ID within the project, and anything else isn't found (B62)", async () => {
  const c = await tools();
  try {
    const other = c.store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Secret", key: "SE" },
    });
    c.store.work(
      {
        projectId: other.id,
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        action: { type: "requirement", fields: { title: "Hidden", ref: "X9" } },
      },
      owner.client,
    );
    const theirs = [...requirements(c.store.get(other.id) as Project).keys()][0] as string;
    c.need("Presets", { ref: "H33", criteria: texts("Loads") });
    const said = (name: string) => {
      const { requestId: _id, ...reply } = c.send("requirements", { id: name });
      return JSON.stringify(reply).replaceAll(name, "?");
    };
    for (const name of ["PS-R1", "ps-r1", "H33", "h33", " H33 "])
      expect(said(name)).toContain("Loads");
    // Never given, another project's, and nobody's: one answer.
    const missing = said("PS-R9");
    for (const name of ["SE-R1", "X9", theirs, "XX-R1", "H34", "PS-1", "nonsense"])
      expect(said(name)).toBe(missing);
    expect(missing).toContain('"reason":"unavailable"');
    expect(missing).toContain("No requirement in this project goes by");
    // In every tool that takes one, and nothing is written.
    const id = c.work("Filter");
    c.write("claim", { id });
    const before = c.get().revision;
    for (const name of ["SE-R1", "X9", theirs, "PS-R9"]) {
      const filed = { title: "Bug", scope: "x", acceptance: "x", dependencies: [] };
      for (const reply of [
        c.write("propose", { of: name, title: "Mine now", why: "x" }),
        c.write("issue", { ...filed, requirements: ["H33", name] }),
        c.write("review", {
          id,
          ...c.report,
          criteria: [{ requirement: name, criterion: 1, met: "yes" }],
        }),
      ])
        expect(reply).toMatchObject({
          ok: false,
          reason: "unavailable",
          why: expect.stringContaining(name),
        });
    }
    expect(c.get().revision).toBe(before);
    // A long or odd name comes back short.
    expect(why(c.send("requirements", { id: x(5000) })).length).toBeLessThan(200);
  } finally {
    c.store.close();
  }
});

test("a finding names the requirements it serves, and they count once the owner takes it (B62)", async () => {
  const c = await tools();
  try {
    const need = c.need("Presets", { ref: "H33" });
    c.need("No hum");
    const filed = {
      title: "Preset 5 is lost",
      scope: "Boot",
      acceptance: "It loads",
      dependencies: [],
    };
    const id = crypto.randomUUID();
    // The same one by two names is one link.
    const payload = { expectedRevision: 3, ...filed, requirements: ["H33", "PS-R1", "PS-R2"] };
    const reply = c.send("issue", payload, c.grant(), id);
    expect(reply).toMatchObject({
      ok: true,
      suggestion: "open",
      requirements: ["H33", "PS-R2"],
    });
    expect(c.send("issue", payload, c.grant(), id)).toEqual(reply);
    expect(c.get().revision).toBe(4);
    expect(c.view(need)).toMatchObject({ work: [], others: [id], byAgent: [id] });
    c.act({ type: "accept", id });
    expect(c.view(need)).toMatchObject({ work: [id], byAgent: [] });
    // One that names none says nothing of them.
    expect(c.write("issue", filed)).not.toHaveProperty("requirements");
    expect(c.write("issue", { ...filed, requirements: [] })).toMatchObject({ ok: true });

    // Eight at most, and the reply says so.
    const names = Array.from({ length: 9 }, (_, i) => {
      c.need(`Number ${i}`);
      return `PS-R${i + 3}`;
    });
    expect(c.write("issue", { ...filed, requirements: names })).toMatchObject({
      reason: "limited",
      why: "An agent can bring an item to at most 8 requirements.",
    });
    expect(c.write("issue", { ...filed, requirements: names.slice(1) })).toMatchObject({
      ok: true,
    });
    expect(c.write("issue", { ...filed, requirements: "H33" })).toMatchObject({
      reason: "invalid",
      why: refusalWords.requirementList,
    });
    c.set(need, "deferred");
    expect(c.write("issue", { ...filed, requirements: ["H33"] })).toMatchObject({
      reason: "invalid",
      why: "H33 is deferred, so nothing new can be linked to it.",
    });
  } finally {
    c.store.close();
  }
});

test("a review says of each criterion whether it's met, and the owner's review keeps it by key (B62)", async () => {
  const c = await tools();
  try {
    const need = c.need("Presets", { ref: "H33", criteria: texts("Loads", "No click") });
    const hum = c.need("No hum", { criteria: texts("Silent") });
    const id = c.work("Filter", need);
    c.write("claim", { id: "PS-1" });
    const criteria = [
      { requirement: "PS-R1", criterion: 1, met: "yes", evidence: x(textLimits.criterion) },
      { requirement: "H33", criterion: 2, met: "untested" },
      { requirement: "PS-R2", criterion: 1, met: "no", evidence: "It hums at 50 Hz" },
    ];
    const revision = c.get().revision;
    const review = (list: unknown, more: object = {}) =>
      c.write("review", { id: "PS-1", ...c.report, ...more, criteria: list });
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ requirement: "H33", criterion: i + 1, met: "yes" }));
    for (const [list, words] of [
      [many(81), [String(requestLimits.criteria), "81"]],
      [[{ ...criteria[0], evidence: x(501) }], ["criterion 1 of H33", "500", "501"]],
      [
        [criteria[1], { requirement: "ps-r1", criterion: 2, met: "yes" }],
        ["Criterion 2 of H33", "twice"],
      ],
      [[{ requirement: "H33", criterion: 3, met: "yes" }], ["H33 has no criterion 3."]],
      [[{ ...criteria[0], evidence: "\u202E" }], ["hidden characters"]],
      [[{ ...criteria[0], evidence: "" }], ["has to show something"]],
      [[{ requirement: "H33", criterion: 1, met: true }], [refusalWords.criteria]],
      [[{ requirement: "H33", criterion: "all", met: "yes" }], [refusalWords.criteria]],
      ["All met", [refusalWords.criteria]],
    ] as [unknown, string[]][]) {
      const reply = review(list);
      expect(reply, words.join()).toMatchObject({ ok: false, reason: "invalid" });
      for (const word of words) expect(why(reply)).toContain(word);
    }
    expect(c.get().revision).toBe(revision);

    const requestId = crypto.randomUUID();
    const payload = { expectedRevision: revision, id: "PS-1", ...c.report, criteria };
    const reply = c.send("review", payload, c.grant(), requestId);
    expect(reply).toMatchObject({
      ok: true,
      stage: "Review",
      request: { kind: "verify", for: "owner" },
      requirements: ["H33", "PS-R2"],
    });
    expect(reply).not.toHaveProperty("criteriaNote");
    expect(c.send("review", payload, c.grant(), requestId)).toEqual(reply);
    expect(c.get().revision).toBe(revision + 1);
    // Reporting on one it wasn't linked to linked it, and changed no status.
    expect(c.item(id).cites).toEqual([need, hum]);
    expect(c.status(hum)).toBe("delivered");

    const asked = c.send("requests", { id: requestId });
    expect(asked.request).toMatchObject({
      verify: {
        evidence: "abc123",
        criteria: [
          { requirement: "H33", criterion: 1, met: "yes", evidence: x(500) },
          { requirement: "H33", criterion: 2, met: "untested" },
          { requirement: "PS-R2", criterion: 1, met: "no", evidence: "It hums at 50 Hz" },
        ],
      },
    });
    for (const one of [need, hum]) expect(JSON.stringify(asked)).not.toContain(one);
    // Lists leave it out.
    for (const list of [c.send("requests"), c.send("inspect", { id })])
      expect(JSON.stringify(list)).not.toContain("50 Hz");
  } finally {
    c.store.close();
  }
});

test("a review that closes without a check says that nobody reads its criteria (B62)", async () => {
  const c = await tools();
  try {
    c.need("Presets", { criteria: texts("Loads") });
    c.work("Filter");
    c.write("claim", { id: "PS-1" });
    c.write("task", { parent: "PS-1", title: "A step" });
    const criteria = [{ requirement: "PS-R1", criterion: 1, met: "yes" }];
    const closed = c.write("review", { id: "PS-2", ...c.report, criteria });
    expect(closed).toMatchObject({
      ok: true,
      stage: "Done",
      criteriaNote: refusalWords.criteriaNowhere,
    });
    expect(closed).not.toHaveProperty("requirements");
    expect(c.item(closed.id as string)).not.toHaveProperty("cites");
    // Without criteria there is nothing to say.
    c.write("task", { parent: "PS-1", title: "Another" });
    expect(c.write("review", { id: "PS-3", ...c.report })).not.toHaveProperty("criteriaNote");
  } finally {
    c.store.close();
  }
});

test("desktop says so as well of a bug that closes on its own review (B62)", async () => {
  const c = await tools();
  const sessions = bridge(c.store);
  try {
    const need = c.need("Presets", { criteria: texts("Loads") });
    const id = c.work("Filter");
    c.write("claim", { id });
    const request = c.write("review", { id, ...c.report, release: true }).request?.id;
    const bug = crypto.randomUUID();
    const fail = { type: "return", id, request, note: "No", bug: { id: bug, title: "Hums" } };
    c.act(fail as WorkInput);
    const full = await sessions.open({ type: "session", name: "Coordinator" });
    const work = (action: object) =>
      call(full.secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.id,
          expectedRevision: c.get().revision,
          action,
        },
      });
    const verify = { criteria: [{ requirement: need, criterion: 1, met: "yes" }] };
    await work({ type: "claim", id: bug, worker: { kind: "Agent", name: "Coordinator" } });
    const closed = await work({ type: "review", id: bug, note: "Fixed", verify });
    expect(closed).toMatchObject({ ok: true, result: { item: { stage: "Done" } } });
    expect(closed.result).toMatchObject({ criteriaNote: refusalWords.criteriaNowhere });
    expect(c.item(bug)).not.toHaveProperty("cites");
    // One that opens a check keeps them, and has nothing to say.
    await work({ type: "claim", id, worker: { kind: "Agent", name: "Coordinator" } });
    const open = await work({ type: "review", id, note: "Ready", verify });
    expect(open.result).toMatchObject({ item: { requirements: ["PS-R1"] } });
    expect(open.result).not.toHaveProperty("criteriaNote");
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("list, queue and inspect show requirements by key, and inspect their criteria (B62)", async () => {
  const c = await tools();
  try {
    const need = c.need("Presets", {
      ref: "H33",
      statement: "Kept",
      criteria: texts("Loads", "No click"),
    });
    const id = c.work("Filter", need, c.need("No hum"));
    c.work("Unlinked");
    c.move(id, { assignee: { kind: "Agent", name: "Builder" } });
    const keys = ["H33", "PS-R2"];
    expect(c.send("list").items).toMatchObject([{ requirements: keys }, { key: "PS-2" }]);
    expect(c.send("list").items?.[1]).not.toHaveProperty("requirements");
    expect(c.send("queue").items).toMatchObject([{ key: "PS-1", requirements: keys }]);
    const read = (g = c.grant()) => c.send("inspect", { id }, g).requirements;
    expect(read()).toEqual([
      {
        key: "H33",
        title: "Presets",
        for: "user",
        status: "accepted",
        statement: "Kept",
        criteria: [
          { n: 1, text: "Loads" },
          { n: 2, text: "No click" },
        ],
      },
      { key: "PS-R2", title: "No hum", for: "user", status: "accepted", criteria: [] },
    ]);

    // Changed since the agent last claimed the work, and not before it has.
    c.change(need, { statement: "Kept for good" });
    expect(read()?.[0]).not.toHaveProperty("changed");
    c.write("claim", { id });
    expect(read()?.[0]).not.toHaveProperty("changed");
    c.change(need, { statement: "Kept always" }, { same: true });
    expect(read()?.[0]).toMatchObject({ statement: "Kept always" });
    expect(read()?.[0]).not.toHaveProperty("changed");
    c.change(need, { criteria: [{ n: 1, text: "Loads at once" }, { n: 2 }] });
    expect(read()).toMatchObject([{ key: "H33", changed: true }, { key: "PS-R2" }]);
    expect(read()?.[1]).not.toHaveProperty("changed");
    // A renewal isn't a claim: the agent may not have read it since.
    c.write("progress", { id, note: "Going on" });
    expect(read()?.[0]).toHaveProperty("changed", true);
    // Another agent's later claim says nothing of when this one took it.
    c.write("release", { id });
    const another = c.grant({ client: "h/one", name: "Second" });
    expect(read(another)?.[0]).toHaveProperty("changed", true);
    c.write("claim", { id }, another);
    expect(read(another)?.[0]).not.toHaveProperty("changed");
    expect(read()?.[0]).toHaveProperty("changed", true);
    // It counts from the last time this one took it, not the first.
    c.write("release", { id }, another);
    c.write("claim", { id });
    expect(read()?.[0]).not.toHaveProperty("changed");
  } finally {
    c.store.close();
  }
});

test("work that comes back from a failed check says which criteria weren't met, and why (B62)", async () => {
  const c = await tools();
  try {
    const need = c.need("Presets", { ref: "H33", criteria: texts("Loads", "No click", "No hum") });
    const bare = c.need("Feels solid");
    // Met all the same, by the check that sends the filter back.
    const quiet = c.need("Quiet");
    const id = c.work("Filter", need, bare, quiet);
    const fine = c.work("Knob", need);
    const claim = (one: string) => c.write("claim", { id: one });
    const send = (one: string) =>
      c.write("review", { id: one, ...c.report, release: true }).request?.id as string;
    claim(id);
    const first = send(id);
    claim(fine);
    const second = send(fine);
    const note = `It clicks. ${x(3000)}`;
    c.verify(
      [{ id: need, met: false, unmet: [2, 3] }, { id: bare, met: false }, { id: quiet }],
      [first, second],
      { note, back: [first], bug: { id: crypto.randomUUID(), title: "Still clicks" } },
    );
    const row = (g = c.grant()) => c.send("queue", {}, g).items?.find((r) => r.id === id);
    const back = {
      unmet: [{ requirement: "H33", criteria: [2, 3] }, { requirement: "PS-R2" }],
      note: expect.stringMatching(/^It clicks/),
      cut: true,
      length: note.length,
      bug: { title: "Still clicks" },
    };
    expect(row()?.returned).toMatchObject(back);
    const shown = row() as { returned?: { note?: string } } | undefined;
    expect(shown?.returned?.note?.length).toBeLessThanOrEqual(1500);
    // In `inspect` it is whole (B171).
    const { returned } = c.send("inspect", { id });
    expect(returned).toMatchObject({ unmet: back.unmet, note });
    for (const field of ["cut", "length"]) expect(returned).not.toHaveProperty(field);
    // The bug is work on the same requirement, and says the same of it.
    const bug = c.send("inspect", { id: "PS-3" }).requirements;
    expect(bug).toMatchObject([
      { key: "H33", lastCheck: { met: false, unmet: [2, 3] } },
      { key: "PS-R2", lastCheck: { met: false } },
    ]);
    // Another check, failed later on other work, adds nothing to this one.
    const later = c.need("Fits a pocket", { criteria: texts("Under a kilo") });
    const heavy = c.work("Case", later);
    claim(heavy);
    const third = send(heavy);
    c.verify([{ id: later, met: false, unmet: [1] }], [third], { note: "Heavy", back: [third] });
    expect(row()?.returned).toMatchObject(back);
    expect(c.send("inspect", { id: heavy }).returned).toMatchObject({
      unmet: [{ requirement: "PS-R4", criteria: [1] }],
      note: "Heavy",
    });
    // The project's list, which any grant reads, has none of the owner's words.
    const reader = c.grant(readOnly);
    expect(JSON.stringify(c.send("list", {}, reader))).not.toContain("It clicks");
    expect(JSON.stringify(c.send("queue", {}, { ...reader, name: "Builder" }))).not.toContain(
      "It clicks",
    );
    // Once it is claimed the row goes, and the requirement still says what was unmet.
    claim(id);
    expect(row()).toBeUndefined();
    expect(c.send("inspect", { id })).not.toHaveProperty("returned");
    expect(c.send("inspect", { id })).toMatchObject({ toCorrect: { unmet: back.unmet, note } });
    expect(c.send("inspect", { id }).requirements?.[0]).toMatchObject({
      lastCheck: { met: false, unmet: [2, 3] },
    });
    const full = c.send("requirements", { id: "H33" }).requirement;
    expect(full).toMatchObject({ lastCheck: { met: false, unmet: [2, 3], note } });
    // The owner's note goes to whoever may read the text, and only them.
    expect(JSON.stringify(c.send("requirements", {}, reader))).not.toContain("It clicks");
    // What the owner has taken out is no longer asked for, and the rest still is. They say it
    // is the same requirement, so the check stands.

    c.change(need, { criteria: [{ n: 1 }, { n: 3 }] }, { same: true });
    expect(c.send("requirements", { id: "H33" }).requirement).toMatchObject({
      lastCheck: { met: false, unmet: [3], note },
    });
    // New text has not been checked.
    c.change(need, { criteria: [{ n: 1 }] });
    expect(c.send("requirements", { id: "H33" }).requirement).not.toHaveProperty("lastCheck");
    expect(c.send("inspect", { id }).requirements?.[0]).not.toHaveProperty("lastCheck");
  } finally {
    c.store.close();
  }
});

test("work that comes back is asked for no criterion the owner has taken out since (B62)", async () => {
  const c = await tools();
  try {
    const need = c.need("Presets", { criteria: texts("Loads", "No click", "No hum") });
    const id = c.work("Filter", need);
    c.write("claim", { id });
    const request = c.write("review", { id, ...c.report, release: true }).request?.id as string;
    c.verify([{ id: need, met: false, unmet: [2, 3] }], [request], { note: "No", back: [request] });
    const returned = () => c.send("queue").items?.[0]?.returned;
    const back = { requirement: "PS-R1", criteria: [2, 3] };
    expect(returned()).toMatchObject({ unmet: [back], note: "No" });
    c.change(need, { criteria: [{ n: 1 }, { n: 3 }] }, { same: true });
    expect(returned()).toMatchObject({ unmet: [{ ...back, criteria: [3] }], note: "No" });
    // With none of them left it goes back like any other work.
    c.change(need, { criteria: [{ n: 1 }] }, { same: true });
    expect(returned()).toMatchObject({ session: "one" });
    for (const field of ["unmet", "note"]) expect(returned()).not.toHaveProperty(field);
  } finally {
    c.store.close();
  }
});

test("a piece the owner fails on its own, as before, names no criteria (B62)", async () => {
  const c = await tools();
  try {
    const id = c.work("Filter", c.need("Presets", { criteria: texts("Loads") }));
    c.write("claim", { id });
    const request = c.write("review", { id, ...c.report, release: true }).request?.id;
    c.act({ type: "return", id, note: "Not this", request } as WorkInput);
    const returned = c.send("queue").items?.[0]?.returned;
    expect(returned).toMatchObject({ session: "one" });
    for (const field of ["unmet", "note"]) expect(returned).not.toHaveProperty(field);
  } finally {
    c.store.close();
  }
});

test("one requirement in full gives its work, its last check and what was reopened (B62)", async () => {
  const c = await tools();
  try {
    const need = c.need("Presets", { criteria: texts("Loads") });
    const id = c.work("Filter", need);
    c.write("issue", {
      title: "Preset 5 is lost",
      scope: "x",
      acceptance: "x",
      dependencies: [],
      requirements: ["PS-R1"],
    });
    c.write("claim", { id });
    const request = c.write("review", { id, ...c.report, release: true }).request?.id as string;
    c.verify([need], [request], { note: "Works" });
    const read = () => c.send("requirements", { id: "PS-R1" }).requirement as Row;
    expect(read()).toMatchObject({
      status: "verified",
      done: 1,
      of: 1,
      work: [
        { key: "PS-1", title: "Filter", stage: "Done" },
        // A finding the owner hasn't taken is linked and doesn't count.
        { key: "PS-2", title: "Preset 5 is lost", stage: "To do", counts: false },
      ],
      lastCheck: { met: true, note: "Works" },
    });
    expect((read().work as Row[])[0]).not.toHaveProperty("counts");
    expect(read()).not.toHaveProperty("reopened");
    c.move(id, { stage: "Doing" });
    expect(read()).toMatchObject({
      status: "inWork",
      lastCheck: { met: true },
      reopened: ["PS-1"],
    });
    // Never an ID the agent can't use, and never a grant.
    expect(JSON.stringify(read())).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}|g\/one/);
  } finally {
    c.store.close();
  }
});

test("a project full of requirements pages, 25 at a time, and stays small (B62)", () => {
  // Written into the history at once: 500 writes one by one take long and say no more.
  const most = requirementLimits.perProject;
  const start = fixture();
  const { after } = start.history[0] as Project["history"][number];
  const entries = Array.from({ length: most }, (_, i) => ({
    before: after,
    after,
    actor: "Owner",
    at: now.toISOString(),
    revision: i + 2,
    work: {
      type: "requirement",
      act: "write",
      requirement: {
        id: crypto.randomUUID(),
        revision: i + 2,
        ref: `N${i + 1}x`,
        title: x(160),
        criteria: [{ n: 1, text: "Works" }],
        for: "technical",
        capability: null,
        state: i ? "accepted" : "deferred",
      },
    },
  }));
  let p = project.parse({
    ...start,
    revision: most + 1,
    history: [...start.history, ...entries],
  });
  const db: Owner = {
    get: () => p,
    notes: allThere,
    preferences: () => ({}),
    work: (input, client, agent) => {
      // By the real clock, as the catalog does: the tools ask it whether a claim still stands.
      p = applyWork(p, workCommand.parse(input), client, new Date(), agent, noDefault);
      return p;
    },
  };
  const grant = { client: "g/one", projectId: p.id, write: true, name: "Builder" };
  const send = (operation: string, payload: object = {}) =>
    dispatch(db, grant, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      operation,
      payload,
    }) as Reply;
  const seen: string[] = [];
  let offset: number | null = 0;
  let pages = 0;
  while (offset !== null) {
    const page: Reply = send("requirements", offset ? { offset } : {});
    expect(page).toMatchObject({ ok: true, total: most });
    expect(page.requirements?.length).toBeLessThanOrEqual(25);
    expect(JSON.stringify(page).length).toBeLessThan(12_000);
    seen.push(...(page.requirements ?? []).map((r) => r.key));
    offset = page.next as number | null;
    pages++;
  }
  expect(pages).toBe(20);
  expect(new Set(seen).size).toBe(most);
  // In the order written, those put aside last.
  expect([seen[0], seen[498], seen[499]]).toEqual(["N2x", "N500x", "N1x"]);
  expect(send("requirements", { offset: most })).toMatchObject({ requirements: [], next: null });
  expect(send("requirements", { id: "PS-R500" }).requirement).toMatchObject({ key: "N500x" });
  // The owner's places are taken but for one, and an agent proposes and files as ever.
  const at = () => ({ expectedRevision: p.revision });
  expect(send("propose", { ...at(), title: "One more", why: "x" })).toMatchObject({
    key: "PS-R501",
  });
  const filed = { ...at(), title: "Bug", scope: "x", acceptance: "x", dependencies: [] };
  const issued = send("issue", { ...filed, requirements: ["n500X"] });
  expect(issued).toMatchObject({ ok: true, requirements: ["N500x"] });
  const criteria = [{ requirement: "N7x", criterion: 1, met: "yes" }];
  p = applyWork(
    p,
    workCommand.parse({
      ...at(),
      projectId: p.id,
      requestId: crypto.randomUUID(),
      action: { type: "accept", id: issued.id },
    }),
    owner.client,
    now,
  );
  expect(send("claim", { ...at(), id: "PS-1" })).toMatchObject({ ok: true });
  const said = { note: "x", evidence: "x", verification: "x", remaining: "x", criteria };
  expect(send("review", { ...at(), id: "PS-1", ...said })).toMatchObject({
    ok: true,
    requirements: ["N500x", "N7x"],
  });
  expect(send("list").items).toMatchObject([{ requirements: ["N500x", "N7x"] }]);
});

test("replies stay small with the longest text there can be (B62)", async () => {
  const c = await tools();
  try {
    const long = Array.from({ length: requirementLimits.criteria }, () => ({
      text: x(requirementText.criterion),
    }));
    const ids = Array.from({ length: requirementLimits.cites }, (_, i) =>
      c.need(x(160), {
        ref: `N${i}`,
        statement: x(requirementText.statement),
        criteria: i ? long : texts("Short"),
      }),
    );
    // One with all of its text long is left out whole, however alone it stands: half a list of
    // criteria reads like all of them.
    const id = c.work("Everything", ...ids);
    const inspected = c.send("inspect", { id });
    expect(inspected.requirements).toHaveLength(16);
    expect(inspected.requirements?.[0]).toMatchObject({ key: "N0", criteria: [{ n: 1 }] });
    expect(inspected.requirements?.[0]).not.toHaveProperty("cut");
    for (const row of inspected.requirements?.slice(1) ?? []) {
      expect(row).toMatchObject({ cut: true, title: x(160) });
      for (const field of ["statement", "criteria"]) expect(row).not.toHaveProperty(field);
    }
    expect(JSON.stringify(inspected).length).toBeLessThan(inspectText + 8000);
    // Together they share the room, a statement counts, and a short one after still fits.
    const nine = (statement?: string) =>
      c.need("Nine thousand", {
        ...(statement ? { statement } : {}),
        criteria: long.slice(0, statement ? 5 : 9),
      });
    const some = c.work("Some", nine(), nine(x(4000)), nine(), c.need("Short"));
    const { requirements: shared } = c.send("inspect", { id: some });
    expect(shared?.map((row) => "cut" in row)).toEqual([false, true, true, false]);
    const tall = c.need("Tall", { statement: x(4000), criteria: long.slice(0, 13) });
    expect(c.send("inspect", { id: c.work("Alone", tall) }).requirements).toMatchObject([
      { cut: true },
    ]);
    // The whole of it, with a change that would replace all an agent may, has a limit too.
    const [, second] = ids as [string, string];
    c.write("propose", {
      of: "N1",
      title: "Shorter",
      statement: x(proposalLimits.statement),
      criteria: Array.from({ length: 8 }, (_, i) => ({ n: i + 1, text: x(200) })),
      why: x(requirementText.why),
    });
    for (let i = 0; i < 60; i++) c.work(x(160), second);
    const whole = c.send("requirements", { id: "N1" }).requirement as Row;
    expect(whole).toMatchObject({ done: 0, of: 61, moreWork: 11 });
    expect(whole.work).toHaveLength(50);
    expect(JSON.stringify(whole).length).toBeLessThan(75_000);

    // A report on as many criteria as a review takes, each with all the evidence it may have.
    const piece = c.work("Four of them", ...ids.slice(1, 5));
    c.write("claim", { id: piece });
    const criteria = Array.from({ length: requestLimits.criteria }, (_, i) => ({
      requirement: `N${1 + Math.floor(i / 20)}`,
      criterion: 1 + (i % 20),
      met: "yes",
      evidence: x(textLimits.criterion),
    }));
    const sent = c.write("review", { id: piece, ...c.report, criteria });
    expect(sent).toMatchObject({ ok: true, requirements: ["N1", "N2", "N3", "N4"] });
    const request = c.send("requests", { id: sent.request?.id }).request as { verify?: Row };
    expect(request.verify?.criteria).toHaveLength(requestLimits.criteria);
    expect(JSON.stringify(request).length).toBeLessThan(50_000);
    // What is read again and again has none of it.
    for (const reply of [c.send("list"), c.send("queue"), c.send("requests")])
      expect(JSON.stringify(reply).length).toBeLessThan(25_000);
  } finally {
    c.store.close();
  }
}, 30_000);

test("a grant that can only read gets the list, and neither the text nor a write (B62)", async () => {
  const c = await tools();
  try {
    c.need("Presets", { statement: "PRIVATE", criteria: texts("PRIVATE") });
    const reader = c.grant(readOnly);
    const list = c.send("requirements", {}, reader);
    expect(list.requirements).toEqual([
      {
        key: "PS-R1",
        title: "Presets",
        for: "user",
        status: "accepted",
        criteria: 1,
        done: 0,
        of: 0,
      },
    ]);
    expect(JSON.stringify(list)).not.toContain("PRIVATE");
    expect(c.send("requirements", { id: "PS-R1" }, reader)).toMatchObject({
      reason: "forbidden",
      why: refusalWords.readNeedsWrite,
    });
    // The same words for one that isn't there: the refusal says nothing of what is.
    expect(c.send("requirements", { id: "PS-R9" }, reader)).toMatchObject({ reason: "forbidden" });
    expect(c.write("propose", { title: "Mine", why: "x" }, reader)).toMatchObject({
      reason: "forbidden",
      why: refusalWords.readOnly,
    });
    expect(c.get().revision).toBe(2);
  } finally {
    c.store.close();
  }
});

/** Agents through Hub's channel, with a desktop `work` handler like the one in main.ts. */
function bridge(store: Awaited<ReturnType<typeof tools>>["store"]) {
  return new Sessions(store, async (ctx, method, input) => {
    if (method === "save") return { ok: true, project: store.save(input as Change) };
    if (method !== "work") throw Error("unexpected");
    const cmd = workCommand.safeParse(input);
    if (!cmd.success) return { ok: false, reason: "invalid" };
    try {
      const by = ctx.holder ?? ctx.client ?? "desktop-owner";
      return { ok: true, project: store.work(cmd.data, by, agentName(ctx)) };
    } catch (e) {
      return workFailure(e);
    }
  });
}
const current = { client: { version: release, tools: toolsLevel } };
const call = (secret: string, operation: string, payload: object, more: object = current) =>
  callOwner(secret, {
    schemaVersion: 1,
    requestId: crypto.randomUUID(),
    operation,
    payload,
    ...more,
  }) as Promise<Reply>;

test("scopes, a pause and a full session hold for requirements through the channel (B62)", async () => {
  const c = await tools();
  const sessions = bridge(c.store);
  try {
    const other = c.store.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title: "Other", key: "OT" },
    });
    c.need("Presets", { criteria: texts("Loads") });
    const scoped = await sessions.open({
      type: "grant",
      name: "Builder",
      projectId: c.id,
      write: true,
    });
    const elsewhere = await sessions.open({
      type: "grant",
      name: "Guest",
      projectId: other.id,
      write: true,
    });
    const full = await sessions.open({ type: "session", name: "Coordinator" });
    expect(await call(scoped.secret, "requirements", { id: "PS-R1" })).toMatchObject({ ok: true });
    expect(await call(elsewhere.secret, "requirements", { id: "PS-R1" })).toMatchObject({
      reason: "unavailable",
    });
    expect(await call(elsewhere.secret, "requirements", { projectId: c.id })).toMatchObject({
      reason: "forbidden",
    });
    // In a full session a key alone picks its project, as an item's does.
    expect(await call(full.secret, "requirements", { id: "PS-R1" })).toMatchObject({
      ok: true,
      requirement: { title: "Presets" },
    });
    expect(
      await call(full.secret, "requirements", { projectId: other.id, id: "PS-R1" }),
    ).toMatchObject({ reason: "unavailable" });
    const revision = c.get().revision;
    const change = {
      of: "PS-R1",
      title: "Presets last",
      why: "Clearer",
      expectedRevision: revision,
    };
    sessions.pause(true);
    expect(await call(scoped.secret, "requirements", {})).toMatchObject({ ok: true, total: 1 });
    expect(await call(scoped.secret, "propose", change)).toMatchObject({ reason: "paused" });
    expect(c.get().revision).toBe(revision);
    sessions.pause(false);
    expect(await call(full.secret, "propose", change)).toMatchObject({
      ok: true,
      changeProposed: true,
    });
    expect(c.get().history.at(-1)).toMatchObject({ actor: "Agent", agent: "Coordinator" });
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("through desktop an agent proposes and links, and no more (B62)", async () => {
  const c = await tools();
  const sessions = bridge(c.store);
  try {
    const need = c.need("Presets", { ref: "H33", criteria: texts("Loads") });
    const id = c.work("Filter", need);
    const full = await sessions.open({ type: "session", name: "Coordinator" });
    const input = {
      version: 2,
      id: c.id,
      requestId: crypto.randomUUID(),
      expectedRevision: c.get().revision,
      fields: { title: "Pocket Synth", brief: "Synthetic" },
    };
    const save = () => call(full.secret, "desktop", { method: "save", input });
    expect(await save()).toMatchObject({ ok: true });
    const work = (action: object) =>
      call(full.secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.id,
          expectedRevision: c.get().revision,
          action,
        },
      });
    const proposed = await work({ type: "propose", of: need, fields: { title: "Kept" }, why: "x" });
    // The requirement it touched, not the project's whole history.
    expect(proposed.result).toEqual({
      ok: true,
      project: { id: c.id, title: "Pocket Synth", key: "PS", revision: 5 },
      requirement: {
        key: "H33",
        title: "Presets",
        status: "accepted",
        changeProposed: true,
        waitsFor: "owner",
      },
    });
    // A write to the project itself touched none, though the last entry is a proposal.
    const again = await save();
    expect(again).toMatchObject({ ok: true });
    expect(again.result).not.toHaveProperty("requirement");
    const made = await work({ type: "propose", fields: { title: "No hum" }, why: "x" });
    expect(made.result).toMatchObject({
      requirement: { key: "PS-R2", title: "No hum", status: "proposed", waitsFor: "owner" },
    });
    const noHum = [...requirements(c.get()).keys()][1];
    expect((await work({ type: "cite", id, add: [noHum] })).result).toMatchObject({
      item: { key: "PS-1", requirements: ["H33", "PS-R2"] },
    });
    // An item with none says nothing of them.
    const plain = c.work("Knob");
    const noted = await work({ type: "comment", id: plain, note: "Hello" });
    expect(noted.result).toMatchObject({ item: { key: "PS-2" } });
    expect(JSON.stringify(noted.result)).not.toContain("requirement");

    const revision = c.get().revision;
    const view = c.view(need);
    for (const action of [
      { type: "requirement", fields: { title: "Mine" } },
      { type: "requirement", id: need, state: "dropped" },
      { type: "settle", id: need, proposal: 5, outcome: "accept", read: view.record.revision },
      { type: "cite", id, remove: [need] },
      {
        type: "verify",
        requests: [],
        requirements: [{ id: need, wording: view.wording, met: true }],
      },
    ])
      expect(await work(action)).toMatchObject({
        ok: false,
        reason: "forbidden",
        why: expect.any(String),
      });
    expect(c.get().revision).toBe(revision);
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a refused last piece says what to do next (B62)", async () => {
  const c = await tools();
  const sessions = bridge(c.store);
  try {
    const need = c.need("Presets", { criteria: texts("Loads") });
    const id = c.work("Filter", need);
    c.write("claim", { id });
    c.write("release", { id });
    const full = await sessions.open({ type: "session", name: "Coordinator" });
    const refused = async (action: object) => {
      const reply = await call(full.secret, "desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId: c.id,
          expectedRevision: c.get().revision,
          action,
        },
      });
      expect(reply).toMatchObject({ ok: false, reason: "forbidden" });
      return reply.why;
    };
    const close = () => refused({ type: "close", id, note: "Small fix" });
    const piece = "This may be the last piece of PS-R1, so the owner reviews it.";
    const send = `${piece} Send it to review, and say in criteria whether each criterion is met and how you know.`;
    const done = { ...fieldsOf(c.item(id)), stage: "Done" };
    expect(await refused({ type: "edit", id, fields: done })).toBe(send);
    // Moved into Review by hand, nothing asks the owner to check it.
    c.move(id, { stage: "Review" });
    expect(await close()).toBe(send);
    c.write("claim", { id });
    c.write("review", { id, ...c.report, release: true });
    expect(await close()).toBe(`${piece} It is already in review for them.`);
    // A named reviewer hands it on.
    c.move(id, { stage: "Doing", reviewer: { kind: "Agent", name: "Coordinator" } });
    c.write("claim", { id });
    c.write("review", { id, ...c.report, release: true });
    expect(await close()).toBe(
      `${piece} If it's right, settle your review with answer and approved, which hands it to them.`,
    );
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("a connector from before requirements works as it did, and hears it is outdated (B62)", async () => {
  const c = await tools();
  const sessions = bridge(c.store);
  try {
    expect(toolsLevel).toBeGreaterThan(7);
    const need = c.need("Presets", { criteria: texts("Loads") });
    const id = c.work("Filter", need);
    const agent = await sessions.open({
      type: "grant",
      name: "Builder",
      projectId: c.id,
      write: true,
    });
    const seven = { client: { version: "0.19.0", tools: 7 } };
    const old = (operation: string, payload: object = {}) =>
      call(agent.secret, operation, payload, seven);
    const at = () => ({ expectedRevision: c.get().revision });
    const outdated = { ok: true, outdated: true, hub: release, connector: "0.19.0" };
    expect(await old("list")).toMatchObject({ ...outdated, items: [{ id, stage: "To do" }] });
    expect(await old("claim", { id, ...at() })).toMatchObject({ ...outdated, stage: "Doing" });
    const filed = { title: "Bug", scope: "x", acceptance: "x", dependencies: [] };
    expect(await old("issue", { ...filed, ...at() })).toMatchObject(outdated);
    // Its review names no criteria, links nothing and opens the owner's check.
    const reviewed = await old("review", { id, ...c.report, ...at() });
    expect(reviewed).toMatchObject({ ...outdated, stage: "Review", request: { kind: "verify" } });
    for (const field of ["requirements", "criteriaNote"])
      expect(reviewed).not.toHaveProperty(field);
    expect(c.item(id).cites).toEqual([need]);
  } finally {
    sessions.close();
    c.store.close();
  }
});

test("what agents read of requirements is short, and asks for no stream of proposals (B62)", () => {
  const about = (text: string) => text.split("\n").filter((line) => line.includes("requirements"));
  // Every agent reads the guide on every project, with requirements or without.
  expect(about(agentGuide)).toHaveLength(1);
  expect(about(agentGuide).join("\n").length).toBeLessThan(520);
  for (const text of [agentGuide, issueStandard]) {
    const said = about(text).at(-1) ?? "";
    for (const part of [
      "read the criteria of the requirements the issue lists",
      "say in criteria for each one whether it's met and how you know",
      "Only the owner changes requirements",
      "propose it once, never for how the code works inside, and keep building what they say now",
    ])
      expect(said).toContain(part);
  }
});
