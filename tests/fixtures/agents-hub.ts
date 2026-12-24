import type { AgentPause } from "../../packages/contracts/clients";
import type { Told } from "../../packages/contracts/crew";
import type { HarnessSession } from "../../packages/contracts/harness";
import { defaults } from "../../packages/contracts/preferences";
import type { Run } from "../../packages/contracts/runs";
import type { WorkInput } from "../../packages/contracts/work";
import { fieldsOf } from "../../packages/core/control";
import type { TriageCall } from "../../packages/core/triage";
import { RequestDesk } from "./requests";
import { TriageDesk } from "./triage-desk";

const minute = 60_000;
/** Those that decide about others' work. */
const leads = new Set(["Planner", "Lead"]);
/** A project of the test's own, written to by the rules every write follows. */
class CrewDesk extends TriageDesk {
  constructor(at: Date, title: string, key: string) {
    super(at);
    this.p = { ...this.p, title, key };
  }
  override act(action: WorkInput, minutes: number, agent?: string, requestId?: string) {
    const had = this.judged;
    this.judged = { ...had, full: !!agent && leads.has(agent), coordinator: true };
    try {
      return RequestDesk.prototype.act.call(this, action, minutes, agent, requestId);
    } finally {
      this.judged = had;
    }
  }
  takes(id: string, agent: string, minutes: number) {
    this.act({ type: "claim", id, worker: { kind: "Agent", name: agent } }, minutes, agent);
  }
  says(id: string, agent: string, minutes: number, note: string) {
    this.act({ type: "progress", id, note }, minutes, agent);
  }
  /** Gives work to an agent, as the owner or as another agent. */
  give(id: string, agent: string, minutes: number, by?: string) {
    const fields = { ...fieldsOf(this.item(id)), assignee: { kind: "Agent", name: agent } };
    this.act({ type: "edit", id, fields } as WorkInput, minutes, by);
  }
  asks(id: string, agent: string, minutes: number, question: string, blocks = true) {
    const decide = { question, options: [{ title: "Low-pass" }, { title: "Band-pass" }] };
    const ask = { type: "ask", id, kind: "decide", decide: { ...decide, fallback: "Low-pass" } };
    return this.act({ ...ask, ...(blocks ? { blocks } : {}) } as WorkInput, minutes, agent);
  }
}
type Session = Pick<HarnessSession, "id" | "name" | "status"> & Partial<HarnessSession>;

/**
 * Six made-up agents in four projects, for the page of the agents (B131), as a desktop would
 * answer for them: two wait for the owner, one went silent, and Planner and Lead coordinate. With
 * `every` false Hub is as it starts: nobody is connected, and with `projects` it has only those.
 */
