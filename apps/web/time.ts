/** How long ago, in short words: "10 min", "3 h", "4 days". */
export function age(from: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - from) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}
/** An age in a sentence: "10 min ago", or "just now" as it is. */
export const ago = (when: string) => (!when || when === "just now" ? when : `${when} ago`);
/** A moment as the owner's computer writes it: "December 21 at 8:51 AM", with the year when it's another. */
export function moment(at: string) {
  const then = new Date(at);
  return (then.getFullYear() === new Date().getFullYear() ? near : far).format(then);
}
const inYear = { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" } as const;
/** Kept, since making one takes longer than all the rest of a row. */
const near = new Intl.DateTimeFormat(undefined, inYear);
const far = new Intl.DateTimeFormat(undefined, { ...inYear, year: "numeric" });
/** The same from two moments: "10 min ago". */
export const agoFrom = (from: number, now: number) => ago(age(from, now));
