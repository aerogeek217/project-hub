# 0044 · Owner workflow: requirements, two tiers and review settings

Proposed. B58 implements the simpler interface on today's data and B59 the two tiers; the rest is not implemented. Covers H33–H43, with W01, W02, W04, H01, H17, H18, H26, H27, H31 and D03. Tracked as B56–B69. The screens are agreed and described in UX_SPEC under "Owner workflow screens". Builds on ADRs 0027, 0032, 0033 and 0037, and on the owner decisions in ADR 0043.

Agents now do most of the implementation, so work is cheap and the owner's attention is what runs out. The owner moves in and out of development over weeks and between agents, and wants to see where things stand without reading the details. Hub treats every item alike:

- An agent's subtask, a finding it filed and the owner's own requirement share one backlog, one board and one Review stage. The issue standard tells agents to file every distinct piece of work and every finding as an issue.
- Requirement documents in Knowledge are prose with no status and no link to work. Areas (top-level epics) have no acceptance criteria. Nothing says whether a requirement is met.
- Review is one stage. A question for the owner has no form and arrives as a note or a handoff. An item reaches the Inbox only when its reviewer field names a person, so an agent's `review` with no reviewer never reaches the owner.
- Ideas live in two places: the Ideas page (ADR 0011) and the Later lane in each project (ADR 0027). Later means both "someday" and "planned, not now".
- Evidence is text only, up to 32 KiB, so an agent cannot show a before and after screenshot.
- Only the owner closes work, unless closure is delegated to a full-access agent. There is no per-project setting, and agents are not told what the owner wants to see.
- For software projects the real documentation lives in the repository. Copies in Knowledge drift.
- The interface is cluttered. Most of its screens serve setup and Phase 4–8 features the owner does not use day to day.

## Decision

**Two tiers.** The owner's tier holds requirements, capabilities, the issues the owner files or accepts (features, bugs, enhancements), ideas and decisions. The agent tier holds the subtasks agents create to deliver an issue. Agent subtasks are hidden by default and roll up into their parent as counts of done, in work and blocked. **Show agent work** reveals them in every view. Agents never create peer issues for steps of their own work. Unrelated findings and ideas go to triage. This is structure, not a filter, so counts, boards, Next up and dispatch stay free of agent steps without each view needing its own rule.

**Requirements are records, apart from work.** A requirement has a key, a statement, acceptance criteria and a parent capability. Capabilities are today's areas. Keep three levels: intent (the project brief), capabilities and requirements. Anything finer is work. An issue cites any number of requirements and a requirement any number of issues, which is how this repository's backlog rows cite requirement IDs. Status is computed:

| Status | Meaning |
|---|---|
| Proposed | Filed, not yet accepted by the owner |
| Accepted | Accepted, no linked work started |
| In work | A linked issue has left To do |
| Delivered | Every linked issue is in Review or Done and a Verify request is open |
| Verified | A Verify request passed. Records who verified, the owner or an agent under Delegated |
| Deferred, Dropped | Set by the owner |

Only Accepted, Deferred and Dropped are set by hand. Verified comes from a passed Verify. Only the owner creates, edits, accepts or retires a requirement. Agents propose through triage. A Verified requirement with an open bug shows the bug beside its status.

**Typed requests replace the generic review.**

- **Decide:** the question, options with trade-offs, the agent's recommendation, what it blocks and what happens by default. The answer is saved as a Decision document, a lightweight ADR, and returned to the agent.
- **Verify:** what changed, steps to test, the expected result, where to get the build or branch, and evidence. The owner answers Pass, Fail or Pass with follow-ups. Fail files a bug under the same requirement with the owner's note and images.
- **Review:** a code or design review, when the setting asks for one.
- **Approve:** gated actions, as in ADR 0032, unchanged.

The review setting decides which requests reach the owner, not whether the reviewer field happens to name a person. An agent cannot answer its own request.

**Review settings.** Each project has a level, with a portfolio default and overrides per capability:

