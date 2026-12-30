import { readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";

/**
 * The owner's settings file for the runner (B122, B123). It is read once, at the start. What the
 * runner may not do is refused here, in plain words, before anything is asked of Hub.
 */
export const services = ["claude", "codex"] as const;
export type Service = (typeof services)[number];
export type Role = "worker" | "reviewer" | "coordinator";

const absolute = z
  .string()
  .max(4000)
  .refine((path) => isAbsolute(path), "needs a full path, from the root of the disk");
/** Hub's own project IDs. Strict, because it goes into an instruction. */
export const projectIdPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
/** A plain branch name: it goes into git commands. */
const branch = z
  .string()
  .regex(
    /^(?!.*(?:\.\.|\/\/|\.lock$|[/.]$))[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/,
    "needs a plain branch name",
  );
const word = z.string().min(1).max(4000);
const service = z.strictObject({
  command: word.array().min(1).max(20).optional(),
  args: word.array().max(100).default([]),
  grantFile: absolute,
  atOnce: z.int().min(1).max(8).default(1),
  model: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,99}$/, "needs a plain model name")
    .optional(),
});
const schema = z.strictObject({
  hub: z.strictObject({ runtime: absolute, script: absolute }),
  projects: z
    .strictObject({
      id: z.string().regex(projectIdPattern, "needs a project ID as Hub gives it"),
      folder: absolute,
      base: branch.default("main"),
    })
    .array()
    .min(1)
    .max(50),
  services: z.strictObject({ claude: service.optional(), codex: service.optional() }),
  roles: z.strictObject({
    worker: z.enum(services),
    reviewer: z
      .strictObject({ service: z.enum(services), grantFile: absolute.optional() })
      .optional(),
    coordinator: z
      .strictObject({
        service: z.enum(services),
        grantFile: absolute.optional(),
        below: z.int().min(1).max(25).default(3),
        everyMinutes: z.int().min(5).max(1440).default(30),
      })
      .optional(),
  }),
  atOnce: z.int().min(1).max(8).default(2),
  silentMinutes: z.int().min(1).max(240).default(15),
  tries: z.int().min(1).max(10).default(3),
  pollSeconds: z.int().min(5).max(300).default(30),
  allowKeys: z.boolean().default(false),
  state: absolute,
  turn: absolute.optional(),
});
type Read = z.infer<typeof schema>;
export type Program = {
  command: string[];
  args: string[];
  grantFile: string;
  atOnce: number;
  model?: string;
};
export type Settings = Omit<Read, "services"> & {
  services: Partial<Record<Service, Program>>;
  /** Projects that can't be used as they are. Nothing starts there, and agents may still work in them. */
  leftOut?: Read["projects"];
};
export type ProjectSettings = Settings["projects"][number];

/** Something the owner has to change. Its message is a whole sentence for them. */
export class SettingsError extends Error {}

/** Only the letters of a text, with escapes read, so that no spelling hides a word. */
const letters = (text: string) =>
  text
    .replace(
      /\\u\{([\da-fA-F]{1,8})\}|\\u([\da-fA-F]{4})|\\U([\da-fA-F]{8})|\\x([\da-fA-F]{2})/g,
      (_all, ...found) => {
        const code = Number.parseInt(
          found.slice(0, 4).find((one) => one !== undefined),
          16,
        );
        return code <= 0x10ffff ? String.fromCodePoint(code) : "";
      },
    )
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    // Claude's setting that forbids the mode. It has the name of the mode in it, and is welcome.
    .replaceAll("disablebypasspermissionsmode", "");
const loose = [
  "dangerously",
  "skippermissions",
  "bypasspermissions",
  "bypassapprovals",
  "dangerfullaccess",
  "dangernosandbox",
];
const switchesOff = (text: string) => loose.some((name) => letters(text).includes(name));
/** What would let a run do anything at all, as one of some words, or nothing (rule 8). */
export function loosened(words: readonly string[]): string | undefined {
  return words.find((one) => switchesOff(one) || /^-*yolo(?:=|$)/i.test(one.trim()));
}

const shells = new Set(
  "sh bash zsh dash ash fish ksh csh tcsh cmd powershell pwsh wscript cscript".split(" "),
);
const raises = new Set(["sudo", "su", "doas", "runas"]);
const named = (path: string) =>
  basename(path.replaceAll("\\", "/"))
    .toLowerCase()
    .replace(/\.exe$/, "");
/**
 * What the runner decides itself for each run: where it works, that it is a new session, and how
 * it reports. With any of these in `args`, a check could end up in the worker's session.
 */
