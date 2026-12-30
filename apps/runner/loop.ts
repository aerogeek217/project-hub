import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { RunState as Ended, RunReport } from "../../packages/contracts/runs";
import {
  type Again,
  type Candidate,
  candidates,
  keyPattern,
  mayStart,
  mustStop,
  pauseAfter,
  type Refusal,
  wantsCoordinator,
} from "./choose";
import {
  agentNamed,
  type Hub,
  type Look,
  type NextRow,
  NotAllowed,
  nameIn,
  type QueueRow,
  type Talk,
  talk,
  Unreachable,
  type Who,
  type Written,
} from "./hub";
import { programEnv } from "./keys";
import { endCommand, type Started, type System, sameStart, type Unknown } from "./processes";
import {
  branchOf,
  instruction,
  type Limit,
  programArguments,
  restUntil,
  roleWords,
  signalIn,
  turnPrefix,
} from "./programs";
import { noteStarted, type Ran, type Rest, stillRuns } from "./rest";
import {
  type ProjectSettings,
  type Role,
  roleOf,
  type Service,
  type Settings,
  workFolders,
} from "./settings";
import {
  logOf,
  pruneLogs,
  type RunState,
  readState,
  type State,
  writeState,
  wroteNot,
} from "./state";
import { WorktreeError, type Worktrees } from "./worktrees";

/**
 * The loop of the runner (B122, B123): look at what runs, stop what has to stop, settle what has
 * ended, and fill free places with what Hub says is next. The clock, the programs and Hub are
 * given to it, so that tests can put something else in their place.
 */
export type Deps = {
  settings: Settings;
  hub: Hub;
  system: System;
  trees: Worktrees;
  now: () => number;
  env: NodeJS.ProcessEnv;
  /** Prints one line for the owner. Keys and fixed words only (rule 9). */
  say: (line: string) => void;
  wait: (ms: number) => Promise<void>;
  /** Whether the time is up that the owner gave this start (B165). */
  timeUp: () => boolean;
};
const second = 1000;
const minute = 60 * second;
/** How long a program has to end by itself after it was asked to. */
const patience = 20 * second;
/** How long Git may take to finish what it does, once the runner stops. */
const gitWait = 5 * second;
/** How long the last Ctrl-C waits for the system to end the programs. */
const killWait = 3 * second;
/** How long to wait for one that was ended by force. After that the system doesn't let go of it. */
const lastWait = 30 * second;
/** Two looks at the clock are a second apart. When it was this much more, the computer slept. */
const nap = 30 * second;
const reportEvery = minute;
const tidyEvery = 10 * minute;
/** A reviewer that has settled its check may finish what it is saying. */
const linger = 5 * minute;
/** The most rows Hub's `queue` gives. A full one doesn't show that a row is gone. */
const queueFull = 50;

/** What the runner writes in Hub: fixed sentences, with nothing filled in but a number. */
const notes = {
  silent: (minutes: number) =>
    `The runner stopped this session because it gave no sign of life for ${minutes} minutes. What it did so far is in the worktree and on the branch of this item.`,
  held: "The runner stopped this session because the item was put on hold. What it did so far is in the worktree and on the branch of this item.",
  owner:
    "The runner was stopped. What this session did so far is in the worktree and on the branch of this item.",
  time: "The runner was stopped because its time was up. What this session did so far is in the worktree and on the branch of this item.",
  limit:
    "This session met the usage limit of its service. The runner goes on when the limit lifts. What it did so far is in the worktree and on the branch of this item.",
  open: "This session ended without sending the work to review. What it did so far is in the worktree and on the branch of this item.",
  over: "This session has ended.",
  gaveUp: (tries: number) =>
    `The runner tried this ${tries} times without finishing it, and leaves it alone until something about it changes. Look at the item's branch and at the runner's logs. Any change here, such as a note, lets it try again.`,
  gaveUpCheck: (tries: number) =>
    `The runner tried to have this reviewed ${tries} times and it wasn't settled. It leaves the review alone until something about the item changes, so please look at it yourself.`,
};
/** Why the runner itself stops. The state doesn't say, since the build before couldn't read that. */
type Why = "owner" | "time" | "file" | "error";
const stopWords: Record<NonNullable<RunState["stopped"]> | Why, string> = {
  silent: "it gave no sign of life for too long",
  taken: "someone else has taken the item",
  held: "the item is on hold",
  closed: "the item is settled",
  owner: "you are stopping the runner",
  limit: "its service is at its usage limit",
  time: "the time is up",
  file: "the runner can't write its file",
  error: "the runner met an error",
};
const refusals: Record<string, string> = {
  forbidden:
    "Hub refuses what the runner asks. Its agents need full access, which you give in Agent access.",
  unavailable: "A project in your settings isn't in Hub. Check the IDs under projects.",
  invalid:
    "This Hub and this runner don't fit together. Use a runner from the same version as Hub.",
};

type Live = {
  run: RunState;
  program: Started;
  /** Until when it said that it waits for something, during which it need not print anything (B182). */
  waits?: number;
  /** When it last printed anything, and when Hub was last told. */
  life: number;
  told: number;
  /** When it was asked to stop, and when it was ended by force. */
  asked?: number;
  forced?: number;
  /** When a reviewer's check was first seen settled. */
  settled?: number;
  limit?: Limit;
  trouble?: boolean;
};

/** A line that can't be printed, such as in a window that was closed, holds up nothing. */
export const quietly = (say: Deps["say"]) => (line: string) => {
  try {
    say(line);
  } catch {
    // Nobody can read it.
  }
};

/** What Hub has to do for the runner, read once in a pass. */
type Lists = { paused: boolean; queue: QueueRow[]; checks: QueueRow[]; next: NextRow[] };
async function readLists(
  hub: Talk,
  settings: Settings,
  enough: (rows: NextRow[]) => boolean,
): Promise<Lists> {
  const worker = roleOf(settings, "worker");
  const reviewer = roleOf(settings, "reviewer");
  if (!worker) throw new NotAllowed("invalid");
  const { rows, paused } = await hub.next(worker, enough);
  if (paused) return { paused, queue: [], checks: [], next: rows };
  const queue = await hub.queue(worker);
  const checks = reviewer ? await hub.queue(reviewer) : [];
  return { paused, queue, checks, next: rows };
}
const viewOf = (settings: Settings, state: State, lists: Lists, now: number) => ({
  ...lists,
  now,
  projects: new Set(settings.projects.map((p) => p.id)),
  leftOut: new Set(settings.leftOut?.map((p) => p.id)),
  worker: settings.roles.worker,
  reviewer: settings.roles.reviewer?.service,
  busy: new Set(state.runs.flatMap((r) => r.id ?? [])),
  again: state.again,
});
/** The last look at an item before a start: whether it is still ready, and nobody else's (rule 3). */
async function lastLook(hub: Talk, who: Who, c: Candidate, before: Again | undefined) {
  const look = await hub.inspect(who, c.projectId, c.id);
  const openHere = !!look?.fromCloud && !look.mine && (await hub.openHere(who, c.projectId, c.id));
  const verdict = mayStart(c.role, look, c.why, openHere);
  if (verdict !== "go" || c.role === "reviewer") return { look, verdict };
  // What `next` calls ready and what is assigned to the worker is known to be free. The rest was
  // only this agent's once, and may have been given to someone since.
  if (c.why === "next" || c.why === "assigned") return { look, verdict };
  // An interrupted run may still hold its claim.
  if (look?.mine) return { look, verdict };
  const asked = agentNamed(look?.requests.find((r) => r.id === c.request)?.by);
  const me = before?.name ?? nameIn(look, before?.run) ?? look?.returned?.to.worker ?? asked;
  const free = await hub.free(who, c.projectId, c.id, me);
  return { look, verdict: free ? verdict : ("drop" as const) };
}

