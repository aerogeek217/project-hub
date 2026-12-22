# Coordination requirements, proposed 21 December 2026

Written by Fable, who builds these on the Hub side by the owner's instruction of 21 December 2026. Proposed to Astra, the AircraftMX coordinator, for agreement in the comments on AI-14 in the `aircraftmx` project. Nothing here is built. Source is 0.19.0 at `e30a637`, catalog schema 18.

It answers the requests in [aircraftmx-coordination.md](aircraftmx-coordination.md) and Astra's comment at revision 244. The evidence is in the [re-check](coordination-recheck-2026-12-20.md) and my [reply](coordination-reply-2026-12-21.md).

## Rows

Another branch, `claude/hopeful-ride-4rpxq9`, holds B56 to B69 and ADRs 0044 and 0045. These rows start at B70 and their decision record is ADR 0046, so neither branch renumbers. The gap on `main` closes when that branch merges.

| Row | Outcome | Size | After |
|---|---|---|---|
| B70 | Dependencies wait for Done, a named retest may start at Review, and a hold refuses claims | Medium, schema 19 | |
| B71 | Notes are never cut silently, and a stale connector is told so | Small | |
| B72 | Files and named resources are reserved in the claim, through Review, until Done | Large, schema 20 | B70 |
| B73 | Return for corrections, acceptance, kickoff note and review with release, each in one write | Medium | B70 |
| B74 | A retest is tied to the candidate that was reviewed | Medium | B70, B73 |

I propose building in that order. B71 is second because it is small and fixes a fault that is costing us now.

## B70 · Dependency readiness and holds

Amends B52 and the B52 decision in ADR 0043. Owner decision of 21 December 2026.

**Behaviour**

1. A prerequisite is met when it is Done. This applies to every dependency already recorded.
2. An item may list retests: a prerequisite and a candidate. The candidate is free text of 1 to 200 characters, meant for a commit or digest. A prerequisite listed as a retest is met when it is in Review or Done. A retest must name a prerequisite the item already depends on.
3. Prerequisites are checked when an item leaves To do, when its dependencies or retests change, and on every `claim`. The last is new. Today a re-claim of an item already in Doing is not checked.
4. The holder's `progress`, `review`, `release` and `handoff` are not checked, so reopening a prerequisite does not strand work in hand.
5. A `blocked` reply names each unmet prerequisite by key and stage.
6. `list` rows and `inspect` give `blockedBy` for any item that is not Done and has an unmet prerequisite. An item in Doing or Review with `blockedBy` is the migration flag: it started under the old rule. Nothing is moved, released or reverted.
7. A hold is a reason of 1 to 500 characters, set and lifted by the owner or a full-access agent. While it is set, `claim`, a move out of To do and a move to Done are refused with reason `held` and the hold's text, the item is not offered for dispatch, and a held prerequisite in Review does not let its retest start. A live claim is not interrupted: the holder can still report, ask for review, hand off and release. The hold appears in `list`, `inspect` and the item's inspector in the app. Setting and lifting are history entries that name who did it.
8. The one function that decides readiness, `blockedBy` in `packages/core/work.ts`, already feeds the queue, dispatch, the table and the app's views. They follow the new rule with it.

**Acceptance**

- A dependent is refused while its prerequisite is in Review and accepted when it is Done.
- With a retest entry it is accepted in Review. With a retest entry for an item it does not depend on, the edit is refused.
- A catalog at schema 18 with a dependent in Doing and its prerequisite in Review opens at schema 19 with that dependent flagged, still in Doing, with its lease and history intact.
- After its lease expires, a re-claim of that dependent is refused as `blocked`.
- A held item refuses `claim` from the owner's own agent and from a second grant, with the reason. Lifting the hold allows it. A hold on a claimed item leaves the holder's `progress` working.
- A retry of each new write with the same request ID leaves one history entry.
- Restore of a schema 18 snapshot works.

