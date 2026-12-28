import { describe, expect, test } from "vitest";
import { type Definition, defaults, inProgress } from "../packages/contracts/preferences";
import type { WorkInput } from "../packages/contracts/work";
import { changeMany, undoMany } from "../packages/core/issueChanges";
import { owner } from "../packages/core/issuePanel";
import {
  moveIssue,
  startIssue,
  undoStart,
  waitAsks,
  waitsLost,
} from "../packages/core/issuesBoard";
import { namesOf } from "../packages/core/names";
import { asking, heldBy } from "../packages/core/settle";
import { type StatusMove, statusMoves } from "../packages/core/statusMoves";
import { wakeWait } from "../packages/core/wakeUps";
import { workspace } from "../packages/core/work";
import { IdeaDesk } from "./fixtures/idea-desk";
import { undo, ownerWrites as writes } from "./fixtures/owner-writes";

/* Where the menu Move (B189, ADR 0093) meets waits, Undo and the new words (B182 to B188). */

const now = new Date("2026-12-22T12:00:00.000Z");
const at = now.getTime();
const prefs = defaults();
const desk = () => new IdeaDesk(now);
type Prefs = Pick<typeof prefs, "stages" | "lanes">;
const moves = (d: IdeaDesk, id: string, time = at, by: Prefs = prefs) =>
  statusMoves(d.p, d.item(id), { now: time, prefs: by });
const names = (d: IdeaDesk, id: string, time = at, by: Prefs = prefs) =>
  moves(d, id, time, by).map(({ name }) => name);
/** Does one of those, as the page of an issue does. `sure` is that the owner says yes when asked. */
async function make(d: IdeaDesk, id: string, { to, starts }: StatusMove, sure = true) {
  if (starts) return startIssue(writes(d), id, prefs, at);
  const { stageId, stage } = d.item(id);
  const move = (sure?: string) =>
    moveIssue(writes(d), d.p, id, to, prefs, { from: stageId ?? stage, now: at, sure });
  const made = await move();
  return made.asks && sure ? move(made.asks) : made;
}
const runs = "The endurance run";
const letGo = (d: IdeaDesk, id: string, minutes: number, what = runs) =>
  d.act(
    { type: "release", id, note: "It runs", wait: { for: what } } as WorkInput,
    minutes,
    "Builder",
  );
/** Builder let go of it to wait for a test run. */
function waits(d: IdeaDesk) {
  const id = d.issue("Print the case");
  d.claim(id, -20);
  letGo(d, id, -10);
  return id;
}