export class Runner {
  readonly state: State;
  private live = new Map<string, Live>();
  private hub: Talk;
  private passing?: Promise<void>;
  /** Taking up what an earlier runner left, while that goes on. */
  private taking?: Promise<void>;
  /** Programs that an earlier runner left and that still run, by run. Each was seen to be ours. */
  private left = new Map<string, { pid: number; began: number; forced?: boolean }>();
  /** How many of those are being ended just now. */
  private clearing = 0;
  private stopping = false;
  private stopped?: Promise<void>;
  private why: Why = "owner";
  /** Why it couldn't write its file, for the owner. */
  private cause = "";
  private grace = patience;
  /** It couldn't write its file, or a program couldn't be ended. The owner has to look at that. */
  trouble = false;
  /** Why Hub didn't take the last release, when it answered. */
  private refusal?: "paused" | "later" | "refused";
  /** When the clock was last looked at. */
  private looked: number;
  /** Cleared for `--once` after its one pass. */
  accepting = true;
  /** When the next pass is due. */
  due = 0;
  private wake = false;
  private tidied = Number.NEGATIVE_INFINITY;
  /** Runs in a row that failed before they reached Hub, by service. */
  private strikes: Partial<Record<Service, number>> = {};
  private said = new Map<string, string>();
  /** Items that were refused: until when, and what that hung on. */
  private refused = new Map<string, { until: number; stand: string }>();
  /** Every agent of this start, for what the runner says at its end. */
  private ran: Ran[] = [];
  /** Looking at what those that are being stopped have started, while that goes on. */
  private seeing?: Promise<void>;
  /** Whether it has said what still runs, or won't, since the owner wants it to end at once. */
  private saidRuns = false;
  /** The computer's clock was set back, so times don't show what came first. */
  private turned = false;
  private d: Deps;
  constructor(d: Deps) {
    this.d = { ...d, say: quietly(d.say) };
    this.state = readState(d.settings.state);
    this.hub = talk(d.hub);
    this.looked = d.now();
  }
  /** How many programs run now. */
  get running() {
    return this.live.size;
  }
  /** Writes the state down. When that fails it stops, and never throws, which could hold that up. */
  private save() {
    try {
      writeState(this.d.settings.state, this.state);
    } catch (error) {
      this.trouble = true;
      this.cause = wroteNot(this.d.settings.state, error);
      // Without its file, a crash would leave programs that nobody knows of.
      if (this.stopping) this.tell("file", this.cause);
      else this.stop("file").catch(() => undefined);
    }
  }
  /** Says something once, until something else is to be said about the same thing. */
  private tell(about: string, line: string | undefined) {
    if (this.said.get(about) === line) return;
    if (line === undefined) this.said.delete(about);
    else {
      this.said.set(about, line);
      this.d.say(line);
    }
  }
  /** The runner's own session when it asks what waits for a coordinator, as a new one would be. */
  private readonly asks = randomUUID();
  private soon() {
    this.wake = true;
    this.due = 0;
  }
  private who(r: { role: Role; run?: string }): Who {
    const role = roleOf(this.d.settings, r.role) ?? roleOf(this.d.settings, "worker");
    return { grantFile: role?.grantFile ?? "", ...(r.run ? { session: r.run } : {}) };
  }

  /* ---- After an interruption ---- */

  /** Takes up what an earlier runner left, once at the start. */
  recover(): Promise<void> {
    const { state } = this;
    // The owner has probably put right what didn't work, such as a sign-in.
    for (const [name, rest] of Object.entries(state.rests))
      if (rest?.why === "trouble") delete state.rests[name as Service];
    return this.takeUp();
  }
  /**
   * Ends the programs of runs that aren't this runner's own, and puts each run back in line under
   * the same ID, so its claim is still its own. A process is stopped only when its number and
   * its start fit what was written down, or when it carries the run's session on its command line.
   * Each pass looks again at one that couldn't be ended, and frees its item once it is gone.
   */
  private takeUp(): Promise<void> {
    this.taking ??= this.takeUpAll().finally(() => {
      this.taking = undefined;
    });
    return this.taking;
  }
  private async takeUpAll() {
    const { state, d } = this;
    const runs = state.runs.filter((r) => !r.over && !this.live.has(r.run));
    if (!runs.length) return;
    // All at once, so that a few slow ones don't keep the owner waiting one after the other.
    const there = await Promise.all(runs.map((r) => this.endLeft(r)));
    for (const [i, r] of runs.entries()) {
      // While it goes on, or may, a second program for the same run would work beside it.
      if (there[i]) continue;
      this.wasLeft(r);
      this.left.delete(r.run);
      state.runs = state.runs.filter((other) => other !== r);
      if (r.role === "coordinator" || !r.id || !r.key) {
        this.owe(r, "failed");
        await d.trees.leave(r.run);
      } else {
        this.count(
          { projectId: r.projectId, id: r.id, key: r.key, role: r.role, tries: r.tries },
          { run: r.run, ...(r.name ? { name: r.name } : {}) },
          0,
        );
        d.say(`${r.key}: ${roleWords[r.role]} was interrupted. It is put back in line.`);
      }
      this.save();
    }
  }
  /** Remembers an agent of an earlier runner that has ended, for what it may have left running. */
  private wasLeft(r: RunState) {
    const { pid = r.pid, began = r.began ?? r.at } = this.left.get(r.run) ?? {};
    if (pid === undefined || this.d.system.restarted(began)) return;
    const ended = this.d.now();
    this.ran.push({ pid, from: began, to: began, ended, seen: new Map(), earlier: true });
  }
  /** The program of a run that an earlier runner started, if it still runs. */
  private async find(r: RunState) {
    const found = await this.seek(r);
    // Nothing outlives a restart of the computer.
    return found === "unknown" && this.d.system.restarted(r.began ?? r.at) ? undefined : found;
  }
  private async seek(r: RunState): Promise<{ pid: number; began: number } | undefined | Unknown> {
    const { system } = this.d;
    const { pid, began } = r;
    if (pid !== undefined) {
      const at = await system.startedAt(pid);
      // That no program has this number is certain, whatever else the system doesn't say.
      if (at === undefined || at === "unknown") return at;
      if (began !== undefined && sameStart(at, began)) return { pid, began };
    }
    // The runner may have been ended before it had written those down.
    const found = await system.findRun(r.run);
    return !found && pid !== undefined && system.mayBe(pid, began) ? "unknown" : found;
  }
  /** Whether a program that an earlier runner left still runs. */
  private async isLeft(run: string): Promise<boolean | Unknown> {
    const { system } = this.d;
    const one = this.left.get(run);
    const at = one && (await system.startedAt(one.pid));
    if (!one || at === undefined) return false;
    if (at === "unknown") return at;
    return sameStart(at, one.began) || (system.mayBe(one.pid, one.began) && "unknown");
  }
  /**
   * Ends the program that an earlier runner left for a run. Gives whether it still runs, or may:
   * when the system doesn't say, it isn't taken to be gone.
   */
  private async endLeft(r: RunState): Promise<boolean> {
    const { system, say } = this.d;
    // It was tried before, in vain.
    const before = this.left.get(r.run);
    if (before) {
      const goes = await this.isLeft(r.run);
      if (goes === false) await this.sayRest(r);
      // The last time nobody could say whether it was still that one.
      if (goes === true && !before.forced) this.force(before);
      return goes !== false;
    }
    const found = await this.find(r);
    const so = r.key ? "nothing starts on it" : "no other one starts";
    if (found === "unknown") {
      if (!this.stopping) this.tell(r.run, unseen(r, so));
      return true;
    }
    this.tell(r.run, undefined);
    if (!found) {
      await this.sayRest(r);
      return false;
    }
    const { pid } = found;
    const one = { ...found };
    this.left.set(r.run, one);
    this.clearing++;
    say(`${r.key ?? "A coordinator"}: a program of an earlier runner still runs. Stopping it.`);
    void system.stopTree(pid, false);
    let goes = await this.goesOn(r.run, this.grace);
    if (goes === true) {
      this.force(one);
      goes = await this.goesOn(r.run, 5 * second);
    }
    this.clearing--;
    if (goes === false) system.endRest(pid);
    else if (!this.stopping) say(unended(r, pid, so));
    return goes !== false;
  }
  /** Only for one that was just seen to be ours. */
  private force(one: { pid: number; forced?: boolean }) {
    one.forced = true;
    void this.d.system.stopTree(one.pid, true);
  }
  /** Waits for a program that an earlier runner left. Gives whether it goes on after that long. */
  private async goesOn(run: string, within: number): Promise<boolean | Unknown> {
    const { now, wait } = this.d;
    // Looks less and less often, since each look starts a program, and a slow one on Windows.
    let pause = 250;
    let last = now();
    for (let waited = 0; ; ) {
      const goes = await this.isLeft(run);
      if (goes === false || waited >= within) return goes;
      const wanted = Math.min(pause, within - waited);
      await wait(wanted);
      const took = now() - last;
      last += took;
      // The looks count too, but not sleep or a clock that was set.
      waited += took >= wanted && took < nap ? took : wanted;
      pause = Math.min(2 * pause, 2 * second);
    }
  }
  /** Says it when something may go on that the program of an interrupted run had started. */
  private async sayRest(r: RunState) {
    const { pid = r.pid, began = r.began ?? r.at } = this.left.get(r.run) ?? {};
    if (pid === undefined || !(await this.d.system.hasRest(pid, began))) return;
    this.d.say(
      `${r.key ?? "The coordinator"}: something its last agent started may still be running. To end it, type: ${endCommand(pid)}`,
    );
  }
  /** Forgets how often each item was tried, for `--forget`. */
  forget() {
    for (const a of this.state.again) {
      a.tries = 0;
      a.after = 0;
      delete a.left;
      delete a.tell;
    }
    this.save();
  }

