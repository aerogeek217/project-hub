import { expect, test } from "vitest";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import { itemKeys } from "../../packages/core/keys";
import { openOn } from "../../packages/core/requests";
import {
  agentReturns,
  backTooOften,
  returnsToTell,
  returnsWords,
} from "../../packages/core/returns";
import { workspace } from "../../packages/core/work";
import { openCatalog } from "../../packages/sqlite";
import { type As, asBuilder, asCoordinator, issue, owner, refusal } from "../fixtures/requirements";

/* How often work may go back before the owner looks at it (B117), on synthetic projects only. */
async function delegated(limit: { returns?: number } = {}) {
  const store = await openCatalog(
    ":memory:",
    undefined,
    () => true,
    () => limit.returns,
  );
  const { id } = store.save({
    version: 2,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
    fields: { title: "Pocket Synth", key: "PS" },
  });
  const get = () => store.get(id) as Project;
  const act = (action: WorkInput, as: As = owner) => {
    const requestId = crypto.randomUUID();
    const cmd = { projectId: id, requestId, expectedRevision: get().revision, action };
    store.work(cmd, as.client, as.agent, undefined, undefined, as.full);
    return requestId;
  };
  act({ type: "level", level: "delegated" } as WorkInput);
  const item = (one: string) => {
    const found = workspace(get()).items.get(one);
    if (!found) throw Error("missing");
    return found;
  };
  const open = (one: string) => openOn(get(), item(one)).filter((r) => r.kind !== "decide");
  /** Builder takes it up and sends it to review. */
  const deliver = (one: string) => {
    act({ type: "claim", id: one, worker: { kind: "Agent", name: "Builder" } }, asBuilder);
    act({ type: "review", id: one, note: "Ready", release: true }, asBuilder);
  };
  /** The coordinator, or the owner, sends it back. */
  const back = (one: string, as = asCoordinator) =>
    act({ type: "return", id: one, note: "The test still fails" }, as);
  const close = (one: string, as = asCoordinator) => {
    // An agent closes what waits for it by naming that check.
    const request = as.agent ? open(one)[0]?.id : undefined;
    const note = "Ran the tests and played it for an hour";
    return act({ type: "close", id: one, note, ...(request ? { request } : {}) }, as);
  };
  return { store, get, act, item, open, deliver, back, close };
}

test("without a limit work goes back and forth as before (B117)", async () => {
  const d = await delegated();
  try {
    const id = d.act(issue("Trim the oscillator"));
    for (let i = 0; i < 5; i++) {
      d.deliver(id);
      expect(d.open(id).map((r) => r.kind)).toEqual(["review"]);
      d.back(id);
    }
    expect(agentReturns(d.get(), id)).toHaveLength(5);
    expect(backTooOften(d.get(), id, undefined)).toBe(false);
    d.deliver(id);
    d.close(id);
    expect(d.item(id)).toMatchObject({ stage: "Done" });
    expect(d.item(id).ownerCheck).toBeUndefined();
  } finally {
    d.store.close();
  }
});

test("after the owner's limit the next review is theirs, and no agent can close it (B117)", async () => {
  const limit = { returns: 2 };
  const d = await delegated(limit);
  try {
    const id = d.act(issue("Trim the oscillator"));
    d.deliver(id);
    d.back(id);
    d.deliver(id);
    // Once is not twice yet: another agent still checks it.
    expect(d.open(id).map((r) => r.kind)).toEqual(["review"]);
    d.back(id);
    const returns = agentReturns(d.get(), id);
    expect(returns.map((r) => [r.agent, r.note])).toEqual([
      ["Coordinator", "The test still fails"],
      ["Coordinator", "The test still fails"],
    ]);
    d.deliver(id);
    expect(d.open(id).map((r) => r.kind)).toEqual(["verify"]);
    expect(d.item(id)).toMatchObject({ stage: "Review", ownerCheck: true });
    expect(refusal(() => d.close(id))).toMatchObject({ reason: "forbidden" });
    // The owner sends it back too, which counts for nothing, and still checks it next time.
    d.back(id, owner);
    expect(agentReturns(d.get(), id)).toHaveLength(2);
    d.deliver(id);
    expect(d.open(id).map((r) => r.kind)).toEqual(["verify"]);
    d.close(id, owner);
    expect(d.item(id).stage).toBe("Done");
    expect(agentReturns(d.get(), id)).toEqual([]);
  } finally {
    d.store.close();
  }
});

