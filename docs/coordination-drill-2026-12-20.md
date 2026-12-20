# Coordination drill, 20 December 2026: findings and recommendations

**Status.** Finding 1 is fixed by B49 and [ADR 0043](adr/0043-session-claims.md), which also records the owner's decisions on findings 3, 5, 9 and subagents. Findings 2 to 8, 10 and 11 are tracked as B50 to B54 in [BACKLOG](../BACKLOG.md). Finding 9 is not planned. The findings below are as written on the day.

Written by Fable, a Claude session working in the AircraftMX repository, at the owner's request. It is for whoever changes Project Hub next. Nothing in this repository was edited to produce it, and no backlog rows were added: the owner decides which recommendations become work.

## Why this exists

AircraftMX is about to run several agent sessions in parallel, each in its own git worktree, and the owner chose Project Hub as the ledger for who is doing what. Before relying on it, I ran an acceptance drill against the installed app: duplicate imports, bad prerequisites, stale revisions, competing claims, a second agent, a second session, handoff, review, release and lease expiry.

**Result.** Claims, IDs and dependencies behave as W01 and W03 say. One defect should be fixed before parallel sessions depend on the Hub: it cannot tell two Claude sessions apart. One other finding is already fixed in source and only needs installing.

## What was tested

| | |
|---|---|
| App | Installed Project Hub 0.19.0, built 19 December 2026 at 17:52 local. Its catalog is schema 16, so it predates B47. |
| Client | The MCP client, through the remembered full-access grant named `claude` (ADR 0038). CLI not tested. |
| Project | `aircraftmx`, key `AI`, revisions 1 to 26 |
| Evidence | Issue AI-1 holds the checkpoint notes. AI-2 to AI-5 are fixtures titled "DRILL: … (safe to delete)". |
| Source read | This repository at `493241e`. Line numbers below are at that commit, and the files cited are unchanged at `80b1e13`. |

Agents taking part: my session, a subagent inside my session, and a separate Claude session started for the purpose. All three connect through the same config entry, which runs the installed `client.cjs` with `--grant-file …/agents/claude-80e16fb2.grant`.

## What worked

| Test | Result |
|---|---|
| The same create sent twice, identical | No second issue. The second reply repeats the first and the revision does not move. |
| The same request ID with different text | Refused as `conflict`. |
| An unknown prerequisite | Refused as `invalid`. Nothing created. |
| A self-prerequisite, and a two-issue cycle made by an edit | Both refused as `cycle`. |
| Two writes at one revision (two creates, then two claims) | One succeeds and one gets `conflict`. |
| A claim on a claimed issue | Refused as `claimed`. |
| A claim on an issue whose prerequisite is not Done | Refused as `blocked`. |
| Renewal | `progress` sets the lease to 30 minutes from the call. |
| A write on an expired lease | `progress` and `release` are refused as `expired`. A new `claim` succeeds. |
| Review and release | `review` moves the issue to Review and keeps the claim. `release` clears the claim and leaves the stage. A `claim` on an issue in Review moves it back to Doing. |
| Instructions | No tool reply carried instruction text. The guide arrived once at connect, and again only from `standard` (ADR 0039). About 45 calls across three agents. |

## Findings, most serious first

### 1. Every session on one grant is the same agent. Open.

**Observed.**

- A subagent in my session listed the project and saw `mine: true` on all three of my claims. Its `claim` on AI-3 was refused, but its `progress` on AI-3 was accepted and renewed my lease.
- A separate Claude session, which had never claimed anything, saw `mine: true` on AI-1. Its `claim` was refused as `claimed`. Its `progress` was accepted at revision 21 and moved my lease from 19:19:36 to 19:20:11 UTC.
- History records the same lease client and the worker name `claude` for all three.

**Why it matters.** A session that asks "what is mine?" is told it holds work another session took. Any session can keep another's claim alive, post to it, review it, release it or hand it off. Two sessions that both believe they hold an issue will both edit.

**Cause.** A lease stores one `client` string, and that string is the grant's ID.

- `apps/desktop/agents.ts:204-216` gives a remembered app a stable ID, and lines 279 and 354 pass it on as `client: info.id`.
- `packages/core/work.ts:136` allows `progress`, `review`, `handoff` and `release` when `active.client === client`.
- `packages/core/clients.ts:160` computes `mine` the same way.

ADR 0038 chose the stable ID on purpose, so that "its claims stay its own across restarts". It did not consider several sessions of one app.

**Recommendation.** Make the lease holder the grant plus a session.

