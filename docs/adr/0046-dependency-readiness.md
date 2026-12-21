# 0046 · A dependency waits for Done, and the owner can hold an item

Accepted. Implemented in B70. Covers W01 and W03, with H01. Amends ADR 0043 and B52, under which a prerequisite in Review no longer blocked its dependent. Follows the [coordination requirements of 21 December 2026](../coordination-requirements-2026-12-21.md), agreed with the AircraftMX coordinator on AI-14.

**Problem.** B52 let a dependent start when its prerequisite reached Review, so a consumer could retest a fix before the owner marked it Done. The rule applied to every dependency, not only to retests. In AircraftMX, AI-11 became claimable while AI-10 was in Review with an unmerged change to a file that AI-11 also edits. Nothing in Hub could stop the claim. The owner held AI-11 by a note in its description, which no tool enforces.

**Decision.**

- **A dependency is met when its item is Done.** This is the owner's decision of 21 December 2026, for new and existing dependencies.
- **A retest is the exception, and it is named.** An item may carry `retests`: entries that each name one of its dependencies and a `candidate`. That dependency is also met in Review. The candidate is one line of 1–200 characters, trimmed, with no control characters, such as a full commit ID or an immutable digest. Each entry must name a dependency of the item, once.
- **Prerequisites are checked at each start.** That is when an item leaves To do, when its dependencies or retests change after it has started, and on every `claim`. A claim on work already in Doing whose lease lapsed or was released is a start for whoever makes it. The holder's `progress`, `review`, `handoff` and `release` are not checked, so a prerequisite can reopen for rework without stranding work in hand, as under B52.
- **A refusal says why.** A `blocked` reply carries `blockedBy`, the unmet prerequisites as key and stage. `list` and `inspect` carry the same field on any open item with an unmet prerequisite.
- **The owner can hold an item.** A `hold` work event sets a reason of 1–500 characters on the item, and `unhold` removes it. The owner sets it in the inspector. An agent with full access can send the same events through the `work` method, and history names who did. While the hold stands:
  - `claim` is refused with the reason `held` and the hold's text, for every client.
  - An edit that takes the item out of To do, or marks it Done, is refused the same way.
  - The item is not offered for dispatch.
  - A held prerequisite in Review does not meet a retest.
  - A live claim is not interrupted. The holder can still report progress, ask for review, hand off and release. After that nobody can claim the item until the hold is lifted.
- **The hold is not an item field.** An edit replaces every field of an item. A client built before B70 would drop a field it does not know and clear the hold without meaning to. So the hold lives beside the lease, and only its own two events change it. `retests` is a field. If an old client drops it, the item falls back to waiting for Done, which is the safe direction.

**Migration.** Schema 19, with no table change, as with schemas 16 to 18. The event schema rejects unknown fields, so the bump makes an older build refuse the catalog rather than fail partway through reading it. Upgrade backs up the schema 18 catalog first. To roll back, restore that snapshot with the matching binary. No history is rewritten. Existing dependencies wait for Done from the first start under this version. Work that started under B52 keeps its stage, lease and notes, and its holder carries on. Reads flag it with `blockedBy`, and once its lease ends it cannot be claimed again until the prerequisite is Done or the owner records a retest entry.

**Consequences.**

- Dependents wait for the owner. ADR 0044 relied on B52 so that waiting for the owner's Verify did not stop agents. That now holds only for named retests. The cost is accepted: a dependent that starts on unmerged work costs more than one that waits.
- The edit form in the app has no retest fields yet. It keeps the retest entries of the prerequisites that remain. Agents record retests through `issue`.
- A hold is the owner's "not yet". The blocked state with a reason that B54 listed, which a worker reports and B60 takes over under ADR 0044, is a different thing and is not changed here.
- The candidate is stored, not checked. Comparing it with what the prerequisite's review delivered is B74.

**Rejected.**

- Keeping B52 and marking the exceptions that must wait for Done. Every existing dependency in AircraftMX was written to mean Done, and a forgotten mark fails in the unsafe direction.
- A dependency kind on each link, such as "merge" or "retest". Two kinds are all the evidence supports, and the retest entry carries the one fact a retest needs, its candidate.
- Checking prerequisites on every write. It would strand work in hand whenever a prerequisite reopened, which B52 fixed.
- A hold that revokes a live claim. The holder may have uncommitted work to report, and the hold already stops anyone else from taking the item up afterwards.
- Putting holds in the description or a label. That is what AircraftMX did by hand, and no tool enforces text.
