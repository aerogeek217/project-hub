import { describe, expect, test } from "vitest";
import { event, type Project } from "../packages/contracts";
import { discussionEntry } from "../packages/contracts/discussions";
import { defaults } from "../packages/contracts/preferences";
import { textLimits } from "../packages/contracts/requests";
import { workCommand } from "../packages/contracts/work";
import {
  inside,
  type Keeps,
  type Known,
  leftOut,
  namesPlace,
  outside,
  pathIn,
  talkInside,
  talkOutside,
} from "../packages/core/outside";
import { writeWork } from "../packages/core/writes";

/*
 * What an entry says outside of its computer (B106, S04, ADR 0098): no whole path in the fields that
 * name a build, a version or what work writes, and no ID of an agent's access. What people and
 * agents write goes as it is, and the computer it came from finds everything where it was.
 */
const home = ["", "home", "sam"].join("/");
const users = "Users";
const mac = ["", users, "sam"].join("/");
const uuid = () => crypto.randomUUID();
/** What a computer keeps, in memory. */
function keeper(folders: string[] = [home]): { keeps: Keeps; known: Known } {
  const [aliases, texts] = [new Map<string, string>(), new Map<string, string>()];
  const back = (all: Map<string, string>, value: string) =>
    [...all].find(([, one]) => one === value)?.[0];
  const keeps: Keeps = {
    alias: (access) => aliases.get(access) ?? aliases.set(access, uuid()).get(access) ?? "",
    token(text) {
      const token = texts.get(text) ?? `${texts.size}`.padStart(16, "a");
      texts.set(text, token);
      return token;
    },
    folders,
  };
  const known = {
    access: (alias: string) => back(aliases, alias),
    text: (token: string) => back(texts, token),
  };
  return { keeps, known: { ...known, keeps } };
}

describe("a whole path in a field", () => {
  test.each([
    [`${home}/shed/dist/app.zip`, 0],
    [`Build of ${mac}/shed/app.zip`, 9],
    ["See C:\\work\\shed\\app.zip", 4],
    ["d:/work/shed", 0],
    ["\\\\server\\share\\app.zip", 0],
    ["//server/share/app.zip", 0],
    ["~/shed/app.zip", 0],
    [`file://${home}/app.zip`, 0],
    [`(${home}/app.zip)`, 1],
    ["Volumes/Disk/app.zip", 0],
    // Hub takes the first slash away from what work writes, so this computer's folders are compared.
    [`${home.slice(1)}/shed/src`, 0],
    [home.slice(1), 0],
    // As shells on Windows write a disk, with and without the first slash.
    [`/c${mac}/shed`, 0],
    [`c${mac}/shed`, 0],
    ["/mnt/d/work/shed", 0],
    ["mnt/d/work/shed", 0],
    ["cygdrive/d/work", 0],
    // Behind something that isn't a path itself.
    [`0f3c2a1@${mac}/shed`, 8],
    [`v2_${mac}/shed`, 3],
    [`editor://file${mac}/shed/app.html`, 0],
    ["editor://file/opt/shed/app.html", 0],
    [`http://localhost:5173/@fs${mac}/app.html`, 26],
    ["http://localhost:5173/@fs/C:/work/app.html", 26],
    // This computer's folders are found anywhere.
    [`https://hub.example/open?file=${home}/app.zip`, 30],
    [`2.1:${home.slice(1)}/app.zip`, 4],
  ])("is found in %s", (text, at) => {
    expect(pathIn(text, [home])).toBe(at);
  });
  test.each([
    "0f3c2a1 on main",
    "https://builds.example/shed/app.zip",
    "http://localhost:3000/shed",
    "apps/web/src",
    "./apps/web",
    "../shed",
    "v1.2/v1.3",
    "and/or",
    "1 / 2",
    "@shed/web",
    "shed-1.2.dmg",
    "homestead/src",
    "home/samantha",
    "home/sam-2/src",
    "src/home/page.tsx",
    `src/${users}/list.tsx`,
    "@/components/door.tsx",
    "@/home/page.tsx",
    `https://hub.example/${users}/door`,
    "a/src/door.ts",
    "mnt/door.ts",
    "",
  ])("isn't seen in %s", (text) => {
    expect(pathIn(text, [home])).toBeUndefined();
  });
  test("counts for the owner's preview, as an address does", () => {
    for (const text of [`Look in ${home}/shed`, "https://hub.example", "sam@example.com"])
      expect(namesPlace(text)).toBe(true);
    for (const text of ["Paint the door.", "Use 1/2 litre", "Ask Sam @ noon", "and/or"])
      expect(namesPlace(text)).toBe(false);
  });
});

