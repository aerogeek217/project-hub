# 0057 · A closing handoff for a work session

Accepted for B82 (PH-9). Agents read it with `closing`, and the project page shows it. Relates to W03, W11 and A04.

**Problem.** When a work session ends, what came of it is spread over many items: what was delivered, what the owner accepted, who said they stopped and who just went silent. The owner reads that together by hand, and the next coordinator starts from a chat that may be gone.

**Decision.**

- **The handoff is worked out from history when it is read,** and is never stored. Reading it after a restart, or twice, gives the same one and cannot leave two. It belongs to one work session, by its ID, and exists once that session is finished or its deadline has passed.
- **It covers the session's work.** That is every item with an assignment in the session, and every other item of the owner's, of any kind, that somebody held when it began, or claimed, reported on or let go of during it. Work that was dismissed is left out. An agent's own steps are part of the work above them.
- **Each item has one outcome.** `accepted`: the owner closed it. `closed`: an agent closed it, without the owner's check. `delivered`: it waits to be checked. `returned`: sent back. `released` and `handedOff`: the worker let go of it. `unconfirmed`: its claim is live or ran out, and nobody said that work stopped. `stopped`: it was taken out of the worker's hands by an edit. `notStarted`.
- **Delivered, accepted and published are three things.** The first two are entries, with their time and author. Hub has no entry for a merge, a release or an installation, so the handoff says `publication: "notRecorded"` and never that something is out.
- **Silence is not stopping.** Hub cannot see a worker outside it. One that did not release, hand over or review is `unconfirmed`, with its last report and the report it still owes, also long after the session.
- **What comes late stays with its session.** Whatever happens to an item after the end still belongs to this handoff until the work is taken up again: a new claim, a changed assignment, a move into work by hand, or a finished item opened again. Such entries are listed as `late`, and `updated` names the last one counted. After that the item says `movedOn`, and its outcome here no longer changes.
- **It lists what is open.** Questions and checks that wait on an item (a check on held work waits for nobody until the hold ends), findings filed during the session that wait for triage, concerns the worker reported, holds, and retests that named another candidate. The session's objectives are given as the owner wrote them. Hub does not judge whether they were met.
- **Spot checks (B63, ADR 0044).** One that is open waits on nobody, so `waits` leaves it out. When the owner says what an agent closed looks right, it counts as accepted.
- **`next` is read afresh.** It names unfinished work and follow-ups, each as it is now, with what stands in its way. It is no permission: the session is over, so its assignments answer `over` until the owner starts another session and the work is assigned again, and a claim checks everything once more.
- **Text is taken from fields, not from everything.** It gives the evidence, checks and remainder of a review and the note of a release. It never gives a grant, a document, a discussion, a picture or the options of a question. Text that looks like a credential is replaced by `[hidden]`. That is a net and not a promise: agents are told not to write secrets into Hub at all.

**Migration.** None: nothing new is stored. Tools level 14.

**Consequences.**

- Two sessions can both name an item: the first by what it left, the second by what it went on to do.
- An item that was accepted days later counts as accepted in the session that delivered it, as a late entry.
- A project restored from a backup gives the handoff its history supports.

**Rejected.**

- Writing a report when a session ends. Nothing runs at a deadline, Hub may be closed, and a stored report would go stale with the first late review.
- Letting the coordinator write it. It would say what that agent remembers. A coordinator can still add its own view as a document or a discussion.
- Counting a lapsed claim as stopped after some time. No length of silence proves it.
