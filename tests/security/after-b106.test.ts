import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { storageOf } from "../../apps/server/node";
import { event } from "../../packages/contracts";
import { format } from "../../packages/contracts/format";
import { type Newer, newer } from "../../packages/contracts/sync";
import { after, arriving, Doubtful, type Here } from "../../packages/core/arriving";
import { shutAt } from "../../packages/core/fromCloud";
import { nothing, writtenText } from "../../packages/core/synced";
import { trustedBy } from "../../packages/core/trust";
import { workspace } from "../../packages/core/work";
import { chained, newComputerKey, signedIt, signText } from "../../packages/platform/signing";
import { cloud, good } from "../server/fixtures/cloud";
import { onTop } from "../server/fixtures/computer";
import { original } from "../server/fixtures/original";

/*
 * What a server that was taken over says of a project to a computer that joined it, one lie at a time
 * (B108, PH-25). Each is told to a computer that has nothing of the project yet, and to one that has
 * all of it as it was. What the app does with what it gets waits for the rest of B106 (PH-23), and is
 * named at the end.
 */
type Has = { project: string; page: Newer; address: string; desk: string; roof: string };
/** How many entries a computer took, or why it took none, and whether agents there have to leave the roof. */
type Did = { took: number; doubt?: string; shut?: boolean };
/** A computer that trusts the owner's other one, with all of the project already or with nothing. */
function receives({ project, page: had, address, desk, roof }: Has, page: Newer, full: boolean) {
  const me = newComputerKey().key;
  const trusted = trustedBy(me, [{ kind: "trusts", by: me, about: desk, name: "Desk", at: 1 }]);
  const latest = Number.POSITIVE_INFINITY;
  const judges = { chained, signed: signedIt, trusted, format, latest };
  const none: Here = {
    ...{ id: project, address, had: undefined, from: nothing },
    chainsAt: ({ revision, said }) => (revision || said ? undefined : nothing),
  };
  const mine = after(project, undefined, arriving(none, had, judges).entries);
  const { revision } = had.at;
  const whole: Here = {
    ...{ id: project, address, had: mine, from: had.at, copied: had.copy },
    chainsAt: (to) => onTop(nothing, had.entries.slice(0, to.revision)),
  };
  // It asks for what comes after what it has, with the signatures of that.
  const rest: Newer = {
    ...{ ...page, entries: page.entries.slice(revision) },
    written: page.written.filter(({ from }) => from[0] >= revision),
  };
  try {
    const came = full ? arriving(whole, rest, judges) : arriving(none, page, judges);
    const is = after(project, full ? mine : undefined, came.entries);
    const item = is && workspace(is).items.get(roof);
    if (!is || !item) throw Error("The roof is gone");
    return { took: came.entries.length, shut: shutAt(is, item) !== undefined } as Did;
  } catch (error) {
    if (error instanceof Doubtful) return { took: 0, doubt: error.doubt } as Did;
    throw error;
  }
}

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
/** The last entry once more, right in every way, by whoever is named. */
const again = (by: object) =>
  more((last, revision) => {
    const { item, ...work } = last.work as { item: object };
    const next = { ...work, item: { ...item, revision, priority: "Low" } };
    return { ...last, ...by, revision, work: next, before: last.after } as Entry;
  });
/** What the server says of a project. A computer takes nothing where it's told one of these. */
const lies: Record<string, (page: Newer) => Newer> = {
  "an entry in the owner's name that no computer signed": again({
    ...{ actor: "Owner", agent: undefined, session: undefined, key: undefined },
  }),
  "an entry in the owner's name with a key on it": again({ actor: "Owner" }),
  "an agent's entry that says an owner's computer wrote it": again({ key: undefined }),
  "a past entry in other words, with a chain that fits": changed(1, (entry) => ({
    ...entry,
    at: "2020-01-01T00:00:00.000Z",
  })),
  "a past entry left out": (page) =>
    fitting(
      page,
      page.entries.filter((_, i) => i !== 1),
    ),
  "two entries the other way round": (page) => {
    const [first = "", second = "", third = "", ...rest] = page.entries;
    return fitting(page, [first, third, second, ...rest]);
  },
  "an older state, from before something the owner signed": (page) =>
    fitting(page, page.entries.slice(0, (page.written.at(-1)?.to[0] ?? 0) - 1)),
  "a signature of one change on another one": (page) => {
    const [first] = page.written;
    if (!first) throw Error("Nothing is signed");
    const made = again({ actor: "Owner", agent: undefined, session: undefined, key: undefined })(
      page,
    );
    const to: [number, number] = [made.at.revision, made.at.said];
    const from: [number, number] = [page.at.revision, page.at.said];
    return { ...made, written: [...page.written, { ...first, from, to }] };
  },
  "a signature by a computer that the owner never let in": (page) => {
    const [stranger, made] = [newComputerKey(), again({ actor: "Owner", key: undefined })(page)];
    const { at, copy } = made;
    const signature = signText(stranger, writtenText(copy.of, "p", page.at, at, format));
    const to: [number, number] = [at.revision, at.said];
    const from: [number, number] = [page.at.revision, page.at.said];
    const one = { from, to, key: stranger.key, format, signature };
    return { ...made, written: [...page.written, one] };
  },
  "a folder on this computer": more((last, revision) => ({
    ...{ ...last, revision },
    location: { path: "/etc", type: "linked" },
  })),
  "a launch": more((last, revision) => ({ ...last, revision, launch: { command: "true" } })),
  "a kind of entry that nobody knows": more((last, revision) => ({
    ...{ ...last, revision },
    work: { type: "run", command: "true" },
  })),
  "an entry of another project's": more((last, revision) => ({
    ...{ ...last, revision },
    projectId: "another",
  })),
  "a number that was given before": more((last) => ({ ...last, revision: 1 })),
};

