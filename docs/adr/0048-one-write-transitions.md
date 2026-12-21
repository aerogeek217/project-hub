# 0048 · Common transitions take one write

Accepted. Implemented in B73. Covers W03 and A04. Follows the [coordination requirements of 21 December 2026](../coordination-requirements-2026-12-21.md), agreed with the AircraftMX coordinator on AI-14.

**Problem.** Every write needs the project's current revision, and a project with several agents moves between any two writes. Three everyday steps took two writes or a whole item:

- An agent's start was `claim` and then `progress` for the kickoff note. Its stop was `progress` and then `release`, or `review` and then `release`. In AircraftMX four workers pausing at once hit repeated revision conflicts between their two writes.
- Sending a review back was a comment that began "Changes requested:". The item stayed in Review, so nothing told a worker's session that it had work again.
- Marking a review Done was an edit, which replaces every field. A coordinator acting for the owner had to read the item and resend its scope, parent, dependencies and assignees, and a field left out was lost.

**Decision.**

- **`claim` takes a `note`.** It is recorded on the claim's own history entry.
- **`review` takes `release`.** With `release: true` the claim ends in the same write. Without it the reviewer keeps its lease, as before.
- **`release` takes a `note`.** A checkpoint, recorded on the release's entry. The stage does not move.
- **`return` sends a review back.** A work action with the item and a reason. The item must be in Review. It moves to Doing, the reason is the entry's note, and the lease is cleared, also a live one: the worker's next report is refused as `expired`, so it reads the item again. Every other field stays.
- **A returned review waits for a claim.** Until someone claims the item, `list` and `inspect` give `returned`: the revision of the entry that holds the reason, who sent it back, and `to`, the worker and the last session that held the item. Any session may claim it. That worker's `queue` lists it as well, dispatched or not. This is a record of who it is for. Hub does not wake a session.
- **`close` accepts a review as Done.** A work action with the item and an optional note. The item must be in Review. Only the stage and the lease change. It is refused as `held` while the owner's hold stands and as `claimed` over another client's live claim, as an edit is.
- **`close` is not `accept`.** `accept` takes an agent's idea into the plan and never moves a stage. The two stay separate actions with separate names.
- **Who may.** `return` and `close` are actions of the `work` method: the owner in the app, and an agent with full access. The scoped issue tools do not have them. The rule that only the owner marks Done unless they delegate it is unchanged.
- **The owner's buttons use them.** In the Inbox, Approve on a review sends `close` and Send back sends `return`, with the note still beginning "Changes requested:". The inspector has **Return for corrections** and **Accept as Done** for an item in Review. The control room counts a `return` as changes requested, and still counts the older comment.
- **A lost reply replays.** A request carries its own ID. If the write commits and the reply is lost, the same request sent again, at the revision the client knew or at the current one, returns the first result and writes nothing. A test commits each of these writes, drops the reply, and retries.

**Migration.** Schema 21, with no table change. The `return` and `close` events are new, so the bump makes an older build refuse the catalog rather than fail partway through reading it. Upgrade backs up the catalog first. To roll back, restore that snapshot with the matching binary. Nothing is rewritten. A "Changes requested:" comment from before stays a comment, and its item stays in Review.

**Consequences.**

- Sending a review back now moves it out of the owner's review list. Before, it stayed in Review with a comment.
- A returned item keeps its reservation under ADR 0047, because its change is still unmerged.
- `return` clears a live lease and `close` does not override one. Returning hands work back to whoever takes it up. Closing over a live claim could discard a report the holder is about to make.

**Rejected.**

- Reusing `accept` for a review. One word would mean two things, and an agent could move a stage by accident.
- Keeping the reviewer's live lease on `return`. The holder would not learn of the return until it next read the item.
- A scoped `return` tool for any work grant. A reviewer with full access can already send it, and widening who can reopen work is the owner's decision.
- Notifying the worker's session from Hub. Hub cannot resume a harness session, so it records who the return is for and shows it until someone claims it.
