# Architecture

## Executable slice

```
Browser via Vite → origin-local demo storage → React app
Electron renderer → isolated preload → main process → core list and save → SQLite
Node service (one request per process) ────────────────↗
```

The workspace has one root dependency graph and build. apps/web owns rendering and local filters. apps/desktop owns the window, sender checks and user data path, including named profiles for preview builds (ADR 0045). apps/service owns argument and stdout handling. packages/contracts defines strict Zod messages. packages/core owns queries and ports. packages/sqlite implements storage. The root build bundles the Node entry points and an inspection worker as CommonJS for sandboxed preload compatibility. The renderer is a relative-path Vite build. No dev server ships with desktop.

Two more programs come with the desktop app and run only when the owner starts them (ADR 0065). apps/runner starts agent sessions, and talks to Hub over the same channel and with the same kind of grant as any client. apps/turn lets heavy jobs run one at a time, and needs no Hub. Neither is started by Hub, and Hub's core knows neither.

Only composition roots import adapters. Core may depend on contracts, never on Electron, host paths or provider SDKs. The browser reads fixtures only in HTTP development without a bridge. The production file page fails closed if preload fails. No server listens for remote calls. For links from a chat, main starts a small one in packages/platform that only this computer can reach; packages/core says what a request may be, and the page gets a key ([ADR 0066](docs/adr/0066-five-pages.md)). See [API](API_SPEC.md) and [storage](DATA_MODEL.md).

## Evolution

Keep vertical slices small. Add these packages at the first consumer.

| Boundary | Owns | Forbidden shortcut |
|---|---|---|
| platform | Windows and macOS paths, file identity, clocks, shell launch, credential vault | Concatenating a shell command in React |
| integrations | Read-only Git and Octokit adapters, import normalization | Running hooks or feeding remote text into policy |
| inference | Provider adapters, context selection, usage reservation and reconciliation | Provider-specific persisted business types |
| CLI and MCP apps | Explicit identity and versioned calls to core | Direct SQL or unrestricted filesystem methods |

Use a dedicated owner process before background indexing or concurrent writes. Explore supervised stdio first. A persistent multi-client broker needs an authenticated, per-user Windows transport and crash recovery. Keep read models serializable. Queue expensive parsing, rendering and hashing in bounded isolated workers. Support cancellation and restart via durable checkpoints. Enforce domain invariants and grants again at the owner regardless of client.

## Risks and open decisions

| Risk | Interim control | Decision point and evidence |
|---|---|---|
| Electron and Node ship distinct SQLite engines | Exercise both, no native extensions | Before bulk operations compare migrations, FTS tokenization and backup restore across runtimes. |
| Synchronous reads stall UI and full snapshots grow | Small catalog, synchronous writes | 10,000-project benchmark in ADR 0005. Discovery uses a worker capped at 20 seconds and 3,000 directories. At most 500 eligible matches enter each review. The owner resolves folder roles before exposing import IDs. Keep full portfolio pagination open before bulk imports. |
| Removable drives, case, UNC and junction aliases | Store references separately | Use device and directory IDs as hints. Reject UNC and junctions. See [ADR 0006](docs/adr/0006-locations.md). Test physical removable media before release. |
| Concurrent offline clients and stale edits | Revision checks and atomic transactions | Electron main owns desktop writes. See [ADR 0008](docs/adr/0008-work.md) for the race test, 30-minute lease and recovery rules. |
| Model cost, disclosure and prompt injection | Live housekeeping off by default | Offline drafting stays local. Native approval and user-bound key protection (Windows DPAPI or the macOS Keychain) apply to optional housekeeping. Titles need one approval for all. See [ADR 0020](docs/adr/0020-provider-settings.md) and [ADR 0075](docs/adr/0075-suggestions.md). |
| Shipping unsigned binaries and backups | CI artifacts for testers only | Before release decide certificate owner, recovery keys, backup retention and update trust. |

See [finding a project](docs/adr/0005-portfolio.md), [recovery](docs/adr/0003-recovery.md), [writes](docs/adr/0004-project-writes.md) and [ADRs](docs/adr/0001-foundation.md). Record changes in superseding ADRs with evidence.

