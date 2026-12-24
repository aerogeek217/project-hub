import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test } from "vitest";
import {
  type Caller,
  definitionsReply,
  inputs,
  planningReply,
  planReply,
  Sessions,
  workReply,
} from "../apps/desktop/agents";
import { contextFolder } from "../apps/desktop/context";
import { discoverySession } from "../apps/desktop/discovery";
import { docsSource } from "../apps/desktop/docs";
import { pictureDesk } from "../apps/desktop/evaluation";
import { manageLocation } from "../apps/desktop/locations";
import { saveReply } from "../apps/desktop/projects";
import { workflowStore } from "../apps/desktop/workflow";
import type { Project } from "../packages/contracts";
import { type Method, tools } from "../packages/contracts/clients";
import { list } from "../packages/core";
import { generate } from "../packages/core/inference";
import { conversation, stillTo } from "../packages/core/planning";
import { callOwner } from "../packages/platform/channel";
import { inspectLocation } from "../packages/platform/locations";
import { shortcutSession } from "../packages/platform/shortcuts";
import { type RemovedHub, removedHub, uuid, word } from "./fixtures/removed";

/*
 * No agent sees or does anything in a project that the owner took out of Hub, by any tool it has
 * (B145, SECURITY). Made-up projects, temporary folders, and Hub's own channel for agents.
 */

