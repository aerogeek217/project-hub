# Data model

## Implemented schema v1

The source of truth is packages/sqlite/index.ts. Electron uses catalog.sqlite under app.getPath("userData"). Smoke mode and the default Node process use independent memory databases. HTTP demo fixtures never enter SQLite.

| project column | Storage | Contract |
|---|---|---|
| id | TEXT primary key | Nonempty opaque identifier |
| title | TEXT | Trimmed 1–160 characters |
| category | TEXT | Single nonempty display label during bootstrap |
| status | TEXT CHECK | Active, Planned or Paused |
| brief | TEXT | Plain text, may be empty |

All columns are required in a STRICT table. The API additionally validates lengths and rejects unknown fields. External-content FTS5 project_search indexes title and brief by rowid. Insert, delete and update triggers maintain it. The current UI filters snapshots in memory. Do not VACUUM or rewrite rowids without rebuilding the index in the same maintenance operation. Adopt a stable integer search key before mutable catalogs.

Opening the adapter obtains BEGIN IMMEDIATE, creates schema on user_version 0, accepts 1 and rejects unknown versions. Closing on failure rolls back. Treat only application-owned new files as migration targets. Future migrations must back up first, advance one version transactionally, rebuild derived data and verify foreign keys and integrity before committing. Never downgrade in place.

## Target relationships, unimplemented

Use opaque immutable IDs, integer revisions, UTC instants and separate local calendar dates for revisit. Preserve original zones where scheduling depends on wall time. Enable foreign key enforcement per connection. Avoid silent cascading loss.

| Aggregate | Children and constraints |
|---|---|
| Project | Add priority, next action, resume conditions and revisit date. Append status_event with actor and before/after in the same transaction. Backfill category into normalized category and project_category. Tag uses a separate many-to-many join. Allow zero folder_ref and repo_ref rows. Store display path, identity hints and availability separately. |
| Launch | Unique name per project and source. Persist source digest, manifest version, validated argv and working directory reference. Grants are separate and expire on content change. |
| Work | Issue has optional parent and milestone, rank, lane, schedule and revision. Epic is an issue kind. Separate directed dependencies. Enforce same project and acyclic structure. Participants join actor by role. One live claim per issue via conditional update or unique index. |
| Knowledge | Versioned document kinds include requirement, decision, design and research. Comments, activity and attachments reference stable owners. Link immutable evidence to source revision. |
| Idea | Template revision, independent conversation, ordered turns and citations. Unique promotion token links original idea to project and extracted children. |
| Inference | Task policy, provider/model ID, context references and redactions, reservation and usage ledger in integer currency subunits. Store vault handle only. |
| Automation | Tool, skill and pipeline versions keyed by ID and version with immutable digest. Run pins version and input hashes. Attempts record grants, actor, validation, metrics and artifacts. |
| Artifact | Managed relative key derived from SHA-256, size, MIME and provenance. References are counted across versions and backups before garbage collection. Never use an imported path as an output destination. |

## Recovery design

Create consistent SQLite snapshots using the backup API, collect referenced immutable blobs and write a versioned checksum manifest last. Keep originals outside the archive unless separately requested. Stage restore in a new directory, reject traversal, links, excessive sizes and missing hashes. Run integrity and reference checks, migrate the copy, then switch with rollback retained. Report missing external paths for manual relinking. Human-readable Markdown complements lossless versioned JSON and managed blobs. Neither export includes secrets or executable grants.
