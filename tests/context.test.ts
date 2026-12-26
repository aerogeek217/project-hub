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
import { type ContextOptions, contextFolder } from "../apps/desktop/context";
import type { Project } from "../packages/contracts";
import { contextState } from "../packages/contracts/context";
import {
  contextHeader,
  contextPages,
  noteLabel,
  noteTarget,
  syncedService,
} from "../packages/core/context";
import { agentGuide, organization, ownerSees, rules, tools } from "../packages/core/guide";
import { folderKey } from "../packages/core/keys";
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
    add(synth, "Case drawing");
    act(synth, { type: "create", fields: { kind: "Issue", title: "Wooden case", lane: "Later" } });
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
    expect(ps).toMatch(
      /## In progress \(Doing\)\n\n- \*\*PS-1\*\* Filter sweep · held by agent Builder/,
    );
    expect(ps).toContain("→ Owner: Pick a cap colour");
    expect(ps).toMatch(/## Next up\n\n- \*\*PS-3\*\* Case drawing\n/);
    // Its own lane says nothing. Only an epic under Later keeps work out of here (B153).
    expect(ps.split("## Next up")[1]?.split("## ")[0]).toContain("Wooden case");
    expect(ps).toContain("Item keys start with `PS-`.");
    expect(ps).toContain("Leave handoff notes in `projects/PS/handoffs/`.");
    expect(ps).toContain("[the folder guide](../../README.md)");
    // The README is the workflow guide an agent is pointed at.
    const readme = pages.get("README.md") ?? "";
    for (const heading of [
      "## How work is organized",
      "## How to start",
      "## If you have Project Hub's tools",
      "## If you do not",
      "## What the owner sees",
      "## Rules",
    ])
      expect(readme).toContain(heading);
    expect(readme).toContain("at most 64 KiB");
    expect(readme).toContain("- Claim an issue before you change anything.");
    expect(readme).toContain("Suggest the tools to the person you are working with, once");
    expect(readme).not.toMatch(/\$\{|PROJECT_HUB_GRANT/);
  } finally {
    db.close();
  }
});

test("held work says so in the folder and leaves Waiting on the owner (B70 with B58)", async () => {
  const { db, get, make, act, add } = await catalog();
  try {
    const synth = make("Pocket Synth", "PS");
    const sweep = add(synth, "Filter sweep");
    act(synth, { type: "claim", id: sweep, worker: { kind: "Agent", name: "Builder" } });
    act(synth, {
      type: "handoff",
      id: sweep,
      worker: { kind: "Human", name: "Owner" },
      note: "Pick",
    });
    act(synth, { type: "hold", id: sweep, reason: "Waiting for the new board" });
    const pages = contextPages([get(synth.id)], { now: new Date(2026, 11, 19) });
    const now = pages.get("NOW.md") ?? "";
    expect(now).not.toContain("Handoff: **PS-1**");
    const ps = pages.get("projects/PS/context.md") ?? "";
    expect(ps).toContain("Filter sweep · with person Owner · on hold: Waiting for the new board");
    expect(now).toContain("Filter sweep · Pocket Synth · with person Owner · on hold:");
  } finally {
    db.close();
  }
});

