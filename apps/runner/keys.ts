/**
 * What a program that the runner starts gets of the runner's own environment (B122, B212). In a file
 * of its own, since the steps that put the server up start Git with it too.
 */
const keyNames = new Set(
  "ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_FOUNDRY_API_KEY ANTHROPIC_AWS_API_KEY AWS_BEARER_TOKEN_BEDROCK OPENAI_API_KEY CODEX_API_KEY".split(
    " ",
  ),
);
/** These send Claude to a cloud provider that bills for each use. */
const clouds = /^(?:CLAUDE_CODE_USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|GATEWAY|ANTHROPIC_[A-Z_]+))$/;
/** A run must not speak for another session, use another grant or work in another repository. */
const others = new Set(
  "PROJECT_HUB_GRANT PROJECT_HUB_SESSION CLAUDE_CODE_SESSION_ID CLAUDECODE CLAUDE_CODE_ENTRYPOINT ELECTRON_RUN_AS_NODE GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_PREFIX".split(
    " ",
  ),
);
/**
 * The keys of Hub, Cloudflare and GitHub, by whose they are and what they are, so that one with a new
 * name is among them (B212). Only those three: a project's tests can need a key of anybody else, and
 * Claude Code's own sign-in can be a variable too. `HUB` and `TUNNEL` count at the start alone, since
 * others have those as well, such as Hugging Face. `GIT_CONFIG_KEY_0` is no key but a setting of Git.
 */
const whose =
  /^(?:(?:PROJECT_)?HUB|TUNNEL)_|(?:^|_)(?:(?:CLOUDFLARED?|CF|WRANGLER|GH|GIT(?!_CONFIG))_|GITHUB)/;
const isKey =
  /(?:_|HUB)(?:KEYS?|TOKENS?|SECRETS?|PASSWORDS?|PASSWD|PASSPHRASE|PAT|CODES?|CREDENTIALS?|CRED|GRANTS?)(?:_|$)|_O?AUTH$/;
/**
 * What Hub and GitHub make their keys look like, so that one is known under any name, and also inside of
 * something longer, such as a header or an address. There a letter or a digit can stand right before it,
 * as the end of a `%3A` or of a `\n`. A key in another form, such as Base64, looks like nothing.
 */
const hasOne =
  /(?:(?<![A-Za-z\d-])|(?<=%[\dA-Fa-f]{2}|\\[a-z]|\\u[\dA-Fa-f]{4}))(?:hub_[\w-]{43}|hubsite_publish\.\S+_[0-9a-f]{64}(?!\w)|(?:gh[pousr]|github_pat)_[\w.-]{20,})/;
/** Git stops with an error when one of these is missing that it was told of. */
const ofGit = /^GIT_CONFIG_VALUE_\d+$/;
/**
 * The environment a run gets: the runner's own without API keys and paid providers, so that a
 * run can't become a bill unnoticed (rule 7), and without keys that no run needs, since it neither
 * pushes nor deploys and has a connection to Hub of its own. `left` names the keys and providers
 * taken out, and `unneeded` those other keys.
 */
export function programEnv(from: NodeJS.ProcessEnv, allowKeys: boolean) {
  const env: NodeJS.ProcessEnv = {};
  const left: string[] = [];
  const unneeded: string[] = [];
  for (const [name, value] of Object.entries(from)) {
    // Windows doesn't care how the name of a variable is written.
    const upper = name.toUpperCase();
    if (others.has(upper)) continue;
    if ((keyNames.has(upper) && !allowKeys) || clouds.test(upper)) left.push(name);
    else if ((whose.test(upper) && isKey.test(upper)) || hasOne.test(value ?? "")) {
      unneeded.push(name);
      if (ofGit.test(upper)) env[name] = "";
    } else env[name] = value;
  }
  return { env, left: left.sort(), unneeded: unneeded.sort() };
}
