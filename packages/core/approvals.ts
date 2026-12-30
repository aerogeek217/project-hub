import {
  approvalDetailMax,
  denySentence,
  type HookAnswer,
  hookTimeoutSeconds,
} from "../contracts/approvals";
import { unseen } from "../contracts/requests";
import { plainLine } from "./plainLine";

/**
 * Answering Claude Code permission requests (ADR 0036). Pure: what the hook
 * prints, how a request reads in the inbox and the plugin Hub writes.
 */

/**
 * The only two things the hook ever prints. The structure is fixed here, so no
 * answer can add permission rules or rewrite the tool's input.
 */
export function hookOutput(answer: HookAnswer): string {
  const decision =
    answer.decision === "allow"
      ? { behavior: "allow" }
      : {
          behavior: "deny",
          message: answer.comment?.trim()
            ? `${denySentence} Their note: ${answer.comment.trim().slice(0, 1000)}`
            : denySentence,
        };
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } });
}

const hidden = new RegExp(unseen.source, "gu");
/** Accents beyond the fourth on one letter, which can strike out the line above. No language has them. */
const piled = /(?<=\p{M}{4})\p{M}/gu;
/** A direction mark or another hidden character as it's written in code, such as \u202e. */
const written = (one: string) =>
  one === "\n"
    ? one
    : one
        .split("")
        .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
        .join("");
const field = (input: unknown, key: string) =>
  typeof input === "object" &&
  input !== null &&
  typeof (input as Record<string, unknown>)[key] === "string"
    ? ((input as Record<string, unknown>)[key] as string)
    : undefined;

/**
 * How a request reads: the tool, one line saying what it would do, and the
 * whole input as text, capped with its length shown. All of it is inert text,
 * and what is hidden in it can be seen. `length` is that of all of it.
 */
export function describeTool(tool: string, input: unknown) {
  const what =
    field(input, "command") ??
    field(input, "file_path") ??
    field(input, "path") ??
    field(input, "url") ??
    field(input, "pattern");
  let text: string;
  try {
    text = typeof input === "string" ? input : (JSON.stringify(input ?? {}, null, 2) ?? "");
  } catch {
    text = "";
  }
  text = text.replace(hidden, written).replace(piled, written);
  const detail =
    text.length > approvalDetailMax
      ? `${text.slice(0, approvalDetailMax)}\n… cut: ${text.length.toLocaleString("en")} characters in all`
      : text;
  const name = plainLine(tool, 200);
  return {
    action: name,
    message: plainLine(what ? `${name}: ${what}` : `Use ${name}`, 500),
    detail,
    length: text.length,
  };
}

/** What the owner can read in a question. A longer one scrolls, and Allow comes after its last line. */
const promptMost = { characters: 4_000, rows: 50, row: 100 };
/** What the owner reads before a request is allowed. Without `yes` they can't allow it there. */
export type PermissionPrompt = { message: string; detail: string; yes?: string };
/** The question for a request, or why it can't be allowed in Hub: it isn't all there to read. */
export function permissionPrompt(o: ReturnType<typeof describeTool>): PermissionPrompt {
  const { characters, rows, row } = promptMost;
  const high = o.detail
    .split("\n")
    .reduce((sum, one) => sum + Math.max(1, Math.ceil(one.length / row)), 0);
  if (o.length <= characters && high <= rows)
    return {
      message: `Allow Claude Code to use ${o.action}?`,
      detail: `${o.message}\n\n${o.detail}`,
      yes: "Allow",
    };
  const start = o.detail.slice(0, 1_500).split("\n").slice(0, 20).join("\n");
  const [left, all] = [o.length - start.length, o.length].map((n) => n.toLocaleString("en"));
  return {
    message: `Claude Code wants to use ${o.action}`,
    detail: `${left} of ${all} characters aren't shown here, so you can't allow this in Hub. Answer it in Claude Code.\n\n${start}…`,
  };
}

/** A path as one shell word, for the hook command and the commands Hub shows. */
export function shellWord(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export const pluginName = "project-hub";

/**
 * The marketplace folder Hub writes into its data folder: a manifest naming one
 * plugin whose only hook runs Hub's own runtime with the bundled hook script.
 * No secret is in these files, because Claude Code copies a plugin when it
 * installs one; the hook reads the secret from Hub's data folder.
 */
export function pluginFiles(o: { executable: string; script: string; channelDir: string }) {
  const command = `ELECTRON_RUN_AS_NODE=1 ${shellWord(o.executable)} ${shellWord(o.script)} ${shellWord(o.channelDir)}`;
  const description =
    "Hands each Claude Code permission request to Project Hub on this computer, so you can allow or deny it from the inbox. Without Project Hub open, Claude Code asks as usual.";
  return {
    ".claude-plugin/marketplace.json": {
      name: pluginName,
      description,
      owner: { name: "Project Hub on this computer" },
      plugins: [{ name: pluginName, source: `./plugins/${pluginName}`, description }],
    },
    [`plugins/${pluginName}/.claude-plugin/plugin.json`]: {
      name: pluginName,
      displayName: "Project Hub",
      description,
      license: "UNLICENSED",
    },
    [`plugins/${pluginName}/hooks/hooks.json`]: {
      description: "Asks Project Hub, when it is open, to answer each permission request.",
      hooks: {
        PermissionRequest: [
          {
            matcher: "*",
            hooks: [
              {
                type: "command",
                command,
                timeout: hookTimeoutSeconds,
                statusMessage: "Asking Project Hub",
              },
            ],
          },
        ],
      },
    },
  } as const;
}

/** The commands the owner copies. Hub shows them and never runs them. */
export function pluginCommands(marketplace: string) {
  return {
    install: [
      `claude plugin marketplace add ${shellWord(marketplace)}`,
      `claude plugin install ${pluginName}@${pluginName}`,
    ],
    uninstall: [
      `claude plugin uninstall ${pluginName}@${pluginName}`,
      `claude plugin marketplace remove ${pluginName}`,
    ],
  };
}
