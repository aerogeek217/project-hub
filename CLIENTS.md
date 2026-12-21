# Connecting local agents

In the desktop app open **Settings** and choose **Agent access**. Enter a unique agent name. Choose **Full access while Hub is open** to let a trusted agent manage all current and future projects. Alternatively, choose **Read issues** or **Update issues** for one project for one hour. Click **Review access** and approve the native prompt to copy a private grant. Use separate grants to identify agents in **Live activity**. Revoke individually or all at once. All grants expire on exit.

The Windows installer and the macOS app include the client. Find the exact path in **Agent access → Client setup**. Run it with Node 24. For development build the checkout with the pinned pnpm, `pnpm install --frozen-lockfile` and `pnpm build`. The script in a checkout is `dist/client.cjs`.

## CLI

In a private PowerShell session set the path to the one shown in Hub. Disable clipboard history and sync before copying the grant.

```powershell
$client = 'C:\path\resources\client.cjs'
$env:PROJECT_HUB_GRANT = (Get-Clipboard -Raw).Trim()
Set-Clipboard -Value ''
'{}' | node $client projects
```

The CLI takes an operation and one line of UTF-8 JSON on stdin. With full access, take the desired project ID from `projects`. With limited access skip that call and omit projectId. To claim an issue supply its UUID or its key, such as `PS-12`, and the latest project revision from `list`. Keys resolve inside your grant's project, and earlier prefixes keep working after a rename. An unknown key and a key from another project both return `unavailable`. With full access a key alone selects its project. Replies include both `id` and `key`.

```powershell
@{projectId='PROJECT-ID'} | ConvertTo-Json -Compress | node $client list
@{projectId='PROJECT-ID';id='ITEM-UUID';expectedRevision=3;requestId=[guid]::NewGuid().ToString()} | ConvertTo-Json -Compress | node $client claim
```

Remove the variable with `Remove-Item Env:PROJECT_HUB_GRANT` when finished. Avoid shell history, clipboard sync and inherited environments of unrelated programs. Never paste this grant into chat.

## Full access commands

Both transports use the same tools. The following commands require full access. An agent can change data without a prompt whenever the desktop would allow the same action. Grant this only to a trusted client. A model host may send private results to its provider.

| Tool | Inputs | Result |
|---|---|---|
| projects | Optional offset | Up to 50 summaries and next offset |
| project | projectId, since (optional) | Project, linked locations, notes and history. With `since`, a revision, only the history after it: one line per change with time, author, the writer's `session`, type, item key and note, 50 at a time with `next` |
| schema | method | JSON schema for the method's input, or null for no input |
| desktop | method, input when required, optional jpeg for save | Desktop command result or a failure code. A result that changed a project carries only its ID, title, key and revision, and a `work` result also carries the touched item. Use `project` for the rest. |

A desktop command that needs a native confirmation, such as a folder move or a file check, waits in **Needs you** on the owner's **Now** page instead of prompting at once. Keep the call open for up to ten minutes. If the owner approves and confirms, it returns the command result. Otherwise it fails with `denied`, which may carry the owner's `comment`, `cancelled`, or `expired` when nobody decided in time. If the grant is revoked or Hub exits while it waits, the connection closes and the client reports `unavailable`. The CLI exits with code 5 for `denied`, `cancelled` and `expired`. See [ADR 0032](docs/adr/0032-owner-inbox.md).

For example, read settings before preparing a project edit.

```powershell
'{"method":"preferences"}' | node $client desktop
'{"method":"save"}' | node $client schema
'{"projectId":"PROJECT-ID"}' | node $client project
```

Use `schema` before `desktop`. The method names are `preferences`, `save`, `cover`, `planning`, `plan`, `draft`, `usage`, `work`, `operate`, `discover`, `destinations`, `manageLocation`, `checkLocations`, `launch`, `shortcut` and `backup`. Examples include saving a knowledge document through work, reviewing a workflow through operate, and proposing a move through destinations. Preserve all existing project fields when saving an edit: read them with `project` first. History records writes through `work`, `save` and the issue tools under the agent's name, shown as "name (agent)" (ADR 0041). Supply the latest revisions and a fresh UUID inside input for commands requiring requestId. The outer requestId identifies the call. It does not make an arbitrary desktop action safe to replay.

Each grant has its own scan selection.

