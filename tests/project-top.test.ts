import { expect, test } from "vitest";
import type { ReviewLevel, ReviewSetting } from "../packages/contracts/work";
import { chosenIn, levelRefusal, pickLevel, unpickLevel } from "../packages/core/levelPage";
import { Sends } from "../packages/core/sends";
import { startPrompt } from "../packages/core/syncPrompts";
import {
  goneForGood,
  placesWords,
  type SyncOffer,
  type SyncState,
  sentWords,
  syncShort,
  syncWords,
} from "../packages/core/syncShown";
import { RequirementDesk } from "./fixtures/requirements-desk";

/* What the owner sets at the top of a project (B203): who approves finished work, and Sync. */
const at = new Date(2026, 11, 22, 12);

/** The top of a project's page, with a store that answers by the rules of every write. */
function page(standard?: ReviewSetting) {
  const d = new RequirementDesk(at);
  d.p = { ...d.p, title: "Synth" };
  /** What the page shows, which can be older than what is stored. */
  const seen = { p: d.p };
  const sends = new Sends(d.p, {
    submit: async (p, action, requestId) =>
      d.work({ projectId: p.id, requestId, expectedRevision: p.revision, action }),
    read: async () => (d.unread ? undefined : d.p),
    show: (p) => {
      seen.p = p;
    },
    words: levelRefusal,
  });
  const desk = { standard, now: at, send: sends.send.bind(sends) };
  return {
    ...{ d, seen },
    pick: (level: ReviewLevel | null, nobody?: string) => pickLevel(seen.p, level, desk, nobody),
    back: (picked: ReviewLevel | null, before: ReviewLevel | null) =>
      unpickLevel(seen.p, picked, before, desk),
    own: () => chosenIn(d.p).own,
  };
}

test("one press saves who approves, and Undo brings back what was chosen (PH-117)", async () => {
  const { d, pick, back, own } = page();
  expect(await pick("delegated")).toMatchObject({
    ok: true,
    text: "You let an agent approve finished work in “Synth”.",
  });
  expect(d.sent).toEqual([{ type: "level", level: "delegated" }]);
  expect(await pick("hands-on")).toMatchObject({
    ok: true,
    text: "You decided to approve everything in “Synth”.",
  });
  expect(await back("hands-on", "delegated")).toMatchObject({
    ok: true,
    text: "Undone. An agent approves finished work in “Synth” again.",
  });
  expect(own()).toBe("delegated");
  expect(await pick(null)).toMatchObject({
    text: "You decided to treat “Synth” like your other projects.",
  });
  expect(await pick("checkpoints")).toMatchObject({
    text: "You decided to approve finished work in “Synth”.",
  });
  expect(await back("checkpoints", null)).toMatchObject({
    text: "Undone. “Synth” is the same as your other projects again.",
  });
  expect(own()).toBeNull();
});

test("a press leaves the agent and the epics as they are (PH-117)", async () => {
  const { d, seen, pick, back } = page();
  const audio = d.issue("Audio", { kind: "Epic" });
  d.act({ type: "level", level: "hands-on", capability: audio }, -3);
  d.act({ type: "level", level: "checkpoints", coordinator: "Planner" }, -2);
  seen.p = d.p;
  await pick("delegated");
  const rest = { areas: { [audio]: "hands-on" }, coordinator: "Planner" };
  expect(chosenIn(d.p)).toEqual({ own: "delegated", ...rest });
  // An epic that got another choice since is no reason not to take this back.
  d.act({ type: "level", level: null, capability: audio }, 5);
  seen.p = d.p;
  expect(await back("delegated", "checkpoints")).toMatchObject({ ok: true });
  expect(chosenIn(d.p)).toEqual({ own: "checkpoints", areas: {}, coordinator: "Planner" });
});

test("the bar says what it means for the work that waits (PH-117)", async () => {
  const { d, seen, pick } = page();
  d.deliver(d.issue("Tune the filter"), -30);
  seen.p = d.p;
  const told = "You let an agent approve finished work in “Synth”.";
  expect((await pick("delegated")).text).toBe(
    `${told} 1 issue is waiting for you. An agent can approve it too.`,
  );
  await pick("checkpoints");
  // Nobody is there to approve it, so that is all there is to say.
  const nobody = "No agent is connected now, so finished work comes to you.";
  expect((await pick("delegated", nobody)).text).toBe(`${told} ${nobody}`);
});