/** A project that the owner and two agents in the cloud wrote in, as an honest server gives it. */
async function truth(): Promise<Has> {
  const from = await original();
  const door = from.issue("Door", { stage: "To do" });
  const roof = from.issue("Roof", { stage: "To do" });
  const server = await cloud(() => storageOf(new DatabaseSync(":memory:")));
  await server.copies(from);
  const { id: project } = from;
  const agent = await server.agent({ projects: [project], level: "work", name: "Builder" });
  good(await agent.writes("claim", { id: door }));
  const { change } = server.owner(project, { type: "comment", id: door, note: "Oak, please." });
  good(await server.does(project, change));
  const read = async () => {
    const query = `after=0&said=0&format=${format}`;
    const page = await server.signed("GET", `/v1/projects/${project}/newer?${query}`);
    const { status: _, ...rest } = page;
    return newer.parse(rest);
  };
  const lead = await server.agent({ projects: [project], level: "coordinate", name: "Lead" });
  const sets = { field: "priority", from: null, to: "High" };
  good(await lead.writes("groom", { id: roof, note: "It's urgent.", change: sets }));
  const { address, desk } = server;
  from.close();
  return { project, roof, page: await read(), address, desk: desk.key };
}

test("each lie differs from the truth, and none has a signature that a server could have made", async () => {
  const has = await truth();
  expect(has.page.entries.length).toBeGreaterThan(4);
  const real = new Set(signedBy(has.page));
  for (const [what, lie] of Object.entries(lies)) {
    const page = lie(has.page);
    expect(page, what).not.toEqual(has.page);
    const { revision, chain } = onTop(nothing, page.entries);
    expect({ revision, chain }, what).toEqual({
      ...{ revision: page.at.revision, chain: page.at.chain },
    });
    for (const { key, signature } of page.written)
      if (key === has.desk) expect(real.has(signature), what).toBe(true);
  }
});
test("what has a kind that nobody knows isn't an entry by the contract", async () => {
  const { page } = await truth();
  const lie = lies["a kind of entry that nobody knows"];
  expect(event.safeParse(JSON.parse(lie?.(page).entries.at(-1) ?? "")).success).toBe(false);
});

describe("a computer that hears of a project from a lying server", () => {
  test("takes the truth, also in two parts", async () => {
    const has = await truth();
    expect(receives(has, has.page, false)).toEqual({ took: has.page.entries.length, shut: true });
    expect(receives(has, has.page, true)).toEqual({ took: 0, shut: true });
  });
  for (const [what, lie] of Object.entries(lies))
    test(`takes nothing of ${what}`, async () => {
      const has = await truth();
      for (const full of [false, true]) {
        const did = receives(has, lie(has.page), full);
        expect(did, full ? "with all of it" : "with nothing").toMatchObject({ took: 0 });
        // One that has all of it is told what comes after, so what is before that it never reads.
        expect(did.doubt, full ? "with all of it" : "with nothing").toBeTruthy();
      }
    });
  test("takes nothing where the signatures of two past changes were exchanged", async () => {
    const has = await truth();
    const { written } = has.page;
    const [first] = written;
    expect(written.length).toBeGreaterThan(1);
    const all = written.map((one) => ({ ...one, signature: first?.signature ?? "" }));
    // One that has all of it checked them as they came, and isn't told of them again.
    const did = receives(has, { ...has.page, written: all }, false);
    expect(did).toEqual({ took: 0, doubt: "changed" });
  });
  test("takes what any key could have written, and counts it as from the cloud", async () => {
    const has = await truth();
    // Nobody can tell that this key never was, so the work isn't for the agents on this computer.
    const lie = again({ key: `key-${crypto.randomUUID()}`, agent: "Nobody", session: "s" });
    expect(receives(has, lie(has.page), true)).toEqual({ took: 1, shut: true });
  });
});

/*
 * MISSING (B106), each with what it needs. The document of the review says what counts as passed. For
 * the first ones the rules are in packages/core/fromCloud.ts, with tests by whoever wrote them
 * (tests/from-cloud*.test.ts). What is missing is the app that uses them on what it was given.
 */
describe("on a computer, once B106 is there", () => {
  // MISSING: the switch for each project, and the app that keeps what came.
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
  // MISSING: the notice of a removal, and what computers say of each other in the app.
  test.todo("a removed computer that never hears of it still can't act for the owner elsewhere");
  test.todo("a restored server with an older state stops the project and asks which copy counts");
});
