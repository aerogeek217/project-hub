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
const yearOf = (at: Moment, timeZone?: string) =>
  new Date(at).toLocaleDateString("en-US", { year: "numeric", timeZone });
const dated = (at: Moment, { now = Date.now(), timeZone }: In): Intl.DateTimeFormatOptions => ({
  month: "long",
  day: "numeric",
  timeZone,
  ...(yearOf(at, timeZone) === yearOf(now, timeZone) ? {} : { year: "numeric" }),
});
const timed = { hour: "numeric", minute: "2-digit" } as const;
/** "December 21 at 8:51 AM". */
export const moment = (at: Moment, o: In = {}) =>
  new Date(at).toLocaleString(undefined, { ...dated(at, o), ...timed });
/** "December 21". */
export const dayOf = (at: Moment, o: In = {}) =>
  new Date(at).toLocaleDateString(undefined, dated(at, o));
/** "8:51 AM". */
export const timeOf = (at: Moment, { timeZone }: Pick<In, "timeZone"> = {}) =>
  new Date(at).toLocaleTimeString(undefined, { ...timed, timeZone });
/** "8:51 AM" for a moment today, and with its day for any other. */
export const lately = (at: Moment, o: In = {}) =>
  dayOf(at, o) === dayOf(o.now ?? Date.now(), o) ? timeOf(at, o) : moment(at, o);