test("a press on what is there no longer changes nothing, and says so (PH-117)", async () => {
  const { d, seen, pick, back, own } = page();
  const meanwhile = "Something else was chosen for “Synth” meanwhile, so Hub left that.";
  // Another window was a moment faster.
  d.act({ type: "level", level: "hands-on" }, 1);
  const went = await pick("delegated");
  expect(went).toMatchObject({ ok: false, text: meanwhile });
  expect(went.again).toBeUndefined();
  expect(own()).toBe("hands-on");
  // The page has it by then, so the next press is about that.
  expect(chosenIn(seen.p).own).toBe("hands-on");
  expect(await pick("delegated")).toMatchObject({ ok: true });
  d.act({ type: "level", level: "checkpoints" }, 2);
  expect(await back("delegated", "hands-on")).toMatchObject({ ok: false, text: meanwhile });
  expect(await back("delegated", "hands-on")).toMatchObject({ ok: false, text: meanwhile });
  expect(own()).toBe("checkpoints");
});

test("what an agent writes meanwhile is no reason to refuse a press (PH-117)", async () => {
  const { d, pick, own } = page();
  d.issue("Write the manual");
  expect(await pick("delegated")).toMatchObject({ ok: true });
  expect(own()).toBe("delegated");
});

test("a press that isn't saved can be tried again, and is never made twice (PH-117)", async () => {
  const { d, pick, back, own } = page();
  // It never gets there, both times it is sent, and nobody can say so.
  d.down = 2;
  expect(await pick("delegated")).toMatchObject({
    ...{ ok: false, again: true },
    text: "Hub couldn't confirm who approves finished work in “Synth”.",
  });
  expect(own()).toBeNull();
  // Saved, but the answers get lost.
  d.lost = 2;
  d.unread = true;
  expect(await pick("delegated")).toMatchObject({
    ...{ ok: false, again: true },
    text: "Hub couldn't confirm who approves finished work in “Synth”.",
  });
  d.unread = false;
  const revision = d.p.revision;
  expect(await pick("delegated")).toMatchObject({ ok: true });
  expect(d.p.revision).toBe(revision);
  d.lost = 2;
  d.unread = true;
  expect(await back("delegated", null)).toMatchObject({
    ...{ ok: false, again: true },
    text: "Hub couldn't confirm that this was undone.",
  });
});

const words = (state: SyncState) => syncWords(state, at.getTime());

test("the switch is on or off, and says in a few words how it goes (PH-23)", () => {
  expect(words({ is: "off" })).toEqual({ on: false, can: true });
  expect(words({ is: "sending" })).toEqual({ on: true, can: true, beside: "Syncing…" });
  expect(words({ is: "current" })).toEqual({ on: true, can: true, beside: "Up to date" });
});

test("where the switch can't be pressed, a line says why and what still works (PH-23)", () => {
  const until = new Date(2026, 11, 22, 19).toISOString();
  const states: SyncState[] = [
    { is: "offline" },
    { is: "limit", until },
    { is: "away", computer: "Office PC" },
  ];
  expect(
    states.map(words).map(({ on, can, beside, line }) => [on, can, beside, line?.tone]),
  ).toEqual([
    [true, false, "No connection", "wait"],
    [true, false, "Sync paused", "wait"],
    [false, false, "Only on Office PC", "calm"],
  ]);
  expect(states.map(words).map(({ line }) => `${line?.title} ${line?.text}`)).toEqual([
    `Hub can't reach your server. You can read this project, but not change it until the connection is back. ${goneForGood}`,
    "You've reached today's free limit on Cloudflare. Syncing continues at 7:00 PM. Nothing is lost.",
    "This project is on Office PC for now. You can only read it here. To change it here too, start syncing it on Office PC.",
  ]);
  expect(states.map(words).map(({ line }) => line?.button)).toEqual([
    undefined,
    undefined,
    { does: "takeBack", text: "I no longer have it…" },
  ]);
});

