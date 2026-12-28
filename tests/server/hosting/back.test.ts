import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { back, readBack } from "../../../apps/hosting/back";
import { original } from "../fixtures/original";
import { here } from "./drill";
import { ground, intact, none, writes } from "./ground";
import { behind, type Host, host, server } from "./host";
import { checkout } from "./repo";

let at: Host;
let repo: ReturnType<typeof checkout>;
beforeAll(async () => {
  at = await host();
  repo = checkout("server-1");
}, 60_000);
afterAll(async () => {
  await at?.close();
  repo?.close();
});

/** The module as it is deployed, on a server whose way back is made up. */
async function withBack() {
  const program = await behind("apps/hosting/goes-back.mjs");
  return {
    ...program,
    "cloudflare.mjs": readFileSync(join(resolve(import.meta.dirname), "bookmarks.mjs"), "utf8"),
    "server.mjs": program["cloudflare.mjs"] ?? "",
  };
}

test("a project goes back to a time and forward again, and the server is closed meanwhile", async () => {
  const there = await ground(here(at));
  const from = await original();
  const issue = from.issue("Hang the door", { stage: "To do" });
  await there.copies(from);
  const texts = from.texts();
  from.close();
  const agent = await there.agent({ name: "One", projects: [from.id] });
  const note = () => `One ${crypto.randomUUID()}`;
  const write = (name: "claim" | "progress") =>
    writes(there, agent, name, { id: issue, note: note() }, none());
  const kept = [await write("claim")];

  const said: string[] = [];
  const runs = async (...more: string[]) => {
    said.length = 0;
    const args = ["server-1", "--trial", "--at", at.url, "--project", from.id, "--deploy", ...more];
    const ended = await back(args, {
      ...{ root: repo.root, build: repo.build, person: true, patience: 10_000, pause: 100 },
      say: (line) => said.push(line),
      async start(_command, order) {
        // What wrangler does with it: the program, and the hash as a setting.
        const [name = "", hash = ""] = (order.at(-1) ?? "").split(":");
        expect([order.at(-2), name]).toEqual(["--var", "HUB_BACK"]);
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        await at.sets({ [name]: hash });
        await at.runs(await withBack());
        return 0;
      },
    });
    const refused = await fetch(`${at.url}/v1/projects/${from.id}`);
    expect(refused.status).toBe(503);
    const stranger = { method: "POST", body: "{}", headers: { authorization: "Bearer guess" } };
    expect((await fetch(`${at.url}/back`, stranger)).status).toBe(401);
    await at.runs(await server());
    return { ended, all: said.join("\n") };
  };
  repo.wrangler();

  const looked = await runs();
  expect(looked.all).toContain(`It is at   ${texts.length + 1} entries`);
  const then = new Date().toISOString();
  await new Promise((go) => setTimeout(go, 20));
  const lost = [await write("progress"), await write("progress")];
  const now = await intact(there, from.id, texts, [...kept, ...lost]);

  const went = await runs("--to", then);
  expect(went.ended).toBe(0);
  expect(went.all).toContain(`Now it is at ${texts.length + 1} entries`);
  await intact(there, from.id, texts, kept);

  const [, undo = ""] = /To undo {4}--to (\S+)/.exec(went.all) ?? [];
  expect((await runs("--to", undo)).ended).toBe(0);
  const again = await intact(there, from.id, texts, [...kept, ...lost]);
  expect(again.at).toEqual(now.at);
}, 60_000);

test("it only goes back by a time in UTC or a bookmark, on a server that is named", () => {
  const with_ =
    (...more: string[]) =>
    () =>
      readBack(["server-1", ...more]);
  const all = ["--trial", "--project", "p", "--at", "https://hub.example.com"];
  expect(with_(...all)()).toMatchObject({ to: undefined, at: "https://hub.example.com" });
  expect(with_(...all, "--to", "2026-12-28T10:00:00Z")().to).toBe("2026-12-28T10:00:00Z");
  expect(with_(...all, "--to", "0000007b-0000b26e-00001538-0c3e87bb")).not.toThrow();
  for (const to of ["yesterday", "2026-12-28 10:00", "2026-13-45T10:00:00Z", ""])
    expect(with_(...all, "--to", to)).toThrow("--to is a time");
  expect(with_("--trial", "--project", "p")).toThrow("where the server is");
  expect(with_("--trial", "--project", "p", "--at", "http://hub.example.com")).toThrow();
  expect(with_("--project", "p", "--at", "https://hub.example.com")).toThrow("back <tag>");
  expect(with_("--domain", "hub.example.com", "--project", "p")().at).toBe(
    "https://hub.example.com",
  );
});
