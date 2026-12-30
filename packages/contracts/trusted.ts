import { z } from "zod";
import { computerCode, computerKey, computerName, moment } from "./computers";

/*
 * Whom this computer trusts, as the Sync page in Settings shows it (B106, S07, S08, ADR 0098).
 *
 * The server says who has joined. Who counts as the owner's is something else: only what computers
 * signed, beginning with this one, so the desktop works that out. The window shows it and asks. It
 * comes in `ServerStanding` as `trust`, and until the desktop gives it the page is as it was.
 */
export const counting = z.enum([
  /** This computer. */
  "here",
  /** What is done on it counts here as done by the owner. */
  "counts",
  /** Only the server says that it's one of the owner's, so nothing of it counts. */
  "unknown",
  /** One that counts removed it. What it did before that goes on counting. */
  "removed",
  /**
   * It and another one removed each other, or it was removed by one that counts here only because
   * of it. Nobody can tell here which of them is still the owner's, so nothing new from either
   * counts, until the owner confirms one of them here or removes the other one.
   */
  "disputed",
]);
export type Counting = z.infer<typeof counting>;

const keys = computerKey.array().max(500);
export const trustedComputer = z.strictObject({
  key: computerKey,
  name: computerName,
  /** What it shows as its own code, and what the owner enters on another one to confirm it. */
  code: computerCode,
  counts: counting,
  /** Those that count here and confirmed it. This computer is the first, where it did. */
  confirmedBy: keys,
  /**
   * Those that count here, or are disputed, and removed it. Where there is none, the ones that
   * counted here only because of it and removed it. Those are `unknown` themselves.
   */
  removedBy: keys,
  /** When it was removed, as the one that did says. */
  removedAt: moment.optional(),
  /** When it last said how far it is, by its own clock. It says so at least once a day while it runs. */
  heard: moment.optional(),
  /** Whether it has confirmed this one. While it hasn't, it takes nothing that was done here. */
  confirmedThis: z.boolean(),
  /** It takes what was done here although it hasn't: another one that counts there has. */
  throughOther: z.literal(true).optional(),
  /**
   * One that isn't confirmed here, and that Hub goes on asking about: a computer said that it's the
   * owner's, or the server lists it, and nobody signed that it's out. That it left the server by
   * itself doesn't end that, so it can be removed all the same.
   */
  unsettled: z.literal(true).optional(),
  /**
   * Whom the owner has to decide about when they remove this one: those that count only because this
   * one confirmed them, and those that only this one removed. Neither stays unless the owner says so.
   */
  leaves: z.strictObject({ key: computerKey, was: z.enum(["confirmed", "removed"]) }).array(),
});
export type TrustedComputer = z.infer<typeof trustedComputer>;
export const trusted = z.strictObject({
  /** The code of this computer, which the owner enters on the others. */
  code: computerCode,
  /**
   * Others have joined, and none of them counts here yet. Until the owner has confirmed one, nothing
   * that was done on another computer comes in.
   */
  alone: z.boolean(),
  /** Every computer that anyone who counts speaks of or that the server names, this one as well. */
  computers: trustedComputer.array().max(500),
  /** Those that were removed elsewhere since the owner last looked here. */
  gone: keys,
});
export type TrustView = z.infer<typeof trusted>;

/** How this computer itself was removed. */
export const removal = z.strictObject({
  /** The one that removed it, where this one knows. */
  by: computerName.optional(),
  /** When this one heard of it. */
  at: moment,
  /** Whether a computer that counts signed that. Otherwise it's only what the server says. */
  signed: z.boolean(),
  /** Whether the owner has put the notice away. */
  read: z.boolean(),
});
export type Removal = z.infer<typeof removal>;

/** What the window asks for beside the rest of `serverRequest`. */
export const trustRequests = [
  /** The owner entered the code that another computer shows, so that this one trusts it. */
  z.strictObject({ type: z.literal("confirm"), code: z.string().max(60) }),
  /** The owner has read that this computer was removed. */
  z.strictObject({ type: z.literal("read") }),
] as const;