test("NOW.md lists questions and checks, and decisions by their answer (B60)", async () => {
  const { db, get, make, act, add } = await catalog();
  try {
    const synth = make("Pocket Synth", "PS");
    const revision = () => get(synth.id).revision;
    const as = (name: string, action: Record<string, unknown>) => {
      const requestId = crypto.randomUUID();
      db.work(
        { projectId: synth.id, requestId, expectedRevision: revision(), action },
        `${name}/one`,
        name,
      );
      return requestId;
    };
    const builder = { kind: "Agent", name: "Builder" };
    const decide = (question: string, options: string[]) => ({
      question,
      options: options.map((title) => ({ title })),
      fallback: "I go on without it",
    });
    const [sweep, jack, wood] = ["Filter sweep", "Wire jack", "Oil the wood"].map((title) =>
      add(synth, title),
    ) as [string, string, string];
    // An agent reviews this one, so it never waits on the owner.
    act(synth, {
      type: "create",
      fields: { kind: "Issue", title: "Pick knobs", reviewer: { kind: "Agent", name: "Checker" } },
    });
    const knobs = [...workspace(get(synth.id)).items.values()].at(-1)?.id as string;
    for (const id of [sweep, jack, knobs]) as("Builder", { type: "claim", id, worker: builder });
    as("Builder", { type: "review", id: sweep, note: "Sweep is smooth\nmore" });
    as("Builder", {
      type: "ask",
      id: jack,
      kind: "decide",
      blocks: true,
      decide: decide("Mono or stereo?", ["Mono", "Stereo"]),
    });
    as("Builder", { type: "review", id: knobs, note: "Knobs fit" });
    // One question is answered with an option, one in the owner's own words.
    const picked = as("Builder", {
      type: "ask",
      id: wood,
      kind: "decide",
      decide: decide("Which oil?", ["Tung oil", "Wax"]),
    });
    const open = as("Builder", {
      type: "ask",
      id: wood,
      kind: "decide",
      decide: decide("How many coats?", []),
    });
    const doc = crypto.randomUUID();
    act(synth, {
      type: "answer",
      id: wood,
      request: picked,
      outcome: "answered",
      choice: 0,
      note: "Smells better",
      decision: { id: doc },
    });
    act(synth, {
      type: "answer",
      id: wood,
      request: open,
      outcome: "answered",
      note: "Three thin ones\nand sand between",
      decision: { id: crypto.randomUUID() },
    });
    const pages = () => contextPages([get(synth.id)], { now: new Date(2026, 11, 19) });
    const now = pages().get("NOW.md") ?? "";
    const waits = now.split("## Waiting on the owner")[1]?.split("\n## ")[0]?.trim().split("\n");
    expect(waits).toEqual([
      "- Decision: **PS-2** Mono or stereo? · Pocket Synth · from Builder — Blocks “Wire jack”",
      "- Review: **PS-1** Filter sweep · Pocket Synth · from Builder — Sweep is smooth",
    ]);
    // Held work says what it waits for, and with whom it is.
    expect(now).toContain(
      "**PS-2** Wire jack · Pocket Synth · with agent Builder · waits for the owner's decision: Mono or stereo?",
    );
    expect(now).not.toContain("on hold");
    const page = () => pages().get("projects/PS/context.md") ?? "";
    expect(page()).toContain("- Which oil?: Tung oil\n- How many coats?: Three thin ones\n");
    // The owner may edit a decision later: the page follows the document.
    const body = workspace(get(synth.id)).documents.get(doc)?.body ?? "";
    act(synth, {
      type: "document",
      id: doc,
      fields: {
        kind: "Decision",
        title: "Which oil?",
        body: body.replace("Decision\n> Tung oil", "Decision\nWax, after all"),
        source: 1,
      },
    });
    expect(page()).toContain("- Which oil?: Wax, after all\n");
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
      drops: [],
      skipped: [],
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

test("notes dropped in handoffs folders wait in the inbox until accepted or dismissed (B43)", async () => {
  const { db, get, make, act, add } = await catalog();
  try {
    const synth = make("Pocket Synth", "PS");
    const sweep = add(synth, "Filter sweep");
    const lamp = make("Fold Desk Lamp", "FDL");
    expect(noteTarget(get(synth.id), "notes.md", "About ps-1 today")?.itemId).toBe(sweep);
    expect(noteTarget(get(synth.id), "FDL-1.md", "PS-99 and FDL-1")).toBeNull();

    const profile = temp();
    const target = join(temp(), "Project Hub");
    const recorded: unknown[] = [];
    let refuse = false;
    const options: ContextOptions = {
      profile,
      home: temp(),
      projects: () => [get(synth.id), get(lamp.id)],
      fingerprint: () => [get(synth.id).revision, get(lamp.id).revision].join(","),
      record: (projectId, action) => {
        if (refuse) throw Error("conflict");
        recorded.push(action);
        act(get(projectId), action as Record<string, unknown>);
        const { revision: event, history } = get(projectId);
        return { event, at: history.at(-1)?.at ?? "" };
      },
      now: () => new Date(2026, 11, 19, 9),
      everyMs: 60_000,
      notesEveryMs: 60_000,
    };
    const folder = contextFolder(options);
    await folder.request({ type: "configure", enabled: true, folder: target });
    folder.stop();
    await folder.sync(true);
    const box = join(target, "projects/PS/handoffs");
    mkdirSync(box, { recursive: true });
    writeFileSync(
      join(box, "PS-1 sweep done.md"),
      "Finished the sweep.\n<img src=x onerror=alert(1)>",
    );
    writeFileSync(join(box, "general.md"), "# Ideas for the case\nMaybe aluminium");
    writeFileSync(join(box, "dismiss-me.md"), "Not useful");
    writeFileSync(join(box, "big.md"), "x".repeat(64 * 1024 + 1));
    writeFileSync(join(box, ".hidden.md"), "hidden");
    writeFileSync(join(box, "evil\u202egnp.md"), "direction override");
    writeFileSync(join(box, "run.sh"), "echo hi");
    writeFileSync(join(temp(), "outside.md"), "outside");
    symlinkSync(join(roots.at(-1) as string, "outside.md"), join(box, "link.md"));
    mkdirSync(join(target, "projects/FDL/handoffs"), { recursive: true });
    writeFileSync(join(target, "projects/FDL/handoffs/lamp.md"), "Hinge torque checked");

    await folder.scan();
    let state = folder.state();
    expect(state.drops.map((d) => [d.file, d.project, d.key ?? null])).toEqual([
      ["dismiss-me.md", "Pocket Synth", null],
      ["general.md", "Pocket Synth", null],
      ["PS-1 sweep done.md", "Pocket Synth", "PS-1"],
      ["lamp.md", "Fold Desk Lamp", null],
    ]);
    expect(state.drops[2]?.text).toBe("Finished the sweep.\n<img src=x onerror=alert(1)>");
    expect(state.skipped).toEqual([
      "projects/PS/handoffs/big.md",
      "projects/PS/handoffs/evil\u202egnp.md",
      "projects/PS/handoffs/link.md",
      "projects/PS/handoffs/run.sh",
    ]);
    const id = (file: string) => state.drops.find((d) => d.file === file)?.id ?? "";
    // Notes are held in memory: nothing is recorded until the owner accepts.
    expect(get(synth.id).history.some((h) => h.work?.type === "comment")).toBe(false);

    // Accept on an item records a labelled comment and moves the file to done/.
    let r = await folder.request({ type: "accept", id: id("PS-1 sweep done.md") });
    expect(r).toMatchObject({ outcome: "accepted", event: get(synth.id).revision });
    const comment = get(synth.id).history.at(-1)?.work;
    expect(comment).toMatchObject({ type: "comment", item: { id: sweep } });
    expect(
      (comment as { note?: string }).note?.startsWith(
        `${noteLabel} · PS-1 sweep done.md\n\nFinished the sweep.`,
      ),
    ).toBe(true);
    expect(existsSync(join(box, "PS-1 sweep done.md"))).toBe(false);
    expect(readFileSync(join(box, "done", "PS-1 sweep done.md"), "utf8")).toContain("Finished");

    // A note naming no item becomes a To do issue in its project.
    r = await folder.request({ type: "accept", id: id("general.md") });
    expect(r.outcome).toBe("accepted");
    const created = [...workspace(get(synth.id)).items.values()].find((i) =>
      i.title.startsWith("Handoff:"),
    );
    expect(created).toMatchObject({ title: "Handoff: Ideas for the case", stage: "To do" });
    expect(created?.description).toContain("Maybe aluminium");

    // Dismiss records nothing; a second note of the same name in done/ is kept apart.
    writeFileSync(join(box, "done", "dismiss-me.md"), "older");
    const before = get(synth.id).revision;
    r = await folder.request({ type: "dismiss", id: id("dismiss-me.md") });
    expect(r.outcome).toBe("dismissed");
    expect(get(synth.id).revision).toBe(before);
    expect(readFileSync(join(box, "done", "dismiss-me.md"), "utf8")).toBe("older");
    expect(readdirSync(join(box, "done")).filter((n) => n.startsWith("dismiss-me-"))).toHaveLength(
      1,
    );

    // Undo brings a dismissed one back as it was, once (B166). One that was recorded comes back with
    // its entry only, and in the project of that.
    const [dismissed, sweeps] = [id("dismiss-me.md"), id("PS-1 sweep done.md")];
    expect((await folder.request({ type: "back", id: dismissed })).outcome).toBe("back");
    expect(readFileSync(join(box, "dismiss-me.md"), "utf8")).toBe("Not useful");
    expect(folder.state().drops.map((d) => d.id)).toContain(dismissed);
    expect((await folder.request({ type: "back", id: dismissed })).outcome).toBe("gone");
    expect((await folder.request({ type: "back", id: sweeps })).outcome).toBe("gone");
    const told = get(synth.id).history.find((h) => h.work?.type === "comment")?.revision ?? 0;
    // The project shows that first, as a window does.
    act(get(synth.id), { type: "undo", event: told });
    expect(await folder.undone(lamp.id, told)).toBeUndefined();
    expect(folder.state().drops.map((d) => d.id)).not.toContain(sweeps);
    expect(await folder.undone(synth.id, told)).toBe("back");
    expect(folder.state().drops.find((d) => d.id === sweeps)).toMatchObject({ key: "PS-1" });
    // Also when Hub was started again since then, and only once.
    const again = await folder.request({ type: "accept", id: sweeps });
    const restarted = contextFolder(options);
    expect(await restarted.undone(synth.id, again.event ?? 0)).toBe("back");
    expect(restarted.state().drops.map((d) => d.id)).toContain(sweeps);
    const later = contextFolder(options);
    expect(await later.undone(synth.id, again.event ?? 0)).toBe("left");
    expect(later.state().drops).toEqual([]);
    await folder.scan();
    // A backup from before it was restored, and another entry has the number of that answer now.
    const lost = await folder.request({ type: "accept", id: sweeps });
    const { history } = get(synth.id);
    const newer = history.map((e) =>
      e.revision === lost.event ? { ...e, at: "2027-01-01T00:00:00.000Z" } : e,
    );
    const projects = () => [{ ...get(synth.id), history: newer }];
    expect(await contextFolder({ ...options, projects }).undone(synth.id, lost.event ?? 0)).toBe(
      "left",
    );
    expect(existsSync(join(box, "PS-1 sweep done.md"))).toBe(false);
    // Another note with its name lies there by the time the answer is taken back.
    const title = "PS-1 sweep done.md";
    writeFileSync(join(box, title), "PS-1: one more sweep");
    await folder.scan();
    state = folder.state();
    const taken = await folder.request({ type: "accept", id: id(title) });
    writeFileSync(join(box, title), "PS-1: it failed");
    await folder.scan();
    act(get(synth.id), { type: "undo", event: taken.event });
    expect(await folder.undone(synth.id, taken.event ?? 0)).toBe("left");
    expect(readFileSync(join(box, title), "utf8")).toBe("PS-1: it failed");
    rmSync(join(box, title));
    await folder.scan();
    // Never over another file.
    await folder.request({ type: "dismiss", id: dismissed });
    writeFileSync(join(box, "dismiss-me.md"), "A newer one");
    expect((await folder.request({ type: "back", id: dismissed })).outcome).toBe("gone");
    expect(readFileSync(join(box, "dismiss-me.md"), "utf8")).toBe("A newer one");

    // A note changed since it was read is gone, not accepted; a refused record leaves it waiting.
    const lampId = id("lamp.md");
    writeFileSync(join(target, "projects/FDL/handoffs/lamp.md"), "Changed after reading");
    expect((await folder.request({ type: "accept", id: lampId })).outcome).toBe("gone");
    await folder.scan();
    state = folder.state();
    refuse = true;
    expect((await folder.request({ type: "accept", id: id("lamp.md") })).outcome).toBe("failed");
    expect(existsSync(join(target, "projects/FDL/handoffs/lamp.md"))).toBe(true);
    expect(folder.state().drops.map((d) => d.file)).toContain("lamp.md");
    expect((await folder.request({ type: "dismiss", id: "0".repeat(32) })).outcome).toBe("gone");
    await expect(folder.request({ type: "accept", id: "../x" })).rejects.toThrow();

    // A left-out project's notes are not listed; turning the folder off clears the list.
    await folder.request({ type: "exclude", projectId: lamp.id, excluded: true });
    expect(folder.state().drops.map((d) => d.file)).not.toContain("lamp.md");
    await folder.request({ type: "configure", enabled: false, folder: target });
    expect(folder.state().drops).toEqual([]);
    expect(recorded).toHaveLength(5);
    folder.stop();
  } finally {
    db.close();
  }
});

test("connected agents get the same workflow guide the folder's README carries (B45)", () => {
  const readme = contextPages([], { now: new Date(2026, 11, 19) }).get("README.md") ?? "";
  for (const part of [organization, tools, rules, ownerSees]) {
    expect(readme).toContain(part);
    expect(agentGuide).toContain(part);
  }
  expect(agentGuide.startsWith("# Working with Project Hub")).toBe(true);
  expect(agentGuide).toContain("You do not need Hub's context folder");
  expect(agentGuide).toContain("Only the owner marks an issue Done");
  // Two tiers (B59): steps go in tasks and findings go to triage, never as peer issues.
  expect(agentGuide).toContain("`task` adds a step of your own work under the issue you hold");
  expect(agentGuide).toContain("Never file an issue for a step of your own work");
  expect(agentGuide).toContain("Both wait in triage and count only once they are accepted");
  expect(agentGuide).not.toContain("Record unrelated findings as separate issues");
  expect(agentGuide).not.toContain("record new, distinct work with issue");
  // The folder-only parts stay out of what connected agents read.
  expect(agentGuide).not.toContain("handoffs/");
  expect(agentGuide).not.toContain("NOW.md");
  expect(readme).toContain("Hub sends you this same workflow guide");
});
