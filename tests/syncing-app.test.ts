import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, onTestFinished, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { contextFolder } from "../apps/desktop/context";
import { evaluationRoot, pictureDesk } from "../apps/desktop/evaluation";
import { manageLocation } from "../apps/desktop/locations";
import { moveSession } from "../apps/desktop/moves";
import { projectsDesk } from "../apps/desktop/projects";
import { rulesHere } from "../apps/desktop/rules";
import { agentsHere, rulesFor } from "../apps/desktop/sharing";
import { workflowStore } from "../apps/desktop/workflow";
import { mayStart } from "../apps/runner/choose";
import { realHub, talk } from "../apps/runner/hub";
import type { Shared } from "../packages/contracts/sync";
import { workCommand } from "../packages/contracts/work";
import { picturesOn } from "../packages/core/images";
import { closedToAgents, SyncClosed } from "../packages/core/syncing";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { png } from "./fixtures/pictures";
import {
  brokenConnection,
  computerOn,
  folder,
  limitsOf,
  newServer,
  type On,
  refusedConnection,
  two,
} from "./fixtures/syncDesk";
import { uuid } from "./fixtures/syncing";
import { good } from "./server/fixtures/cloud";

/*
 * The parts of the app that write, with a project that syncs (B106): agents over the channel they
 * use, the owner's window, and what goes up beside the projects.
 */
type Reply = { ok: boolean; reason?: string; why?: string } & Record<string, unknown>;
/** An agent with full access on one of the computers, over the channel that agents use. */
async function agentOn(at: On, name: string) {
  const none = undefined;
  const invoke = () => ({ status: "ok" });
  const workflow = workflowStore({ profile: at.dir });
  const sessions = new Sessions(
    ...([at.store, invoke, Date.now, none, none, none, workflow, none, none, none, none] as const),
    (run) => at.desk.through(run),
  );
  const { secret } = await sessions.open({ type: "session", name });
  onTestFinished(() => sessions.close());
  const asks = (operation: string, payload: object = {}, requestId = uuid()) =>
    callOwner(secret, {
      ...{ schemaVersion: 1, session: "session-1" },
      ...{ requestId, operation, payload },
    }) as Promise<Reply>;
  return { sessions, asks };
}
const paint = { type: "create", fields: { kind: "Issue", title: "Paint", stage: "To do" } };
const isChange = (request: Request) => new URL(request.url).pathname.endsWith("/changes");
const notes = (at: On, id: string) =>
  at
    .get(id)
    .history.flatMap(({ work }) =>
      work?.type === "comment" || work?.type === "progress" ? [work.note] : [],
    );