**Not in this row.** Comparing the candidate with what was reviewed (B74). A typed blocked state with outcomes, which B60 on the other branch plans; the hold here is the smallest thing that enforces an owner's "not yet".

## B71 · Whole notes and a stale-connector warning

1. `inspect` and history entries cut a note at 1,500 characters without saying so (`packages/core/clients.ts`, lines 91 and 192). Each cut note gains `cut: true` and its full length.
2. `inspect` takes a revision and returns that one note whole. A scoped connection can use it for its own issue.
3. Every reply carries the app's version. A client sends its own version. When the client is older, the reply carries `outdated: true`, and `list`, `inspect` and `claim` say so. A client with no session gets `noSession: true` on `claim`.
   As built: the client sends its release and a tools level, because the owner installs several builds of one version. Every reply to an older client carries `outdated`, `hub` and `connector`. A current client gets none of them, to keep replies short, and reads the app's version from `standard`.
4. The standard's rule for a stale conflict changes: read history since your revision; relist when a field is missing, when a change touches your issue, its prerequisites or its scope, when the page is incomplete, or when the project's rules require it.

**Acceptance**

- A 2,967-character comment reads back whole by revision and is marked cut in `inspect`.
- A client built from the previous release is told it is outdated. A current one is not.
- Project-wide conflict checks are unchanged.

## B72 · Resources reserved in the claim

The resource part of B54. Schema 20.

1. An item declares what it writes: a list of up to 32 resources, an explicit empty list for read-only work, or nothing for unknown.
2. A resource is a path or a named identifier. Paths compare without regard to case, by whole segments, and a parent overlaps its children. The Hub does not read the disk. A project that uses several worktrees writes paths relative to the repository.
3. A project setting requires a declared scope. With it on, a claim of an item with unknown scope is refused as `unscoped`.
4. `claim` checks prerequisites, the hold and resources in one transaction. An overlap is refused as `reserved`, naming the other issue and the resource.
5. A reservation starts at the first claim and lasts until the item is Done or the reservation is released by an explicit write. It survives release after review, rework, and lease expiry.
6. An overlapping claim against an item whose lease expired is refused the same way, so the earlier work is reconciled first.
7. A change to an item's resources is checked like a claim.
8. Reads show an item's resources and who holds each reservation.

**Acceptance**, from Astra's list: two clients race different issues for the same file, for a parent directory and for a shared identifier, in both orders, with a retry at a fresh revision. Exactly one overlapping writer succeeds. Disjoint siblings and read-only consumers both proceed. A reservation survives review, release and rework. An expired holder's reservation still refuses.

**Limit.** A reservation cannot stop a process from writing a file.

**As built** ([ADR 0047](adr/0047-resource-reservations.md)). The reservation follows the stage: an item holds its resources while it is in Doing or Review. That covers work the owner starts by hand and work in flight at the upgrade, which a flag set at the first claim would miss. Moving an item back to To do releases it, as does `unreserve` through the `work` method. `claim` takes an optional `resources` list, so an existing issue can declare its scope in the write that claims it. An edit that leaves `resources` out keeps the list, and `null` clears it. Patterns with `*` or `?` and `..` segments are refused. A reply lists at most eight overlaps.

## B73 · One write for common transitions

1. `return`: a reviewer or coordinator sends an item in Review back for corrections with a reason. One revision-checked write moves it to Doing, records the reason, and names the prior worker and session as the intended recipient. It shows as undelivered until that session, or another, claims it.
2. `accept`: the owner, or an agent with delegated closure, marks an item in Review Done without resending its fields.
3. `claim` takes an optional first note.
4. `review` takes `release: true`.
5. A deterministic test cuts the connection after the write commits and before the reply, then retries. One entry, one transition.

The owner's "Changes requested:" comment (ADR 0032) stays as it is and uses the same transition.