[ADR 0026](docs/adr/0026-agent-sessions.md) extends the local channel with named, opt-in owner sessions. Electron main owns the grant registry, agent-specific scan state, shared command handlers and the bounded activity list. Neither renderer nor client can approve its own grant.

[ADR 0035](docs/adr/0035-built-in-session-reader.md) adds a built-in harness reader. packages/core maps Claude Code and Codex session files to the ADR 0028 projection; packages/platform reads the files with bounded, link-refusing reads; Electron main polls it beside Agent Lookout and merges the two. The renderer still sees only the validated snapshot. For Antigravity ([ADR 0073](docs/adr/0073-antigravity.md)) the bundled `hook.cjs` writes small records into the profile from its documented hooks, and the same poll reads them.

[ADR 0036](docs/adr/0036-answer-permission-requests.md) lets Claude Code's PermissionRequest hook reach Hub. The bundled `hook.cjs` runs under Hub's own runtime and talks to a signed channel in packages/platform. Electron main holds each request in the inbox gate of ADR 0032 and re-reads the registry entry of ADR 0035 before answering. The renderer only lists and decides held requests.

[ADR 0039](docs/adr/0039-workflow-guide-over-mcp.md) keeps the agent workflow guide in packages/core. The client sends it as MCP instructions and from `standard`, and the context folder's README is built from the same sections.

[ADR 0040](docs/adr/0040-inert-markdown.md) renders Markdown in long text fields. apps/web uses the `marked` tokenizer only and maps its tokens to React elements, so raw HTML stays text, links never navigate and images never load.

[ADR 0041](docs/adr/0041-agent-attribution-and-compact-replies.md) threads the grant's agent name from packages/core's client dispatch and the desktop `work` and `save` handlers into history, and summarizes the project in `desktop` replies. Schema 17 marks the new history shape.

[ADR 0038](docs/adr/0038-remembered-agent-access.md) lets a named desktop app keep full access across restarts. Electron main keeps its secret in an owner-only file and reopens its channel with the same secret and agent ID at start; the client reads the file with `--grant-file` and runs under Hub's own runtime. packages/core builds the setup text for each app.

[ADR 0037](docs/adr/0037-context-folder.md) adds a generated context folder. packages/core turns the catalog into pages, packages/platform writes them against a manifest of hashes, and Electron main decides when. The catalog stays the only record; nothing reads the folder back except the handoff drop box, which only lists and reads notes into the inbox.

[ADR 0044](docs/adr/0044-owner-workflow.md) adds evaluation images in `_hub`, beside the context folder (B61). packages/core reads an image's type and size from its header and decides what cleanup removes; packages/platform makes a project's folder there, reads one image by project key and name and sweeps `_hub`, with the docs reader's link-refusing checks; packages/sqlite keeps an image beside the covers. Electron main's picture desk places `_hub` for the profile, gives an agent the folder, reads what a `review` or `decide` names, runs the cleanup on a schedule, all in one queue, and answers the window on `portfolio:images`, by an image's place in a request and never by path. On the same channel and in the same queue it saves a bug the owner reports with up to four pictures ([ADR 0063](docs/adr/0063-triage.md), B64): packages/core names them, packages/platform writes them as new files and takes them back when the catalog refuses the bug. apps/web asks for one picture at a time, draws it on a canvas and lets go of the bytes and the decoded picture; packages/core has the rules for how pictures pair up, fit and read in words, and the line they wait in.

[ADR 0044](docs/adr/0044-owner-workflow.md) reads a project's docs from its linked folders (B66). packages/core decides which Markdown files count, groups an index by folder and searches indexes; packages/platform indexes and reads them with bounded, link-refusing reads and never writes. Electron main builds each index in the inspection worker, keeps it in memory per project and answers only the window, on `portfolio:docs`, with opaque document IDs and paths inside the linked folder. apps/web shows them on Docs through the inert Markdown component and searches them from the palette, only in projects whose Docs were opened and in the open project.

