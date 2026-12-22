# Data model

## Implemented schema v29

Schema 32 adds no table (PH-14, ADR 0060). A discussion has two more entries: `share`, with `guest` (`project` and `name`, or null for everyone there) and `from`, a message ID or null, and `unshare`, with the ID of the entry it ends. `by.project`, and `project` on `link` and `followUp`, name the project it was written from when that is another one. The row keeps the discussion's own `projectId`, also for a guest's entry, while a follow-up's item goes into the guest project's history. The index `discussion_share` finds what is shared with a project. In `discussion_receipt` and `discussion_watch` a guest's `reader` is `agent:`, the project's ID, `/` and the name, beside the discussion's own `projectId`. A backup is taken first. To roll back, restore it with the matching build.

Schema 31 adds two tables (PH-15, ADR 0059). `discussion_receipt(projectId, entry, reader, discussionId, revision, at)` keeps when Hub first gave a message or an outcome to a reader, and how far the discussion was then. `discussion_watch(projectId, discussionId, reader, how, revision, at)` keeps who follows or mutes a discussion and from where. `reader` is `owner`, or `agent/` and a name in lower case. What an agent has dealt with goes into `alert_acknowledgement`, with the discussion as `item`. Nothing is converted, and what was written before counts as not yet given out. An export has both tables in discussions.json. A backup is taken first. To roll back, restore it with the matching build.

Schema 30 adds a column, `place`, to `discussion` and a unique index on it (PH-13, ADR 0058). It numbers entries in the order they were stored, over the whole catalog, and stored entries get the order of their rows. It is how an agent reads what is new, and it is never shown. Nothing else is converted. A backup is taken first. To roll back, restore it with the matching build: discussions written since are lost with it.

Schema 29 adds one table, `alert_acknowledgement(requestId, projectId, item, event, agent, client, at)`, for the alerts an agent has dealt with (PH-8, ADR 0056). `item` is the item, or the work session for a `deadline` alert, and `event` is the alert's name, such as `late@2026-12-21T14:20:00.000Z` or `ready@41`. `requestId` is the primary key, and `projectId` with `item`, `event` and `agent` is unique, so the first record stands. The alerts themselves are not stored: they are worked out from history and the clock at each read. A record does not move the project's revision. A request ID used for one is refused for any other write, and the other way round. The table is in backups, and in the export under `alerts` in `acknowledgements.json`. An older build refuses the catalog. Schemas 1 to 28 are backed up first and nothing is converted.

Schema 28 changes no tables. An item can hold an `assignment` (PH-3, ADR 0054): `id`, `session` (the work session), `objective`, `verification`, `minutes` allowed, `checkpoint` and `reassess` in minutes or null, `followUp` (an item ID or null), `assigned` (when it was last made) and `started` (when its time began, or null). The work event `assign` writes it, with `assigned: {from, to}`, the minutes allowed before and after, and the first claim sets `started`. The cutoff, what is overdue, how a claim ended and who has held the item are worked out from the session and the history and are not stored. An older build refuses the catalog. Schemas 1 to 27 are backed up first and nothing is converted. Whether an item's time lets work go on (PH-4, ADR 0055) is worked out at each write and not stored. A `progress`, `review`, `release` or `handoff` entry can now follow a claim that had run out. It holds no lease.

## Schema v27

Schema 27 adds one table, `acknowledgement(requestId, projectId, event, agent, client, at)`, for the events of a project's feed that an agent has dealt with (PH-7, ADR 0053). `requestId` is the primary key, and `projectId` with `event` and `agent` is unique, so an agent has one record for each event and the first one stands. `event` is the revision of a history entry. `agent` is the name the owner gave the agent, and `client` is the grant and session that wrote the row, which no reply shows. The feed is not stored: it is worked out from history. An acknowledgement does not move the project's revision or change its record. A request ID used for one is refused for any other write, and the other way round. The table is in backups and in the export, as `acknowledgements.json`. Schemas 1 to 26 are backed up first and nothing is converted.