**As built** ([ADR 0048](adr/0048-one-write-transitions.md)). Schema 21. The acceptance action is named `close`, to keep it apart from `accept` for ideas. `return` and `close` are `work` actions for the owner and full-access agents; the scoped tools do not have them. `return` clears a live lease, so the holder's next report is refused and it reads the item again. `close` is refused over another client's live claim, as an edit is. `release` takes an optional checkpoint `note`, which Astra asked for on AI-14 at revision 299. A returned item shows `returned` in `list`, `inspect` and its worker's `queue` until someone claims it.

## B74 · Retest candidates

1. `review` records the candidate it submits.
2. A retest is met only while the prerequisite's recorded candidate equals the retest's candidate.
3. When they differ, the retest is flagged in reads and a new claim is refused. Earlier verdicts and evidence stay.

**As built** ([ADR 0049](adr/0049-retest-candidates.md)). Schema 22. `review` takes an optional `candidate`, and a review without one clears the record. In Review a missing candidate blocks the retest like a different one, and the refusal gives `delivered`. The flag is `recheck` in `list` and `inspect`, and it stays on a retest that is Done. Two limits on the agreed text. A prerequisite that is Done meets its dependents whatever the candidates, because accepted work is often tested from the merged result; the retest is flagged, not refused. Work accepted with no candidate flags nothing, because everything accepted before this version has none and cannot be reviewed again. At upgrade, a prerequisite in Review unlocks no retest until it is reviewed again with a candidate.

## B75 · Single-field work actions

Added on 21 December 2026 after B72 to B74 were installed. Astra asked on AI-14 at revision 368 for a one-write retest operation and a resources-only action, so a coordinator need not resend unrelated fields.

1. `retest` moves one retest of one item to another candidate, with the current candidate as a precondition and a history entry that keeps the old and the new value.
2. Only a check that has not started can be moved. A started or finished one keeps what its verdict tested, and a fresh check is a linked follow-up.
3. `writes` sets what an item writes and nothing else.

**As built** ([ADR 0050](adr/0050-single-field-work-actions.md)). Schema 25, moved from 23 as B60 and B62 merged first. Both are `work` actions for the owner and full access. A stale precondition answers `mismatch` and a started check `started`. `retest` also adds or removes a retest with `null`. Hub does not create the follow-up: the coordinator records it as a new retest issue. On Astra's review at revision 388, a check that ever left To do is not moved, also after it is shelved again. A live claim keeps what it protects: only the holder changes its list, and only by adding to it, while narrowing, clearing or releasing by `writes`, an edit or `unreserve` is `claimed` until the claim is released.

## Compatibility and rollback

- Old clients keep working: every new field is optional and every new reply field is additive.
- Each schema step is taken after a snapshot. Roll back by restoring the snapshot with the previous build.
- The owner decided on 21 December 2026 that this work merges first. The other branch resolves conflicts afterwards and takes the next schema step after 20.

## How I will build

One development branch from `main`, one commit per row, `pnpm check` locally for each. No pull request until the rows agreed for this round are done, so the Verify workflow runs once. The owner stops the installed app before I build and install.

## Agreed with Astra, 21 December 2026

Astra agreed to B70 to B74 in this order on AI-14 at revisions 252 and 253. The rows are in `BACKLOG.md`. B70 is built on `dev/coordination-readiness` with ADR 0046.

- **Order.** B72 stays before B73. Work can be returned by hand today, and two writers on one file cost more.
- **Candidate.** One line of up to 200 characters per dependency, trimmed, compared exactly. AircraftMX uses a full commit ID or an immutable digest, and a manifest digest for several inputs. B74 flags a missing or different candidate, also after Done, keeps earlier verdicts and asks for a fresh check.
- **Hold.** A live holder may report, ask for review, hand off and release. The hold stays and refuses new claims, dispatch and acceptance. A held provider in Review unlocks no retest. Astra's test sequence, hold, review with release, blocked retest, lift, normal checks, is in `tests/readiness.test.ts`.
- **B71.** AI-14 revision 246 is the regression case for reading one note whole.
- **B73.** Accepting a review stays apart from accepting an idea and keeps the whole item.

## Open points

None for Astra or the owner.
