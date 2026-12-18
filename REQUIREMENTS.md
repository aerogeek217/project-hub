# Requirements and acceptance criteria

Each row defines a release test for its earliest target phase. Phases 0 through 8 have local implementations. The B01 Windows release gate remains open. Security requirements apply as soon as the relevant capability exists. Use synthetic data and fake providers unless a test explicitly calls for Windows.

| ID | Phase | Requirement | Acceptance test |
|---|---:|---|---|
| F01 | 0 | Reproducible workspace | With Node 24 and pinned pnpm, frozen install succeeds without a lockfile change. Run check on Linux and Windows. |
| F02 | 0 | Independent local core | Run the built service twice on a temporary database, observe v2 JSON both times, verify FTS5 updates and rejection of a future schema. |
| F03 | 0 | Browser shell | Load six synthetic projects, go offline, switch view, intersect status and text, inspect a brief, dismiss and clear empty results. |
| F04 | 0 | Isolated desktop | With a fresh memory store, smoke mode renders local empty state with no renderer require and verifies a save and edit. Invalid bridge data produces an error and zero samples. |
| F05 | 0 | Windows delivery | Windows CI builds an x64 NSIS executable, checks unpacked app startup and uploads installer and SHA-256. Verify installation separately on a clean account. |
| F06 | 0 | Maintainable design | Review ADRs, threat boundaries, numbered backlog, development skills and release procedure in Git before merging. |
| C01 | 1 | Folderless projects and classification | Create offline, assign two custom categories and two tags, rename a category, restart and confirm membership. |
| C02 | 1 | External references | Attach two folders and two Git roots, move one offline, see it marked missing, relink and detach without writing source files. |
| C03 | 1 | Resume state | Change lifecycle, priority, brief, next action, revisit date and resume conditions. Reopen and verify ordered history, actor and previous values. |
| C04 | 1 | Portfolio | Select manual cover or fallback, toggle grid/list, combine category, status and tag filters with global search. Results and selected project agree. |
| C05 | 1 | Named launches | Import a versioned manifest and add a local launch. Reject invalid versions. Preview resolved arguments and working directory, cancel with zero processes, approve one and capture exit status. |
| C06 | 1 | Portability | Export Markdown and versioned JSON offline. Restore scheduled snapshot on clean profile and compare records, history and managed file hashes. Corrupt archives fail before replacement. |
| W01 | 2 | Work hierarchy | Add epic, milestone, issue, subtask, dependency, comment and attachment. Reject a cycle. Move card and verify parent, table and board agree. |
| W02 | 2 | Roadmap and assignments | Move an unscheduled item Now → Next → Later, add optional dates and distinct human/agent assignee, worker and reviewer. Reload without loss. |
| W03 | 2 | Exclusive work | Race two clients for the same revision. One succeeds. Record progress, review, handoff and release. Stale writes fail without mutation. |
| W04 | 2 | Project knowledge | Search decisions, requirements, research and designs. Follow sources back to revisions and verify activity records on edit. |
| W05 | 2 | Revisit queue | With fixed clock test due today, future, stale and recently active projects. Snooze and verify new ordering. |
| A01 | 3 | Optional inference | Select model by task. Swap a simulated Anthropic adapter for a fake without changing core. With no key, still use all manual actions offline. |
| A02 | 3 | Context and resume | Inspect selected excerpts and estimated cost, exclude a private document, generate a cited resume draft and reject it without changing the brief. |
| A03 | 3 | Spending and credentials | Two concurrent reservations cannot exceed cap. Reconcile actual usage after success or interruption. Verify key absent from SQLite, logs, backups and export. |
| A04 | 3 | External clients | Run identical list, claim and handoff scenarios through CLI and MCP with scoped grants. Deny unauthorized writes. Document Claude Code, Codex and Antigravity setup and record client compatibility individually. |
| I01 | 4 | Ideation | Capture an independent idea from a customized category template, resume multiple chat turns, compare alternatives, research and feasibility with sources. |
| I02 | 4 | Promotion | Preview extraction of requirements, prototype plan, knowledge, roadmap, issues and pipeline. Cancel unchanged or promote once with original transcript and links retained. |
| D01 | 5 | Discovery | Scan a synthetic tree containing links, duplicates and malicious instructions. Review optional AI classification. Accept selected matches only. Source hashes and timestamps remain unchanged by app writes. |
| D02 | 5 | Generated previews | Rank existing images, screenshots and approved CAD/3D renders. Handle invalid and oversized inputs. Preserve manual override. |
| D03 | 5 | Git and GitHub | Show local branch and dirty state offline. Link a remote with consent, handle denied access and rate limits, keep cached data visibly dated. |
| T01 | 6 | Tool registry | Validate all fields in TOOL_SPEC for commercial, open-source, AI and custom tools. Detect missing dependencies and quarantine proposed discoveries. |
| T02 | 6 | Tool development | Suggest a missing tool, review a generated implementation in isolation and require independent validation and approval before activation. |
| P01 | 4 | Documented workflows | Save two immutable versions of a skill and workflow. Reopen earlier steps, human gates and expected evidence without execution. |
| P02 | 6 | Assisted runs | Execute one approved step at a time across tool, inference, agent, API, human and validation steps. Inspect artifacts, cost, duration and provenance after interruption. |
| P03 | 7 | Automated DAG | Reject cycles and incompatible types. Run independent steps, block failed descendants, cancel and resume without duplicating side effects. |
| P04 | 7 | Evaluation | Replay a pinned fixture across two tool or pipeline versions, compare quality, latency and cost, flag injected regression. |
| O01 | 8 | Orchestration | Two agents with different grants coordinate work, honor review gates and stop on revocation or exhausted budget. |
| S01 | all | Local operation | Disconnect network and remove credentials. Launch desktop, read local data and perform every shipped manual local workflow. External features explain unavailability. |
| S02 | all | Untrusted data | Render hostile text inertly, refuse arbitrary IPC, never auto-run discovered commands, and reject tool requests for direct machinery control. |
| S03 | all | Data ownership | Inspect app writes during import, backup and deletion. Only managed storage changes unless a specific external effect is separately authorized. |

