import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { discussionDesk, waitingForOwner } from "../../packages/core/discussionDesk";
import { applyDiscussion } from "../../packages/core/discussions";
import { asksOwner } from "../../packages/core/toOwner";
import { thereIn } from "../../packages/core/trail";
import { fillKinds } from "./issue-kinds";
import { TriageDesk } from "./triage-desk";

const uuid = () => crypto.randomUUID();
const minute = 60_000;
/** A project of the test's own, written to by the rules every write follows. */
function desk(title: string, key: string) {
  const d = new TriageDesk(new Date());
  d.p = { ...d.p, title, key };
  return d;
}
type Pending = { id: string; projectId: string; created: number; expires: number };

/**
 * Four made-up projects for the Inbox (B126, W22), as a desktop would answer for them. With
 * `every`, one thing of each kind waits. Otherwise so many questions do, and nothing else. With `kinds` the
 * first project has one issue of each kind instead.
 */
export function inboxHub({ every = true, questions = 0, kinds = false } = {}) {
  const synth = desk("Pocket Synth", "PS");
  const shelf = desk("Modular Shelving", "MS");
  const pad = desk("Macro Pad", "MP");
  const orbit = desk("Orbit Simulator", "OS");
  const desks = { synth, shelf, pad, orbit };
  const all = Object.values(desks);
  let changes = 0;
  /** Those that have left Hub. */
  const out = new Set<TriageDesk>();
  /** The agents with full access where a test says who they are, and whether they're quiet. */
  let agents:
    | { id: string; name: string; started: number; heard?: []; last?: number }[]
    | undefined;
  let pending: (Pending & Record<string, unknown>)[] = [];
  const ids = every ? fill() : { filter: "", question: "", waits: "" };
  for (let i = 0; i < questions; i++) {
    const id = synth.issue(`Question work ${i + 1}`);
    synth.claim(id, -30 - i);
    synth.ask(id, `Should part ${i + 1} be metal?`, -29 - i, true);
  }

  function fill() {
    // What stops an agent: an approval, a plan and a question.
    pending = [
      {
        id: uuid(),
        agent: "Fixer",
        action: "Run a command",
        message: "Fixer wants to install the test tools",
        detail: "Command: npm ci\nFolder: ~/work/macro-pad",
        projectId: pad.p.id,
        project: pad.p.title,
        created: Date.now() - minute,
        expires: Date.now() + 9 * minute,
        confirming: false,
      },
    ];
    pad.handsOn();
    const layer = pad.issue("Add a second key layer", { description: "Hold the corner key." });
    const brief = "A second layer for the keys";
    const first = pad.plan(layer, brief, "1. The corner key switches.\n2. A light shows it.", -200);
    const no = { outcome: "answered", choice: 1, note: "The pad has no spare light." };
    pad.act({ type: "answer", id: layer, request: first, ...no } as WorkInput, -120);
    pad.plan(layer, brief, "1. The corner key switches.\n2. The knob turns blue.", -60);
    const filter = synth.issue("Choose the filter");
    synth.claim(filter, -6);
    const decide = {
      question: "Which filter should the synth start with?",
      why: "There is room for one filter now.",
      options: [
        { title: "Low-pass", for: "Right for bass.", against: "Thin sounds have to wait." },
        { title: "Band-pass", for: "Covers low and high.", against: "Bass is weak." },
      ],
      recommend: 0,
      fallback: "Builder starts with the low-pass.",
    };
    const question = synth.act(
      { type: "ask", id: filter, kind: "decide", blocks: true, decide } as WorkInput,
      -5,
      "Builder",
    );

    // What only waits. A coordinator has passed on what agents reported (B129).
    const pass = { leave: true, note: "Two people have seen it." } as const;
    for (const [i, title] of [
      "Moon drifts",
      "Labels overlap",
      "Zoom forgets",
      "Pause sticks",
    ].entries())
      orbit.decide(orbit.bug(title, `Seen in build ${i + 1}.`, { minutes: -340 + i * 10 }), pass);
    const jumps = "Turning the knob quickly skips from 20 to 80.\n<b>Check</b> the encoder.";
    pad.decide(pad.bug("Volume jumps", jumps, { minutes: -240 }), pass);
    const wording = {
      title: "Shelves open from chat",
      statement: "One click opens the shelf.",
      criteria: [{ text: "The link in the chat opens the shelf" }],
    };
    shelf.propose(wording, "Three people asked for it this week.", undefined, -180);
    const speed = orbit.issue("Speed control");
    const verify = {
      changed: "You can now slow time down and stop it.",
      build: "dist/orbit-0.4.zip",
      test: "1. Drag the speed to the left.\n2. Press the space bar.",
      expected: "Everything stops.",
      checks: "All 88 tests passed.",
      evidence: "Tried it with every planet.",
    };
    orbit.deliver(speed, -120, { verify });
    const legs = shelf.issue("Cut the legs");
    shelf.claim(legs, -21);
    const worker = { kind: "Human" as const, name: "Sam" };
    shelf.act({ type: "handoff", id: legs, worker, note: "Needs a saw" }, -20, "Builder");
    shelf.p = { ...shelf.p, revisitDate: "2025-01-05", nextAction: "Order the oak" };

    // An idea a coordinator sorts first.
    synth.idea("A second filter", "Both at once would sound fuller.", { minutes: -70 });
    // What is only worth a look: work a coordinator is still to check, and a spot check.
    synth.delegate();
    const { spot } = synth.closed("Tint the case", -90);
    synth.connect();
    const waits = synth.issue("Tune the filter");
    synth.deliver(waits, -45);
    return { filter, question, waits, spot };
  }

  const find = (id: string) => all.find((d) => d.p.id === id);
  const threads: { projectId: string; entries: { id: string }[] }[] = [];
  const store = {
    get: (id: string) => find(id)?.p,
    discussions: (id: string, only?: string) =>
      threads
        .filter((t) => t.projectId === id && (!only || t.entries[0]?.id === only))
        .map((t) => t.entries),
    shared: () => [],
    receipts: () => [],
    receive: () => undefined,
    watches: () => [],
    alertAcknowledgements: () => [],
    discuss(
      cmd: { projectId: string; requestId: string; discussion: string | null },
      client: string,
      by: unknown,
    ) {
      const d = find(cmd.projectId);
      if (!d) throw Error("No such project");
      const had = threads.find((t) => t.entries[0]?.id === cmd.discussion);
      const thread = had ?? { projectId: d.p.id, entries: [] };
      const { entry, project } = applyDiscussion(
        d.p,
        thread.entries as never,
        cmd as never,
        {
          ...{ client, by, now: new Date(), guest: false, known: () => true, judged: d.judged },
          asksOwner: (text: string) => asksOwner(text, []),
        } as never,
      );
      if (!had) threads.push(thread);
      thread.entries.push(entry);
      if (project) d.p = project as Project;
      return project ? { project } : {};
    },
  };
  const discuss = discussionDesk(store as never);
  /** An agent writes on an issue, for everybody who is there unless `more` says for whom (B150). */
  function say(d: TriageDesk, item: string, body: string, name: string, more: object = {}) {
    const rest = { subject: body.slice(0, 60), body, to: null, audience: "project", item, ...more };
    const action = { type: "start", kind: "update", ...rest };
    const cmd = { requestId: uuid(), projectId: d.p.id, discussion: null, action };
    const grant = name.toLowerCase();
    store.discuss(cmd, `${grant}/one`, { kind: "Agent", name, grant });
    changes++;
  }
  /** An agent closes what was last said on an issue. */
  function shut(d: TriageDesk, item: string, name: string) {
    const on = (t: (typeof threads)[number]) =>
      (t.entries[0] as { item?: string } | undefined)?.item === item;
    const topic = threads.filter((t) => t.projectId === d.p.id && on(t)).at(-1);
    const text = "This needs no answer.";
    const seen = topic?.entries.length;
    const action = { type: "resolve", seen, text, rationale: "Found it." };
    const discussion = topic?.entries[0]?.id ?? null;
    const cmd = { requestId: uuid(), projectId: d.p.id, discussion, action };
    const grant = name.toLowerCase();
    store.discuss(cmd, `${grant}/one`, { kind: "Agent", name, grant });
    changes++;
  }
  /** Builder starts a discussion with the owner. */
  function talk(d: TriageDesk, subject: string, body: string) {
    const to = { kind: "Owner" };
    const action = { type: "start", kind: "question", subject, body, to, audience: "project" };
    const cmd = { requestId: uuid(), projectId: d.p.id, discussion: null, action };
    store.discuss(cmd, "builder/one", { kind: "Agent", name: "Builder", grant: "builder" });
    changes++;
  }
  const issues = kinds ? fillKinds(synth, say) : undefined;
  if (every) talk(synth, "The case colour", "The black filament is out. Is dark green fine?");

  return {
    ids,
    /** The issue of each kind, by name. */
    issues,
    ...desks,
    talk,
    say,
    shut,
    /** Which agents have full access, and whether Hub has heard from them in the last hours. */
    /** It is no longer in Hub, as after another window or another computer took it out. */
    leaves(d: TriageDesk) {
      out.add(d);
      changes++;
    },
    heard(names: Record<string, boolean>) {
      const last = Date.now() - 300 * minute;
      agents = Object.entries(names).map(([name, there]) => ({
        ...{ id: name.toLowerCase(), name, started: 0 },
        ...(there ? { heard: [] } : { last }),
      }));
      const there = thereIn(agents);
      for (const d of all) d.judged = { ...d.judged, coordinator: there.length > 0, there };
      changes++;
    },
    /** Has the page read what was written since. */
    changed: () => void changes++,
    /** What the page asks the desktop for. */
    desktop: {
      list: () => ({ version: 2, projects: all.filter((d) => !out.has(d)).map((d) => d.p) }),
      work: (cmd: { projectId: string }) => find(cmd.projectId)?.work(cmd),
      discuss: (cmd: unknown) => discuss(cmd),
      discussionsWaiting: () =>
        waitingForOwner(store as never, [...new Set(threads.map((t) => t.projectId))]),
      access: () => ({
        grants: agents ?? (every || synth.connected ? synth.grants() : []),
        events: [],
        changes,
      }),
      inbox: (cmd: { type: string; id?: string }) => {
        if (cmd.type === "list") return { state: { pending } };
        const outcome = cmd.type === "approve" ? "approved" : "denied";
        pending = pending.filter((one) => one.id !== cmd.id);
        return { state: { pending }, outcome };
      },
    },
  };
}
export type InboxHub = ReturnType<typeof inboxHub>;