const at = "2027-01-04T09:00:00.000Z";
const nobody = { client: "desktop-owner", now: new Date(at), lists: defaults() };
/** A made-up project in which an agent named all that it can. */
function project(client: string, build: string, resources: string[]) {
  const fields = { title: "Shed", status: "Active", priority: "Normal" };
  const first = event.parse({ revision: 1, at, actor: "Owner", before: null, after: fields });
  let p = { ...first.after, id: "shed", revision: 1, history: [first], locations: [] } as Project;
  const does = (action: object, by = "desktop-owner", agent?: string) => {
    const now = { projectId: "shed", requestId: uuid(), expectedRevision: p.revision };
    p = writeWork(p, workCommand.parse({ ...now, action }), {
      ...nobody,
      client: by,
      agent,
    } as never);
    const work = p.history.at(-1)?.work;
    return work && "item" in work ? work.item.id : "";
  };
  const id = does({
    type: "create",
    fields: { kind: "Issue", title: "Door", stage: "To do", resources },
  });
  does({ type: "claim", id, worker: { kind: "Agent", name: "Builder" } }, client, "Builder");
  does({ type: "progress", id, note: `It is in ${home}/shed.` }, client, "Builder");
  const verify = { test: "Close the door", expected: "It shuts", build };
  does({ type: "review", id, note: "Ready", verify }, client, "Builder");
  return p;
}

test("an entry leaves without paths and access, and comes back the same", () => {
  const [access, session] = [uuid(), "s1"];
  const build = `App at ${home}/shed/app.zip`;
  const p = project(`${access}/${session}`, build, [`${home}/shed/src`, "src/door"]);
  const { keeps, known } = keeper();
  const sent = p.history.map((entry) => outside(entry, keeps));
  const text = JSON.stringify(sent);
  expect(text).not.toContain(access);
  expect(text).not.toContain(`${home}/shed/app.zip`);
  expect(text).not.toContain(`${home.slice(1)}/shed/src`);
  expect(text).toContain("App at a path on another computer, left out by Hub (");
  // What the agent wrote as text is as it was, and so are its session and what isn't a whole path.
  expect(text).toContain(`It is in ${home}/shed.`);
  expect(text).toContain("src/door");
  expect(text).toContain(`/${session}"`);
  for (const entry of sent) expect(event.parse(JSON.parse(JSON.stringify(entry)))).toEqual(entry);
  expect(sent.map((entry) => inside(entry, known))).toEqual(p.history);
  // The same again gives the same, so a history can be sent anew.
  expect(JSON.stringify(p.history.map((entry) => outside(entry, keeps)))).toBe(text);
  // Another computer has nothing for these, and passes them on as they came.
  const other = keeper([]);
  expect(sent.map((entry) => inside(entry, other.known))).toEqual(sent);
});

test("the owner and keys are nobody's access, and what has none of it stays as it is", () => {
  const p = project(`key-${uuid()}/s1`, "1.2", ["src/door"]);
  const { keeps } = keeper();
  for (const entry of p.history) expect(outside(entry, keeps)).toBe(entry);
});

test("what stands for a path fits where the path was", () => {
  const long = `${"Built with care. ".repeat(27)}${home}/shed`;
  expect(long.length).toBeLessThanOrEqual(textLimits.build);
  const p = project(uuid(), long, []);
  const { keeps, known } = keeper();
  const sent = p.history.map((entry) => outside(entry, keeps));
  for (const entry of sent) expect(event.safeParse(entry).success).toBe(true);
  expect(JSON.stringify(sent)).not.toContain(`${home}/shed"`);
  expect(sent.map((entry) => inside(entry, known))).toEqual(p.history);
  expect(leftOut("a".repeat(32)).length).toBeLessThan(200);
});

