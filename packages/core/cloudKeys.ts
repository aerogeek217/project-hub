import type { JoinedComputer } from "../contracts/computers";
import type { ServerState } from "../contracts/joined";
import { type AgentKey, cloudServerName, type KnownChange, lastChange } from "../contracts/keys";
import type { Level } from "../contracts/server";
import { isWindows } from "./connect";
import { atTime, dayOf } from "./dates";
import { named, quoted } from "./joined";
import { nameList } from "./runningWork";

/*
 * What the owner reads about the keys of agents in the cloud (B105, ADR 0096): what a key can do,
 * who has one, where it goes in each app, how to see that it works and how to put in another one.
 */
export const keyLevels: Record<Level, string> = {
  read: "Read",
  work: "Work",
  coordinate: "Coordinate",
};
export const keyLevelSays: Record<Level, string> = {
  read: "Can find and read issues, messages and requirements, but can't change anything.",
  work: "Can also take on issues, report on them, hand them in for review, file new ones and write messages.",
  coordinate:
    "Can also give work to others, send it back, and close it where you let an agent approve finished work.",
};
/** What such an agent can do, within a sentence. */
const can: Record<Level, string> = {
  read: "read everything",
  work: "read everything, work on issues and write messages",
  coordinate: "read everything, work on issues, give work to others and close it",
};

/** So many days a key works, unless the owner picks another last day. */
export const usualDays = 90;
export const mostDays = 364;
const two = (n: number) => String(n).padStart(2, "0");
/** The day that many days from then, as a date field has it, by this computer's clock. */
export function dayIn(days: number, now: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
/** When that day is over, by this computer's clock. */
export function endOfDay(day: string): number {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date + 1).getTime();
}
/** The last day that a key works on. */
export const lastDay = ({ ends }: Pick<AgentKey, "ends">) => dayOf(ends - 1);

/**
 * What Anthropic publishes as the addresses that connectors on claude.ai call from, as read on 27
 * December 2026: https://platform.claude.com/docs/en/api/ip-addresses. Everybody's connectors share
 * them, so they are only a second lock.
 */
export const connectorAddresses = ["160.79.104.0/21", "153.61.216.0/21"];

type Asked = {
  name: string;
  level: Level;
  /** The titles of its projects, as far as they are on this computer. */
  titles: readonly string[];
  /** How many of them aren't. */
  others: number;
  ends: number;
  connector: boolean;
  replaces: boolean;
};
const inProjects = (titles: readonly string[], others: number, most = 12) => {
  const more = others
    ? [
        others === 1
          ? "one project that isn't on this computer"
          : `${others} projects that aren't on this computer`,
      ]
    : [];
  return nameList([...titles.map(quoted), ...more], most);
};
export const keyPrompt = (o: Asked) => ({
  message: o.replaces ? `Replace the key of ${named(o.name)}?` : `Make a key for ${named(o.name)}?`,
  detail: [
    ...(o.replaces
      ? [
          "The key it has now stops working right away. If the agent is working on an issue, it can pick that up again with the new key when its time on it runs out, or right away if you stop its work there.",
        ]
      : []),
    `Whoever has the new key can ${can[o.level]} in ${inProjects(o.titles, o.others)}, until the end of ${lastDay(o)}. It works ${o.connector ? "only from the addresses of Claude's connectors" : "from anywhere"}, even while your computers are off.`,
    "Hub shows you the key only once. Only give it to an agent you trust. Anything the agent reads may be sent to its AI model.",
  ].join("\n\n"),
  yes: o.replaces ? "Replace the key" : "Make the key",
});
export const revokePrompt = (name: string) => ({
  message: `Revoke the key of ${named(name)}?`,
  detail:
    "The key stops working right away, but everything the agent wrote stays. If it's working on an issue, someone else can take that over when its time on it runs out, or right away if you stop its work there.",
  yes: "Revoke",
});

