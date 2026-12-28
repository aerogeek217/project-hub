import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import type { SyncRequest } from "../packages/contracts/syncing";
import { shutAt } from "../packages/core/fromCloud";
import { quoted } from "../packages/core/joined";
import { placesIn } from "../packages/core/outside";
import { closedSaid, closedWords, SyncClosed } from "../packages/core/syncing";
import {
  allowPrompt,
  failedWords,
  goOnPrompt,
  insteadPrompt,
  leftPrompt,
  settleAnswers,
  settlePrompt,
  startPrompt,
  stoppedWords,
  syncFailed,
} from "../packages/core/syncPrompts";
import { workspace } from "../packages/core/work";
import {
  brokenConnection,
  computerOn,
  folder,
  newServer,
  type On,
  pairs,
  two,
} from "./fixtures/syncDesk";
import { home } from "./fixtures/syncing";
import { good } from "./server/fixtures/cloud";

/* The switch at the top of a project, from what the window asks to what the server gets (B106). */
const comment = (id: string, note: string) => ({ type: "comment", id, note });
const start = (projectId: string, more: Partial<Extract<SyncRequest, { type: "start" }>> = {}) => ({
  type: "start" as const,
  projectId,
  computers: [],
  cloudWork: false,
  ...more,
});
const yes = "Start syncing";
/** Whoever of these joined counts for the other, and nothing syncs yet. */
async function pair() {
  const server = await newServer();
  const desk = await computerOn(server, "Desk", { me: server.desk });
  await desk.knows();
  const laptop = await computerOn(server, "Laptop");
  await pairs(server, desk, laptop);
  return { server, desk, laptop };
}
const renames = (at: On, id: string, key: string) =>
  at.desk.through(() =>
    at.store.save({
      ...{ version: 2, requestId: crypto.randomUUID(), id },
      ...{ expectedRevision: at.get(id).revision, fields: { title: at.get(id).title, key } },
    } as never),
  );
/** All that this computer sent since, but for its questions what is new. */
const sent = ({ net }: On) => net.sent.filter((one) => !/^POST \/v1\/news|^GET /.test(one));
const looks = async (...all: On[]) => {
  for (let n = 0; n < 2; n++) for (const at of all) await at.desk.look();
};
/** A first copy as far as it has to go by itself. */
async function goes(at: On, id: string) {
  await at.desk.look();
  await at.desk.copying.goesOn(id);
}