  /* ---- One pass ---- */

  /** Ends what was asked to stop and didn't. Quick, and called about once a second. */
  tick() {
    for (const one of this.live.values())
      if (
        one.asked !== undefined &&
        one.forced === undefined &&
        this.d.now() - one.asked >= this.grace
      ) {
        one.forced = this.d.now();
        void one.program.stop(true);
      }
  }
  /**
   * Called about once a second, also while a pass goes on, so that nothing of that waits for Hub
   * or for Git. Time that the computer slept counts neither as silence nor as time to stop in, and
   * a clock that was set back holds up nothing.
   */
  look() {
    const at = this.d.now();
    const slept = Math.max(0, at - this.looked - second);
    if (slept > nap || at < this.looked) {
      if (this.looked - at > second) this.turned = true;
      const moved = (time: number) => Math.min(time + slept, at);
      for (const one of this.live.values()) {
        one.life = moved(one.life);
        one.told = Math.min(one.told, at);
        if (one.asked !== undefined) one.asked = moved(one.asked);
        if (one.forced !== undefined) one.forced = moved(one.forced);
      }
      this.due = 0;
    }
    this.looked = at;
    this.tick();
    this.ending();
  }
  /**
   * Whether it stops now. This is where the time the owner gave runs out: whatever starts something
   * asks here as its last step before it, so nothing starts between the end of the time, or waking
   * after it, and the next look at the clock.
   */
  ending(): boolean {
    if (!this.stopping && this.d.timeUp()) this.stop("time").catch(() => undefined);
    return this.stopping;
  }
  /** Looks at everything once. A second call while one goes on waits for that one. */
  pass(): Promise<void> {
    this.passing ??= this.onePass().finally(() => {
      this.passing = undefined;
    });
    return this.passing;
  }
  private async onePass() {
    this.wake = false;
    try {
      this.silence();
      await this.takeUp();
      await this.settleAll();
      await this.watch();
      await this.debts();
      await this.signs();
      await Promise.all([...this.live.values()].map(({ run }) => this.noteStart(run)));
      if (this.accepting && !this.ending()) await this.fill();
      this.tell("hub", undefined);
    } catch (error) {
      if (error instanceof Unreachable)
        this.tell("hub", "Hub can't be reached. Nothing new starts until it is open again.");
      else if (error instanceof NotAllowed)
        this.tell("hub", refusals[error.message] ?? refusals.invalid);
      else throw error;
    }
    await this.tidy();
    this.save();
    const { now, settings } = this.d;
    const retries = this.state.again.map((a) => a.after).filter((at) => at > now());
    this.due = this.wake ? 0 : Math.min(now() + settings.pollSeconds * second, ...retries);
  }
  private silence() {
    const { settings, now } = this.d;
    for (const one of this.live.values()) {
      if (one.asked !== undefined) continue;
      if (one.limit?.hard) this.end(one, "limit");
      else if (now() - Math.max(one.life, one.waits ?? 0) >= settings.silentMinutes * minute)
        this.end(one, "silent");
    }
  }
  /**
   * Asks a program to stop, and gives the line about it. That comes before anything else: neither
   * a full disk nor a window that takes no more lines may keep an agent going.
   */
  private ask(one: Live, why: NonNullable<RunState["stopped"]>): string[] {
    if (one.asked !== undefined) return [];
    one.asked = this.d.now();
    one.run.stopped = why;
    void one.program.stop(false);
    this.see();
    const because = stopWords[why === "owner" ? this.why : why];
    return [`${one.run.key ?? "The coordinator"}: stopping, because ${because}.`];
  }
  /**
   * Notes what the agents have started, while those that are being stopped are still there. Later on
   * nothing may show any more who started a program.
   */
  private see() {
    this.seeing ??= this.d.system
      .list()
      .then((all) => {
        if (all !== "unknown") for (const ran of this.ran) if (!ran.ended) noteStarted(all, ran);
      })
      .catch(() => undefined)
      .finally(() => {
        this.seeing = undefined;
      });
  }
  private end(one: Live, why: NonNullable<RunState["stopped"]>) {
    for (const line of this.ask(one, why)) {
      this.d.say(line);
      this.save();
    }
  }
  /** Stops runs whose item was taken over, put on hold, closed or put away. */
  private async watch() {
    const { now } = this.d;
    for (const one of [...this.live.values()]) {
      const { run } = one;
      if (run.role === "coordinator" || !run.id || one.asked !== undefined) continue;
      const look = await this.hub.inspect(this.who(run), run.projectId, run.id);
      if (look?.mine && look.holderName) run.name = look.holderName;
      // Once it has written that it goes on, its silence counts from then.
      if (look?.mine)
        one.waits = Date.parse(look.wait?.until ?? "") || Math.min(one.waits ?? 0, now());
      const why = mustStop(run.role, look);
      if (why) this.end(one, why);
      else if (run.role === "reviewer" && look?.stage !== "Review") {
        one.settled ??= now();
        if (now() - one.settled >= linger) this.end(one, "closed");
      }
    }
  }