type Named = {
  /** The titles of the projects, as far as they are on this computer, and how many aren't. */
  titles: readonly string[];
  others: number;
};
const countOf = ({ titles, others }: Named) => titles.length + others;
/** Before keys get projects or lose some (PH-181). Several of them only get one. */
export function accessPrompt(
  keys: readonly Pick<AgentKey, "name" | "level" | "ends">[],
  add: Named,
  remove: Named,
) {
  const [one, ...others] = keys;
  const who = one && !others.length ? named(one.name) : `${keys.length} agents`;
  const what = (of: Named) =>
    countOf(of) === 1 ? inProjects(of.titles, of.others) : `${countOf(of)} projects`;
  const [gets, loses] = [countOf(add) > 0, countOf(remove) > 0];
  const both = {
    message: `Change which projects ${who} has access to?`,
    yes: "Change access",
  };
  const more = { message: `Allow ${who} to access ${what(add)}?`, yes: "Allow access" };
  const less = {
    message: `Stop ${who} from accessing ${what(remove)}?`,
    yes: "Remove access",
  };
  const reads = others.length
    ? "What they read there may go to their AI models."
    : "What it reads there may go to its AI model.";
  const come = others.length
    ? [
        keys
          .map((key) => `${named(key.name)} can ${can[key.level]} there until ${lastDay(key)}.`)
          .join("\n"),
      ]
    : keys.map(
        (key) =>
          `It gets access to ${inProjects(add.titles, add.others)}. It can ${can[key.level]} there until ${lastDay(key)}. ${reads}`,
      );
  return {
    ...(gets && loses ? both : gets ? more : less),
    detail: [
      ...(gets ? come : []),
      ...(gets && others.length ? [reads] : []),
      ...(loses
        ? [
            `It loses access to ${inProjects(remove.titles, remove.others)} right away, but everything it wrote there stays. If it's working on an issue there, someone else can take that over when its time on it runs out, or right away if you stop its work there.`,
          ]
        : []),
    ].join("\n\n"),
  };
}

/** Whether a key can still be used. */
export const isGood = ({ ended, ends }: AgentKey, now: number) => ended === undefined && ends > now;
type Made = { mine: string; computers: readonly JoinedComputer[] };
/** The computer that did something, as the list has it. */
function computerOf(key: string | undefined, { mine, computers }: Made): string {
  if (key === mine) return "this computer";
  const one = computers.find((computer) => computer.key === key);
  if (!one) return "another computer";
  return `${named(one.name)}${one.removed === undefined ? "" : ", which has since been removed"}`;
}
const onlyFrom = ({ addresses }: AgentKey) => {
  if (!addresses) return "";
  const theirs = addresses.every((one) => connectorAddresses.includes(one));
  return theirs ? ", only from Claude's connectors" : ", only from certain addresses";
};
/** A line about a key: what it can do and where, how long, who made it and when it was last used. */
export function aboutKey(
  key: AgentKey,
  titles: ReadonlyMap<string, string>,
  made: Made & { changes?: readonly KnownChange[] | undefined },
  now: number,
): string {
  const known = key.projects.flatMap((id) => titles.get(id) ?? []);
  const where = inProjects(known, key.projects.length - known.length);
  const over =
    key.ended !== undefined
      ? `Revoked on ${dayOf(key.ended, { now })} on ${computerOf(key.endedBy, made)}.`
      : key.ends > now
        ? `Valid until ${lastDay(key)}${onlyFrom(key)}.`
        : `Expired on ${lastDay(key)}.`;
  return [
    `${keyLevels[key.level]}, in ${where}.`,
    over,
    `Made on ${dayOf(key.made, { now })} on ${computerOf(key.by, made)}.`,
    ...changesOf(key, titles, made, now),
    key.last === undefined ? "Never used." : `Last used ${atTime(key.last, { now })}.`,
  ].join(" ");
}
/** When and where its projects were changed: each change that is new here, or else only the last. */
function changesOf(
  { id, projects }: AgentKey,
  titles: ReadonlyMap<string, string>,
  made: Made & { changes?: readonly KnownChange[] | undefined },
  now: number,
): string[] {
  const all = (made.changes ?? []).filter((one) => one.id === id);
  const at = (when: KnownChange["added"]) =>
    when ? ` on ${dayOf(when.at, { now })} on ${computerOf(when.by, made)}` : "";
  const news = all.filter(isUnseen);
  const [last] = [...all].sort((a, b) => lastChange(b) - lastChange(a));
  if (last && !news.length) {
    const { added, removed } = last;
    const when = (removed?.at ?? 0) > (added?.at ?? 0) ? removed : added;
    return [`Its projects last changed${at(when)}.`];
  }
  return news.map((one) => {
    const title = titles.get(one.project);
    const what = title === undefined ? "a project that isn't on this computer" : quoted(title);
    const how = howOf(one, projects);
    if (how === "got") return `It got access to ${what}${at(one.added ?? one.removed)}.`;
    if (how === "lost") return `It lost access to ${what}${at(one.removed)}.`;
    return `It got access to ${what}${at(one.added)}, and lost it again${at(one.removed)}.`;
  });
}