describe("turning it on (S04)", () => {
  test("Hub says what goes, a no sends nothing, and a yes sends that project alone", async () => {
    const { server, desk, laptop } = await pair();
    const [shed, kite, boat] = [
      desk.project("Garden shed", "GS"),
      desk.project("Kite workshop", "KW"),
      desk.project("Paper boat", "PB"),
    ];
    desk.work(shed.id, comment(shed.item, `The plans are in ${home}\\plans`));
    desk.work(shed.id, comment(shed.item, "Ask at https://timber.example"));
    desk.work(shed.id, comment(shed.item, "Green, and not/or blue"));
    const before = sent(desk).length;
    const reply = await desk.asks({ type: "offer", projectId: shed.id });
    if (!reply.ok || !reply.offer) throw Error("No offer");
    const { offer } = reply;
    expect(offer).toMatchObject({
      places: 2,
      pictures: 0,
      computers: [{ key: laptop.me.key, name: "Laptop" }],
    });
    expect(offer.issues).toBeGreaterThan(0);
    expect(offer.messages).toBeGreaterThan(0);
    expect(desk.asked).toEqual([]);

    expect(await desk.asks(start(shed.id))).toMatchObject({ ok: true });
    expect(desk.asked).toMatchObject([
      { message: `Send ${quoted("Garden shed")} to your server?` },
    ]);
    expect(desk.asked[0]?.detail).toContain("2 texts seem to have a folder path or an address");
    expect(desk.asked[0]?.detail).toContain("None of your other computers gets a copy.");
    expect(sent(desk)).toHaveLength(before);
    expect([desk.mode(shed.id), await desk.shows(shed.id)]).toEqual([undefined, { is: "off" }]);

    const from = desk.net.bodies.length;
    expect(await desk.asks(start(shed.id), yes)).toMatchObject({ ok: true });
    await goes(desk, shed.id);
    expect(await desk.shows(shed.id)).toEqual({ is: "current" });
    expect(await desk.shows(kite.id)).toEqual({ is: "off" });
    desk.work(kite.id, comment(kite.item, "Yellow"));
    desk.work(boat.id, comment(boat.item, "Blue"));
    await desk.desk.look();
    const all = [...desk.net.sent, ...desk.net.bodies.slice(from)].join("\n");
    for (const { id } of [kite, boat]) expect(all).not.toContain(id);
    for (const title of ["Kite workshop", "Paper boat"]) expect(all).not.toContain(title);
    const there = good(await server.signed("GET", "/v1/projects")).projects;
    expect(there).toEqual([shed.id]);
  });

  test("the computers that were ticked get a copy, and another can still get it", async () => {
    const { desk, laptop } = await pair();
    const [shed, kite] = [desk.project("Garden shed", "GS"), desk.project("Kite workshop", "KW")];
    good(await desk.asks(start(shed.id, { computers: [laptop.me.key], cloudWork: true }), yes));
    expect(desk.asked.at(-1)?.detail).toContain("“Laptop” gets a copy.");
    good(await desk.asks(start(kite.id), yes));
    for (const { id } of [shed, kite]) await goes(desk, id);
    await laptop.desk.look();
    await laptop.desk.look();
    expect([laptop.mode(shed.id), laptop.mode(kite.id)]).toEqual(["on", undefined]);
    // What agents may take is for each computer alone.
    expect(desk.get(shed.id).cloudWork).toEqual({ all: true });
    expect(laptop.get(shed.id).cloudWork).toBeUndefined();
    const { status } = await laptop.asks({ type: "status" });
    expect(status.others).toEqual([{ id: kite.id, title: "Kite workshop", key: "KW" }]);
    good(await laptop.asks({ type: "bring", projectId: kite.id }));
    expect(laptop.at(kite.id)).toEqual(desk.at(kite.id));
    expect(await laptop.shows(kite.id)).toEqual({ is: "current" });
    await laptop.desk.look();
    await desk.desk.look();
    expect(desk.desk.trust.copiesOf(kite.id)).toEqual([desk.me.key, laptop.me.key]);
  });

  test("a short name that another project on the server has is changed first", async () => {
    const { desk, laptop } = await pair();
    const [one, other] = [desk.project("Garden shed", "GS"), laptop.project("Glass sailing", "GS")];
    good(await desk.asks(start(one.id), yes));
    await goes(desk, one.id);
    for (const type of ["offer", "start"] as const)
      expect(
        await laptop.asks(type === "start" ? start(other.id) : { type, projectId: other.id }, yes),
      ).toMatchObject({ ok: false, text: syncFailed.prefix("GS", "Garden shed") });
    expect([laptop.asked, laptop.mode(other.id)]).toEqual([[], undefined]);
  });

  test("the owner stops a first copy on its way, and nothing of it stays there", async () => {
    const { server, desk } = await pair();
    const { id, item } = desk.project("Garden shed", "GS");
    let stopping: Promise<unknown> | undefined;
    desk.net.after = (request) => {
      if (request.method !== "PUT" || !request.url.includes("/copy")) return;
      stopping ??= desk.asks({ type: "stop", projectId: id }, "Stop sending");
    };
    good(await desk.asks(start(id), yes));
    await goes(desk, id);
    desk.net.after = undefined;
    expect(await stopping).toMatchObject({ ok: true });
    expect([desk.mode(id), await desk.shows(id)]).toEqual(["here", { is: "off" }]);
    expect(await server.signed("GET", `/v1/projects/${id}`)).toMatchObject({ status: 404 });
    expect(await server.signed("POST", `/v1/projects/${id}/copied`, {})).not.toMatchObject({
      ok: true,
    });
    await desk.does(id, comment(item, "Only here"));
    good(await desk.asks(start(id), yes));
    await goes(desk, id);
    expect([desk.mode(id), desk.failures]).toEqual(["on", []]);
  });

  test("it can't begin without the server, or before the owner chose which lists count", async () => {
    const { desk, laptop } = await pair();
    const { id } = desk.project("Garden shed", "GS");
    desk.net.down = true;
    const no = (why: Parameters<typeof failedWords>[0]) => ({ ok: false, text: failedWords(why) });
    expect(await desk.asks({ type: "offer", projectId: id })).toMatchObject(no("offline"));
    desk.net.down = false;
    const lists = desk.store.preferences();
    const garden = { id: crypto.randomUUID(), name: "Garden", color: "#218467" };
    desk.store.configure({ ...lists, tags: [garden] }, undefined);
    good(await desk.asks(start(id), yes));
    await goes(desk, id);
    const other = laptop.project("Kite workshop", "KW");
    const had = laptop.store.preferences();
    const wind = { id: crypto.randomUUID(), name: "Wind", color: "#4775af" };
    laptop.store.configure({ ...had, tags: [wind] }, undefined);
    expect(await laptop.asks(start(other.id), yes)).toMatchObject(no("lists"));
    expect((await laptop.asks({ type: "status" })).status.differs).toBe(true);
    good(await laptop.asks({ type: "lists" }));
    expect((await laptop.asks({ type: "status" })).status.differs).toBe(true);
    expect(laptop.asked[0]?.detail).toContain("only on your server “Garden”; only here “Wind”");
    good(await laptop.asks({ type: "lists" }, "Use both"));
    expect((await laptop.asks({ type: "status" })).status.differs).toBe(false);
    await desk.desk.look();
    const names = (at: On) => at.store.preferences().tags.map(({ name }) => name);
    expect([names(laptop).sort(), names(desk).sort()]).toEqual([
      ["Garden", "Wind"],
      ["Garden", "Wind"],
    ]);
    good(await laptop.asks(start(other.id), yes));
  });
});

