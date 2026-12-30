/**
 * Dates and times as the owner reads them: "December 21 at 8:51 AM", in the way of the computer's
 * own language, never with seconds, and with the year only when it isn't this one. A work session
 * has a time zone of its own, which its page passes.
 */
export type Moment = string | number;
type In = { now?: Moment; timeZone?: string };
/** The zone itself, or UTC when this computer doesn't know it, so what is said of it is true. */
export function zoneOf(timeZone: string) {
  try {
    new Date(0).toLocaleDateString("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}
/** A time zone as a person says it: "New York time" for America/New_York. */
export const zoneName = (timeZone: string) =>
  timeZone.includes("/")
    ? `${timeZone.slice(timeZone.lastIndexOf("/") + 1).replaceAll("_", " ")} time`
    : timeZone;
type Shape = Intl.DateTimeFormatOptions;
/** Kept by what they show: making one takes longer than all the rest of a row that has a date. */
const formats = new Map<string, Intl.DateTimeFormat>();
/**
 * What `toLocaleString` gives. A format keeps the time zone it was made in, and a laptop goes to
 * another one while Hub is open, so without a zone the computer's own is counted in here.
 */
function written(at: Moment, { timeZone, ...shape }: Shape, locale?: string) {
  const then = new Date(at);
  if (Number.isNaN(then.getTime())) return String(then);
  const here = timeZone ? 0 : then.getTimezoneOffset() * 60_000;
  const as = { ...shape, timeZone: timeZone ?? "UTC" };
  const of = JSON.stringify([locale, as]);
  const format = formats.get(of) ?? new Intl.DateTimeFormat(locale, as);
  formats.set(of, format);
  return format.format(then.getTime() - here);
}
const yearOf = (at: Moment, timeZone?: string) =>
  written(at, { year: "numeric", timeZone }, "en-US");
const dated = (at: Moment, { now = Date.now(), timeZone }: In): Shape => ({
  month: "long",
  day: "numeric",
  timeZone,
  ...(yearOf(at, timeZone) === yearOf(now, timeZone) ? {} : { year: "numeric" }),
});
const timed = { hour: "numeric", minute: "2-digit" } as const;
/** "December 21 at 8:51 AM". */
export const moment = (at: Moment, o: In = {}) => written(at, { ...dated(at, o), ...timed });
/** "December 21". */
export const dayOf = (at: Moment, o: In = {}) => written(at, dated(at, o));
/** "December 21, 2026", with its year always, for what can be a year away. */
export const fullDay = (at: Moment) =>
  written(at, { month: "long", day: "numeric", year: "numeric" });
/** The day as a chat has it between messages: "Today", "Yesterday" or "December 21". */
export function daySaid(at: Moment, now: Moment = Date.now()) {
  const before = new Date(now);
  before.setDate(before.getDate() - 1);
  const day = dayOf(at, { now });
  if (day === dayOf(now, { now })) return "Today";
  return day === dayOf(before.getTime(), { now }) ? "Yesterday" : day;
}
/** "8:51 AM". */
export const timeOf = (at: Moment, { timeZone }: Pick<In, "timeZone"> = {}) =>
  written(at, { ...timed, timeZone });
/** "8:51 AM" for a moment today, and with its day for any other. */
export const lately = (at: Moment, o: In = {}) =>
  dayOf(at, o) === dayOf(o.now ?? Date.now(), o) ? timeOf(at, o) : moment(at, o);
/** The same in a sentence: "at 8:51 AM" today, and "on December 21 at 8:51 AM" for any other day. */
export const atTime = (at: Moment, o: In = {}) =>
  `${dayOf(at, o) === dayOf(o.now ?? Date.now(), o) ? "at" : "on"} ${lately(at, o)}`;
/** How long ago, in words that go into a sentence. */
export function agoWords(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "a day ago" : `${days} days ago`;
}