export function agentsHub(
  at: Date,
  { every = true, projects = every }: { every?: boolean; projects?: boolean } = {},
) {
  const synth = new CrewDesk(at, "Pocket Synth", "PS");
  const notes = new CrewDesk(at, "Field Notes", "FN");
  const pad = new CrewDesk(at, "Macro Pad", "MP");
  const orbit = new CrewDesk(at, "Orbit Simulator", "OS");
  const all = projects ? [synth, notes, pad, orbit] : [];
  const time = at.getTime();
  let changes = 0;
  let paused: boolean | undefined;
  let pause: AgentPause | undefined;
  let clock = time;
  let failing = false;
  const crew: Told[] = [];
  const runs: Run[] = [];
  const sessions: Session[] = [];
  const links: Record<string, { projectId: string; itemId?: string }> = {};
  const pending: object[] = [];
  let grants: { id: string; name: string; started: number; scope?: object; heard?: string[] }[] =
    [];
  /** What an agent says of itself, once in its session. */
  const tells = (by: string, model?: string, coordinator?: string) =>
    crew.push({
      ...{ by, session: by.toLowerCase(), at: time - 60 * minute },
      ...(model ? { model } : {}),
      ...(coordinator ? { coordinator } : {}),
    });
  /** An app that may connect. Hub has heard from it, unless it is `asleep`. */
  const connect = (name: string, scope?: object, asleep = false) => {
    const id = name.toLowerCase();
    grants = [
      ...grants,
      { id, name, started: 0, ...(asleep ? {} : { heard: [] }), ...(scope ? { scope } : {}) },
    ];
  };
  const ids = every ? fill() : undefined;

  function fill() {
    for (const name of ["Builder", "Fixer", "Scout", "Planner", "Lead", "Tester"]) connect(name);
    tells("Builder", "Opus 5.6");
    tells("Fixer", "Sonnet 5.6", "Lead");
    tells("Scout", "Haiku 5.5", "Lead");
    tells("Planner", "Opus 5.6");
    tells("Lead", "Opus 5.6");
    const now = { lane: "Now" };
    const filter = synth.issue("Add the first filter", now);
    const noise = synth.issue("Measure the noise");
    const click = synth.issue("A click at the end of each note", now);
    const save = synth.issue("Save a sound and load it again", now);
    for (const [i, id] of [filter, click, save].entries())
      synth.give(id, "Builder", -120 + i, "Planner");
    synth.issue("Tint the case", { lane: "Next" });
    synth.takes(filter, "Builder", -60);
    // A claim lasts half an hour from the last report.
    synth.says(filter, "Builder", -45, "Read how two other synths do it.");
    synth.says(filter, "Builder", -28, "Measured the noise, see PS-2");
    const question = synth.asks(filter, "Builder", -5, "Which filter comes first?");
    const layer = pad.issue("Plan the second key layer", now);
    pad.takes(layer, "Planner", -25);
    pad.says(layer, "Planner", -10, "Two of the three layers are drawn.");
    pad.send(pad.issue("Label the function row"), "Builder", -100);
    const keep = notes.issue("Keep the opening question I typed", now);
    notes.takes(keep, "Fixer", -58);
    const asked = notes.asks(keep, "Fixer", -40, "Should Hub keep it after a restart?");
    const inbox = notes.issue("Show the inbox first", now);
    notes.takes(inbox, "Scout", -90);
    notes.says(inbox, "Scout", -80, "Moving the first page over.");
    notes.give(notes.issue("The page opens at the bottom", now), "Fixer", -90);
    const draft = notes.issue("Say what changed since last week");
    notes.takes(draft, "Lead", -12);
    const speed = orbit.issue("Slow time down", now);
    orbit.takes(speed, "Tester", -18);
    orbit.send(orbit.issue("Draw the rings of Saturn"), "Tester", -45);

    // What Planner sorted today.
    const from = { agent: "Builder", minutes: -200 };
    const sort = (id: string, call: TriageCall, minutes: number) =>
      synth.decide(id, call, minutes, "Planner");
    const same = synth.bug("The first note clicks", "Every time it starts.", from);
    sort(same, { outcome: "merge", into: click, note: "The same click." }, -150);
    const second = synth.idea("A second filter for thin, high sounds", "", from);
    sort(second, { leave: true, note: "Worth keeping, but not needed yet." }, -140);
    const phone = synth.idea("Play it from a phone", "", from);
    sort(phone, { outcome: "drop", note: "Nobody asked for it." }, -130);
    return { filter, noise, click, save, question, layer, keep, asked, inbox, draft, speed, same };
  }

  const find = (id: string) => all.find((d) => d.p.id === id);
  return {
    ids: ids ?? ({} as NonNullable<typeof ids>),
    ...{ synth, notes, pad, orbit, tells, connect, crew, runs, sessions, links, pending },
    /** Has the page read what was written since. */
    changed: () => void changes++,
    /** They are connected no more. */
    leave: (...names: string[]) => {
      grants = grants.filter(({ name }) => !names.includes(name));
    },
    /** How late it is for Hub by now, which the page has its own clock for. */
    later: (minutes: number) => {
      clock = time + minutes * minute;
    },
    /** Whether Hub still answers. */
    fail: (on = true) => {
      failing = on;
    },
    /** What the page asks the desktop for. */
    desktop: {
      list: () => ({ version: 2, projects: all.map((d) => d.p) }),
      work: (cmd: { projectId: string }) => find(cmd.projectId)?.work(cmd),
      preferences: () => defaults(),
      access: (cmd: { type: string; paused?: boolean }) => {
        if (failing) throw Error("Nothing answers");
        if (cmd.type === "pause") {
          paused = !!cmd.paused;
          pause = paused ? { from: clock } : pause && { ...pause, to: clock };
        }
        return {
          grants,
          events: [],
          changes,
          crew,
          runs,
          ...(paused === undefined ? {} : { paused }),
          ...(pause ? { pause } : {}),
        };
      },
      inbox: () => ({ state: { pending } }),
      harness: () => ({
        ...{ enabled: true, port: 4100, platform: "linux", state: "ok", version: "0.2.32" },
        ...{ checkedAt: time, generatedAt: time },
        sources: [
          {
            ...{ id: "claude-code", label: "Claude Code", state: "ok", reportsWaits: true },
            capabilities: Object.fromEntries(
              ["status", "needsYou", "quietFor"].map((one) => [one, { level: "yes" }]),
            ),
          },
        ],
        sessions: sessions.map((one) => ({
          ...{ source: "claude-code", cwd: "/work", surface: "vscode", stale: false },
          ...{ startedAt: time - 60 * minute, statusSince: time - minute },
          ...one,
        })),
        links,
        local: { enabled: false, decided: false, folders: { claude: "/c", codex: "/x" } },
      }),
    },
  };
}
export type AgentsHub = ReturnType<typeof agentsHub>;