describe("two projects with the same issue prefix", () => {
  const notes = (at: On, id: string) =>
    at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
  const taken = (prefix: string, title: string, removed = false) => ({
    is: "stopped",
    text: stoppedWords({ doubt: "named", at: "", prefix }, undefined, { title, removed }),
  });

  test("one gets it on another computer, stops here alone, and goes on once it's free", async () => {
    const { desk, laptop, id, item } = await two();
    const attic = desk.project("Attic", "AT");
    await desk.syncs(attic.id);
    good(await laptop.desk.copying.brings(attic.id));
    const plans = laptop.project("Shed plans", "SHED");
    await renames(desk, id, "SHED");
    await desk.does(id, comment(item, "Another prefix"));
    await desk.does(attic.id, comment(attic.item, "In the attic"));
    await looks(laptop);
    expect(await laptop.shows(id)).toEqual(taken("SHED", "Shed plans"));
    expect(await laptop.shows(id)).toMatchObject({ text: expect.stringContaining("“Shed plans”") });
    expect([notes(laptop, attic.id), laptop.failures]).toEqual([["In the attic"], []]);
    // It's still in the way, so nothing is asked again and again.
    const at = laptop.why(id)?.at;
    await looks(laptop);
    expect(laptop.why(id)?.at).toBe(at);
    await renames(laptop, plans.id, "SP");
    await looks(laptop);
    expect([await laptop.shows(id), notes(laptop, id)]).toEqual([
      ...[{ is: "current" }, ["Another prefix"]],
    ]);
    await laptop.does(id, comment(item, "From the laptop"));
    // Whoever has the prefix now is found by it, and by the one from before as well.
    const owners = ["SHED", "GS", "SP"].map((prefix) => laptop.store.keyOwner(prefix));
    expect(owners).toEqual([id, id, plans.id]);
  });

  test("the other one was taken out of Hub, and the owner hears that too", async () => {
    const { desk, laptop, id } = await two();
    const plans = laptop.project("Shed plans", "SHED");
    laptop.store.remove(plans.id);
    await renames(desk, id, "SHED");
    await looks(laptop);
    expect(await laptop.shows(id)).toEqual(taken("SHED", "Shed plans", true));
    laptop.store.putBack(plans.id);
    await renames(laptop, plans.id, "SP");
    await looks(laptop);
    expect(await laptop.shows(id)).toEqual({ is: "current" });
  });

  test("two get it on two computers at once, and one of them gets another", async () => {
    const { desk, laptop, id } = await two();
    const attic = desk.project("Attic", "AT");
    await desk.syncs(attic.id);
    good(await laptop.desk.copying.brings(attic.id));
    await Promise.all([renames(desk, id, "SHED"), renames(laptop, attic.id, "SHED")]);
    await looks(desk, laptop);
    expect([await desk.shows(attic.id), await laptop.shows(id)]).toEqual([
      ...[taken("SHED", "Garden shed"), taken("SHED", "Attic")],
    ]);
    await renames(desk, id, "GSH");
    await looks(desk, laptop);
    for (const at of [desk, laptop]) {
      expect([at.get(id).key, at.get(attic.id).key]).toEqual(["GSH", "SHED"]);
      expect([await at.shows(id), await at.shows(attic.id)]).toEqual([
        ...[{ is: "current" }, { is: "current" }],
      ]);
      expect([at.store.keyOwner("SHED"), at.store.keyOwner("GSH")]).toEqual([attic.id, id]);
      expect(at.failures).toEqual([]);
    }
  });

  test("nobody else gets one that is on its way to the server", async () => {
    const { desk, id } = await two({ waits: 300 });
    const plans = desk.project("Shed plans", "SP");
    desk.net.after = (request) => {
      if (request.url.endsWith("/changes")) throw brokenConnection();
    };
    await expect(renames(desk, id, "SHED")).rejects.toThrow(closedWords.unsure);
    await expect(renames(desk, plans.id, "SHED")).rejects.toThrow(closedWords.offline);
    desk.net.after = undefined;
    await looks(desk);
    await expect(renames(desk, plans.id, "SHED")).rejects.toThrow("Prefix taken");
    expect([desk.get(id).key, desk.get(plans.id).key, desk.failures]).toEqual(["SHED", "SP", []]);
  });

  test("one that would come here says which project is in the way", async () => {
    const { desk, laptop } = await pair();
    const { id } = desk.project("Garden shed", "GS");
    await desk.syncs(id);
    const other = laptop.project("Glass sailing", "GS");
    await laptop.desk.look();
    const gets = () => laptop.asks({ type: "bring", projectId: id });
    const text = syncFailed.comes("GS", { title: "Glass sailing", removed: false });
    expect(await gets()).toMatchObject({ ok: false, text });
    await renames(laptop, other.id, "GL");
    good(await gets());
    expect(["GS", "GL"].map((prefix) => laptop.store.keyOwner(prefix))).toEqual([id, other.id]);
  });
});

