/**
 * A named profile keeps a preview or test copy of Hub apart from the everyday
 * one (ADR 0045). Its catalog, backups, settings and browser storage live in a
 * separate folder, so a build from a development branch never opens or
 * migrates the everyday catalog.
 */

const valid = /^[a-z0-9][a-z0-9-]{0,31}$/;

export type ProfileChoice = { name?: string } | { error: string };

/**
 * Reads `--profile=<name>` or PROJECT_HUB_PROFILE. Names are letters, digits
 * and hyphens, at most 32 characters, compared without letter case. A bad or
 * conflicting name is an error, never a fallback to the everyday profile.
 */
export function chooseProfile(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): ProfileChoice {
  const given: string[] = [];
  for (const arg of argv) {
    if (arg === "--profile") return { error: "Write the profile as --profile=<name>." };
    if (arg.startsWith("--profile=")) given.push(arg.slice("--profile=".length));
  }
  const variable = env.PROJECT_HUB_PROFILE;
  if (variable) given.push(variable);
  if (!given.length) return {};
  const names = [...new Set(given.map((n) => n.trim().toLowerCase()))];
  if (names.length > 1) return { error: "Two different profiles were given. Choose one." };
  const name = names[0] as string;
  if (!valid.test(name))
    return {
      error:
        "A profile name uses letters, digits and hyphens, starts with a letter or digit and has at most 32 characters.",
    };
  return { name };
}

/** The folder and window title for a profile: "Project Hub (preview)". */
export function profileTitle(name?: string) {
  return name ? `Project Hub (${name})` : "Project Hub";
}
