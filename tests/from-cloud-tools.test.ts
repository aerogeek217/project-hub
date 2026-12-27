import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { dispatch, type Owner } from "../packages/core/clients";
import { fieldsOf } from "../packages/core/control";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";

/*
 * What the tools give an agent on a computer of what came from the cloud (B106, S08, ADR 0098).
 * Every text that a key writes here has a word that nobody else writes.
 */
type Reply = Record<string, unknown> & { ok: boolean; id: string; discussion: string };
const word = "zumbra";
/** And what it makes has this one in its title, which stays, so that everybody means the same. */
const named = "tolvex";
const looks: [string, object][] = [
  ...["list", "queue", "next", "feed", "requests", "discussions", "requirements", "standard"].map(
    (one): [string, object] => [one, {}],
  ),
  ["list", { stage: "To do" }],
  ["search", { words: word }],
  ["search", { words: "door" }],
];

test("no tool gives an agent here a word of the cloud's, and one that hands out work gets them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-cloud-"));
  const db = await openCatalog(join(dir, "catalog.sqlite"));
  try {
    const { id: projectId } = db.save({
      ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
      fields: { title: "Shed", key: "SH" },
    });
    let opened = false;
    // The owner's answer is kept beside the project, from data format 49 on.
    const store: Owner = Object.create(db, {
      get: {
        value: (id: string) => {
          const p = db.get(id);
          return p && opened ? { ...p, cloudWork: { all: true } } : p;
        },
      },
    });
    const asks =
      (client: string, name: string, full = false) =>
      (operation: string, payload: object = {}): Reply => {
        const writes =
          !looks.some(([one]) => one === operation) && !["inspect", "discuss"].includes(operation);
        const expectedRevision = db.get(projectId)?.revision;
        return dispatch(
          store,
          { client, projectId, write: true, name, full },
          {
            ...{ schemaVersion: 1, requestId: crypto.randomUUID(), operation },
            payload: { ...(writes ? { expectedRevision } : {}), ...payload },
          },
        ) as unknown as Reply;
      };
    const good = (reply: Reply) => {
      expect(reply, JSON.stringify(reply).slice(0, 900)).toMatchObject({ ok: true });
      return reply;
    };
    const builder = asks("g-1/s1", "Builder");
    const chief = asks("g-2/s1", "Coordinator", true);
    const nights = [`key-${crypto.randomUUID()}/s1`, "Night shift"] as const;
    const night = asks(...nights, true);
    /** What the owner does, or somebody else. */
    const acts = (action: object, by: readonly [string, string?] = ["owner"]) => {
      const expectedRevision = db.get(projectId)?.revision;
      const requestId = crypto.randomUUID();
      db.work({ projectId, requestId, expectedRevision, action } as never, ...by);
      return requestId;
    };
    const accept = { type: "accept" };
    const made = (title: string) => {
      const by = title.includes(named) ? `${word} ` : "";
      return { title, scope: `${by}it`, acceptance: `${by}shuts`, dependencies: [] };
    };
    /** The owner makes one, and it takes the ID of the request. */
    const creates = (fields: object) => acts({ type: "create", fields });
    const doors = creates({ kind: "Epic", title: "Doors" });
    const mine = creates({ kind: "Issue", title: "Hang it", parent: doors, stage: "To do" });
    good(builder("claim", { id: mine }));
    const about = { kind: "question", to: null, audience: "project" };
    const talk = good(
      builder("discuss", { action: { type: "start", ...about, subject: "Door", body: "Left?" } }),
    ).discussion;
    // The cloud writes wherever a key can.
    const theirs = good(night("issue", made(`Door ${named} one`))).id;
    acts({ ...accept, id: theirs });
    good(night("claim", { id: theirs, note: `${word} begun`, resources: [`src/${word}.ts`] }));
    good(night("progress", { id: theirs, note: `${word} half` }));
    // A file or a version can be called anything, so its name says as much as a note.
    const done = good(night("issue", { ...made("Frame"), resources: [`lib/${word}.ts`] })).id;
    acts({ ...accept, id: done });
    good(night("claim", { id: done, resources: [`lib/${word}.ts`] }));
    const shows = { evidence: `${word} photo`, verification: `${word} opened it`, remaining: word };
    const ready = { ...shows, note: `${word} fits`, candidate: `commit ${word}`, test: word };
    good(night("review", { id: done, ...ready, release: true }));
    const again = [{ dependency: done, candidate: `commit ${word}` }];
    const third = { ...made("Paint"), dependencies: [done], retests: again };
    acts({ ...accept, id: good(night("issue", third)).id });
    good(night("task", { parent: theirs, title: `${named} hinge` }));
    good(night("idea", { title: `${named} handle`, note: `${word} brass` }));
    const reply = { type: "reply", to: talk, body: `${word} right` };
    good(night("discuss", { discussion: talk, action: reply }));
    good(
      night("discuss", {
        action: { type: "start", ...about, subject: `${word} glue`, body: `${word} which?` },
      }),
    );
    const p = db.get(projectId);
    const is = p && fieldsOf(workspace(p).items.get(doors) as never);
    acts({ type: "edit", id: doors, fields: { ...is, title: `Doors, ${word}` } }, nights);

    const all = (ask: typeof builder) => [
      ...looks.map(([tool, payload]) => [tool, ask(tool, payload)] as const),
      ["inspect mine", ask("inspect", { id: mine })] as const,
      ["inspect theirs", ask("inspect", { id: theirs })] as const,
      ["discussion", ask("discussions", { id: talk })] as const,
    ];
    const says = (ask: typeof builder) =>
      all(ask)
        .filter(([, one]) => JSON.stringify(one).includes(word))
        .map(([tool]) => tool);
    for (const [tool, one] of all(builder))
      expect([tool, one.ok, one.why]).toEqual([tool, true, undefined]);
    expect(says(builder)).toEqual([]);
    // It's told that something is there, and that what it's working on changed.
    const inspected = JSON.stringify(builder("inspect", { id: mine }));
    expect(inspected).toContain("changedInCloud");
    expect(good(builder("progress", { id: mine, note: "Both hinges are on." }))).toHaveProperty(
      "changedInCloud",
    );
    expect(JSON.stringify(builder("claim", { id: theirs }))).not.toContain(word);
    expect(says(chief).length).toBeGreaterThan(5);
    expect(says(night).length).toBeGreaterThan(5);
    // Once the owner opened the project here, there's nothing to leave out.
    opened = true;
    expect(says(builder)).toEqual(expect.arrayContaining(["list", "inspect theirs", "discussion"]));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