test("a reviewer named on the work doesn't get around the limit, and nor does a move by hand (B117)", async () => {
  const d = await delegated({ returns: 1 });
  try {
    const reviewer = { kind: "Agent", name: "Checker" };
    const id = d.act(issue("Trim the oscillator", { reviewer }));
    d.deliver(id);
    d.back(id, { client: "k/check", agent: "Checker", full: true });
    d.deliver(id);
    expect(d.open(id).map((r) => [r.kind, r.kind === "verify"])).toEqual([["verify", true]]);
    // Moved to Done by hand, without a review that would have marked it, it is refused as well.
    const other = d.act(issue("Tune the filter"));
    d.deliver(other);
    d.back(other);
    const second = { client: "z/two", agent: "Second", full: true };
    const fields = { ...fieldsOf(d.item(other)), stage: "Done" as const };
    const words = { reason: "forbidden", why: returnsWords.owners(1) };
    const byHand = () => d.act({ type: "edit", id: other, fields } as WorkInput, second);
    expect(refusal(byHand)).toMatchObject(words);
    expect(d.item(other).stage).toBe("Doing");
  } finally {
    d.store.close();
  }
});

test("a limit set while a check waits for a coordinator lets it hand the work to the owner (B117)", async () => {
  const limit: { returns?: number } = {};
  const d = await delegated(limit);
  try {
    const id = d.act(issue("Trim the oscillator"));
    d.deliver(id);
    d.back(id);
    d.deliver(id);
    limit.returns = 1;
    expect(refusal(() => d.close(id)).why).toBe(returnsWords.owners(1));
    const request = d.open(id)[0]?.id ?? "";
    d.act({ type: "answer", id, request, outcome: "approved", note: "Fine" }, asCoordinator);
    expect(d.open(id).map((r) => r.kind)).toEqual(["verify"]);
  } finally {
    d.store.close();
  }
});

test("the owner takes the mark off and the count starts again, and a new limit counts at once (B117)", async () => {
  const limit: { returns?: number } = {};
  const d = await delegated(limit);
  try {
    const id = d.act(issue("Trim the oscillator"));
    d.deliver(id);
    d.back(id);
    limit.returns = 1;
    d.deliver(id);
    expect(d.item(id).ownerCheck).toBe(true);
    d.back(id, owner);
    d.act({ type: "ownerCheck", id, on: false } as WorkInput);
    expect(agentReturns(d.get(), id)).toEqual([]);
    d.deliver(id);
    expect(d.open(id).map((r) => r.kind)).toEqual(["review"]);
    expect(itemKeys(d.get()).get(id)).toBe("PS-1");
  } finally {
    d.store.close();
  }
});

test("work moved out of review by hand counts as sent back, and taking back your own doesn't (B117)", async () => {
  const d = await delegated({ returns: 1 });
  try {
    const id = d.act(issue("Trim the oscillator"));
    const doing = () =>
      ({ type: "edit", id, fields: { ...fieldsOf(d.item(id)), stage: "Doing" } }) as WorkInput;
    d.deliver(id);
    d.act(doing(), asBuilder);
    expect(agentReturns(d.get(), id)).toEqual([]);
    d.deliver(id);
    expect(d.item(id).ownerCheck).toBeUndefined();
    d.act(doing(), asCoordinator);
    expect(agentReturns(d.get(), id)).toMatchObject([{ agent: "Coordinator" }]);
    // Not told yet: it is the next review that comes to the owner.
    expect(returnsToTell(d.get(), id)).toEqual([]);
    d.deliver(id);
    expect(d.item(id).ownerCheck).toBe(true);
    expect(returnsToTell(d.get(), id)).toHaveLength(1);
    expect(refusal(() => d.close(id))).toMatchObject({ reason: "forbidden" });
  } finally {
    d.store.close();
  }
});

test("a check of work that went back says nothing of it while there is no limit (B117)", async () => {
  const d = await delegated();
  try {
    const id = d.act(issue("Trim the oscillator"));
    d.deliver(id);
    d.back(id);
    d.act({ type: "ownerCheck", id, on: true } as WorkInput);
    d.deliver(id);
    expect(agentReturns(d.get(), id)).toHaveLength(1);
    expect(returnsToTell(d.get(), id)).toEqual([]);
  } finally {
    d.store.close();
  }
});
