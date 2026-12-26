import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ReviewLevel, WorkInput } from "../packages/contracts/work";
import { dispatch } from "../packages/core/clients";
import { dispatchAction, fieldsOf, queueFor } from "../packages/core/control";
import { ownersNow } from "../packages/core/coordinatorPage";
import { agentSays, leadSays, saysTo, waitsOn, waitsSays } from "../packages/core/coordinators";
import { inboxCount, inboxRows } from "../packages/core/inboxPage";
import { ledWords } from "../packages/core/levels";
import { needsYou } from "../packages/core/now";
import { openOn, wholeWords } from "../packages/core/requests";
import type { There } from "../packages/core/trail";
import { triageRows } from "../packages/core/triagePage";
import { onOwner } from "../packages/core/waits";
import { workspace } from "../packages/core/work";
import {
  type Bench,
  back,
  builder,
  choose,
  claim,
  close,
  during,
  epic,
  here,
  later,
  led,
  only,
  openFor,
  pass,
  planner,
  row,
  send,
  session,
  silent,
  third,
  tried,
  why,
} from "./fixtures/led";
import { type As, bench, catalog, issue, owner, refusal } from "./fixtures/requirements";

/*
 * The owner hands Planner a package of work, walks away, and finds only what needs them (B138,
 * W25): nothing in it gets stuck, and nothing lands on them without need. Who may close at all is
 * in one-coordinator.test.ts. Synthetic projects in memory only.
 */

const both = ["delegated", "checkpoints"] as const;
const reviewer = (name: string) => ({ reviewer: { kind: "Agent", name } });
const progress = { type: "progress", note: "Half of it" } as const;
const note = (b: Bench) => b.state.p.history.at(-1)?.work as { note?: string };
/** What finished work waits for, as the owner's screens will have it. */
const on = (b: Bench, id: string) =>
  waitsOn(
    b.state.p,
    b.item(id),
    workspace(b.state.p).items,
    { review: b.state.standard, now: +b.state.now },
    b.state.there,
  );
/** What an agent reads of some work in `inspect`. */
const told = (b: Bench, id: string, as: As) => {
  const { p, standard, now, there } = b.state;
  const reader = { agent: as.agent ?? "", client: as.client, full: !!as.full, now: +now, there };
  const goesBy = { review: standard, now: +now };
  return agentSays(p, b.item(id), workspace(p).items, goesBy, reader);
};
/** What needs the owner, by its title, and that every count of it comes to the same. */
function needs(b: Bench) {
  const { p, standard, now, there = [] } = b.state;
  const owners = ownersNow([p], { standard, there, now: +now });
  const input = { projects: [p], now: +now, owners };
  const rows = needsYou(input);
  expect(inboxCount(inboxRows({ ...input, standard }))).toBe(rows.length);
  return rows.map(({ title }) => title);
}

/* The whole of it, from start to end */

