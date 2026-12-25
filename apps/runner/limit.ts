/**
 * How long the runner may run (B165). Every start says so, and nothing of it is kept: no default,
 * no setting, and nothing in the state. A limit is the moment it ends, and no limit is Infinity.
 */
const minute = 60_000;
const day = 24 * 60 * minute;
/** Longer is most likely a slip, such as a wrong year. */
const most = 30 * day;

/** What the owner wrote can't be used. Its message is one sentence for them. */
export class LimitError extends Error {}
/** One example of each form, printed after every refusal. */
export const limitExamples = `Every start needs one of these:
  --for 3h        It stops after 3 hours. 45m and 1h30m work too.
  --until 23:30   It stops the next time the clock says 23:30.
  --no-limit      It goes on until you press Ctrl-C.
`;

export type LimitWords = { for?: string[]; until?: string[]; "no-limit"?: boolean };
/**
 * Puts what follows a limit into one word with it, such as in `--for 3 h`, `--for -3h` and
 * `--until 2026-12-26 07:00`, and gives a missing value as an empty one. The runner takes no other
 * words, so they can't mean anything else. Otherwise the parser answers with its own words about
 * dashes and arguments, before anything here can say what is wrong.
 */
export function joinLimits(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i] ?? "";
    const [, flag, first] = /^(--for|--until|--no-limit)(?:=(.*))?$/s.exec(word) ?? [];
    if (!flag) {
      out.push(word);
      continue;
    }
    const values = first === undefined ? [] : [first];
    const more = () => {
      const next = argv[i + 1];
      return next !== undefined && !next.startsWith(values.length ? "-" : "--");
    };
    while (more()) values.push(argv[++i] ?? "");
    if (flag !== "--no-limit") out.push(`${flag}=${values.join(" ")}`);
    else if (!values.length) out.push(flag);
    else
      throw new LimitError(
        `--no-limit takes nothing after it, and here it has ${shown(values.join(" "))}.`,
      );
  }
  return out;
}

/** The moment the owner's words mean, or nothing when they gave none. Throws what is wrong. */
export function readLimit(given: LimitWords, now: number): number | undefined {
  const lengths = given.for ?? [];
  const moments = given.until ?? [];
  const said = lengths.length + moments.length + (given["no-limit"] ? 1 : 0);
  if (!said) return undefined;
  if (said > 1)
    throw new LimitError("Give only one of --for, --until and --no-limit, and only once.");
  if (given["no-limit"]) return Number.POSITIVE_INFINITY;
  const [length] = lengths;
  const [flag, text = "", end] =
    length === undefined
      ? (["--until", moments[0], untilMoment(moments[0] ?? "", now)] as const)
      : (["--for", length, now + lengthOf(length)] as const);
  if (end - now > most)
    throw new LimitError(
      `${flag} ${shown(text)} is more than 30 days, so say --no-limit if you mean that.`,
    );
  return end;
}
/** What the owner typed, short enough for one line. */
const shown = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

function lengthOf(text: string): number {
  if (!text.trim())
    throw new LimitError("--for needs a length of time after it, such as --for 3h.");
  const word = text.replaceAll(" ", "");
  if (/^\d+$/.test(word))
    throw new LimitError(`--for ${shown(text)} doesn't say if that is hours (h) or minutes (m).`);
  const [, hours, minutes] = /^(?:(\d+)h)?(?:(\d+)m)?$/i.exec(word) ?? [];
  if (hours === undefined && minutes === undefined)
    throw new LimitError(`--for ${shown(text)} isn't a length of time like 3h, 45m or 1h30m.`);
  const length = (Number(hours ?? 0) * 60 + Number(minutes ?? 0)) * minute;
  if (!length) throw new LimitError(`--for ${shown(text)} is no time at all.`);
  return length;
}

const minuteOfDay = (at: number) => {
  const time = new Date(at);
  return time.getHours() * 60 + time.getMinutes();
};
/**
 * The first moment after `from` at which this computer's clock says that time, or jumps over it.
 * It walks from minute to minute, because on the nights the clocks change a time can come twice
 * or not at all. The one that comes first counts, so the runner never runs longer than was meant.
 */
