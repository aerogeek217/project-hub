# Architecture

## Executable slice

```
Browser via Vite → origin-local demo storage → React portfolio
Electron renderer → isolated preload → main process → core list and save → SQLite
Node service (one request per process) ────────────────↗
```

The workspace has one root dependency graph and build. apps/web owns rendering and local filters. apps/desktop owns the window, sender checks and user data path, including named profiles for preview builds (ADR 0045). apps/service owns argument and stdout handling. packages/contracts defines strict Zod messages. packages/core owns queries and ports. packages/sqlite implements storage. The root build bundles the Node entry points and an inspection worker as CommonJS for sandboxed preload compatibility. The renderer is a relative-path Vite build. No dev server ships with desktop.

Only composition roots import adapters. Core may depend on contracts, never on Electron, host paths or provider SDKs. The browser reads fixtures only in HTTP development without a bridge. The production file page fails closed if preload fails. No server listens for remote calls. See [API](API_SPEC.md) and [storage](DATA_MODEL.md).

## Evolution

Keep vertical slices small. Add these packages at the first consumer.

| Boundary | Owns | Forbidden shortcut |
|---|---|---|
| platform | Windows and macOS paths, file identity, clocks, shell launch, credential vault | Concatenating a shell command in React |
| integrations | Read-only Git and Octokit adapters, import normalization | Running hooks or feeding remote text into policy |
| inference | Provider adapters, context selection, usage reservation and reconciliation | Provider-specific persisted business types |
| tools | Registry, approval verifier, restricted child processes, validation | Executing a manifest on discovery |
| pipelines | Immutable definitions, run ledger, scheduling | Granting itself tool permissions |
| CLI and MCP apps | Explicit identity and versioned calls to core | Direct SQL or unrestricted filesystem methods |

Use a dedicated owner process before background indexing or concurrent writes. Explore supervised stdio first. A persistent multi-client broker needs an authenticated, per-user Windows transport and crash recovery. Keep read models serializable. Queue expensive parsing, rendering and hashing in bounded isolated workers. Support cancellation and restart via durable checkpoints. Enforce domain invariants and grants again at the owner regardless of client.

## Risks and open decisions

| Risk | Interim control | Decision point and evidence |
|---|---|---|
| Electron and Node ship distinct SQLite engines | Exercise both, no native extensions | Before bulk operations compare migrations, FTS tokenization and backup restore across runtimes. |
| Synchronous reads stall UI and full snapshots grow | Small catalog, synchronous writes | 10,000-project benchmark in ADR 0005. Discovery uses a worker capped at 20 seconds and 3,000 directories. At most 500 eligible matches enter each review. The owner resolves folder roles before exposing import IDs. Keep full portfolio pagination open before bulk imports. |
| Removable drives, case, UNC and junction aliases | Store references separately | Use device and directory IDs as hints. Reject UNC and junctions. See [ADR 0006](docs/adr/0006-locations.md). Test physical removable media before release. |
| Concurrent offline clients and stale edits | Revision checks and atomic transactions | Electron main owns desktop writes. See [ADR 0008](docs/adr/0008-work.md) for the race test, 30-minute lease and recovery rules. |
| Model cost, disclosure and prompt injection | Live housekeeping off by default | Offline drafting stays local. Native approval and user-bound key protection (Windows DPAPI or the macOS Keychain) apply to optional housekeeping. See [ADR 0020](docs/adr/0020-provider-settings.md). |
| Native tools may escape declared scope | Deny by default | C05 uses a single fixed action under [ADR 0007](docs/adr/0007-launches.md). Decide sandbox and signing policy before expanding to P02. |
| Shipping unsigned binaries and backups | CI artifacts for testers only | Before release decide certificate owner, recovery keys, backup retention and update trust. |

See [portfolio](docs/adr/0005-portfolio.md), [recovery](docs/adr/0003-recovery.md), [writes](docs/adr/0004-project-writes.md) and [ADRs](docs/adr/0001-foundation.md). Record changes in superseding ADRs with evidence.

[ADR 0026](docs/adr/0026-agent-sessions.md) extends the local channel with named, opt-in owner sessions. Electron main owns the grant registry, agent-specific scan state, shared command handlers and the bounded activity list. Neither renderer nor client can approve its own grant.

[ADR 0035](docs/adr/0035-built-in-session-reader.md) adds a built-in harness reader. packages/core maps Claude Code and Codex session files to the ADR 0028 projection; packages/platform reads the files with bounded, link-refusing reads; Electron main polls it beside Agent Lookout and merges the two. The renderer still sees only the validated snapshot.

[ADR 0036](docs/adr/0036-answer-permission-requests.md) lets Claude Code's PermissionRequest hook reach Hub. The bundled `hook.cjs` runs under Hub's own runtime and talks to a signed channel in packages/platform. Electron main holds each request in the inbox gate of ADR 0032 and re-reads the registry entry of ADR 0035 before answering. The renderer only lists and decides held requests.