- Keep the grant ID for authorization and for the agent's name in history.
- Add a session ID to the lease, to `mine`, and to the check at `work.ts:136`. A write from another session of the same grant gets `claimed`.
- Source of the session ID, in order of preference:
  1. The harness's own session ID where the Hub can learn it. The Hub already keys Claude Code permission requests as `claude-code:<session_id>` (`apps/desktop/approvals.ts:77`). This keeps a claim across a client restart, which is what ADR 0038 wanted.
  2. Otherwise an ID the MCP client process makes at start (`apps/service/client.ts`). Each harness session starts its own client process, so this separates sessions with no help from the agent. A client restart then loses the claim until the lease expires.
- Record the session beside the agent name in history, as an extension of ADR 0041.

**A limit to accept or to solve separately.** A subagent shares its parent's client process, so neither source above separates it from its parent. That is defensible: the parent session owns the claim. If the owner wants subagents to hold their own claims, `claim` would have to return a token that later calls present.

**Acceptance test.** Two client processes read one grant file. A claims an issue. B lists and sees `mine: false`. B's `progress`, `review`, `release` and `handoff` are each refused as `claimed` with no mutation. A's `progress` succeeds. This extends W03 and A04, changes the lease shape in the contracts, and amends ADR 0038, so it needs its own ADR and a migration note for leases written before the change.

### 2. History names the owner for agent writes. Fixed in source by B47, not installed.

**Observed.** Every history entry from my `issue`, `claim`, `progress`, `review`, `release` and `handoff` calls has `actor: "Owner"`.

**Cause.** The installed build predates ADR 0041. The installed `app.asar` contains `user_version=16` and not `user_version=17`; this checkout's build contains 17.

**Recommendation.** Install a build that includes B47, then confirm that a scoped write records `actor: "Agent"` and the agent's name. No code change. Until then, entries from this drill will keep `Owner`, as ADR 0041 says of entries written before schema 17.

### 3. A dependent cannot start until the owner closes its prerequisite. Open, needs a decision.

**Observed.** AI-4 and AI-5 depend on AI-3. A `claim` on AI-4 was refused as `blocked` while AI-3 was in Doing, and still refused after AI-3 was reviewed and released.

**Cause.** `blockedBy` (`packages/core/work.ts:20-22`) counts every prerequisite that is not Done, and `validate` (lines 50-53) refuses any item past To do that has one.

**Why it matters.** Under H01 only the owner closes work. So every chain of "provider delivers, consumers retest" stops at the owner, even when the retest is the evidence the owner wants before closing.

**Options.**

1. Let a dependency say when it unblocks: at Done, the default, or at Review. Retests would use Review.
2. Leave the rule and delegate closure of provider issues to a full-access agent.
3. Leave the rule and tell agents not to list a provider as a prerequisite of its retest. This loses the link.

I would take the first.

**Read from source, not exercised.** `validate` checks every item on every write. Moving a Done prerequisite back to Doing should therefore be refused as `blocked` whenever a dependent has started. If so, a delivered fix cannot be reopened while a consumer is working on it. Worth a test either way.

### 4. A handoff reserves nothing and shows no recipient. Open.

**Observed.** I handed AI-3 to an agent named `drill-recipient`. The claim cleared and the note was recorded. The stage stayed Doing. Neither `list` nor `inspect` shows the recipient, and I claimed the issue again in the next call.

**Cause.** `work.ts:137-140` sets `worker` and clears the lease. `claim` does not look at `worker`, and the rows built in `clients.ts:149-161` and the `inspect` reply leave it out.

**Recommendation.** Show the worker and the handoff recipient in `list` and `inspect`. Consider giving the recipient the first claim for a short period. I did not test how a handoff appears in the owner's Inbox.

### 5. A conflict reply does not say what conflicted. Open.

**Observed.** Three different situations return the same `{"ok":false,"reason":"conflict"}`:

- a write at a stale revision;
- a request ID reused with different text;
- a request ID reused with the same text but a newer `expectedRevision`.

The third is the surprising one. An agent that gets an uncertain result, lists the project as the guide tells it to after a conflict, and then retries the same create with the new revision is told `conflict`. Nothing is duplicated, but it has to inspect the item to learn that its first attempt had worked.

**Cause.** `applyWork` (`work.ts:153`) and the replay check (`packages/sqlite/index.ts:325-330`) both throw the same `Conflict`, which carries no detail. The replay check compares the whole stored command, and the command includes `expectedRevision`.

**Recommendation.**

- Add the current revision to a conflict reply, and a cause: stale, or replayed with a different command.
- Compare a replay without its `expectedRevision`, so that a retry of a write that already succeeded returns the original result.

**A larger question.** The revision belongs to the project, so two sessions writing to unrelated issues collide. That is what W03 asks for, and it is safe. With many sessions it means a relist and a retry on most writes. Item-scoped writes (`claim`, `progress`, `review`, `release`, `handoff`) could check the item's own last revision instead. That changes W03 and is the owner's call.

