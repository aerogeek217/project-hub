import { expect, test, vi } from "vitest";
import { workCommand } from "../packages/contracts/work";
import { requirements } from "../packages/core/requirements";
import { applyWork } from "../packages/core/work";
import { noDefault } from "./fixtures/levels";
import { type As, asCoordinator, bench, issue, now, refusal } from "./fixtures/requirements";

/*
 * The rules that name the last piece are switched off here, for this file alone, so that
 * only the check of the outcome is left (B62). It is there for the write nobody thought of.
 */
vi.mock("../packages/core/requirements", async (load) => ({
  ...(await load<typeof import("../packages/core/requirements")>()),
  lastPieceOf: () => [],
}));

const third: As = { client: "d/one", agent: "Third" };

test("an agent's write that finishes a user requirement is refused by its outcome alone (B62)", () => {
  const b = bench();
  const [user, technical] = [b.need("Stay in tune"), b.need("One build", { for: "technical" })];
  const work = b.act(issue("Trim the oscillator", {}, { cites: [user, technical] }));
  const only = b.act(issue("Merge the scripts", {}, { cites: [technical] }));
  const requests = [b.deliver(work), b.deliver(only)];
  const refused = {
    reason: "forbidden",
    why: "This would finish PS-R1, and only the owner does that.",
  };
  const before = b.state.p;
  for (const write of [
    () => b.act({ type: "close", id: work, note: "Read the change" }, asCoordinator),
    () =>
      b.act(
        { type: "close", id: work, request: requests[0], note: "Read the change" },
        asCoordinator,
      ),
  ])
    expect(refusal(write)).toEqual(refused);
  // An edit has no note, so it isn't a way to close anything (B155).
  const moved = () => b.move(work, { stage: "Done" }, asCoordinator);
  expect(refusal(moved)).toMatchObject({ reason: "forbidden" });
  expect(b.state.p).toBe(before);
  // The refused writes are forgotten: the next one at that revision and moment reads its own.
  b.act({ type: "comment", id: work, note: "Looks right" }, asCoordinator);
  expect(b.view(user)).toMatchObject({ status: "delivered", work: [work] });
  expect(b.view(user).unchecked).toBeUndefined();
  // A technical one it leaves to the rules of B60, and the owner to themselves.
  b.act({ type: "close", id: only, note: "Read the change" }, asCoordinator);
  b.verify([user], [requests[0] as string]);
  expect(b.status(user)).toBe("verified");
});

test("a bug that would close itself as the last piece is refused by its outcome too (B62)", () => {
  const b = bench();
  const user = b.need("Stay in tune");
  const work = b.act(issue("Trim the oscillator", {}, { cites: [user] }));
  const bug = crypto.randomUUID();
  const fail = { note: "It drifts", bug: { id: bug, title: "Drifts" } };
  b.act({ type: "return", id: work, request: b.deliver(work), ...fail });
  b.act({ type: "close", id: work, request: b.deliver(work) });
  b.act({ type: "claim", id: bug, worker: { kind: "Agent", name: "Third" } }, third);
  const review = { type: "review", id: bug, note: "Fixed" } as const;
  expect(refusal(() => b.act(review, third))).toMatchObject({ reason: "forbidden" });
  // An agent without a name is still an agent. Only the owner's own path is the owner's.
  b.act({ type: "release", id: bug }, third);
  b.move(bug, { stage: "Review" });
  const cmd = workCommand.parse({
    projectId: b.state.p.id,
    requestId: crypto.randomUUID(),
    expectedRevision: b.state.p.revision,
    action: { type: "close", id: bug, note: "Read the change" },
  });
  const send = (agent?: string) =>
    applyWork(b.state.p, cmd, asCoordinator.client, now, agent, noDefault);
  expect(refusal(() => send(""))).toEqual({
    reason: "forbidden",
    why: "This would finish PS-R1, and only the owner does that.",
  });
  expect(requirements(send()).get(user)).toMatchObject({ status: "delivered", unchecked: true });
});
