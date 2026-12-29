import { expect, test, vi } from "vitest";
import { AccessStore } from "../../apps/server/access";
import { signedHead, signedHeads } from "../../packages/contracts/computers";
import { newComputerKey, signedHeaders } from "../../packages/platform/signing";
import { parts } from "./fixtures/parts";

/** Two keys with one code, which takes years of work to find, so here every key has the same (B103, S07). */
vi.mock("../../packages/platform/signing", async (original) => ({
  ...(await original<object>()),
  codeFor: () => "0000-0000-0000",
}));
test.each(parts)("a setup code lets one computer in and no other, over %s", (_, make) => {
  const { computers } = new AccessStore(make(), "0000-0000-0000");
  const now = Date.UTC(2027, 0, 5);
  const join = () => {
    const from = newComputerKey();
    const sending = { method: "POST", address: "https://hub.example", path: "/v1/computers" };
    const headers = signedHeaders(from, sending, Buffer.from(""), now);
    const head = Object.entries(signedHeads).map(([part, name]) => [
      part,
      part === "time" ? now : headers[name],
    ]);
    const said = computers.join(signedHead.parse(Object.fromEntries(head)), sending, "Desk", now);
    return { key: from.key, said };
  };
  const first = join();
  expect(first.said).toEqual({ ok: true, waiting: false });
  expect(join().said).toEqual({ ok: true, waiting: true });
  // Also when the first one is gone.
  computers.remove(first.key, first.key, now);
  expect(join().said).toEqual({ ok: true, waiting: true });
});