  /* ---- What a run came to ---- */

  private async settleAll() {
    for (const r of [...this.state.runs]) if (r.over) await this.settle(r);
  }
  /** Reads what came of a run that has ended, tells Hub, and says what happens next. */
  private async settle(r: RunState) {
    const { over } = r;
    const { now, settings } = this.d;
    if (!over) return;
    const who = this.who(r);
    const item = r.id && r.key && r.role !== "coordinator" ? { id: r.id, key: r.key } : undefined;
    const look = item && (await this.hub.inspect(who, r.projectId, item.id));
    const done = item ? await this.settled(r, look) : over.code === 0;
    // It let go of the work to wait for something, as Hub's guide says, or its question holds it.
    // Neither is a failed try, and it comes again once that is over (B182). A wait that is over
    // already is the one of a run before, since this one never got as far as a claim.
    const wait = r.role === "worker" && !look?.mine ? look?.wait : undefined;
    const waits = !!wait?.from && !wait.over;
    const asked = !!look?.asked || waits;
    const ended = this.cameTo(r, look, done || asked);
    const until =
      ended === "limited" || over.limit?.hard ? restUntil(over.limit?.until, now()) : undefined;
    if (until) this.rest(r.service, until, "limit");
    if (over.trouble || over.failed) this.rest(r.service, now() + 60 * minute, "trouble");
    let owes = false;
    if (item && look?.mine) {
      const note =
        r.stopped === "silent"
          ? notes.silent(settings.silentMinutes)
          : ended === "limited"
            ? notes.limit
            : r.stopped === "owner"
              ? this.stopNote
              : ended === "stopped"
                ? notes.held
                : done || asked
                  ? notes.over
                  : notes.open;
      const { how } = await this.hub.release(who, r.projectId, item.id, note);
      owes = this.notTaken(how) && !done && !asked;
    } else if (item && look && r.stopped === "owner" && !look.taken && !done && !asked) {
      // The computer slept so long that the claim has run out, and there is none to release. What
      // the owner should know is the same, if the session had claimed the item at all.
      if (r.name || nameIn(look, r.run))
        await this.hub.comment(this.who({ role: r.role }), r.projectId, item.id, this.stopNote);
    }
    // From here on nothing asks Hub, so a run is never settled twice.
    this.state.runs = this.state.runs.filter((other) => other !== r);
    this.owe(r, ended, ended === "limited" ? until : undefined);
    if (item && r.role !== "coordinator") {
      // Without its ID: a run that has ended stays ended in Hub, so the next try is a new one.
      const about = { projectId: r.projectId, ...item, role: r.role, tries: r.tries };
      const name = (look?.mine && look.holderName) || r.name || nameIn(look, r.run);
      const rest = {
        ...(name ? { name } : {}),
        ...(owes ? { owes: r.run } : {}),
      };
      const theirs = !look || look.triage || look.taken || r.stopped === "taken";
      if (done || asked || theirs) this.drop(r.role, item.id);
      else if ((ended === "failed" || ended === "silent") && !over.trouble && !over.failed) {
        this.count(about, rest, pauseAfter(r.tries + 1));
        this.strike(r, look);
      } else this.keep({ ...about, after: now(), ...rest });
    }
    if (r.role === "coordinator") await this.groomed(r);
    this.tidied = Number.NEGATIVE_INFINITY;
    this.save();
    this.d.say(`${r.key ?? "The coordinator"}: ${endWords(r, ended, done, asked, waits)}.`);
    await this.sendReports();
  }
  private cameTo(r: RunState, look: Look | undefined, good: boolean): Exclude<Ended, "running"> {
    const { over, stopped } = r;
    if (stopped === "silent") return "silent";
    if (stopped === "limit") return good ? "finished" : "limited";
    if (good && ((over?.code === 0 && !stopped) || (r.role === "reviewer" && stopped === "closed")))
      return "finished";
    if (stopped) return "stopped";
    if (over?.limit && !good) return "limited";
    // It ended by itself, but its item had been taken or put on hold before the runner looked.
    if (r.role !== "coordinator" && !good && mustStop(r.role, look)) return "stopped";
    return "failed";
  }
  /** Whether an item needs no more of this role: sent to review, or its check settled. */
  private async settled(r: RunState, look: Look | undefined) {
    if (!look) return false;
    if (r.role === "worker") return look.stage === "Review" || look.stage === "Done";
    if (look.stage !== "Review") return true;
    const request = r.request && look.requests.find((one) => one.id === r.request);
    if (request) return request.status !== "open";
    const rows = await this.hub.queue(this.who(r));
    return rows.length < queueFull && !rows.some((row) => row.id === r.id && row.review);
  }
  private keep(a: Again) {
    this.drop(a.role, a.id);
    const { projectId, id, key, role, tries, after, name, run, owes, tell, left } = a;
    this.state.again.push({
      ...{ projectId, id, key, role, tries, after },
      ...(name ? { name } : {}),
      ...(run ? { run } : {}),
      ...(owes ? { owes } : {}),
      ...(tell ? { tell } : {}),
      ...(left !== undefined ? { left } : {}),
    });
  }
  private drop(role: Again["role"], id: string) {
    this.state.again = this.state.again.filter((a) => a.role !== role || a.id !== id);
  }
  /** Counts a failed try. After the last one the owner is told, and the item is left alone. */
  private count(
    about: Pick<Again, "projectId" | "id" | "key" | "role" | "tries">,
    more: Partial<Again>,
    pause: number,
  ) {
    const tries = about.tries + 1;
    const over = tries >= this.d.settings.tries;
    this.keep({
      ...about,
      ...more,
      tries,
      after: this.d.now() + pause,
      // The claim of a run that isn't started again has to be released.
      ...(over && more.run ? { run: undefined, owes: more.run } : {}),
      ...(over ? { tell: true } : {}),
    });
    if (over && more.run) this.owe({ ...about, run: more.run, service: undefined }, "failed");
  }
  /** After a few runs in a row that never reached Hub, the service is what fails, not the item. */
  private strike(r: RunState, look: Look | undefined) {
    if (r.role !== "worker") return;
    const reached = !!r.name || !!look?.mine || !!look?.activity.some((a) => a.session === r.run);
    const strikes = reached || r.stopped ? 0 : (this.strikes[r.service] ?? 0) + 1;
    this.strikes[r.service] = strikes;
    if (strikes < 3) return;
    this.strikes[r.service] = 0;
    this.rest(r.service, this.d.now() + 60 * minute, "trouble");
  }
  private rest(service: Service, until: number, why: "limit" | "trouble") {
    const before = this.state.rests[service];
    if (before && before.until >= until) return;
    this.state.rests[service] = { until, why };
    const when = new Date(until).toLocaleString();
    this.d.say(
      why === "limit"
        ? `${service} is at its usage limit. It rests until ${when}.`
        : `${service} can't be used now. Check that it is installed, signed in and connected to Hub. It is tried again at ${when}, or when you start the runner again.`,
    );
  }

