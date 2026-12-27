import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { storageOf } from "../../apps/server/node";
import { event } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { type Newer, newer } from "../../packages/contracts/sync";
import { writtenText } from "../../packages/core/synced";
import { chained, newComputerKey, signText } from "../../packages/platform/signing";
import { cloud, good } from "../server/fixtures/cloud";
import { onTop } from "../server/fixtures/computer";
import { original } from "../server/fixtures/original";

/*
 * Attacks on the hosted sync that have to wait for the computer's side of B106 (PH-23), for the
 * review in B108 (PH-25). They are written as far as they can be today: what a server that was taken
 * over says of a project, one lie at a time. What is missing is marked with MISSING.
 *
 * MISSING (B106): what a computer does with what it gets. Once that is there, give it here as
 * `receives`, and these run. `has` is what the computer has, with whose signatures count there, and
 * `page` is what the server said after that. It gives how many entries and messages the computer took,
 * whether it stopped the project to ask the owner, and which revisions count as from the cloud.
 */
type Has = { project: string; page: Newer; trusted: readonly string[] };
type Did = { entries: number; messages: number; stopped: boolean; cloud: ReadonlySet<number> };
const receives: ((has: Has, page: Newer) => Did) | undefined = undefined;

type Entry = Record<string, unknown> & { work?: Record<string, unknown>; actor?: string };
const signedBy = (page: Newer) => page.written.map(({ signature }) => signature);
/** The chain made to fit again over what was changed, as a server can. Only a signature it can't make. */
function fitting(page: Newer, entries: string[]): Newer {
  const chain = entries.reduce(chained, "");
  return { ...page, entries, at: { ...page.at, revision: entries.length, chain } };
}
const changed =
  (at: number, change: (entry: Entry) => Entry) =>
  (page: Newer): Newer =>
    fitting(
      page,
      page.entries.map((text, i, all) =>
        i === (at < 0 ? all.length + at : at) ? JSON.stringify(change(JSON.parse(text))) : text,
      ),
    );
const more =
  (make: (last: Entry, revision: number) => Entry) =>
  (page: Newer): Newer => {
    const last = JSON.parse(page.entries.at(-1) ?? "{}");
    const revision = page.entries.length + 1;
    return fitting(page, [...page.entries, JSON.stringify(make(last, revision))]);
  };
/** What the server says, and what the computer has to make of it. */
const lies: Record<string, [lie: (page: Newer) => Newer, has: "stops" | "cloud"]> = {
  "an entry in the owner's name that no computer signed": [
    more((last, revision) => ({ ...last, revision, actor: "Owner", key: undefined })),
    "cloud",
  ],
  "an agent's entry that says an owner's computer wrote it": [
    more((last, revision) => ({
      ...last,
      revision,
      actor: "Agent",
      agent: "Lead",
      key: undefined,
    })),
    "cloud",
  ],
  "a past entry in other words, with a chain that fits": [
    changed(1, (entry) => ({ ...entry, at: "2020-01-01T00:00:00.000Z" })),
    "stops",
  ],
  "a past entry left out": [
    (page) =>
      fitting(
        page,
        page.entries.filter((_, i) => i !== 1),
      ),
    "stops",
  ],
  "two entries the other way round": [
    (page) => {
      const [first = "", second = "", third = "", ...rest] = page.entries;
      return fitting(page, [first, third, second, ...rest]);
    },
    "stops",
  ],
  "an older state, as before the last entries": [
    (page) => fitting(page, page.entries.slice(0, -1)),
    "stops",
  ],
  "a signature of one change on another one": [
    (page) => {
      const [first, ...rest] = page.written;
      if (!first) throw Error("Nothing is signed");
      return {
        ...page,
        written: [first, ...rest.map((one) => ({ ...one, signature: first.signature }))],
      };
    },
    "cloud",
  ],
  "a signature by a computer that the owner never let in": [
    (page) => {
      const stranger = newComputerKey();
      const at = { revision: 0, chain: "", said: 0, saidChain: "" };
      const signature = signText(stranger, writtenText("p", at, page.at));
      const to: [number, number] = [page.entries.length, page.messages.length];
      return { ...page, written: [{ from: [0, 0], to, key: stranger.key, signature }] };
    },
    "cloud",
  ],
  "a folder on this computer": [
    changed(-1, (entry) => ({ ...entry, location: { path: "/etc", type: "linked" } })),
    "stops",
  ],
  "a launch": [changed(-1, (entry) => ({ ...entry, launch: { command: "true" } })), "stops"],
  "a kind of entry that nobody knows": [
    changed(-1, (entry) => ({ ...entry, work: { type: "run", command: "true" } })),
    "stops",
  ],
  "an entry of another project's": [
    changed(-1, (entry) => ({ ...entry, projectId: "another" })),
    "stops",
  ],
  "a revision that was given before": [
    changed(-1, (entry) => ({ ...entry, revision: 1 })),
    "stops",
  ],
};