[ADR 0052](docs/adr/0052-discussions.md) adds discussions (PH-12). packages/core folds a discussion from its entries, decides who may settle one and what each action writes, and turns a window's request into a store call; packages/sqlite keeps the entries in a table of their own and writes a follow-up's item in the same transaction. Electron main answers only the window, on `portfolio:discuss`, and the browser demo runs the same core code over its own storage. apps/web folds the entries it gets with the same functions, and packages/core/topics.ts turns them into the list and the topic that Messages shows (B135). packages/core/toOwner.ts is the one place that decides which messages are written to the owner ([ADR 0074](docs/adr/0074-to-you.md)). packages/core/issueTalk.ts is the one that decides on which issue a topic stands and who has that issue, for agents and the app alike, and packages/core/talkHere.ts turns that into what the panel shows ([ADR 0079](docs/adr/0079-talk-on-the-issue.md)).

[ADR 0053](docs/adr/0053-coordinator-feed.md) adds a feed for the agent that coordinates others (PH-7). packages/core/feed.ts works the events, who each waits on and what settled it out from project history, and stores nothing. The client dispatch answers `feed` and `acknowledge`; packages/sqlite keeps acknowledgements in a table of their own. The window has no part in it.

[ADR 0060](docs/adr/0060-shared-discussions.md) shares one discussion between projects (PH-14). It stays in its own project, with an entry that says who else can read it and from which message. `seenFrom` in packages/core/discussions.ts is the one place that decides what a project can see of it, and packages/core/discussionReading.ts gives agents only what that returns.

[ADR 0059](docs/adr/0059-discussions-in-the-feed.md) brings discussions to whoever they wait on (PH-15). packages/core/discussionInbox.ts works out, for one reader, what waits and what is news, for the agents' feed and queue, for the Inbox and for Messages alike. The catalog keeps only what was given to whom and who follows what. `portfolio.discussionsWaiting` gives the window what waits on the owner in every project.

[ADR 0058](docs/adr/0058-discussions-for-agents.md) lets agents read and write discussions (PH-13). The agent dispatch writes through the same store method as the app's window, with the voice taken from the grant and session. packages/core/discussionTools.ts shapes what agents see. packages/contracts/discussionActions.ts holds what can be written, apart from what is stored, so the agents' contract does not depend on the project's.

[ADR 0061](docs/adr/0061-session-panel.md) shows an open work session in the project's Details, with its controls (PH-5). packages/core/sessionBoard.ts works out how each piece of work stands, and the words for it, for the panel and an item's detail. The countdown runs in the window and writes nothing.

[ADR 0080](docs/adr/0080-the-owners-rules.md) brings the owner's rules to agents (B156). packages/contracts/rules.ts holds the entries and limits. In packages/core, rules.ts works out what counts and what a write adds, rulesDesk.ts what the owner approved here, and rulesText.ts the text agents get. packages/sqlite/rules.ts keeps the entries. apps/desktop/rules.ts answers the window and keeps the digests, and agentRules.ts adds the rules to replies, though not to the runner's own calls, and can only store a suggestion. The connector asks for them as it starts, for a second and a half at most.

[ADR 0062](docs/adr/0062-session-recovery.md) says what a work session keeps through a crash, a sleep and a restored backup (PH-6). tests/recovery.test.ts runs a Hub without its window and real connectors as processes of their own, on a clock from a file, and kills them in the middle of writes.

[ADR 0057](docs/adr/0057-closing-handoff.md) gives a work session a closing handoff (PH-9). packages/core/closing.ts works it out for a given time from history, and nothing stores it. The agent dispatch and apps/web/Session.tsx read the same function.

[ADR 0056](docs/adr/0056-coordinator-alerts.md) adds alerts to that feed (PH-8). packages/core/alerts.ts works them out for a given time from history, assignments and the work session, and stores nothing. stops.ts beside it finds the epics and sessions that have stopped (PH-72), and stopWaits.ts says what each open issue waits for, to the coordinator and on Agents. apps/desktop/agents.ts tells the dispatch whether an agent of a given name has an open grant for the project, and since when agents could work. packages/sqlite keeps which alerts were dealt with.

