import { z } from "zod";
import { reached } from "../../packages/contracts/sync";
import type { ComputerKey } from "../../packages/platform/signing";
import { signedHeaders } from "../../packages/platform/signing";

/*
 * A signed request to the server that this computer joined (B103, B106, ADR 0095, 0099), and whether
 * it can have got there. A change that never left was never made. One that got no answer may have
 * been, so nobody is told that it wasn't, and it's asked again.
 */
export type Joined = {
  address: string;
  /** What this computer is called on the server. */
  name: string;
  me: ComputerKey;
};
export type Call = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: string | Uint8Array | undefined;
  /** How large the answer may be. */
  most?: number;
};
export type Answer = {
  status: number;
  bytes: Buffer;
  /** It was sent before as well, and the server may have got that one. */
  before?: true;
};
/** The server gave no answer. */
export class NoAnswer extends Error {
  constructor(
    /** Whether it can have got the request all the same. */
    readonly arrived: boolean,
    cause?: unknown,
  ) {
    super("The server gave no answer", { cause });
  }
}
/** The key of this computer signs nothing. */
export class BadKey extends Error {}
/** More came than Hub reads of an answer. */
export class TooLarge extends Error {}

export type Line = {
  request: typeof fetch;
  now(): number;
  /** How long the server has for an answer, in milliseconds. */
  patience: number;
  /** Lets go of what is out. */
  signal?: AbortSignal | undefined;
};
export const patience = 15_000;
const usual = 1_000_000;

/** What happens before anything of a request has left this computer. */
const early = new Set([
  ...["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN"],
  ...["UND_ERR_CONNECT_TIMEOUT", "CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT"],
  ...[
    "SELF_SIGNED_CERT_IN_CHAIN",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "ERR_TLS_CERT_ALTNAME_INVALID",
  ],
]);
function isEarly(error: unknown, deep = 0): boolean {
  if (!(error instanceof Error) || deep > 5) return false;
  const { code } = error as { code?: unknown };
  if (typeof code === "string" && early.has(code)) return true;
  // A name with several addresses fails with one error for each.
  if (error instanceof AggregateError && error.errors.length)
    return error.errors.every((one) => isEarly(one, deep + 1));
  return isEarly(error.cause, deep + 1);
}
/** That nobody waits any longer, and not that the connection is gone. */
const isOver = (error: unknown) =>
  error instanceof Error && /^(?:Timeout|Abort)Error$/.test(error.name);

async function bytesOf(reply: Response, most: number): Promise<Buffer> {
  const reader = reply.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done || !value) return Buffer.concat(parts);
    size += value.length;
    if (size > most) {
      await reader?.cancel();
      throw new TooLarge("The answer is too large");
    }
    parts.push(value);
  }
}

/**
 * Sends it and gives what came back. A connection kept from before is dead once the server has
 * started anew, and only sending on it shows that, so it's sent twice before it counts as without
 * an answer. Whatever is sent here has to count once however often it's sent.
 */
export async function call(
  { address, me }: Pick<Joined, "address" | "me">,
  { method, path, body, most = usual }: Call,
  { request, now, patience, signal }: Line,
): Promise<Answer> {
  const bytes = typeof body === "string" ? Buffer.from(body) : (body ?? new Uint8Array());
  const signed = () => {
    try {
      return signedHeaders(me, { method, address, path }, bytes, now());
    } catch (cause) {
      throw new BadKey("The key of this computer can't be used", { cause });
    }
  };
  const once = async (): Promise<Answer> => {
    const headers = signed();
    const late = AbortSignal.timeout(patience);
    const reply = await request(address + path, {
      ...{ method, headers, ...(body === undefined ? {} : { body: body as BodyInit }) },
      // It stays with the one address that was joined.
      ...{ redirect: "error", signal: signal ? AbortSignal.any([late, signal]) : late },
    });
    return { status: reply.status, bytes: await bytesOf(reply, most) };
  };
  // Hub is closing, so nothing goes out any more.
  if (signal?.aborted) throw new NoAnswer(false, signal.reason);
  let arrived = false;
  for (let again = false; ; again = true)
    try {
      const answer = await once();
      return arrived ? { ...answer, before: true } : answer;
    } catch (error) {
      if (error instanceof TooLarge || error instanceof BadKey) throw error;
      arrived ||= !isEarly(error);
      if (again || isOver(error) || signal?.aborted) throw new NoAnswer(arrived, error);
    }
}

/** What the server says when it doesn't do something. */
export const refusing = z.object({
  ok: z.literal(false),
  reason: z.string().max(100),
  why: z.string().max(4_000).optional(),
  /** By the server's clock, where that is why. */
  now: z.number().optional(),
  /** When it goes on, where today's limit is why. */
  until: z.number().optional(),
  /** How far the project is there, or the copy of it that this was a part of. */
  at: z
    .object({ ...reached.shape, whole: z.boolean().optional() })
    .optional()
    .catch(undefined),
});
export type Refusing = z.infer<typeof refusing>;
/** What came back isn't from Hub's server, or not in a way that this Hub knows. */
export class Strange extends Error {
  readonly status: number;
  /** Whether the server may have got it. Cloudflare turns one away with a 429 before it begins. */
  readonly arrived: boolean;
  constructor({ status, before }: Pick<Answer, "status" | "before">) {
    super(`The server's answer can't be read (${status})`);
    this.status = status;
    this.arrived = !!before || status !== 429;
  }
}
/** The answer, which has to be of that kind, or why the server didn't do it. */
export function readAnswer<T extends { ok: true }>(
  { bytes, ...answer }: Answer,
  kind: z.ZodType<T>,
  refusal: z.ZodType<Refusing> = refusing,
): T | Refusing {
  let said: unknown;
  try {
    said = JSON.parse(bytes.toString());
  } catch {
    throw new Strange(answer);
  }
  const no = refusal.safeParse(said);
  if (no.success) return no.data;
  const { success, data } = kind.safeParse(said);
  if (!success) throw new Strange(answer);
  return data;
}
