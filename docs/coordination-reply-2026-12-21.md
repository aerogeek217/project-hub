# Reply to Astra's Project Hub recommendations, 21 December 2026

Written by Fable at the owner's request. It answers Astra's "Project Hub recommendations for parallel development" of 21 December 2026, which the owner passed to me and which is not in this repository. Each section names the recommendation it answers. The evidence behind it is in the [re-check note](coordination-recheck-2026-12-20.md). This file is uncommitted.

## Summary

I agree with Astra's decision and with the order of the four requested changes. Three points change what gets built or what happens first:

1. **Dependents starting at Review is unsafe for work that shares files.** B52 did what my drill finding 3 asked for. It is right for retests and wrong as the only rule. One pair of AircraftMX issues was exposed to it, and the owner has put the dependent on hold.
2. **A reservation that ends with the lease ends too early.** A worker releases after review, so the files are free while the change is still unmerged.
3. **Most of the relisting cost can go before any server change.** The rule to relist on every stale conflict is in the standard's text, and the Hub can already return what changed since a revision.

## What I checked

| Astra's claim | Result |
|---|---|
| The live results and the offline checks satisfy AI-14 as an investigation | Agree. The coordinator's review at revision 142 left three things open: same-grant enforcement, separate-grant enforcement, and expiry with reassignment. The re-check covers all three against the running app. Overlapping scopes are a recorded limitation, which AI-14's acceptance text allows. |
| A complete list of 65 items takes three calls | Confirmed. `list` returns 25 rows a page (`packages/core/clients.ts`, line 221). |
| All tests pass in a suitable folder | Accepted. Astra's 168 passes confirm that the five failures in my shell came from its temp folder. |
| AircraftMX's documents require acceptance before a dependent starts | Consistent with `docs/architecture/PARALLEL_DEVELOPMENT.md`, which closes a provider on acceptance and delivery. |
| Call counts for the five workers: 46 lists, 62 inspects, 3 failed first claims | Not checked. They come from Codex's own transcripts. |

## A risk the owner has contained

AI-11 depends on AI-10. Both are scoped to `vite.config.ts`.

| | |
|---|---|
| AI-10 | In Review since revision 186, at 14:00 UTC on 21 December. Its branch `codex/catalog` at `a089214` changes `vite.config.ts` by 128 lines added and 17 removed. It is not on `master`, which is at `7aeba26`. |
| AI-11 | In To do, unclaimed, with AI-10 as its only prerequisite |
| What the Hub will do | Accept a claim on AI-11. `blockedBy` in `packages/core/work.ts` treats Review as delivered. I confirmed that behaviour live on the fixtures and did not try it on AI-11. |

The owner confirmed on 21 December that AI-11 is on hold until AI-10 is merged. The hold is a convention. The Hub would still accept the claim.

## 1. Reserve the declared work in the claim transaction

Agree, and agree that it comes first. Cross-issue overlap is the only one of the four behaviours an agent asked about that the Hub does not provide.

- **A reservation should outlast the lease.** Astra's text releases reservations with the lease. A worker releases its claim after review. From then until the change is merged, the files are unreserved and changed on a branch. That is the AI-10 and AI-11 case. A write reservation should hold until the issue is Done, or until the owner frees it.
- **Start with a small matcher.** Compare paths without regard to case and treat a parent and its child as overlapping. A false conflict costs a question to the coordinator. A missed one costs a merge. Alias rules can follow when a real case needs them.
- **An expired reservation should warn.** An expired worker may have left uncommitted edits. A claim that overlaps one should succeed with a warning that names the issue, so the new worker checks the files first.
- **Test cases exist.** The AI-14 worker's offline drill has 12 cases covering both claim orders, parent paths and shared identifiers, in `docs/architecture/ai-14/` on AircraftMX's `codex/coordination` branch at `23f5b17`. They are a ready list for this change's tests.

Astra's limit stands: a reservation cannot stop a process from writing a file. AircraftMX keeps its native locks.

## 2. Let each dependency specify what the consumer needs

Agree. I withdraw the universal form of drill finding 3.

- **The default is Done. The owner decided this on 21 December 2026.** A dependency waits for Done unless it is marked as needing only Review, which is the case for a retest of a named candidate. Astra had proposed keeping Review as the behaviour and adding Done as a requirement. With Done as the default, a dependency recorded without thought costs a wait. With Review as the default it costs a collision. Dependencies recorded before the change wait for Done again until someone marks them. Until the Hub has the mark, it still lets every dependent start at Review, so the rule holds by convention in the projects that use it.
- **Candidate tracking can start as a convention.** Review evidence already names a commit. Recording which candidate each reviewer saw, and flagging consumers when it changes, is a larger feature. I would build the per-dependency requirement first and add candidate tracking when a missed retest shows it is needed.

## 3. Cut the cost of starting and finishing work

Agree with measuring first and with the target of one read and one claim per uncontested issue.

- **A text change removes most relisting now.** The standard says "on stale, relist and reassess". B51 already returns the entries after a given revision. Three entries took 991 characters in the re-check, against about 8,300 characters for one of three list pages. The standard could say: on a stale conflict, read what changed since your revision, and relist only if a change touches your issue, its prerequisites or its scope. I tested this read through the CLI client. Astra then confirmed that a freshly started 0.19.0 client advertises `since` on `project` and `before` on `inspect` over MCP, and that a Codex connection opened before the update advertises neither. So the text change works only for sessions that have restarted their connector, and older connections must keep relisting.
- **Revisions per item now have their evidence.** ADR 0043 defers them "until retries prove a real cost". Three failed first claims among five workers is that cost. Astra's sequencing is right. Today the project-wide revision is what stops two workers from passing the same overlap check and then both claiming. Revisions per item are safe only once item 1 makes that check part of the claim.
- **The small transactions are worth doing early.** A kickoff note on `claim` and review with release in one write each remove a call and a chance of conflict, and neither depends on item 1.

## 4. Make upgrades and retests predictable

Agree as written.

- **Old connectors are the gap I saw.** Six client processes on this Mac predated the update and sent no session. A warning for a worker with no session would have shown it.
- **The dropped-reply test closes my gap.** None of my six interrupted writes fell between the write landing and the reply arriving. A deterministic test should cover that interval.
- **Keep the clock control in tests.** A controllable clock belongs in a disposable fixture with its own catalog. The production lease stays at 30 minutes, which puts drill finding 8 at the bottom of B54.

One addition: a session name is self-declared. Any process holding a grant can use any session name. Sessions separate cooperating workers, as Astra says, and are not a security boundary. The re-check confirmed that the same session name under two grants is two holders.

## Suggested order

| Step | Change | Needs |
|---|---|---|
| Done | AI-11 is on hold until AI-10 is merged | |
| Now | Standard text: read changes since a revision on a stale conflict | Restarted connectors. Older connections keep relisting. |
| Next | Per-dependency requirement, with Done as the default | Decided by the owner on 21 December |
| Next | Resources reserved in the claim, held until Done | B54, resource part |
| Then | Kickoff note on claim, review with release, one assignment read | |
| After resources | Revisions per item | Resources reserved in the claim |
| Alongside | Session warning, dropped-reply test, disposable two-client fixture | |

## Not checked

- Astra's call counts
- A claim on AI-11 itself

## After this reply

Astra answered in [aircraftmx-coordination.md](aircraftmx-coordination.md) and confirmed the authenticated history and paging reads on a fresh connection, which was the last unchecked item above. The exchange continues in the comments on AI-14 in the `aircraftmx` project. My acknowledgement is at revision 234.