[ADR 0054](docs/adr/0054-timed-assignments.md) adds timed assignments (PH-3). packages/core/assignments.ts decides what `assign` leaves on an item and works out its cutoff, checkpoints and past workers from the session and the history at a time it is given. work.ts writes them, and the client dispatch adds them to its replies.

[ADR 0055](docs/adr/0055-time-gate.md) stops timed work at its cutoff (PH-4). `timeGate` in assignments.ts says whether an item's time is running, and work.ts asks it inside each claim, start and report, so every path into the catalog meets one rule.

[ADR 0044](docs/adr/0044-owner-workflow.md) adds typed requests (B60). A request is a field on an item's history entry, so replay, backup and export handle it like any other work. packages/core derives requests from history, decides who may settle one and which closes an agent may make, and composes a write that needs several entries; packages/sqlite stores those entries in one transaction. The owner answers over the existing `portfolio.work` channel. An answer waits five seconds in the window's memory, in an outbox in packages/core that never stores it, before anything is sent.

[ADR 0044](docs/adr/0044-owner-workflow.md) also adds a reader for pull requests (B67). packages/core matches them to work and words the result; packages/platform sends bounded GETs to GitHub for the repository the owner linked, without a key for a public one and with its account's key for a private one. Electron main seals those keys with the operating system, as it does the AI keys, and gives one out only to that reader, for one read. It also keeps the owner's permission and what was last read in one file of the profile, decides when a read may start, and answers only the window, on `portfolio:pulls` and `portfolio:githubKeys`. No reply holds a key. The window shows the pull requests beside a check and an item (apps/web/Pulls.tsx), and the permission and keys in a project's Git and GitHub (apps/web/PullSettings.tsx). The owner's words for prompts, problems and making a key are in packages/core.

The display keeps up with the catalog (B141, [ADR 0070](docs/adr/0070-keeps-up.md)). packages/sqlite calls one listener after each commit that wrote something. Electron main then sends `portfolio:changed` to the window, without content and at most ten times a second, and the preload fires it on the page as an event. The page asks `portfolio:list` for what it doesn't have, one read at a time, and packages/core joins that with what it had. A counter in the answer of `portfolio:access`, asked every second, is the net below it. That answer also says who has access and whom Hub has heard from, since a read or four silent hours decide whom finished work waits for without a write (B138). The window's clock moves on every 15 seconds, and at the moment a work session or a claim is over. The answer of `portfolio:access` also counts what was said in Messages for each project, so the window reads topics only where somebody wrote, a few times a second at most. The store reads each project by itself, and names one it can't read instead of stopping. In packages/core what is worked out for a project is kept with that project's object, which a write replaces, so only the project that changed is worked out again.

[ADR 0069](docs/adr/0069-open-a-file.md) lets the owner open a file an agent names (B140). packages/core finds the full paths in a text, for the window and for Electron main alike. Main answers only the window, on `portfolio:place`, which names a saved request and a place in its text.

[ADR 0044](docs/adr/0044-owner-workflow.md) adds requirements as well (B62). A requirement is an entry in the project's history and its links are on the items, so replay, backup and export handle both like any other work. There is no new IPC channel: the owner's writes are actions of `portfolio.work`. packages/contracts/requirements.ts holds the record, its limits and its actions. packages/core/requirements.ts reads the history once per project and works out keys, status, who put work in play and which piece would finish a requirement. It imports nothing that writes: the write rules in packages/core/work.ts and requests.ts ask it. For the owner, packages/core/checks.ts gathers the open checks on a requirement's work into one, wholeCheck.ts and wholeAnswer.ts word it and its answer, and requirementPage.ts does so for the map, the panel, the form and Triage. For agents, requirementTools.ts words what the client tools give and take. The answer to a check of a whole requirement goes through the same outbox as any answer (B60), and drafts.ts keeps what the owner has typed or ticked for one and not sent, in the window's memory, and moves it when checks join or split. Everything else the owner writes in the project's Details goes through packages/core/sends.ts, one write after the other. A write whose reply was lost goes once more under its own ID, so the store says whether it was saved. What is typed in a form stays in the window's memory until it is saved (packages/core/requirementForms.ts). The screens are apps/web/Requirements.tsx and apps/web/WholeCheck.tsx.