test("the owner hands Planner an epic, walks away, and finds only what needs them", async () => {
  const name = (one: string): As => ({ client: `${one}/s-${one}`, agent: one, full: true });
  const [ann, ben, cat, lead] = ["Ann", "Ben", "Cat", "Planner"].map(name) as [As, As, As, As];
  const there: There = [ann, ben, cat, lead].map(({ agent = "" }) => ({
    name: agent,
    sessions: [],
  }));
  const c = await catalog(
    ":memory:",
    () => true,
    () => there,
  );
  type Reply = Record<string, unknown> & { ok: boolean; id: string; items?: Reply[] };
  /** What an agent does, by its tools alone. */
  const tool = (as: As, operation: string, payload: object = {}, write = true) => {
    const revision = write ? { expectedRevision: c.get().revision } : {};
    const reply = dispatch(
      c.store,
      { projectId: c.id, client: as.client, name: as.agent ?? "", write: true, full: true },
      {
        ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation },
        payload: { ...revision, ...payload },
      },
    ) as Reply;
    expect(reply, `${as.agent}, ${operation}`).toMatchObject({ ok: true });
    return reply;
  };
  const told = (as: As) => (tool(as, "queue", {}, false).items ?? []).filter((r) => r.review);
  const deliver = (as: As, id: string, more: object = {}) => {
    tool(as, "claim", { id });
    const said = { evidence: "a1b2c3", verification: "Tests pass", remaining: "Nothing" };
    return tool(as, "review", { id, note: "Did it", ...said, release: true, ...more });
  };
  /** What the owner finds if they look now. */
  const finds = () => {
    const [projects, now] = [[c.get()], Date.now()];
    const owners = ownersNow(projects, { standard: undefined, there, now });
    const triage = triageRows(projects, { standard: { review: undefined, now }, there });
    const input = { projects, now, owners, triage, standard: undefined };
    const rows = needsYou(input);
    expect(inboxCount(inboxRows(input))).toBe(rows.length);
    return rows.map(({ kind, title }) => `${kind}: ${title}`);
  };
  /** Planner goes through its queue and does what each row says. */
  const check = (sends?: string) => {
    for (const { id, review } of told(lead)) {
      const { says, request } = review as { says: string; request?: string };
      const known = request ? { request } : {};
      const fails = says.startsWith("An agent reported") || id === sends;
      const does = fails
        ? { type: "return", note: "Fix it first" }
        : { type: "close", note: tried };
      c.act({ ...does, id, ...known } as WorkInput, lead);
    }
  };
  try {
    // The owner writes the epic, and Planner what is in it.
    const whole = c.act({
      type: "create",
      fields: { kind: "Epic", title: "Checkout" },
    } as WorkInput);
    const [form, card, mail] = ["Form", "Card", "Mail"].map((title) =>
      c.act(issue(title, { parent: whole, lane: "Now" }), lead),
    ) as [string, string, string];
    const s = c.act({
      type: "session",
      action: {
        ...{ type: "start", objectives: ["Finish the checkout"], timeZone: "America/New_York" },
        coordinator: { kind: "Agent", name: "Planner" },
        length: { type: "minutes", minutes: 600 },
        package: { level: "delegated", items: [whole] },
      },
    } as WorkInput);
    // From here on the owner does nothing but answer what they find.
    for (const [id, who] of [
      [form, "Ann"],
      [card, "Ben"],
      [mail, "Cat"],
    ] as const)
      c.act(dispatchAction(c.item(id), who), lead);
    c.act({ type: "comment", id: form, note: "Start with this one" }, lead);
    expect(finds()).toEqual([]);

    // One is done, one has failed tests, and one needs an answer and finds a bug on the way.
    deliver(ann, form);
    deliver(ben, card, { concerns: ["failed-tests"], verification: "Two tests fail" });
    tool(cat, "claim", { id: mail });
    const bug = tool(cat, "issue", {
      ...{ title: "Total is wrong for none", scope: "Cart", acceptance: "None shows 0" },
      dependencies: [],
    }).id;
    tool(cat, "decide", {
      ...{ id: mail, question: "Text or pictures?", default: "Text", blocks: true },
      options: [{ title: "Text" }, { title: "Pictures" }],
    });
    // What failed is theirs to see until somebody goes on with it, which Planner does at once.
    expect(finds()).toEqual(["decide: Text or pictures?", "verify: Card"]);
    expect(told(lead).map(({ id }) => id)).toEqual([form, card]);
    check();
    expect([form, card].map((id) => c.item(id).stage)).toEqual(["Done", "Doing"]);
    // The bug belongs to what they handed over, so Planner takes it in and gives it out.
    tool(lead, "triage", { id: bug, outcome: "accept", under: whole, note: "It's in the cart" });
    expect(c.item(bug)).toMatchObject({ suggestion: "accepted", parent: whole });
    expect(finds()).toEqual(["decide: Text or pictures?"]);

    // Fixed, it goes to Planner like any other. The question is all that waits for the owner.
    deliver(ben, card);
    deliver(ann, bug);
    check(bug);
    deliver(ann, bug);
    check();
    expect([card, bug].map((id) => c.item(id).stage)).toEqual(["Done", "Done"]);
    expect(finds()).toEqual(["decide: Text or pictures?"]);
    const request = openOn(c.get(), mail).find((r) => r.kind === "decide")?.id;
    const answer = { outcome: "answered", choice: 0, decision: { id: crypto.randomUUID() } };
    c.act({ type: "answer", id: mail, request, ...answer } as WorkInput);
    expect(finds()).toEqual([]);
    const said = { note: "Did it", evidence: "d4e5f6", verification: "Tests pass" };
    tool(cat, "review", { id: mail, ...said, remaining: "Nothing", release: true });
    check();

    // Everything in it is done, so it is Planner's to look at once more as a whole, and to close.
    expect(told(lead)).toMatchObject([{ id: whole, review: { says: leadSays.whole("PS-1") } }]);
    for (const as of [ann, ben, cat]) expect(told(as)).toEqual([]);
    expect(finds()).toEqual([]);
    check();
    expect(c.item(whole).stage).toBe("Done");
    expect(told(lead)).toEqual([]);
    expect(finds()).toEqual([]);
    c.act(during({ type: "finish", id: s }));
    expect(finds()).toEqual([]);
    // All of it says that the owner hasn't checked it, and what failed once.
    const closes = c.get().history.flatMap(({ work: w }) => (w?.type === "close" ? [w] : []));
    expect(closes.map(({ item }) => item.id)).toEqual([form, card, bug, mail, whole]);
    for (const one of closes) expect(one).toMatchObject({ unchecked: true });
    expect(closes[1]).toMatchObject({
      note: `${tried}\n\nHub adds: Ben reported failed tests here before this. The last review reports no problem.`,
    });
  } finally {
    c.store.close();
  }
});

/* Coordinating isn't doing */

test("filing work, claiming it, handing it on and writing on it is no doing once another delivered it", () => {
  for (const level of both) {
    const b = led(level);
    const id = b.act(issue("Trim the oscillator"), planner);
    claim(b, id, planner);
    b.act({ ...progress, id }, planner);
    const worker = { kind: "Agent", name: "Builder" } as const;
    b.act({ type: "handoff", id, worker, note: "Half" }, planner);
    send(b, id);
    expect(openFor(b, id)).toBe("coordinator");
    // Sending it back, saying something and changing its place aren't either.
    back(b, id, planner);
    b.act({ type: "comment", id, note: "Look at the hum" }, planner);
    b.move(id, { priority: "High" }, planner);
    claim(b, id, planner);
    b.act({ type: "release", id, note: "It's yours" }, planner);
    send(b, id, third);
    close(b, id, planner, { request: openOn(b.state.p, id)[0]?.id });
    expect(b.item(id).stage).toBe("Done");
  }
});