- **Hands-on:** the owner approves an agent's plan before it claims an issue, verifies every issue and triages every finding.
- **Checkpoints**, the default: the owner owns requirements and decisions and verifies issues. Agents close their own subtasks with evidence and triage their own findings, which the owner sees in triage history.
- **Delegated:** agents may close issues with evidence, marked as verified by an agent. The owner sees decisions, failures and a sample of agent-verified issues to spot-check.

At every level the owner decides requirement changes and gated actions, and agents must raise failed or skipped tests, security-sensitive changes and large overruns as requests. Hub enforces what it can see: which closes it refuses, whether agent issues need acceptance, and the sample. The rest is a rule in the guide. Agents receive the setting through the guide, `queue` and `inspect`. The owner should judge whether to change a level by how often agent-closed work is reopened or later produces a bug.

**One triage queue.** Bugs and enhancements the owner captures (steps, expected and actual results, an image), agent findings, agent ideas and dropped handoff notes arrive in one queue. Each is accepted into a requirement or issue, merged into existing work, parked as an idea or dropped, with history kept. Under Checkpoints and Delegated an agent may pre-triage, by reproducing a bug or proposing a priority, and the owner confirms. Nothing in triage counts as planned. This generalizes the open, accepted and dismissed suggestion state of ADR 0027.

**One kind of idea.** An idea is scoped to the portfolio, where it may become a project, or to a project, where it may become a requirement or issue. The Ideas conversations and Later-lane ideas merge into it. Later then means planned, not now.

**Docs from the repository.** A Docs view lists Markdown from a project's linked folders, such as README, ARCHITECTURE and docs/, read-only and rendered inert per ADR 0040, and searchable from the command palette. Hub never writes these files. Knowledge keeps decisions and notes for projects without a repository. Docs stay out of the way by default.

**Evaluation images in `_hub`.** Screenshots for the owner's evaluation are temporary, so they do not belong in projects or in backups. Hub owns a `_hub` folder outside every project, beside the context folder, with one subfolder per project key: `~/Project Hub/_hub/<KEY>/`, or `~/Project Hub (<name>)/_hub/<KEY>/` for a named profile, whether the context folder is on, off or moved. Agents save PNG, JPEG or WebP files there and name them in a request, optionally as before and after pairs. Hub reads only that folder, checks the type from the file's bytes and its size, and shows pairs side by side. It deletes the files 7 days after the request is resolved. **Keep** copies an image into managed storage, where it becomes an artifact and enters backups. Connected agents get the folder's path from the client and need no context folder.

**Pull request evidence.** A linked pull request's state and checks show on the issues it names, read-only and after consent, beside the agent's own evidence, under D03's rules for offline use, denied access, rate limits and dated cache.

**Release notes.** Hub drafts notes from requirements verified since a date or tag, grouped by capability, for the owner to edit and copy. It publishes nothing.

**A simpler interface for situational awareness.** On return, the first screen answers what needs the owner, what is moving and what landed, across projects. Screens the owner rarely uses move out of the main navigation. B56 agreed the screens with the owner from a clickable mockup, and B58 builds them first on data that exists today, so the owner gets the simpler interface before the new records arrive.

**Acceptance test for the whole.** ROADMAP already plans to manage this repository in Hub after Phase 3. B69 imports its REQUIREMENTS, BACKLOG and ADRs with stable IDs and runs one backlog row through Decide, work and Verify in Hub.

## Fit with earlier decisions

- ADR 0027: areas become capabilities. Accepted agent ideas no longer go to the Later lane; they leave triage as issues or parked ideas.
- ADR 0032: the Inbox gains Decide, Verify and Triage. Routing by setting replaces the rule that a review needs a human reviewer.
- ADR 0033: dispatch offers owner-tier issues only. Agents create their own subtasks after claiming.
- ADR 0037: `_hub` sits beside the context folder's drop box and follows its rules for untrusted files. Dropped notes go to triage.
- ADR 0043 and B52: a dependent may start when its prerequisite reaches Review, so waiting for the owner's Verify does not stop agents.
- B54: its blocked state with a reason and its several review verdicts per issue move to B60.

## Rejected and set aside

