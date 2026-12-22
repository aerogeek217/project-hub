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

**One write for a start, a stop and a verdict (ADR 0048).** `claim` takes a `note` for the kickoff: session, branch and worktree. `review` takes `release: true` to end the claim in the same write, and `release` takes a `note` for a checkpoint. A review that is sent back returns to Doing with nobody holding it. Its row carries `returned`, with the `revision` of the note that says what to correct, `by`, and `to`, the worker and session it is for. The worker's `queue` lists it too. Inspect it and claim it; any session may. An agent with full access sends a review back through the `work` method with `{type: "return", id, note}`, and closes one with `{type: "close", id, note}` under the rule in the next paragraph. Neither resends the item's fields. `close` is refused as `held` under a hold and as `claimed` over another client's live claim. A request whose reply was lost can be sent again with the same request ID, at the old or the current revision: it returns the first result and writes nothing.

**Questions and checks (ADR 0044, B60, tools level 6).** Two tools join the issue tools, and the app's tools level rises from 5 to 6.

- `decide` asks the owner a question on an item when the agent can't go on without a choice: a one-line `question`, an optional `why`, up to six `options` (each a `title` with optional `for`, `against` and `effort`), the index of the one it would pick as `recommend`, and `default`, what happens if the owner doesn't answer. Asked from an agent's own task, it goes on the owner's work above and names the task as `about`. With `blocks: true` it holds the work until the owner answers. The caller needs a live claim on the item, or asks from the task it holds; that is checked inside the write, so it is refused as `expired` or `claimed` otherwise. Work the owner already holds keeps that hold and the question doesn't block. The reply gives `request` (`id`, `kind`, `for`), `blocks: true` when it holds the work, and `hold` whenever the work is on hold. The request ID is the call's `requestId`.
- `requests` lists a project's requests, open ones first and then the settled ones, latest first, 25 at a time with `next`: questions for the owner (`decide`), work waiting for the owner to check (`verify`) and reviews by a named agent (`review`), each with the item's key and title, who asked and when, the `question`, `blocks`, and `status`, `open` or how it was settled. A settled one carries `settled`: the outcome, who settled it and when, the chosen option's title as `choice`, the owner's `note` (cut past 1,500 characters, with `cut` and `length`), the Decision document's ID, the bug a failed check filed, and `unchecked` when an agent closed the work without the owner's check. Pass `id`, a request ID, to read one in full: everything the agent asked or delivered, the whole note, and the Decision document's title and body. Reads follow `inspect`: a work grant in its own project, or full access with `projectId`. No reply names the grant behind a request.
- `review` of the owner's work goes to the owner to check unless a coordinator reviews it first: it opens the owner's Verify, or a Review by the agent the item names as reviewer, and the reply's `request` says which. Besides `note`, `evidence`, `verification` and `remaining`, it takes `test` (how to try it), `expected` (what the owner should see, up to 2,000 characters), `build` (where to get it, one line of text, never opened) and `concerns`: any of `failed-tests`, `skipped-tests`, `security`, `overrun` and `requirement`. Any concern sends the work to the owner. A review of one of the agent's own tasks still closes it at once and opens nothing, but a concern on it counts for the owner's work above it, so the owner checks that.
- `queue` rows carry `answered` for the questions an agent of the caller's name asked on that item that the owner has answered or dismissed: the `question`, the `outcome`, the chosen option's title as `choice`, the owner's `note` and the `decision` document's ID. Only a grant with write access gets them. A row stays until an agent of that name claims, reports progress on, reviews, releases or hands off the item or the task it asked from, or raises another request on it. A comment doesn't clear it. If the item is in Review, just read the answer: claiming it takes it back from the owner, so do that only when the answer changes the work.
- `queue` rows carry `review` for work in Review with an open Review that names the caller: `request`, the Review's ID, and `by`, who delivered the work. Only full access gets them, and never the agent that did the work. A row stays until that Review is settled or ends.
- A `returned` row from a failed check carries `bug`, with its `id`, `key` and `title`, while that bug is open: a subtask the owner filed under the work for the same agent, which it closes with `review`. The bug shares what the work above it reserves. When its review must go to the owner, because it reports a concern, say, it needs the bug's own claim, and the `expired` refusal says so. A `queue` row on work held by a question names that question in `request`, as `list` does.
- `list` and `inspect` give `request`, the first open request on an item, the question holding it first, and `ownerCheck: true` when the owner marked the item to check it themselves. `inspect` adds `requests`, the latest ten on the item with how each was settled, `bugs`, the open bugs failed checks filed under it, and `unchecked`, with who and when, when an agent last closed it without the owner's check.
- A refusal that the work is held by a question names it in `request`, beside `hold`.