test("sending it to review is doing it, by hand as well, and so is a step that is part of it", () => {
  for (const level of both) {
    // Sent by Planner first, then sent back and finished by another agent in the same round.
    const b = led(level);
    const [sent, moved, steps] = ["Trim", "Tune", "Solder"].map((title) => b.act(issue(title))) as [
      string,
      string,
      string,
    ];
    send(b, sent, planner);
    expect(openFor(b, sent)).toBe("owner");
    back(b, sent, third);
    send(b, sent);
    claim(b, moved, planner);
    b.move(moved, { stage: "Review" }, planner);
    b.move(moved, { stage: "Doing" }, planner);
    b.act({ type: "release", id: moved, note: "Go on" }, planner);
    send(b, moved);
    claim(b, steps, planner);
    const step = b.act(issue("Heat the iron", { kind: "Subtask", parent: steps }), planner);
    b.act({ type: "release", id: steps, note: "Go on" }, planner);
    send(b, step, planner);
    send(b, steps);
    for (const id of [sent, moved, steps]) {
      expect(openFor(b, id)).toBe("owner");
      expect(why(() => close(b, id, planner))).toMatch(
        id === steps
          ? /^You did PS-4 yourself, which is part of this, so only the owner closes it\./
          : /^Work can't be closed by the agent that did it\./,
      );
    }
    // Once the owner puts it back to To do a new round begins, and what came before is over.
    b.move(sent, { stage: "To do" });
    const request = send(b, sent);
    close(b, sent, planner, { request });
    expect(b.item(sent).stage).toBe("Done");
  }
});

/* An agent that was asked to look first */

test("a separate checker looks first, and the coordinator is told to wait for it (B138, B156)", () => {
  for (const level of both) {
    const b = led(level);
    const [first, second, last] = ["Trim", "Tune", "Solder"].map((title) => {
      const id = b.act(issue(title, reviewer("Third")));
      return { id, request: send(b, id) };
    }) as [Sent, Sent, Sent];
    for (const { id, request } of [first, second, last]) {
      expect(openFor(b, id)).toBe("Third");
      expect(row(b, id, third)?.review).toEqual({
        ...{ request, by: "Builder (agent, build)" },
        says: `${waitsSays.asked} Pass request: ${request}.`,
      });
      // The coordinator sees it as well, and that there is nothing to do about it yet.
      expect(row(b, id, planner)?.review).toEqual({
        ...{ request, by: "Builder (agent, build)", wait: true, says: leadSays.wait(["Third"]) },
      });
      expect(told(b, id, planner)).toBe(leadSays.wait(["Third"]));
      expect(on(b, id)).toEqual({ kind: "reviewer", name: "Third" });
    }
    expect(needs(b)).toEqual([]);
    // Third's yes closes nothing. It goes on to whoever closes work here.
    pass(b, first.id, first.request, third);
    expect(b.item(first.id).stage).toBe("Review");
    expect(openFor(b, first.id)).toBe("coordinator");
    expect(needs(b)).toEqual([]);
    expect(row(b, first.id, third)?.review).toBeUndefined();
    const passed = openOn(b.state.p, first.id)[0]?.id ?? "";
    expect(row(b, first.id, planner)?.review).toEqual({
      ...{ request: passed, by: "Builder (agent, build)" },
      says: saysTo(level === "delegated" ? "close" : "small", passed),
    });
    close(b, first.id, planner, { request: passed });
    // Or it sends it back, and nothing waits any more.
    back(b, second.id, third, { request: second.request });
    expect([b.item(second.id).stage, on(b, second.id)]).toEqual(["Doing", undefined]);
    // Hub refuses the coordinator no earlier close, since the owner trusts it. That ends the review.
    close(b, last.id, planner, { request: last.request });
    expect(b.request(last.request).resolution).toMatchObject({
      outcome: "approved",
      by: { agent: "Planner" },
    });
    expect(refusal(() => pass(b, last.id, last.request, third)).why).toBe(
      "Planner has already closed this, so there is nothing left to review.",
    );
    expect([first, last].map(({ id }) => b.item(id).stage)).toEqual(["Done", "Done"]);
    expect(needs(b)).toEqual([]);
  }
});
type Sent = { id: string; request: string };

test("the coordinator goes on once a checker is silent or has worked on it, and is told why (B89, B156)", () => {
  for (const level of both) {
    const b = led(level);
    const id = b.act(issue("Trim", reviewer("Third")));
    const request = send(b, id);
    const close1 = saysTo(level === "delegated" ? "close" : "small", request);
    const review = () => row(b, id, planner)?.review;
    // Hub has heard from both, or doesn't know yet who is there.
    for (const there of [here("Planner", "Third"), undefined]) {
      b.state.there = there;
      expect(review()).toMatchObject({ wait: true, says: leadSays.wait(["Third"]) });
    }
    for (const [there, away] of [
      [silent(b.state.now, "Third"), "Hub hasn't heard from it lately"],
      [[], "it isn't connected"],
    ] as const) {
      b.state.there = [...here("Planner"), ...there];
      expect(review()).toEqual({
        ...{ request, by: "Builder (agent, build)" },
        says: `${close1} Third was asked to review this, but ${away}.`,
      });
      expect(why(() => close(b, id, planner))).toContain("You needn't wait for it: close this");
    }
    // Of two it waits for the one that is there, by name.
    b.act({ type: "ask", id, kind: "review", for: "Scout" } as WorkInput, planner);
    b.state.there = here("Planner", "Scout");
    expect(review()).toMatchObject({ wait: true, says: leadSays.wait(["Scout"]) });
    b.state.there = here("Planner", "Scout", "Third");
    expect(review()).toMatchObject({ wait: true, says: leadSays.wait(["Third", "Scout"]) });
    expect(why(() => close(b, id, planner))).toContain("still open. Wait for them first. Only if");
  }
  // One that worked on it since can't check it any more, so nobody waits for that.
  const b = led();
  const id = b.act(issue("Trim", reviewer("Third")));
  const step = b.act(issue("Heat the iron", { kind: "Subtask", parent: id }), third);
  claim(b, step, third);
  const request = send(b, id);
  expect(row(b, id, planner)?.review).toMatchObject({ wait: true });
  b.act({ type: "review", id: step, note: "Hot", release: true } as WorkInput, third);
  expect(row(b, id, third)?.review).toBeUndefined();
  expect(row(b, id, planner)?.review).toEqual({
    ...{ request, by: "Builder (agent, build)" },
    says: `${saysTo("close", request)} Third was asked to review this, but worked on it since.`,
  });
  expect(why(() => close(b, id, planner))).toContain("You needn't wait for it: close this");
  close(b, id, planner, { request });
  expect(b.item(id).stage).toBe("Done");
});

