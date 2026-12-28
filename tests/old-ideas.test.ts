import { expect, test } from "vitest";
import type { Project, WorkResult } from "../packages/contracts";
import type { PlanningEntry } from "../packages/contracts/planning";
import { defaults } from "../packages/contracts/preferences";
import type { Item, WorkInput } from "../packages/contracts/work";
import { become } from "../packages/core/becomes";
import type { Choice } from "../packages/core/choice";
import { ideaList } from "../packages/core/ideas";
import { ideasIn, ideasNow, placesOfIdeas } from "../packages/core/ideasColumn";
import { inboxCount, inboxRows, inboxView } from "../packages/core/inboxPage";
import { newestOf } from "../packages/core/issuesPage";
import { needsYou } from "../packages/core/now";
import {
  ideaAt,
  type KeptHere,
  nextIdea,
  oldIdeas,
  oldTitle,
  oldWords,
  untouchedDays,
  untouchedWords,
} from "../packages/core/oldIdeas";
import { type IdeaCard, ideasOf } from "../packages/core/picture";
import { Sends } from "../packages/core/sends";
import { trailOf } from "../packages/core/trail";
import { whatBecame } from "../packages/core/triage";
import { triageRows } from "../packages/core/triagePage";
import { takeBack } from "../packages/core/undoDesk";
import { IdeaDesk } from "./fixtures/idea-desk";
import { goesBy } from "./fixtures/levels";

/* Ideas that nobody has touched for a month come up again, one by one, and nothing counts them (B153). */

const now = new Date("2026-12-22T12:00:00.000Z");
const day = 24 * 60;
const { lanes } = defaults();
const mine = (d: IdeaDesk, title: string, days: number) =>
  d.act(
    {
      type: "create",
      fields: { kind: "Issue", title },
      suggest: "park",
      origin: "idea",
    } as WorkInput,
    -days * day,
  );
/** An idea in no project from some days ago. The desk's own clock stays within one day. */
async function free(d: IdeaDesk, title: string, days: number, agent?: string) {
  const id = await d.loose(title, `${title}, please`, agent);
  const at = new Date(now.getTime() - days * 86_400_000).toISOString();
  d.entries = d.entries.map((e) => (e.requestId === id ? { ...e, at } : e));
  return id;
}
function has(d: IdeaDesk) {
  const projects = d.projects();
  const triage = triageRows(projects, { standard: goesBy(), there: [] });
  const needs = needsYou({ projects, triage, now: now.getTime() });
  return { projects, entries: d.entries, needs, triage };
}
const old = (d: IdeaDesk, kept: KeptHere = {}, at = now.getTime()) =>
  oldIdeas(ideasOf(has(d)).ideas, { entries: d.entries, kept, now: at });
const titles = (rows: readonly { title: string }[]) => rows.map(({ title }) => title);
/** The page's writes, by the rules every write follows. */
const writer = (d: IdeaDesk) =>
  new Sends(d.p, {
    submit: async (p: Project, action: WorkInput, requestId: string): Promise<WorkResult> =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => d.p,
    show: () => {},
    words: ({ reason, why }) => why ?? `refused: ${reason}`,
  });

test("an idea comes up once nobody has touched it for a month, the longest first (B153)", async () => {
  const d = new IdeaDesk(now);
  mine(d, "Keys that glow", 45);
  const touched = mine(d, "Clip it to a strap", 44);
  // One an agent passed on asks already.
  const voice = d.idea("A second voice", "", { minutes: -43 * day });
  d.decide(voice, { outcome: "accept", leave: true, note: "Worth it" }, -42 * day);
  mine(d, "Play it with a breath", untouchedDays);
  mine(d, "Hear it in the dark", untouchedDays - 1);
  await free(d, "A box for the stage", 60);
  await free(d, "From an agent", 60, "Scout");
  d.change(touched, { description: "Two of them" }, -3 * day);
  expect(titles(old(d))).toEqual([
    "A box for the stage",
    "Keys that glow",
    "Play it with a breath",
  ]);
  // A message about one with no project touches it too.
  const { of } = old(d)[0] as IdeaCard;
  await d.tell({ type: "turn", ideaId: of, kind: "Note", text: "Made of wood", source: "" });
  expect(titles(old(d))).toEqual(["Keys that glow", "Play it with a breath"]);
});

