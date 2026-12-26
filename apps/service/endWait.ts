import { randomUUID } from "node:crypto";
import {
  commandClient,
  sincePattern,
  type WaitOutcome,
  waitEnds,
  waitOutcomes,
} from "../../packages/contracts/news";
import { callOwner, unreached } from "../../packages/platform/channel";
import {
  accessGone,
  clock,
  type Ending,
  type Env,
  given,
  grantOf,
  noAccess,
  type World,
  whose,
} from "./wait";

/*
 * The command that says that what an issue waits for is over (B186, ADR 0089), for a program that
 * knows it, such as a queue for test runs. It calls the tool `endWait` with the access it is given,
 * so Hub checks and refuses the same. It never prints or logs the grant.
 */

const second = 1000;
/** When it asks again while Hub doesn't take it, which can be a restart, and how long one answer may take. */
export const pace = { again: [5, 10, 15, 30, 60].map((s) => s * second), answer: 30 * second };

export type EndOptions = {
  grantFile?: string;
  project?: string;
  session?: string;
  issue: string;
  note: string;
  outcome?: WaitOutcome;
  since?: string;
};
const flags = ["grant-file", "project", "session", "issue", "since", "outcome", "note"];
const usage = `Use it like this: end-wait --project ID --issue KEY --note TEXT [--since TIME] [--outcome ${waitOutcomes.join("|")}] [--grant-file FILE] [--session NAME]`;
const issuePattern =
  /^(?:[A-Za-z][A-Za-z0-9]{1,5}-[1-9][0-9]{0,5}|[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})$/;

/** What the command line says, or what is wrong with it. */
export function endOptionsFrom(args: readonly string[], env: Env): EndOptions | string {
  const said = given(args, flags, usage, "note");
  if (typeof said === "string") return said;
  const [issue, note, since] = [said.get("issue"), said.get("note"), said.get("since")];
  if (issue === undefined || !issuePattern.test(issue))
    return "--issue takes the key of the issue, such as PS-12, or its ID.";
  if (!note?.trim()) return "--note takes a few words on how it came out.";
  if (since !== undefined && !sincePattern.test(since))
    return "--since takes the time that release gave as since, such as 2026-12-26T14:05:09.120Z.";
  const outcome = waitOutcomes.find((one) => one === said.get("outcome"));
  if (said.has("outcome") && !outcome) return `--outcome takes ${waitOutcomes.join(" or ")}.`;
  return {
    ...{ issue, note },
    ...whose(said, env),
    ...(outcome ? { outcome } : {}),
    ...(since ? { since } : {}),
  };
}

type Reply = { ok: boolean } & Partial<
  Record<"reason" | "why" | "cause" | "key" | "says" | "requestId", string> & { outdated: boolean }
>;
const isReply = (x: unknown): x is Reply => !!x && typeof x === "object" && "ok" in x;
const settled: readonly (string | undefined)[] = waitEnds;
/**
 * Whether Hub didn't get as far as an answer: it's closed, or it is just closing or starting. What
 * `endWait` itself refuses names the request.
 */
const silent = (reply: unknown) =>
  !isReply(reply) || (!reply.ok && reply.reason === unreached.reason && !reply.requestId);
/** What another try can change: that, something wrong in Hub, or a pause for all agents. */
const passes = (reply: unknown) =>
  silent(reply) || (isReply(reply) && !reply.ok && again.includes(reply.reason ?? ""));
const again = ["paused", "internal"];

/** Says it to Hub, and again while Hub doesn't take it, and tells what came of it in one line. */
export async function ending(o: EndOptions, w: Omit<World, "wanted">): Promise<Ending> {
  const began = w.now();
  const over = began + pace.again.reduce((all, ms) => all + ms, 0);
  // The same one each time, so that Hub does it once if only its answer got lost.
  const requestId = randomUUID();
  const { issue, note, outcome, since } = o;
  const call = {
    ...{ schemaVersion: 1, requestId, operation: "endWait", client: commandClient },
    payload: {
      ...(o.project ? { projectId: o.project } : {}),
      ...{ id: issue, note },
      ...(outcome ? { outcome } : {}),
      ...(since ? { since } : {}),
    },
    ...(o.session ? { session: o.session } : {}),
  };
  let missing = 0;
  for (const pause of [...pace.again, undefined]) {
    const secret = w.grant();
    // Hub takes the file away with the access. Asked twice, since it may just be writing it.
    missing = secret === undefined ? missing + 1 : 0;
    if (missing > 1) return { code: 3, text: accessGone };
    const reply = secret === undefined ? unreached : await w.ask(secret, call);
    if (isReply(reply) && !passes(reply)) return cameOf(reply, issue);
    if (pause === undefined || w.now() >= over) return later(reply, began, since);
    await w.sleep(Math.max(0, Math.min(pause, over - w.now())));
  }
  return later(unreached, began, since);
}
/** What it says once Hub has answered. */
function cameOf(reply: Reply, issue: string): Ending {
  const { reason, why = "", cause, key, says } = reply;
  if (reply.ok)
    // It may be the answer to an earlier try, and wait for something else by now.
    return { code: 0, text: `${key ?? issue}: that wait is over.${says ? ` ${says}` : ""}` };
  // For the program all of it is as it should be: it has nothing left to do, and nothing to repeat.
  if (settled.includes(cause)) return { code: 0, text: `Nothing changed on ${issue}. ${why}` };
  if (reason === "forbidden") return { code: 3, text: why };
  if (reply.outdated)
    return {
      code: 2,
      text: "This Hub is older than this command and doesn't know it. Restart Hub if it was just updated, or use the tool endWait.",
    };
  if (cause === "unknown") return { code: 5, text: `There's no issue ${issue} in this project.` };
  if (reason === "invalid") return { code: 2, text: why || "Hub can't take this." };
  return { code: 5, text: why || "Hub couldn't do this." };
}
/** What it says when Hub hasn't taken it by the end. */
function later(reply: unknown, began: number, since: string | undefined): Ending {
  if (isReply(reply) && !silent(reply)) {
    const { reason, why = "" } = reply;
    if (reason === "paused")
      return {
        code: 4,
        text: "The owner has paused all agents, so Hub didn't take this. Run it again later.",
      };
    return { code: 5, text: why || "Hub couldn't do this. Run it again later." };
  }
  const next = since
    ? "Run it again later, which does no harm if Hub has it already."
    : "Hub may have it all the same, so look before you run it again.";
  return {
    code: 4,
    text: `Project Hub hasn't answered since ${clock(began)}. It may be closed, or your access has ended. ${next}`,
  };
}

export async function main() {
  let options = endOptionsFrom(process.argv.slice(3), process.env);
  if (typeof options !== "string" && !options.grantFile && !process.env.PROJECT_HUB_GRANT)
    options = noAccess;
  const { code, text }: Ending =
    typeof options === "string"
      ? { code: 2, text: options }
      : await ending(options, {
          grant: grantOf(options.grantFile),
          ask: (secret, call) => callOwner(secret, call, pace.answer),
          now: Date.now,
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        });
  process.exitCode = code;
  // Whoever read this may be gone. What it came to stands in the code.
  process.stdout.on("error", () => {});
  process.stdout.write(`${text}\n`);
}