test("the coordinator's own work waits for the agent it names while Hub hears from that one, then it's the owner's", () => {
  for (const level of both)
    for (const chosen of ["before", "after"]) {
      const b = led(level);
      if (chosen === "after") b.act(choose(null, "delegated"));
      const [first, second] = ["Trim", "Tune"].map((title) => {
        const id = b.act(issue(title, reviewer("Third")));
        return { id, request: send(b, id, planner) };
      }) as [Sent, Sent];
      // The same when the owner chooses while the review is open.
      if (chosen === "after") b.act(choose("Planner", level));
      for (const { id, request } of [first, second]) {
        expect(on(b, id)).toEqual({ kind: "reviewer", name: "Third" });
        expect(row(b, id, third)?.review).toMatchObject({ request });
        expect(row(b, id, planner)?.review).toBeUndefined();
        expect(refusal(() => close(b, id, planner, { request })).reason).toBe("forbidden");
        expect(refusal(() => close(b, id, third, { request })).reason).toBe("forbidden");
      }
      expect(needs(b)).toEqual([]);
      // Its yes takes this work to the owner, since nobody else is left to close it.
      pass(b, first.id, first.request, third);
      expect(openFor(b, first.id)).toBe("owner");
      expect(refusal(() => close(b, first.id, planner)).reason).toBe("forbidden");
      // Hub hasn't heard from Third for hours, so nobody is left to look at the other one.
      b.state.there = here("Planner");
      expect(on(b, second.id)).toEqual({ kind: "silent", name: "Third" });
      expect(needs(b)).toEqual(["Trim", "Tune"]);
      b.state.there = here("Planner", "Third");
      expect(needs(b)).toEqual(["Trim"]);
      // The owner needn't wait for it either.
      close(b, second.id, owner, { request: second.request });
      expect(b.item(second.id).stage).toBe("Done");
    }
});

test("others' work that names a silent agent is the coordinator's, and the owner's when both are silent", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator", reviewer("Third")));
  send(b, id);
  const now = (...names: string[]) => {
    b.state.there = here(...names);
    const waits = on(b, id);
    expect(needs(b)).toEqual(waits && onOwner(waits) ? ["Trim the oscillator"] : []);
    return waits;
  };
  expect(now("Third")).toEqual({ kind: "reviewer", name: "Third" });
  expect(now("Planner")).toEqual({ kind: "coordinator", name: "Planner" });
  expect(now()).toEqual({ kind: "silent", name: "Planner" });
  // Before Hub has said who is there, nobody is called silent.
  b.state.there = undefined;
  expect(on(b, id)).toEqual({ kind: "reviewer", name: "Third" });
  // On hold it waits for nobody, and with nobody chosen it is the owner's for the one it names (B89).
  b.state.there = [];
  b.act({ type: "hold", id, reason: "Not yet" });
  expect(needs(b)).toEqual([]);
  b.act({ type: "unhold", id });
  b.act(choose(null, "delegated"));
  expect(now()).toEqual({ kind: "silent", name: "Third" });
  expect(now("Third")).toBeUndefined();
});

test("work that is sent while nobody is there to look at it first goes to the owner at once", () => {
  for (const level of both) {
    const b = led(level);
    const sends = (as: As, ...names: string[]) => {
      b.state.there = here(...names);
      const id = b.act(issue("Trim", reviewer("Third")));
      send(b, id, as);
      return openFor(b, id);
    };
    expect(sends(planner, "Planner", "Third")).toBe("Third");
    expect(sends(planner, "Planner")).toBe("owner");
    // Others' work the coordinator may settle, so that waits as long as either of them is there.
    expect(sends(builder, "Third")).toBe("Third");
    expect(sends(builder, "Planner")).toBe("Third");
    expect(sends(builder)).toBe("owner");
  }
});

/* An epic or a milestone */