async function truth() {
  const from = await original();
  const id = from.issue("Door", { stage: "To do" });
  from.issue("Roof", { stage: "To do" });
  const server = await cloud(() => storageOf(new DatabaseSync(":memory:")));
  await server.copies(from);
  const agent = await server.agent({ projects: [from.id], level: "work" });
  good(await agent.writes("claim", { id }));
  const { change } = server.owner(from.id, { type: "comment", id, note: "Oak, please." });
  good(await server.does(from.id, change));
  const query = `after=0&said=0&format=${format}`;
  const page = await server.signed("GET", `/v1/projects/${from.id}/newer?${query}`);
  const { status: _, ...rest } = page;
  from.close();
  return { project: from.id, page: newer.parse(rest), trusted: [server.desk.key] };
}

test("each lie differs from the truth, and none has a signature that a server could have made", async () => {
  const has = await truth();
  expect(has.page.entries.length).toBeGreaterThan(3);
  const real = new Set(signedBy(has.page));
  for (const [what, [lie]] of Object.entries(lies)) {
    const page = lie(has.page);
    expect(page, what).not.toEqual(has.page);
    expect(
      onTop({ revision: 0, chain: "", said: 0, saidChain: "" }, page.entries),
      what,
    ).toMatchObject({ revision: page.at.revision, chain: page.at.chain });
    for (const { key, signature } of page.written)
      if (has.trusted.includes(key)) expect(real.has(signature), what).toBe(true);
  }
});
test("what has a folder, a launch or an unknown kind isn't an entry by the contract", async () => {
  const { page } = await truth();
  for (const what of [
    "a folder on this computer",
    "a launch",
    "a kind of entry that nobody knows",
  ]) {
    const [lie] = lies[what] ?? [];
    const last = JSON.parse(lie?.(page).entries.at(-1) ?? "");
    const { success } = event.safeParse(last);
    // A computer that checks each entry has this much to go by. Those two are fields of its own.
    if (what.includes("kind")) expect(success, what).toBe(false);
    else
      expect(Object.keys(last), what).toEqual(
        expect.arrayContaining([what.includes("folder") ? "location" : "launch"]),
      );
  }
});

// MISSING (B106): `receives`, above.
describe.skipIf(!receives)("a computer that hears of a project from a lying server", () => {
  for (const [what, [lie, wanted]] of Object.entries(lies))
    test(`${what}: ${wanted === "stops" ? "takes nothing and asks the owner" : "counts it as from the cloud"}`, async () => {
      const has = await truth();
      const did = (receives as unknown as (has: Has, page: Newer) => Did)(has, lie(has.page));
      if (wanted === "stops") expect(did).toMatchObject({ entries: 0, messages: 0, stopped: true });
      else expect(did.cloud.has(lie(has.page).entries.length)).toBe(true);
    });
});

/*
 * MISSING (B106), each with what it needs. The document of the review says what counts as passed.
 */
describe("on a computer, once B106 is there", () => {
  // MISSING: the rule in the tools for agents on a computer, and the switch for each project.
  test.todo(
    "no agent on a computer is offered or can claim what the cloud handed out, by any tool",
  );
  test.todo("the runner starts nothing that came from the cloud, nor from a workflow named there");
  test.todo("words that the cloud changed later make signed work count as from the cloud again");
  test.todo(
    "a hold, a level, an answer or a passed review without a signature changes nothing here",
  );
  test.todo("a message from the cloud says that it is, in every reply that an agent gets of it");
  // MISSING: what sends, and the prompt before the first copy.
  test.todo("a project that isn't synced causes no request at all, whatever happens to it");
  test.todo("nothing is sent before the native prompt, whose default is cancel");
  test.todo("a whole path in build, candidate, resources and both sides of a retest stays here");
  test.todo("no location, launch, ID of an access or folder of the profile is in any request");
  // MISSING: what applies what came, and the catalog's own keys over all projects.
  test.todo("an ID that another project on this computer has can't stop or change that one");
  test.todo("a crash between any two steps of receiving leaves the project whole");
  test.todo("a huge, deep or endless answer is given up on, and the window stays usable");
  // MISSING: the notice of a removal, and the statements of computers in the app.
  test.todo("a removed computer that never hears of it still can't act for the owner elsewhere");
  test.todo("a restored server with an older state stops the project and asks which copy counts");
});
