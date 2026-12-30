import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { programIn } from "../../apps/desktop/programs";

/* An app that starts one of Hub's programs and leaves out ELECTRON_RUN_AS_NODE=1 (PH-146). */
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function installed() {
  const root = mkdtempSync(join(tmpdir(), "hub programs "));
  roots.push(root);
  const [folder, other] = [join(root, "resources"), join(root, "elsewhere")];
  for (const at of [folder, other]) {
    mkdirSync(at);
    for (const name of ["client.cjs", "hook.cjs", "app.cjs"]) writeFileSync(join(at, name), "");
  }
  return { exe: join(root, "Project Hub.exe"), folder, other };
}

test("Hub sees that one of its own programs was meant, with all that follows it (PH-146)", () => {
  const { exe, folder } = installed();
  const client = join(folder, "client.cjs");
  const rest = ["mcp", "--grant-file", "C:\\agents\\a b.grant", "--answer-within", "150"];
  expect(programIn([exe, client, ...rest], folder)).toEqual({ run: [client, ...rest] });
  // What Chromium or somebody else puts first isn't the program's.
  expect(programIn([exe, "--no-sandbox", client, "mcp"], folder)).toEqual({ run: [client, "mcp"] });
  // Started from the source, the app's own folder comes before it.
  expect(programIn(["electron.exe", ".", client, "mcp"], folder, 2)).toEqual({
    run: [client, "mcp"],
  });
  const hook = join(folder, "hook.cjs");
  expect(programIn([exe, hook, "antigravity", "/data"], folder)).toEqual({
    run: [hook, "antigravity", "/data"],
  });
});

test("a start of Hub itself stays one, whatever its words are (PH-146)", () => {
  const { exe, folder } = installed();
  for (const words of [
    [],
    ["--smoke"],
    ["--profile=preview"],
    ["--note=client.cjs"],
    [join(folder, "app.cjs"), "client.cjs"],
    [folder],
  ])
    expect(programIn([exe, ...words], folder), words.join(" ")).toBeUndefined();
  expect(programIn(["electron.exe", ".", "--smoke"], folder, 2)).toBeUndefined();
});

test("a file that only has the name of one of them doesn't run, and the app reads why (PH-146)", () => {
  const { exe, folder, other } = installed();
  for (const script of [join(other, "client.cjs"), join(other, "gone", "client.cjs")])
    expect(programIn([exe, script, "mcp"], folder)).toEqual({
      wrong: `Hub didn't start client.cjs, because ${script} isn't part of this copy of Hub. Open Settings in Hub, then Agents and Manage access, and copy the setup for this app again.`,
    });
});