test("the coordinator closes an epic or a milestone once everything in it is done, and finds it once", () => {
  for (const level of both)
    for (const kind of ["Epic", "Milestone"] as const) {
      const b = led(level);
      const whole = b.act(
        { type: "create", fields: { kind, title: "Audio" } } as WorkInput,
        planner,
      );
      const place = kind === "Epic" ? { parent: whole } : { milestone: whole };
      const [first, second, last] = ["Trim", "Tune", "Solder"].map((title) =>
        b.act(issue(title, place), planner),
      ) as [string, string, string];
      const finish = (id: string, as: As) => {
        send(b, id, as);
        close(b, id, as === planner ? owner : planner, { request: openOn(b.state.p, id)[0]?.id });
      };
      finish(first, builder);
      finish(second, planner);
      expect(row(b, whole, planner)).toBeUndefined();
      expect(why(() => close(b, whole, planner))).toBe(
        "PS-4 is still open under this. Close it once everything there is done or put away.",
      );
      // What the owner puts away is out of it.
      b.act({ type: "dismiss", id: last });
      expect(row(b, whole, planner)?.review).toEqual({
        by: null,
        says: "Everything under PS-1 is done. Review it as a whole, then close it, or leave it to the owner. Close it with a note that says what you checked. To leave it, claim it and send it with review.",
      });
      const mine = queueFor([b.state.p], "Planner", planner.client, undefined, +b.state.now, {
        full: true,
      });
      expect(mine.map(({ id }) => id)).toEqual([whole]);
      expect(on(b, whole)).toEqual({ kind: "coordinator", name: "Planner" });
      expect(needs(b)).toEqual([]);
      for (const as of [builder, third]) {
        expect(row(b, whole, as)).toBeUndefined();
        expect(why(() => close(b, whole, as))).toMatch(
          /^Only Planner or the owner closes work here/,
        );
      }
      close(b, whole, planner);
      expect(b.item(whole).stage).toBe("Done");
      expect(row(b, whole, planner)).toBeUndefined();
      // Without the choice an epic goes as before: no row, and not from To do.
      const c = bench();
      c.act(choose(undefined, level));
      c.state.coordinator = true;
      const old = c.act({ type: "create", fields: { kind, title: "Audio" } } as WorkInput);
      const piece = c.act(issue("Trim", kind === "Epic" ? { parent: old } : { milestone: old }));
      close(c, piece, owner, { request: send(c, piece) });
      expect(row(c, old, planner)).toBeUndefined();
      expect(refusal(() => close(c, old, planner)).reason).toBeDefined();
    }
});

test("an epic is the owner's when the coordinator did all of it, wants them to look, or is silent", () => {
  const b = led();
  const [mine, shared, marked] = ["Audio", "Video", "Docs"].map((title) => {
    const whole = b.act(epic(title));
    return [whole, b.act(issue(`${title}, part one`, { parent: whole }))];
  }) as [[string, string], [string, string], [string, string]];
  // It did every piece, so nobody but the owner has looked at any of it.
  send(b, mine[1], planner);
  close(b, mine[1], owner, { request: openOn(b.state.p, mine[1])[0]?.id });
  expect(why(() => close(b, mine[0], planner))).toBe(wholeWords.own);
  expect(row(b, mine[0], planner)).toBeUndefined();
  expect(on(b, mine[0])).toEqual({ kind: "owner", name: "Planner" });
  expect(needs(b)).toEqual(["Audio"]);
  close(b, mine[0], owner);
  // Planner can't tell, and leaves it to them. It counts once, and is out of Planner's queue.
  close(b, shared[1], planner, { request: send(b, shared[1]) });
  b.state.there = here("Third");
  expect(on(b, shared[0])).toEqual({ kind: "silent", name: "Planner" });
  expect(needs(b)).toEqual(["Video"]);
  b.state.there = here("Planner", "Third");
  expect(needs(b)).toEqual([]);
  send(b, shared[0], planner);
  expect(needs(b)).toEqual(["Video"]);
  expect(row(b, shared[0], planner)?.review).toBeUndefined();
  expect(why(() => close(b, shared[0], planner))).toMatch(/^Planner left this to the owner/);
  // Sent back, it is nobody's to close until something in it has changed.
  back(b, shared[0], owner, { request: openOn(b.state.p, shared[0])[0]?.id });
  expect([row(b, shared[0], planner)?.review, needs(b)]).toEqual([undefined, []]);
  // The hard limits hold for an epic like for anything else.
  b.act({ type: "ownerCheck", id: marked[0], on: true });
  close(b, marked[1], planner, { request: send(b, marked[1]) });
  expect(why(() => close(b, marked[0], planner))).toMatch(/^The owner wants to review this item/);
  expect(needs(b)).toEqual(["Docs"]);
});

/* What the coordinator left to the owner */

test("what the coordinator left to the owner stays theirs until they answer, whatever changes since", () => {
  const changes: [string, (b: Bench, s: string) => void][] = [
    ["the session ends", (b, s) => b.act(during({ type: "finish", id: s }))],
    ["its time is over", (b) => (b.state.now = later(5))],
    ["they check more", (b) => b.act(choose("Planner", "checkpoints"))],
    ["they choose another", (b) => b.act(choose("Third", "delegated"))],
  ];
  for (const [what, change] of changes) {
    const b = led("checkpoints");
    const id = b.act(issue("Trim the oscillator"));
    const inside = what.includes("session") || what.includes("time");
    let s = "";
    if (inside) s = b.act(session([id], "delegated", "Planner"));
    else b.act(choose("Planner", "delegated"));
    pass(b, id, send(b, id), planner);
    change(b, s);
    for (const as of [planner, third, builder])
      expect(refusal(() => close(b, id, as)).reason, `${what}, ${as.agent}`).toBe("forbidden");
    expect(openFor(b, id), what).toBe("owner");
    expect(needs(b), what).toEqual(["Trim the oscillator"]);
    // Their answer ends it. What is sent after that goes the usual way.
    back(b, id, owner, { request: openOn(b.state.p, id)[0]?.id });
    b.act(choose("Planner", "delegated"));
    close(b, id, planner, { request: send(b, id) });
    expect(b.item(id).stage, what).toBe("Done");
  }
});