## Schema v26

Schema 26 adds one table, `discussion(requestId, discussionId, projectId, revision, record, command)`, for a project's discussions. It has one row for each entry, and rows are only added. `requestId` is the primary key, and `discussionId` with `revision` is unique. `record` is the entry: `id`, `revision`, `at`, `by` (the owner, or an agent's `name`, `grant` and `session`) and one of `start`, `reply`, `acknowledge`, `resolve`, `reopen`, `link` or `followUp` with its fields. `command` is the client and its request, which a retry is compared with. What a discussion shows, such as whether it is open and which outcome stands, is worked out from its entries and is not stored. An entry does not move the project's revision. A follow-up is the exception that also writes work: its item goes into project history as a `create` with the same request ID, in the same transaction. An item holds no link to a discussion; the link is in the discussion. A request ID is used once across discussions and history. Existing projects have no discussions, and nothing is converted. Backups include the table, and a restore checks it. The export writes `discussions.json` and adds each discussion to `projects.md`. Upgrade backs up schemas 1–25 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0052](docs/adr/0052-discussions.md).

## Schema v25

Schema 25 changes no tables. It adds one work event, `session`, for a project's work sessions. The entry holds `act` (`start`, `pause`, `resume`, `extend` or `finish`), an optional `note` and the whole `session` as it then stands: `id`, `revision`, one to ten `objectives`, an optional `coordinator`, `timeZone`, `start` and `end` as UTC instants, `original` (the first deadline and whether it came from `minutes` or `until`), `state` (`running`, `paused` or `finished`) and `finished`. A session belongs to a project and is not an item. It is not the `session` field of schema 18, which names the agent session that wrote an entry. Passing the deadline writes nothing: whether a session is over is worked out from `end`. Existing projects have none, and nothing is converted. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–24 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0051](docs/adr/0051-work-sessions.md).

## Schema v24

Schema 24 changes no tables. It adds two work events. `retest` holds the item with one retest changed and a `retest` record: the prerequisite and its candidate before and after, either of which may be null. `writes` holds the item with its resources set or removed. Neither changes any other field. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–23 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0050](docs/adr/0050-single-field-work-actions.md).

## Schema v23

Schema 23 changes no tables. It stores typed requests (B60): a Decide, a Verify or a Review. A request lives in the project's history on the item it is about. An item event's `raise` opens one, and a later event's `resolve` settles it with an outcome: answered, dismissed, passed, failed, approved, changes, or ended with a reason. Two item events are new: `ask`, which raises a Decide or an extra Review, and `answer`, which settles a Decide or approves a Review. Neither moves the stage. A third, `keep`, is reserved for B61, and nothing writes it yet. An item may carry `check` (the Verify or Reviews open while it is in Review), `heldFor` (the Decide whose question holds it), `found` (the Verify that filed it as a bug) and `ownerCheck` (the owner checks it themselves). An entry may carry `concerns` from its review and `unchecked` when an agent closed the owner's work. Everything else about a request is read from history; nothing else is stored.

One write may now add several history entries, each with the next revision and the same author. Answering a Decide writes the Decision document and then the answer. A Fail with a bug writes the bug and then the return. A Pass writes its follow-ups, then its bug closes, then the close. All of them commit together or not at all. The request ID and its command are stored on the last entry, so a retry of the same request gets the whole write back. Items a write creates this way are checked against the definitions like any other new item.

Backups check two image references reserved for B61, an entry's `work.kept.artifact` and a resolution's `artifacts`, the way they check covers. A request's `images`, also reserved, name a folder, a file and the SHA-256 of the bytes Hub read when the agent named it, so B61 needs no schema change. The export lists each request in plain words: its kind, the item, who raised it, and whether it is open or how it was settled.

Nothing is converted. Work already in Review stays a plain review with no request, and holds and returns read as before. Upgrade backs up schemas 1–22 first. To roll back: a v22 build refuses a v23 catalog, so restore the pre-upgrade backup with the old build. Requests raised after the upgrade are lost, along with everything else written since the backup. See [ADR 0044](docs/adr/0044-owner-workflow.md).

