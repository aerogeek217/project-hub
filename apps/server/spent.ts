/*
 * Whether the host has nothing left for today (B102, S09). On Cloudflare's free plan writing, reading
 * or running stops for the rest of a day, in UTC. What it says then isn't in its docs, so its words
 * are only one of two signs.
 */
const says = /free tier|exceeded (?:its |the )?(?:allowed|daily|maximum)|daily .{0,40}limit/i;
/** A store that is full can't be written to either, today or tomorrow. */
const isFull = /SQLITE_FULL|disk is full|storage limit/i;
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `writes` writes one small row and `reads` reads one, in a store that is always there. */
export async function isSpent(
  error: unknown,
  { writes, reads }: { writes(): unknown; reads(): unknown },
): Promise<boolean> {
  if (says.test(said(error))) return true;
  // Twice, because one of them can also fail as a connection breaks.
  for (const last of [false, true]) {
    try {
      await writes();
      return false;
    } catch (other) {
      if (says.test(said(other))) return true;
      if (isFull.test(said(other))) return false;
    }
    try {
      // A host that is broken does neither.
      if (!last) await reads();
    } catch {
      return false;
    }
  }
  return true;
}
/** When the next day of the host begins. */
export const nextDay = (now: number) => new Date(now).setUTCHours(24, 0, 0, 0);