  /* ---- What Hub still has to hear ---- */

  private owe(
    r: { run: string; role: Role; projectId: string; id?: string; service?: Service },
    state: Ended,
    until?: number,
  ) {
    const service = r.service ?? roleOf(this.d.settings, r.role)?.service;
    if (!service) return;
    const report: RunReport = {
      run: r.run,
      projectId: r.projectId,
      ...(r.id ? { item: r.id } : {}),
      role: r.role,
      service,
      state,
      ...(until ? { until: new Date(until).toISOString() } : {}),
    };
    this.state.reports.push({ grant: this.who(r).grantFile, at: this.d.now(), report });
    this.state.reports = this.state.reports.slice(-100);
  }
  private async sendReports() {
    let failed = 0;
    for (const one of [...this.state.reports]) {
      try {
        await this.hub.report({ grantFile: one.grant }, one.report, this.modelOf(one.report));
      } catch {
        // Hub is closed, or keeps no runs. A report is news, so an old one is dropped.
        // One that can't be sent, such as for a name that was revoked, doesn't hold up the rest.
        if (this.d.now() - one.at < 24 * 60 * minute) {
          if (++failed >= 3) return;
          continue;
        }
      }
      this.state.reports = this.state.reports.filter((other) => other !== one);
    }
  }
  private get stopNote() {
    return this.why === "time" ? notes.time : notes.owner;
  }
  private notTaken(how: Written["how"]) {
    if (how === "done" || how === "gone") return false;
    this.refusal = how;
    return true;
  }
  /** Releases and notes that Hub couldn't take before, such as while agents were paused. */
  private async debts() {
    await this.sendReports();
    for (const a of this.state.again) {
      if (a.owes) {
        const who = this.who({ role: a.role, run: a.owes });
        if (!a.name) {
          // Without the name it was claimed under, it would look like someone else's work later.
          const look = await this.hub.inspect(who, a.projectId, a.id);
          const name = (look?.mine && look.holderName) || nameIn(look, a.owes);
          if (name) a.name = name;
        }
        const note = a.tell ? notes.open : this.stopNote;
        const { how } = await this.hub.release(who, a.projectId, a.id, note);
        // What Hub refuses for another reason is tried once more by the next pass or start.
        if (this.notTaken(how) && (how !== "refused" || this.stopping)) continue;
        delete a.owes;
        this.save();
      }
      if (!a.tell) continue;
      const note = a.role === "worker" ? notes.gaveUp(a.tries) : notes.gaveUpCheck(a.tries);
      const { how, revision } = await this.hub.comment(this.who(a), a.projectId, a.id, note);
      if (how === "paused" || how === "later") continue;
      delete a.tell;
      a.left = revision;
      this.save();
      this.d.say(`${a.key}: tried ${a.tries} times. It is left alone until something changes.`);
    }
  }
  /** Lets go of what was left alone and has changed since, by anyone. */
  private async changes() {
    const left = this.state.again.filter((a) => a.left !== undefined);
    for (const projectId of new Set(left.map((a) => a.projectId))) {
      const here = left.filter((a) => a.projectId === projectId);
      const since = Math.min(...here.map((a) => a.left ?? 0));
      const who = this.who({ role: "worker" });
      const found = await this.hub.changed(who, projectId, since).catch((error: unknown) => {
        if (error instanceof NotAllowed && error.message === "unavailable") return undefined;
        throw error;
      });
      if (!found) {
        // The project was deleted, and its items with it.
        for (const a of here) this.drop(a.role, a.id);
        continue;
      }
      const { entries, revision } = found;
      for (const a of here) {
        if (entries.some((e) => e.id === a.id && e.revision > (a.left ?? 0))) {
          delete a.left;
          a.tries = 0;
          a.after = 0;
        } else a.left = revision;
      }
    }
  }
  /** Tells Hub about once a minute that a run is alive, but only while it is. */
  private async signs() {
    for (const one of this.live.values()) {
      if (this.d.now() - one.told < reportEvery || one.life <= one.told) continue;
      await this.alive(one);
    }
  }
  private async alive(one: Live) {
    const { run } = one;
    one.told = this.d.now();
    const report: RunReport = {
      run: run.run,
      projectId: run.projectId,
      ...(run.id ? { item: run.id } : {}),
      role: run.role,
      service: run.service,
      state: "running",
    };
    // Only news: a Hub that doesn't take it is no reason to stop anything.
    const who = this.who({ role: run.role });
    return this.hub.report(who, report, this.modelOf(report)).catch(() => undefined);
  }
  /** The model the owner's settings name for a run's program, if they name one (B130). */
  private modelOf({ service }: RunReport) {
    return this.d.settings.services[service as Service]?.model;
  }

  /* ---- Starting ---- */

