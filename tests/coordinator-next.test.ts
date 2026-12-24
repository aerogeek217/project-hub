import { expect, test } from "vitest";
import type { ReviewLevel, WorkInput } from "../packages/contracts/work";
import { leftWaiting, ownersNow } from "../packages/core/coordinatorPage";
import { waitsOn } from "../packages/core/coordinators";
import { inboxRows } from "../packages/core/inboxPage";
import { openOn } from "../packages/core/requests";
import { backNext, checkNext, type Now, whatItIs } from "../packages/core/whatNext";
import { workspace } from "../packages/core/work";
import {
  type Bench,
  choose,
  close,
  epic,
  here,
  later,
  led,
  openFor,
  pass,
  planner,
  send,
  session,
} from "./fixtures/led";
import { type As, asBuilder, bench, issue } from "./fixtures/requirements";

/*
 * What the owner reads of finished work where one agent closes what others finish: what it is, why it
 * comes to them, and what their answer does next (B138, B139, W25, W26). What is said of the next
 * round is held against that round itself. Synthetic projects in memory only.
 */
const at = (b: Bench): Now => ({
  standard: { review: b.state.standard, now: +b.state.now },
  there: b.state.there,
});
/** The line above the title of some work in the Inbox. */
function line(b: Bench, id: string, now = +b.state.now) {
  const projects = [b.state.p];
  const { there, standard } = b.state;
  const left = leftWaiting(projects, { standard, coordinator: true, now });
  const owners = ownersNow(projects, { standard, there, now });
  const rows = inboxRows({ projects, left, owners, standard, now });
  const found = rows.find(({ itemId }) => itemId === id);
  const goes = { standard: { review: standard, now }, there };
  return found && whatItIs(found.opens, goes).text;
}
const asks = (name: string) => ({ reviewer: { kind: "Agent", name } });
const request = (b: Bench, id: string) => openOn(b.state.p, id)[0]?.id ?? "";

test("the line says who checks finished work, or why it comes to the owner", () => {
  const b = led();
  b.state.there = here("Planner", "Scout");
  const [plain = "", first = "", own = "", mine = "", held = ""] = [
    b.act(issue("Wire the jack")),
    b.act(issue("Solder the board", asks("Scout"))),
    b.act(issue("Trim the oscillator")),
    b.act(issue("Paint the case")),
    b.act(issue("Fit the lamp")),
  ];
  for (const id of [plain, first, held]) send(b, id);
  send(b, own, planner);
  b.act({ type: "ownerCheck", id: mine, on: true });
  send(b, mine);
  b.act({ type: "hold", id: held, reason: "Wait for the part" } as WorkInput);
  const all = () => [plain, first, own, mine, held].map((id) => line(b, id));
  const itself =
    "Finished work from Planner to check. It comes to you because Planner did it itself.";
  expect(all()).toEqual([
    "Finished work from Builder. Planner will check it.",
    "Finished work from Builder. Scout will check it, and Planner after that.",
    itself,
    "Finished work from Builder to check.",
    "Finished work from Builder, on hold.",
  ]);
  expect(line(b, plain, +later(25))).toBe(
    "Finished work from Builder. Planner hasn't checked it for over a day.",
  );
  // Scout's look goes nowhere but to the owner while Planner is away.
  b.state.there = here("Scout");
  expect(all().slice(0, 3)).toEqual([
    "Finished work from Builder to check. It comes to you because Planner isn't connected.",
    "Finished work from Builder. Scout will check it, and then it comes to you.",
    itself,
  ]);
  b.state.there = here("Third");
  expect(line(b, first)).toBe(
    "Finished work from Builder to check. It comes to you because Planner isn't connected.",
  );
  // Nobody is called away while Hub doesn't know who is there.
  b.state.there = undefined;
  expect(all().slice(0, 2)).toEqual([
    "Finished work from Builder. Planner will check it.",
    "Finished work from Builder. Scout will check it.",
  ]);
  // Marked after it was sent, or in a place the owner checks from here on.
  b.act({ type: "ownerCheck", id: plain, on: true });
  expect(line(b, plain)).toBe(
    "Finished work from Builder to check. You said you'd check this yourself.",
  );
  b.act(choose(undefined, "hands-on"));
  expect(line(b, first)).toMatch(/^Finished work from Builder\. /);
  // Where the owner chose nobody it reads as it did.
  b.act(choose(null, "delegated"));
  b.state.there = here("Planner");
  const any = b.act(issue("Draw the board"));
  send(b, any);
  expect(line(b, any)).toBe("Finished work from Builder. You can look, but you don't have to.");
});

