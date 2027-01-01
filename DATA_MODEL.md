# Data model

The catalog is one SQLite file, catalog.sqlite, in the desktop profile. It is at schema 49. The source of truth is packages/sqlite/index.ts, and the shapes of records are in packages/contracts. Smoke mode and the default service use memory.

| Read | For |
|---|---|
| [Tables](#tables) | What each table holds |
| [Project history](#project-history) | Items, entries, requests, requirements, levels, triage |
| [What is worked out and never stored](#what-is-worked-out-and-never-stored) | Where not to look for a column |
| [Schema steps](#schema-steps), [Upgrading and going back](#upgrading-and-going-back) | Which version added what |
| [Backups and exports](#backups-and-exports), [Files beside the catalog](#files-beside-the-catalog) | The rest of the profile |

## Tables

| Table | What it holds |
|---|---|
| project | An integer key for search and an opaque unique ID, a positive revision, title, status, brief, priority, nextAction, resumeConditions, revisitDate (a calendar day or null) and the SHA-256 of an optional cover |
| label, membership | Unique kind and name, joined to a project with a display position. Categories and tags are two kinds |
| project_key | Upper-case `key` as primary key, `projectId`, and `current`, at most one for a project. An old prefix stays with current 0, so earlier keys still work and no other project can take them |
| project_location | Up to 64 ordered folders or Git roots for a project: UUID, path, platform, device IDs and file ID. Whether one can be reached isn't stored |
| computer_entry | What of the history belongs to this computer and never leaves with a project, by `projectId` and `revision` (ADR 0092). `kind` is `location` or `launch`, as the entry's marker `computer` says, and `record` is where a folder was and is, or what a named launch left. `digest` is a SHA-256 of the other four, and a row that doesn't fit it counts as missing |
| history | One row for each project revision: a JSON record with time, actor, what was there before and what is new. A unique request ID and its command make a retry safe. A migration has neither. Work, documents and requirements are read back from these in order |
| state, state_block | The saved state of each project, worked out from its history (ADR 0091). `state` has how many entries it is of, and in `wrong` the first entry from which it differs and since when, or null. `lost` in it says that an entry and computer_entry don't fit, and `changed` that the line is as Hub wrote it, so that it is most likely the history that changed (PH-141). `state_block` has the lines, 256 in a row as one JSON list, with a SHA-256 of that text, the project and the number of the row |
| planning | The planning journal: position, unique request ID and a record. `promotedIdea` is the idea a promotion or a move ended, and `projectId` the new project of a promotion. Both are unique (ADR 0011, 0064) |
| rules | The owner's rules and documents for agents, only added: position, unique request ID and a record. A trigger refuses to change or delete a row (ADR 0080) |
| definitions | One row with a revision: statuses, each with whether it counts as completed and whether agents leave its projects alone (`resting`), priorities, stages, kinds, lanes, categories and tags, and the default review level with the agent that coordinates, if the owner named one (ADR 0018, 0021, 0078) |
| operations | What Tools & runs left, as one record for each project. Nothing writes it now, and only the export reads it (ADR 0067) |
| inference_usage | What the simulated drafts used of their made-up money: day, task, model, cents and status. Nothing writes it now, only the check of a catalog looks whether it is there, and it isn't in an export (ADR 0085) |
| discussion | One row for each entry of a discussion, only added: `projectId` with `requestId` (primary key), and with `discussionId` and `revision` (unique), `record`, `command`, and `place`, its order over the whole catalog, which is never shown (ADR 0052, 0058). Two projects can have the same IDs (ADR 0099). One that came from the server has an empty `command`. The index `discussion_share` finds what is shared with a project |
| discussion_receipt, discussion_watch | When Hub first gave an entry to a reader, and who follows or mutes a discussion. `reader` is `owner`, `agent/` and a name in lower case, or for a guest `agent:`, its project's ID, `/` and the name (ADR 0059, 0060). A row of `session:` with a grant and session is what that session was given. Hub deletes those of a session that was given nothing for 30 days, and they aren't in an export (ADR 0079) |
| acknowledgement | The feed events an agent has dealt with: `requestId`, `projectId`, `event` (a history revision), `agent`, `client`, `at`. One for each event and agent, and the first stands (ADR 0053). When the owner has taken back an answer that had settled the event, one from while that stood no longer counts, and the agent's next replaces it (ADR 0082) |
| alert_acknowledgement | The same for alerts and discussion rows, by `item` and the name of the `event`, such as `ready@41` or `stopped@52`. `item` is the item, the work session or the discussion (ADR 0056) |
| removed_project | `projectId` and `at`, for each project the owner took out of Hub. Every read and write leaves those out. Nothing else of them changes, and restoring one deletes its row (ADR 0072) |
| project_search | A full-text index of title and brief, kept in step on every write |
| synced_project | One row for each project that syncs or did (ADR 0099): `mode` (on, first, here, away, stopped), how far the list in synced_text goes with the hash of each of its two chains, and in `record` the server, the copy there, who has the project alone and why it stopped |
| synced_text, synced_range | What was sent and what came, letter for letter: entries and messages, at least 256 of them or 2 MB packed in one row where a list is that long, with the chain at its end. And which computer signed which part of it, with the signature |
| sync_pending | A change that the server hasn't answered yet, one for a project at most: what was signed, and all it takes to write it here |
| sync_alias, sync_path | The random UUID that stands for an agent's access where something is sent, and the path for each sign that stands for one |
| cloud_work | Which work from the cloud the owner opened to the agents on this computer, for each project |
| sync_own | One row: the secret for sync_path, and which of the owner's lists on the server the ones here are |

A request ID is used once across history, discussions and acknowledgements. An acknowledgement or a discussion entry doesn't move the project's revision.

## Project history

**Every entry** has the next revision and an `actor`. One of an agent has the actor `Agent`, the `agent` name of its grant, and the `session` its client named, if any (ADR 0041, 0043). One write can add several entries, all or none, with the request ID and command on the last. An answer writes the Decision document first, a Fail its bug, a Pass its follow-ups and bug closes, and a review of a requirement one entry for each requirement at the end.

**A project's fields and links.** Where a folder was linked, moved or unlinked, or a named launch did something, the entry has `computer`, with `location` or `launch`. The rest is in computer_entry, and the store gives an entry with both together: `location` with before and after, or `launch`, which nothing writes now (ADR 0067). `github` holds a snapshot of a public repository, or null when the link was removed (ADR 0012).

**An item** has the ID of the request that created it. Parents and dependencies each form no circle. Stage and lane are independent, and only an epic's lane means anything (ADR 0077). Dates are local calendar days, and assignee, worker and reviewer are a kind and a name. A live `lease` has its owner and a UTC end. Beside its plain fields:

| Field | Meaning |
|---|---|
| `retests` | Up to 64 of its dependencies, each with a `candidate` (ADR 0046) |
| `candidate` | What its last review delivered, one line of up to 200 characters. A review that names none clears it, and so does an edit into Review (ADR 0049) |
| `hold`, `heldFor` | The reason, which only `hold` and `unhold` change, and the question it belongs to |
| `resources`, `unreserved` | Up to 32 paths or names it writes. An empty list means none, and no list unknown. An edit that leaves it out keeps it, and `null` clears it. `unreserved` says that it was released by hand, until the next claim, start or move to To do or Done (ADR 0047) |
| `creator`, `suggestion`, `into`, `origin` | The agent that created it. `open`, `accepted`, `dismissed` or `parked`. What it was merged into or which requirement it became, and then it is `dismissed` too. `report` or `idea`, which older items don't have (ADR 0027, 0063) |
| `check`, `found`, `ownerCheck` | The open Verify or Reviews, the Verify that filed it as a bug, and the owner's mark |
| `cites` | Up to 16 requirement IDs. An edit keeps them |
| `wait` | What the work waits for (ADR 0089). `claim`: `for`, `at` and `until`, kept by whoever holds it. `wake`: `for`, `at`, `from`, `by` if someone was named, `look`, and `over` with who said so, when, `note`, `outcome` and `command` when a program said it. A claim and every stage but Doing take a `wake` away |
| `assignment` | `id`, `session`, `objective`, `verification`, `minutes`, `checkpoint` and `reassess` in minutes or null, `followUp`, `assigned` and `started`, which the first claim sets (ADR 0054) |
| `ref` | Its ID in the owner's documents. Reserved for B69, and nothing writes it |

**Entries that say more than their name**

| Entry | What it holds |
|---|---|
| `create` | Up to four `images`, the owner's pictures of a bug |
| `order` | The item IDs of the backlog as the owner arranged them |
| `scope` | Whether work has to say what it writes. The newest counts |
| `return`, `close` | Review to Doing with the reason, and Review to Done. Both end the lease. A close by an agent has `unchecked`, and can have `doneBy`, as that agent's word (ADR 0048, 0044) |
| `retest`, `writes`, `cite` | One changed field with before and after. `cite` has `confirms` for an agent's link that the owner added too |
| `assign` | `assigned`, the minutes before and after |
| `progress`, `review`, `release`, `handoff` | Can follow a claim that had run out, and then hold no lease (ADR 0055) |
| `triage` | `outcome`, `into`, `under`, and `advice` when it only says what an agent would do. `left` goes with advice, and only then may the outcome be missing. An agent that takes in work that was Done already closes it with that, so the entry has `unchecked`. An actor of `Migration` with `park` is Hub sorting Later (ADR 0063, 0064) |
| `level` | hands-on, checkpoints, delegated or null, for the project or for the epic in `capability`. The newest counts. For the project also `coordinator`: the name of the one agent that closes what others finish, or null for the one of the other projects. Left out, it stays as it was |
| `session` | A work session as it then stands: `act`, `note`, and `session` with `id`, `revision`, one to ten `objectives`, `coordinator`, `timeZone`, `start`, `end`, `original`, `state` and `finished`. With `package` it sets the `level` and who closes for its `items`, one epic or up to 20 issues, while it is open. It isn't the agent session above (ADR 0051) |
| `endWait` | The wait is over. By an agent or the owner for work someone let go of, by Hub where a hold, a pause or an ended access cuts the wait of a claim |
| `undo` | The owner took an answer back. `answer` is the revision of its last entry, and `takes` has those of its entries that count as never written. Beside it stand entries that drop what the answer had made (B166) |
| `keep` | A picture the owner kept: the request or bug that named it, folder, name, SHA-256 and type. It is written only together with the file |
| `snooze`, `document` | The revisit date. A document revision, which cites an earlier revision of the project |

**What belongs together.** Every entry about work that the owner writes since schema 42 has a `part`: the ID of the write, or of the first one where an answer takes several. A change to the project's fields or folders has none, since it is no answer. Where the entries of an answer have none, as before schema 42, those with the same moment are one. What was taken back is worked out on every read, in `packages/contracts/takenBack.ts`: such an entry has its content under `undone` and no longer under `work`, and nothing stores that (ADR 0082).

**A request** (B60) lives on its item. An entry's `raise` opens a Decide, a Verify or a Review, and a later entry's `resolve` settles it: answered, dismissed, passed, failed, approved, changes, or ended with a reason.

- `images` have a folder, a file name and the SHA-256 of what Hub read, with a side and a label. `concerns` come from the review. `criteria` in a review's `verify` are an agent's report on up to 80 criteria, and no status is read from them.
- A Decide with `plan` is a plan. It has Hub's two options and its answer no document. It ends as `superseded`, `moved` or `closed` when nothing is left to approve.
- A Verify with `handed` came to the owner from an agent where they chose who closes work: `left` by that one, or `passed` on by an agent that was asked to look first. Only Hub sets it. `next` in `resolve` is the request an approval opened, a Verify or a Review (B138).
- A Verify with `spot` is a spot check. Only Hub sets that, and the close entry holds it, so a restore keeps what was drawn.
- A Review for any coordinator has `for: { kind: "Coordinator" }` without a name.

**A requirement** (B62) is a `requirement` entry with the whole record: the ID of the request that made it, title, statement, up to 20 numbered criteria, `for`, `capability`, the owner's `state` (proposed, accepted, deferred or dropped), an external ID in `ref`, and what it was made `from`. `act` is write, propose, settle, verify or fail, and `same` marks a change of wording only. A proposed change waits in `pending` with only the parts that differ, why, by whom and at which revision. Its new criteria have no number yet, and `removes` has those taken out. `verify` and `fail` have a `check` with the requests they settled and the numbers `unmet`.

**A discussion entry** has `id`, `revision`, `at`, `by` (the owner, or an agent's name, grant and session) and one of `start`, `reply`, `acknowledge`, `resolve`, `reopen`, `link`, `followUp`, `move`, `share` or `unshare`. A `start` can name the issue it is about in `item`, and then it may have no `subject`. A `move` has the `item` the topic stands on from then on, or null for none, and changes nothing else (B150, ADR 0079). A follow-up also writes its item into the project's history in the same transaction. The link is only in the discussion. `by.project` names a writer's project when it is another one, and a guest's entry keeps the `projectId` of the discussion, while its follow-up goes into the guest's history.

**A planning entry** is an `idea`, `turn`, `promote`, `publish`, `move`, `drop` or `back`. New ones have `by`, the owner or an agent with name and session. Older ones have none, and nothing fills it in. A `move` has `into`, the project and the parked item the idea became, whose description and comments hold the whole conversation. All of that is one transaction (ADR 0064).

**A rules entry** is a `version` (what it is `about`, its number `n`, the whole text, and `from` or `again` where it came from a suggestion or an earlier version), a `shelf` for a document that was archived or restored, a `role`, the document that is the owner's message for a coordinator, a worker or a reviewer (`checker`), or none, a `suggestion` of an agent with the version it read, its text as it came and its reason, an `answer` to one, or an `undo` with the ID of the answer it takes back. An answer that was taken back, and the version it made, count as never written, but no version number is used twice. Every ID is used once, and the command beside a row makes a retry safe. Only a suggestion is by an agent. What counts is worked out from them.

**A line of the saved state** says what its entry changed: `fields` and `item` with what was `set` and what is `gone`, `before` where that isn't what the last entry left, and the rest of the entry as it is. An agent's `claim` or `progress` whose note is over 350 characters, and that raises, settles and doubts nothing, has `{start, length}` instead of the note. The history always has it whole.

## What is worked out and never stored

- **Numbers.** An item's number is its place among the project's create entries, and a requirement's its place among the first requirement entries, with an R in its key.
- **Whose work it is.** An agent subtask is one an agent created that isn't a suggestion. For items from before schema 17 the item names its creator (ADR 0044).
- **Levels and who reviews.** The level of an issue and the agent that may close it come from the open work session whose package it is in, or else from the nearest epic above, the project and the default. Whom a review or an entry in triage waits for, and which agents were connected, isn't stored beyond the request that was opened.
- **Requirements.** Status, which work counts, who last put a link in play, and work that is all done without a review.
- **Reviews.** Whether a plan's yes still holds, when a spot check leaves the list, whether a returned review still waits, and whether a retest needs a new review.
- **Waits.** Who has to wake an agent when nobody was named, or when the one named isn't there, and whether it is time to look (ADR 0089).
- **Time.** Whether a work session is over, an item's cutoff, what is overdue, how a claim ended, who held an item, the feed, alerts and the closing handoff.
- **Discussions.** Whether one is open, and which outcome stands. For talk on an issue also the subject it was started without, which is its first line, the issue it shows on when that was merged into another, who has the issue or works on a subtask of it and so hears of it, and whether a question there is the owner's (B150).

## Schema steps

| Schema | What it added |
|---|---|
| 2 to 4 | Categories and tags, covers, locations |
| 5 to 7 | Launch entries, work records and documents, inference_usage, the planning journal |
| 9 | `github` in history |
| 10 to 12 | Operations, graphs and evaluations, teams |
| 13, 14 | Definitions, completion flags instead of status mappings |
| 15 | project_key. Prefixes for existing projects from their titles' initials |
| 16, 17, 18 | `creator`, `suggestion` and `order`. The actor `Agent`. `session` |
| 19 to 22 | `retests` and `hold`, `resources` and `scope`, `return` and `close`, `candidate` |
| 23, 24, 25 | Requests, requirements, `retest` and `writes` |
| 26, 27 | Work sessions, discussion |
| 28, 29, 30 | acknowledgement, `assignment`, alert_acknowledgement |
| 31, 32, 33 | `place`, discussion_receipt and discussion_watch, `share` and `unshare` |
| 34, 35 | `level`, plans, spot checks and `doneBy`. `triage`, `parked`, `into`, `origin` and the owner's pictures |
| 36 | `move`, `drop`, `back` and `by` in the journal. Later is sorted once |
| 37 | `coordinator` in `level` and in the default level, `package` in a work session |
| 38 | removed_project |
| 39 | A project status that agents leave alone (B154, ADR 0078). No table change, and nothing is converted: without `resting`, Paused counts as one |
| 40 | rules (B156, ADR 0080). Nothing is converted |
| 41 | `item` in a discussion's `start`, and `move` (B150, ADR 0079). No table change, and nothing is converted |
| 42 | `undo` and `part` in the history, and `undo` in the rules (B166, ADR 0082). No table change, and nothing is converted |
| 43 | `wait` on an item, and the entry `endWait` (B182, ADR 0089). No table change, and nothing is converted |
| 44 | state and state_block (B160, ADR 0091), worked out from the history and compared with it. The history stays as it is |
| 45 | computer_entry (B104, ADR 0092). Folders and launches leave the history, which has a marker there. No other entry changes |
| 46 | The status with the ID Doing is called In progress (B183, ADR 0078). No table change. It is renamed in definitions, once, if its name is still exactly "Doing" and no other status has the new name, whatever its capitals. The ID and the history stay |
| 47 | `outcome` and `command` in the end of a wait (B186, ADR 0089). No table change, and nothing is converted |
| 48 | `computerOnly` on an item (B191, ADR 0097). No table change, and nothing is converted |
| 49 | The tables of projects that sync (B106, ADR 0099), all empty. discussion and discussion_receipt are built anew with the same rows, and their key begins with the project |

Few steps rewrite anything that was stored. Those up to 13 rebuild the project table, 14 converts status mappings, 15 gives out prefixes, 31 numbers discussion entries, 49 builds their table anew without changing a row, 36 adds a `triage` entry for each plain idea in Later, 46 renames a status in definitions, and 45 is the only one that writes entries of the history anew. The entries of 36 aren't in the feed and don't count as activity. B59 and B61 needed no step.

## Upgrading and going back

- Hub takes a snapshot before every upgrade and checks it. The upgrade is one transaction. If anything fails, the original is as it was.
- A step without a new table still has a number, so that an older build refuses the catalog instead of failing on it later. Every build refuses a newer or unknown version and leaves it alone.
- **To go back,** restore the snapshot from before the upgrade with the build that matches it. What was written since is lost. A folder that was moved on disk doesn't move back.
- A backup from an older schema is upgraded when it is restored and opened.
- **What the contract makes of an old entry must not change** without a new schema that works the saved states out again, or they no longer are what their histories give. tests/state-store.test.ts fails on such a change.

## Backups and exports

- **A backup** (format 1) is catalog.sqlite, the managed files named by their SHA-256, and a manifest with the schema version, the database's digest and the ordered list of files. The manifest is written last (ADR 0003, 0004). Its folder has the date by the computer's own clock, the kind and an ID. The one before an upgrade is always beside the catalog, and the others are in the folder the owner chose.
- With each backup Hub compares the saved states and computer_entry in the copy with the histories. What differs is said in the copy and in Hub, and the backup counts all the same.
- Covers and kept pictures are managed files, for old revisions too. Snapshot and restore check that each one that is named is there. Removing a cover only clears the reference.
- **A restore** goes into a new directory, refuses links, paths that lead out, sizes that are too large and missing files, checks the database, and upgrades the copy. The old one is kept. A copy that fails is deleted, or the error says where it is, and the same goes for an export. Folders that aren't there are reported, to be linked again. README has the steps.
- **An export** has everything as JSON, with all revisions and every note whole: projects, planning.json, rules.json, definitions.json, keys.json, operations.json, discussions.json and acknowledgements.json, which has the alerts too. The `rules` folder has each text that counts as Markdown. Removed projects are in all of them, and removed.json says which they are and since when. projects.md has the current state in words, with levels, requests, requirements and discussions. Pictures are named and not included.
- Neither has originals from linked folders, pictures in `_hub`, passwords, keys or grants.

## Files beside the catalog

None of these is in the catalog, backups, exports or logs. Deleting one resets it.

| File | What it holds |
|---|---|
| harness-v1.json, harness-links-v1.json | Whether harness sessions are on and the port. Manual links from a session to a project and item, removed once the session is gone (ADR 0028) |
| backups-v1.json | The folder the owner chose for backups, and up to five they had before. Without the file they go beside the catalog, in catalog.sqlite.backups (PH-158) |
| links-v1.json | Whether links from a chat open here. On without the file, off if it can't be read (B128) |
| workflow-v1.json, runs-v1.json | What the owner switched on for working with agents. The last 200 agent runs, each for seven days after it ended: IDs, times and fixed words (ADR 0065) |
| rules-v1.json | Readable only by the owner. One digest for each of their rules, documents and marks, of what they approved here last, and no text. Without the file agents get no rules until the owner has confirmed them (B156) |
| crew-v1.json | Which model each agent said it is, or its run's settings name, and who coordinates it: name, session, time. Up to 200, each for seven days. The build before ignores it (B130) |
| heard-v1.json | When Hub last heard from each remembered access: its ID and the time in milliseconds. Written at most every five minutes for each and when Hub closes, and removed with the access. A file that can't be read counts as none. The build before ignores it (B89) |
| told-back-v1.json | Which answers that the owner took back each remembered access was told of: the project, the entry, the session and the time. Only what is younger than seven days and at most 500 for each. Written only when there was something to tell, and removed with the access. A file that can't be read counts as none, and then an agent can hear something twice. The build before ignores it (B166) |
| pulls-v1.json | Readable only by the owner, up to 1 MiB. For each project the owner allowed: the repository, `link` and `linkedAt`, when it was allowed, `key` when the yes was for reading with a key, and `saved`, what was last read: up to 50 pull requests, linked numbers GitHub doesn't have, and the last problem. `private` lists up to 200 repositories GitHub called private. Past the size the oldest results go first, and permissions stay. A file that can't be read in full allows nothing (B67) |
| pulls-into-v1.json | Readable only by the owner, up to 1 MiB. For each project in pulls-v1.json, the branch that each of its pull requests goes into, with the number, the commit and the time of the reading it belongs to. It counts only while those match. It stands apart because a build from before B164 can't read them in pulls-v1.json. Without it, or when it can't be read, Hub only knows less about finished work (ADR 0081) |
| github-ACCOUNT.sealed.json | One for each account, readable only by the owner: the key sealed by the operating system, when it was saved, its end and when it was last refused. It opens for no other user or computer (B67) |
| server.sealed.json | Readable only by the owner. The server that this computer joins or waits for: its address, this computer's name, its key sealed by the operating system, the computers and the keys of agents as the server last listed them, which of them the owner has seen, and who removed this computer, where that is known. The key of an agent itself is never in it. A file that can't be read, also one from a newer version, counts as none, and joining again replaces it. It opens for no other user or computer. Backups and exports leave it out, and the build before ignores it (B103, B105, ADR 0095, 0096) |
| server.keys.json | Readable only by the owner, with no secret in it. Whether the server can change the projects of a key, when each project last came to a key and went, by which computer, and what of that the owner has seen here. It stands apart so that a build from before still reads the file above. When it's gone or can't be read, changes that the owner knew show once more. Leaving the server deletes it, and backups and exports leave it out (B222, ADR 0096) |
| server.trust.json | Readable only by the owner, with no secret in it. What this computer said of the others and they of each other, how far each was at its last mark, which of the owner's lists on the server count here or wait for their choice, which pauses are on and which are over, and what this one still has to send of them. It belongs to one server and one key of this computer. A file that can't be read counts as none: then nobody but this computer counts until the owner enters a code. Backups and exports leave it out, and the build before ignores it (B106, ADR 0098, 0100) |
| publishing-key.sealed.json | The key for the owner's website, sealed in the same way, with the website's name and when it was saved. Readable only by the owner (B201) |
| published-versions.json | For each project: the website, the name there, and the fingerprint of the version that was online and on this computer last (PH-192), or of the address where that was a link (PH-200). Not sealed. Without it no tile says that the website is out of date, until the files here are the ones online again, as after the next Publish. Hub from before leaves it alone |
| publishing.sealed.json | For each project the owner publishes: the website, the name there, and the folder or file they picked, with a mark where that was a folder of installers (B202), or the address of a download on another website (B242). Hub from before B242 can't read the file once such an address is in it, so there the owner picks again for each project. Sealed in the same way, with a fingerprint of its own, so that no other program can change it unnoticed. Readable only by the owner. Not in backups, since folders and keys belong to one computer (B201) |
| pending-move-v1.json | A folder move that a build from before B204 didn't finish, with both paths. Hub shows it once as it starts, then deletes it |
| destinations-v1.json, watch-v1.json, folder-roles-v1.json and the context-*-v1.json | From before B204, when Hub moved and watched folders and kept a context folder. Hub never reads or deletes them. Only an older build does |
| `_hub` | Pictures of agents and of the owner's bugs. Hub deletes them after 7 or 30 days (SECURITY, Evaluation images) |
| Browser storage | `hub.issues.v1`, the filters saved in Issues, `hub.sorted.v1`, that the owner has read what sorting Later did, `hub.order.v1`, that they have read that the backlog goes by priority, `hub.ideas.folded.v1`, whether the column of ideas is folded, `hub.ideas.kept.v1`, when the owner kept each idea that has no project (B153), and `hub.sessionsSeen.v1`, up to 50 ended work sessions whose line in the Inbox the owner hid (B138). One that isn't valid reads as empty. What earlier builds left there, such as `hub.views.v1` and `hub.density.v1`, stays and is never read (B136) |
