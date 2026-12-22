# Data model

## Implemented schema v25

Schema 25 changes no tables. It stores how much the owner checks (B63). A `level` entry in the project's history sets it for the project, or for one area when it names a `capability`, a top-level epic. `level` is hands-on, checkpoints or delegated, or null to follow the level above again, and the newest entry counts. The default for every project without its own is `review` in the definitions record, and absent means Checkpoints. Which level a piece of work has is worked out from the nearest epic above it and never stored.

An agent's close may raise a Verify with `spot`: a spot check, on work that is Done and waits on nobody. Only Hub sets the marker. The close entry holds it, so replay, backup and restore keep what was drawn. When it leaves the owner's list is worked out from its time, and what is still owed to the owner from the entries after it. Neither is stored.

A Decide may carry `plan`: how an agent means to do some work, which the owner approves before anyone starts in Hands-on. It has Hub's own two options, and its answer no Decision document. Whether an approval still holds is worked out from the entries since the plan was sent, and never stored. A plan that has nothing left to approve ends with `superseded` (an agent changed or moved the work), `moved` (it was started) or `closed` (it was finished or put away).

One more field is there so that the schema changes once, and Hub refuses a write that uses it until step 8 of B63 is built: `reviewer`, the agent who checks, on a delegated level or default.

Nothing is converted. Backups need no new check. The export has the entries and the default in its JSON files, and projects.md names the levels a project has. Upgrade backs up schemas 1–24 first. To roll back: a v24 build refuses a v25 catalog, since it would skip a Hands-on level it found, so restore the pre-upgrade backup with the old build. Levels are lost, along with everything else written since the backup. See [ADR 0044](docs/adr/0044-owner-workflow.md).

## Schema v24

Schema 24 changes no tables. It stores requirements and the links from work to them (B62). A `requirement` entry in the project's history holds the whole record: its ID, which is the request ID of the write that made it, a title, an optional statement, up to 20 numbered criteria, both with at most one blank line in a row, whether it is `for` the user or technical, a `capability` (a top-level epic, or null), the `state` the owner gave it (proposed, accepted, deferred or dropped), an optional own ID in `ref`, and what it was made `from`. A change an agent proposes waits in `pending`, which holds only the parts that differ, why, by whom and at which revision. Of the criteria it holds the ones rewritten, by number, the new ones, without a number until the owner accepts them, and in `removes` the numbers taken out. `act` says what the entry did: write, propose, settle, verify or fail. `same` marks an owner's change that touched only the wording. `verify` and `fail` are the owner's check, whose `check` holds the requests on the requirement's own work that the same write settled and, for a failure, the numbers in `unmet`. A passed check never has `unmet`, and a failed one has it unless the requirement has no criteria. One write of `verify` can add several entries: new items, bugs closed, work accepted or sent back, and then one for each requirement.

A review's request may carry `criteria` in its `verify`, up to 80, each a requirement, a criterion's number, `met` (yes, no or untested) and optional evidence of up to 500 characters. It is the agent's report, and no status is read from it.

An item may carry `cites`, up to 16 requirement IDs. A new item event, `cite`, changes them and nothing else. Its `confirms` names links an agent had put in play that the owner added too, which makes them the owner's. An edit keeps them. An item's `ref`, its ID in the owner's documents, is reserved for B69, and nothing writes it. A `level` entry was reserved here for B63, which gave it its present shape in schema 25.

A requirement's number is its position among the project's first requirement entries, as for items, and its key puts an R before it: PS-R3. Status, which work counts, who last put a link in play, a failed check and work that is all done with nobody having checked it are read from history and never stored.

Nothing is converted, and documents of kind Requirement stay as they are. Backups need no new check, since a requirement names no file. The export lists each requirement in words with its record. Upgrade backs up schemas 1–23 first. To roll back: a v23 build refuses a v24 catalog, so restore the pre-upgrade backup with the old build. Requirements and links made after the upgrade are lost, along with everything else written since the backup. See [ADR 0044](docs/adr/0044-owner-workflow.md).

## Schema v23

Schema 23 changes no tables. It stores typed requests (B60): a Decide, a Verify or a Review. A request lives in the project's history on the item it is about. An item event's `raise` opens one, and a later event's `resolve` settles it with an outcome: answered, dismissed, passed, failed, approved, changes, or ended with a reason. Two item events are new: `ask`, which raises a Decide or an extra Review, and `answer`, which settles a Decide or approves a Review. Neither moves the stage. A third, `keep`, records a picture the owner kept (B61): the request that named it, its folder and name, the SHA-256 of its bytes and its type. It leaves the item as it is, and is written only together with the picture's file. An item may carry `check` (the Verify or Reviews open while it is in Review), `heldFor` (the Decide whose question holds it), `found` (the Verify that filed it as a bug) and `ownerCheck` (the owner checks it themselves). An entry may carry `concerns` from its review and `unchecked` when an agent closed the owner's work. Everything else about a request is read from history; nothing else is stored.