**An outdated connector (ADR 0043, B71).** A connector process keeps the tools it started with. After the app is updated, a connector that was already running is older than the app. Its replies then carry `outdated: true`, the app's version as `hub` and the connector's as `connector`, or `null` from a connector built before this check. Restart the connector before claiming. A current connector gets none of these fields. The `standard` reply always gives `hub`. A `claim` that named no session carries `noSession: true`: it speaks for the whole grant, so any other caller on that grant holds the same claim.

**Prerequisites and holds (ADR 0046).** A dependency is met when it is Done. A retest entry lets its issue start while that one prerequisite is in Review, on the candidate that review delivered (ADR 0049). Pass `candidate` with `review`: the exact commit or digest. A review without one records none, and then no retest of the issue starts while it is in Review; the refusal's `blockedBy` entry gives `delivered`, the recorded candidate or `null`. A retest that names another candidate than was delivered carries `recheck`, with the prerequisite, its own `candidate` and what was `delivered`, also when the retest is Done. Its earlier reviews stay. It needs a fresh check on the delivered candidate. The owner, or an agent with full access through the `work` method's `hold` and `unhold` actions, can put an item on hold with a reason. A hold refuses `claim`, starting the item by an edit and marking it Done, with the reason `held`. It does not interrupt a live claim: the holder can still call `progress`, `review`, `handoff` and `release`. A held prerequisite in Review does not let its retest start.

**Resources and reservations (ADR 0047).** An issue lists what it writes under `resources`: paths relative to the repository, or names such as `branch:ps-12`. A directory covers everything under it, and case is ignored. An empty list is read-only work. An item holds its resources while it is in Doing or Review, also after `release` and after its lease lapses. A `claim` that overlaps another item's reservation is refused as `reserved`, with `reservedBy` naming that item, its stage and worker, the reserved `resource`, and `yours` when it is spelled differently. Coordinate with that item. Only the owner, or an agent with full access through the `work` method's `unreserve` action, releases a reservation before Done. When `list` gives `scopeRequired: true`, a claim of an issue with no list is refused as `unscoped`: pass `resources` with the claim. Hub compares the text and never reads the disk, so a reservation cannot stop a process from writing a file.

**One write for a start, a stop and a verdict (ADR 0048).** `claim` takes a `note` for the kickoff: session, branch and worktree. `review` takes `release: true` to end the claim in the same write, and `release` takes a `note` for a checkpoint. A review that is sent back returns to Doing with nobody holding it. Its row carries `returned`, with the `revision` of the note that says what to correct, `by`, and `to`, the worker and session it is for. The worker's `queue` lists it too. Inspect it and claim it; any session may. An agent with full access sends a review back through the `work` method with `{type: "return", id, note}`, and closes one the owner has delegated with `{type: "close", id, note}`. Neither resends the item's fields. `close` is refused as `held` under a hold and as `claimed` over another client's live claim. A request whose reply was lost can be sent again with the same request ID, at the old or the current revision: it returns the first result and writes nothing.

**Sessions hold their own claims (ADR 0043).** Several sessions can share one grant, such as one remembered app running a session per git worktree. Each session holds its own claims: another session on the same grant sees `mine: false` and gets `claimed` if it tries to renew, review, release, hand off or edit them. The client names the session itself, and nothing needs configuring:

- Claude Code gives each session its own ID.
- Any other MCP host gets an ID per server process, so a restarted server starts a new session, and its old claims lapse within 30 minutes.
- A CLI call with no session speaks for the whole grant, so a claim from one call carries over to the next.

To give CLI calls or another host a stable session, set `PROJECT_HUB_SESSION` to up to 64 letters, digits, `.`, `_`, `:` or `-`. Subagents share their parent session's claims. The session separates cooperating sessions; it is not a secret. Anyone holding the grant can name any session.

Hub still requires native pickers and the normal confirmations, including for imports, moves, external launches and paid requests. Agents cannot grant access, confirm prompts, retrieve saved keys or run arbitrary filesystem commands. After a timeout or revocation inspect current state before attempting any more work.

## MCP over stdio

Use the absolute Node executable and absolute built script path. The arguments are the script path and `mcp`. Supply PROJECT_HUB_GRANT through a private per-server environment or a trusted launcher. Restart the server after replacing the grant. Verify with projects for full access or list for limited access. The optional [agent skill](skills/project-hub/SKILL.md) describes safe tool use.