describe("work that waits for a wake-up", () => {
  test("Move has the ordinary choices, and none leaves a stale wait behind", async () => {
    for (const name of ["Move back to To do", "Move to Review", "Mark as done"]) {
      const d = desk();
      const id = waits(d);
      expect(wakeWait(d.item(id), at)).toBeTruthy();
      expect(names(d, id)).toEqual(["Move back to To do", "Move to Review", "Mark as done"]);
      const move = moves(d, id).find((one) => one.name === name);
      if (!move) throw Error("Not offered");
      expect(await make(d, id, move)).toMatchObject({ ok: true });
      expect(d.item(id).wait, name).toBeUndefined();
      // Once it is in work again, the wait isn't there either.
      if (name === "Mark as done") continue;
      d.change(id, { stage: "Doing" }, 1);
      expect(d.item(id).wait, name).toBeUndefined();
    }
  });
  test("a move that loses the wait offers no Undo that would bring it back without that", async () => {
    const d = desk();
    const id = waits(d);
    const [back] = moves(d, id);
    if (!back) throw Error("Not offered");
    const made = await make(d, id, back);
    expect(made.ok).toBe(true);
    expect(made.undo).toBeUndefined();
  });
  test("a move that would lose the wait asks first and says what", async () => {
    for (const name of ["Move back to To do", "Move to Review"]) {
      const d = desk();
      const id = waits(d);
      const move = moves(d, id).find((one) => one.name === name);
      if (!move) throw Error("Not offered");
      const made = await make(d, id, move, false);
      expect(made).toMatchObject({
        ok: false,
        asks: `SY-1 is waiting for “${runs}”. If you move it, nobody will be told when that's over. Move it anyway?`,
      });
      expect(wakeWait(d.item(id), at)).toMatchObject({ for: runs });
    }
  });
  test("nothing is asked once the wait is over", async () => {
    const d = desk();
    const id = waits(d);
    d.act({ type: "endWait", id, note: "All passed" } as WorkInput, -5);
    expect(wakeWait(d.item(id), at)?.over).toBeTruthy();
    const [back] = moves(d, id);
    if (!back) throw Error("Not offered");
    expect(await make(d, id, back, false)).toMatchObject({ ok: true });
  });
  test("Undo of an earlier move leaves work that waits by now", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    const [todo, doing] = prefs.stages;
    if (!todo || !doing) throw Error("No statuses");
    const made = await moveIssue(writes(d), d.p, id, doing, prefs, { from: todo.id, now: at });
    expect(made).toMatchObject({ ok: true, undo: todo.id });
    d.claim(id, 1);
    letGo(d, id, 2);
    const time = at + 5 * 60_000;
    const back = await moveIssue(writes(d), d.p, id, todo, prefs, {
      ...{ from: doing.id, back: true, now: time },
    });
    expect(back).toMatchObject({
      ok: false,
      text: "SY-1 has changed since, so this can't be undone.",
    });
    expect(wakeWait(d.item(id), time)).toMatchObject({ for: runs });
  });
  test("Undo of Done brings back that it waits, and for what (B166, B182)", async () => {
    const d = desk();
    const id = waits(d);
    const done = moves(d, id).find(({ name }) => name === "Mark as done");
    if (!done) throw Error("Not offered");
    const made = await make(d, id, done);
    expect(d.item(id).stage).toBe("Done");
    const back = await undo(d, made.ok ? made.event : undefined);
    expect(back).toMatchObject({ ok: true });
    expect(d.item(id).stage).toBe("Doing");
    expect(wakeWait(d.item(id), at)).toMatchObject({ for: runs });
  });
  test("several at once ask the same, and without a yes that one stays", async () => {
    const d = desk();
    const id = waits(d);
    const other = d.issue("Print the lid", { stage: "Doing" });
    expect(waitAsks(d.p, [id, other], "Review", at)).toBe(
      `SY-1 is waiting for “${runs}”. If you move it, nobody will be told when that's over. Move all anyway?`,
    );
    expect(waitAsks(d.p, [id, other], "Done", at)).toBeUndefined();
    const change = { to: "status", id: "Review" } as const;
    const made = await changeMany(writes(d), d.p, [id, other], change, { now: at, prefs });
    expect(made.text).toContain(`SY-1 is waiting for “${runs}”`);
    expect(d.item(other).stage).toBe("Review");
    expect(wakeWait(d.item(id), at)).toBeTruthy();
  });
  test("several moved at once say so where Undo can't bring the wait back", async () => {
    const d = desk();
    const id = waits(d);
    const other = d.issue("Print the lid", { stage: "Doing" });
    const change = { to: "status", id: "Review" } as const;
    const lost = waitsLost(d.p, [id, other], "Review", at);
    const context = { now: at, prefs, lost };
    const made = await changeMany(writes(d), d.p, [id, other], change, context);
    expect(made.ok).toBe(true);
    expect(made.text).toContain("Undo leaves");
    const back = await undoMany(writes(d), d.p, made.changed, context);
    expect(d.item(other).stage).toBe("Doing");
    // It is where the owner put it, or else it waits again.
    if (d.item(id).stage === "Doing") expect(d.item(id).wait, back.text).toBeTruthy();
  });
  test("a yes about one of several gives up only that wait, and no other that began since", async () => {
    const d = desk();
    const id = waits(d);
    const other = d.issue("Print the lid");
    const third = waits(d);
    const lost = waitsLost(d.p, [id, other, third], "Review", at);
    expect([...lost.keys()]).toEqual([id, third]);
    // While the question is open, one more begins to wait, and another waits for something else.
    d.claim(other, -5);
    letGo(d, other, -4, "The burn-in");
    d.claim(third, -3);
    letGo(d, third, -2, "The second run");
    const change = { to: "status", id: "Review" } as const;
    const ids = [id, other, third];
    const made = await changeMany(writes(d), d.p, ids, change, { now: at, prefs, lost });
    expect(d.item(id)).toMatchObject({ stage: "Review" });
    expect(d.item(other)).toMatchObject({ stage: "Doing", wait: { for: "The burn-in" } });
    expect(d.item(third)).toMatchObject({ stage: "Doing", wait: { for: "The second run" } });
    expect(made.left.map((one) => one.id)).toEqual([other, third]);
    expect(made.text).toContain("SY-2 is waiting for “The burn-in”");
  });
  test("one that was over before the move goes along, although its question was about waiting", async () => {
    const d = desk();
    const ids = [waits(d), waits(d)];
    const lost = waitsLost(d.p, ids, "Review", at);
    d.act({ type: "endWait", id: ids[0], note: "All passed" } as WorkInput, -5);
    const change = { to: "status", id: "Review" } as const;
    const made = await changeMany(writes(d), d.p, ids, change, { now: at, prefs, lost });
    expect(made).toMatchObject({ ok: true, left: [] });
  });
  test("Undo of several says once of one that waits by now that it stays", async () => {
    const d = desk();
    const ids = [d.issue("Print the case"), d.issue("Print the lid")] as const;
    const change = { to: "status", id: "Doing" } as const;
    const made = await changeMany(writes(d), d.p, ids, change, { now: at, prefs });
    d.claim(ids[0], 1);
    letGo(d, ids[0], 2);
    const later = { now: at + 180_000, prefs };
    const back = await undoMany(writes(d), d.p, made.changed, later);
    expect(back.text).toContain("SY-1 has changed since, so that can't be undone");
    expect(back.text).not.toContain("wasn't changed");
  });
  test("to another status of the same kind it goes on waiting", async () => {
    const d = desk();
    const testing: Definition = {
      ...{ id: "7d0a86d1-52a5-4e55-9f5e-0a2f6f6f0c11", name: "Testing", color: "#336699" },
      semantic: "Doing",
    };
    const by = { ...prefs, stages: [...prefs.stages, testing] };
    const id = waits(d);
    expect(names(d, id, at, by)).toContain("Move to Testing");
    const made = await moveIssue(writes(d), d.p, id, testing, by, { from: "Doing", now: at });
    expect(made).toMatchObject({ ok: true, undo: "Doing" });
    expect(wakeWait(d.item(id), at)).toBeTruthy();
  });
  test("an agent that keeps the work while it waits leaves the owner nothing to move", () => {
    const d = desk();
    const id = d.issue("Print the case");
    d.claim(id, -20);
    const wait = { for: runs, minutes: 240 };
    d.act({ type: "progress", id, note: "It runs", wait } as WorkInput, -19, "Builder");
    expect(moves(d, id)).toEqual([]);
    expect(moves(d, id, at + 3 * 3_600_000)).toEqual([]);
    expect(names(d, id, at + 5 * 3_600_000)).toContain("Mark as done");
  });
});

