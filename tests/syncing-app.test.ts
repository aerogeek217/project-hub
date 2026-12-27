import { rmSync } from "node:fs";
import { describe, expect, onTestFinished, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { manageLocation } from "../apps/desktop/locations";
import { projectsDesk } from "../apps/desktop/projects";
import { rulesHere } from "../apps/desktop/rules";
import { agentsHere, rulesFor } from "../apps/desktop/sharing";
import { workflowStore } from "../apps/desktop/workflow";
import { SyncClosed } from "../packages/core/syncing";
import { callOwner } from "../packages/platform/channel";
import { brokenConnection, computerOn, newServer, type On, two } from "./fixtures/syncDesk";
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
      settings: { settings: { returns: object } };
    };
    expect(settings.settings.returns).toEqual({ [one.id]: 2 });
    expect(JSON.stringify(desk.net.bodies)).not.toContain(other.id);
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
