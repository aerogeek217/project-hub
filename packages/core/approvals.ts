import {
  approvalDetailMax,
  denySentence,
  type HookAnswer,
  hookTimeoutSeconds,
} from "../contracts/approvals";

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

const oneLine = (s: string, max: number) => {
  const clean = s
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const field = (input: unknown, key: string) =>
  typeof input === "object" &&
  input !== null &&
  typeof (input as Record<string, unknown>)[key] === "string"
    ? ((input as Record<string, unknown>)[key] as string)
    : undefined;

/**
 * How a request reads: the tool, one line saying what it would do, and the
 * whole input as text, capped with its length shown. All of it is inert text.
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
  const detail =
    text.length > approvalDetailMax
      ? `${text.slice(0, approvalDetailMax)}\n… cut: ${text.length.toLocaleString("en")} characters in all`
      : text;
  const name = oneLine(tool, 120);
  return {
    action: name,
    message: oneLine(what ? `${name}: ${what}` : `Use ${name}`, 500),
    detail,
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