describe("a project on its way back to all computers", () => {
  test("stays in Hub until it's there, or until the owner stops that", async () => {
    const { desk, laptop, id } = await two();
    good(await desk.desk.copying.away(id, true));
    const removes = () => desk.desk.through(() => desk.store.remove(id));
    desk.net.down = true;
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.copying.goesOn(id);
    await expect(removes()).rejects.toThrow(closedWords.synced);
    good(await desk.asks({ type: "stop", projectId: id }, "Stop sending"));
    await removes();
    desk.net.down = false;
    desk.store.putBack(id);
    // Nothing of it was forgotten: it's on this computer alone, as before.
    await looks(desk, laptop);
    expect([desk.mode(id), laptop.mode(id), desk.why(id)]).toEqual(["here", "away", undefined]);
  });
});

describe("a project that is on the server already", () => {
  test("isn't sent there again, and Get a copy goes on with it", async () => {
    const { server, desk, laptop } = await pair();
    const { id, item } = desk.project("Garden shed", "GS");
    // The laptop has it as it was before it synced, as from a backup.
    const dir = folder();
    const db = new DatabaseSync(desk.path);
    db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
    db.close();
    await desk.syncs(id);
    await desk.does(id, comment(item, "Later"));
    const tablet = await computerOn(server, "Tablet", { dir });
    await pairs(server, desk, tablet);
    await tablet.desk.look();
    expect(await tablet.asks(start(id), yes)).toMatchObject({ ok: false, text: syncFailed.there });
    expect([tablet.asked, tablet.mode(id), laptop.mode(id)]).toEqual([[], undefined, undefined]);
    good(await tablet.asks({ type: "bring", projectId: id }));
    expect([tablet.at(id), await tablet.shows(id)]).toEqual([desk.at(id), { is: "current" }]);
    // An agent worked in it, with a path on this computer, and both go on under what others know.
    await tablet.does(id, comment(item, "On top of it"));
    await desk.desk.look();
    expect([desk.at(id), desk.mode(id)]).toEqual([tablet.at(id), "on"]);
    expect(
      tablet
        .get(id)
        .history.map(({ work }) => JSON.stringify(work ?? ""))
        .join(),
    ).toContain("hinge.png");
  });
});