type Reply = Record<string, unknown>;
/** Hub's window as far as an agent reaches it, which says no to every question. */
function windowOf(h: RemovedHub, dir: string) {
  const { store } = h;
  const no = async () => false;
  const prompts = (caller: Caller) => ({
    authorize: caller.authorize,
    choose: async () => undefined,
    confirm: no,
  });
  const discover = discoverySession(store);
  const shortcuts = shortcutSession(dir, store.get);
  const methods: Record<Method, (caller: Caller, ...args: never[]) => unknown> = {
    preferences: (caller, input) => definitionsReply(caller, store, input),
    save: (caller, input, jpeg) => saveReply(() => store.save(input, jpeg, caller.name)),
    cover: (_caller, id, key) => store.cover(id, key),
    planning: (caller) => planningReply(caller, store),
    plan: (caller, input) => planReply(caller, store, input),
    draft: async (_caller, input: { projectId: string }) => {
      const p = store.get(input.projectId);
      return p
        ? generate(p, input as never, store.ledger, {} as never)
        : { ok: false, reason: "conflict" };
    },
    usage: () => store.ledger.used(),
    work: (caller, input) => workReply(store, caller, input),
    discover: (caller, input) => discover(input, prompts(caller)),
    destinations: () => ({ kind: "places", places: [] }),
    manageLocation: (caller, input) => manageLocation(store, input, prompts(caller)),
    checkLocations: (_caller, id) => {
      if (!store.get(id)) throw Error("Project unavailable");
      return {};
    },
    shortcut: (caller, input) => shortcuts(input, prompts(caller) as never),
    backup: () => true,
  };
  const pictures = pictureDesk({ root: join(dir, "_hub"), catalog: store });
  const workflow = workflowStore({ profile: dir });
  const sessions = new Sessions(
    store,
    (caller, method, ...args) => methods[method](caller, ...(args as never[])),
    Date.now,
    undefined,
    undefined,
    pictures,
    workflow,
  );
  return { sessions, workflow, pictures };
}
async function hub(
  run: (h: RemovedHub & ReturnType<typeof windowOf> & { dir: string }) => unknown,
) {
  const dir = mkdtempSync(join(tmpdir(), "hub-removed-agents-"));
  const h = await removedHub();
  const w = windowOf(h, dir);
  try {
    await run({ ...h, ...w, dir });
  } finally {
    w.sessions.close();
    w.pictures.stop();
    h.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
const asker =
  (secret: string, session = "one") =>
  (operation: string, payload: object = {}, requestId = uuid()) =>
    callOwner(secret, {
      schemaVersion: 1,
      ...{ requestId, operation, payload, session },
    }) as Promise<Reply>;

/** One call of every tool that is about a project, and of every method that is, for project `p`. */
function calls(p: string, h: RemovedHub, key?: string) {
  const at = { projectId: p };
  const id = key ?? h.oscillator;
  const on = { ...at, id, expectedRevision: 5 };
  const digest = "a".repeat(64);
  const review = { note: "x", evidence: "x", verification: "x", remaining: "x" };
  const ofTools: Record<Exclude<keyof typeof tools, "schema" | "desktop">, object> = {
    ...{ list: at, standard: at, inspect: { ...at, id }, next: at, queue: at, requests: at },
    ...{ feed: { ...at, after: 0 }, closing: at, images: at, requirements: at },
    discussions: { ...at, id: h.ofSynth },
    issue: {
      ...at,
      expectedRevision: 5,
      title: "x",
      scope: "x",
      acceptance: "x",
      dependencies: [],
    },
    task: { ...at, expectedRevision: 5, parent: id, title: "x" },
    idea: { ...at, expectedRevision: 5, title: "x" },
    triage: { ...on, outcome: "park", note: "x" },
    ...{ claim: on, progress: { ...on, note: "x" }, release: on },
    review: { ...on, ...review },
    handoff: { ...on, note: "x", recipient: "Tester", kind: "Agent" },
    groom: { ...on, place: "top", note: "x" },
    decide: { ...on, question: "x?", default: "x" },
    acknowledge: { ...at, id, event: 1 },
    discuss: { ...at, discussion: h.ofSynth, action: { type: "reply", to: null, body: "x" } },
    propose: { ...at, expectedRevision: 5, title: "x", why: "x" },
    ...{ projects: {}, project: at, me: { ...at, model: "made-up" } },
    run: { ...at, run: uuid(), role: "worker", service: "claude", state: "running" },
  };
  const change = { version: 2, id: p, expectedRevision: 5, fields: { title: "x" } };
  const target = { projectId: p, revision: 5 };
  const ofMethods: Record<Method, unknown[]> = {
    ...{ preferences: [undefined], planning: [undefined], usage: [undefined], backup: [undefined] },
    save: [{ ...change, requestId: uuid() }],
    cover: [{ projectId: p, key: digest }],
    plan: [],
    draft: [
      { task: "resume", model: "fake", sources: ["brief"], projectId: p, expectedRevision: 5 },
    ],
    work: [
      {
        ...{ projectId: p, requestId: uuid(), expectedRevision: 5 },
        action: { type: "comment", id: h.oscillator, note: "x" },
      },
    ],
    discover: [
      { action: "status", ...target, locationId: uuid() },
      { action: "sync", ...target, repo: "demo/sample" },
    ],
    destinations: [],
    manageLocation: [{ action: "attach", kind: "folder", projectId: p, expectedRevision: 5 }],
    checkLocations: [p],
    shortcut: [{ type: "open", id: uuid(), projectId: p, revision: 5 }],
  };
  return [
    ...Object.entries(ofTools).map(([name, payload]) => ({ name, operation: name, payload })),
    ...Object.entries(ofMethods).flatMap(([method, all]) =>
      all.map((input) => ({
        name: `desktop ${method}`,
        operation: "desktop",
        payload: { method, ...(input === undefined ? {} : { input }) },
      })),
    ),
  ];
}
/** A reply without what is new in every one. */
const plain = ({ requestId: _id, ...reply }: Reply) => JSON.stringify(reply);

test("a removed project answers every tool as one that never was (B145)", async () => {
  await hub(async (h) => {
    const { secret } = await h.sessions.open({ type: "session", name: "Planner" });
    const ask = asker(secret);
    // Every tool there is has a call below, and so has every method of the window.
    const named = calls(h.synth, h);
    expect(new Set(named.map(({ operation }) => operation))).toEqual(
      new Set(Object.keys(tools).filter((name) => name !== "schema")),
    );
    // One by one, since Hub takes only so many calls at once and turns the others away.
    const before: string[] = [];
    for (const { operation, payload } of named) before.push(plain(await ask(operation, payload)));
    // They do reach it before it goes, so what is compared below means something.
    const told = named.flatMap(({ name }, i) => (before[i]?.includes(word) ? [name] : []));
    expect(told).toEqual(
      expect.arrayContaining(["list", "inspect", "discussions", "projects", "project"]),
    );
    const last = h.get(h.synth);
    h.store.remove(h.synth);
    h.sessions.leave(h.synth);
    const never = uuid();
    const [away, none] = [calls(h.synth, h), calls(never, h)];
    for (const [i, { name, operation, payload }] of away.entries()) {
      const reply = plain(await ask(operation, payload));
      const other = plain(await ask(operation, none[i]?.payload ?? {}));
      expect([name, reply.replaceAll(h.synth, "the project")]).toEqual([
        name,
        other.replaceAll(never, "the project"),
      ]);
      expect([name, reply.includes(word)]).toEqual([name, false]);
      if (!["standard", "projects"].includes(name) && !/desktop (pref|plann|usage|back)/.test(name))
        // Refused for the project, and not because the call was a wrong one.
        expect([name, JSON.parse(reply)]).toEqual([
          name,
          expect.objectContaining({
            ok: false,
            reason: expect.stringMatching(/^(unavailable|conflict|changed)$/),
          }),
        ]);
    }
    // Nor by the key of an issue, with no project named. Its letters lead nowhere.
    for (const key of ["SYN-1", "syn-2"])
      for (const operation of ["inspect", "claim", "progress", "requirements"]) {
        const payload = {
          id: operation === "requirements" ? "SYN-R1" : key,
          ...(operation === "claim" || operation === "progress" ? { expectedRevision: 1 } : {}),
          ...(operation === "progress" ? { note: "x" } : {}),
        };
        const strange = { ...payload, id: payload.id.replace(/syn/i, "ZZZ") };
        expect(plain(await ask(operation, payload))).toBe(plain(await ask(operation, strange)));
      }
    // What goes over all projects has the others only.
    for (const operation of ["projects", "queue", "next", "standard"]) {
      const reply = await ask(operation);
      expect([operation, reply.ok]).toEqual([operation, true]);
      expect(JSON.stringify(reply)).not.toMatch(new RegExp(`${word}|${h.synth}|SYN`));
    }
    // And nothing was written meanwhile.
    expect(h.store.putBack(h.synth)).toEqual(last);
  });
}, 30_000);

test("access to one project ends when that is removed, and putting it back gives none (B145)", async () => {
  await hub(async (h) => {
    const grant = { type: "grant", name: "Builder", write: true } as const;
    const synth = await h.sessions.open({ ...grant, projectId: h.synth });
    const radio = await h.sessions.open({ ...grant, projectId: h.radio, name: "Tuner" });
    const full = await h.sessions.open({ type: "session", name: "Planner" });
    expect(await asker(synth.secret)("list")).toMatchObject({ ok: true, title: `${word} synth` });
    // An agent waits for the owner's word on something in each project.
    const hold = (projectId: string, client: string) =>
      h.sessions.gate.hold(
        { client, agent: "x", action: "x", message: "x", detail: "", projectId, project: "x" },
        async () => true,
      );
    const mine = hold(h.synth, synth.id);
    const about = hold(h.synth, full.id);
    const other = hold(h.radio, full.id);
    // A session of a program waits for a permission of its own, in the folder of that project.
    const program = hold(h.synth, "claude:1");
    h.store.remove(h.synth);
    h.sessions.leave(h.synth);
    expect((await mine).decision).toBe("expired");
    expect((await about).decision).toBe("expired");
    const left = h.sessions.gate.list();
    expect(left.map(({ projectId, project }) => [projectId, project])).toEqual([
      [h.radio, "x"],
      [null, null],
    ]);
    h.sessions.gate.close();
    expect([(await other).decision, (await program).decision]).toEqual(["expired", "expired"]);
    expect(h.sessions.status().grants.map(({ name }) => name)).toEqual(["Tuner", "Planner"]);
    expect(await asker(synth.secret)("list")).toEqual({ ok: false, reason: "unavailable" });
    expect(await asker(radio.secret)("list")).toMatchObject({ ok: true });
    h.store.putBack(h.synth);
    expect(await asker(synth.secret)("list")).toEqual({ ok: false, reason: "unavailable" });
    // The same when another Hub on the file took it out, and nothing told this one.
    const later = await h.sessions.open({ ...grant, projectId: h.synth, name: "Later" });
    h.store.remove(h.synth);
    expect(await asker(later.secret)("list")).toEqual({ ok: false, reason: "unavailable" });
    expect(h.sessions.status().grants.map(({ name }) => name)).toEqual(["Tuner", "Planner"]);
    const idle =
      h.store.putBack(h.synth) &&
      (await h.sessions.open({ ...grant, projectId: h.synth, name: "Idle" }));
    h.store.remove(h.synth);
    expect(h.sessions.status().grants.map(({ id }) => id)).not.toContain(idle.id);
  });
});

test("what agents asked Hub for doesn't go on naming a removed project (B145)", async () => {
  await hub(async (h) => {
    const { secret } = await h.sessions.open({ type: "session", name: "Planner" });
    const ask = asker(secret);
    await ask("list", { projectId: h.synth });
    await ask("list", { projectId: h.radio });
    // By a key alone, and through the desktop.
    await ask("inspect", { id: "SYN-1" });
    await ask("project", { projectId: h.synth });
    await ask("desktop", { method: "checkLocations", input: h.synth });
    const named = () => h.sessions.status().events.map(({ project }) => project);
    expect(named().filter((title) => title?.includes(word))).toHaveLength(4);
    h.store.remove(h.synth);
    expect(named()).toEqual(["Radio"]);
    expect(JSON.stringify(h.sessions.status())).not.toContain(word);
    // What it asks from then on is there, without a name that Hub no longer has.
    await ask("list", { projectId: h.synth });
    expect(named()).toEqual([undefined, "Radio"]);
    h.store.putBack(h.synth);
    expect(named()).toHaveLength(6);
  });
});

test("others in a shared discussion keep what is theirs, without the removed project (B145)", async () => {
  await hub(async (h) => {
    const { secret } = await h.sessions.open({
      ...{ type: "grant", name: "Tuner", projectId: h.radio, write: true },
    });
    const ask = asker(secret);
    const before = await ask("discussions");
    expect(JSON.stringify(before)).toContain(`${word} topic`);
    h.store.remove(h.synth);
    const listed = JSON.stringify(await ask("discussions"));
    expect(listed).toContain("Radio topic");
    // Synth's own is gone from Radio, by its ID as well. Radio's own says who it was shared with no more.
    expect(listed).not.toMatch(new RegExp(`${word}|SYN|${h.synth}|${h.ofSynth}`));
    // By its ID it is unknown, as any other would be.
    expect(plain(await ask("discussions", { id: h.ofSynth }))).toBe(
      plain(
        await ask("discussions", { id: h.ofRadio.replace(/^./, (c) => (c === "a" ? "b" : "a")) }),
      ),
    );
    const own = await ask("discussions", { id: h.ofRadio });
    expect(own.ok).toBe(true);
    expect(JSON.stringify(own)).not.toMatch(new RegExp(`${word}|SYN|${h.synth}`));
    h.store.putBack(h.synth);
    const subjects = (reply: Reply) =>
      (reply.discussions as { id: string; subject: string }[]).map(({ id, subject }) => [
        id,
        subject,
      ]);
    expect(subjects(await ask("discussions"))).toEqual(subjects(before));
  });
});

test("an idea that went into a removed project reads as one that was dropped (B65, B145)", async () => {
  await hub(async (h) => {
    const plan = (action: object) =>
      h.store.plan({ requestId: uuid(), expected: h.store.planning().length, action }, undefined);
    const idea = (title: string) =>
      plan({ type: "idea", title, category: "General", prompt: "", text: `${title}, in full` });
    const [moved, kept] = [await idea(`${word} pedal`), await idea("Shelf")];
    await plan({
      ...{ type: "turn", ideaId: moved.requestId, kind: "Note" },
      ...{ text: `${word} note`, source: "" },
    });
    await plan({ type: "move", ideaId: moved.requestId, projectId: h.synth });
    const { secret } = await h.sessions.open({ type: "session", name: "Planner" });
    const read = async () =>
      (await asker(secret)("desktop", { method: "planning" })).result as ReturnType<
        typeof h.store.planning
      >;
    expect(await read()).toEqual(JSON.parse(JSON.stringify(h.store.planning())));
    h.store.remove(h.synth);
    const entries = await read();
    expect(JSON.stringify(entries)).not.toMatch(new RegExp(`${word}|${h.synth}`));
    // The next entry is counted from these, so none is missing, and the other idea is as it was.
    expect(entries.map(({ requestId, expected }) => [requestId, expected])).toEqual(
      h.store.planning().map(({ requestId, expected }) => [requestId, expected]),
    );
    expect(stillTo(conversation(entries, moved.requestId).ended)).toEqual(["back"]);
    expect(conversation(entries, kept.requestId).idea.title).toBe("Shelf");
    // The owner's window reads it as it is, and an agent does again once it is back.
    expect(planningReply({ authorize() {} }, h.store)).toEqual(h.store.planning());
    h.store.putBack(h.synth);
    expect(JSON.stringify(await read())).toContain(`${word} pedal`);
  });
});

test("context pages, docs and pictures of a removed project are out of reach, and what agents left stays (B145)", async () => {
  await hub(async (h) => {
    const pages = join(h.dir, "context");
    const context = contextFolder({
      ...{ profile: h.dir, home: h.dir, name: "Project Hub" },
      projects: () => list(h.store).projects,
      fingerprint: () => JSON.stringify((h.store.all() as Project[]).map((p) => p.id)),
    });
    await context.request({ type: "configure", enabled: true, folder: pages });
    const text = () =>
      readdirSync(pages, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => `${f.name}\n${readFileSync(join(f.parentPath, f.name), "utf8")}`)
        .join("\n");
    expect(text()).toContain(word);
    const notes = join(pages, "projects", "SYN", "handoffs");
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, "left.md"), "What an agent left");
    h.store.remove(h.synth);
    await context.sync();
    expect(text()).not.toContain(word);
    expect(readFileSync(join(notes, "left.md"), "utf8")).toBe("What an agent left");
    h.store.putBack(h.synth);
    await context.sync();
    expect(text()).toContain(word);
    // A note that waits for the owner is out of the Inbox with its project, at once and without a
    // look at the disk. Nothing they press can move its file then, and it waits again afterwards.
    writeFileSync(join(notes, "left.exe"), "Not a note");
    await context.scan();
    const [note] = context.state().drops;
    expect(note).toMatchObject({ project: `${word} synth`, file: "left.md" });
    expect(context.state().skipped).toEqual(["projects/SYN/handoffs/left.exe"]);
    h.store.remove(h.synth);
    expect(context.state()).toMatchObject({ drops: [], skipped: [] });
    for (const type of ["dismiss", "accept"] as const)
      expect(await context.request({ type, id: note?.id ?? "" })).toMatchObject({
        outcome: "gone",
      });
    expect(readFileSync(join(notes, "left.md"), "utf8")).toBe("What an agent left");
    expect(readdirSync(notes).sort()).toEqual(["left.exe", "left.md"]);
    h.store.putBack(h.synth);
    await context.scan();
    expect(context.state()).toMatchObject({ drops: [{ file: "left.md" }] });
    rmSync(join(notes, "left.exe"));
    context.stop();
    // Docs of its folder aren't read, and its pictures aren't cleaned up while it is away.
    h.store.remove(h.synth);
    let built = 0;
    const docs = docsSource({
      locations: (id) => h.store.get(id)?.locations,
      build: async () => {
        built++;
        throw Error("read a folder");
      },
    });
    await expect(docs.request({ type: "list", projectId: h.synth })).rejects.toThrow();
    expect(built).toBe(0);
    const folder = join(h.dir, "_hub", "SYN");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "syn-1-old.png"), "made up");
    const late = pictureDesk({
      ...{ root: join(h.dir, "_hub"), catalog: h.store },
      now: () => Date.now() + 400 * 86_400_000,
    });
    await late.sweep();
    expect(existsSync(join(folder, "syn-1-old.png"))).toBe(true);
    // Nor is anything deleted or written where a removed project's own folder is.
    const own = join(h.dir, "_hub", "RAD");
    mkdirSync(own);
    writeFileSync(join(own, "rad-1-old.png"), "made up");
    h.store.putBack(h.synth);
    const at = h.store.get(h.synth)?.revision ?? 0;
    const location = await inspectLocation(own, "folder");
    h.store.setLocation(
      { action: "attach", kind: "folder", projectId: h.synth, expectedRevision: at },
      location,
    );
    h.store.remove(h.synth);
    expect((await late.sweep())?.state).toBe("inside-project");
    expect(existsSync(join(own, "rad-1-old.png"))).toBe(true);
    const got = await late.place(h.radio, () => {});
    expect(JSON.stringify(got)).toContain("linked to a project");
    expect(JSON.stringify(got)).not.toContain(word);
    late.stop();
  });
});