Only the owner answers a question or passes or fails a check, and no agent settles its own request or closes work it did, or work it filed or started by hand before anyone else has worked on it, or work that nobody has started, by editing it from To do to Done. An agent can't move the owner's work to where it would be its own task, move its own finished task among the owner's work, or dismiss an item marked `ownerCheck`. Through the `work` method a full-access agent can add a Review for another agent with `{type: "ask", id, kind: "review", for}`, and the agent a Review names approves it with `{type: "answer", id, request, outcome: "approved"}`, which hands the work to the owner, sends it back with `return` and `request`, or closes it with `close` and `request`. It doesn't claim the work first: that ends the Review. A coordinator with full access may close the owner's work that someone else did, with `close`, when the owner hasn't marked it with `ownerCheck` and neither its latest review nor a task under it reported a concern. Hub records such a close as not checked by the owner; the `work` result says `unchecked: true`. The guide asks coordinators to close only small, low-risk fixes with passing tests, with evidence, and to leave new features, visible changes in behaviour or appearance, and anything touching security or the owner's data to the owner. Everything else is refused as `forbidden`, and too many open requests as `limited` (100 in a project, 10 questions per agent in a project, 3 questions and 4 Reviews on an item). Both carry `why`, the reason in plain words, through the issue tools and through `desktop`, and so does `invalid` when text for the owner holds hidden characters. While the owner has paused agents, `requests` still answers and `decide` fails with `paused`. A level-5 connector gets the `outdated` warning, and its `review` still opens the owner's Verify.

**Pictures (ADR 0044, B61, tools level 7).** An agent can show the owner a change instead of describing it. One tool joins the issue tools, and `review` and `decide` take `images`.

- `images` gives `folder`, the full path of the project's own folder in `_hub`, which Hub makes when it is missing, and `limits`: the `count` of pictures one call can name, the `bytes`, `side` and `pixels` of each, the `nameLength`, and the `types`. It needs write access, because the path holds the owner's user name, and it still answers while agents are paused.
- The agent saves PNG, JPEG or WebP files straight into that folder, never into the project and with no private data in them. It takes the before picture before it changes anything.
- Every agent on a project saves in the same folder, so a file is named for the item it is for: the item's key, a hyphen and the rest, such as `PS-12-after.png`, in any letter case. An earlier key of the item counts too, and for a `decide` asked from a task, the key of the issue the question lands on. Hub refuses any other name, before it reads a file, and says what to call it.
- `review` and `decide` name the files as `images`: up to 12, each with `name`, the file name only, and if it helps `side`, `before` or `after`, and `pair`, a label of up to 80 characters. One before and one after with no label are a pair. With several pairs both halves carry the same label. On a picture without a side the label is its caption. In a `decide`, use the option's title, or a short form of it, as the label.
- Hub reads each file at once. If it can't use one it refuses the whole write as `invalid`, records nothing, and says in `why` what is wrong with each and where the folder is. If the folder itself can't be used, `images` answers `unavailable` with a `why`, and the write goes through without images. When the disk doesn't answer within 20 seconds, or a cleanup is still running, both answer `unavailable` with a `why`, and nothing is recorded: try again, or send it without images. A retry with the same request ID returns the first result, also after the files have gone.
- Don't change a file after naming it: the owner is told that it changed. Save a new one under a new name and send the review again.
- A review of one of the agent's own tasks takes no images, since nobody would see them. Name them in the review of the work above it.
- `requests` with `id` gives the `images` of a request by `name`, `side` and `pair`, so a reviewer can open them in the folder `images` gives. If the project's key has changed since, an image also carries `folder`, the name of the folder it is in beside that one, and the request an `imagesNote` that says so.
- Hub deletes a picture a week after the check or question it is for is settled, and one that was never named 30 days after it last changed.
- The `work` method takes no images and no `keep`: Hub supplies the folder and the digest itself, and only the owner keeps a picture.

