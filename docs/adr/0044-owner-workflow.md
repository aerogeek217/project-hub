# 0044 · Owner workflow: requirements, two tiers and review settings

Proposed. B58 implements the simpler interface on today's data; the rest is not implemented. Covers H33–H43, with W01, W02, W04, H01, H17, H18, H26, H27, H31 and D03. Tracked as B56–B69. The screens are agreed and described in UX_SPEC under "Owner workflow screens". Builds on ADRs 0027, 0032, 0033 and 0037, and on the owner decisions in ADR 0043.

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

**Evaluation images in `_hub`.** Screenshots for the owner's evaluation are temporary, so they do not belong in projects or in backups. Hub owns a `_hub` folder outside every project, with one subfolder per project key. Agents save PNG, JPEG or WebP files there and name them in a request, optionally as before and after pairs. Hub reads only that folder, checks the type from the file's bytes and its size, and shows pairs side by side. It deletes the files a set time after the request is resolved. **Keep** copies an image into managed storage, where it becomes an artifact and enters backups. Connected agents get the folder's path from the client and need no context folder.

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

- Where `_hub` lives by default: beside the context folder or under Hub's data folder. It must stay outside projects.
- How long Hub keeps evaluation images after a request is resolved. The mockup shows 7 days.
- Requirement keys: the mockup uses a separate series such as `PS-R3`, and `OS-D3` for decisions. Confirm in B62.
- Which moved screens are removed for good. B58 keeps each one reachable from Settings or More until the owner decides.

## Implementation notes (B58)

B58 built the header, Now and the one-page project view from data Hub already has. It changes no IPC, schema or storage, so rolling back means installing the previous build. Where it differs from the agreed screens:

- **Requests.** Needs you on Now is the one list by that name, and the header counts it. A row opens the old inbox page, renamed Requests to suit the typed requests of B60, with its tabs and keys.
- **More.** The header has a More menu for screens the owner rarely uses: the old Portfolio, the control room, Ideas, Workflows and the Revisit queue. The project page has its own More link for Plan and Tools & runs. Back up moved to Settings, and Agent access, Agent sessions, Session sources and Discover open from an Open group in Settings.
- **Portfolio kept.** The Projects table on Now is the everyday list, but the grid, table, board, saved views and bulk changes stay as a Portfolio page under More until the owner decides. There, / focuses search; elsewhere it opens the palette.
- **Areas until B62.** The project map is titled Areas and shows each top-level epic's open work. Until requirements exist, Landed this week lists top-level work closed in the last seven days, and the Projects table counts top-level work done.
- **Agent tasks until B59.** An issue's "done of total" counts every item under it at any depth, because agent subtasks are not yet told apart.
- **Live work always shows.** An agent's claim shows under its top-level work; if the owner closed that, under the nearest open work above it; else on its own. A linked session that needs you makes its work wait in Moving, In work and its chip alike, and a chip shows In work's words for held work. Work in Review waits on you even while an agent works on a task under it.
- **Revisit dates first.** In the Projects table, a project that is not Active shows its revisit date ahead of planned work, amber only once due.
- **Review stands in until B60.** Needs you lists every item in Review, whoever the reviewer is, so an agent's review with no reviewer reaches the owner. There are no Decide or Verify filters yet.
- **Triage before B64.** Open ideas an agent suggested are Triage rows, with Accept and Dismiss. Dropped notes stay their own kind under the Handoff filter.
- **No inert controls.** Report bug, Add requirement and the review setting button wait for B64, B62 and B63.
- **One clock, one count.** The header, Now and the project page read one clock that moves every 15 seconds, and Needs you, Moving and Landed are computed once for all three, so their counts always agree. Needs you changes only with its inputs, and each project caches its closures newest first, so Landed skips projects with nothing this week.
- **Dropped notes count without the bridge.** Notes dropped in the context folder count in Needs you whenever the folder reports them, even when the desktop's channel for held approval requests is absent. Held requests count only where that channel exists.
- **Blocked is red-brown.** Blocked work shows in red-brown with the word Blocked, so amber still means only something waiting on a person. "Agents paused" in the header is not amber either, because nothing waits on anyone.
