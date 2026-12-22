import { expect, test, vi } from "vitest";
import { noDefault } from "./fixtures/levels";

/*
 * Checkpoints is what Hub did before there were levels (B63). Here every test of B60's
 * and B62's rules runs once more with the owner's default set to it, and expects the same
 * to the letter. tests/levels.test.ts covers the ways to say it in the project itself.
 */
vi.mock("./fixtures/levels", () => ({ noDefault: { standard: { level: "checkpoints" } } }));

test("these tests are judged by a default of Checkpoints", () => {
  expect(noDefault.standard).toEqual({ level: "checkpoints" });
});
await import("./requests.test");
await import("./requirements.test");
await import("./requirements-verify.test");
