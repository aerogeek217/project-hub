/*
 * How much the server takes, each in one place. Cloudflare's own limits are the reason for most of
 * them: 2 MB for a row, 128 MB of memory for a project, and 100,000 requests a day on the free plan
 * (docs/b101-trial-2026-12-26.md).
 */
export const limits = {
  /** Bytes of a call by an agent, or of a change from a computer. The largest text Hub takes is far smaller. */
  call: 256_000,
  /** How deep a call or a change is nested. What Hub sends has less than ten levels. */
  deep: 40,
  /** Bytes of one part of a project's first copy, packed, and what it may be once it's unpacked. */
  part: 4_000_000,
  unpacked: 12_000_000,
  /** Bytes of what a computer says of a new key, with all its projects. */
  key: 20_000,
  /** Bytes of the owner's lists and defaults. */
  settings: 256_000,
  /** Bytes of one entry of a history, as text. */
  entry: 1_000_000,
  /** Calls with one key, in a minute and in a day. */
  minute: 120,
  day: 20_000,
} as const;
/** Whether something is nested deeper than that. A host can't pass on what is some thousand levels deep. */
export const nested = (value: unknown, most: number): boolean =>
  value !== null &&
  typeof value === "object" &&
  (most === 0 || Object.values(value).some((one) => nested(one, most - 1)));
/** How full a row gets: so many entries, or this many bytes, whichever comes first. */
export const rows = {
  history: { entries: 64, bytes: 250_000 },
  state: { entries: 256, bytes: 250_000 },
} as const;
/** Of so many entries, the newest, the notes stay in memory. Older ones are read when a rule asks. */
export const recent = 1000;
