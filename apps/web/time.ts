/** How long ago, in short words: "10 min", "3 h", "4 days". */
export function age(from: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - from) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}
const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** How long something has lasted, for a sentence: "80 minutes", "3 hours", "4 days". */
export function lasted(from: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - from) / 60_000));
  if (minutes < 1) return "less than a minute";
  if (minutes < 120) return counted(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? counted(hours, "hour") : counted(Math.floor(hours / 24), "day");
}
/** An age in a sentence: "10 min ago", or "just now" as it is. */
export const ago = (when: string) => (!when || when === "just now" ? when : `${when} ago`);
/** The same from two moments: "10 min ago". */
export const agoFrom = (from: number, now: number) => ago(age(from, now));
/** A day in short words: "Dec 21, 2026". */
export const dayOf = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
/** The day something was last touched: "Today", "3 days ago", "Dec 21, 2026". */
export function touchedLabel(at: string | null, now: Date) {
  if (!at) return "—";
  const then = new Date(at);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return dayOf(then.getTime());
}
