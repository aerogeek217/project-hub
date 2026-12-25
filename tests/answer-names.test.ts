import { expect, test } from "vitest";
import {
  addMoreWords,
  approveWords,
  needNo,
  needYes,
  planYes,
  withMoreWords,
} from "../packages/core/answerNames";

test("each answer is called by what happens next, and nothing is called Accept (B149, W26)", () => {
  expect([1, 2, 3, 0].map((pieces) => approveWords({ pieces }))).toEqual([
    "Approve and close",
    "Approve and close both",
    "Approve and close all 3",
    // A requirement with its work done long ago has nothing left to close.
    "Approve and mark as met",
  ]);
  // Closed work stays closed, whatever the owner says to it.
  expect(approveWords({ spot: true })).toBe("Looks good");
  expect([withMoreWords(), withMoreWords({ pieces: 0 }), withMoreWords({ spot: true })]).toEqual([
    "Approve, close and add follow-ups…",
    "Approve and add follow-ups…",
    "Looks good, but add follow-ups…",
  ]);
  expect([
    addMoreWords(1),
    addMoreWords(2, { pieces: 0 }),
    addMoreWords(2, { spot: true }),
  ]).toEqual([
    "Approve, close and add follow-up",
    "Approve and add 2 follow-ups",
    "Add 2 follow-ups",
  ]);
  expect([planYes(true), planYes(false)]).toEqual(["Approve and start work", "Approve the plan"]);
  expect([needYes(true), needNo(true), needYes(false), needNo(false)]).toEqual([
    "Approve the requirement",
    "Drop",
    "Approve the change",
    "Keep the old text",
  ]);
});
