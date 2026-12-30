/**
 * What still runs of what the agents started, for the runner's last lines (B219, PH-120). Pure: it
 * gets the system's list of programs and which agents ran when. It ends nothing.
 *
 * Windows keeps the number of the program that started another one. That number stays after the first
 * one has ended, and may be another program's by then, so the times have to fit too. Linux says in
 * which session a program is, and each agent has one of its own. When neither shows where a program
 * comes from, only its time is left: it began while an agent worked, and what started it has ended.
 */
export type Listed = {
  pid: number;
  /** The program that started it. */
  parent: number;
  /** When it began, by the computer's clock. */
  began: number;
  name: string;
  /** The first program of its session, where the system has those. */
  session?: number;
  /** It leads a group of its own, where the system has those. */
  leads?: boolean;
  /** It's another user's, or the system's own. */
  others?: boolean;
};
export type Ran = {
  key?: string;
  pid: number;
  /** Right before and right after it was started. */
  from: number;
  to: number;
  /** When it was seen to have ended. */
  ended?: number;
  /** What it was seen to have started: numbers, and when each began. */
  seen: Map<number, number>;
  /** An earlier runner's. Nobody saw when that ended, so nothing about it is certain. */
  earlier?: boolean;
};
export type Rest = { ours: (Listed & { key?: string })[]; maybe: Listed[] };

/** Linux gives whole seconds, worked out from when the computer was started. */
const slack = process.platform === "win32" ? 100 : 2000;
/** What Windows starts beside a program that writes in a window or in none. It goes by its name alone. */
const isHost = ({ name }: Listed) => /^(?:conhost|openconsole)(?:\.exe)?$/i.test(name);

function tree(all: readonly Listed[]) {
  const by = new Map(all.map((one) => [one.pid, one]));
  /** The program that started it, if that one still runs. */
  const parentOf = (one: Listed) => {
    const above = by.get(one.parent);
    // One that began later only has its number. The first program of a system takes in what is left.
    if (!above || above === one || above.began > one.began + slack) return undefined;
    return above.pid === 1 || /^(?:systemd|init|tini|Relay\()/.test(above.name) ? undefined : above;
  };
  /** Whether `is` says yes to it, or to anything above it. */
  const under = (one: Listed | undefined, is: (one: Listed) => boolean) => {
    const been = new Set<Listed>();
    for (let at = one; at && !been.has(at); at = parentOf(at)) {
      if (is(at)) return true;
      been.add(at);
    }
    return false;
  };
  return { parentOf, under };
}
const isAgent = (one: Listed, { pid, from, to }: Ran) =>
  one.pid === pid && one.began >= from - slack && one.began <= to + slack;

/** Notes what an agent has started by now, while it still runs. */
export function noteStarted(all: readonly Listed[], ran: Ran) {
  const { parentOf, under } = tree(all);
  for (const one of all)
    if (under(parentOf(one), (at) => isAgent(at, ran))) ran.seen.set(one.pid, one.began);
}

/**
 * `ours` were started by an agent for certain. `maybe` began while one worked, and nothing shows for
 * certain who started them. Of a program and what it started, only the first is in there. An agent that
 * still runs isn't, and nor is what it started, since the runner names that one itself.
 */
export function stillRuns(all: readonly Listed[], ran: readonly Ran[]): Rest {
  const { parentOf, under } = tree(all);
  const agents = new Set(all.filter((one) => ran.some((run) => isAgent(one, run))));
  /** Whether it began in the time of an agent. */
  const during = (one: Listed, { from, ended = Number.POSITIVE_INFINITY }: Ran) =>
    one.began >= from - slack && one.began <= ended + slack;
  const from = new Map<Listed, { run: Ran; sure: boolean }>();
  for (const one of all)
    for (const run of ran) {
      if (agents.has(one)) break;
      const seen = run.seen.get(one.pid);
      const same = seen !== undefined && Math.abs(seen - one.began) <= slack;
      // A number isn't given away while a session has it.
      const inside =
        one.session === run.pid && one.pid !== run.pid && one.began >= run.from - slack;
      const started = !parentOf(one) && one.parent === run.pid && during(one, run);
      if (!same && !inside && !started) continue;
      from.set(one, { run, sure: !run.earlier });
      break;
    }
  const ours: Rest["ours"] = [];
  const maybe: Listed[] = [];
  /** Any program can have that name. So it's left out only beside the one that started it. */
  const isBeside = (one: Listed) => isHost(one) && !!parentOf(one);
  for (const one of all) {
    if (isBeside(one) || under(one, (at) => agents.has(at))) continue;
    if (under(parentOf(one), (at) => from.has(at) && !isBeside(at))) continue;
    const its = from.get(one);
    if (its?.sure) ours.push({ ...one, ...(its.run.key ? { key: its.run.key } : {}) });
    else if (its) maybe.push(one);
    else if (!parentOf(one) && !one.others && ran.some((run) => !run.earlier && during(one, run)))
      maybe.push(one);
  }
  return { ours, maybe };
}