function nextTime(from: number, wanted: number): number {
  const first = Math.floor(from / minute) * minute;
  let before = minuteOfDay(first);
  for (let at = first + minute; at <= first + 3 * day; at += minute) {
    const now = minuteOfDay(at);
    const step = (now - before + 1440) % 1440;
    const away = (wanted - before + 1440) % 1440;
    // More than half a day on is an hour back. That passes over nothing, but may land on it.
    if (step > 720 ? now === wanted : away > 0 && away <= step) return at;
    before = now;
  }
  throw Error("No such time");
}
function untilMoment(text: string, now: number): number {
  if (!text.trim()) throw new LimitError("--until needs a time after it, such as --until 23:30.");
  const wrong = () =>
    new LimitError(`--until ${shown(text)} isn't a time like 23:30 or 2026-12-26 07:00.`);
  const found = /^(?:(\d{4})-(\d\d)-(\d\d)[ T])?(\d\d?):(\d\d)$/.exec(text.trim());
  if (!found) throw wrong();
  const [, year, month, date, hours, minutes] = found;
  if (Number(hours) > 23 || Number(minutes) > 59) throw wrong();
  const wanted = Number(hours) * 60 + Number(minutes);
  if (!year) return nextTime(now, wanted);
  const [y, m, d] = [Number(year), Number(month) - 1, Number(date)];
  const start = new Date(y, m, d);
  // A date that isn't there, such as 30 February, turns into another one.
  if (start.getFullYear() !== y || start.getMonth() !== m || start.getDate() !== d) throw wrong();
  const at = nextTime(Math.max(start.getTime() - 1, now), wanted);
  if (new Date(at).toDateString() !== start.toDateString())
    throw new LimitError(`--until ${shown(text)} is over already.`);
  return at;
}

/** A moment as the owner writes one, with its date when that isn't today. */
export function clockTime(at: number, now: number): string {
  const [then, today] = [new Date(at), new Date(now)];
  const time = then.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (then.toDateString() === today.toDateString()) return time;
  const date = { weekday: "long", day: "numeric", month: "long" } as const;
  return `${time} on ${then.toLocaleDateString("en-GB", date)}`;
}
/** A length of time in words, to the minute. */
function lengthWords(ms: number): string {
  const all = Math.round(ms / minute);
  const parts = (
    [
      [Math.floor(all / 1440), "day"],
      [Math.floor(all / 60) % 24, "hour"],
      [all % 60, "minute"],
    ] as const
  ).flatMap(([n, unit]) => (n ? `${n} ${unit}${n === 1 ? "" : "s"}` : []));
  const last = parts.pop();
  if (!last) return "less than a minute";
  return parts.length ? `${parts.join(", ")} and ${last}` : last;
}
/** What the runner says at the start about when it stops, or in a dry run would. */
export const limitLine = (end: number, now: number, dry = false) =>
  end === Number.POSITIVE_INFINITY
    ? `The runner ${dry ? "would go" : "goes"} on until you stop it with Ctrl-C.`
    : `The runner ${dry ? "would stop" : "stops"} at ${clockTime(end, now)}, in ${lengthWords(end - now)}.`;

/** Two clocks never run quite alike. Setting one back by less than this in all is taken for that. */
const slack = minute;
/**
 * Says whether the time is up, by the computer's clock, because a timer may stand still while the
 * computer sleeps. A second clock that nobody can set, and which may stand still too, shows when
 * the first was set back: then the end moves back with it, so that this gives the runner no more
 * time. Set forward, or after sleep, the end just comes sooner. Once up, it stays up.
 */
export function timeKeeper(
  end: number,
  now: () => number,
  steady: () => number,
  moved: (end: number) => void = () => undefined,
): () => boolean {
  let ends = end;
  let ahead = now() - steady();
  let up = false;
  return () => {
    const at = now();
    const gap = at - steady();
    if (gap > ahead) ahead = gap;
    else if (ahead - gap > slack) {
      ends -= ahead - gap;
      ahead = gap;
      if (!up && at < ends && Number.isFinite(ends)) moved(ends);
    }
    up ||= at >= ends;
    return up;
  };
}