describe("a project that was changed here since a backup from before it synced", () => {
  async function restored() {
    const { server, desk } = await pair();
    const { id, item, topic } = desk.project("Garden shed", "GS");
    const dir = folder();
    const db = new DatabaseSync(desk.path);
    db.exec(`VACUUM INTO '${join(dir, "hub.sqlite")}'`);
    db.close();
    await desk.syncs(id);
    await desk.does(id, comment(item, "Later"));
    const tablet = await computerOn(server, "Tablet", { dir });
    await tablet.does(id, comment(item, "Only here"));
    await pairs(server, desk, tablet);
    await tablet.desk.look();
    return { desk, tablet, id, item, topic };
  }
  const notesOf = (at: On, id: string) =>
    at.get(id).history.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));

  test("asks whether the server's version takes its place, and a no changes nothing", async () => {
    const { desk, tablet, id, item } = await restored();
    const was = tablet.get(id);
    expect(await tablet.asks({ type: "bring", projectId: id })).toMatchObject({ ok: true });
    expect(tablet.asked.map(({ message }) => message)).toEqual([
      insteadPrompt("Garden shed").message,
    ]);
    expect([tablet.get(id), tablet.mode(id), tablet.backups()]).toEqual([was, undefined, 0]);
    good(await tablet.asks({ type: "bring", projectId: id }, "Use the server's version"));
    expect([tablet.at(id), tablet.mode(id), tablet.backups()]).toEqual([desk.at(id), "on", 1]);
    expect(notesOf(tablet, id)).toEqual(["Later"]);
    // Both go on with it.
    await tablet.does(id, comment(item, "On top of it"));
    await desk.desk.look();
    expect(notesOf(desk, id)).toEqual(["Later", "On top of it"]);
    expect([desk.at(id), desk.mode(id)]).toEqual([tablet.at(id), "on"]);
  });

  const bring = (projectId: string) => ({ type: "bring" as const, projectId });
  test.each(["an entry", "a message"])(
    "%s written while the backup is made is in a backup before anything is replaced",
    async (what) => {
      const { desk, tablet, id, item, topic } = await restored();
      const { sizeOf } = tablet.sync;
      let written: ReturnType<typeof sizeOf> | undefined;
      tablet.own.saving = async () => {
        if (written) return;
        if (what === "an entry") await tablet.does(id, comment(item, "While it saves"));
        else await tablet.tells(id, topic, { type: "reply", body: "While it saves" });
        written = sizeOf(id);
      };
      good(await tablet.asks(bring(id), "Use the server's version"));
      expect(written).toBeDefined();
      expect([tablet.saved(id), tablet.backups()]).toEqual([written, 2]);
      expect([tablet.at(id), tablet.mode(id)]).toEqual([desk.at(id), "on"]);
    },
  );

  test("stays as it is where somebody writes in it all the while", async () => {
    const { tablet, id, item } = await restored();
    tablet.own.saving = () => tablet.does(id, comment(item, "Again"));
    const text = syncFailed.changed;
    const answer = await tablet.asks(bring(id), "Use the server's version");
    expect(answer).toMatchObject({ ok: false, text });
    expect(tablet.mode(id)).toBeUndefined();
    expect(notesOf(tablet, id)).toEqual(["Only here", "Again", "Again", "Again"]);
  });

  test("stays as it is where the rest can't come after all", async () => {
    const { desk, tablet, id } = await restored();
    // It got a prefix there that another project has here.
    await renames(desk, id, "GL");
    tablet.project("Glass sailing", "GL");
    const was = tablet.get(id);
    const answer = await tablet.asks({ type: "bring", projectId: id }, "Use the server's version");
    const text = syncFailed.comes("GL", { title: "Glass sailing", removed: false });
    expect(answer).toMatchObject({ ok: false, text });
    expect([tablet.get(id), tablet.mode(id)]).toEqual([was, undefined]);
  });
});