describe("Undo after Start it myself, when an agent acted meanwhile", () => {
  /** The owner started on it two hours ago, and the bar still has Undo for that. */
  const begin = (d: IdeaDesk) => {
    const id = d.issue("Print the case");
    const was = d.item(id);
    d.act({ type: "claim", id, worker: owner }, -120);
    return { id, was };
  };
  test("an agent that has it by now keeps it", async () => {
    const d = desk();
    const { id, was } = begin(d);
    // Their half hour is over, and Builder took it.
    d.claim(id, -10);
    const back = await undoStart(writes(d), id, was, prefs, at);
    expect(back.ok).toBe(false);
    expect(d.item(id)).toMatchObject({ stage: "Doing", worker: { name: "Builder" } });
  });
  test("work that an agent did since and that waits for its test run stays where it is", async () => {
    const d = desk();
    const { id, was } = begin(d);
    d.claim(id, -60);
    letGo(d, id, -40);
    expect(wakeWait(d.item(id), at)).toBeTruthy();
    const back = await undoStart(writes(d), id, was, prefs, at);
    // "has changed since, so it stays as it is", as after every other change by someone else.
    expect.soft(back.ok).toBe(false);
    expect.soft(d.item(id).stage).toBe("Doing");
    expect.soft(d.item(id).wait).toMatchObject({ for: runs });
  });
  test("work of an agent whose claim ran out keeps its status and its name", async () => {
    const d = desk();
    const { id, was } = begin(d);
    d.claim(id, -60);
    expect(heldBy(d.item(id), at)).toBeUndefined();
    const back = await undoStart(writes(d), id, was, prefs, at);
    expect.soft(back.ok).toBe(false);
    expect.soft(d.item(id)).toMatchObject({ stage: "Doing", worker: { name: "Builder" } });
  });
  test("work that an agent did since stays also when the owner has it again", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    const was = d.item(id);
    d.act({ type: "claim", id, worker: owner }, -60);
    d.act({ type: "release", id }, -55);
    d.claim(id, -50);
    d.act({ type: "progress", id, note: "Drilled" } as WorkInput, -45, "Builder");
    d.act({ type: "release", id, note: "Half of it" } as WorkInput, -40, "Builder");
    d.act({ type: "claim", id, worker: owner }, -5);
    const back = await undoStart(writes(d), id, was, prefs, at);
    expect(back).toMatchObject({
      ok: false,
      text: "SY-1 has changed since, so this can't be undone.",
    });
    expect(d.item(id)).toMatchObject({ stage: "Doing", worker: { name: "Owner" } });
    expect(d.item(id).lease).toBeTruthy();
  });
  test("and also once the owner stopped again or their half hour ran out", async () => {
    for (const ended of ["stopped", "ran out"]) {
      const d = desk();
      const id = d.issue("Print the case");
      const was = d.item(id);
      d.act({ type: "claim", id, worker: owner }, -90);
      d.act({ type: "release", id }, -85);
      d.claim(id, -80);
      letGo(d, id, -70);
      d.act({ type: "claim", id, worker: owner }, -60);
      if (ended === "stopped") d.act({ type: "release", id }, -50);
      const back = await undoStart(writes(d), id, was, prefs, at);
      expect(back.ok, ended).toBe(false);
      expect(d.item(id).stage, ended).toBe("Doing");
    }
  });
  test("an agent that had it before the owner's start is in nobody's way", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    d.claim(id, -60);
    letGo(d, id, -50);
    d.change(id, { stage: "To do" }, -40);
    const { was } = await startIssue(writes(d), id, prefs, at);
    if (!was) throw Error("Nothing to take back");
    expect(await undoStart(writes(d), id, was, prefs, at)).toMatchObject({ ok: true });
    expect(d.item(id).stage).toBe("To do");
  });
  test("what an agent changed meanwhile in its fields stays", async () => {
    const d = desk();
    const { id, was } = begin(d);
    d.change(id, { priority: "High", title: "Print the lid" }, -20);
    const back = await undoStart(writes(d), id, was, prefs, at);
    expect(back.ok).toBe(true);
    expect(d.item(id)).toMatchObject({ stage: "To do", priority: "High", title: "Print the lid" });
  });
  test("the time that a work session gave the agent goes on, since the first claim starts it (ADR 0054)", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    d.session(-30, 600, [[id, "Builder"]]);
    expect(d.item(id).assignment?.started ?? null).toBeNull();
    const { was } = await startIssue(writes(d), id, prefs, at);
    if (!was) throw Error("Nothing to take back");
    const back = await undoStart(writes(d), id, was, prefs, at + 60_000);
    expect(back).toMatchObject({ ok: true });
    expect(d.item(id).assignee).toMatchObject({ name: "Builder" });
    expect(d.item(id).assignment?.started).toBeTruthy();
  });
});

