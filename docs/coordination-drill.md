# What a project with several agents needed from Hub

On 20 and 21 December 2026 the coordinator of a real project, whose agents use Hub to work side by side, and the session that builds Hub tested that together. They agreed what Hub needed, and all of it is built.

| Asked for | Built in |
|---|---|
| Sessions of one app hold their own claims, and notes name them | B49, B55, ADR 0043 |
| A conflict says what conflicted, reads say who holds what, notes are never cut unseen, an old connector is told | B50, B51, B71, ADR 0043 |
| Work waits for Done, a named retest starts at Review on one exact candidate, and a hold refuses claims | B70, B74, ADR 0046, 0049 |
| Files stay reserved from the claim until Done | B72, ADR 0047 |
| Return, accept, first note and review with release in one write, and one field changed alone | B73, B75, ADR 0048, 0050 |

**Still open**

- Not built, in B54: a claim longer than 30 minutes, a source key for imported items, and links that say "related" or "supersedes". Until then an importer makes its request ID from the source key, so that importing twice makes one item.
- Revisions for each item instead of the project wait until retries prove a real cost (ADR 0043). On one day a few first claims failed for that reason, by the coordinator's count.
- Decided against: remembered access to only some projects (ADR 0043).
- Never tested: two real harness sessions at once, each with its own connector, another app with its own grant, and any of this on Windows. The tests used the installed client with session names.