test("a message goes without the access of whoever wrote it", () => {
  const access = uuid();
  const message = discussionEntry.parse({
    ...{ id: uuid(), revision: 1, at, type: "start", kind: "question", subject: "Which paint?" },
    ...{ by: { kind: "Agent", name: "Builder", grant: access, session: "s1" } },
    ...{ body: `See ${home}/shed.`, to: null, audience: "project" },
  });
  const { keeps, known } = keeper();
  const sent = talkOutside(message, keeps);
  expect(JSON.stringify(sent)).not.toContain(access);
  expect(discussionEntry.parse(sent)).toEqual(sent);
  expect(talkInside(sent, known)).toEqual(message);
});

describe("this computer's folders, however they are written", () => {
  const windows = ["C:", "Users", "Pat Example"].join("\\");
  test.each([
    [`${windows}\\shed`, 0],
    [`c:/${users}/pat example/shed`.toLowerCase(), 0],
    [`\\\\?\\${windows}\\shed`, 0],
    [`/c/${users}/Pat Example/shed`, 0],
    [`https://hub.example/open?at=C%3A/${users}/Pat%20Example/app.html`, 33],
    [`build of ${users}/Pat Example/shed`, 9],
  ])("are found in %s", (text, at) => {
    expect(pathIn(text, [windows])).toBe(at);
  });
  test("a folder with one name is only one behind its disk", () => {
    const disk = ["D:", "Shed"].join("\\");
    for (const text of ["d/shed/src", "/mnt/d/shed", "at d/Shed"]) {
      expect([text, pathIn(text, [disk])]).toEqual([text, text.startsWith("at") ? 3 : 0]);
    }
    for (const text of ["shed/src", "src/shed", "https://hub.example/shed"])
      expect([text, pathIn(text, [disk])]).toEqual([text, undefined]);
    expect(pathIn("root/shed", ["/root"])).toBe(0);
    expect(pathIn(["src", "root", "shed"].join("/"), ["/root"])).toBeUndefined();
  });
});

test("what is in front of a path from another computer is looked at too", () => {
  const { keeps, known } = keeper();
  const there = leftOut("0123456789abcdef");
  const p = project(uuid(), `${home}/a.zip, or ${there}`, []);
  const sent = p.history.map((entry) => outside(entry, keeps));
  expect(JSON.stringify(sent)).not.toContain(`${home}/a.zip`);
  expect(sent.map((entry) => inside(entry, known))).toEqual(p.history);
  // One alone goes on as it came.
  const other = project(uuid(), `See ${there}`, []);
  expect(JSON.stringify(other.history.map((entry) => outside(entry, keeps)))).toContain(
    `See ${there}`,
  );
});

test("a path is only put back where the same would stand for it again", () => {
  const { keeps, known } = keeper();
  const p = project(uuid(), `${home}/a.zip`, []);
  const sent = JSON.stringify(p.history.map((entry) => outside(entry, keeps)));
  const said = /a path on another computer, left out by Hub \([0-9a-z]+\)/.exec(sent)?.[0] ?? "";
  expect(said).toBeTruthy();
  // Somebody writes it back with something else in front, and waits for the next change here.
  for (const front of ["", "See ", "x", "x/", "https://hub.example"]) {
    const came = project(`key-${uuid()}/s1`, `${front}${said}`, []).history;
    const here = came.map((entry) => inside(entry, known));
    const again = JSON.stringify(here.map((entry) => outside(entry, keeps)));
    expect([front, again.includes(`${home}/a.zip`)]).toEqual([front, false]);
    expect([front, JSON.stringify(here).includes(`${home}/a.zip`)]).toEqual([
      front,
      ["", "See ", "x/"].includes(front),
    ]);
  }
});