test("Keep for later gives an idea another month, decides nothing and tells no agent (B153)", async () => {
  const d = new IdeaDesk(now);
  const id = d.idea("Keys that glow", "In the dark", { minutes: -50 * day });
  d.decide(id, { outcome: "park", note: "Not this year" }, -45 * day, "");
  const answer = trailOf(d.p, id)?.answer;
  expect(titles(old(d))).toEqual(["Keys that glow"]);
  const kept = await become(writer(d), d.p, id, { to: "idea" }, (one) => one);
  expect(kept).toMatchObject({
    ok: true,
    text: "You kept SY-1 for later. Hub will bring it up again in a month.",
  });
  expect(old(d)).toEqual([]);
  // Undo takes back this one, and not what they had said before.
  const event = (kept.ok && kept.event) || 0;
  const view = { status: ({ stage }: Item) => stage };
  expect(await takeBack(writer(d), d.p, event, view)).toMatchObject({ ok: true });
  expect(titles(old(d))).toEqual(["Keys that glow"]);
  expect(trailOf(d.p, id)?.answer).toEqual(answer);
  expect((await become(writer(d), d.p, id, { to: "idea" }, (one) => one)).ok).toBe(true);
  expect(titles(old(d, {}, now.getTime() + (untouchedDays + 1) * 86_400_000))).toEqual([
    "Keys that glow",
  ]);
  expect(d.item(id)).toMatchObject({ suggestion: "parked" });
  expect(trailOf(d.p, id)?.answer).toEqual(answer);
  expect(whatBecame(d.p, "Builder", now.getTime() - 7 * 86_400_000)).toEqual([]);
  // It is for the idea as they had read it.
  const seen = d.p;
  d.change(id, { description: "Something else" }, 1);
  expect((await become(writer(d), d.p, id, { to: "idea" }, (one) => one, seen)).ok).toBe(false);
});

test("one an agent had kept is the owner's once they keep it (B153, B65)", async () => {
  const d = new IdeaDesk(now);
  const id = d.idea("Keys that glow", "", { minutes: -50 * day });
  d.decide(id, { outcome: "park", note: "Later" }, -45 * day, "Scout");
  expect(ideasOf(has(d)).theirs).toHaveLength(1);
  expect(old(d)).toEqual([]);
  expect((await become(writer(d), d.p, id, { to: "idea" }, (one) => one)).ok).toBe(true);
  expect(titles(ideasOf(has(d)).ideas)).toEqual(["Keys that glow"]);
});

test("for one with no project only this computer knows that it was kept (B153)", async () => {
  const d = new IdeaDesk(now);
  const id = await free(d, "A box for the stage", 60);
  const at = (days: number) => ({
    [id]: new Date(now.getTime() - days * 86_400_000).toISOString(),
  });
  expect(old(d, at(2))).toEqual([]);
  expect(old(d, at(31))[0]?.touched).toBe(at(31)[id]);
  // What was kept before someone wrote doesn't count.
  expect(old(d, at(90))[0]?.touched).toBe(d.entries[0]?.at);
});

test("the owner goes from one to the next, past what is no idea by then (B153)", async () => {
  const d = new IdeaDesk(now);
  const [one, two] = [mine(d, "Keys that glow", 45), mine(d, "Clip it to a strap", 44)];
  const box = await free(d, "A box for the stage", 40);
  const tent = await free(d, "A tent", 39);
  const rest = old(d).map(ideaAt);
  expect(rest).toHaveLength(4);
  d.decide(one, { outcome: "accept" }, 1, "");
  await d.tell({ type: "drop", ideaId: box });
  const go = (those: typeof rest) => nextIdea(those, d.projects(), d.entries);
  expect(go(rest)).toEqual({ next: { project: d.p.id, of: two }, rest: rest.slice(2) });
  expect(go(rest.slice(2))).toEqual({ next: { of: tent }, rest: [] });
  expect(go([])).toBeUndefined();
  expect(go([{ project: "gone", of: one }, { of: "gone" }])).toBeUndefined();
});

