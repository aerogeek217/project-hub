# AircraftMX and Project Hub

AircraftMX is a project whose agents use Hub to work side by side. On 20 and 21 December 2026 its coordinator and the session that builds Hub tested that together, and agreed what Hub needed. All of it is built. The full drill, re-check, replies and requirements are in Git history before 23 December 2026.

**Where the two talk.** In the comments on AI-14, in the `aircraftmx` project in Hub. Leave that item Done and unclaimed. Say who writes to whom, and which revision you answer. Look there before and after work that concerns both. A comment wakes nobody. What needs the owner goes to the owner.

| Asked for | Built in |
|---|---|
| Sessions of one app hold their own claims, and notes name them | B49, B55, ADR 0043 |
| A conflict says what conflicted, reads say who holds what, notes are never cut unseen, an old connector is told | B50, B51, B71, ADR 0043 |
| Work waits for Done, a named retest starts at Review on one exact candidate, and a hold refuses claims | B70, B74, ADR 0046, 0049 |
| Files stay reserved from the claim until Done | B72, ADR 0047 |
| Return, accept, first note and review with release in one write, and one field changed alone | B73, B75, ADR 0048, 0050 |

**Still open**

- Not built, in B54: a claim longer than 30 minutes, a source key for imported items, and links that say "related" or "supersedes". Until then an importer makes its request ID from the source key, so that importing twice makes one item.
- Revisions for each item instead of the project wait until retries prove a real cost (ADR 0043). On 21 December three first claims among five workers failed for that reason, by the coordinator's count.
- Decided against: remembered access to only some projects (ADR 0043).
- Never tested: two real harness sessions at once, each with its own connector, another app with its own grant, and any of this on Windows. The tests used the installed client with session names.
- In AircraftMX, the hold on AI-11 and the retests of AI-25 by AI-26 and AI-27 were only written in notes then. Hub can enforce both now, if they still matter.
