import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { contextFolder } from "../apps/desktop/context";
import type { Project } from "../packages/contracts";
import { contextState } from "../packages/contracts/context";
import { contextHeader, contextPages, folderKey, syncedService } from "../packages/core/context";
import { workspace } from "../packages/core/work";
import { writeContext } from "../packages/platform/contextFolder";
import { openCatalog } from "../packages/sqlite";

/* Synthetic catalog and temporary folders only (ADR 0037). */
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function temp() {
  const r = mkdtempSync(join(tmpdir(), "hub-context-"));
  roots.push(r);
  return r;
}

async function catalog() {
  const db = await openCatalog(":memory:");
  const get = (id: string) => db.get(id) as Project;
  const make = (title: string, key?: string, brief = "") =>
    db.save({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: { title, ...(key ? { key } : {}), brief, nextAction: `Next for ${title}` },
    }) as Project;
  const act = (p: Project, action: Record<string, unknown>, client = "owner") =>
    db.work(
      {
        projectId: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: get(p.id).revision,
        action,
      },
      client,
    );
  const add = (p: Project, title: string) => {
    act(p, { type: "create", fields: { kind: "Issue", title, lane: "Now" } });
    return [...workspace(get(p.id)).items.values()].find((i) => i.title === title)?.id as string;
  };
  return { db, get, make, act, add };
}

test("pages summarize the catalog, leave out opted-out projects and harness sessions (B42)", async () => {
  const { db, get, make, act, add } = await catalog();
  try {
    const synth = make("Pocket Synth", "PS", "A small synth.\n# Not a top heading\nSecond line");
    const sweep = add(synth, "Filter sweep");
    const knob = add(synth, "Knob\u202e caps");
    act(synth, { type: "claim", id: sweep, worker: { kind: "Agent", name: "Builder" } });
    act(synth, { type: "claim", id: knob, worker: { kind: "Agent", name: "Helper" } });
    act(synth, {
      type: "handoff",
      id: knob,
      worker: { kind: "Human", name: "Owner" },
      note: "Pick a cap colour",
    });
    act(synth, {
      type: "document",
      fields: {
        kind: "Decision",
        title: "Use ESP32",
        body: "Cheaper and has Wi-Fi.\nMore detail",
        source: 1,
      },
    });
    const lamp = make("Fold Desk Lamp");
    const secret = make("Secret Project", "SEC");
    const projects = [get(synth.id), get(lamp.id), get(secret.id)];
    const pages = contextPages(projects, {
      now: new Date(2026, 11, 19),
      excluded: new Set([secret.id]),
    });
    expect([...pages.keys()]).toEqual([
      "README.md",
      "NOW.md",
      `projects/${folderKey(lamp)}/context.md`,
      "projects/PS/context.md",
    ]);
    expect(folderKey(lamp)).toBe("FDL");
    expect(folderKey({ id: "AB12cd34-0000-4000-8000-000000000000" })).toBe("project-ab12cd34");
    for (const text of pages.values()) {
      expect(text.startsWith(contextHeader)).toBe(true);
      expect(text).not.toContain("Secret Project");
      expect(text).not.toContain("claude-code:");
    }
    const now = pages.get("NOW.md") ?? "";
    expect(now).toContain("# Now · 2026-12-19");
    expect(now).toMatch(
      /## In work\n\n- \*\*PS-1\*\* Filter sweep · Pocket Synth · held by agent Builder/,
    );
    expect(now).toContain("Handoff: **PS-2** Knob caps · Pocket Synth");
    expect(now).toContain("[Fold Desk Lamp](projects/");
    const ps = pages.get("projects/PS/context.md") ?? "";
    expect(ps).toContain("# Pocket Synth");
    expect(ps).toContain("Key PS · Status Planned");
    expect(ps).toContain("###### Not a top heading");
    expect(ps).toContain("- Use ESP32: Cheaper and has Wi-Fi.");
    expect(ps).toMatch(/## Doing\n\n- \*\*PS-1\*\* Filter sweep · held by agent Builder/);
    expect(ps).toContain("→ Owner: Pick a cap colour");
    expect(pages.get("README.md")).toContain("at most 64 KiB");
  } finally {
    db.close();
  }
});

test("synced folders are named for the warning (B42)", () => {
  expect(syncedService("/Users/o/Library/Mobile Documents/com~apple~CloudDocs/Hub")).toBe(
    "iCloud Drive",
  );
  expect(syncedService("C:\\Users\\o\\OneDrive - Contoso\\Hub")).toBe("OneDrive");
  expect(syncedService("/home/o/Dropbox/Hub")).toBe("Dropbox");
  expect(
    syncedService("/Users/o/Library/CloudStorage/GoogleDrive-o@example.com/My Drive/Hub"),
  ).toBe("Google Drive");
  expect(syncedService("/home/o/Project Hub")).toBeNull();
});

test("Hub replaces only its own unchanged files and reports the rest (B42)", async () => {
  const folder = join(temp(), "Project Hub");
  const pages = new Map([
    ["README.md", "readme v1"],
    ["NOW.md", "now v1"],
    ["projects/A/context.md", "a v1"],
    ["projects/B/context.md", "b v1"],
  ]);
  // A file the owner already had is never overwritten.
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "NOW.md"), "mine");
  let r = await writeContext(folder, pages, {});
  expect(r.edited).toEqual(["NOW.md"]);
  expect(readFileSync(join(folder, "NOW.md"), "utf8")).toBe("mine");
  expect(readFileSync(join(folder, "projects/A/context.md"), "utf8")).toBe("a v1");
  expect(Object.keys(r.manifest).sort()).toEqual([
    "README.md",
    "projects/A/context.md",
    "projects/B/context.md",
  ]);

  // Regeneration replaces unchanged files; an edited one is left alone and reported.
  writeFileSync(join(folder, "projects/A/context.md"), "a edited");
  mkdirSync(join(folder, "projects/B/handoffs"), { recursive: true });
  writeFileSync(join(folder, "projects/B/handoffs/note.md"), "agent note");
  rmSync(join(folder, "NOW.md"));
  const next = new Map([
    ["README.md", "readme v2"],
    ["NOW.md", "now v2"],
    ["projects/A/context.md", "a v2"],
  ]);
  r = await writeContext(folder, next, r.manifest);
  expect(r.edited).toEqual(["projects/A/context.md"]);
  expect(readFileSync(join(folder, "README.md"), "utf8")).toBe("readme v2");
  expect(readFileSync(join(folder, "NOW.md"), "utf8")).toBe("now v2");
  expect(readFileSync(join(folder, "projects/A/context.md"), "utf8")).toBe("a edited");
  // A removed project loses Hub's own page; the agent's note and its folder stay.
  expect(existsSync(join(folder, "projects/B/context.md"))).toBe(false);
  expect(readFileSync(join(folder, "projects/B/handoffs/note.md"), "utf8")).toBe("agent note");
  // An emptied folder goes; no temporary files are left behind.
  r = await writeContext(folder, new Map([["README.md", "readme v2"]]), r.manifest);
  expect(existsSync(join(folder, "projects/A/context.md"))).toBe(true);
  expect(r.edited).toEqual(["projects/A/context.md"]);
  const all = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? all(join(dir, e.name)) : [e.name],
    );
  expect(all(folder).filter((n) => n.endsWith(".tmp"))).toEqual([]);

  // Links are never followed: a linked projects folder is refused, not written through.
  const other = join(temp(), "outside");
  mkdirSync(other);
  const linked = join(temp(), "Linked");
  mkdirSync(linked);
  symlinkSync(other, join(linked, "projects"), "dir");
  r = await writeContext(linked, new Map([["projects/X/context.md", "x"]]), {});
  expect(r.edited).toEqual(["projects/X/context.md"]);
  expect(readdirSync(other)).toEqual([]);
  await expect(writeContext("relative/path", new Map(), {})).rejects.toThrow();
});

