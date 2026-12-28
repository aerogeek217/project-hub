import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Location } from "../../packages/contracts/locations";
import { openCatalog } from "../../packages/sqlite";
import { launches } from "./taken-out.json";

/*
 * Made `format-40.sqlite` with the build of 5d39281a, `format-42.sqlite` with that of cf80382c,
 * `format-43.sqlite` with that of 1afb3f66, `format-44.sqlite` with that of 7d80e941,
 * `format-45.sqlite` with that of 020b52b6, `format-46.sqlite` with that of 5f2d959a,
 * `format-47.sqlite` with that of a0d16ac5 and `format-48.sqlite` with that of 414b41f3, the last ones
 * that wrote those formats, for the tests of an upgrade. This file was put there in the same place,
 * bundled with esbuild and run with Node and the name of the file to write, and from 43 on with the
 * word `waits`, which older builds don't know. With `talks` after it, as for 48, there are topics too,
 * and a second project that one of them is shared with. From 44 on `resaved` of that build came after it, since the launches at the end are written
 * past the saved state. A later format can be kept in the same way before it is left behind.
 * Everything in it is made up.
 */
const [, , file = "", waits, talks] = process.argv;
const uuid = () => crypto.randomUUID();
const place = (path: string, fileId: string, kind: Location["kind"] = "folder"): Location => ({
  ...{ id: uuid(), kind, path, platform: "win32", fileId },
  ...{ rootDevice: "77001", device: "77001" },
});
const long = "The hinge is on and moves without a sound. ".repeat(20).trim();

async function make() {
  rmSync(file, { force: true });
  const store = await openCatalog(file);
  const fields = { title: "Garden shed", key: "GS", brief: "A made-up project" };
  const { id } = store.save(
    { version: 2, requestId: uuid(), expectedRevision: 0, fields },
    ...[undefined, undefined, place("C:\\Users\\Pat Example\\Garden shed", "88001")],
  );
  const now = () => store.get(id) ?? fail();
  const work = (action: object, agent?: string) => {
    const requestId = uuid();
    const cmd = { projectId: id, requestId, expectedRevision: now().revision, action };
    store.work(cmd, agent ? "grant-1/session-1" : "desktop-owner", agent);
    return requestId;
  };
  const move = (action: object, to: Location | null) =>
    store.setLocation({ projectId: id, expectedRevision: now().revision, ...action }, to);
  const folder = (n: number) => ({ locationId: now().locations[n]?.id });
  move({ action: "relink", ...folder(0) }, place("D:\\Moved here\\Garden shed", "88002"));
  move({ action: "attach", kind: "git" }, place("E:\\Repos\\Garden shed", "88003", "git"));
  move({ action: "detach", ...folder(1) }, null);
  const epic = work({ type: "create", fields: { kind: "Epic", title: "The door", lane: "Now" } });
  const worker = { kind: "Agent", name: "Builder" };
  for (let i = 0; i < 4; i++) {
    const about = { title: `Hinge ${i + 1}`, description: long, resources: [`src/hinge-${i}`] };
    const one = work({ type: "create", fields: { kind: "Issue", parent: epic, ...about } });
    if (!i) continue;
    const says = (type: string, note: string, more = {}) =>
      work({ type, id: one, note, ...more }, "Builder");
    says("claim", long, { worker });
    for (let n = 0; n < 3; n++) says("progress", `${n}: ${long}`);
    if (i === 1) {
      says("release", long);
      continue;
    }
    const verify = { test: "Open and close it", expected: "No sound" };
    says("review", long, { release: true, verify });
    const works = now().history.flatMap(({ work }) => (work && "raise" in work ? [work] : []));
    const request = works.at(-1)?.raise?.id;
    if (i === 2) work({ type: "close", id: one, ...(request ? { request } : {}) });
    work({ type: "comment", id: one, note: `Thanks. ${long}` });
  }
  // Of three issues that wait, the agent keeps one and lets go of two. One of those is ready.
  for (const how of waits ? ["kept", "let go", "ready"] : []) {
    const about = { title: `Oil the hinge, ${how}`, description: "Overnight" };
    const one = work({ type: "create", fields: { kind: "Issue", parent: epic, ...about } });
    const wait = { for: "The oil soaks in", minutes: 200 };
    work({ type: "claim", id: one, note: "On it", worker }, "Builder");
    if (how === "kept") work({ type: "progress", id: one, note: long, wait }, "Builder");
    else
      work({ type: "release", id: one, note: long, wait: { ...wait, wake: "owner" } }, "Builder");
    if (how === "ready") work({ type: "endWait", id: one, note: "It is dry" });
  }
  const decision = { kind: "Decision", title: "Two hinges", body: long, source: now().revision };
  work({ type: "document", fields: decision });
  work({ type: "attach", id: epic, attachment: { name: "list.txt", content: long } });
  const { id: _i, locations: _l, history: _h, revision, ...stands } = now();
  const next = { ...stands, brief: "Another brief" };
  store.save({ version: 2, requestId: uuid(), id, expectedRevision: revision, fields: next });
  if (talks) makeTopics(store, id, epic);
  store.close();
  leaveLaunches();
}
/** Topics in both projects, who was given what of them, and who follows one. */
function makeTopics(store: Awaited<ReturnType<typeof openCatalog>>, id: string, item: string) {
  const fields = { title: "Vegetable beds", key: "VB" };
  const other = store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields }).id;
  const all = { to: null, audience: "project", body: long };
  const says = (projectId: string, discussion: string | null, action: object, agent?: string) => {
    const requestId = uuid();
    const input = { requestId, projectId, discussion, action };
    if (agent)
      store.discuss(input, "grant-1/session-1", { kind: "Agent", name: agent, grant: "grant-1" });
    else store.discuss(input, "desktop-owner", { kind: "Owner" });
    return requestId;
  };
  for (const [projectId, on] of [
    [id, { item }],
    [other, {}],
    [id, {}],
  ] as const) {
    const start = { type: "start", kind: "update", subject: "The hinges", ...all, ...on };
    const topic = says(projectId, null, start, "Builder");
    const last = says(projectId, topic, { ...all, type: "reply" });
    const given = [topic, last].map((entry, i) => ({ discussion: topic, entry, revision: i + 1 }));
    store.receive(projectId, "agent/builder", given);
    store.watch(projectId, "agent/builder", topic, "follow");
    if (projectId === id && !("item" in on)) {
      const guest = { project: other, name: "Gardener" };
      says(id, topic, { type: "share", guest, from: topic, seen: 2 });
      says(other, topic, { ...all, audience: "shared", type: "reply" });
      store.receive(id, "owner", [{ discussion: topic, entry: topic, revision: 4 }]);
    }
  }
}
/** What a named launch left, as the build that had them wrote it (ADR 0067). */
function leaveLaunches() {
  const db = new DatabaseSync(file);
  const add = db.prepare("INSERT INTO history VALUES(?,?,?,NULL,NULL)");
  const last = db.prepare("SELECT * FROM history ORDER BY revision DESC LIMIT 1").get();
  const { at, after } = JSON.parse(String(last?.record));
  let revision = Number(last?.revision);
  for (const launch of launches) {
    const entry = { revision: ++revision, at, actor: "Owner", launch, before: after, after };
    add.run(String(last?.projectId), revision, JSON.stringify(entry));
  }
  db.prepare("UPDATE project SET revision=? WHERE id=?").run(revision, String(last?.projectId));
  db.exec("VACUUM");
  db.close();
}
const fail = () => {
  throw Error("The project isn't there");
};
await make();