## Schema v22

Schema 22 changes no tables. A work item gains an optional `candidate`: what its last review delivered, one line of up to 200 characters. Only a `review` sets it. A review that names none removes it, and so does an edit that moves the item into Review from another stage. Each review's history entry holds the item as it then was, so earlier candidates stay readable. Whether a retest needs a fresh check is derived by comparing its `retests` entry with the prerequisite's `candidate`; nothing is stored for it. The version bump makes older binaries refuse the new field instead of rejecting it mid-read. Upgrade backs up schemas 1–21 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0049](docs/adr/0049-retest-candidates.md).

## Schema v21

Schema 21 changes no tables. It adds two work events. `return` moves an item from Review to Doing, clears its lease and carries the reason as its note. `close` moves an item from Review to Done and clears its lease; its note is optional. Neither changes any other field. A `claim` or `release` entry may now carry a note. Whether a returned review is still waiting is read from history: the newest `return` of an item with no `claim` after it, while the item is in Doing. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–20 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0048](docs/adr/0048-one-write-transitions.md).

## Schema v20

Schema 20 changes no tables. A work item may carry `resources`, a list of up to 32 entries that each name something the work writes: a path or a name, one line of 1–200 characters, stored with single `/` separators and without `*`, `?` or a `..` segment. An empty list is read-only work, and no list means the scope is unknown. An edit that leaves `resources` out keeps the list, and `null` clears it. An item holds its resources while its stage is Doing or Review. An item may carry `unreserved: true`, which the `unreserve` work event sets to release that reservation by hand; the next claim, a start, or a move to To do or Done removes it. A `scope` work event records whether work in the project must declare its resources before it starts, and the newest one wins. Items from before declare nothing and hold nothing. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–19 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0047](docs/adr/0047-resource-reservations.md).

## Schema v19

Schema 19 changes no tables. A work item may carry `retests`, a list of up to 64 entries that each name one of the item's dependencies and a `candidate`, one line of 1–200 characters. An item may carry `hold`, a reason of 1–500 characters, which only the `hold` and `unhold` work events set and remove. An edit replaces an item's fields and never its hold. A dependency is met when its item is Done. One named in `retests` is also met in Review unless it is on hold. Existing dependencies are not rewritten: they wait for Done from this version on, and reads flag work that started earlier. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–18 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0046](docs/adr/0046-dependency-readiness.md).

## Schema v18

Schema 18 changes no tables. An agent's work entry may carry `session`, the session part of the claim holder that wrote it (1–64 letters, digits, `.`, `_`, `:` or `-`). Only `Agent` entries carry one, and only when the agent's client named a session. A one-shot call speaks for its grant and records none. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–17 first. To downgrade, restore the pre-upgrade snapshot with the matching binary; writes made since the upgrade are lost. See [ADR 0043](docs/adr/0043-session-claims.md).

B59 changes no schema. Whether an item is the owner's work or an agent's task is derived from history, never stored: only a subtask an agent created, under an issue or subtask, that is not a suggestion. An agent created it when Hub recorded its create entry as an agent's, or, for items filed before schema 17, when the item names an agent as its creator. Tier does not pass down: work the owner adds under an agent task stays the owner's. An agent's task is an ordinary create event, closing one is the existing review event with the item Done, and a finding an agent files with `issue` is an open suggestion as in schema 16. A B58 binary reads every B59 write. See [ADR 0044](docs/adr/0044-owner-workflow.md).

## Schema v17

Schema 17 changes no tables. A history entry's `actor` may be `Agent`, with an `agent` name of 1–80 characters taken from the grant or session that made it. The name is present exactly when the actor is `Agent`. The version bump makes older binaries refuse this history instead of rejecting it mid-read. Upgrade backs up schemas 1–16 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. See [ADR 0041](docs/adr/0041-agent-attribution-and-compact-replies.md).