- **Requirement text on epics**, one requirement per epic. Simpler, but an issue often serves several requirements, and the owner would maintain status by hand.
- **Hiding agent issues with a filter.** The flat list would still fill counts, boards, Next up and dispatch.
- **Status set by hand.** It goes stale.
- **One global review level.** Too much for documentation, too little for a data migration.
- **Images in project folders**, which accumulate in repositories, or **always in managed storage**, which fills backups with temporary files.
- **Copying repository docs into Knowledge.** They drift.
- **Set aside by the owner:** estimated review minutes, a cap on requirements in work, evidence required per issue type, a readiness rule for dispatch, a digest since the last visit and a guided weekly review. Revisit if B69 shows the need.

## Security impact, expected

- Docs add a read path from linked folders. Use the bounded, link-refusing reads of packages/platform and inert Markdown. Never follow links or load images from documents.
- Evaluation images are untrusted files written by agents. Accept PNG, JPEG and WebP only, checked by content, with limits on bytes and pixel dimensions. Refuse SVG, links and hidden or oddly named files as the drop box does. Render from memory without file paths. Hub deletes only inside `_hub`, which it owns, so S03 holds.
- Requests carry agent text that is inert like every other note. An agent cannot answer its own request or change a requirement.
- Pull request reads stay read-only and consented under D03.
- Update SECURITY before B60, B61 and B66.

## Migration, expected

Requirements, typed requests, tiers and the merged ideas need a schema change. Take a snapshot first, restore backups from v18 and from the coordination work's v19 and v20 (B70, B72, ADR 0046), and offer existing Requirement documents and Ideas conversations as drafts rather than converting them silently. Existing Later-lane ideas become parked ideas. The `_hub` folder and the review settings are device-local or catalog settings with no backup content. Each backlog row states its own rollback. Schema numbers 19 and 20 are reserved for the coordination work, which merges to main first, so this design's first schema step is 21 or later. B60 builds its blocked state with a reason on B70's hold rather than beside it.

## Open questions

- Settled (21 December 2026): `_hub` lives beside the context folder, at `~/Project Hub/_hub/`, or `~/Project Hub (<name>)/_hub/` for a named profile, and stays there whether the context folder is on, off or moved. It is outside projects and Hub's data folder, so images stay out of repositories and backups.
- Settled (21 December 2026): Hub keeps an evaluation image 7 days after the last request naming it is resolved, or 7 days after the image last changed if that is later. An image no request names goes 7 days after it last changed, and an open request keeps its images.
- Requirement keys: the mockup uses a separate series such as `PS-R3`, and `OS-D3` for decisions. Confirm in B62.
- Which moved screens are removed for good. B58 keeps each one reachable from Settings or More until the owner decides.

## Implementation notes (B58)

B58 built the header, Now and the one-page project view from data Hub already has. It changes no IPC, schema or storage, so rolling back means installing the previous build. Where it differs from the agreed screens:

- **Requests.** Needs you on Now is the one list by that name, and the header counts it. A row opens the old inbox page, renamed Requests to suit the typed requests of B60, with its tabs and keys.
- **More.** The header has a More menu for screens the owner rarely uses: the old Portfolio, the control room, Ideas, Workflows and the Revisit queue. The project page has its own More link for Plan and Tools & runs. Back up moved to Settings, and Agent access, Agent sessions, Session sources and Discover open from an Open group in Settings.
- **Portfolio kept.** The Projects table on Now is the everyday list, but the grid, table, board, saved views and bulk changes stay as a Portfolio page under More until the owner decides. There, / focuses search; elsewhere it opens the palette.
- **Areas until B62.** The project map is titled Areas and shows each top-level epic's open work. Until requirements exist, Landed this week lists top-level work closed in the last seven days, and the Projects table counts top-level work done.
- **Agent tasks until B59.** An issue's "done of total" counts every item under it at any depth, because agent subtasks are not yet told apart. B59 replaces this with agent tasks only.
- **Live work always shows.** An agent's claim shows under its top-level work; if the owner closed that, under the nearest open work above it; else on its own. A linked session that needs you makes its work wait in Moving, In work and its chip alike, and a chip shows In work's words for held work. Work in Review waits on you even while an agent works on a task under it.
- **Revisit dates first.** In the Projects table, a project that is not Active shows its revisit date ahead of planned work, amber only once due.
- **Review stands in until B60.** Needs you lists every item in Review, whoever the reviewer is, so an agent's review with no reviewer reaches the owner. There are no Decide or Verify filters yet.
- **Triage before B64.** Open ideas an agent suggested are Triage rows, with Accept and Dismiss. Dropped notes stay their own kind under the Handoff filter.
- **No inert controls.** Report bug, Add requirement and the review setting button wait for B64, B62 and B63.
- **One clock, one count.** The header, Now and the project page read one clock that moves every 15 seconds, and Needs you, Moving and Landed are computed once for all three, so their counts always agree. Needs you changes only with its inputs, and each project caches its closures newest first, so Landed skips projects with nothing this week.
- **Dropped notes count without the bridge.** Notes dropped in the context folder count in Needs you whenever the folder reports them, even when the desktop's channel for held approval requests is absent. Held requests count only where that channel exists.
- **Blocked is red-brown.** Blocked work shows in red-brown with the word Blocked, so amber still means only something waiting on a person. "Agents paused" in the header is not amber either, because nothing waits on anyone.