test("an epic says that everything in it is done, and who left it to the owner", () => {
  const b = led();
  const [did = "", left = "", away = ""] = ["Sound", "Case", "Box"].map((t) => b.act(epic(t)));
  const piece = (parent: string, by: As) => {
    const id = b.act(issue("Piece", { parent }));
    send(b, id, by);
    b.act({ type: "close", id, request: request(b, id) } as WorkInput);
  };
  piece(did, planner);
  piece(left, asBuilder);
  piece(away, asBuilder);
  expect(line(b, did)).toBe(
    "Everything in this epic is done. It comes to you because Planner did the work in it itself.",
  );
  // It waits for Planner, and nobody else is told to look.
  expect(line(b, left)).toBeUndefined();
  send(b, left, planner);
  expect(line(b, left)).toBe("Finished work from Planner to check. Planner left it to you.");
  b.state.there = here("Third");
  expect(line(b, away)).toBe(
    "Everything in this epic is done. It comes to you because Planner isn't connected.",
  );
});

test("after a session the line says that it is over", () => {
  const b = bench();
  b.state.coordinator = true;
  b.state.there = here("Planner");
  const whole = b.act(epic("Checkout redesign"));
  const id = b.act(issue("Cart", { parent: whole }));
  b.act(session([whole], "delegated", "Planner"));
  send(b, id);
  expect(line(b, id)).toBe("Finished work from Builder. Planner will check it.");
  b.state.now = later(5);
  expect(line(b, id)).toBe(
    "Finished work from Builder to check. It comes to you because the work session with Planner has ended.",
  );
});

test("approving says which agent needn't look any more, only while one would", () => {
  const b = led();
  b.state.there = here("Planner", "Scout");
  const [plain = "", first = ""] = [
    b.act(issue("Wire the jack")),
    b.act(issue("Solder the board", asks("Scout"))),
  ];
  for (const id of [plain, first]) send(b, id);
  const says = (id: string) => checkNext(b.state.p, id, [], 0, at(b)).text;
  expect([plain, first].map(says)).toEqual([
    "If you approve, PS-1 is done, and Planner doesn't have to check it.",
    "If you approve, PS-2 is done, and Scout doesn't have to check it.",
  ]);
  expect(checkNext(b.state.p, plain, [], 1, at(b)).text).toBe(
    "If you approve, PS-1 is done, and Planner doesn't have to check it. Its pull request stays open until someone merges it.",
  );
  b.state.there = here("Third");
  expect(says(plain)).toBe("If you approve, PS-1 is done.");
  // It is so: once the owner has approved it, nothing waits for Planner.
  b.state.there = here("Planner");
  b.act({ type: "close", id: plain, request: request(b, plain) } as WorkInput);
  expect([b.item(plain).stage, openFor(b, plain)]).toEqual(["Done", undefined]);
});

/** Whether the owner's screens have some work wait for Planner, or for them. */
function waits(b: Bench, id: string) {
  const { p, there } = b.state;
  const on = waitsOn(p, b.item(id), workspace(p).items, at(b).standard, there);
  return on && (on.kind === "coordinator" ? "coordinator" : "owner");
}
/** Every way to put one of each together. */
const every = <T extends Record<string, readonly unknown[]>>(of: T) =>
  Object.entries(of).reduce<Record<string, unknown>[]>(
    (all, [name, values]) =>
      all.flatMap((one) => values.map((value) => ({ ...one, [name]: value }))),
    [{}],
  ) as { [K in keyof T]: T[K][number] }[];