[ADR 0039](docs/adr/0039-workflow-guide-over-mcp.md) keeps the agent workflow guide in packages/core. The client sends it as MCP instructions and from `standard`, and the context folder's README is built from the same sections.

[ADR 0040](docs/adr/0040-inert-markdown.md) renders Markdown in long text fields. apps/web uses the `marked` tokenizer only and maps its tokens to React elements, so raw HTML stays text, links never navigate and images never load.

[ADR 0041](docs/adr/0041-agent-attribution-and-compact-replies.md) threads the grant's agent name from packages/core's client dispatch and the desktop `work` and `save` handlers into history, and summarizes the project in `desktop` replies. Schema 17 marks the new history shape.

[ADR 0038](docs/adr/0038-remembered-agent-access.md) lets a named desktop app keep full access across restarts. Electron main keeps its secret in an owner-only file and reopens its channel with the same secret and agent ID at start; the client reads the file with `--grant-file` and runs under Hub's own runtime. packages/core builds the setup text for each app.

[ADR 0037](docs/adr/0037-context-folder.md) adds a generated context folder. packages/core turns the catalog into pages, packages/platform writes them against a manifest of hashes, and Electron main decides when. The catalog stays the only record; nothing reads the folder back except the handoff drop box, which only lists and reads notes into the inbox.

[ADR 0044](docs/adr/0044-owner-workflow.md) adds evaluation images in `_hub`, beside the context folder (B61). packages/core reads an image's type and size from its header and decides what cleanup removes; packages/platform makes a project's folder there, reads one image by project key and name and sweeps `_hub`, with the docs reader's link-refusing checks; packages/sqlite keeps an image beside the covers. Electron main's picture desk places `_hub` for the profile, gives an agent the folder, reads what a `review` or `decide` names, runs the cleanup on a schedule, all in one queue, and answers the window on `portfolio:images`, by an image's place in a request and never by path. apps/web asks for one picture at a time, draws it on a canvas and lets go of the bytes and the decoded picture; packages/core has the rules for how pictures pair up, fit and read in words, and the line they wait in.

[ADR 0044](docs/adr/0044-owner-workflow.md) reads a project's docs from its linked folders (B66). packages/core decides which Markdown files count, groups an index by folder and searches indexes; packages/platform indexes and reads them with bounded, link-refusing reads and never writes. Electron main builds each index in the inspection worker, keeps it in memory per project and answers only the window, on `portfolio:docs`, with opaque document IDs and paths inside the linked folder. apps/web shows them on Docs through the inert Markdown component and searches them from the palette, only in projects whose Docs were opened and in the open project.

[ADR 0044](docs/adr/0044-owner-workflow.md) adds typed requests (B60). A request is a field on an item's history entry, so replay, backup and export handle it like any other work. packages/core derives requests from history, decides who may settle one and which closes an agent may make, and composes a write that needs several entries; packages/sqlite stores those entries in one transaction. The owner answers over the existing `portfolio.work` channel. An answer waits five seconds in the window's memory, in an outbox in packages/core that never stores it, before anything is sent.

[ADR 0044](docs/adr/0044-owner-workflow.md) also adds a reader for pull requests (B67). packages/core matches them to work and words the result; packages/platform sends bounded GETs to GitHub for the repository the owner linked, without a key for a public one and with its account's key for a private one. Electron main seals those keys with the operating system, as it does the AI keys, and gives one out only to that reader, for one read. It also keeps the owner's permission and what was last read in one file of the profile, decides when a read may start, and answers only the window, on `portfolio:pulls` and `portfolio:githubKeys`. No reply holds a key. The window shows the pull requests beside a check, an item and the project page's panel (apps/web/Pulls.tsx), and the permission and keys in a project's Git and GitHub (apps/web/PullSettings.tsx). The owner's words for prompts, problems and making a key are in packages/core.

[ADR 0044](docs/adr/0044-owner-workflow.md) adds requirements as well (B62). A requirement is an entry in the project's history and its links are on the items, so replay, backup and export handle both like any other work. There is no new IPC channel: the owner's writes are actions of `portfolio.work`. packages/contracts/requirements.ts holds the record, its limits and its actions. packages/core/requirements.ts reads the history once per project and works out keys, status, who put work in play and which piece would finish a requirement. It imports nothing that writes: the write rules in packages/core/work.ts and requests.ts ask it. For the owner, packages/core/checks.ts gathers the open checks on a requirement's work into one, wholeCheck.ts and wholeAnswer.ts word it and its answer, and requirementPage.ts does so for the map, the panel, the form and Triage. For agents, requirementTools.ts words what the client tools give and take. The answer to a check of a whole requirement goes through the same outbox as any answer (B60), and drafts.ts keeps what the owner has typed or ticked for one and not sent, in the window's memory, and moves it when checks join or split. Everything else the owner writes on the project page goes through packages/core/sends.ts, one write after the other. A write whose reply was lost goes once more under its own ID, so the store says whether it was saved. What is typed in a form stays in the window's memory until it is saved (packages/core/requirementForms.ts). The screens are apps/web/Requirements.tsx and apps/web/WholeCheck.tsx.