test("the folder is off by default, follows the catalog and honours opt-outs (B42)", async () => {
  const { db, get, make, add } = await catalog();
  try {
    const synth = make("Pocket Synth", "PS");
    const lamp = make("Fold Desk Lamp", "FDL");
    const profile = temp();
    const home = temp();
    const projects = () => [get(synth.id), get(lamp.id)];
    let picked: string | null = join(home, "Picked");
    const make_ = (readOnly = false) =>
      contextFolder({
        profile,
        home,
        projects,
        fingerprint: () =>
          projects()
            .map((p) => `${p.id}:${p.revision}`)
            .join(","),
        pick: async () => picked,
        now: () => new Date(2026, 11, 19, 9),
        everyMs: 60_000,
        readOnly,
      });
    const folder = make_();
    expect(folder.state()).toEqual({
      enabled: false,
      folder: join(home, "Project Hub"),
      excluded: [],
      edited: [],
    });
    await folder.sync(true);
    expect(existsSync(join(home, "Project Hub"))).toBe(false);

    expect((await folder.request({ type: "choose" })).chosen).toBe(picked);
    picked = null;
    expect(await folder.request({ type: "choose" })).not.toHaveProperty("chosen");
    await expect(
      folder.request({ type: "configure", enabled: true, folder: "rel" }),
    ).rejects.toThrow();
    const target = join(home, "Project Hub");
    const on = await folder.request({ type: "configure", enabled: true, folder: target });
    expect(contextState.parse(on.state)).toMatchObject({
      enabled: true,
      folder: target,
      edited: [],
    });
    expect(on.state.writtenAt).toBe(new Date(2026, 11, 19, 9).getTime());
    expect(readFileSync(join(target, "projects/PS/context.md"), "utf8")).toContain(
      "# Pocket Synth",
    );

    // A catalog change shows up at the next sync.
    add(synth, "Filter sweep");
    await folder.sync();
    expect(readFileSync(join(target, "projects/PS/context.md"), "utf8")).toContain("Filter sweep");

    // Opting a project out removes its page; an edited page is reported, not replaced.
    writeFileSync(join(target, "NOW.md"), "my notes");
    const out = await folder.request({ type: "exclude", projectId: lamp.id, excluded: true });
    expect(existsSync(join(target, "projects/FDL/context.md"))).toBe(false);
    expect(out.state).toMatchObject({ excluded: [lamp.id], edited: ["NOW.md"] });
    expect(readFileSync(join(target, "NOW.md"), "utf8")).toBe("my notes");

    // Settings survive a restart; turning it off stops writing and leaves the files.
    expect(make_().state()).toMatchObject({ enabled: true, excluded: [lamp.id] });
    await folder.request({ type: "configure", enabled: false, folder: target });
    add(synth, "Knob caps");
    await folder.sync(true);
    expect(readFileSync(join(target, "projects/PS/context.md"), "utf8")).not.toContain("Knob caps");
    folder.stop();

    const smoke = make_(true);
    expect(smoke.state().enabled).toBe(false);
    await expect(smoke.request({ type: "write" })).rejects.toThrow();
    await expect(smoke.request({ type: "status", extra: 1 })).rejects.toThrow();
  } finally {
    db.close();
  }
});