test("sending back says who checks it the next time, which is who then has it", () => {
  const said = new Map<string, number>();
  for (const one of every({
    level: ["delegated", "checkpoints", "hands-on"] satisfies ReviewLevel[],
    chosen: ["Planner", null],
    reviewer: [undefined, "Scout", "Planner", "Alex"],
    by: [asBuilder, planner],
    marked: [false, true],
    problem: [false, true],
    last: [false, true],
    there: [["Planner", "Scout"], ["Planner"], ["Scout"], []],
  })) {
    const b = led(one.level);
    if (!one.chosen) b.act(choose(null, one.level));
    b.state.there = here(...one.there, "Third");
    const { reviewer } = one;
    const kind = reviewer === "Alex" ? "Human" : "Agent";
    const id = b.act(
      issue("Wire the jack", reviewer ? { reviewer: { kind, name: reviewer } } : {}),
    );
    if (one.last) b.cite(id, [b.need("It plays in tune")]);
    if (one.marked) b.act({ type: "ownerCheck", id, on: true });
    if (one.level === "hands-on") b.act(choose(undefined, "delegated"));
    send(b, id, one.by, one.problem ? { concerns: ["failed-tests"] } : {});
    if (one.level === "hands-on") b.act(choose(undefined, "hands-on"));
    const open = openOn(b.state.p, id)[0];
    if (!open) throw Error("Nothing to answer");
    const bug = open.kind === "verify" && { bug: { id: crypto.randomUUID(), title: "It hums" } };
    const { text } = backNext(b.state.p, b.item(id), !!bug, at(b));
    const name = one.by.agent;
    const start = `PS-1 goes back to ${name}${bug ? ", and Hub adds a bug for it" : ""}.`;
    expect(text.startsWith(start)).toBe(true);
    const rest = text.slice(start.length).trim();
    const what = { ...one, by: name, rest };
    said.set(rest, (said.get(rest) ?? 0) + 1);
    // Where they chose nobody, or check everything, it reads as it did.
    expect(!rest, JSON.stringify(what)).toBe(!one.chosen || one.level === "hands-on");
    if (!rest) continue;

    // The owner sends it back, and its agent fixes that and sends it again.
    b.act({ type: "return", id, request: open.id, note: "It hums", ...bug } as WorkInput);
    const fixed = b.state.p;
    /** Who has it then, and after that where an agent was asked first. */
    const next = (there: string[]) => {
      b.state.p = fixed;
      b.state.there = here(...there, "Third");
      if (bug) b.move(bug.bug.id, { stage: "Done" });
      send(b, id, one.by);
      const first = openFor(b, id);
      if (first !== reviewer) return [first];
      // One that was asked and isn't there keeps it from nobody.
      if (!there.includes(first ?? "")) return [waits(b, id)];
      pass(b, id, request(b, id), { client: "x/x", agent: first ?? "", full: true });
      return [first, openFor(b, id)];
    };
    const got = next([...one.there]);
    const away = " if it's connected by then. If not, it comes to you.";
    const says =
      got[0] === "owner"
        ? "You check it again when it's done."
        : got[0] === "coordinator"
          ? "Planner checks it next time."
          : got[1] === "coordinator"
            ? `${got[0]} checks it next time, and Planner after that.`
            : `${got[0]} checks it next time, and then it comes to you.`;
    if (!rest.endsWith(away)) expect(rest, JSON.stringify(what)).toBe(says);
    else {
      expect([rest, says]).toEqual([
        `Planner checks it next time${away}`,
        "You check it again when it's done.",
      ]);
      expect(next([...one.there, "Planner"])[0], JSON.stringify(what)).toBe("coordinator");
    }
  }
  // Each of them came up.
  expect([...said.keys()].sort()).toEqual([
    "",
    "Planner checks it next time if it's connected by then. If not, it comes to you.",
    "Planner checks it next time, and then it comes to you.",
    "Planner checks it next time.",
    "Scout checks it next time, and Planner after that.",
    "Scout checks it next time, and then it comes to you.",
    "You check it again when it's done.",
  ]);
});

test("an epic that goes back says whose it is next, once something in it is done again", () => {
  const b = led();
  const piece = (parent: string) => {
    const id = b.act(issue("Piece", { parent }));
    send(b, id);
    close(b, id, planner, { request: request(b, id) });
  };
  const [left = "", moved = ""] = ["Sound", "Case"].map((title) => b.act(epic(title)));
  for (const id of [left, moved]) piece(id);
  // One that Planner left to the owner, and one that was moved to Review by hand.
  send(b, left, planner);
  b.move(moved, { stage: "Review" });
  const says = (id: string) => backNext(b.state.p, b.item(id), false, at(b)).text;
  expect(says(left)).toBe("PS-1 goes back to Planner. You check it again when it's done.");
  expect(says(moved)).toBe("PS-2 goes back. Planner checks it next time.");
  b.state.now = later(1);
  for (const id of [left, moved]) b.act({ type: "return", id, note: "More" } as WorkInput);
  expect([left, moved].map((id) => waits(b, id))).toEqual([undefined, undefined]);
  b.state.now = later(2);
  for (const id of [left, moved]) piece(id);
  expect(waits(b, left)).toBe("owner");
  expect(waits(b, moved)).toBe("coordinator");
});