test("what else can keep a project from syncing has a line too, with what helps (S06, S08)", () => {
  // The owner can turn it off then, which is how the project goes on by itself.
  expect(words({ is: "closed", text: "The clock is wrong." })).toMatchObject({
    ...{ on: true, can: true, beside: "Sync paused" },
    line: { tone: "wait", text: "The clock is wrong." },
  });
  expect(words({ is: "stopped", text: "Something was changed." })).toMatchObject({
    ...{ on: true, can: false, beside: "Sync stopped" },
    line: {
      ...{ tone: "wait", button: { does: "settle", text: "Decide what to do…" } },
      text: "Something was changed. You can read this project, but not change it until you've decided what to do.",
    },
  });
  expect(words({ is: "off", failed: "The server is full." })).toMatchObject({
    ...{ on: false, can: true },
    line: { tone: "wait", text: "The server is full." },
  });
});

test("the window says what gets sent, without what there is none of (PH-23, S04)", () => {
  const offer = (more: Partial<SyncOffer> = {}): SyncOffer => ({
    ...{ issues: 0, messages: 0, pictures: 0, places: 0, computers: [] },
    ...more,
  });
  expect(sentWords(offer({ issues: 2, messages: 14, pictures: 3 }))).toBe(
    "2 issues, 14 messages, 3 pictures (covers and the ones you kept) and the whole history",
  );
  expect(sentWords(offer({ issues: 1 }))).toBe("1 issue and the whole history");
  expect(sentWords(offer({ pictures: 1 }))).toBe(
    "1 picture (a cover or one you kept) and the whole history",
  );
  // The system's own window says as well which pictures stay (PH-177).
  const { detail } = startPrompt("Shed", {
    ...{ address: "https://hub.example.com", offer: offer({ pictures: 3 }) },
    ...{ others: [], cloudWork: false },
  });
  expect(detail).toContain("3 pictures (covers and the ones you kept)");
  expect(detail).toContain("any pictures you haven't kept stay here.");
  expect(sentWords(offer())).toBe("the whole history");
  expect(placesWords(offer())).toBeUndefined();
  expect(placesWords(offer({ places: 1 }))).toBe(
    "1 text seems to have a folder path or an address in it.",
  );
  expect(placesWords(offer({ places: 3 }))).toBe(
    "3 texts seem to have a folder path or an address in them.",
  );
});

test("a card says how a project syncs in a few words, and what needs the owner stands out (B235)", () => {
  const unsaved = { id: 1, projectId: "p", at: at.toISOString(), says: "You wrote a note." };
  const short = (state: SyncState, n = 0) => {
    const rows = Array.from({ length: n }, (_, id) => ({ ...unsaved, id, unsure: false }));
    const { tone, text, on } = syncShort({ state, unsaved: rows as never });
    return `${tone === "wait" ? tone : on ? "on" : "off"}: ${text}`;
  };
  expect(short({ is: "current" })).toBe("on: Synced");
  expect(short({ is: "sending" })).toBe("on: Syncing…");
  expect(short({ is: "sending", percent: 64 })).toBe("on: Syncing… 64%");
  // The switch in the Details says that it is off by itself. A card has none, so it says so (PH-192).
  expect(short({ is: "off" })).toBe("off: Not synced");
  expect(short({ is: "off", failed: "The server is full." })).toBe("wait: Not synced");
  expect(short({ is: "away", computer: "Laptop" })).toBe("off: Only on Laptop");
  expect(short({ is: "offline" })).toBe("wait: No connection");
  expect(short({ is: "stopped", text: "Two projects have this prefix." })).toBe(
    "wait: Sync stopped",
  );
  // What never got to the server is lost unless the owner looks, also where all else is fine.
  expect(short({ is: "current" }, 1)).toBe("wait: 1 unsaved change");
  expect(short({ is: "current" }, 2)).toBe("wait: 2 unsaved changes");
  expect(short({ is: "offline" }, 2)).toBe("wait: No connection");
});
