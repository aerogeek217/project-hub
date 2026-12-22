import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import { answerWords, Outbox } from "../packages/core/answers";
import { type Check, checksOf, spotChecks, wentWords } from "../packages/core/checks";
import { Drafts } from "../packages/core/drafts";
import { pictureWords } from "../packages/core/images";
import { landed } from "../packages/core/now";
import { openOn, spotOn } from "../packages/core/requests";
import { criteriaOf, reportedIn } from "../packages/core/wholeCheck";
import {
  type As,
  asBuilder,
  asCoordinator,
  bench,
  builder,
  issue,
  now,
  owner,
  texts,
} from "./fixtures/requirements";

/* What the owner's screens say of a spot check, and what they do with what is typed in one (B63). */

type Bench = ReturnType<typeof bench>;
const day = 86_400_000;
const third: As = { client: "d/one", agent: "Third" };
const alone = (b: Bench, request: string): Check => ({
  requests: [b.request(request)],
  requirements: [],
  closes: [],
});
/** A project left to agents, with one piece an agent closed and Hub picked. */
function picked(cites: string[] = [], b = bench()) {
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const id = b.act(issue("Trim the oscillator", {}, cites.length ? { cites } : {}));
  b.deliver(id);
  return { b, id, spot: close(b, id) };
}
const close = (b: Bench, id: string, as = asCoordinator) =>
  b.act({ type: "close", id, note: "Played it for an hour" }, as);
const shown = (b: Bench, id: string) => {
  const r = spotOn(b.state.p, id);
  if (!r) throw Error("Not picked");
  return r.id;
};

test("the row the owner has open stays past the two weeks, and no other does", () => {
  const { b, spot } = picked();
  const { p } = b.state;
  const late = now.getTime() + 14 * day;
  const id = `${p.id}:${spot}`;
  expect(spotChecks([p], late)).toEqual([]);
  expect(spotChecks([p], late, `${p.id}:other`)).toEqual([]);
  expect(spotChecks([p], late, id).map((r) => r.id)).toEqual([id]);
  // Not once it is answered.
  b.act({ type: "close", id: b.request(spot).on, request: spot });
  expect(spotChecks([b.state.p], late, id)).toEqual([]);
});

test("a spot check is said to have left its list only once it has", () => {
  const { b, spot } = picked();
  const at = now.getTime();
  const said = (ms?: number) => wentWords(b.state.p, b.request(spot), false, ms).text;
  const rest = "You can still check it on the work itself.";
  expect(said(at + 60_000)).toBe(`PS-1 isn't listed here. ${rest}`);
  expect(said(at + 14 * day - 1)).toBe(`PS-1 isn't listed here. ${rest}`);
  expect(said(at + 14 * day)).toBe(`PS-1 left this list after 14 days. ${rest}`);
});

test("what became of a check leads to the spot check that came after it", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const id = b.act(issue("Trim the oscillator"));
  const check = b.deliver(id);
  const went = (request: string) => wentWords(b.state.p, b.request(request), true);
  // The owner was on its check when an agent closed the work.
  const first = close(b, id);
  expect(went(check)).toEqual({
    text: "Closed by Coordinator, not checked by you.",
    next: first,
  });
  // Another one reopens it, and it goes round again.
  b.move(id, { stage: "Doing" }, third);
  expect(went(first)).toEqual({ text: "Third reopened PS-1 first." });
  const again = b.deliver(id);
  expect(went(first)).toEqual({ text: "Builder sent PS-1 for review again.", next: again });
  const second = close(b, id);
  expect(second).not.toBe(first);
  expect(went(first)).toEqual({ text: "Coordinator closed PS-1 again.", next: second });
});

test("what the owner wrote goes to the next check of the work, spot check or not", () => {
  const b = bench();
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const id = b.act(issue("Trim the oscillator"));
  const check = b.deliver(id);
  const drafts = new Drafts();
  const said = { form: "fail" as const, wrong: "It drifts" };
  drafts.keep(check, said);
  const first = close(b, id);
  expect(drafts.of(b.state.p, alone(b, first))).toEqual(said);
  b.move(id, { stage: "Doing" }, third);
  const again = b.deliver(id);
  expect(drafts.of(b.state.p, alone(b, again))).toEqual(said);
  expect([drafts.peek(check), drafts.peek(first)]).toEqual([undefined, undefined]);
});