describe("while it syncs (S06, S08)", () => {
  test("the switch says how it goes, and on the other computer who has the project", async () => {
    const { desk, laptop, id } = await two();
    expect(await desk.shows(id)).toEqual({ is: "current" });
    desk.net.down = true;
    await desk.desk.look();
    expect(await desk.shows(id)).toEqual({ is: "offline" });
    desk.net.down = false;
    desk.net.before = () => new Response("Too many", { status: 429 });
    await desk.desk.look();
    const limit = await desk.shows(id);
    expect(limit).toMatchObject({ is: "limit" });
    if (limit?.is === "limit") expect(limit.until).toMatch(/T00:00:00.000Z$/);
    desk.net.before = undefined;
    await desk.desk.look();
    expect(await desk.shows(id)).toEqual({ is: "current" });

    good(await desk.asks({ type: "stop", projectId: id }));
    expect(desk.mode(id)).toBe("on");
    good(await desk.asks({ type: "stop", projectId: id }, "Keep a copy to read"));
    expect(await desk.shows(id)).toEqual({ is: "off" });
    await laptop.desk.look();
    expect(await laptop.shows(id)).toEqual({ is: "away", computer: "Desk" });
    good(await laptop.asks({ type: "takeBack", projectId: id }));
    expect(laptop.mode(id)).toBe("away");
    good(await laptop.asks({ type: "takeBack", projectId: id }, "Take it back"));
    expect(laptop.asked.at(-1)?.message).toBe("Take “Garden shed” back from “Desk”?");
    expect(await laptop.shows(id)).toEqual({ is: "current" });
    await desk.desk.look();
    expect(await desk.shows(id)).toMatchObject({
      ...{ is: "stopped" },
      text: stoppedWords({ doubt: "taken", at: "" }, undefined),
    });
    good(await desk.asks({ type: "settle", projectId: id }));
    expect(desk.mode(id)).toBe("stopped");
    good(await desk.asks({ type: "settle", projectId: id }, "Use the server's version"));
    expect([await desk.shows(id), desk.backups()]).toEqual([{ is: "current" }, 1]);
    expect(desk.at(id)).toEqual(laptop.at(id));
  });

  test("with nothing kept the server has nothing of it, and the project goes on here", async () => {
    const { server, desk, id, item } = await two();
    good(await desk.asks({ type: "stop", projectId: id }, "Delete it from the server"));
    expect(await server.signed("GET", `/v1/projects/${id}`)).toMatchObject({ status: 404 });
    await desk.does(id, comment(item, "Alone"));
    expect(await desk.shows(id)).toEqual({ is: "off" });
  });

  test("a computer that left the server keeps the project for itself once the owner says so", async () => {
    const { desk, id, item } = await two();
    desk.leaves();
    await desk.desk.look();
    const { status } = await desk.asks({ type: "status" });
    expect(status).toMatchObject({ out: true, projects: [{ id, state: { is: "closed" } }] });
    await expect(desk.does(id, comment(item, "Mine"))).rejects.toThrow();
    good(await desk.asks({ type: "stop", projectId: id }, "Keep it here only"));
    await desk.does(id, comment(item, "Mine"));
    // It's in no server, so nothing shows of this any more.
    expect(await desk.shows(id)).toMatchObject({ is: "off" });
  });

  test("the owner allows an issue as they saw it, and not what came after that", async () => {
    const { server, desk, id } = await two();
    const lead = await server.agent({ projects: [id], level: "coordinate" });
    const create = { type: "create", fields: { kind: "Issue", title: "Hang the door" } };
    good(await lead.writes("desktop", create));
    await desk.desk.look();
    const [item] = [...workspace(desk.get(id)).items.values()].filter(
      ({ title }) => title === "Hang the door",
    );
    if (!item) throw Error("It didn't come");
    const isShut = () => shutAt(desk.get(id), item) !== undefined;
    expect(isShut()).toBe(true);
    const seen = desk.get(id).revision;
    const allow = { type: "allow", projectId: id, item: { id: item.id, seen } } as const;
    good(await desk.asks(allow));
    expect(isShut()).toBe(true);
    // Its words change in the cloud while the question is there, so the owner hasn't read these.
    const answer = async () => {
      const fields = { kind: "Issue", title: item.title, description: "Throw the shed away" };
      good(await lead.writes("desktop", { type: "edit", id: item.id, fields }));
      await desk.desk.look();
      return `Allow ${desk.asked.at(-1)?.answers[0]?.slice(6)}`;
    };
    good(await desk.asks(allow, answer));
    expect(desk.get(id).cloudWork?.items?.[item.id]).toBe(seen);
    expect(isShut()).toBe(true);
    const now = { id: item.id, seen: desk.get(id).revision };
    good(await desk.asks({ ...allow, item: now }, desk.asked.at(-1)?.answers[0]));
    expect(isShut()).toBe(false);
    good(await desk.asks({ type: "allow", projectId: id }, "Allow it"));
    expect((await desk.asks({ type: "status" })).status.projects).toMatchObject([
      { id, cloudWork: true },
    ]);
    good(await desk.asks({ type: "askFirst", projectId: id }));
    expect(desk.get(id).cloudWork?.all).toBeUndefined();
    expect(isShut()).toBe(false);
  });
});