/** Whether the owner doesn't know here yet that a key got a project or lost it. */
export const isUnseen = (one: KnownChange) => lastChange(one) > (one.seen ?? 0);
/** What came of it: the key has the project now, no longer has it, or had it only in between. */
const howOf = ({ project, added, seen = 0 }: KnownChange, has: readonly string[]) =>
  has.includes(project) ? "got" : (added?.at ?? 0) > seen ? "had" : "lost";
export type ChangedKey = { agent: AgentKey; got: string[]; lost: string[]; had: string[] };
/**
 * The keys whose projects changed since the owner last looked, for the line above every page. One
 * that is new here isn't among them, since it shows with all it has.
 */
export function changedKeys(state: ServerState | undefined): ChangedKey[] {
  if (state?.at.state !== "joined") return [];
  const { agents, freshAgents, changes = [] } = state.at;
  return agents.flatMap((agent) => {
    if (freshAgents.includes(agent.id)) return [];
    const news = changes.filter((one) => one.id === agent.id && isUnseen(one));
    if (!news.length) return [];
    const of = (how: ReturnType<typeof howOf>) =>
      news.filter((one) => howOf(one, agent.projects) === how).map(({ project }) => project);
    return [{ agent, got: of("got"), lost: of("lost"), had: of("had") }];
  });
}
/** What that line says of them. The list of keys says each change, and on which computer it was. */
export function changedKeysText(
  news: readonly ChangedKey[],
  titles: ReadonlyMap<string, string>,
): string {
  const [first] = news;
  if (!first) return "";
  const names = nameList(
    news.map(({ agent }) => named(agent.name)),
    2,
  );
  const sorted = ({ got, lost, had }: ChangedKey) =>
    JSON.stringify([got, lost, had].map((some) => [...some].sort()));
  const where = (some: readonly string[]) => {
    const known = some.flatMap((id) => titles.get(id) ?? []);
    return inProjects(known, some.length - known.length, 3);
  };
  const { got, lost, had } = first;
  const what = nameList([
    ...(got.length ? [`got access to ${where(got)}`] : []),
    ...(lost.length ? [`lost access to ${where(lost)}`] : []),
    ...(had.length ? [`had access to ${where(had)} for a while`] : []),
  ]);
  const same = news.every((one) => sorted(one) === sorted(first));
  return `${same ? `${names} ${what}` : `The projects of ${names} were changed`}. If that wasn't you, look under Agent access at which computer did it, and remove that computer.`;
}
/** What the owner knows once they said so: these keys, with every change that shows now. */
export function seenKeys(
  state: ServerState | undefined,
  ids: readonly string[],
): { agents: string[]; changes?: { id: string; at: number }[] } {
  const all = state?.at.state === "joined" ? (state.at.changes ?? []) : [];
  const changes = ids.flatMap((id) => {
    const at = Math.max(0, ...all.filter((one) => one.id === id && isUnseen(one)).map(lastChange));
    return at ? [{ id, at }] : [];
  });
  return { agents: [...ids], ...(changes.length ? { changes } : {}) };
}