F01 and F05 require runner evidence. Manual Windows release checks are tracked in BACKLOG. F03 is a demonstration of C04 interactions, without persistent catalog editing.

## Harness-first extensions

- H01 supplies common issue rules to agents and requires scoped issue creation, a claim and evidence before review. Owners close work.
- H02 opens user-picked Windows application shortcuts after per-launch consent. No hard-coded application integrations.
- H03 scans a saved root while open, shows unlinked matches and creates up to 25 reviewed projects atomically without changing external files.
- H04 reports the configured remote offline and compares a tracked GitHub branch after consent without executing Git or uploading local content.
- H05 optionally requests categories or cover parameters from Claude or OpenAI after owner review. No provider dependency for planning, development, tests or local workflows.
- H06 supports ordered, colored definitions, defaults and completion mappings. Rename a stage without changing claims or dependencies. Protect issue behavior. Retire statuses and priorities with atomic replacement, preserve history and restore v12–14 backups. H11 provides keyboard-accessible category and tag suggestions with removable chips and one focus indicator.
- H07 exposes project work through global Issues. Combine project, type, stage, priority, assignee, blocked, overdue, unassigned and review filters. Edit the same issue from both views offline.
- H08 expands H03 to a bounded tree with counts, partial selection, bulk metadata and individual overrides. Keep edits in single cover review. Review up to 500 new projects per scan, including new descendants of linked folders. A duplicate cancels the transaction. H12 groups nested matches under project boundaries, allows explicit promotion without markers, and applies identity-checked, resettable device-local decisions to watched scans. H13 uses one searchable tree for temporary corrections, immediate children, grouped contents, exclusions and undo. Retain valid checked rows after corrections and recompute partial groups. Start unchecked. Only checked projects may be reviewed for batch import or imported, including through a cover preview.
- H09 stores multiple picked watches. Disable, reschedule, exclude a named directory, manually review and forget one without affecting another. A concurrent poll must not invalidate a manual review or replace its newer summary.
- H10 starts paid AI disabled. Configure the preferred provider, model IDs, category, tag and cover permissions, attempt and spending limits. Test model access without sending catalog data. Save, replace or remove a Windows-protected key without returning it to the renderer. Reserve before dispatch and retain maximum estimates for unknown usage.
- H14 manages device-local destinations with optional status IDs and available space. Offer a move after a matching editor status change, allow manual choice across disks and require native approval for each linked folder. Keep status on cancellation. Reject collisions, unsafe trees and stale links. Verify cross-volume data before committing the link and removing originals. Surface interrupted moves without automatic deletion.
- H15 hides linked folders in discovery and search by default, preserves independent nested matches and provides Show linked. Keep the project close button visible while scrolling, support Escape and backdrop dismissal, and explain unfamiliar controls on demand.
- H16 extends A04 with opt-in, separately revocable full CLI and MCP sessions across all projects while Hub is open. Keep narrower issue grants available. Use desktop validation and human confirmations. Show live activity without exposing tokens or request bodies.
- H17 opens a project as a page whose default Focus tab shows each top-level epic as an area with stage counts, its current item and holder, and anything waiting on a person. Next up and ideas derive from stage and lane. Open an area in place and add an idea or planned item under it through the existing create command. Plan shows areas against Ideas, Planned, In work and Done. Escape returns to the portfolio with focus on the project. Verify keyboard order, text alongside color and a revision conflict that keeps the typed text.
- H18 lets agents suggest ideas that count as planned only after the owner accepts them. Dismiss hides a suggestion and keeps its history. Next up keeps an explicit order. Upgrade to schema 15 after a snapshot and restore v14 backups.
- H19 shows sessions from external agent harnesses read-only, linked to projects and issues where possible. Sessions that cannot report waiting are labelled by how long they have been quiet, never as waiting. Hub never starts, stops or answers a harness session. Offline or absent sources leave every other view working.
- H20 gives each project a unique key prefix and each item a number derived from creation order, shown as keys such as PS-12. Renamed prefixes stay as aliases. Search, CLI and MCP accept keys within the caller's scope, and an out-of-scope key reads as not found. Upgrade after a snapshot, assign prefixes to existing projects and restore v14 backups.