/* A bug found on the way */

/* When a session ends */

/** Fixer coordinates four hours on some work, in a project where any agent with full access checks. */
const inSession = (level: ReviewLevel = "delegated") => {
  const b = bench();
  b.act(choose(undefined, "delegated"));
  b.state.coordinator = true;
  b.state.there = here("Fixer", "Third");
  const ids = [
    b.act(issue("Trim the oscillator")),
    b.act(issue("Tune the filter", reviewer("Third"))),
  ];
  const whole = b.act(epic("Checkout"));
  const piece = b.act(issue("Cart", { parent: whole }));
  const s = b.act(session([...ids, piece], level));
  return { b, ids, whole, piece, s };
};
const fixer: As = { client: "f/fix", agent: "Fixer", full: true };
const waited =
  "This waited for the owner when the work session ended, and they haven't answered yet";
/** What counts as the owner's: their own checks, and what an agent was to check. */
const counted = (b: Bench) => {
  const at = { standard: b.state.standard, there: b.state.there ?? [], now: +b.state.now };
  const projects = [b.state.p];
  return needsYou({ projects, owners: ownersNow(projects, at), now: at.now }).map((r) => r.itemId);
};

test("what waited for the owner when the session ended stays theirs until they answer", () => {
  const ends = [
    ({ b }: ReturnType<typeof inSession>) => {
      b.state.now = later(5);
    },
    ({ b, s }: ReturnType<typeof inSession>) => b.act(during({ type: "finish", id: s })),
  ];
  /** Why it was theirs: the coordinator did it, was silent as it was sent, or a problem came with it. */
  const reasons = [
    (b: Bench, id: string) => send(b, id, fixer),
    (b: Bench, id: string) => {
      b.state.there = here("Third");
      send(b, id);
    },
    (b: Bench, id: string) => send(b, id, builder, { concerns: ["failed-tests"] }),
  ];
  for (const end of ends)
    for (const reason of reasons) {
      const all = inSession();
      const {
        b,
        ids: [id = ""],
      } = all;
      reason(b, id);
      expect(counted(b)).toEqual([id]);
      end(all);
      b.state.there = here("Fixer", "Third");
      expect(counted(b)).toEqual([id]);
      for (const as of [third, fixer, planner]) {
        expect(why(() => close(b, id, as))).toContain("so no agent closes it.");
        expect(row(b, id, as)?.review).toBeUndefined();
      }
      // Nor does it leave them by being done again, whoever does that and whatever is chosen since.
      back(b, id, third);
      send(b, id);
      expect(openFor(b, id)).toBe("owner");
      b.act(choose("Planner", "delegated"));
      b.act(session([id]));
      expect(why(() => close(b, id, fixer))).toContain("so no agent closes it.");
      expect(counted(b)).toEqual([id]);
      // Once they have answered it goes by the settings like any other, and is begun anew here.
      back(b, id, owner);
      b.move(id, { stage: "To do" });
      send(b, id);
      expect(openFor(b, id)).toBe("coordinator");
      expect(counted(b)).toEqual([]);
      close(b, id, fixer, { request: openOn(b.state.p, id)[0]?.id });
    }
});

test("work a silent coordinator never came for is the owner's when the session ends, and says why", () => {
  const {
    b,
    ids: [id = "", named = ""],
    piece,
  } = inSession();
  send(b, id);
  // Fixer did this one, and Third was to look at it first.
  send(b, named, fixer);
  expect([openFor(b, id), openFor(b, named)]).toEqual(["coordinator", "Third"]);
  expect(counted(b)).toEqual([]);
  // Nobody has written anything since, for hours.
  b.act({ type: "session", action: extended(b, 9) } as WorkInput);
  b.state.now = later(8);
  b.state.there = [];
  expect(on(b, id)?.kind).toBe("silent");
  expect(counted(b).sort()).toEqual([id, named].sort());
  b.state.now = later(10);
  expect(counted(b).sort()).toEqual([id, named].sort());
  // They are back, and it stays the owner's.
  b.state.there = here("Fixer", "Third");
  expect(on(b, id)).toEqual({ kind: "ended", name: "Fixer" });
  expect(on(b, named)).toEqual({ kind: "ended", name: "Fixer" });
  expect(counted(b).sort()).toEqual([id, named].sort());
  const [request] = openOn(b.state.p, id);
  expect(why(() => close(b, id, third, { request: request?.id }))).toContain(waited);
  expect(row(b, id, third)?.review).toMatchObject({
    says: expect.stringContaining("Only the owner closes it now."),
  });
  // Handed to them it is a check of their own, and what they weren't given goes by the project.
  pass(b, id, request?.id ?? "", third);
  expect(openFor(b, id)).toBe("owner");
  send(b, piece);
  expect(openFor(b, piece)).toBe("coordinator");
  close(b, piece, third, { request: openOn(b.state.p, piece)[0]?.id });
  expect(b.item(piece).stage).toBe("Done");
});
/** The session as it stands, with its end this many hours after the start. */
const extended = (b: Bench, hours: number) => {
  const s = b.state.p.history.flatMap(({ work: w }) => (w?.type === "session" ? w.session : []));
  const now = s.at(-1);
  return { type: "extend", id: now?.id, was: now?.end, end: later(hours).toISOString() };
};