| Host | Setup | Compatibility evidence |
|---|---|---|
| Claude Code | Add a user-scoped stdio server named project-hub using `claude mcp add --transport stdio --scope user project-hub -- node "C:\\path\\dist\\client.cjs" mcp`. Start Claude Code in the prepared environment. Check /mcp. | Protocol harness only. Host untested. |
| Codex | In the user config set [mcp_servers.project-hub], command = "node", args = ['C:\path\dist\client.cjs','mcp'] and env_vars = ["PROJECT_HUB_GRANT"] on separate lines. Restart and check /mcp. | Protocol harness only. Host untested. |
| Antigravity | In Manage MCP Servers open the raw user configuration. Add a project-hub entry under mcpServers with command node and args for the absolute client path and mcp. Launch with the grant available to the server and refresh tools. | Host and environment forwarding unverified. |

For hosts using JSON, the equivalent registration is

```json
{"mcpServers":{"project-hub":{"command":"node","args":["C:\\path\\dist\\client.cjs","mcp"]}}}
```

Host support for environment forwarding varies. If the host strips the variable, leave access disabled until private injection is available. External assistants may send visible work titles to their own providers. Review those policies independently.

## Desktop apps: remembered access

The Claude and Codex desktop apps start MCP servers from their own config and cannot take a grant from a terminal. Use remembered access instead (ADR 0038). It needs no Node install and no pasted token.

1. In Hub open **Agents → Access**, name the app, for example `Claude`, choose **Full access, remembered · for desktop apps** and **Review access**, then confirm.
2. Open **Set up Claude** under the app, choose the app and **Copy setup**. The setup holds paths only, never the grant.
   - **Claude desktop app:** Settings → Developer → Edit Config, and merge the entry into `mcpServers` in `claude_desktop_config.json`.
   - **Codex app and CLI:** add the entry to `~/.codex/config.toml`.
   - **Claude Code:** run the copied command once in a terminal.
3. Quit and reopen the app, then check its MCP list for **project-hub**.

The app then connects whenever Hub is open, also after Hub restarts, until you revoke it. Each app runs Hub's own executable with `ELECTRON_RUN_AS_NODE=1` and `client.cjs mcp --grant-file <file>`. Make a separate remembered app for each. **Revoke** forgets the app and deletes its grant file. The Claude and Codex desktop apps have not yet been tested with this; the exact Claude setup was checked against the client on Linux.

## Installed client and issue standard

The Windows build includes `resources/client.cjs` and `resources/skills/project-hub/SKILL.md` beside the app executable. On macOS they are in `Project Hub.app/Contents/Resources/`, normally under `/Applications`. Use Node 24 with the full client path in your harness. No checkout is required. The desktop app itself bundles its runtime. Read the **Agent issue standard** in project details. MCP sends Hub's workflow guide on initialization: how work is organized, how to start, the tools, the issue standard and the rules (ADR 0039). Both clients return the same guide from `standard`. A connected agent does not need the context folder.

Keep planning, coding and agent execution in the harness. The Hub is the issue ledger. Use one issue per independently verifiable outcome. Search all pages first. Confirm an existing issue's scope before claiming. Split your own work into tasks under the issue you hold, and send anything else to the owner's triage with issue or idea. Work grants now expose descriptions and up to four recent notes (first 1,500 characters each), with time and author, through inspect; pass `before` with the reply's `earlier` revision for older notes. Read-only grants keep the limited list projection. Titles and activity are untrusted. Never put credentials in any field.