describe("a project that syncs with a server which this computer isn't in any more", () => {
  const settle = (projectId: string) => ({ type: "settle" as const, projectId });
  const stop = (projectId: string) => ({ type: "stop" as const, projectId });
  const takeBack = (projectId: string) => ({ type: "takeBack" as const, projectId });
  /** It leaves the server, and then it's in none or in another one. */
  const goes = async (at: On, where: string) => {
    at.leaves();
    await at.desk.look();
    if (where === "none") return;
    await at.moves(await newServer("https://other.example"));
    await looks(at);
  };
  /** It's on this computer alone: whatever is done with it stays here, and no server hears of it. */
  async function isAlone(at: On, id: string, item: string) {
    expect([at.mode(id), await at.shows(id)]).toEqual(["here", { is: "off" }]);
    const from = sent(at).length;
    await at.does(id, comment(item, "Alone"));
    await looks(at);
    expect([at.mode(id), await at.shows(id), sent(at).slice(from)]).toEqual([
      ...["here", { is: "off" }, []],
    ]);
  }

  test.each(["none", "another"])("says so and can be switched off, in %s", async (where) => {
    const { desk, id, item } = await two();
    await goes(desk, where);
    expect(await desk.shows(id)).toEqual({ is: "closed", text: syncFailed.left });
    expect([desk.desk.shut(id), await desk.desk.reaches(id)]).toEqual(["out", "out"]);
    await expect(desk.does(id, comment(item, "Mine"))).rejects.toThrow(closedWords.out);
    good(await desk.asks(stop(id)));
    expect(desk.mode(id)).toBe("on");
    good(await desk.asks(stop(id), "Keep it here only"));
    expect(desk.asked.at(-1)).toEqual(leftPrompt("Garden shed"));
    await isAlone(desk, id, item);
  });

  test.each(["none", "another"])(
    "that another computer had to itself goes on here once the owner says so, in %s",
    async (where) => {
      const { desk, laptop, id, item } = await two();
      good(await laptop.desk.copying.away(id, true));
      await desk.desk.look();
      await goes(desk, where);
      expect(await desk.shows(id)).toEqual({ is: "away", computer: "Laptop" });
      good(await desk.asks(takeBack(id)));
      expect(desk.mode(id)).toBe("away");
      good(await desk.asks(takeBack(id), "Go on here only"));
      expect(desk.asked.at(-1)).toEqual(goOnPrompt("Garden shed", "Laptop", "left"));
      await isAlone(desk, id, item);
    },
  );

  test.each(["none", "another"])("that stopped goes on here, in %s", async (where) => {
    const { desk, id, item } = await two();
    desk.sync.stands(id, {
      ...{ mode: "stopped", was: "on" },
      why: { doubt: "refused", at: new Date().toISOString() },
    });
    await goes(desk, where);
    expect(await desk.shows(id)).toMatchObject({ is: "stopped" });
    good(await desk.asks(settle(id), "Keep it here only"));
    expect(desk.asked.at(-1)).toEqual(leftPrompt("Garden shed"));
    await isAlone(desk, id, item);
  });

  test.each([
    ["none", "before its first copy was there"],
    ["another", "before its first copy was there"],
    ["none", "on its way back"],
    ["another", "on its way back"],
  ])("and that wasn't all sent stays here, in %s, %s", async (where, when) => {
    const { desk, laptop } = await pair();
    const { id, item } = desk.project("Garden shed", "GS");
    const isBack = when === "on its way back";
    if (isBack) {
      await desk.syncs(id);
      good(await desk.desk.copying.away(id, true));
      await desk.does(id, comment(item, "Meanwhile"));
    }
    // Its last word gets no answer, so nothing changes in the project until that comes.
    desk.net.after = (request) => {
      if (/\/(copied|moves)$/.test(new URL(request.url).pathname)) throw brokenConnection();
    };
    good(await desk.desk.copying.start(id, { address: desk.address }));
    await desk.desk.copying.goesOn(id);
    desk.net.after = undefined;
    expect(desk.sync.syncedAt(id)?.ending).toBe(true);
    await goes(desk, where);
    expect(await desk.shows(id)).toEqual({ is: "closed", text: syncFailed.leftHalfway });
    good(await desk.asks(stop(id), "Keep it here only"));
    await isAlone(desk, id, item);
    expect(laptop.failures).toEqual([]);
  });
});