## Implementation notes (B59)

B59 built the two tiers with no schema, IPC or storage change. A B58 build reads every B59 write, showing agent tasks as ordinary subtasks, findings as triage ideas and a closed task as a Done subtask, so rolling back means installing the B58 build.

- **The tier rule.** An item is an agent task when it is a subtask, an agent made it, its parent is an issue or subtask, and it is not a suggestion. An agent made it when Hub recorded its create entry as an agent's, or when the item names an agent as its creator, as items filed before schema 17 do. The history entry wins over a named person, so an agent cannot lift its own step into the owner's tier. Tier does not pass down: work the owner adds under an agent task stays the owner's, listed in the detail, counted and never closed by an agent's `review`. Tier is derived from history and cached per project, never stored. Issues agents filed before B59 stay in the owner's tier. An agent task the owner moves under an area becomes the owner's.
- **Roll-ups.** Owner work counts its agent tasks at any depth as done, in work, blocked, to do and total, and reads "2 of 5 agent tasks done, 1 blocked". A hidden task still blocks the work that depends on it, and is named by its key.
- **`issue` goes to triage.** From an agent, `issue` files an open suggestion that keeps its scope, acceptance criteria and prerequisites, and the reply says `suggestion: "open"`. It counts as planned, and can be dispatched, only once the owner accepts it. Triage shows the scope's first line, past the Scope label. Refusing would lose findings from agents still on the old guide, and filing under the held issue would mean guessing.
- **`task`.** A new client operation adds a step under the issue the caller holds, or under one of its subtasks: a subtask in the parent's lane, To do, made by the agent. The caller's own session must hold a live claim on the parent or on the work above it, up to the issue, and nobody else may hold a claim there. Another session's claim, even on the same grant, gives `claimed`, as does the owner's after Take over. An epic, milestone, Done item or suggestion gives `invalid`. The claim is checked inside the write, after the retry lookup, so a retry with the same request returns the first result even after the claim has ended, and every new request is checked.
- **IDs are never reused.** A create from any path, a client, the desktop or the owner's own screens, refuses an ID an item already has, and a new document refuses an existing document's ID, with a `replayed` conflict. Plan promotion and team publish save work without a request record, so before this an agent could send such an item's ID as its request ID and replace the owner's issue with a hidden task.
- **`review` closes a task.** On an agent task, and so only on a task an agent made, `review` moves it to Done at once, clears the lease and keeps the evidence as the note, with no release. It works from the task's own claim, or from the claim above it while nobody holds the task. It is the existing review event, so there is no new event type, and the rule applies to the desktop's `work` too. On the owner's work, `review` still moves it to Review. Every write reply gives `stage`. `list` and `inspect` give `tier` and `parent`, and `inspect` also gives up to 50 tasks and the roll-up.
- **One switch.** Show agent work is one switch for the whole app, off at every launch and kept until Hub closes. It sits on the project page, All work, All work across projects and the control room, and in the palette. With it on, agent tasks show in those places marked "Agent task · name", naming the agent Hub recorded rather than the creator a task names, and a chip's detail lists them after the owner's own subtasks, which always show. An agent task in Review reads "In review" in plain text, since it waits on nobody. Now, Needs you, Next up, Ready to dispatch, Areas, the header count, the Projects table and the context folder never list agent tasks, whatever the switch says. Ready to dispatch still offers the owner's own subtasks. Palette title search follows the switch, and an exact key always opens its item.
- **Take over.** With the switch off, an agent's work on a task shows on the owner's work above it. Take over then claims that work, and its accessible name says so: "Take over SY-3, not the agent tasks under it". The agent can add no more tasks anywhere under that work, even under a task it holds, and the tasks it has claimed stay its own to finish. The message after Take over says so. With the switch on, the lane shows the task, and Take over claims the task.
- **Known gap until B63.** A full-access session can still create issues, accept suggestions and add subtasks through `desktop` and `work`, as SECURITY allows. The guide tells it not to, and the tier rule still hides any subtask it adds. Refusing owner actions to full sessions is B63's.
- **The palette closes at once.** Escape or a click outside now closes the command palette straight away, as choosing a result does. Before, a Ctrl+K that arrived ahead of the dialog's close event did nothing.