/** The keys that came since the owner last looked, for the line above every page. */
export function newKeys(state: ServerState | undefined): AgentKey[] {
  if (state?.at.state !== "joined") return [];
  const { agents, freshAgents } = state.at;
  return agents.filter(({ id }) => freshAgents.includes(id));
}
/** What that line says of them. */
export function newKeysText(news: readonly AgentKey[], now: number): string {
  const say = (of: readonly AgentKey[], text: (one: boolean) => string) => {
    const names = nameList(
      of.map(({ name }) => named(name)),
      2,
    );
    return of.length ? [`${names} ${text(of.length === 1)}`] : [];
  };
  return [
    ...say(
      news.filter((one) => isGood(one, now)),
      (one) =>
        `${one ? "has a new key" : "have new keys"} for agents in the cloud. If that wasn't you, revoke ${one ? "it" : "them"} under Agent access.`,
    ),
    ...say(
      news.filter((one) => !isGood(one, now)),
      (one) =>
        `had ${one ? "a key" : "keys"} for agents in the cloud, but no longer ${one ? "does" : "do"}. If that wasn't you, check under Agent access which computer made ${one ? "it" : "them"}, and remove that computer.`,
    ),
  ].join(" ");
}

/** What stands for the key in a text to copy, once Hub doesn't have it any more. */
export const keyGap = "PUT-THE-KEY-HERE";
const variable = "PROJECT_HUB_KEY";
/** Said above the steps, since a session with both would find everything twice (B105). */
export const oneOfTwo =
  "An agent needs either Hub on its computer or a key, not both. The agents on this computer already have Hub, so they don't need a key.";
export type CloudHost = {
  id: string;
  label: string;
  /** When somebody last went through the steps, or that nobody has. Whoever does changes this. */
  tried: string;
  /** What to do, one step after the other. */
  steps: readonly string[];
  /** What to copy, and what it is. It has the key in it where `secret` says so. */
  setup?: { label: string; text: string; secret?: true };
  /** How sessions on the owner's computer, which have Hub there, don't get these tools as well. */
  away?: { steps: readonly string[]; setup?: { label: string; text: string } };
  check: string;
  replace: string;
  note?: string;
};
/**
 * Tells Codex about the server, in the script that sets up its environment in the cloud. Codex has no
 * field for a server there. The key isn't in it, and running it again changes nothing.
 */
const codexScript = (setup: string) =>
  [
    "#!/usr/bin/env bash",
    `config="\${CODEX_HOME:-$HOME/.codex}/config.toml"`,
    'mkdir -p "$(dirname "$config")"',
    'touch "$config"',
    `if ! grep -q '^\\[mcp_servers\\.${cloudServerName}\\]' "$config"; then`,
    "  cat >> \"$config\" <<'TOML'",
    "",
    setup,
    "TOML",
    "fi",
  ].join("\n");
/** The one that a key goes to if it works only from the addresses of Claude's connectors. */
export const connectorHost = "connector";
/** Said above the steps of such a key, since it is refused everywhere else. */
export const onlyConnector =
  "This key only works in a connector on claude.ai. If it's meant for another app, revoke it and make a new one with “Only from Claude's connectors” turned off.";
/**
 * Where a key goes in each app, as its documentation says it. `key` is there only right after it was
 * made. The environment comes first: with it no session on a computer has the key, while a connector
 * on claude.ai comes along to those as well.
 */