test("a server that keeps something back isn't asked about a project that another computer has", async () => {
  const { desk, laptop, id, item } = await two();
  good(await laptop.desk.copying.away(id, true));
  await desk.desk.look();
  // Hub noticed that at an earlier look.
  const { trouble } = desk.desk;
  desk.desk.trouble = () => ({ why: "withheld" });
  const before = sent(desk).length;
  good(await desk.asks({ type: "takeBack", projectId: id }, "Go on here only"));
  expect(desk.asked.at(-1)).toEqual(goOnPrompt("Garden shed", "Laptop", "withheld"));
  desk.desk.trouble = trouble;
  await desk.does(id, comment(item, "Alone"));
  await looks(desk, laptop);
  expect([desk.mode(id), laptop.mode(id), sent(desk).length]).toEqual(["here", "here", before]);
});

test("a text counts once, however often it was saved", () => {
  const entry = (text: string) => JSON.stringify({ after: { title: text }, list: [text, "plain"] });
  const web = "See https://timber.example";
  expect(placesIn([entry(web), entry(web), entry("a/b"), entry("~/plans")])).toBe(2);
});

test("the questions say who gets it and what agents here may do then", () => {
  const offer = { issues: 1, messages: 0, pictures: 0, places: 0, computers: [] };
  const asks = (others: string[], cloudWork: boolean) =>
    startPrompt("Garden shed", { address: "https://hub.example", offer, others, cloudWork }).detail;
  expect(asks([], false)).toContain("1 issue and the whole history to https://hub.example");
  expect(asks(["Laptop", "Tower"], false)).toContain("“Laptop” and “Tower” get a copy.");
  expect(asks([], false)).toContain("until you allow it");
  expect(asks([], true)).toContain("will also do what agents in the cloud hand out");
  const { answers, detail } = settlePrompt("Garden shed", "Something is off.");
  expect(answers).toHaveLength(settleAnswers.length);
  // Each answer is explained under its own words.
  for (const answer of answers) expect(detail).toContain(`${answer}:`);
  expect(allowPrompt("Garden shed", "GS-2").answers).toEqual([
    "Allow GS-2",
    "Allow everything in this project",
  ]);
  expect(allowPrompt("Garden shed", undefined).answers).toEqual(["Allow it"]);
});

test("the window finds why in an error from the desktop, which is all it gets of it", () => {
  const error = Error(`Error invoking remote method: ${new SyncClosed("p", "offline")}`);
  expect(closedSaid(error)).toBe(closedWords.offline);
  expect(closedSaid(Error("Invalid request"))).toBeUndefined();
});