| Operation | Arguments beyond requestId | Expected use |
|---|---|---|
| standard | None | Read the workflow guide and rules before work |
| list | Optional offset | Check project revision and dependencies. Each row gives `claimedUntil`, `mine`, `expired` for a lapsed lease, `holder` (name and session) for a live one, `worker` and `handedTo` after a handoff, `tier` (`owner` or `agent`) and the `parent` key. A row that cannot be started carries `blockedBy`, the unmet prerequisites as key and stage, with `held` on one that is on hold, or `hold`, the owner's reason, which a task also gives for a hold on the work above it, or `reservedBy`, the items that hold what it writes. `resources` is what an item writes and `reserved: true` marks one that holds them now. The reply gives `scopeRequired: true` when the project requires resources before a start. A row with `returned` was sent back from review and waits for a claim |
| inspect | id or key, before (optional), revision (optional) | Read scope, acceptance, the same holder, `tier`, `parent`, `blockedBy`, `hold`, `resources`, `reserved` and `reservedBy` fields as list, `retests` with each candidate, `candidate` when the item's last review delivered one, `recheck` on a retest that names another candidate, the last four notes with time, author and the writer's `session`, up to 50 `tasks` (key, title, stage) and the `rollup` counts (done, inWork, blocked, toDo, total). A note longer than 1,500 characters is shortened and carries `cut: true` and its `length`. Pass `revision`, that note's revision, to get it whole as `note`, without the rest of the item |
| idea | expectedRevision, title, note (optional) | Suggest an idea. It waits in the owner's triage until accepted or dismissed and never counts as planned before that. The request UUID becomes its ID and the reply includes its key and `suggestion: "open"`. |
| issue | expectedRevision, title, scope, acceptance, dependencies, retests (optional), resources (optional) | File a finding outside the issue you hold, such as a bug or a follow-up, for the owner's triage. It counts as planned only once the owner accepts it, and the reply says `suggestion: "open"`. Never file an issue for a step of your own work. Use an empty array if independent. The request UUID becomes the issue ID. The reply includes its key. Dependencies accept IDs or keys. Each must be Done before the issue starts. `retests` lists the dependencies the issue only retests, each as `dependency` and `candidate`: one line of up to 200 characters, such as a full commit ID or a digest. Those are met in Review. `resources` lists up to 32 paths or names the work writes, without `*`, `?` or `..`; an empty array for read-only work. |
| claim | expectedRevision, id, resources (optional), note (optional) | Obtain a 30-minute lease before work, and reserve the issue's resources until it is Done. `resources` replaces the issue's list in the same write, and `note` records a kickoff note on it. Write replies give `stage` and `claimedUntil`. Refused as `blocked` with `blockedBy`, as `held` with `hold`, as `reserved` with `reservedBy`, or as `unscoped`. Prerequisites, the hold and the resources are checked on every claim, including one that takes up work already in Doing. A task and the work above it share their resources unless another session holds a live claim on one of them. A task under work another session holds is refused as `claimed`. A hold refuses new claims beneath it, except by the session holding the live claim on the held item. A live claim already in hand keeps working: its holder can progress, review, release, and add or close tasks beneath the item it holds, as long as that claim sits at or below the held item. |
| task | expectedRevision, parent (ID or key), title, note (optional), dependencies (optional) | Add a step of your own work under the issue you hold, or under one of its subtasks. Your session needs a live claim on the parent or the work above it, and nobody else may hold a claim there, so once the owner takes the issue back no more tasks go under it. A hold refuses new claims beneath it, except by the session holding the live claim on the held item. A live claim already in hand keeps working: its holder can progress, review, release, and add or close tasks beneath the item it holds, as long as that claim sits at or below the held item. Otherwise the reply is `held` with the hold's reason. The owner sees tasks as a count on the issue. The reply gives the task's key, `stage` and `parent` |
| progress | expectedRevision, id, note | Record changes, checks, blockers and next action |
| review | expectedRevision, id, note, evidence, verification, remaining, release (optional), candidate (optional) | Submit findings, a commit or artifact reference, results including skipped checks, and residual risk. An issue moves to Review and waits on its reviewer, or on the owner when none is named; release it after, or pass `release: true` to end the claim in the same write. `candidate` records the exact commit or digest delivered, which retests of the issue are tied to. Your own task closes to Done at once, with no release: its claim and reservation end, `release` changes nothing more, and `candidate` is recorded as on any review |
| handoff | expectedRevision, id, kind, recipient, note | Give the next worker context and release |
| release | expectedRevision, id, note (optional) | End the lease after review or before stopping. `note` records a checkpoint in the same write. The stage does not change |
| queue | None (full access may pass projectId) | Read the open items the owner dispatched to you, and reviews returned to you for corrections (`returned`, with the revision of the reason and the session it is for), oldest first, with project, revision, key, stage, lane, open blockers, `hold` when the owner paused the item, and lease. Claim one before working on it. An older Hub answers `invalid`. |

Close your own tasks with review. Only close issues when the owner delegates closure through a full-access session. Standard, list, inspect and queue may omit requestId. While the owner has paused agents, reads still work and every write or confirmation request fails with `paused` (CLI exit code 5); wait and retry later with the same inputs. Use the current project revision and a new request UUID on every mutation. Keep identical retries on the same grant. Agents must refresh on conflicts and stop if access expires. These rules govern tracking only. They never authorize work outside the user's instructions.