describe("agents and the owner's window with a project that syncs", () => {
  test("what an agent writes counts once the server has it, and it hears why not", async () => {
    const { desk, laptop, id } = await two();
    const { asks } = await agentOn(desk, "Painter");
    const item = await desk.does(id, paint);
    await asks("claim", {
      ...{ projectId: id, id: item, note: "On it" },
      expectedRevision: desk.get(id).revision,
    });
    const comment = (note: string) => {
      const expectedRevision = desk.get(id).revision;
      return { projectId: id, id: item, expectedRevision, note };
    };
    expect(await asks("progress", comment("Red or green?"))).toMatchObject({ ok: true });
    await laptop.desk.look();
    expect(notes(laptop, id)).toEqual(["Red or green?"]);
    // Nobody can be reached: it can read, and is told why it can't write.
    desk.net.down = true;
    const no = await asks("progress", comment("Green then"));
    expect(no).toMatchObject({ ok: false, reason: "unavailable" });
    expect(no.why).toContain("can't reach the owner's server");
    expect(await asks("list", { projectId: id })).toMatchObject({ ok: true });
    desk.net.down = false;
    // The answer gets lost. The same request again says what came of it, and nothing is there twice.
    let lost = true;
    desk.net.after = (request) => {
      if (isChange(request) && lost) throw brokenConnection();
    };
    const [same, request] = [comment("Green"), uuid()];
    const first = await asks("progress", same, request);
    expect(first.why).toContain("Send the same request with the same requestId again");
    lost = false;
    expect(await asks("progress", same, request)).toMatchObject({ ok: true });
    await laptop.desk.look();
    expect(notes(laptop, id)).toEqual(["Red or green?", "Green"]);
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("an agent that is paused or gone while its change waits its turn writes nothing", async () => {
    const { desk, id, item } = await two();
    const { asks, sessions } = await agentOn(desk, "Painter");
    const other = await desk.does(id, paint);
    let go = () => {};
    const held = new Promise<void>((done) => {
      go = done;
    });
    desk.net.before = (request) => (isChange(request) ? held : undefined);
    const owners = desk.does(id, { type: "comment", id: item, note: "The owner's" });
    const expectedRevision = desk.get(id).revision;
    const late = asks("claim", { projectId: id, id: other, expectedRevision, note: "Late" });
    await new Promise((done) => setTimeout(done, 50));
    sessions.pause(true);
    go();
    await owners;
    expect(await late).toMatchObject({ ok: false, reason: "paused" });
    expect(notes(desk, id)).toEqual(["The owner's"]);
  });

  test("a wait ends on the server too, and where it can't be reached with a later look", async () => {
    const { desk, laptop, id } = await two();
    const { asks, sessions } = await agentOn(desk, "Painter");
    const item = await desk.does(id, paint);
    const at = () => ({ projectId: id, id: item, expectedRevision: desk.get(id).revision });
    good((await asks("claim", { ...at(), note: "On it" })) as never);
    const wait = { for: "The paint has to dry", minutes: 60 };
    const waits = await asks("progress", { ...at(), note: "Dries", wait });
    expect(waits).toMatchObject({ ok: true });
    desk.net.down = true;
    const before = desk.at(id);
    sessions.pause(true);
    await new Promise((done) => setTimeout(done, 20));
    expect(desk.at(id)).toEqual(before);
    desk.net.down = false;
    sessions.tick();
    await expect.poll(() => desk.at(id).revision).toBe(before.revision + 1);
    await laptop.desk.look();
    expect(laptop.at(id)).toEqual(desk.at(id));
    expect(laptop.get(id).history.at(-1)?.work).toMatchObject({ type: "endWait" });
  });

  for (const how of ["can't reach the server", "is on another computer"])
    test(`a wait ends in every other project while one that syncs ${how}`, async () => {
      const { desk, laptop, id } = await two();
      const attic = desk.project("Attic", "AT");
      const { asks, sessions } = await agentOn(desk, "Painter");
      for (const projectId of [attic.id, id]) {
        const item = await desk.does(projectId, paint);
        const at = () => ({ projectId, id: item, expectedRevision: desk.get(projectId).revision });
        good((await asks("claim", { ...at(), note: "On it" })) as never);
        const wait = { for: "The paint has to dry", minutes: 240 };
        good((await asks("progress", { ...at(), note: "Dries", wait })) as never);
      }
      if (how === "is on another computer") {
        await laptop.desk.look();
        good(await laptop.desk.copying.away(id, true));
        await desk.desk.look();
      } else desk.net.down = true;
      const last = (projectId: string) => desk.get(projectId).history.at(-1)?.work?.type;
      sessions.pause(true);
      await expect.poll(() => last(attic.id)).toBe("endWait");
      expect(last(id)).toBe("progress");
      if (how === "is on another computer") return;
      desk.net.down = false;
      await expect
        .poll(() => {
          sessions.tick();
          return last(id);
        })
        .toBe("endWait");
    });

  test("the command that waits wakes no agent for work that the cloud gave it", async () => {
    const { server, desk, id } = await two();
    const { asks } = await agentOn(desk, "Painter");
    const kinds = ["work", "answers", "returned", "checks", "reports", "notes", "messages"];
    const news = async () => {
      const said = await asks("wait", { projectId: id, kinds });
      expect(said).toMatchObject({ ok: true });
      return (said.news as { about: string }[]).filter(({ about }) => about !== "Discussion");
    };
    expect(await news()).toEqual([]);
    const lead = await server.agent({ projects: [id], level: "coordinate" });
    good(await lead.writes("desktop", paint));
    await desk.desk.look();
    const item = [...workspace(desk.get(id)).items.values()].at(-1)?.id;
    good(await lead.writes("claim", { id: item, note: "On it" }));
    const to = { recipient: "Painter", kind: "Agent", note: "Yours now" };
    good(await lead.writes("handoff", { id: item, ...to }));
    await desk.desk.look();
    const feed = JSON.stringify(await asks("feed", { projectId: id, mine: true }));
    expect(feed).not.toContain(item);
    expect(await news()).toEqual([]);
    // Once the owner opened the project to it, it's news like any other.
    desk.sync.allowCloud(id, { all: true });
    expect((await news()).length).toBeGreaterThan(0);
  });

  test("an idea goes into it", async () => {
    const { desk, laptop, id } = await two();
    const through = <T>(run: () => T) => desk.desk.through(run);
    const plan = (action: object) => {
      const cmd = { requestId: uuid(), expected: desk.store.planning().length, action };
      return desk.store.plan(cmd, undefined, undefined, undefined, through);
    };
    const said = { title: "A bird box", category: "Idea", prompt: "", text: "By the door" };
    const idea = await plan({ type: "idea", ...said });
    await plan({ type: "move", ideaId: idea.requestId, projectId: id });
    await laptop.desk.look();
    const last = laptop.get(id).history.at(-1)?.work;
    expect(last).toMatchObject({ type: "create", item: { title: "A bird box" } });
    expect(laptop.store.planning()).toEqual([]);
  });

  test("its folder can be linked, and it can't be taken out of Hub before it's here alone", async () => {
    const { desk, laptop, id } = await two();
    const [folder] = desk.get(id).locations;
    const unlink = () =>
      manageLocation(
        desk.store,
        {
          ...{ action: "detach", projectId: id, locationId: folder?.id },
          expectedRevision: desk.get(id).revision,
        },
        { choose: async () => undefined, confirm: async () => true },
        (run) => desk.desk.through(run),
      );
    desk.net.down = true;
    expect(await unlink()).toMatchObject({
      ...{ ok: false, reason: "storage" },
      why: new SyncClosed(id, "offline").message,
    });
    desk.net.down = false;
    expect(await unlink()).toMatchObject({ ok: true, project: { locations: [] } });
    await laptop.desk.look();
    expect(laptop.at(id)).toEqual(desk.at(id));
    const projects = projectsDesk({ store: desk.store });
    const prompts = { authorize: () => {}, choose: async () => undefined };
    expect(await projects.answer({ type: "remove", projectId: id }, prompts)).toEqual({
      ...{ type: "error", reason: "storage" },
      why: new SyncClosed(id, "synced").message,
    });
  });
});

describe("a folder that moves while the server doesn't answer", () => {
  /** The shed's folder in one location and another one that it can go to. */
  async function moving() {
    const all = await two();
    const { desk, id } = all;
    const [profile, source, target] = ["Profile", "Working/Shed", "Archive"].map((name) =>
      join(realpathSync(desk.dir), name),
    ) as [string, string, string];
    for (const path of [profile, source, target]) mkdirSync(path, { recursive: true });
    writeFileSync(join(source, "plan.txt"), "Four walls");
    const prompts = { authorize() {}, choose: async () => source, confirm: async () => true };
    const { revision: expectedRevision } = desk.get(id);
    const link = { action: "attach", projectId: id, kind: "folder", expectedRevision };
    const linked = await manageLocation(desk.store, link, prompts, desk.desk.through);
    const folder = linked.ok && linked.project.locations.at(-1);
    if (!folder) throw Error("It isn't linked");
    const moves = moveSession(desk.store, profile, desk.desk.through);
    const to = { ...prompts, choose: async () => target };
    const added = await moves({ action: "add", name: "Archive", statuses: [] }, to);
    if (added.kind !== "places" || !added.places[0]) throw Error("It has nowhere to go");
    const move = () =>
      moves(
        {
          ...{ action: "move", id: added.places[0]?.location.id, projectId: id },
          ...{ locationId: folder.id, expectedRevision: desk.get(id).revision },
        },
        prompts,
      );
    const list = async () => {
      const said = await moves({ action: "list" }, prompts);
      return said.kind === "places" ? said.notice : said;
    };
    const linkedTo = () => desk.get(id).locations.find((one) => one.id === folder.id)?.path;
    return { ...all, source, dest: join(target, "Shed"), move, list, linkedTo };
  }

  test("it stays where it went, and Hub sees by itself that the link got there", async () => {
    const { desk, laptop, id, source, dest, move, list, linkedTo } = await moving();
    desk.net.after = (request) => {
      if (!isChange(request)) return;
      desk.net.down = true;
      throw brokenConnection();
    };
    expect(await move()).toEqual({ kind: "error", reason: "recovery" });
    expect([existsSync(source), existsSync(join(dest, "plan.txt"))]).toEqual([false, true]);
    // Nobody knows yet whether the link counts, so the owner is shown both folders.
    expect(linkedTo()).toBe(source);
    expect(await list()).toMatchObject({ source, destination: dest });
    desk.net.after = undefined;
    desk.net.down = false;
    for (const at of [desk, laptop]) await at.desk.look();
    expect(linkedTo()).toBe(dest);
    expect(await list()).toBeUndefined();
    expect(laptop.at(id)).toEqual(desk.at(id));
  });

  test("it goes back where the server never got the change", async () => {
    const { desk, id, source, dest, move, list, linkedTo } = await moving();
    const { revision } = desk.get(id);
    desk.net.down = true;
    expect(await move()).toMatchObject({ kind: "error", reason: "storage" });
    expect([existsSync(source), existsSync(dest)]).toEqual([true, false]);
    expect([linkedTo(), await list()]).toEqual([source, undefined]);
    expect(desk.get(id).revision).toBe(revision);
  });
});

describe("what the owner sends without an answer", () => {
  /** The server takes each change, and its answers get lost, until the function that comes back is called. */
  const answersGetLost = (at: On) => {
    at.net.after = (request) => {
      if (isChange(request)) throw brokenConnection();
    };
    return () => {
      at.net.after = undefined;
    };
  };
  const reports = async () => {
    const { desk, laptop, id } = await two({ waits: 300 });
    const root = evaluationRoot(desk.dir, "Project Hub");
    const { request } = pictureDesk({ root, catalog: desk.store, through: desk.desk.through });
    const bug = { type: "report", id: uuid(), projectId: id, title: "It hums" } as const;
    const sends = (more: object) => request({ ...bug, ...more } as never, () => {});
    const named = (at: On) => picturesOn(at.get(id), bug.id)?.images.map(({ name }) => name);
    const files = () => (existsSync(join(root, "GS")) ? readdirSync(join(root, "GS")) : []);
    return { desk, laptop, id, sends, named, files };
  };

  test("a bug that arrived has its pictures, and is never there twice", async () => {
    const { desk, laptop, id, sends, named, files } = await reports();
    const pictures = [png()];
    const comesBack = answersGetLost(desk);
    expect(await sends({ pictures })).toEqual({ type: "report", problem: "unsure" });
    // Nobody knows yet, so another press says the same, whatever is in the form by then.
    expect(await sends({ pictures })).toEqual({ type: "report", problem: "unsure" });
    expect(await sends({ pictures: [png(0x40)] })).toEqual({ type: "report", problem: "unsure" });
    comesBack();
    expect(await sends({ pictures })).toMatchObject({ project: { id } });
    await laptop.desk.look();
    expect(named(desk)).toHaveLength(1);
    expect([files(), named(laptop)]).toEqual([named(desk), named(desk)]);
    const made = laptop.get(id).history.filter(({ work }) => work?.type === "create");
    expect(made.map(({ work }) => work?.type === "create" && work.item.title)).toEqual([
      ...["The hinge of Garden shed", "It hums"],
    ]);
  });

  test("a bug that never arrived is saved with the pictures of the second try", async () => {
    const { desk, sends, named, files } = await reports();
    // It breaks on the way there, and then the server refuses it, as it would after an update.
    let tries = 0;
    desk.net.before = (request) => {
      if (!isChange(request)) return undefined;
      tries++;
      throw brokenConnection();
    };
    expect(await sends({ pictures: [png()] })).toEqual({ type: "report", problem: "unsure" });
    expect(tries).toBeGreaterThan(0);
    desk.net.before = (request) =>
      isChange(request)
        ? Response.json({ ok: false, reason: "invalid" }, { status: 400 })
        : undefined;
    await desk.desk.look();
    desk.net.before = undefined;
    desk.failures.length = 0;
    expect(desk.sync.waiting()).toEqual([]);
    const pictures = [png(0x40), png(0x50)];
    expect(await sends({ pictures })).toHaveProperty("project");
    expect(named(desk)).toHaveLength(2);
    expect(files().sort()).toEqual(named(desk));
  });

  test("a handoff note that the owner accepts once more counts once, also after a restart", async () => {
    const { desk, laptop, id } = await two({ waits: 300 });
    const target = join(folder(), "Project Hub");
    const opens = () =>
      contextFolder({
        ...{ profile: desk.dir, home: folder(), projects: () => desk.store.all() },
        ...{ fingerprint: () => JSON.stringify(desk.store.revisions()) },
        ...{ everyMs: 60_000, notesEveryMs: 60_000 },
        record: async (projectId, action, requestId) => {
          const saved = await desk.desk.through(() => {
            const expectedRevision = desk.get(projectId).revision;
            const asked = { projectId, requestId, expectedRevision, action };
            return desk.store.work(workCommand.parse(asked), "desktop-owner");
          });
          return { event: saved.revision, at: saved.history.at(-1)?.at ?? "" };
        },
      });
    const first = opens();
    onTestFinished(() => first.stop());
    await first.request({ type: "configure", enabled: true, folder: target });
    const box = join(target, "projects/GS/handoffs");
    mkdirSync(box, { recursive: true });
    writeFileSync(join(box, "note.md"), "# Ideas for the shed\nMaybe green");
    await first.scan();
    const [note] = first.state().drops;
    if (!note) throw Error("No note");
    const comesBack = answersGetLost(desk);
    const accepts = (at: typeof first) => at.request({ type: "accept", id: note.id });
    expect(await accepts(first)).toMatchObject({ outcome: "unsure", state: { drops: [note] } });
    first.stop();
    comesBack();
    await desk.desk.look();
    const second = opens();
    onTestFinished(() => second.stop());
    await second.scan();
    expect(await accepts(second)).toMatchObject({ outcome: "accepted", state: { drops: [] } });
    await laptop.desk.look();
    const isIt = ({ work }: { work?: { type: string } | undefined }) =>
      work?.type === "create" && JSON.stringify(work).includes("Handoff: Ideas for the shed");
    expect(laptop.get(id).history.filter(isIt)).toHaveLength(1);
    // Taken back and accepted once more it's another one.
    const event = laptop.get(id).history.find(isIt)?.revision;
    await desk.does(id, { type: "undo", event });
    expect(await second.undone(id, Number(event))).toBe("back");
    expect(await accepts(second)).toMatchObject({ outcome: "accepted" });
    expect(desk.get(id).history.filter(isIt)).toHaveLength(2);
  });
});

describe("a project that can only be read for now", () => {
  test("none of its work is offered, and whoever reads an issue is told why", async () => {
    const { desk, id } = await two();
    const other = desk.project("Tax papers", "TP");
    const { sessions, asks } = await agentOn(desk, "Painter");
    sessions.closed = (project) => {
      const why = desk.desk.shut(project);
      return why && closedToAgents[why];
    };
    const item = await desk.does(id, paint);
    const mine = await desk.does(other.id, {
      ...paint,
      fields: { ...paint.fields, title: "Sort" },
    });
    const next = async (of: object = {}) => {
      const reply = await asks("next", of);
      return [(reply.items as { id: string }[]).map((row) => row.id).sort(), reply.says];
    };
    expect(await next()).toEqual([[item, mine].sort(), undefined]);
    const read = () => asks("inspect", { projectId: id, id: item });
    expect(await read()).not.toHaveProperty("readOnly");
    desk.net.down = true;
    await desk.desk.look();
    expect(await next()).toEqual([[mine], expect.stringContaining(closedToAgents.offline)]);
    expect(await next({ projectId: id })).toEqual([[], expect.any(String)]);
    expect(await read()).toMatchObject({ ok: true, readOnly: closedToAgents.offline });
    desk.net.down = false;
    await desk.desk.look();
    expect(await next()).toEqual([[item, mine].sort(), undefined]);
  });
  test("the runner starts nothing there, and lets go of its work once it can", async () => {
    const { desk, id } = await two();
    const { sessions } = await agentOn(desk, "Painter");
    sessions.closed = (project) => (desk.desk.shut(project) ? "Not now" : undefined);
    const item = await desk.does(id, paint);
    const grantFile = join(desk.dir, "runner.txt");
    writeFileSync(grantFile, (await sessions.open({ type: "session", name: "Runner" })).secret);
    const who = { grantFile, session: "run-1" };
    const hub = talk(realHub);
    const expectedRevision = desk.get(id).revision;
    await realHub.ask(who, "claim", { projectId: id, id: item, expectedRevision, note: "Begun" });
    expect(await hub.inspect(who, id, item)).toMatchObject({ mine: true });
    desk.net.down = true;
    await desk.desk.look();
    expect(mayStart("worker", await hub.inspect(who, id, item), "again")).toBe("wait");
    expect(await hub.release(who, id, item, "It ran")).toMatchObject({ how: "later" });
    desk.net.down = false;
    await desk.desk.look();
    expect(await hub.release(who, id, item, "It ran")).toMatchObject({ how: "done" });
    expect(await hub.inspect(who, id, item)).toMatchObject({ mine: false });
  });
});

describe("agents that work elsewhere", () => {
  test("they are known by name in projects that sync, and only from computers that count", async () => {
    const { server, desk, laptop, id } = await two();
    const other = desk.project("Tax papers", "TP");
    const { sessions } = await agentOn(desk, "Painter");
    sessions.elsewhere = (project) => desk.desk.elsewhere(project);
    const last = Date.now();
    const about = { made: last - 1e6, last, projects: [id] };
    laptop.own.agents = [
      { ...about, id: uuid(), name: "Planner", level: "coordinate", sessions: ["session-7"] },
      { ...about, id: uuid(), name: "Reader", level: "read", last: undefined },
    ];
    await laptop.desk.look();
    await desk.desk.look();
    const names = (project?: string) => sessions.there(project).map(({ name }) => name);
    expect([names(id), names(other.id), names()]).toEqual([
      ...[["Painter", "Planner", "Reader"], ["Painter"], ["Painter"]],
    ]);
    expect(sessions.there(id)).toMatchObject([
      ...[{ name: "Painter" }, { name: "Planner", sessions: ["session-7"] }],
      { name: "Reader", limited: true },
    ]);
    // Once the owner removed that computer, nothing is said of its agents any more.
    const at = await desk.desk.server();
    if (!at) throw Error("No server");
    good(await server.signed("POST", "/v1/computers/remove", { key: laptop.me.key }, desk.me));
    await desk.desk.trust.removes(at, laptop.me.key, laptop.name, []);
    expect(names(id)).toEqual(["Painter"]);
  });
});

describe("what goes up beside the projects", () => {
  test("only agents that have a project that syncs, under an ID that isn't their access's", async () => {
    const { desk, laptop, id } = await two();
    const other = desk.project("Tax papers", "TP");
    const access = uuid();
    const scope = { projectId: other.id, write: true, expires: Date.now() + 1e6 };
    const grants = [
      { id: access, name: "Painter", started: 1_000, heard: ["session-1"], last: 900_001 },
      { id: uuid(), name: "Accountant", started: 1_000, scope },
      {
        id: uuid(),
        name: "Reader",
        started: 1_000,
        scope: { ...scope, projectId: id, write: false },
      },
    ];
    const agents = agentsHere(grants, [id], desk.sync.aliasFor);
    expect(agents).toMatchObject([
      { name: "Painter", level: "coordinate", projects: [id], last: 900_000 },
      { name: "Reader", level: "read", projects: [id] },
    ]);
    expect(JSON.stringify(agents)).not.toContain(access);
    expect(agentsHere(grants, [id], desk.sync.aliasFor)).toEqual(agents);
    desk.own.agents = agents;
    await desk.desk.look();
    await laptop.desk.look();
    expect(laptop.desk.last()?.agents).toMatchObject(
      agents.map((one) => ({ ...one, computer: desk.me.key })),
    );
  });

  test("the owner's rules go from one computer, as far as they said yes to them there", async () => {
    const { desk, laptop, id } = await two();
    const other = desk.project("Tax papers", "TP");
    const rules = rulesHere({ store: desk.store, profile: desk.dir });
    const set = (never: string) => ({ never, ask: "", may: "", also: "" });
    const saves = (about: object, text: object) =>
      rules.answer({ type: "save", requestId: uuid(), about, text, read: 0 });
    saves({ kind: "shared" }, set("Never paint in the rain."));
    saves({ kind: "project", project: id }, set("Never move the shed."));
    saves({ kind: "project", project: other.id }, set("Never open the folder."));
    const now = () => rulesFor(rules.read(), (one) => !!desk.sync.syncedAt(one));
    expect(now().texts.map(({ about }) => about.kind)).toEqual(["shared", "project"]);
    expect(JSON.stringify(now())).not.toContain("folder");
    desk.own.rules = now();
    await desk.desk.look();
    await laptop.desk.look();
    const from = () => laptop.desk.last()?.rules;
    expect(from()).toMatchObject({ key: desk.me.key, digest: now().digest });
    // The other computer has others, which stay there.
    laptop.own.rules = { digest: "B".repeat(43), texts: [] };
    await laptop.desk.look();
    await laptop.desk.look();
    expect(from()).toMatchObject({ key: desk.me.key });
    // Text that the owner hasn't said yes to on this computer, as after a backup, stays here.
    rmSync(`${desk.dir}/rules-v1.json`);
    expect(now().texts).toEqual([]);
  });

  test("limits on returns go up for projects that sync, and the others stay as they are", async () => {
    const server = await newServer();
    const desk = await computerOn(server, "Desk", { me: server.desk });
    await desk.knows();
    const [one, other] = [desk.project("Garden shed", "GS"), desk.project("Tax papers", "TP")];
    desk.own.returns = { [other.id]: 5 };
    await desk.syncs(one.id);
    desk.desk.wants({ returns: { [one.id]: 2 } });
    await desk.desk.look();
    const { settings } = good(await server.signed("GET", "/v1/settings", undefined, desk.me)) as {
      settings: { settings: Shared };
    };
    expect(limitsOf(settings.settings).returns).toEqual({ [one.id]: 2 });
    expect(JSON.stringify(desk.net.bodies)).not.toContain(other.id);
  });

  test("what was set for a project isn't shared any more once it stays on one computer", async () => {
    const { server, desk, laptop } = await two();
    const { id } = desk.project("Kitchen shelf", "KS");
    const other = desk.project("Paint box", "PB").id;
    desk.own.returns = { [id]: 2, [other]: 4 };
    const starts = (projectId: string) =>
      desk.asks({ type: "start", projectId, computers: [], cloudWork: false }, "Start syncing");
    const settings = async () => {
      const reply = await server.signed("GET", "/v1/settings", undefined, desk.me);
      const { settings } = good(reply) as { settings: { settings: Shared } };
      return { ...settings.settings, ...limitsOf(settings.settings) };
    };
    for (const project of [id, other]) {
      good(await starts(project));
      for (const at of [desk, laptop, desk]) await at.desk.look();
      good(await laptop.desk.copying.brings(project));
    }
    await laptop.desk.look();
    expect(await settings()).toMatchObject({
      ...{ returns: { [id]: 2, [other]: 4 }, copies: { [id]: [desk.me.key] } },
    });
    expect(laptop.own.returns).toEqual({ [id]: 2, [other]: 4 });

    for (const keep of [true, false]) {
      expect(await desk.desk.copying.away(id, keep)).toEqual({ ok: true });
      // Something the owner had just changed doesn't go up after that either.
      for (const at of [laptop, desk, laptop, desk]) await at.desk.look();
      const had = await settings();
      expect(JSON.stringify(had)).not.toContain(id);
      expect(had).toMatchObject({ returns: { [other]: 4 } });
      for (const at of [laptop, desk]) await at.desk.look();
      expect((await settings()).n).toBe(had.n);
      // Both still know it, so whichever of them has it sync again sends it along.
      expect([desk.own.returns, laptop.own.returns]).toMatchObject([{ [id]: 2 }, { [id]: 2 }]);
      good(await starts(id));
      for (const at of [desk, laptop]) await at.desk.look();
      expect([keep, desk.mode(id), laptop.mode(id)]).toEqual([keep, "on", "on"]);
      expect(await settings()).toMatchObject({ returns: { [id]: 2, [other]: 4 } });
    }
    expect([desk.failures, laptop.failures]).toEqual([[], []]);
  });

  test("a computer that takes a project back sends its limit along again", async () => {
    const { server, desk, laptop, id } = await two();
    desk.own.returns = { [id]: 2 };
    desk.desk.wants({ returns: { [id]: 2 } });
    for (const at of [desk, laptop]) await at.desk.look();
    expect(await desk.desk.copying.away(id, true)).toEqual({ ok: true });
    for (const at of [desk, laptop]) await at.desk.look();
    const settings = async () => {
      const reply = await server.signed("GET", "/v1/settings", undefined, laptop.me);
      const { settings } = good(reply) as { settings: { settings: Shared } };
      return limitsOf(settings.settings).returns;
    };
    expect([await settings(), laptop.own.returns]).toEqual([{}, { [id]: 2 }]);
    good(await laptop.asks({ type: "takeBack", projectId: id }, "Take it back"));
    for (const at of [laptop, desk, laptop, desk]) await at.desk.look();
    expect([laptop.mode(id), await settings()]).toEqual(["on", { [id]: 2 }]);
    expect([desk.own.returns, laptop.own.returns]).toEqual([{ [id]: 2 }, { [id]: 2 }]);
  });

  test("nor of one whose first copy was stopped on its way", async () => {
    const { server, desk } = await two();
    const { id } = desk.project("Kitchen shelf", "KS");
    desk.own.returns = { [id]: 2 };
    const start = { type: "start" as const, projectId: id, computers: [], cloudWork: false };
    desk.net.before = (request) => {
      if (request.url.includes("/copy")) throw refusedConnection();
    };
    good(await desk.asks(start, "Start syncing"));
    await desk.desk.look();
    const settings = async () =>
      JSON.stringify(await server.signed("GET", "/v1/settings", undefined, desk.me));
    expect([desk.mode(id), await settings()]).toEqual(["first", expect.stringContaining(id)]);
    desk.net.before = undefined;
    good(await desk.asks({ type: "stop", projectId: id }, "Stop sending"));
    for (let i = 0; i < 2; i++) await desk.desk.look();
    expect(desk.mode(id)).toBe("here");
    expect(await settings()).not.toContain(id);
    expect([desk.own.returns, desk.failures]).toEqual([{ [id]: 2 }, []]);
  });

  test("the server hears of a new short name", async () => {
    const { desk, laptop, id } = await two();
    const { revision } = desk.get(id);
    await desk.desk.through(() =>
      desk.store.save({
        ...{ version: 2, id, requestId: uuid(), expectedRevision: revision },
        fields: { title: "Garden shed", key: "SHED" },
      }),
    );
    await laptop.desk.look();
    expect(laptop.get(id).key).toBe("SHED");
    await laptop.desk.look();
    expect(laptop.desk.last()?.projects).toMatchObject([{ id, prefix: "SHED" }]);
  });
});
