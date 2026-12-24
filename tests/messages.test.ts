import { expect, test, vi } from "vitest";
import type { DiscussionResult } from "../packages/contracts/discussions";
import { freshMessages, messageRows } from "../packages/core/messages";
import { hub as openHub } from "./fixtures/discussions";

/* The Messages page's rows (W21), from the rules every discussion follows. */
const start = {
  type: "start",
  kind: "question",
  subject: "Which bus?",
  body: "CAN or\n\nARINC?",
  to: null,
  audience: "project",
};
type Hub = Awaited<ReturnType<typeof openHub>>;
const rows = (hub: Hub) =>
  messageRows(
    hub.list().projects.map((project) => {
      const result = hub.discuss({ type: "read", projectId: project.id }) as DiscussionResult;
      if (!result.ok) throw Error(result.reason);
      return { project, result };
    }),
  );

test("discussions of every project stand newest first, with who wrote last and what (W21)", async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 22, 12), toFake: ["Date"] });
  const hub = await openHub();
  try {
    const other = hub.add("Cockpit", "CO");
    const { discussion } = hub.agent("App", "discuss", { action: start });
    vi.advanceTimersByTime(60_000);
    hub.agent("Nav", "discuss", { action: { ...start, subject: "Which map?" } }, other);
    expect(rows(hub).map((r) => [r.project.title, r.subject, r.who, r.line, r.fresh])).toEqual([
      ["Cockpit", "Which map?", "Nav (agent, s1)", "CAN or ARINC?", 1],
      ["Radio", "Which bus?", "App (agent, s1)", "CAN or ARINC?", 1],
    ]);
    vi.advanceTimersByTime(60_000);
    hub.agent("Systems", "discuss", {
      discussion,
      action: { type: "reply", to: null, body: "CAN. ".repeat(100) },
    });
    const [first] = rows(hub);
    expect(first).toMatchObject({ subject: "Which bus?", who: "Systems (agent, s1)", fresh: 2 });
    expect(first?.line).toHaveLength(200);
    expect(freshMessages(rows(hub))).toBe(3);
  } finally {
    hub.close();
    vi.useRealTimers();
  }
});

test("what the owner has read or muted is not new, and their own words are theirs (W21)", async () => {
  const hub = await openHub();
  try {
    const { discussion } = hub.agent("App", "discuss", { action: start });
    hub.agent("App", "discuss", { action: { ...start, subject: "Quiet, please" } });
    const by = (subject: string) => rows(hub).find((r) => r.subject === subject);
    hub.discuss({ type: "seen", projectId: hub.id, discussion, revision: 1 });
    expect(by("Which bus?")?.fresh).toBe(0);
    const quiet = by("Quiet, please");
    expect(quiet?.fresh).toBe(1);
    hub.discuss({ type: "watch", projectId: hub.id, discussion: quiet?.id, how: "mute" });
    expect(by("Quiet, please")?.fresh).toBe(0);
    const command = {
      requestId: crypto.randomUUID(),
      projectId: hub.id,
      discussion,
      action: { type: "reply", to: null, body: "ARINC" },
    };
    expect(hub.discuss({ type: "write", command })).toMatchObject({ ok: true });
    expect(by("Which bus?")).toMatchObject({ who: "You", line: "ARINC", fresh: 0 });
  } finally {
    hub.close();
  }
});
