import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  type AnsweringState,
  approvalHoldMs,
  type HookAnswer,
  hookRequest,
} from "../../packages/contracts/approvals";
import type { HarnessSession } from "../../packages/contracts/harness";
import {
  describeTool,
  type PermissionPrompt,
  permissionPrompt,
  pluginCommands,
  pluginFiles,
} from "../../packages/core/approvals";
import type { Gate } from "../../packages/core/inbox";
import { appName, claudeSourceId } from "../../packages/core/localSessions";
import { openApprovalChannel } from "../../packages/platform/approvals";

const settings = z.strictObject({ enabled: z.boolean() });
function writeAtomic(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}`;
  writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
  renameSync(temp, file);
}

export type DeskOptions = {
  profile: string;
  gate: Gate;
  /** The native cancel-first confirmation; true only when the owner allows. */
  confirm(prompt: PermissionPrompt): Promise<boolean>;
  /** A session's registry entry, read fresh (ADR 0035). */
  entry(sessionId: string): Promise<HarnessSession | null>;
  /** The project a session links to, by the rules of ADR 0028. */
  link?(session: HarnessSession): { projectId: string; project: string } | null;
  /** Hub's runtime and the bundled hook script the plugin runs. */
  executable: string;
  script: string;
  readOnly?: boolean;
  now?: () => number;
  checkEveryMs?: number;
  /** How long a request may wait for the registry to say its session waits. */
  graceMs?: number;
};

const waitsForPermission = (s: HarnessSession | null) =>
  s?.status === "needs-you" && s.waitingReason === "permission";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Answers Claude Code permission requests from the inbox (ADR 0036). Off until
 * the owner turns it on. A request is held in the inbox's gate, in memory only,
 * and answered only while the session's registry entry still says it waits in
 * the same wait. Anything else answers nothing, and Claude Code's own prompt
 * decides.
 */
export function approvalDesk(o: DeskOptions) {
  const now = o.now ?? Date.now;
  const every = o.checkEveryMs ?? 500;
  const grace = o.graceMs ?? 3000;
  const settingsFile = join(o.profile, "approvals-v1.json");
  const channelDir = join(o.profile, "approvals");
  const marketplace = join(o.profile, "claude-plugin");
  const commands = pluginCommands(marketplace);
  let enabled = false;
  if (!o.readOnly)
    try {
      enabled = existsSync(settingsFile)
        ? settings.parse(JSON.parse(readFileSync(settingsFile, "utf8"))).enabled
        : false;
    } catch {}
  let channel: Awaited<ReturnType<typeof openApprovalChannel>> | null = null;
  let problem: string | undefined;
  const clients = new Set<string>();

  async function handle(input: unknown, closed: AbortSignal): Promise<HookAnswer | null> {
    const parsed = hookRequest.safeParse(input);
    if (!parsed.success) return null;
    const request = parsed.data;
    const client = `claude-code:${request.session_id}`;
    // Shown only once the registry says the session waits for permission.
    let first: HarnessSession | null = null;
    // The registry is written a moment after the hook starts; poll it for the grace period.
    for (let polls = 0; ; polls++) {
      if (closed.aborted) return null;
      first = await o.entry(request.session_id);
      if (waitsForPermission(first) || polls * every >= grace) break;
      await sleep(every);
    }
    if (!first || !waitsForPermission(first)) return null;
    const session = first;
    const since = session.statusSince;
    const still = async () => {
      const fresh = await o.entry(request.session_id);
      return waitsForPermission(fresh) && fresh?.statusSince === since;
    };
    // A newer request from the same session replaces the older, unanswered.
    o.gate.close(client);
    clients.add(client);
    const tool = describeTool(request.tool_name, request.tool_input);
    const { action, message, detail } = tool;
    const prompt = permissionPrompt(tool);
    const linked = o.link?.(session) ?? null;
    let watching = true;
    const end = () => {
      watching = false;
      o.gate.close(client);
    };
    closed.addEventListener("abort", end, { once: true });
    const held = o.gate.hold(
      {
        client,
        agent: `Claude Code (${session.name})`,
        action,
        message,
        detail: `${session.cwd ? `Folder: ${session.cwd}\n` : ""}${detail}`,
        projectId: linked?.projectId ?? null,
        project: linked?.project ?? null,
        until: now() + approvalHoldMs,
      },
      async () => {
        if (!(await o.confirm(prompt)) || !prompt.yes) return false;
        // Answered in the terminal while the confirmation was open: let it go.
        if (await still()) return true;
        end();
        return false;
      },
    );
    void (async () => {
      while (watching) {
        await sleep(every);
        if (watching && !(await still())) end();
      }
    })();
    const { decision, comment } = await held;
    watching = false;
    closed.removeEventListener("abort", end);
    if (closed.aborted) return null;
    if (decision === "approved") return { decision: "allow" };
    if (decision === "denied" && (await still()))
      return comment ? { decision: "deny", comment } : { decision: "deny" };
    return null;
  }

  async function start() {
    problem = undefined;
    try {
      for (const [path, content] of Object.entries(
        pluginFiles({ executable: o.executable, script: o.script, channelDir }),
      ))
        writeAtomic(join(marketplace, path), `${JSON.stringify(content, null, 2)}\n`);
      channel = await openApprovalChannel(channelDir, handle);
    } catch {
      channel = null;
      problem = "Hub can't get Claude Code's requests at the moment. Answer them in Claude Code.";
    }
  }
  function stop() {
    channel?.close();
    channel = null;
    for (const c of clients) o.gate.close(c);
    clients.clear();
  }

  return {
    async open() {
      if (enabled && !o.readOnly && !channel) await start();
    },
    state(): AnsweringState {
      return {
        app: appName(claudeSourceId),
        enabled,
        listening: !!channel,
        install: commands.install,
        uninstall: commands.uninstall,
        ...(problem ? { problem } : {}),
      };
    },
    async set(on: boolean) {
      if (o.readOnly) throw Error("Unavailable");
      enabled = on;
      writeAtomic(settingsFile, JSON.stringify({ enabled }));
      if (on && !channel) await start();
      if (!on) stop();
      return this.state();
    },
    close: stop,
  };
}