test("work the coordinator still had to check goes by the project when the session ends", () => {
  for (const after of ["delegated", "checkpoints", "hands-on"] as const) {
    const {
      b,
      ids: [id = ""],
    } = inSession();
    if (after !== "delegated") b.act(choose(undefined, after));
    // Fixer is at work here, so it was never the owner's to do.
    const request = send(b, id);
    b.state.now = later(3);
    b.act({ type: "comment", id, note: "I'll look at this next" }, fixer);
    expect(counted(b)).toEqual([]);
    b.state.now = later(5);
    const [open] = openOn(b.state.p, id);
    expect(open?.id).toBe(request);
    if (after === "delegated") {
      expect(on(b, id)).toBeUndefined();
      expect(counted(b)).toEqual([]);
    } else {
      // The owner checks it there, so it is counted now, and says that the session has ended.
      expect(on(b, id)).toEqual({ kind: "ended", name: "Fixer" });
      expect(counted(b)).toEqual([id]);
    }
    if (after === "hands-on") expect(why(() => close(b, id, third, { request }))).toBeDefined();
    else close(b, id, third, { request });
  }
});

test("an epic the coordinator did all of stays the owner's when the session ends", () => {
  for (const by of [fixer, builder]) {
    const { b, whole, piece } = inSession();
    b.act(during({ type: "finish", id: sessionOf(b) }));
    b.act(session([whole]));
    send(b, piece, by);
    b.act(by === fixer ? pick(b, piece) : closing(b, piece), by === fixer ? owner : fixer);
    expect(on(b, whole)?.kind).toBe(by === fixer ? "owner" : "coordinator");
    b.state.now = later(3);
    b.act({ type: "comment", id: whole, note: "Nearly there" }, fixer);
    b.state.now = later(5);
    expect(counted(b)).toEqual(by === fixer ? [whole] : []);
    const done = { ...fieldsOf(b.item(whole)), stage: "Done" };
    const finish = () => b.act({ type: "edit", id: whole, fields: done } as WorkInput, third);
    if (by === fixer) expect(why(finish)).toContain(waited);
    // Any other goes by the settings again, where an agent has to have worked on it first.
    else expect(why(finish)).toContain("Nobody has worked on this yet");
  }
});
const sessionOf = (b: Bench) => extended(b, 1).id ?? "";
const pick = (b: Bench, id: string) =>
  ({ type: "close", id, request: openOn(b.state.p, id)[0]?.id }) as WorkInput;
const closing = (b: Bench, id: string) => ({ ...pick(b, id), note: tried }) as WorkInput;

test("in a Delegated package its coordinator takes in a report that belongs there, and nothing else", () => {
  const filed = (b: Bench, origin: "report" | "idea" = "report") =>
    b.act(issue("It hums", {}, { suggest: true, origin }), builder);
  const taken = (b: Bench, id: string, under: string | undefined, as: As = planner) => {
    const into = under === undefined ? {} : { under };
    b.act({ type: "triage", id, outcome: "accept", note: "It's real", ...into } as WorkInput, as);
    return b.item(id).suggestion;
  };
  const start = (project: ReviewLevel, level: ReviewLevel = "delegated", pick = false) => {
    const b = led(project, "Fixer");
    b.state.there = here("Planner", "Third", "Fixer");
    const audio = b.act(epic("Audio"));
    const id = b.act(issue("Trim the oscillator", { parent: audio }));
    b.act(session([pick ? id : audio], level, "Planner"));
    return { b, audio, id };
  };
  // The level where it goes to decides, and not the one where it waits.
  for (const project of ["hands-on", "checkpoints", "delegated"] as const) {
    const { b, audio } = start(project);
    const bug = filed(b);
    expect(taken(b, bug, audio), project).toBe("accepted");
    close(b, bug, planner, { request: send(b, bug) });
    expect(b.item(bug).stage, project).toBe("Done");
  }
  const picked = start("checkpoints", "delegated", true);
  expect(taken(picked.b, filed(picked.b), picked.id)).toBe("accepted");
  // An idea is a wish for more work, so it is the owner's. So is all that goes anywhere else.
  const { b, audio } = start("checkpoints");
  expect(taken(b, filed(b, "idea"), audio)).toBe("open");
  expect(taken(b, filed(b), undefined)).toBe("open");
  expect(taken(b, filed(b), audio, third)).toBe("open");
  const strict = start("checkpoints", "checkpoints");
  expect(taken(strict.b, filed(strict.b), strict.audio)).toBe("open");
  // Nor what has been put to the owner already.
  const asked = filed(b);
  b.act({ type: "triage", id: asked, outcome: "accept", note: "Yours", leave: true }, third);
  expect(taken(b, asked, audio)).toBe("open");
  // Once the session is over it is as anywhere else.
  const late = filed(b);
  b.state.now = later(5);
  expect(taken(b, late, audio)).toBe("open");
});

/* A problem that was reported */