## Schema v16

Schema 16 changes no tables. Work items gain optional `creator` (the agent that created them) and `suggestion` (open, accepted or dismissed), and history gains accept, dismiss and order events. An order event holds the Next up item IDs the owner arranged. The version bump makes older binaries refuse this history instead of misreading it. Upgrade backs up schemas 1–15 first. To downgrade, restore the pre-upgrade snapshot with the matching binary. Changes after the snapshot stay only in the retained profile. See [ADR 0027](docs/adr/0027-focus-view.md).

## Schema v15

Schema 15 adds `project_key(key, projectId, current)` with the upper-case prefix as primary key and at most one current row per project. Retired prefixes stay as rows with current 0, so earlier keys keep resolving and no other project can take them. Upgrade backs up schemas 1–14, then assigns prefixes to existing projects in creation order from their titles' initials. Project fields gain an optional `key`. A change records it in history like other fields, and a save that omits it keeps the current prefix. Item numbers are not stored: an item's number is its position among the project's item create events. Exports add keys.json with current and retired prefixes. See [ADR 0029](docs/adr/0029-issue-keys.md).

Schema 14 converts project status mappings to completion flags and keeps retired names for history. Upgrade backs up schemas 1–13. See [ADR 0021](docs/adr/0021-flexible-definitions.md).

Schema 13 adds the single revisioned definitions row described in [ADR 0018](docs/adr/0018-definitions.md). Exports include definitions.json to interpret stable IDs. Project status accepts Completed and configured IDs.

Schema 11 added graphs and evaluations. Schema 12 adds role grants, review decisions, action counts and links to issues. Earlier operations have no teams. See [ADR 0015](docs/adr/0015-team.md).

Operations stores one versioned record per project, with immutable tool definitions, validation results, pinned runs and checkpointed evidence. See [ADR 0013](docs/adr/0013-operations.md). The registry and evidence export separately in operations.json.

## Schema v9

Version 9 adds the optional github field to the history event. Absence leaves the current link unchanged. An object is a timestamped public repository snapshot and null removes the current link. Existing records need no rewrite. Discovery candidates are ephemeral. Confirmed imports use ordinary creation and location events. See [ADR 0012](docs/adr/0012-discovery.md).

The source of truth is packages/sqlite/index.ts. Desktop owns catalog.sqlite in the Electron profile. Smoke and default service use memory. A schema 1 open takes an online snapshot, rebuilds in a transaction, maps single categories into memberships, records a Migration event and verifies integrity. A v2 open backs up then adds nullable cover in a transaction. Opening v3 takes a snapshot before adding the location table. Existing projects start with no links. Invalid legacy values abort and preserve the original. Unknown versions fail closed.

| Table | Invariants |
|---|---|
| project | Stable integer key for FTS, opaque unique id, positive revision, title, status, brief, priority, nextAction, resumeConditions, nullable ISO calendar revisitDate and optional cover SHA-256 |
| label and membership | Unique kind/name pairs joined to project by ID with display position. Categories and tags use distinct kinds. No folder required. |
| project_location | Up to 64 ordered folder or Git references per project with UUID, path, platform, root device, directory device and file ID. Availability is transient. Each change records a before/after location delta in history in the same transaction. |
| history | Project ID and revision identify a change. JSON record holds time, actor, previous and new fields. Unique request ID and canonical command support retries. Migration has neither. |
| planning | Position, unique request UUID and validated JSON record. Unique promotedIdea and projectId on promotion. Project ID references the new catalog project. Upgrade v7 after a migration snapshot. See ADR 0011. |
| inference_usage | UUID, UTC day, task, model, reserved maximum, actual integer simulated cents and status. No prompt or response. Upgrade v6 after a migration snapshot. |
| project_search | External-content FTS5 title and brief index, maintained on insert/update/delete. UI currently filters the snapshot. |