test("the CLI and MCP find nothing of it either, and have no way to remove or put back (B145)", async () => {
  await hub(async (h) => {
    const file = join(h.dir, "client.cjs");
    buildSync({
      ...{ entryPoints: ["apps/service/client.ts"], bundle: true, platform: "node" },
      outfile: file,
    });
    const { secret } = await h.sessions.open({ type: "session", name: "Planner" });
    h.store.remove(h.synth);
    h.sessions.leave(h.synth);
    const run = async (mode: "cli" | "mcp", name: string, args: unknown) => {
      const env: NodeJS.ProcessEnv = { ...process.env, PROJECT_HUB_GRANT: secret };
      delete env.CLAUDE_CODE_SESSION_ID;
      env.PROJECT_HUB_SESSION = `removed-${mode}`;
      const child = spawn(process.execPath, [file, mode === "cli" ? name : "mcp"], { env });
      const messages = [
        { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
        { method: "notifications/initialized" },
        { id: 2, method: "tools/list" },
        { id: 3, method: "tools/call", params: { name, arguments: args } },
      ].map((message) => JSON.stringify({ jsonrpc: "2.0", ...message }));
      let out = "";
      child.stdout.on("data", (data) => {
        out += data;
      });
      const exit = new Promise((resolve) => child.on("close", resolve));
      child.stdin.end(`${mode === "cli" ? JSON.stringify(args) : messages.join("\n")}\n`);
      await exit;
      return out;
    };
    for (const mode of ["cli", "mcp"] as const) {
      const all = [
        await run(mode, "projects", {}),
        await run(mode, "project", { projectId: h.synth }),
        await run(mode, "list", { projectId: h.synth }),
        await run(mode, "inspect", { id: "SYN-1" }),
        await run(mode, "desktop", { method: "projects", input: { type: "removed" } }),
        await run(mode, "putBack", { projectId: h.synth }),
      ].join("\n");
      expect(all).toContain("Radio");
      expect(all).not.toMatch(new RegExp(`${word}|removed_project|"SYN`));
    }
    expect(h.store.isRemoved(h.synth)).toBe(true);
    // No tool and no method of the window has a word for it.
    const names = [...Object.keys(tools), ...Object.keys(inputs)].join(" ");
    expect(names).not.toMatch(/remove|putBack|restore/i);
  });
}, 30_000);