## Implementation notes (B66)

B66 is built in three steps. Step 1 adds the docs contract, the rule for what counts as a doc, and the reader in packages/platform. Step 2 adds the desktop source and `portfolio.docs`. Step 3 adds Docs on the project page and doc and note rows in the palette. None changes the schema or stored data; the bridge method is optional, so rolling back means installing the previous build.

- **Palette search starts no scan.** The owner decided that the palette searches docs only in projects indexed this session: those whose Docs the owner opened, plus the project open at the time. It never indexes every project, because the owner rarely reads docs, and reading every linked folder on the first search could wake external drives and slow network folders. So `list` is the one request that indexes a project on purpose, `search` names only the open project, and core's `docSearch` searches just the indexes it is handed.
- **Cloud-synced folders.** A build for a search passes `synced: "skip"`, which leaves a location in OneDrive, iCloud Drive, Dropbox or Google Drive unread and marked `synced`, so a later `list` reads it. Only opening Docs reads such a location.
- **What counts.** Markdown (`.md`, `.markdown`) at the top of a location, READMEs up to two folders down, and any Markdown under a top-level docs, doc, documentation, adr, adrs, decisions, architecture, design or rfcs folder, up to four folders down. Hidden names and build folders are skipped quietly. A link, a special file or an odd name where a document or folder would count is listed as left out, with control and direction characters made visible. The name rule applies Windows' device, stream and alias rules on every OS.
- **Limits.** One table, `docLimits`: 300 documents, 500 folders, 2,000 entries a folder, 64 KiB read from each document and 16 MiB a project for titles and headings, 256 KiB to show, 32 headings of 120 characters, 20 seconds and 50 left-out names a location. Later documents past the byte budget are listed by file name. The time limit is checked between file operations; a call that hangs on a network drive is for step 2's worker stop.
- **Reads.** Each location passes the location check first. Every folder and document is checked with lstat. Files open without following links and must keep their device and inode and have a single link, and after a file is read the folders above it are checked again. `readDoc` takes the stored relative path, throws for one the rule does not allow, which only a forged index could hold, and checks every folder on the way. A file saved by rename is read afresh.
- **Paths and IDs.** An index carries each document's path inside its location, for display and grouping, never the location's own path. An ID is 32 hex characters of SHA-256 over the location ID and that path, stable across rebuilds.
- **The window's channel.** `portfolio:docs` is registered with `ipcMain.handle` and `authorize`, like `context` and `harness`, not through the client `Method` list, so the `desktop` tool refuses `docs`. Main checks the sender again before replying, so text goes only to the bundled page that asked. Requests and replies are parsed with the contract.
- **Where it runs.** Each index builds in the inspection worker under its 20-second stop. The reader's own budget is 15 seconds, so a slow folder returns what was read, marked `slow`, before the stop. A worker that stops marks every location `slow`, and one that fails or answers for another project marks them `inaccessible`; either is kept like any index, and Refresh tries again. One document's read runs in main.
- **Cache.** In memory per project, keyed by the identity of its locations, so a relink or detach drops it. A list answers from an index younger than two minutes; Refresh reads again at most every five seconds; builds for a project run one at a time, so requests that arrive together share one. A search reuses the open project's index for ten minutes and searches other projects' indexes only while their locations are unchanged. An index built for a search, with a synced location unread, never answers a list. At most 100 projects are kept, and closing the window drops them all. A read of an ID the project's index does not hold rejects; one whose location was detached or relinked since is `gone`.
- **Smoke.** `--smoke` sends malformed requests, a path, an unknown project and an unknown ID, which all reject, and lists and searches the smoke project, which has no locations, so no folder is read. It also runs the worker's docs task on the smoke's own temporary folder, beside the discovery scan already there.
- **Docs keeps Hub's notes.** Docs shows From linked folders and then Notes in Hub, the Knowledge documents, under plain headings, so a project with a repository and one without both keep their notes in one place. A project without linked locations, or a window without the bridge, shows the notes alone, as before. The link reads Docs with no count when the bridge can read the project's folders, since a count would need a read, and keeps Docs (n) for notes otherwise.
- **The reader.** Opening a document is a page step that carries only its ID, so Back and Escape return focus to the row that opened it, and the palette opens the same page. A document marked too large is never asked for. The text goes through the inert Markdown component of ADR 0040 inside an error boundary that falls back to plain text, so links between docs stay text, as all links do. Following them is left for later. Main keeps parsing every reply with the contract, and the renderer parses it again.
- **The synced note.** A list always reads cloud-synced locations, so the Docs page shows them as read, with a note that only opening Docs reads them. The `synced` state's words, left unread until Docs opens, are a fallback, since only an index built for a search holds that state and the palette never shows states.
- **Palette rows.** Doc search waits 150 ms after typing and drops any answer for an older query. The open project's ID is the only thing sent besides the query. Notes are searched in memory by title or type, at once, through core's `noteSearch`. Docs and notes share at most four rows after projects and items, docs first, as "Doc · Project", with the matching heading when it was a heading that matched, and "Note · Project". Choosing one opens Docs with that document in the reader or that note selected.
- **Not built.** The plan's filter box on the Docs list was left out, since the palette searches docs and the list is grouped by folder. Links between docs do not open each other.
- **The browser demo.** It has no folders to read, so its Docs shows Knowledge as today, with one line for a project with linked locations: "Docs from linked folders are read by the desktop app."
- **Bounded formatting (review fix).** A review found that a small file could freeze or crash the window. marked pads every table row to the header's width, so a wide header over short lines made millions of cells; and deeply nested emphasis made marked take seconds. A renderer crash also ends every agent channel, by design. So formatting is now bounded for all Markdown in Hub: a table past 64 columns or 5,000 cells is kept as written before marked builds its cells, anything nested past 32 levels shows as written, and past 20,000 formatted pieces the rest of a text shows as written. Text marked gives up on, such as thousands of nested quotes, shows as written instead of throwing. Each text is formatted once and kept, so the app's redraw every few seconds never formats it again. The Docs reader formats in a module worker bundled by Vite, which the page's CSP allows as `worker-src 'self'`, and stops it after about 2 seconds, then shows the document as written with a note. The smoke test starts that worker in the sandboxed window. Dropped notes, at most 64 KiB, are formatted on the page.
- **Paths too long to hold.** A path inside a linked folder can pass 1,024 characters, the most an index holds, with four long folder names. Such a document is now left out, with reason `name`, and each entry is checked before it joins the index, so one odd document can no longer fail the whole project's list.
- **Not covered by tests.** Refusing a folder on another device needs a mounted volume, so no test makes one. The junction test runs on Windows only; elsewhere Node makes a plain symlink, which the symlink test covers. The error boundary's fallback is tested by calling it directly, since unit tests render without a DOM; nothing in the bounded renderer is known to throw into it now.