describe("what Move offers is what the store takes (W30)", () => {
  test("work whose time is over has no start", async () => {
    const d = desk();
    const id = d.issue("Print the case");
    d.session(-120, 60, [[id, "Builder"]]);
    expect(moves(d, id).filter(({ starts }) => starts)).toEqual([]);
    // Nor under a status that the owner added, which the store refuses as well.
    const added = (n: number, name: string, semantic: "To do" | "Doing" | "Review") =>
      ({
        ...{ id: `7d0a86d1-52a5-4e55-9f5e-0a2f6f6f0c1${n}`, name, color: "#336699", semantic },
      }) satisfies Definition;
    const more = [
      added(1, "Testing", "Doing"),
      added(2, "Second look", "Review"),
      added(3, "Ready", "To do"),
    ];
    const by = { ...prefs, stages: [...prefs.stages, ...more] };
    expect(names(d, id, at, by)).toEqual(["Mark as done", "Move to Ready"]);
  });

  /** A small random project, with a seed so that a failure comes back. */
  function random(seed: number) {
    let n = seed * 7919 + 13;
    const next = (of: number) => {
      n = (n * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((n / 2_147_483_648) * of);
    };
    const d = desk();
    if (next(2)) d.connect();
    const ids = ["Case", "Lid", "Knob", "Jack", "Filter"].map((title) => d.issue(title));
    const any = () => ids[next(ids.length)] as string;
    ids.push(d.issue("Lid screws", { parent: ids[0], kind: "Subtask" }));
    const files = ["firmware/filter", "case", "firmware"];
    for (let step = 0; step < 14; step++) {
      const id = any();
      const minutes = -200 + step * 14;
      const does = [
        () => d.claim(id, minutes),
        () => d.claim(id, minutes),
        () => d.act({ type: "release", id }, minutes, "Builder"),
        () => letGo(d, id, minutes),
        () =>
          d.act(
            {
              ...{ type: "progress", id, note: "x" },
              wait: { for: runs, minutes: 240 },
            } as WorkInput,
            minutes,
            "Builder",
          ),
        () => d.deliver(id, minutes),
        () => d.ask(id, "Which?", minutes, !!next(2)),
        () => d.act({ type: "hold", id, reason: "Late" }, minutes),
        () => d.act({ type: "unhold", id }, minutes),
        () => d.change(id, { dependencies: [any()] }, minutes),
        () => d.change(id, { resources: [files[next(3)] as string] }, minutes),
        () =>
          d.change(
            id,
            { stage: (["To do", "Doing", "Review", "Done"] as const)[next(4)] },
            minutes,
          ),
        () => d.act({ type: "claim", id, worker: owner }, minutes),
        () => d.act({ type: "comment", id, note: "Hm" } as WorkInput, minutes, "Builder"),
      ];
      try {
        does[next(does.length)]?.();
      } catch {
        // Not possible in this state.
      }
    }
    return { d, ids };
  }
  test("in 200 random projects, every choice goes through and takes nothing from anyone", async () => {
    const wrong: string[] = [];
    let tried = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const { d, ids } = random(seed);
      // An ID of its own for each try, since what is worked out of a project is kept by that.
      const from = d.p;
      const again = () => {
        d.p = { ...from, id: crypto.randomUUID() };
        return d.p;
      };
      for (const id of ids) {
        again();
        for (const move of moves(d, id)) {
          const start = again();
          const item = workspace(start).items.get(id);
          if (!item) continue;
          const held = heldBy(item, at);
          const asks = asking(start, item);
          if (held || asks) wrong.push(`${seed} ${id}: ${move.name} while ${held ?? asks?.why}`);
          const made = await make(d, id, move);
          tried++;
          if (move.not ? made.ok : !made.ok)
            wrong.push(`${seed} ${item.stage} ${move.name} (${move.not ?? "free"}): ${made.text}`);
        }
      }
    }
    expect(tried).toBeGreaterThan(800);
    expect(wrong.slice(0, 8)).toEqual([]);
  }, 60_000);
});

test("a catalog from before the new name has it in the label and in Move (B183)", () => {
  const old = {
    ...prefs,
    stages: prefs.stages.map((one) => (one.id === "Doing" ? { ...one, name: "Doing" } : one)),
  };
  const by = inProgress(old);
  const d = desk();
  const id = d.issue("Print the case");
  d.change(id, { stage: "Review" });
  expect(names(d, id, at, by)).toContain("Move back to In progress");
  // Who calls it Doing again sees that.
  expect(names(d, id, at, old)).toContain("Move back to Doing");
  expect(namesOf(by).Doing).toBe("In progress");
});