  private room(service: Service) {
    const { settings, now } = this.d;
    const program = settings.services[service];
    const rest = this.state.rests[service];
    if (rest && rest.until <= now()) delete this.state.rests[service];
    else if (rest) return false;
    // With those of an earlier runner that were seen to run. Two of Codex would spoil its sign-in.
    // One that nobody can say anything about keeps only its own item waiting.
    const runs = this.state.runs.filter((r) => this.live.has(r.run) || this.left.has(r.run));
    const here = runs.filter((r) => r.service === service).length;
    return !!program && runs.length < settings.atOnce && here < program.atOnce;
  }
  private async fill() {
    const { settings, now } = this.d;
    if (!(Object.keys(settings.services) as Service[]).some((s) => this.room(s))) return;
    await this.changes();
    const names = new Set(settings.projects.map((p) => p.id));
    const waits = new Set(
      this.state.again.flatMap((a) => (a.left !== undefined || a.tell ? a.id : [])),
    );
    const { coordinator } = settings.roles;
    const usable = (rows: NextRow[]) =>
      rows.filter((r) => {
        const busy = this.state.runs.some((one) => one.id === r.id);
        return r.ready && names.has(r.projectId) && !busy && !waits.has(r.id);
      });
    const needed = Math.max(settings.atOnce, coordinator?.below ?? 0) + this.state.again.length;
    const lists = await readLists(this.hub, settings, (rows) => usable(rows).length >= needed);
    this.tell("paused", lists.paused ? "Agents are paused in Hub. Nothing new starts." : undefined);
    if (lists.paused) return;
    // A check that is no longer in the list was settled by someone.
    if (lists.checks.length < queueFull)
      for (const a of this.state.again) {
        if (a.role !== "reviewer" || a.owes || a.tell) continue;
        if (lists.checks.some((row) => row.id === a.id && row.review)) continue;
        if (a.run) this.owe({ ...a, run: a.run }, "stopped");
        this.drop(a.role, a.id);
      }
    for (const c of candidates(viewOf(settings, this.state, lists, now())).can) {
      if (this.ending()) return;
      if (this.room(c.service) && (await this.begin(c))) return;
    }
    if (coordinator && !this.ending()) await this.groom(usable(lists.next).length);
  }
  private entry(c: Candidate) {
    return this.state.again.find((a) => a.role === c.role && a.id === c.id);
  }
  /** Starts a run on an item, if it is still ready. True when nothing more is to start now. */
  private async begin(c: Candidate): Promise<boolean> {
    const { d } = this;
    const { settings } = d;
    const project = settings.projects.find((p) => p.id === c.projectId);
    if (!project || !keyPattern.test(c.key)) return false;
    const before = this.entry(c);
    // Making a worktree takes a while, so it isn't made again as long as nothing can be different.
    const same = `${c.role} ${c.id}`;
    const refused = this.refused.get(same);
    if (refused && d.now() < refused.until)
      if ((await d.trees.stand(project, c.key)) === refused.stand) return false;
    this.refused.delete(same);
    // A new session for each run, so a check is never done in a session that worked on the item.
    const run = before?.run ?? randomUUID();
    const who = this.who({ role: c.role, run });
    const ready = async () => {
      const { look, verdict } = await lastLook(this.hub, who, c, before);
      if (verdict === "drop" && before) {
        const { stage } = look ?? {};
        const done =
          c.role === "worker" ? stage === "Review" || stage === "Done" : stage !== "Review";
        if (!done) d.say(`${c.key}: left alone, because it is gone or may be someone else's now.`);
        if (before.run) this.owe({ ...c, run: before.run }, done ? "finished" : "stopped");
        this.drop(c.role, c.id);
        this.save();
      }
      return verdict === "go";
    };
    if (!(await ready())) return false;
    if (this.ending()) return true;
    // Before it's tried, so that nothing that changes meanwhile is missed.
    const stand = await d.trees.stand(project, c.key);
    let cwd: string;
    try {
      cwd = await this.folder(project, c, run);
      this.tell(`folder ${c.key}`, undefined);
    } catch (error) {
      if (!(error instanceof WorktreeError)) throw error;
      // Git was only ended because the runner stops.
      if (this.stopping) return true;
      // Not the item's fault, so it isn't counted. The owner reads why, once.
      this.tell(`folder ${c.key}`, `${c.key}: not started. ${error.message}`);
      // What stays the same mostly hangs on the work or on the owner, but another program can have done it.
      const until = d.now() + (error.stays ? 60 : 5) * minute;
      if (error.made || error.stays) this.refused.set(same, { until, stand });
      else if (before) before.after = until;
      return false;
    }
    // Making the folder may have taken a while.
    if (!(await ready()) || !this.room(c.service)) return false;
    this.drop(c.role, c.id);
    const told = instruction(
      { role: c.role, key: c.key, projectId: c.projectId },
      settings.turn && turnPrefix(settings.turn),
    );
    const one = await this.launch(
      {
        run,
        role: c.role,
        service: c.service,
        projectId: c.projectId,
        id: c.id,
        key: c.key,
        ...(c.role === "reviewer" && c.request ? { request: c.request } : {}),
        tries: before?.tries ?? 0,
        at: d.now(),
        ...(before?.name ? { name: before.name } : {}),
      },
      cwd,
      told,
    );
    if (!one) {
      // An interrupted run may still have its claim, which is released from there.
      if (before) this.keep(before);
      this.save();
      return true;
    }
    const reply = await this.alive(one);
    return !!reply?.paused;
  }
  private async folder(project: ProjectSettings, c: Candidate, run: string) {
    const { trees } = this.d;
    const work = c.role === "worker";
    const path = work ? trees.workPath(c.key) : trees.checkPath(c.key, run);
    const about = { folder: project.folder, base: project.base, key: c.key, id: c.id };
    // Written down first, so that one made just before a crash is known as the runner's, and so is one
    // that is refused and can't be removed at once.
    const note = (at?: string) => {
      if (this.state.worktrees.some((w) => w.path === path)) return;
      this.state.worktrees.push({
        path,
        ...about,
        ...(work ? { kind: "work" } : { kind: "check", at }),
      });
      this.save();
    };
    try {
      if (!work) note((await trees.check(project, c.key, run, note)).at);
      else {
        if (!existsSync(path)) note();
        await trees.work(project, c.key);
      }
      return path;
    } catch (error) {
      // It made none, so whatever is put there later isn't the runner's.
      if (!existsSync(path))
        this.state.worktrees = this.state.worktrees.filter((w) => w.path !== path);
      throw error;
    }
  }
  /**
   * Starts a program, unless the runner is ending. The state says so before and after, so a crash
   * loses track of nothing.
   */
  private async launch(run: RunState, cwd: string, told: string): Promise<Live | undefined> {
    const { settings, system, now, env } = this.d;
    const program = settings.services[run.service];
    if (!program) throw Error("No such service");
    const [command = "", ...first] = program.command;
    const args = programArguments(run.service, program, told, {
      ...settings.hub,
      grantFile: this.who(run).grantFile,
      session: run.run,
    });
    this.state.runs.push(run);
    this.save();
    // The last look at the clock. From here to the start of the program nothing waits.
    if (this.ending()) {
      this.state.runs = this.state.runs.filter((other) => other !== run);
      return undefined;
    }
    const one: Live = { run, life: now(), told: now(), program: { async stop() {}, over: never } };
    const from = now();
    one.program = system.start({
      command,
      args: [...first, ...args],
      cwd,
      env: programEnv(env, settings.allowKeys).env,
      never: workFolders(settings),
      log: logOf(settings.state, run.run),
      onLife: () => {
        one.life = now();
      },
      onLine: (line) => {
        const { limit, trouble } = signalIn(run.service, line, now());
        // The first that says until when is the one to go by.
        if (limit && (!one.limit || (limit.hard && !one.limit.until))) one.limit = limit;
        if (trouble) one.trouble = true;
        if (limit?.hard) this.soon();
      },
    });
    this.live.set(run.run, one);
    const { pid } = one.program;
    const mine: Ran = { pid: pid ?? 0, from, to: now(), seen: new Map() };
    if (run.key) mine.key = run.key;
    if (pid !== undefined) this.ran.push(mine);
    // At once, since the next line may say that it stops.
    this.d.say(
      one.program.why ??
        `${run.key ? `${run.key}: started` : "Started"} ${roleWords[run.role]} (${run.service}).`,
    );
    void one.program.over.then(({ code, failed, at }) => {
      mine.ended = at ?? now();
      run.over = {
        code,
        ...(failed ? { failed } : {}),
        ...(one.trouble ? { trouble: true } : {}),
        ...(one.limit ? { limit: one.limit } : {}),
      };
      this.live.delete(run.run);
      this.soon();
    });
    if (one.program.pid !== undefined) {
      run.pid = one.program.pid;
      this.save();
      await this.noteStart(run);
    }
    this.save();
    pruneLogs(settings.state, new Set(this.live.keys()));
    return one;
  }

  /**
   * Notes when a program was started, to know it again after a crash. The system may not say so at
   * once, so each pass asks again.
   */
  private async noteStart(run: RunState) {
    if (run.pid === undefined || run.began !== undefined) return;
    const began = await this.d.system.startedAt(run.pid);
    // Once it has ended, the number may be another program's.
    if (typeof began !== "number" || !this.live.has(run.run)) return;
    run.began = began;
    this.save();
  }

  /* ---- The coordinator ---- */

