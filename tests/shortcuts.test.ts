import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { project } from "../packages/contracts";
import { inspectLocation } from "../packages/platform/locations";
import { launchCommand, shortcutSession } from "../packages/platform/shortcuts";

test("only a picked application and an approved project folder may launch", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub shortcuts "));
  try {
    const path = join(dir, "Tool name.exe");
    writeFileSync(path, "mock");
    const folder = await inspectLocation(dir, "folder");
    const p = project.parse({
      id: "sample",
      title: "Sample",
      revision: 1,
      history: [],
      locations: [folder],
    });
    const calls: string[][] = [];
    let yes = false;
    const session = shortcutSession(
      dir,
      () => p,
      async (exe, args) => {
        calls.push([exe, ...args]);
      },
      "win32",
    );
    const prompts = { choose: async () => path, confirm: async () => yes, authorize: () => {} };
    const send = (cmd: unknown) => session(cmd, prompts);
    expect((await send({ type: "add", path })).status).toBe("invalid");
    expect((await send({ type: "add" })).status).toBe("cancelled");
    yes = true;
    const entry = (await send({ type: "add" })).items[0];
    const launch = {
      type: "open",
      id: entry?.id,
      projectId: p.id,
      revision: 1,
      locationId: folder.id,
    };
    expect((await send({ ...launch, args: ["--invalid"] })).status).toBe("invalid");
    yes = false;
    await send(launch);
    expect(calls).toHaveLength(0);
    yes = true;
    expect((await send(launch)).status).toBe("opened");
    expect(calls).toEqual([[path, dir]]);
    writeFileSync(path, "changed");
    expect((await send(launch)).status).toBe("unavailable");
    expect(calls).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a yes opens nothing after a minute, or when the project or folder changed meanwhile", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub shortcut yes "));
  const clock = vi.spyOn(Date, "now");
  try {
    const path = join(dir, "Tool.exe");
    writeFileSync(path, "mock");
    const root = join(dir, "Shelf");
    mkdirSync(root);
    const folder = await inspectLocation(root, "folder");
    const p = { id: "sample", title: "Sample", revision: 1, history: [], locations: [folder] };
    const calls: string[][] = [];
    const session = shortcutSession(
      dir,
      () => project.parse(p),
      async (exe, args) => void calls.push([exe, ...args]),
      "win32",
    );
    let meanwhile = () => {};
    const confirm = async () => {
      meanwhile();
      return true;
    };
    const send = (cmd: object) =>
      session(cmd, { choose: async () => path, confirm, authorize: () => {} });
    const id = (await send({ type: "add" })).items[0]?.id;
    const open = { type: "open", id, projectId: p.id, revision: 1, locationId: folder.id };
    const asked = Date.now();
    clock.mockReturnValue(asked);
    meanwhile = () => clock.mockReturnValue(asked + 60_000);
    expect((await send(open)).status).toBe("unavailable");
    meanwhile = () => {
      p.revision = 2;
    };
    expect((await send(open)).status).toBe("unavailable");
    meanwhile = () => {};
    expect((await send({ ...open, revision: 2 })).status).toBe("opened");
    meanwhile = () => {
      renameSync(root, join(dir, "Old shelf"));
      mkdirSync(root);
    };
    expect((await send({ ...open, revision: 2 })).status).toBe("unavailable");
    expect(calls).toEqual([[path, root]]);
  } finally {
    clock.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* A synthetic app bundle and a fake opener; nothing is launched (B37). */
test("a macOS app bundle is pinned by its executables and opened through Launch Services (B37)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub bundles "));
  try {
    const app = join(dir, "Tool Name.app");
    const macos = join(app, "Contents", "MacOS");
    mkdirSync(macos, { recursive: true });
    writeFileSync(join(app, "Contents", "Info.plist"), "<plist>Tool</plist>");
    writeFileSync(join(macos, "Tool"), "binary v1");
    const folder = await inspectLocation(dir, "folder");
    const p = project.parse({
      id: "sample",
      title: "Sample",
      revision: 1,
      history: [],
      locations: [folder],
    });
    const calls: string[][] = [];
    let picked = app;
    let yes = true;
    const session = shortcutSession(
      dir,
      () => p,
      async (path, args) => {
        calls.push([path, ...args]);
      },
      "darwin",
    );
    const prompts = { choose: async () => picked, confirm: async () => yes, authorize: () => {} };
    const send = (cmd: unknown) => session(cmd, prompts);
    // Only an app bundle with an executable is accepted.
    picked = join(dir, "tool.exe");
    writeFileSync(picked, "windows");
    expect((await send({ type: "add" })).status).toBe("unavailable");
    const empty = join(dir, "Empty.app");
    mkdirSync(join(empty, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(empty, "Contents", "Info.plist"), "<plist/>");
    picked = empty;
    expect((await send({ type: "add" })).status).toBe("unavailable");
    const linked = join(dir, "Linked.app");
    mkdirSync(join(linked, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(linked, "Contents", "Info.plist"), "<plist/>");
    symlinkSync(join(macos, "Tool"), join(linked, "Contents", "MacOS", "Tool"));
    picked = linked;
    expect((await send({ type: "add" })).status).toBe("unavailable");
    picked = app;
    const added = await send({ type: "add" });
    expect(added.status).toBe("ok");
    const entry = added.items[0];
    // Case and Unicode variants of the same path are the same shortcut on macOS.
    // On case-sensitive Linux both copies really exist; on APFS the variant names the same bundle.
    picked = app.replace("Tool Name", "TOOL NAME");
    if (!existsSync(picked)) cpSync(app, picked, { recursive: true });
    expect((await send({ type: "add" })).status).toBe("unavailable");
    picked = join(dir, "Other.app");
    cpSync(app, picked, { recursive: true });
    expect((await send({ type: "add" })).items).toHaveLength(2);
    const launch = {
      type: "open",
      id: entry?.id,
      projectId: p.id,
      revision: 1,
      locationId: folder.id,
    };
    yes = false;
    expect((await send(launch)).status).toBe("cancelled");
    yes = true;
    expect((await send(launch)).status).toBe("opened");
    expect(calls).toEqual([[app, dir]]);
    // A changed executable or Info.plist no longer matches the pinned digest.
    writeFileSync(join(macos, "Tool"), "binary v2");
    expect((await send(launch)).status).toBe("unavailable");
    writeFileSync(join(macos, "Tool"), "binary v1");
    expect((await send(launch)).status).toBe("opened");
    writeFileSync(join(app, "Contents", "Info.plist"), "<plist>Other</plist>");
    expect((await send(launch)).status).toBe("unavailable");
    expect(calls).toHaveLength(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("macOS launches go through /usr/bin/open with a minimal environment (B37)", () => {
  const mac = launchCommand("/Applications/Tool.app", ["/Users/ana/Lamp"], "darwin");
  expect(mac).toMatchObject({
    file: "/usr/bin/open",
    args: ["-a", "/Applications/Tool.app", "/Users/ana/Lamp"],
    cwd: "/Applications",
  });
  expect(Object.keys(mac.env).sort()).toEqual(
    ["HOME", "LANG", "LOGNAME", "PATH", "TMPDIR", "USER"].sort(),
  );
  expect(mac.env.PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
  const win = launchCommand("C:\\Tools\\tool.exe", [], "win32");
  expect(win).toMatchObject({ file: "C:\\Tools\\tool.exe", args: [] });
  expect(win.env).not.toHaveProperty("HOME");
});