A level-6 connector gets the `outdated` warning and works as before, without pictures.

**Letting a sandboxed agent save pictures.** Some hosts stop an agent from writing outside the project. Allow only `_hub`, the folder above the one `images` gives: `~/Project Hub/_hub`, or `~/Project Hub (<name>)/_hub` for a named profile. That lets the agent read and change the pictures of every project there, not only its own. To keep it to one project, allow that project's folder instead, and again whenever its key changes. Have the agent call `images` once first, so that the folder is there: on Linux, Claude Code ignores a folder that doesn't exist yet. We read these settings in each product's own documentation on 22 December 2026 and haven't tried them in the products.

- **Claude Code:** add the full path to [`permissions.additionalDirectories`](https://code.claude.com/docs/en/settings-reference#permissions-additionaldirectories) in `~/.claude/settings.json`. It covers the file tools and sandboxed commands alike. To allow it for sandboxed commands only, use [`sandbox.filesystem.allowWrite`](https://code.claude.com/docs/en/settings-reference#sandbox-filesystem-allowwrite) instead.

  ```json
  {"permissions":{"additionalDirectories":["/home/ann/Project Hub/_hub"]}}
  ```

- **Codex:** with `sandbox_mode = "workspace-write"`, add the full path to [`writable_roots`](https://learn.chatgpt.com/docs/config-file/config-reference) in `~/.codex/config.toml`.

  ```toml
  [sandbox_workspace_write]
  writable_roots = ["/home/ann/Project Hub/_hub"]
  ```

  Codex's newer [permission profiles](https://learn.chatgpt.com/docs/permissions), chosen with `default_permissions`, don't combine with those keys. In a profile of your own, add the folder under `[permissions.<name>.filesystem]` as `"/home/ann/Project Hub/_hub" = "write"`.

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
| list | Optional offset | Check project revision and dependencies. Each row gives `claimedUntil`, `mine`, `expired` for a lapsed lease, `holder` (name and session) for a live one, `worker` and `handedTo` after a handoff, `tier` (`owner` or `agent`) and the `parent` key. A row that cannot be started carries `blockedBy`, the unmet prerequisites as key and stage, with `held` on one that is on hold, or `hold`, the owner's reason, which a task also gives for a hold on the work above it, or `reservedBy`, the items that hold what it writes. `resources` is what an item writes and `reserved: true` marks one that holds them now. The reply gives `scopeRequired: true` when the project requires resources before a start. A row with `returned` was sent back from review and waits for a claim. `request` is the first open request on the item (`id`, `kind`, `for`), and `ownerCheck: true` marks an item the owner checks themselves, which no agent may close (B60) |
| inspect | id or key, before (optional), revision (optional) | Read scope, acceptance, the same holder, `tier`, `parent`, `blockedBy`, `hold`, `resources`, `reserved`, `reservedBy`, `request` and `ownerCheck` fields as list, `retests` with each candidate, `candidate` when the item's last review delivered one, `recheck` on a retest that names another candidate, the last four notes with time, author and the writer's `session`, up to 50 `tasks` (key, title, stage) and the `rollup` counts (done, inWork, blocked, toDo, total). `requests` gives the latest ten requests on the item, `bugs` its open bugs from failed checks, and `unchecked` an agent's close without the owner's check (B60). A note longer than 1,500 characters is shortened and carries `cut: true` and its `length`. Pass `revision`, that note's revision, to get it whole as `note`, without the rest of the item |
| idea | expectedRevision, title, note (optional) | Suggest an idea. It waits in the owner's triage until accepted or dismissed and never counts as planned before that. The request UUID becomes its ID and the reply includes its key and `suggestion: "open"`. |
| issue | expectedRevision, title, scope, acceptance, dependencies, retests (optional), resources (optional) | File a finding outside the issue you hold, such as a bug or a follow-up, for the owner's triage. It counts as planned only once the owner accepts it, and the reply says `suggestion: "open"`. Never file an issue for a step of your own work. Use an empty array if independent. The request UUID becomes the issue ID. The reply includes its key. Dependencies accept IDs or keys. Each must be Done before the issue starts. `retests` lists the dependencies the issue only retests, each as `dependency` and `candidate`: one line of up to 200 characters, such as a full commit ID or a digest. Those are met in Review. `resources` lists up to 32 paths or names the work writes, without `*`, `?` or `..`; an empty array for read-only work. |
| claim | expectedRevision, id, resources (optional), note (optional) | Obtain a 30-minute lease before work, and reserve the issue's resources until it is Done. `resources` replaces the issue's list in the same write, and `note` records a kickoff note on it. Write replies give `stage` and `claimedUntil`. Refused as `blocked` with `blockedBy`, as `held` with `hold`, as `reserved` with `reservedBy`, or as `unscoped`. Prerequisites, the hold and the resources are checked on every claim, including one that takes up work already in Doing. A task and the work above it share their resources unless another session holds a live claim on one of them. A task under work another session holds is refused as `claimed`. A hold refuses new claims beneath it, except by the session holding the live claim on the held item. A live claim already in hand keeps working: its holder can progress, review, release, and add or close tasks beneath the item it holds, as long as that claim sits at or below the held item. |
| task | expectedRevision, parent (ID or key), title, note (optional), dependencies (optional) | Add a step of your own work under the issue you hold, or under one of its subtasks. Your session needs a live claim on the parent or the work above it, and nobody else may hold a claim there, so once the owner takes the issue back no more tasks go under it. A hold refuses new claims beneath it, except by the session holding the live claim on the held item. A live claim already in hand keeps working: its holder can progress, review, release, and add or close tasks beneath the item it holds, as long as that claim sits at or below the held item. Otherwise the reply is `held` with the hold's reason. The owner sees tasks as a count on the issue. The reply gives the task's key, `stage` and `parent` |
| progress | expectedRevision, id, note | Record changes, checks, blockers and next action |
| review | expectedRevision, id, note, evidence, verification, remaining, release (optional), candidate (optional), test, expected, build, concerns and images (optional) | Submit findings, a commit or artifact reference, results including skipped checks, and residual risk. An issue moves to Review and goes to the owner to check, or to the agent it names as reviewer first; the reply's `request` names the check. `test`, `expected` and `build` say how to check it, and `concerns` send it to the owner (B60). `images` shows the change, by the names of files in the folder `images` gives (B61). Release it after, or pass `release: true` to end the claim in the same write. `candidate` records the exact commit or digest delivered, which retests of the issue are tied to. Your own task closes to Done at once, with no release: its claim and reservation end, `release` changes nothing more, and `candidate` is recorded as on any review. A concern on it sends the work above it to the owner |
| handoff | expectedRevision, id, kind, recipient, note | Give the next worker context and release |
| release | expectedRevision, id, note (optional) | End the lease after review or before stopping. `note` records a checkpoint in the same write. The stage does not change |
| queue | None (full access may pass projectId) | Read the open items the owner dispatched to you, reviews returned to you for corrections (`returned`, with the revision of the reason, the session it is for and the `bug` a failed check filed), items with the owner's answers to your questions (`answered`) and work in Review that waits for your review (`review`, full access), oldest first, with project, revision, key, stage, lane, open blockers, `hold` when the item is on hold, with the question holding it as `request`, and lease. Claim one before working on it, but not to review it. An older Hub answers `invalid`. |
| decide | expectedRevision, id, question, default, why, options, recommend, blocks and images (optional) | Ask the owner when you can't go on without a choice: two to four options, the one you'd pick, and what happens by default. `blocks: true` holds the work until the owner answers; you need a live claim on the item, or ask from the task you hold. The reply gives `request`, `blocks` and `hold`. Refused as `limited` past the open-request limits and `paused` while agents are paused (B60) |
| requests | id (optional), offset (optional) | List the project's requests, open ones first, with how each was settled, or with `id` read one in full, with the owner's whole answer, the Decision document and the names of its pictures. Answered while paused (B60) |
| images | None (full access passes projectId) | Get the folder to save pictures in for the owner, and the limits. Needs write access. Answered while paused (B61) |

Close your own tasks with review. Only close the owner's issues through a full-access session, under the coordinator rule above. Standard, list, inspect, queue, requests and images may omit requestId. While the owner has paused agents, reads still work and every write or confirmation request fails with `paused` (CLI exit code 5); wait and retry later with the same inputs. Use the current project revision and a new request UUID on every mutation. Keep identical retries on the same grant. Agents must refresh on conflicts and stop if access expires. These rules govern tracking only. They never authorize work outside the user's instructions.