Schema 5 guards the expanded history record format. Snapshot v4 before upgrading. Replay launch additions and removals in revision order to derive current definitions. Additions include the linked location UUID, origin, source text digest, version and validated definitions. Run records contain the name and exit result. No approvals are persisted. Markdown includes active definitions and JSON includes historical events.

Current and historical covers are immutable managed artifacts. Snapshot and restore verify that referenced hashes are present. Removing a cover only clears the current reference. Backup format 1 uses catalog.sqlite, artifacts named by lowercase SHA-256 and manifest.json with schema version, database digest and ordered blob keys. A separate digest is unnecessary for filenames that equal the hash of the content. See ADRs 0003 and 0004 and README for recovery.

## Work and knowledge

Schema 6 adds typed work records to project history after snapshotting v5. The creation request UUID identifies a work item or document. Project-local parent and dependency graphs must each be acyclic. Milestones are typed items. Stage and Now/Next/Later lane are independent. Optional dates are local calendar days. Assignee, worker and reviewer each store a human or agent label. Live leases carry an owner client and UTC expiry. See ADR 0008 for claim semantics.

Each document revision cites a prior revision of the same project. Item activity retains comments, progress, handoffs, reviews and UTF-8 text evidence. JSON exports include all revisions. Markdown includes current entities and notes. Snooze updates the project revisit date with history.

## Target relationships, unimplemented

Use opaque immutable IDs, integer revisions, UTC instants and separate local calendar dates for revisit. Preserve original zones where scheduling depends on wall time. Enable foreign key enforcement per connection. Avoid silent cascading loss.

| Aggregate | Children and constraints |
|---|---|
| Automation | Tool, skill and pipeline versions keyed by ID and version with immutable digest. Run pins version and input hashes. Attempts record grants, actor, validation, metrics and artifacts. |
| Artifact | Managed relative key derived from SHA-256, size, MIME and provenance. References are counted across versions and backups before garbage collection. Never use an imported path as an output destination. |
| Requirement (ADR 0044) | Key, statement, acceptance criteria, parent capability and the owner-set state (Proposed, Accepted, Deferred, Dropped), with history. Links to issues are many-to-many. In work, Delivered and Verified are computed. |
| Request (ADR 0044) | Typed Decide, Verify, Review or Approve record on an item: payload, outcome, who answered and evaluation image references. A Decide answer becomes a Decision document. |
| Evaluation image (ADR 0044) | A file in the Hub-owned `_hub` folder named by a request, deleted after the request resolves. Keep turns it into an Artifact. |

## Recovery design

Create consistent SQLite snapshots using the backup API, collect referenced immutable blobs and write a versioned checksum manifest last. Keep originals outside the archive unless separately requested. Stage restore in a new directory, reject traversal, links, excessive sizes and missing hashes. Run integrity and reference checks, migrate the copy, then switch with rollback retained. Report missing external paths for manual relinking. Human-readable Markdown complements lossless versioned JSON and managed blobs. Neither export includes secrets or executable grants.

## Project destinations

Harness sessions (ADR 0028) change no schema. The desktop profile stores harness-v1.json with the enabled flag and port and harness-links-v1.json with manual links from an Agent Lookout session ID to a project ID and optional item ID. Links are pruned when Agent Lookout answers without the session. The session snapshot stays in memory and never enters the catalog, backups, exports or logs. Delete either file to reset it.

Portfolio saved views (ADR 0031) change no schema. The renderer keeps up to 50 under the browser storage key hub.views.v1, each with a name, a built-in view, a search and status, category, tag and priority filters by definition ID. They never enter the catalog, backups, exports or logs, and a stored list that fails validation reads as empty. Clear the app's browser storage to reset them. Card density (Small, Medium or Large) is kept the same way under hub.density.v1.

Schema 14 is unchanged. The desktop profile stores destinations-v1.json with picked parent identities, display names and status IDs. Missing status IDs stop suggesting a destination. Free space is queried on demand. A pending-move-v1.json notice records a unique ID and both paths. A successful move reuses a relink transaction with a stable location ID and a new project revision. Restores and downgrades do not undo external file moves.