test("the column has a line for them, which stays while its cards do (B153, B141)", () => {
  const d = new IdeaDesk(now);
  const [one] = [mine(d, "Keys that glow", 45), mine(d, "Clip it to a strap", 4)];
  const everything: Choice = new Set();
  const look = (words = "") =>
    ideasIn(
      { projects: d.projects(), choice: everything, words, now: now.getTime() },
      { ...has(d), making: new Map(), lanes },
    );
  const had = look();
  expect(had.old).toEqual([had.ideas.find(({ of }) => of === one)?.id]);
  expect(look("strap").old).toBeUndefined();
  d.change(one, { description: "In green" }, -1);
  const live = ideasNow(had, look(), newestOf(d.projects()), { lanes, ended: () => true });
  expect(live.old).toEqual([]);
  expect(placesOfIdeas(live, false)).toEqual(placesOfIdeas(had, false));
  expect(placesOfIdeas(look(), false)).not.toEqual(placesOfIdeas(had, false));
  expect([0, 1, 3].map(oldWords)).toEqual([
    "None untouched for a month now",
    "1 untouched for a month",
    "3 untouched for a month",
  ]);
  expect(untouchedWords("2026-11-03T12:00:00.000Z", now.getTime(), 2)).toBe(
    "Nobody has touched this since November 3. If you keep it for later, Hub will bring it up again in a month. 2 more after this one.",
  );
});

test("the Inbox has one row for them all, which nothing counts (B153, W22)", async () => {
  const d = new IdeaDesk(now);
  mine(d, "Keys that glow", 45);
  mine(d, "Clip it to a strap", 44);
  const rows = () =>
    inboxRows({ projects: d.projects(), now: now.getTime(), old: old(d), standard: undefined });
  const [row, ...others] = rows();
  expect(others).toEqual([]);
  expect(row).toMatchObject({
    title: oldTitle(2),
    look: true,
    word: "Decision",
    project: d.p.title,
    projectId: d.p.id,
    since: now.getTime() - 45 * 86_400_000,
  });
  expect(inboxCount(rows())).toBe(0);
  const view = (projects: string[] = []) => inboxView(rows(), { projects });
  expect(view().groups.map(({ id, count }) => [id, count])).toEqual([["look", 1]]);
  expect(view().count).toBe(0);
  // With some in no project it stands for both, and a choice of projects narrows it down.
  await free(d, "A box for the stage", 60);
  const [all] = rows();
  expect(all).toMatchObject({ title: oldTitle(3), project: `${d.p.title} and no project` });
  expect(all?.projectId).toBeNull();
  const only = view([d.p.id]).groups[0]?.rows[0];
  expect(only).toMatchObject({ id: all?.id, title: oldTitle(2), projectId: d.p.id });
  expect(view([d.other.p.id]).groups).toEqual([]);
});

test("a few thousand ideas take no longer than there is to read of them (B91)", () => {
  const count = 400;
  let reads = 0;
  const at = new Date(now.getTime() - 60 * 86_400_000).toISOString();
  const by = { actor: "Owner" } as const;
  const entry = (requestId: string, action: PlanningEntry["action"]) => ({
    ...{ requestId, expected: 0, at, by },
    get action() {
      reads++;
      return action;
    },
  });
  const ids = Array.from({ length: count }, () => crypto.randomUUID() as string);
  const text = { text: "On batteries", source: "" };
  const entries: PlanningEntry[] = [
    ...ids.map((id, n) =>
      entry(id, { type: "idea", title: `Idea ${n}`, category: "General", prompt: "", text: "So" }),
    ),
    ...ids.map((ideaId) =>
      entry(crypto.randomUUID(), { type: "turn", ideaId, kind: "Note", ...text }),
    ),
    ...ids.slice(0, 100).map((ideaId) => entry(crypto.randomUUID(), { type: "drop", ideaId })),
  ];
  const { ideas } = ideasOf({ projects: [], entries, needs: [], triage: [] });
  expect(oldIdeas(ideas, { entries, now: now.getTime() })).toHaveLength(count - 100);
  expect(ideaList([], entries).ended).toHaveLength(100);
  // Not once for every idea, which is hundreds of times each.
  expect(reads / entries.length).toBeLessThan(50);
});
