import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { placeDesk } from "../apps/desktop/places";
import { requests } from "../packages/core/requests";
import { RequestDesk } from "./fixtures/requests";

/* B140, W24, ADR 0069: real files in a temporary folder, and nothing is really opened. */
const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});
function setUp(fail = "") {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "hub places ")));
  made.push(home);
  const d = new RequestDesk(new Date(2026, 11, 24, 12));
  const did: string[] = [];
  const desk = placeDesk({
    project: (id) => (id === d.p.id ? d.p : undefined),
    home,
    platform: process.platform,
    open: async (path) => {
      did.push(`open ${path}`);
      return fail;
    },
    show: (path) => did.push(`show ${path}`),
  });
  /** A review that says where to get the work, and what comes of pressing a button there. */
  const press = async (build: string | undefined, how = "open", place = 0) => {
    const id = d.issue("Mock the panel");
    const request = d.deliver(id, -30, build === undefined ? {} : { verify: { build } });
    return desk.request({ projectId: d.p.id, request, place, how });
  };
  const file = (name: string) => {
    const path = join(home, name);
    writeFileSync(path, "<p>Synthetic</p>");
    return path;
  };
  return { home, d, desk, did, press, file };
}

test("a page an agent names opens, and any file is shown in its folder", async () => {
  const { did, press, file } = setUp();
  const page = file("New panel.html");
  const kit = file("kit.zip");
  expect(await press(`open ${page}`)).toEqual({});
  expect(await press(`Before ${page}, after "${kit}"`, "show", 1)).toEqual({});
  expect(did).toEqual([`open ${page}`, `show ${kit}`]);
});

test.skipIf(process.platform === "win32")("a path in the owner's own folder opens", async () => {
  const { did, press, file } = setUp();
  const page = file("panel.html");
  expect(await press("open ~/panel.html")).toEqual({});
  expect(did).toEqual([`open ${page}`]);
});

test("what could run never opens, whatever it is called", async () => {
  const { home, did, press, file } = setUp();
  for (const name of ["kit.zip", "run.command", "run.exe", "panel.svg", "panel.html.sh"])
    expect(await press(`"${file(name)}"`), name).toEqual({ problem: "kind" });
  const folder = join(home, "App.html");
  mkdirSync(folder);
  expect(await press(`"${folder}"`)).toEqual({ problem: "kind" });
  expect(did).toEqual([]);
});

// Windows lets only some accounts make a link.
test.skipIf(process.platform === "win32")("a link counts as what it leads to", async () => {
  const { home, did, press, file } = setUp();
  const link = join(home, "link.html");
  symlinkSync(file("run.command"), link);
  expect(await press(`open ${link}`)).toEqual({ problem: "kind" });
  expect(did).toEqual([]);
});

test("a file that is gone, and one of another computer, say so", async () => {
  const { home, did, press } = setUp();
  expect(await press(`"${join(home, "gone.html")}"`)).toEqual({ problem: "gone" });
  expect(await press(`"${join(home, "gone.html")}"`, "show")).toEqual({ problem: "gone" });
  const other = process.platform === "win32" ? "/Users/ada/panel.html" : "C:\\synth\\panel.html";
  expect(await press(`open ${other}`)).toEqual({ problem: "elsewhere" });
  if (process.platform !== "win32")
    expect(await press("open /net/server/panel.html")).toEqual({ problem: "elsewhere" });
  expect(did).toEqual([]);
});

test("a system that can't open it says so", async () => {
  const { press, file } = setUp("No program for it");
  expect(await press(`"${file("panel.pdf")}"`)).toEqual({ problem: "failed" });
});

test("only a file that a saved request names is ever looked at", async () => {
  const { d, desk, did, press, file } = setUp();
  const page = file("panel.html");
  await expect(press(`open ${page}`, "open", 1)).rejects.toThrow();
  await expect(press(undefined)).rejects.toThrow();
  await expect(press("dist/panel.html")).rejects.toThrow();
  await expect(press("https://example.com/panel.html")).rejects.toThrow();
  const [r] = requests(d.p).values();
  const good = { projectId: d.p.id, request: r?.id, place: 0, how: "open" };
  for (const bad of [
    undefined,
    { ...good, path: page },
    { ...good, how: "run" },
    { ...good, place: -1 },
    { ...good, projectId: "other" },
    { ...good, request: crypto.randomUUID() },
  ])
    await expect(desk.request(bad)).rejects.toThrow();
  expect(did).toEqual([]);
});