test("work with a problem is the owner's, and in Delegated the coordinator's again once it comes back fixed", () => {
  for (const level of both) {
    const b = led(level);
    const id = b.act(issue("Trim the oscillator"));
    const failed = { concerns: ["failed-tests", "security"] };
    send(b, id, builder, failed);
    expect(openFor(b, id)).toBe("owner");
    expect(needs(b)).toEqual(["Trim the oscillator"]);
    // Planner is told, closes nothing, and can have it fixed.
    expect(row(b, id, planner)?.review).toEqual({
      by: "Builder (agent, build)",
      says: leadSays.problem("failed tests and a security-sensitive change"),
    });
    expect(row(b, id, third)?.review).toBeUndefined();
    expect(why(() => close(b, id, planner))).toMatch(/If it has to be fixed first, return it/);
    back(b, id, planner);
    expect(needs(b)).toEqual([]);
    // The same problem again is the owner's again.
    send(b, id, builder, { concerns: ["security"] });
    expect(refusal(() => close(b, id, planner)).reason).toBe("forbidden");
    back(b, id, planner);
    const request = send(b, id);
    // At Checkpoints it stays the owner's until they answer, whoever sent it back (B155).
    if (level === "checkpoints") {
      expect(openFor(b, id)).toBe("owner");
      expect(needs(b)).toEqual(["Trim the oscillator"]);
      expect(why(() => close(b, id, planner))).toBe(
        "Builder reported a security-sensitive change here, and the owner hasn't answered yet, so no agent closes it. It is already in review for them.",
      );
      close(b, id, owner, { request: openOn(b.state.p, id)[0]?.id });
      expect(b.item(id).stage).toBe("Done");
      continue;
    }
    expect(openFor(b, id)).toBe("coordinator");
    const fixed =
      "Builder reported failed tests and a security-sensitive change here, so check that it's fixed.";
    expect(told(b, id, planner)).toContain(fixed);
    close(b, id, planner, { request });
    expect(b.item(id).stage).toBe("Done");
    // The owner reads later what it was, in words that aren't Planner's.
    expect(note(b).note).toBe(
      `${tried}\n\nHub adds: Builder reported failed tests and a security-sensitive change here before this. The last review reports no problem.`,
    );
  }
  // Where the owner chose nobody this goes as before: it is theirs until they answer.
  const c = bench();
  c.act(choose(undefined, "delegated"));
  c.state.coordinator = true;
  const id = c.act(issue("Trim the oscillator"));
  send(c, id, builder, { concerns: ["failed-tests"] });
  expect(row(c, id, planner)?.review).toBeUndefined();
  back(c, id, third);
  send(c, id);
  expect(openFor(c, id)).toBe("owner");
  expect(refusal(() => close(c, id, planner)).reason).toBe("forbidden");
  close(c, id, owner, { request: openOn(c.state.p, id)[0]?.id });
  expect(note(c).note).toBe(tried);
});

/* What is said, and by whom */

test("what the coordinator only filed or began it is told it may check once another agent has sent it", () => {
  for (const level of both) {
    const b = led(level);
    const id = b.act(issue("Trim the oscillator"), planner);
    const says = (as: As) => told(b, id, as);
    expect(says(planner)).toBe(ledWords[level === "delegated" ? "begunDelegated" : "begunSmall"]);
    b.move(id, reviewer("Third"));
    expect(says(builder)).toBe(
      `This names Third to look at it first. ${ledWords[level]("Planner")}`,
    );
    send(b, id, planner);
    // It waits for Third, and Planner isn't told that it could close it then.
    expect(says(planner)).toBe(ledWords.ownWaits("Third"));
    expect(says(third)).toMatch(/^You were asked to review this/);
    back(b, id, third);
    send(b, id, builder, { concerns: ["failed-tests"] });
    back(b, id, planner);
    b.move(id, { reviewer: null, stage: "To do" });
    send(b, id, builder, { concerns: ["failed-tests"] });
    expect(says(planner)).toBe(leadSays.problem("failed tests"));
    back(b, id, planner);
    send(b, id);
    // In Delegated it is told what to look at, and at Checkpoints that it's still the owner's.
    if (level === "delegated")
      expect(says(planner)).toContain(leadSays.fixed(["Builder reported failed tests"]));
    else expect(says(planner)).toMatch(/^This is with the owner for review/);
  }
});

/* The clock, and the owner's own words */

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());
test("after a clock that jumped, list and the limit agree on whether the package holds", async () => {
  const c = await catalog(
    ":memory:",
    () => true,
    () => here("Fixer"),
  );
  vi.setSystemTime("2026-12-24T09:00:00Z");
  const id = c.act(issue("Trim the oscillator"));
  c.act(session([id]));
  const reads = () => {
    const as = { client: third.client, name: "Third", write: true, full: true };
    const said = dispatch(
      c.store,
      { projectId: c.id, ...as },
      { schemaVersion: 1, requestId: crypto.randomUUID(), operation: "list", payload: {} },
    ) as unknown as { workSession: object; items: { coordinator?: string }[] };
    return ["package" in said.workSession, said.items[0]?.coordinator];
  };
  expect(reads()).toEqual([true, "Fixer"]);
  // Someone writes while the clock is wrong, which ends the session for good.
  vi.setSystemTime("2027-03-01T09:00:00Z");
  c.act({ type: "comment", id, note: "It's March" }, third);
  vi.setSystemTime("2026-12-24T10:00:00Z");
  expect(reads()).toEqual([false, undefined]);
  c.store.close();
});

test("the owner is told in their own words that somebody is working on something, and not in the agents'", () => {
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  claim(b, id, builder);
  b.act({ type: "review", id, note: "Ready" }, builder);
  expect(refusal(() => close(b, id, owner))).toEqual({ reason: "claimed" });
  expect(refusal(() => close(b, id, planner))).toMatchObject({ reason: "claimed" });
  expect(why(() => close(b, id, third))).toBe(only());
});