test("an answer to a spot check that comes to nothing says why, and leads back to it", async () => {
  const { b, id, spot } = picked();
  const replies = ["storage", "written"];
  const outbox = new Outbox({
    send: async (_p, action, requestId) => {
      if (replies.shift() === "storage") return { ok: false, reason: "storage" };
      b.act(action, owner, requestId);
      return { ok: true, project: b.state.p };
    },
    project: () => b.state.p,
    reload: async () => {},
    saved: () => {},
    changed: () => {},
    leave: () => {},
  });
  const bug = { id: crypto.randomUUID(), title: "It drifts" };
  const fail = { type: "return" as const, id, request: spot, note: "It drifts", bug };
  const said = () => outbox.list().map((e) => answerWords(e, b.state.p));
  outbox.post(b.state.p, { id: crypto.randomUUID(), request: spot, action: fail });
  await outbox.flush();
  expect(said()).toEqual([
    {
      text: "Couldn't confirm your answer was saved.",
      open: { request: spot, label: "Open" },
      retry: true,
    },
  ]);
  // Before they try again another agent takes the work back in hand.
  b.move(id, { stage: "Doing" }, third);
  b.act({ type: "claim", id, worker: { kind: "Agent", name: "Third" } }, third);
  outbox.retry(spot);
  await outbox.flush();
  expect(said()).toEqual([
    {
      text: "Third reopened PS-1 first, so your answer wasn't saved. Your note is kept.",
      // What they wrote is there to copy, since the work has no check to put it in.
      open: { request: spot, label: "Open" },
      retry: false,
    },
  ]);
  expect(b.item(id)).toMatchObject({ stage: "Doing", worker: { name: "Third" } });
});

test("the pictures of a spot check that nobody answered say when Hub deleted them", () => {
  const { b, id, spot } = picked();
  const at = now.getTime();
  const r = b.request(spot);
  // Its work is closed, so no agent sends another one.
  expect(pictureWords("gone", false, r, at + 21 * day - 1)).toEqual({
    text: "This picture is gone.",
  });
  expect(pictureWords("gone", false, r, at + 21 * day)).toEqual({
    text: "This picture is gone. Hub deletes the pictures of a spot check 21 days after the work was closed.",
  });
  b.act({ type: "close", id, request: spot });
  expect(pictureWords("gone", true, r, at + 21 * day).text).toBe(
    "This picture is gone. Hub deletes pictures 7 days after an answer.",
  );
  expect(pictureWords("unreadable", false, r, at)).toEqual(pictureWords("unreadable", false));
});

test("a spot check shows what its worker said of the criteria, and nobody else's word", () => {
  const b = bench();
  const [tune, quiet] = [
    b.need("Stay in tune", { criteria: texts("From cold", "For an hour") }),
    b.need("Quiet when idle", { criteria: texts("No hum") }),
  ];
  const other = b.act(issue("Shield the coil", {}, { cites: [tune, quiet] }));
  const id = b.act(issue("Trim the oscillator", {}, { cites: [tune, quiet] }));
  b.act({ type: "level", level: "delegated" });
  b.state.pick = true;
  const send = (on: string, criteria: object[], as: As) => {
    b.act({ type: "claim", id: on, worker: { kind: "Agent", name: as.agent ?? "" } }, as);
    const review = { type: "review", id: on, note: "Ready", release: true, verify: { criteria } };
    return b.act(review as WorkInput, as);
  };
  send(other, [{ requirement: tune, criterion: 1, met: "no" }], third);
  send(id, [{ requirement: tune, criterion: 2, met: "yes", evidence: "2 cents" }], asBuilder);
  const spot = close(b, id);
  const said = reportedIn(b.state.p, b.request(spot));
  expect(said.map(({ view }) => view.record.id)).toEqual([tune]);
  expect(said[0]?.criteria).toEqual([
    {
      n: 2,
      text: "For an hour",
      reports: [
        {
          key: "PS-2",
          who: "Builder",
          said: "yes",
          text: "Builder says it's met",
          evidence: "2 cents",
        },
      ],
    },
  ]);
  // The other piece is asked with the requirement, and what this one said is there as well.
  const [whole] = checksOf(b.state.p).filter((one) => one.requirements.length);
  expect(whole?.requests.map((r) => r.on)).toEqual([other]);
  const view = whole?.requirements.find((one) => one.record.id === tune);
  expect(whole && view && criteriaOf(b.state.p, whole, view)[1]?.reports).toHaveLength(1);
});

test("Landed says of a picked close whose it was, and whether the owner looked", () => {
  const { b, id, spot } = picked();
  const row = () => landed([b.state.p], now.getTime() + 60_000).rows[0];
  expect(row()).toMatchObject({ unchecked: "Coordinator", spot });
  expect(row()?.checked).toBeUndefined();
  b.act({ type: "close", id, request: spot });
  expect(row()).toMatchObject({ checked: "Coordinator" });
  expect([row()?.unchecked, row()?.spot]).toEqual([undefined, undefined]);
  // Failed, it hasn't landed at all.
  const other = picked();
  const bug = { id: crypto.randomUUID(), title: "It drifts" };
  other.b.act({ type: "return", id: other.id, request: other.spot, note: "It drifts", bug });
  expect(landed([other.b.state.p], now.getTime() + 60_000).rows).toEqual([]);
  expect(openOn(other.b.state.p, other.id)).toEqual([]);
  expect(builder.name).toBe(other.b.item(other.id).worker?.name);
  expect(() => shown(other.b, other.id)).toThrow("Not picked");
});