const ours: Record<Service, ReadonlySet<string>> = {
  claude: new Set(
    "-c --continue -r --resume --fork-session --session-id --output-format --input-format --bg --background --cloud --worktree -w".split(
      " ",
    ),
  ),
  codex: new Set("resume --last --worktree -C --cd".split(" ")),
};

/** The settings file that Claude is given in `args`, if it is one and can be read. */
function settingsNamed(args: readonly string[]) {
  return args.flatMap((one, i) => {
    const path = one.startsWith("--settings=")
      ? one.slice("--settings=".length)
      : args[i - 1] === "--settings"
        ? one
        : undefined;
    if (!path || path.trim().startsWith("{")) return [];
    try {
      return statSync(path).size < 2 * 1024 * 1024 ? [readFileSync(path, "utf8")] : [];
    } catch {
      return [];
    }
  });
}

function checkProgram(name: Service, given: z.infer<typeof service>): Program {
  const program = { ...given, command: given.command ?? [name] };
  const where = `services.${name}`;
  const words = [...program.command, ...program.args];
  const off = loosened(words);
  if (off)
    throw new SettingsError(
      `${where} has a setting that switches permissions off (${off.slice(0, 80)}). The runner never starts an agent like that. Allow the commands it needs instead.`,
    );
  if (settingsNamed(program.args).some(switchesOff))
    throw new SettingsError(
      `The settings file in ${where}.args switches permissions off. The runner never starts an agent like that.`,
    );
  const [first = ""] = program.command;
  if (program.command.some((one) => shells.has(named(one))))
    throw new SettingsError(
      `${where}.command is a shell. Name the program itself, so that nothing is read as a command.`,
    );
  if (program.command.some((one) => raises.has(named(one))))
    throw new SettingsError(`${where}.command asks for more rights than you have. Leave that out.`);
  if (/\.(?:cmd|bat|ps1)$/i.test(first))
    throw new SettingsError(
      `${where}.command is a script that needs a shell. Name the .exe, or node and the program's own script.`,
    );
  const taken = program.args.find((one) => ours[name].has(one.split("=")[0] ?? one));
  if (taken)
    throw new SettingsError(
      `Leave ${taken.slice(0, 40)} out of ${where}.args. The runner sets it.`,
    );
  if (name === "codex" && program.atOnce > 1)
    throw new SettingsError(
      "services.codex.atOnce can't be more than 1, because runs of Codex must not share its sign-in at the same time.",
    );
  return program;
}

/** Whether a path is in a folder, or is that folder. */
function inside(folder: string, path: string) {
  const from = relative(resolve(folder), resolve(path));
  return !from || (!from.startsWith("..") && !isAbsolute(from));
}

export function checkSettings(input: unknown): Settings {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const at = first?.path.join(".") || "The settings";
    throw new SettingsError(`Check your settings. ${at}: ${first?.message ?? "not right"}.`);
  }
  const { data } = parsed;
  const programs: Settings["services"] = {};
  for (const name of services) {
    const given = data.services[name];
    if (given) programs[name] = checkProgram(name, given);
  }
  for (const [role, given] of Object.entries(data.roles)) {
    const name = typeof given === "string" ? given : given?.service;
    if (name && !programs[name])
      throw new SettingsError(`roles.${role} is ${name}, so services.${name} is needed too.`);
  }
  const ids = data.projects.map((p) => p.id);
  if (new Set(ids).size < ids.length)
    throw new SettingsError("A project is named twice under projects.");
  if (data.projects.some((p) => inside(p.folder, data.state)))
    throw new SettingsError(
      "state is inside a project's folder. Give the runner a folder of its own elsewhere.",
    );
  return { ...data, services: programs };
}

export function readSettings(path: string): Settings {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new SettingsError(`The settings file can't be read: ${path}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new SettingsError(`The settings file isn't valid JSON: ${path}`);
  }
  return checkSettings(value);
}

/** Where agents work and leave files, so no program is ever taken from there by its name (B212). */
export const workFolders = ({
  state,
  projects,
  leftOut = [],
}: Pick<Settings, "state" | "projects" | "leftOut">) => [
  state,
  ...[...projects, ...leftOut].map((p) => p.folder),
];

/** The service and the grant a role runs with, or nothing when it isn't set up. */
export function roleOf(
  s: Settings,
  role: Role,
): { service: Service; grantFile: string } | undefined {
  const given = s.roles[role];
  if (!given) return undefined;
  const { service: name, grantFile = undefined } =
    typeof given === "string" ? { service: given } : given;
  const program = s.services[name];
  return program && { service: name, grantFile: grantFile ?? program.grantFile };
}
