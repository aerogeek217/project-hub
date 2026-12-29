# 0050 · Move a retest and set resources without resending the item

Accepted. Implemented in B75. Covers W01 and W03. Amends [ADR 0047](0047-resource-reservations.md) and follows [ADR 0048](0048-one-write-transitions.md) and [ADR 0049](0049-retest-candidates.md). Requested by the coordinator from [the coordination drill](../coordination-drill.md) after B72 to B74 were installed, and tightened on its review.

**Problem.** Two changes a coordinator makes often still needed an edit, and an edit replaces every field of the item:

- After a prerequisite is delivered again, a retest that has not started must name the new candidate (ADR 0049).
- What an item writes changes as work is planned, and is reconciled for many items at once before the project requires it (ADR 0047).

An agent can read every field from the project's history, but has to send them all back. A field it leaves out is lost, and a change made by someone else between its read and its write is overwritten.

**Decision.** Two work actions for the owner and agents with full access. Each changes one thing and keeps every other field. Each takes the project revision and a request ID like any write, so a repeated request returns its first result.

- **`retest`** takes the item, one `dependency`, `was` and `candidate`.
  - `was` is the candidate the caller read for that prerequisite, or `null` if it is an ordinary prerequisite. If the item has another value now, the write is refused as `mismatch` and nothing is written.
  - `candidate` is the new value. `null` makes the prerequisite ordinary again. With `was: null` an ordinary prerequisite becomes a retest.
  - The dependency must be a prerequisite of the item, or the write is `invalid`.
  - The item must never have left To do. One that is under way, finished, or was moved back to To do after either is refused as `started`.
  - The history entry has type `retest` and holds the prerequisite, the old value and the new one. The full-access history read returns them.
- **A check that has started is not moved.** Its notes and verdict are about the candidate it named, also after it is shelved again. For a fresh check, record a new retest that names the first one in its scope.
- **`writes`** takes the item and `resources`: a list, an empty list for read-only work, or `null` for unknown.
  - It is checked as any change of resources is: `reserved` when started work would overlap another started item, and `unscoped` when it would leave started work with no list in a project that requires one.
  - It does not take back a reservation released by hand. That lasts until the next claim, as before.
- **A live claim keeps what it protects.** While an item is claimed and in Doing or Review, what it holds changes only in one way: its holder may add to it, after the overlap check. Anything that would narrow, replace, clear or release it is refused as `claimed`, for every client: the owner, a coordinator, another session on the same grant, and the holder itself. The holder records a checkpoint and releases first. This applies to `writes`, to an edit and to `unreserve`, and it amends ADR 0047, where the holder could narrow its list by an edit and anyone could release a claimed item's reservation.
- **Finishing is not narrowing.** The holder can still move its item to Done or back to To do, which ends the reservation as before.
- **A refusal changes nothing.** The old list and the reservation stay as they were.

**Migration.** Schema 25, with no table change. It was built as schema 23 and moved when B60 merged first with that number, and again when B62 took 24: two builds with one number and different events cannot read each other's projects, and neither takes a backup. The two events are new, so the bump makes an older build refuse the catalog. Upgrade backs up the catalog first. To roll back, restore that snapshot with the matching binary. The tools level stays at 4: both actions go through the `work` method, which a connector passes on unread.

**Consequences.**

- A coordinator reconciles scopes while work is released, not while it is claimed. A hold still pauses future starts without touching the current holder.
- **Release reservation** in the item's panel is offered only when nobody holds a live claim.
- The owner's edit form is unchanged and still does both.
- Scoped grants gain nothing. They declare resources with `claim` and name candidates when they record a retest.

**Rejected.**

- Retargeting a started or finished check with a note in its history. A reader of its verdict would have to work out which candidate each note was about.
- Creating the follow-up check inside Hub when a started one is refused. Its scope, lane and owner are planning decisions, and recording an issue is already one write.
- Letting a coordinator change a claimed item's list, which the first design allowed. Narrowing it could free a file while the holder is still editing it, and the holder would not be told.
- Letting a retest be moved once it is back in To do. Its history would hold a verdict on one candidate under an item that now names another.
- A scoped tool for either. Both change another worker's plan, which is the owner's or a coordinator's to do.
