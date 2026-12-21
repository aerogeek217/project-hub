# Local API

## Implemented v2

The service prints a version 2 snapshot and exits. Run node dist/service.cjs with an optional trusted SQLite path. Omit the path for memory. Opening a file may initialize or migrate it. Failures exit nonzero. There is no network listener.

| Isolated bridge | Contract |
|---|---|
| portfolio.list() | Snapshot with version 2 and projects containing current fields, id, revision, locations (defaults to an empty array) and ordered history. Errors reject. |
| portfolio.save(change, jpeg?) | One strict change object. For new artwork supply fields.cover as lowercase SHA-256 and pass normalized JPEG base64 separately. Keep the digest alone for unchanged artwork or omit it to remove. Optional fields.key sets the issue key prefix; omit it to keep the current one or to have one suggested on creation. Return ok true with project, or ok false with reason conflict, invalid, storage or taken when another project holds the prefix now or held it before. |
| portfolio.cover(id, digest) | Read a bounded JPEG as base64 only for the current matching project and digest. Missing, invalid and stale requests return null. |
| portfolio.checkLocations(projectId) | Read current linked paths from the catalog and return status by location UUID. Accepts no path. |
| portfolio.destinations(input) | Desktop only. List destinations, add via native picker, edit name and status IDs, remove a destination, dismiss a recovery notice by ID, or move one folder by projectId, expectedRevision, locationId and destination id. No supplied paths or approval flags. Returns places with free bytes or null, a moved project with cleanupPending, or an error. |
| portfolio.manageLocation(action) | Require projectId, expectedRevision and action. Use attach with kind folder or git, or relink or detach with locationId. Desktop selects paths and requests confirmation. Returns ok with updated project or a failure reason including cancelled or conflict. |
| portfolio.planning() | Ordered planning journal independent of project snapshots. |
| portfolio.plan(input) | Strict requestId UUID, expected journal length and action (idea, turn, promote or publish). Returns ok with the accepted entry, or invalid, conflict or storage. An identical retry returns the same entry. See packages/contracts/planning.ts. |
| portfolio.access(input) | Desktop-only session or scoped grant, status, revoke (optional id) and pause (`paused: true` or `false`). A native prompt copies the secret. Pause needs no prompt. Returns grants, events, a change counter, client path and whether agents are paused. While paused, agents get `paused` for writes and held requests (ADR 0033). |
| portfolio.draft(input) | Supply projectId, expectedRevision, task (resume or nextAction), model (fake or anthropic-sim) and one to four distinct source IDs. Owner resolves excerpts from current fields or document IDs. Returns text and simulated actual usage, or invalid, conflict, budget, interrupted or storage. Save separately with portfolio.save. |
| portfolio.usage() | Integer simulated cents reserved or consumed today in UTC. |
| portfolio.work(input) | Require requestId UUID, projectId, expectedRevision and strict action. Supports create (optional creator, suggest and `ownerCheck: true`, the owner's mark set while filing), edit, accept, dismiss, order (Next up item IDs), claim, progress, review, handoff, release, return, close, comment, hold, unhold, unreserve, scope, attach, document, snooze, ask, answer and ownerCheck. Review of an agent's own task moves it to Done (B59). Typed requests (B60, ADR 0044): an agent's `review` of the owner's work opens the owner's Verify, or a Review by the agent the item names, and takes optional `verify` fields and `concerns`. `ask` is an agent's: `kind: "decide"` with `decide` (question, why, options, recommend, fallback) and optional `blocks`, or `kind: "review"` with `for`, a full-access agent asking another agent to review work in Review. `answer` takes `request` and `outcome`: the owner answers or dismisses a Decide, with `choice`, `note` and `decision` (`id`, optional `title`) for the Decision document it writes in the same write, and the owner or the named agent approves a Review. `ownerCheck` (`on`) is the owner's mark that no agent may close the item. `close` gains `request`, the Verify it passes, with up to ten `followUps` (`id`, `title`) and ten bug `closes`; `return` gains `request`, the Verify it fails, with an optional `bug` (`id`, `title`, `note`) filed under the work, or the Review it sends back. New IDs are the caller's. Returns the revised project or conflict, cycle, blocked, held, reserved, unscoped, claimed, expired, invalid, storage, `forbidden` (not the caller's to do: an agent answering a Decide, passing or failing a Verify, settling its own request, filing work with the owner's mark, closing or dismissing work the owner marked, moving the owner's work into an agent's task, or closing work under the rule of ADR 0044) or `limited` (too many open requests). `forbidden` and `limited` carry `why`, the reason in plain words, and so do `invalid` and `expired` where the reason alone doesn't say what to do. See packages/contracts/work.ts and ADR 0008. |
| portfolio.launch(input) | Specify projectId, expectedRevision and action. For add provide origin (local or manifest), locationId and source JSON text. For remove or run provide only the name alongside the target and action. Run requires fresh native approval. Returns ok with the revised project or a failure reason. An unrecorded result means execution may have occurred. |
| portfolio.harness(input) | Desktop only, not a client method. status returns the in-memory Agent Lookout projection: enabled, port, platform, state (off, starting, ok, absent, slow, oversized or invalid), version, read times, sources with whether they report waits, sessions and manual links. Sources also carry an optional machine, detail and advice and three capability levels (status, needs-you, quiet-for) with reasons. refresh polls once while enabled and returns the state. configure takes enabled and a port from 1024 to 65535. link takes a listed sessionId and a projectId with optional itemId, or null to unlink. Settings and links are device-local files. Hub never starts, stops, answers or jumps to a session. See ADR 0028. |
| portfolio.inbox(input) | Desktop only, not a client method. list returns the agent requests held for a native confirmation: id, agent, action, message, detail, project, created, expires and whether its confirmation is open. approve opens the native confirmation for one request and returns approved, cancelled (the request keeps waiting) or gone. deny takes an optional comment of up to 1,000 characters and returns denied or gone. Requests live in memory for up to ten minutes. An agent whose request is denied gets `{ ok: false, reason: "denied", comment }`, and one that waited too long gets `expired`. See ADR 0032. |
| portfolio.docs(input) | Desktop only, not a client method (ADR 0044, B66). list takes a projectId and optional refresh, indexes that project's linked folders in the inspection worker and returns the index: per location its state (a location check result, slow or synced), sync service, left-out names with reasons and whether it was limited, and documents with an opaque 32-character ID, path inside the location, title, headings, size, time and tooLarge. An index younger than two minutes answers again; refresh reads again at most every five seconds. read takes a projectId and an ID from that project's index and returns the text up to 256 KiB, or gone, too-large, unavailable or refused. search takes a query of 3 to 240 characters and an optional projectId for the open project, which it may index with cloud-synced locations left unread; it searches only projects indexed this session and returns up to eight hits and how many projects it searched. No request carries a path. Invalid requests, unknown projects and unknown document IDs reject. Indexes live in memory until the window closes. |
| portfolio.backup() | No arguments. Write a manual snapshot at a fixed profile location. Return boolean success. No restore or filesystem capability crosses IPC. |

All calls require the exact bundled page and main frame. The browser demo substitutes origin-local storage. See packages/contracts for Zod definitions. Example creation request follows.

```json
{"version":2,"requestId":"e6b47934-001c-4aa7-a09b-92693bff006a","expectedRevision":0,"fields":{"title":"Radio"}}
```

To edit, supply id, current expectedRevision and a fresh UUID requestId. Replace the whole field set. Missing optional fields default to Planned, Normal priority, empty categories, tags, brief, nextAction and resumeConditions and null revisitDate. Title trims to 1–160 characters. Use YYYY-MM-DD for dates. Label lists accept up to 32 unique comma-free strings of 1–80 characters. Match the original request exactly when retrying a write. SQLite returns the recorded revision on replay and rejects reused IDs with different content. Treat unconfirmed responses as uncertain.

Recovery CLI commands and activation instructions are in README. Commands require trusted operator paths. No raw database errors are returned by the save operation.

## Proposed multi-client protocol

Version operation envelopes independently from SQLite. Require requestId, operation, schemaVersion, validated payload and authenticated caller context derived from transport. Mutations also require idempotencyKey and expectedRevision. Persist a hash of canonical input and result atomically with the write. Replaying identical input returns the prior result. Reusing a key with different input conflicts. Reject unknown fields and unsupported versions. Limit payloads, page sizes and deadlines before allocating work.

| Family | Planned operations | Gate |
|---|---|---|
| projects | list with opaque cursor, get, create, updateStatus, attachReference | Project read or write scope. Reference changes require owner intent. |
| work | claim, report, review, handoff, release | In one transaction check revision and active lease, write event and revision. Return conflict to losing worker. |
| knowledge and ideas | search, draft, promote | Filter before retrieval. Preview changes before committing. |
| inference | estimate, submit, cancel | Context approval, configured provider and reserved budget. |
| tools and pipelines | inspect, plan, approve, run, cancel | Only authenticated human UI issues execution approval. CLI and MCP cannot mint their own grants. |

Map invalid input, unsupported version, forbidden, missing, conflict, busy, budget exceeded and internal errors to stable codes with safe message, requestId and retryable flag. Only retry transient reads or idempotent requests. Publish CLI exit-code and MCP error mappings and run the same conformance suite before A04. Prefer local stdio. Any network API needs a new threat review.

## Local agents v1

Full sessions add projects, project, schema and desktop. See [ADR 0026](docs/adr/0026-agent-sessions.md) and [command formats](CLIENTS.md#full-access-commands). A desktop call wraps a method-specific input. Its top-level requestId is for correlation only. Individual commands keep their own revision, replay and approval rules.

### Issue operations

See [client setup](CLIENTS.md). Both transports forward schemaVersion 1, operation, requestId and payload. Caller scope is assigned by the desktop. Limited issue grants bind one project and reject other project IDs. Full sessions require projectId on issue calls except standard. Both reject unknown fields. The grant part of a lease identity comes from the channel. A client may add an optional `session`, of 1 to 64 letters, digits, `.`, `_`, `:` or `-`, which divides claims among sessions of its own grant and cannot reach another grant's (ADR 0043). Each mutation uses requestId as its retry key and requires item id and expectedRevision. A refusal as `forbidden` or `limited` carries `why`, the reason in plain words; so does `invalid` for hidden characters in text for the owner, and `expired` for a bug that must be claimed itself. Any image field is refused as `invalid` until B61 (B60). Replaying a command with the same requestId, grant and input returns its original revision, whatever expectedRevision or session the retry carries. A `conflict` reply adds `cause` (`stale`, `replayed` or `unknown`) and the project's current `revision` (B50). Write replies give `stage` (B59).

| Operation | Additional inputs |
|---|---|
| list | Optional offset and requestId. Returns title, project revision, up to 25 work summaries and next offset. Each summary gives `claimedUntil`, `mine`, `expired`, `holder` (name and session of a live lease), `worker` and `handedTo` (B51), `tier` (`owner` or `agent`) and the `parent` key (B59), and `request` (`id`, `kind`, `for`) and `ownerCheck` (B60). Restart if revision changes. |
| inspect | id or key, optional before. Adds `tier`, `parent`, up to 50 `tasks` (key, title, stage) and `rollup` (done, inWork, blocked, toDo, total) (B59), and `requests` (the latest ten, each note cut past 1,500 characters), open `bugs`, `ownerCheck` and `unchecked` (B60). |
| issue | title, scope, acceptance, dependencies. From an agent it files an open suggestion for triage, and the reply says `suggestion: "open"` (B59). |
| task | parent (ID or key), title, optional note and dependencies. Adds a subtask under work the caller's session holds by a live claim, up to its issue. Returns `expired` without that claim, `claimed` when another session holds it, `invalid` for an epic, milestone, Done item or suggestion, and `unavailable` for a key outside the grant (B59). |
| claim, release | None |
| progress | note |
| review | note, evidence, verification, remaining, and optional test, expected, build and concerns. The owner's work moves to Review and opens the owner's Verify, or a Review by the named agent reviewer, which the reply names in `request` (B60). An agent's own task moves to Done and its lease clears (B59); a concern on it counts for the owner's work above it (B60). |
| decide | question, default, and optional why, options, recommend and blocks. Raises a Decide for the owner on the item; `blocks` holds the work and needs the caller's live claim on the item, or asking from the task it holds (`expired`, `claimed`). The reply gives `request`, `blocks` and `hold`. `limited` past the open-request limits (B60). |
| requests | Optional id, a request ID, and offset. A project's requests, open first, 25 at a time, or one in full with the owner's answer and the Decision document. Same access as inspect; answered while paused (B60). |
| queue | None. Rows add `answered`, the owner's answers to the agent's questions, by its name, until it works on the item again (write access); `review` (`request`, `by`), an open Review that names the agent (full access); `request`, the question holding the item; and `returned.bug` while the bug is open (B60). |
| handoff | note, recipient and kind (Human or Agent) |

CLI status 0 indicates success, 2 invalid input, 3 forbidden, 4 unavailable or expired grant, 5 domain or storage error. MCP uses newline-delimited JSON-RPC initialization, ping, tools/list and tools/call. Tool results are JSON text with isError on denial or failure. Protocol errors use -32700, -32600, -32601, -32602 or -32002. The CLI accepts lines of up to 2,097,152 characters. Owner framing limits requests to 2 Mi characters and responses to 32 Mi characters, including authentication. Unauthenticated requests have a five-second idle timeout. Clients wait up to 15 idle minutes for responses to allow time for native prompts. Never assume a timeout means a write failed.

## Discovery

The desktop portfolio.discover bridge accepts one strict tagged command from the bundled main frame. Scan opens the native picker. Image uses candidate and image UUIDs. Import accepts a candidate UUID, title, optional category and optional normalized cover. Discard clears the review. Status requires project ID, revision and Git location ID. Sync requires project ID, revision and public owner/name. Unlink requires only the project target and revision. No command accepts a source path, remote URL or credential. Return a scan report, selected bytes, local status, updated project, discard acknowledgment or a fixed error. See packages/contracts/discovery.ts and ADR 0012.

## Operations

portfolio.operate accepts projectId, projectRevision, expected operations revision and one strict action from packages/contracts/operations.ts. Read returns project operations. Register, validate, activate, start, advance, reconcile and cancel use compare-and-swap. Approval and outputs cannot be supplied by the renderer. See ADR 0013.

Schema 11 adds optional steps on start, automate for graph runs, resume and evaluate with exact baseline and candidate digests. A stale cancellation can stop scheduling for its specific run. All other mutations require the current operations revision.

Schema 12 adds a team action with open, delegate, handoff, override, revoke and publish commands. The owner resolves role, project, grant, remaining budget and stage. Publication returns the updated project alongside operations. Only full sessions can request these commands through CLI and MCP. Owner approvals remain native.

The client now includes standard, inspect and issue. Review requires note, evidence, verification and remaining. See CLIENTS.md. The shortcut bridge, on Windows and macOS only, lists, adds via native picker, removes or opens by stored UUID. Open also checks project revision and optional location UUID. No arbitrary path or argv is accepted.

### Collection utilities (B14)

The same desktop discovery command accepts watch (picker and approval), watches (list), configureWatch (ID, enabled, minutes, exclusions), poll (summary only), watched (new review), unwatch, batch (1–500 distinct IDs with status, priority, categories and tags), group (review IDs and provider), design (project revision and provider) and compare (same target as status and optional token flag). Credentials never cross the bridge. Polling preserves pending reviews. A scan can include directories with parent IDs. The arrange action accepts a correction and up to 3,000 distinct, current directory IDs. Undo takes an empty list. The watched review boundary action takes a review ID, role and remember flag. resetBoundaries accepts only a review ID. The owner recomputes eligible candidates, and only those IDs can be submitted for preview, classification or import. See ADRs 0022 and 0023. See [ADR 0017](docs/adr/0017-collection.md).

## Catalog configuration

The bundled main frame reads portfolio.preferences() and submits the complete validated record with its loaded revision to portfolio.preferences(record). The owner rejects stale revisions, changes to issue stage mappings and unsafe removals. Project statuses accept a completed flag. Retiring a project status or priority requires an appended retired entry with its original ID, group, name and live replacement ID. Work fields accept optional stageId, kindId and priority. A missing priority inherits the project's priority. CLI and MCP continue to use semantic stages and kinds. See ADR 0018.

## Housekeeping controls

Desktop discovery accepts ai, saveAI, storeKey, removeKey and testAI. Requests never contain a credential. The response contains nonsecret settings, key presence by provider, protection availability and UTC usage. Group accepts an optional categories or tags feature with up to 25 active candidate IDs. The owner enforces the master switch, feature, budget, provider, review expiration and approval. See ADR 0020.