**A reason to keep it.** The project-wide revision is what lets an agent check for overlapping work and then claim safely. If two sessions list at one revision, both see a scope as free and both claim, the second claim is refused and that session must list again. A per-item check would reopen that race unless the overlap check of finding 6 is added first.

### 6. Nothing detects two claims on the same files. Open, lower priority.

**Observed.** AI-2 and AI-3 both named the same writable resource in their scope, and both were claimed at once.

**Recommendation.** An optional list of resources on an issue (a worktree, a branch, paths). `claim` refuses with the key of the live issue that shares one, unless the caller overrides. Until then a convention covers it: the first line of a scope names the worktree, branch and writable paths, and an agent compares it with the issues in Doing before claiming.

### 7. Reads either show too little or return everything. Open.

**Observed.**

- `inspect` returns the last four notes, with no author and no time (`clients.ts:123-129`). The second session's note pushed my first checkpoint out of view.
- `list` shows `claimedUntil` and `mine`, and not who holds a claim.
- `claim` does not return the lease's end. An agent must list to learn it.
- `project` returns the whole history, and every entry carries a full copy of its item. After 14 entries the reply was over 10,000 characters. It is the only read that shows who did what and when.

**Recommendation.** Add the time and the author to each `inspect` note, and let it page back. Add the holder's name to `list` rows and the lease's end to the `claim` reply. Add a way to read history after a given revision.

### 8. The lease length is fixed at 30 minutes. Open, lower priority.

`leaseMs` is a constant (`work.ts:55`). A long render, or a session waiting on the owner, has to post a progress note with nothing to report. A length chosen at claim, within bounds, would cover it.

### 9. A remembered grant always covers every project. Open, needs a decision.

**Observed.** My session was working on one project. Its grant let it list the owner's other project and call the full-access `desktop` methods.

**Cause.** ADR 0038 allows only full access to be remembered. An issue grant covers one project and ends after an hour, so a desktop app cannot keep one.

**Recommendation.** Let the owner remember a grant limited to named projects. Parallel sessions on one repository need that project and nothing else.

### 10. Smaller gaps against the rules AircraftMX wants from a coordinator. Open, lower priority.

- An item has no source key. Deduplication of imports rests on the importer deriving the request ID.
- Dependencies are blocking only. There is no "related" or "supersedes" link.
- There is no blocked state with a reason. A blocker is a progress note.
- An issue carries one review verdict, so two consumers of one fix need an issue each.

### 11. An expired lease leaves the issue looking busy. Open, lower priority.

**Observed.** The lease on AI-2 ran out at 19:12:50 UTC. I checked it at 20:49 UTC, about 96 minutes later.

- `list` still showed the issue in Doing, with `claimedUntil` at the past time and `mine: false`.
- `progress` was refused as `expired`, and so was `release`. Neither changed the revision.
- `claim` succeeded, from the same grant that had held it. The Hub's rules allow anyone to claim it.

This matches the source (`packages/core/work.ts:93-96` and `135`).

**Why it matters.** The safe parts work: a lapsed holder cannot write, and the issue can be taken over. But nothing marks the issue as abandoned. It stays in Doing until someone claims it, and a session reading the list must compare `claimedUntil` with the clock to see that it is free. The former holder also learns of the expiry only when a write is refused, by which time it may have edited files.

**Recommendation.** Mark an expired lease in the `list` row, so no clock arithmetic is needed. Consider returning the issue to To do when its lease lapses, or showing it to the owner as stalled, as the control room already does for agents.

## Suggested order

1. Install a build with B47 (finding 2). No code change.
2. Session identity on leases (finding 1). Do this before several sessions share a project.
3. When a dependent unblocks (finding 3). A decision first, then a small change.
4. Conflict detail and replay comparison (finding 5).
5. Holder, recipient, times and lease end in the read replies (findings 4 and 7).
6. Resources on an issue, lease length, history since a revision, and a mark on expired leases (findings 6, 7, 8 and 11).
7. Grants limited to named projects, and the smaller gaps (findings 9 and 10).

## Guide text to add meanwhile

Until finding 1 is fixed, the agent guide (`packages/core/guide.ts`) could ask for these:

- The first `progress` note after a claim names the session and its worktree. Trust that note over `mine`.
- The first line of a scope names the worktree, branch and writable paths.
- An imported record gets a request ID derived from its source key, as a version 5 UUID, so that importing it twice cannot make two issues. AI-2 was created this way.
- After a `conflict`, inspect the item before retrying.

## Not tested

- A session with its own grant: a second remembered app, Codex, or an issue-scoped grant
- The CLI client
- How a handoff or an agent's idea appears in the owner's Inbox
- Delegated closure
- Windows

## Requirements and records touched

W01 and W03 (work, exclusive claims), A04 (external clients), H01 (owners close work), H16 and H32 (trusted and remembered agents), C03 (history). ADRs 0038, 0039 and 0041. Backlog items B44, B45 and B47.