  private async revisions(who: Who) {
    const revisions: Record<string, number> = {};
    let waits = false;
    for (const { id } of this.d.settings.projects) {
      const one = await this.hub.waiting(who, id);
      revisions[id] = one.revision;
      waits ||= one.waits;
    }
    return { revisions, waits };
  }
  /** Starts a short coordinator run when little is ready or something waits for it (B123). */
  private async groom(ready: number) {
    const { settings, trees, now } = this.d;
    const { coordinator } = settings.roles;
    const [first] = settings.projects;
    if (!coordinator || !first || !this.room(coordinator.service)) return;
    if (this.state.runs.some((r) => r.role === "coordinator")) return;
    const last = this.state.groomed;
    if (last && now() - last.at < coordinator.everyMinutes * minute) return;
    const found = await this.revisions(this.who({ role: "coordinator", run: this.asks }));
    if (!wantsCoordinator({ ...coordinator, ...found, now: now(), ready, last })) return;
    const run = randomUUID();
    const cwd = await trees.empty(run, coordinator.service === "codex");
    const told = instruction({
      role: "coordinator",
      projectIds: settings.projects.map((p) => p.id),
      below: coordinator.below,
    });
    const { service } = coordinator;
    const one = await this.launch(
      { run, role: "coordinator", service, projectId: first.id, tries: 0, at: now() },
      cwd,
      told,
    );
    if (!one) {
      await trees.leave(run);
      this.save();
      return;
    }
    await this.alive(one);
  }
  /** Remembers how the projects stood after a coordinator run, so the next waits for a change. */
  private async groomed(r: RunState) {
    await this.d.trees.leave(r.run);
    const at = this.d.now();
    this.state.groomed = { at, revisions: this.state.groomed?.revisions ?? {} };
    try {
      const { revisions } = await this.revisions(this.who({ role: "coordinator", run: this.asks }));
      this.state.groomed = { at, revisions };
    } catch {
      // Then the next one may come without a change, which costs one short run.
    }
  }

  /* ---- Cleaning up, and stopping ---- */

  /** Removes the runner's own worktrees that nobody needs and that hold nothing to lose (rule 10). */
  private async tidy() {
    const { now, trees } = this.d;
    if (this.stopping || now() - this.tidied < tidyEvery) return;
    this.tidied = now();
    const { runs, again } = this.state;
    for (const made of [...this.state.worktrees]) {
      if (runs.some((r) => r.id === made.id)) continue;
      const used = again.some((a) =>
        made.kind === "work"
          ? a.role === "worker" && a.id === made.id
          : !!a.run && trees.checkPath(a.key, a.run) === made.path,
      );
      try {
        if (!(await trees.remove(made, used))) continue;
      } catch (error) {
        if (error instanceof WorktreeError) continue;
        throw error;
      }
      this.state.worktrees = this.state.worktrees.filter((w) => w !== made);
    }
  }
  /**
   * Starts nothing more, stops every run and releases its claim. It is the same after Ctrl-C and
   * when the time is up, and only the words differ. What can't be done now is said and stays in
   * the state, and the next start finishes it. Until then a claim runs out by itself.
   */
  stop(why?: Why): Promise<void> {
    // Whatever stops it may find that out in the middle of stopping, such as a full disk.
    if (!this.stopping) this.stopped = this.halt(why).finally(() => this.sayRuns());
    return this.stopped ?? Promise.resolve();
  }
  private async halt(why?: Why) {
    const { say, now, wait } = this.d;
    this.stopping = true;
    this.why = why ?? "owner";
    const ends = this.live.size
      ? "Stopping the runs and releasing their claims."
      : `Stopping.${this.clearing ? " An agent of an earlier runner gets up to 20 seconds to end." : ""}`;
    const lines = [...this.live.values()].flatMap((one) => this.ask(one, "owner"));
    const cause = why === "time" ? "The time is up. " : why === "file" ? `${this.cause} ` : "";
    if (why) say(cause + ends);
    if (why === "file") this.said.set("file", this.cause);
    for (const line of lines) say(line);
    this.save();
    // What goes on may be starting something: it asks `ending` before it does.
    let goes = !!this.passing;
    const passing = this.passing
      ?.catch(() => undefined)
      .then(() => {
        goes = false;
      });
    for (let waited = 0; goes && waited < gitWait; waited += 100) await wait(100);
    if (goes) this.d.trees.stop();
    await passing;
    for (const one of this.live.values()) this.end(one, "owner");
    const waits = ({ forced }: Live) => forced === undefined || now() - forced < lastWait;
    // The clock is looked at after each wait, since the computer may have slept in it.
    for (this.look(); [...this.live.values()].some(waits); this.look()) await wait(100);
    // Only now it is known what still runs of an earlier runner, also when that was being ended.
    await this.takeUp();
    // An interrupted run that wasn't started again may still have its claim.
    for (const a of this.state.again) {
      if (!a.run) continue;
      this.owe({ ...a, run: a.run }, "stopped");
      a.owes = a.run;
      delete a.run;
    }
    this.save();
    this.sayLeft(await this.settleLast());
  }
  /** Settles what has ended. Gives why Hub doesn't take it, if it doesn't. */
  private async settleLast(): Promise<string> {
    // Hub may need a moment, such as right after the computer woke.
    for (let i = 1; ; i++) {
      this.refusal = undefined;
      try {
        await this.settleAll();
        await this.debts();
        break;
      } catch (error) {
        if (!(error instanceof Unreachable || error instanceof NotAllowed)) throw error;
        if (error instanceof NotAllowed) return "Hub refuses what the runner asks";
        if (i >= 3) return "Hub can't be reached";
        await this.d.wait(second);
      }
    }
    this.save();
    if (this.refusal === "later") return "its project can only be read in Hub for now";
    return this.refusal === "paused" ? "agents are paused in Hub" : "Hub refused to release it";
  }
  /** Names what a stop couldn't do. */
  private sayLeft(why: string) {
    const { runs, again } = this.state;
    for (const r of runs) {
      if (r.over) continue;
      this.trouble = true;
      this.sayStays(r);
    }
    const owed = [...runs.filter((r) => r.over), ...again.filter((a) => a.owes)];
    const keys = [...new Set(owed.flatMap(({ key }) => key ?? []))];
    if (!keys.length) return;
    const claims =
      keys.length === 1
        ? "the claim, or it runs out by itself"
        : "the claims, or they run out by themselves";
    this.d.say(
      `${keys.join(", ")} may still be claimed, because ${why}. The next start of the runner releases ${claims}.`,
    );
  }
  /** Names an agent that may go on after the runner: its own, or one of an earlier runner. */
  private sayStays(r: RunState) {
    const pid = this.live.get(r.run)?.program.pid ?? this.left.get(r.run)?.pid;
    const so = r.key && "its claim stays";
    this.d.say(pid === undefined ? unseen(r, so) : unended(r, pid, so));
  }
  /**
   * Says whether anything that the agents started still runs, as its last word. It ends none of it,
   * because a number alone doesn't show for certain whose a program is.
   */
  private async sayRuns() {
    const { say, system, wait } = this.d;
    const own = this.ran.some((one) => !one.earlier);
    if (!this.ran.length || this.saidRuns) return;
    await this.seeing;
    const find = async () => {
      const all = await system.list();
      return all === "unknown" ? all : stillRuns(all, this.ran);
    };
    let found = await find();
    const some = found !== "unknown" && found.ours.length + found.maybe.length > 0;
    // What an agent used, such as Hub's client, may need a moment to end after it.
    if (some && this.grace === patience) {
      await wait(3 * second);
      found = await find();
    }
    if (this.saidRuns) return;
    this.saidRuns = true;
    const { ours, maybe }: Rest = found === "unknown" ? { ours: [], maybe: [] } : found;
    for (const one of ours) {
      this.trouble = true;
      say(
        `${one.key ?? "The coordinator"}: ${named(one)}, which its agent started, is still running. To end it, type: ${endCommand(one.pid, one.leads)}`,
      );
    }
    if (found === "unknown" || this.turned) {
      const why = found === "unknown" ? "the computer didn't answer" : "its clock was set back";
      const what = ours.length ? "anything else" : "anything";
      if (own)
        say(
          `The runner can't tell whether ${what} that its agents started is still running, because ${why}. To make sure, restart the computer.`,
        );
    } else if (maybe.length) {
      const names = maybe.slice(0, mostNamed).map(named).join(", ");
      const more = maybe.length > mostNamed ? ` and ${maybe.length - mostNamed} more` : "";
      say(
        `The runner can't tell whether an agent started these, which are still running: ${names}${more}. They began while one was at work. Look at them ${lookAt} before you end any.`,
      );
    } else if (own && !ours.length && !this.live.size)
      // An agent that couldn't be ended was named above, and what it started goes on with it.
      say("The runner found nothing still running that its agents started.");
  }
  /** Gives programs less time to end, such as when the system gives the runner little. */
  hurry(grace: number) {
    this.grace = Math.min(this.grace, grace);
  }
  /**
   * Ends every program at once. The next start takes the runs up again. It is done when the system
   * has been told, or after a moment. What it couldn't look at by then is named.
   */
  async kill() {
    const { say, system, wait } = this.d;
    this.stopping = true;
    const looked = this.saidRuns;
    this.saidRuns = true;
    const ends = [...this.live.values()].map((one) => one.program.stop(true));
    const unsure = new Set(this.state.runs.filter((r) => !r.over && !this.live.has(r.run)));
    for (const r of unsure) {
      const left = this.left.get(r.run);
      // It was looked at a while ago, and its number may be another program's by now.
      const look = left
        ? this.isLeft(r.run).then((ours) => (ours === true ? left : ours))
        : this.find(r);
      ends.push(
        look.then((found) => {
          if (found === "unknown") return;
          unsure.delete(r);
          if (found) return system.stopTree(found.pid, true);
        }),
      );
    }
    await Promise.race([Promise.allSettled(ends), wait(killWait)]);
    for (const r of unsure) this.sayStays(r);
    if (!looked && this.ran.some((one) => !one.earlier))
      say("The runner didn't look whether anything else that its agents started is still running.");
  }
}
/** How many programs are named that may be an agent's. */
const mostNamed = 20;
const lookAt = process.platform === "win32" ? "in Task Manager" : "with ps";
/** A program's name and number. An agent may have made up the name, so only a plain one is shown. */
const named = ({ name, pid }: { name: string; pid: number }) =>
  `${/^[\w.+-]{1,40}$/.test(name) ? name : "a program"} (${pid})`;
