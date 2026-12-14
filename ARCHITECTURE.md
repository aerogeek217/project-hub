# Architecture

## Executable slice

```
Browser via Vite → origin-local demo storage → React portfolio
Electron renderer → isolated preload → main process → core list and save → SQLite
Node service (one request per process) ────────────────↗
```

The workspace has one root dependency graph and build. apps/web owns rendering and local filters. apps/desktop owns the window, sender checks and user data path. apps/service owns argument and stdout handling. packages/contracts defines strict Zod messages. packages/core owns queries and ports. packages/sqlite implements storage. The root build bundles the three Node entry points as CommonJS for sandboxed preload compatibility. The renderer is a relative-path Vite build. No dev server ships with desktop.

Only composition roots import adapters. Core may depend on contracts, never on Electron, host paths or provider SDKs. The browser reads fixtures only in HTTP development without a bridge. The production file page fails closed if preload fails. No server listens for remote calls. See [API](API_SPEC.md) and [storage](DATA_MODEL.md).

## Evolution

Keep vertical slices small. Add these packages at the first consumer.

| Boundary | Owns | Forbidden shortcut |
|---|---|---|
| platform | Windows paths, file identity, clocks, shell launch, credential vault | Concatenating a shell command in React |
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
| Synchronous reads stall UI and full snapshots grow | Small catalog, synchronous writes | 10,000-project benchmark in ADR 0005. Before discovery move heavy work off main and choose cursor and latency targets. |
| Removable drives, case, UNC and junction aliases | Store references separately | Use device and directory IDs as hints. Reject UNC and junctions. See [ADR 0006](docs/adr/0006-locations.md). Test physical removable media before release. |
| Concurrent offline clients and stale edits | Revision checks and atomic transactions | Electron main owns desktop writes. See [ADR 0008](docs/adr/0008-work.md) for the race test, 30-minute lease and recovery rules. |
| Model cost, disclosure and prompt injection | No live provider | Before A01 define vault, retention, approved context classes and unknown-cost policy. Resolve Anthropic first, evaluate OpenAI, Gemini and local inference with contract tests. |
| Native tools may escape declared scope | Deny by default | C05 uses a single fixed action under [ADR 0007](docs/adr/0007-launches.md). Decide sandbox and signing policy before expanding to P02. |
| Shipping unsigned binaries and backups | CI artifacts for testers only | Before release decide certificate owner, recovery keys, backup retention and update trust. |

See [portfolio](docs/adr/0005-portfolio.md), [recovery](docs/adr/0003-recovery.md), [writes](docs/adr/0004-project-writes.md) and [ADRs](docs/adr/0001-foundation.md). Record changes in superseding ADRs with evidence.