One write may now add several history entries, each with the next revision and the same author. Answering a Decide writes the Decision document and then the answer. A Fail with a bug writes the bug and then the return. A Pass writes its follow-ups, then its bug closes, then the close. All of them commit together or not at all. The request ID and its command are stored on the last entry, so a retry of the same request gets the whole write back. Items a write creates this way are checked against the definitions like any other new item.

Backups check two image references the way they check covers: an entry's `work.kept.artifact`, which `keep` writes, and a resolution's `artifacts`, which is still reserved. A request's `images` (B61) each hold a folder, a file name and the SHA-256 of the bytes Hub read when the agent named it, with a side and a label when it gave them. Schema 23 had room for both from the start, so B61 has no schema step. The pictures themselves are files in the Hub-owned `_hub` folder, outside the catalog. Hub deletes one 7 days after the last request that names it is settled, or 30 days after it last changed when no request names it. Keep stores its bytes as a managed artifact. The export lists each request in plain words: its kind, the item, who raised it, the names of its pictures, and whether it is open or how it was settled. It names each picture the owner kept, and doesn't hold it.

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

## Recovery design

Create consistent SQLite snapshots using the backup API, collect referenced immutable blobs and write a versioned checksum manifest last. Keep originals outside the archive unless separately requested. Stage restore in a new directory, reject traversal, links, excessive sizes and missing hashes. Run integrity and reference checks, migrate the copy, then switch with rollback retained. Report missing external paths for manual relinking. Human-readable Markdown complements lossless versioned JSON and managed blobs. Neither export includes secrets or executable grants.

## Project destinations

Harness sessions (ADR 0028) change no schema. The desktop profile stores harness-v1.json with the enabled flag and port and harness-links-v1.json with manual links from an Agent Lookout session ID to a project ID and optional item ID. Links are pruned when Agent Lookout answers without the session. The session snapshot stays in memory and never enters the catalog, backups, exports or logs. Delete either file to reset it.

Pull requests (ADR 0044, B67) change no schema. The desktop profile stores pulls-v1.json, readable only by the owner, with version 1, `private` (the repositories GitHub said are private, while a project links them, up to 200) and one entry per project the owner allowed: the repository, `link` and `linkedAt` (the project revision that linked it, and when), when it was allowed, `key` when the yes was to read it with a key, and `saved`, what was last read. `saved` names its repository again and holds when the list was read, up to 50 pull requests, linked numbers GitHub does not have, and the last problem. A pull request holds its number, title, author, branch, state, whether it is from a fork, latest commit, closing time, the IDs of the items it names, when it was read, and its check counts with up to five names of checks that did not pass. Counts read with a key also hold `actions`, how many workflow runs and commit statuses they come from. The file is at most 1 MiB; past that, the results read longest ago are dropped and permissions stay. A file that does not read in full allows nothing. While the file can't be replaced, what was read stays in memory until Hub closes, and the next use writes it; a permission is never only in memory. It never enters the catalog, backups, exports, the context folder or logs. Delete it to end every permission. Older builds ignore it.

A GitHub key for private repositories (B67) is one file in the profile per account, github-ACCOUNT.sealed.json, readable only by the owner: version 1, the account in small letters, the key sealed by the operating system for this user, when it was saved, and when known its end date and when GitHub last refused it. The key itself is nowhere in plain text. The file never enters the catalog, backups, exports, the context folder or logs, and does not open on another computer or for another user. Delete it to forget the key.

Portfolio saved views (ADR 0031) change no schema. The renderer keeps up to 50 under the browser storage key hub.views.v1, each with a name, a built-in view, a search and status, category, tag and priority filters by definition ID. They never enter the catalog, backups, exports or logs, and a stored list that fails validation reads as empty. Clear the app's browser storage to reset them. Card density (Small, Medium or Large) is kept the same way under hub.density.v1.

Schema 14 is unchanged. The desktop profile stores destinations-v1.json with picked parent identities, display names and status IDs. Missing status IDs stop suggesting a destination. Free space is queried on demand. A pending-move-v1.json notice records a unique ID and both paths. A successful move reuses a relink transaction with a stable location ID and a new project revision. Restores and downgrades do not undo external file moves.