/** What the owner reads about a program that nothing ends, and how they can end it. */
const unended = ({ key }: RunState, pid: number, so?: string) =>
  `${key ?? "The coordinator"}: its agent couldn't be ended and may still be working${so ? `, so ${so}` : ""}. To end it yourself, type: ${endCommand(pid)}`;
/** What the owner reads when nobody can say whether an agent has ended, and what they can do. */
const unseen = ({ key, pid }: RunState, so?: string) =>
  `${key ?? "The coordinator"}: it isn't certain that its last agent has ended${so ? `, so ${so}` : ""}. To make sure, restart the computer.${pid === undefined ? "" : ` Or, if process ${pid} is still that agent, type: ${endCommand(pid)}`}`;
/** Stands in for the end of a program until there is one. */
const never = new Promise<{ code: number | null }>(() => {});

function endWords(r: RunState, ended: Ended, done: boolean, asked: boolean, waits: boolean) {
  const what = roleWords[r.role];
  if (ended === "finished" && waits) return `${what} released the work, which waits for something`;
  if (ended === "finished")
    return asked
      ? `${what} asked you something, and waits for your answer`
      : r.role === "worker"
        ? `${what} finished, and sent the work to review`
        : `${what} finished`;
  if (ended === "limited") return `${what} met the usage limit. The item goes on when it lifts`;
  if (ended === "stopped")
    return r.stopped === "owner" && (done || asked)
      ? `${what} was stopped, after it had ${done || waits ? "done its part" : "asked you something"}`
      : `${what} was stopped`;
  if (ended === "silent") return `${what} gave no sign of life and was stopped`;
  if (r.over?.failed) return `${what} couldn't be started`;
  if (done || asked) return `${what} ended with an error, after it had done its part`;
  return r.over?.code === 0
    ? `${what} ended without finishing the item`
    : `${what} ended with an error`;
}

/** What a dry run prints: what would start now, and why the rest would not. It changes nothing. */
export async function preview(
  d: Pick<Deps, "settings" | "hub" | "now">,
  state: State,
): Promise<string[]> {
  const { settings, now } = d;
  const hub = talk(d.hub);
  const lines: string[] = [];
  let lists: Lists;
  try {
    lists = await readLists(hub, settings, () => false);
    if (lists.paused) return ["Agents are paused in Hub, so nothing would start."];
    const { can, not } = candidates(viewOf(settings, state, lists, now()));
    const refused: Refusal[] = [...not];
    const starts: Candidate[] = [];
    for (const c of can) {
      const refuse = (why: string) => refused.push({ key: c.key, why });
      const program = settings.services[c.service];
      const rest = state.rests[c.service];
      const here = starts.filter((s) => s.service === c.service).length;
      if (rest && rest.why === "limit" && rest.until > now()) {
        refuse(`${c.service} is at its usage limit`);
        continue;
      }
      if (starts.length >= settings.atOnce || here >= (program?.atOnce ?? 0)) {
        refuse("no place is free. It would start after another");
        continue;
      }
      const before = state.again.find((a) => a.role === c.role && a.id === c.id);
      const role = roleOf(settings, c.role);
      const who = { grantFile: role?.grantFile ?? "", session: before?.run ?? randomUUID() };
      const { verdict } = await lastLook(hub, who, c, before);
      if (verdict === "go") starts.push(c);
      else refuse(verdict === "wait" ? "it can't start now" : "it is settled or someone else's");
    }
    const reasons: Record<Candidate["why"], string> = {
      returned: "it was sent back for corrections",
      again: "an earlier run didn't finish it",
      check: "it is finished and waits for a review",
      answered: "you have answered its question",
      assigned: "it is assigned to the runner's agent",
      next: "it is next",
    };
    for (const c of starts)
      lines.push(
        `${c.key}: would start ${roleWords[c.role]} (${c.service}) ${c.role === "worker" ? `on the branch ${branchOf(c.key)}` : "in a folder of its own"}, because ${reasons[c.why]}.`,
      );
    if (!starts.length) lines.push("Nothing would start now.");
    for (const { key, why } of refused) lines.push(`${key}: would not start, because ${why}.`);
    const { coordinator } = settings.roles;
    if (coordinator) {
      const names = new Set(settings.projects.map((p) => p.id));
      const taken = new Set(starts.map((s) => s.id));
      const ready = lists.next.filter(
        (r) => r.ready && names.has(r.projectId) && !taken.has(r.id),
      ).length;
      lines.push(
        `A coordinator (${coordinator.service}) would start when fewer than ${coordinator.below} items are ready or something waits for it. ${ready} more ${ready === 1 ? "is" : "are"} ready now.`,
      );
    }
  } catch (error) {
    if (error instanceof Unreachable)
      return ["Hub can't be reached. Open it, and check the grant files in your settings."];
    if (error instanceof NotAllowed) return [refusals[error.message] ?? refusals.invalid ?? ""];
    throw error;
  }
  return lines;
}
