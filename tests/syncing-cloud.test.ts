import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { workspace } from "../packages/core/work";
import { type On, two } from "./fixtures/syncDesk";
import { good } from "./server/fixtures/cloud";

/*
 * What an agent in the cloud does with a project, and what of that a computer takes (B106, S04, S06,
 * S08). The server here is honest unless a test says otherwise.
 */
const stands = (at: On, id: string) => [at.mode(id), at.why(id)?.doubt];
const inCloud = (all: Awaited<ReturnType<typeof two>>, level: "work" | "coordinate") =>
  all.server.agent({ projects: [all.id], level });
const paint = { kind: "Issue", title: "Paint it", stage: "To do" };
const builder = { kind: "Agent", name: "Builder" };
const itemIn = (at: On, id: string, item: string) => workspace(at.get(id)).items.get(item);

describe("a comment from the cloud stops nothing", () => {
  test.each(["a review that names a file here", "an agent here", "a folder here"])(
    "on work that has %s",
    async (has) => {
      const all = await two();
      const { desk, laptop, id } = all;
      const resources = has === "a folder here" ? ["C:\\Users\\Pat Example\\shed"] : [];
      const fields = { ...paint, resources };
      const item =
        has === "a review that names a file here"
          ? all.item
          : await desk.does(id, { type: "create", fields });
      if (has === "an agent here")
        await desk.does(id, { type: "claim", id: item, note: "On it", worker: builder }, "Builder");
      const was = itemIn(desk, id, item);
      const lead = await inCloud(all, "coordinate");
      good(await lead.writes("desktop", { type: "comment", id: item, note: "Looks good" }));
      for (const at of [desk, laptop]) {
        await at.desk.look();
        expect(stands(at, id)).toEqual(["on", undefined]);
      }
      // What is only on this computer is as it was.
      expect(itemIn(desk, id, item)).toEqual({ ...was, revision: desk.get(id).revision });
    },
  );
});

test("an agent keeps what it has when another computer writes on it", async () => {
  const { desk, laptop, id } = await two();
  const mine = await laptop.does(id, { type: "create", fields: paint });
  await laptop.does(id, { type: "claim", id: mine, note: "On it", worker: builder }, "Builder");
  const has = itemIn(laptop, id, mine)?.lease?.client;
  await desk.desk.look();
  // What stands for its access here is the same as on the server, however often it goes.
  const there = itemIn(desk, id, mine)?.lease?.client;
  expect(there).not.toBe(has);
  await desk.does(id, { type: "comment", id: mine, note: "Nice" });
  await laptop.desk.look();
  expect(itemIn(desk, id, mine)?.lease?.client).toBe(there);
  expect(itemIn(laptop, id, mine)?.lease?.client).toBe(has);
  await laptop.does(id, { type: "progress", id: mine, note: "Half of it" }, "Builder");
});

describe("a whole path stays, whoever writes what stands for it", () => {
  const sign = /a path on another computer, left out by Hub \([0-9a-z]+\)/;
  test("through a version that an agent in the cloud hands in", async () => {
    const all = await two();
    const { desk, id, item } = all;
    const night = await inCloud(all, "work");
    const [found] = sign.exec(JSON.stringify(await night("inspect", { id: item }))) ?? [];
    expect(found).toBeTruthy();
    const free = await desk.does(id, { type: "create", fields: paint });
    good(await night.writes("claim", { id: free, note: "On it" }));
    const shows = { evidence: "a photo", verification: "I looked", remaining: "nothing" };
    const done = { id: free, note: "Done", ...shows, release: true };
    good(await night.writes("review", { ...done, candidate: `x${found}` }));
    await desk.desk.look();
    expect([desk.mode(id), desk.failures]).toEqual(["on", []]);
    await desk.does(id, { type: "comment", id: free, note: "Thanks" });
    expect(JSON.stringify(await night("inspect", { id: free }))).not.toContain("Pat Example");
  });
  test("through what work writes", async () => {
    const all = await two();
    const { desk, id } = all;
    const resources = [["", "Users", "sam", "Quiet client", "shed"].join("/")];
    const mine = await desk.does(id, { type: "create", fields: { ...paint, resources } });
    const night = await inCloud(all, "work");
    const [found] = sign.exec(JSON.stringify(await night("inspect", { id: mine }))) ?? [];
    expect(found).toBeTruthy();
    good(await night.writes("claim", { id: mine, resources: [`x${found}`] }));
    await desk.desk.look();
    await desk.does(id, { type: "comment", id: mine, note: "Thanks" });
    expect(JSON.stringify(await night("inspect", { id: mine }))).not.toContain("Quiet client");
  });
  test("and the app says which folder is the owner's", () => {
    const main = readFileSync("apps/desktop/main.ts", "utf8");
    expect(main).toMatch(/await openCatalog\((?:(?!\n {4}\);)[^])*\(\) => \[ownHome\],\n {4}\);/);
    expect(main).toContain('const ownHome = app.getPath("home");');
  });
});