export function cloudHosts(address: string, key: string | undefined, runtime = ""): CloudHost[] {
  const url = `${address}/mcp`;
  const secret = key ?? keyGap;
  const { hostname } = new URL(address);
  const json = (value: object) =>
    JSON.stringify({ mcpServers: { [cloudServerName]: value } }, null, 2);
  const file = isWindows(runtime)
    ? "%USERPROFILE%\\.gemini\\config\\mcp_config.json"
    : "~/.gemini/config/mcp_config.json";
  const settings = isWindows(runtime)
    ? "%USERPROFILE%\\.claude\\settings.json"
    : "~/.claude/settings.json";
  const untried = (whose: string, day = 27) =>
    `Nobody has tried these steps yet. They come from ${whose} documentation as of December ${day}, 2026.`;
  const codexSetup = [
    `[mcp_servers.${cloudServerName}]`,
    `url = ${JSON.stringify(url)}`,
    `bearer_token_env_var = "${variable}"`,
  ].join("\n");
  const withoutHub =
    "This is for a computer that doesn't have Hub. If Hub is installed there, connect the agent to Hub instead.";
  const shared =
    "Hub treats everything that uses it as one agent, so one session can't review what another session did. If you want a second agent, make another key";
  return [
    {
      id: "environment",
      label: "Claude Code (cloud environment)",
      tried: untried("Claude's", 30),
      steps: [
        "On claude.ai/code, open the list of environments under the message box, point at yours and choose the settings icon that appears. Open Network secrets and choose Add secret.",
        `Leave the type at Bearer. Enter ${hostname} as the allowed website and the key as the value, and choose Add.`,
        "Add the text below to the file .mcp.json in the repository. The key isn't in it, because the environment adds it to each call.",
      ],
      setup: { label: "For .mcp.json", text: json({ type: "http", url }) },
      away: {
        steps: [
          `Claude Code on your computer reads that file too. When it asks whether to use ${cloudServerName}, say no. It has no key there, so it couldn't use it anyway.`,
        ],
      },
      check:
        "Start a session with that environment and this one repository, and ask Claude which projects it finds in Hub.",
      replace: "In the environment, delete the secret and add it again with the new key.",
      note: `This is the best way for Claude Code in the cloud, because sessions on your computer don't get its tools. ${shared} and another environment.`,
    },
    {
      id: connectorHost,
      label: "Claude (connector)",
      tried:
        "Adding a connector was last tried on December 30, 2026, and it worked in a chat on claude.ai. Nobody has tried turning it off in sessions on a computer yet. Those steps come from Claude's documentation as of December 27, 2026.",
      steps: [
        "Open claude.ai/customize/connectors, choose Add, then Add custom connector.",
        "Enter the address below and choose Continue. If Claude says that the server returned HTTP 403, continue anyway. Claude just doesn't have your key yet.",
        `Enter ${cloudServerName} as the name. If Claude has filled in a different name, change it, so nobody mistakes it for Hub on your computer.`,
        "Under Sign-in method, choose API key and paste the key. Under Send as, choose Authorization: Bearer. If API key isn't offered, choose No sign-in and add the request header Authorization, with the word Bearer, a space and the key as its value.",
        "Choose Add. To use it in a chat, choose +, then Connectors, and turn it on.",
      ],
      setup: { label: "The address", text: url },
      away: {
        steps: [
          "A connector belongs to your Claude account, so it can also show up in sessions on your computer. Those sessions already have Hub, so switch it off there.",
          `In Claude Code in a terminal or an editor, type /mcp in the project's folder and switch ${cloudServerName} off. Or put the text below in ${settings}. If other settings are in there, add only its middle line, right after the first {, with a comma at its end. That switches off all connectors from claude.ai there, in every folder. Sessions in the cloud keep them.`,
          "The Claude app doesn't use that file. In a chat there, choose +, then Connectors, and switch it off.",
          "Claude Code sessions inside the Claude app get the connector too, and only an organization's settings can prevent that. Those sessions have both, and both tell the agent to use Hub on your computer.",
        ],
        setup: {
          label: "For settings.json",
          text: JSON.stringify({ disableClaudeAiConnectors: true }, null, 2),
        },
      },
      check:
        "Start a new chat or a Claude Code session in the cloud with this connector on, and ask Claude which projects it finds in Hub.",
      replace:
        "Remove the connector on claude.ai and add it again with the new key. Its sign-in can't be changed.",
      note: `A connector applies to your whole Claude account. ${shared} and another connector.`,
    },
    {
      id: "claude-code",
      label: "Claude Code (computer without Hub)",
      tried: untried("Claude's"),
      steps: [
        `On that computer, open the file .claude/settings.json in your home folder in a text editor, and add "env": { "${variable}": "the key" } with the key in place of those two words. If the file is new or empty, put { and } around it. If it has an env part, add only the inner part there. Claude Code reads it from there no matter how you start it, and the key doesn't end up in a terminal's history.`,
        "Run the command below once in a terminal there. On Windows, use PowerShell. The key isn't in it, because Claude Code takes it from that variable each time.",
        "Restart Claude Code.",
      ],
      setup: {
        label: "The command",
        // Single quotes, so that the shell leaves the variable to Claude Code.
        text: `claude mcp add --transport http --scope user ${cloudServerName} ${url} --header 'Authorization: Bearer \${${variable}}'`,
      },
      check: `Run claude mcp list there. It should say Connected beside ${cloudServerName}. If it says that ${variable} is missing, go back to the first step. If it says Needs authentication or Failed to connect, the key or the address is wrong, or the key has expired.`,
      replace: "Put the new key in that file in place of the old one, and restart Claude Code.",
      note: withoutHub,
    },
    {
      id: "codex-cloud",
      label: "Codex (cloud environment)",
      tried:
        "This was last tried on December 30, 2026, and it worked in a new chat and in one that was already open.",
      steps: [
        "In Codex, open Settings, then Codex Cloud, then Environments. Create an environment for the repository, or open the … menu beside one you have and choose Edit.",
        `Beside HTTP secrets, choose Manage. Enter ${variable} as the Key. That's only its name. Enter the key from Hub as the Value and ${hostname} under Allowed domains, then save it.`,
        "Add the text below to the install script. If there's already a script, put it at the end. The key isn't in it, because Codex adds it to each call.",
        "Save the changes. That doesn't run the script, so ask Codex to run it, in the chat that opens when you create or edit an environment.",
        "Once it has run, choose Publish, or Republish if you've published the environment before.",
      ],
      setup: { label: "For the install script", text: codexScript(codexSetup) },
      check:
        "Start a new chat with that environment and ask Codex which projects it finds in Hub. If it says that it has no such tools, wait until the cloud workspace has finished starting and ask again. To check in a chat that's already open, choose Apply to this chat first and ask there.",
      replace:
        "In the environment, enter the new key as the value of the HTTP secret, save it and choose Republish. In a chat that's already open, choose Apply to this chat.",
      note: `Anyone who can use the environment can use the key, so keep Who can use set to Only me. ${shared} and another environment.`,
    },
    {
      id: "codex",
      label: "Codex (computer without Hub)",
      tried: untried("OpenAI's"),
      steps: [
        "Add the text below to ~/.codex/config.toml.",
        `Set the environment variable ${variable} to the key. On Windows, search for environment variables in the Start menu and add it there for your account. On Linux, open the file .profile in your home folder in a text editor, add the line export ${variable}='the key' with the key in place of those two words, and sign in again. Don't type the key in a terminal, because it would stay in the history there.`,
        "Start Codex from a new terminal. OpenAI's documentation doesn't say whether its app sees the variable when you open it from the Start menu.",
      ],
      setup: { label: "For config.toml", text: codexSetup },
      check: `Run codex mcp list, or type /mcp in Codex. It lists ${cloudServerName}.`,
      replace: `Change ${variable} to the new key in the same way, and start Codex from a new terminal.`,
      note: withoutHub,
    },
    {
      id: "antigravity",
      label: "Antigravity",
      tried: untried("Google's"),
      steps: [
        `Add the text below to ${file}. If the file lists other servers, add only the ${cloudServerName} part, under mcpServers.`,
        "Restart Antigravity, and allow Hub's tools when it asks.",
      ],
      setup: {
        ...{ label: "For mcp_config.json", secret: true },
        text: json({ serverUrl: url, headers: { Authorization: `Bearer ${secret}` } }),
      },
      check: `Type /mcp in Antigravity, or run agy mcp list. It lists ${cloudServerName}.`,
      replace: "Change the key in that file and restart Antigravity.",
      note: withoutHub,
    },
    {
      id: "other",
      label: "Another app",
      tried: "Nobody has tried this with another app yet.",
      steps: [
        `In the app, add an MCP server that uses HTTP. Enter the address below, and name it ${cloudServerName}.`,
        "Have the app send the header Authorization with each call: the word Bearer, a space and the key.",
      ],
      setup: { label: "The address", text: url },
      check: "Ask the agent which projects it finds in Hub.",
      replace: "Change the key in the app.",
    },
  ];
}
