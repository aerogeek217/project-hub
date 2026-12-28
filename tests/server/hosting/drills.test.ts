import { afterAll, beforeAll, expect, test } from "vitest";
import { chainOf } from "../fixtures/original";
import { drill, here } from "./drill";
import { back, claim, limit, numbers, rebuild, strangers } from "./drills";
import { ground, intact } from "./ground";
import { behind, counting, type Host, host, server } from "./host";

let at: Host;
beforeAll(async () => {
  at = await host();
}, 60_000);
afterAll(() => at?.close());
/** An empty server with this program, and a computer that joined it. */
async function empty(program = server()) {
  await at.runs(await program);
  await at.loses();
  return ground(here(at));
}

test("the check itself finds what is lost, doubled or changed", async () => {
  const entry = (revision: number, type: string, note: string) =>
    JSON.stringify({ revision, work: { type, note, item: { id: "door" } } });
  const all = ["first", entry(2, "claim", "One a"), entry(3, "progress", "One b")];
  const wrote = [
    { revision: 2, note: "One a" },
    { revision: 3, note: "One b" },
  ];
  const is = (entries: string[], accepted = wrote, chain = chainOf(entries)) =>
    intact(
      {
        desk: {} as never,
        reads: async () => ({
          ...{ at: { revision: entries.length, chain, said: 0, saidChain: "" } },
          ...{ entries, messages: [] },
        }),
      } as never,
      ...(["p", ["first"], accepted] as const),
    );
  await expect(is(all)).resolves.toBeDefined();
  await expect(is(all.slice(0, 2))).rejects.toThrow("2 writes were accepted, and there are 1");
  await expect(is([...all, entry(4, "progress", "One b")])).rejects.toThrow("there are 3 new");
  await expect(is(["other", ...all.slice(1)])).rejects.toThrow("from before has changed");
  await expect(is(all, wrote, "x")).rejects.toThrow("the server's hash");
  const taken = [...all.slice(0, 2), entry(3, "claim", "Two b")];
  const both = [...wrote.slice(0, 1), { revision: 3, note: "Two b" }];
  await expect(is(taken, both)).rejects.toThrow("Two claimed what One had");
});

test("other versions during a claim lose nothing", async () => {
  const said = await claim(await empty(), { deploys: 2, workers: 3 });
  expect(said).toMatchObject({ Lost: 0, Doubled: 0, "Deploys in the middle": 3 });
}, 60_000);

test("a computer's copy brings a lost server back", async () => {
  const said = await rebuild(await empty());
  expect(said["Their hash after"]).toBe(said["Their hash before"]);
  expect(said["Their hash after the loss"]).toBe(said["Their hash before the loss"]);
}, 60_000);

test("nothing is lost when the day runs out", async () => {
  const said = await limit(await empty(behind("tests/server/hosting/rows-out.mjs")), at);
  expect(said).toMatchObject({ Lost: 0, Doubled: 0 });
  expect(said["One key after its share"]).toContain("after midnight UTC");
  // Each hears that it's the host's limit, and when it goes on.
  expect(said["What an agent heard"]).toMatch(/^200 limited: .*after midnight UTC/);
  for (const what of ["What a computer heard", "What it heard when nothing could start"])
    expect(said[what as keyof typeof said]).toMatch(/^503 today: .*after midnight UTC/);
}, 60_000);

test("a project that went back is whole, and the list has it right after the next write", async () => {
  const said = await back(await empty(), at);
  expect(said["Their hash after going back"]).toBe(said["Their hash then"]);
  // Three were taken back. The first write shows the server that its list says too much.
  expect(said["Writes until the list is right again"]).toBe(1);
}, 60_000);

test("the numbers to compare are there", async () => {
  const said = await numbers(await empty(counting()), { entries: 1_000, times: 5, counted: true });
  expect(said.Entries).toBe(1_005);
  expect(said["An agent looks"]).toMatch(/^5 calls, \d+ ms each, \d+ requests/);
}, 60_000);

test("the server turns strangers away itself, where nothing is before it", async () => {
  await empty();
  const said = await strangers(at.url, 2);
  expect(said["No key, for agents"]).toBe("2 times 401 from the server, so it counts");
}, 60_000);

test("a person does the steps on Cloudflare, and nobody's own server is taken", async () => {
  await at.runs(await server());
  await at.loses();
  const asks: string[] = [];
  const said: string[] = [];
  // Does here what the lines ask a person to do there.
  const does = async (line: string) => {
    asks.push(line);
    const [code] = /\b([A-Z0-9]{4}-){2,}[A-Z0-9]{4}\b/.exec(line) ?? [];
    if (code) return at.sets({ HUB_SETUP_CODE: code });
    return line.startsWith("Delete") ? at.loses() : here(at).deploys();
  };
  const run = (name: string, person = true) =>
    drill([name, "--at", at.url], { person, asks: does, say: (line) => said.push(line) });
  await expect(run("claim", false)).rejects.toThrow("A person has to be there");
  await expect(run("limit")).rejects.toThrow("only runs on this computer");
  expect([await run("rebuild"), said]).toEqual([0, expect.anything()]);
  expect(asks.map((line) => line.split(" ")[0])).toEqual(["Put", "Delete", "Put"]);
  // A second one can follow on what the first left, and none on anything else.
  expect(await run("rebuild")).toBe(0);
}, 60_000);
