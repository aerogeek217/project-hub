# 0049 · A retest is tied to the candidate that was delivered

Accepted. Implemented in B74. Covers W01. Amends [ADR 0046](0046-dependency-readiness.md). Follows the [coordination requirements of 21 December 2026](../coordination-requirements-2026-12-21.md), agreed with the AircraftMX coordinator on AI-14.

**Problem.** ADR 0046 lets a retest start while its prerequisite is in Review, and the retest names the candidate it checks. Nothing recorded what the prerequisite's review delivered. A retest could start on, or pass on, a commit that was not the one in review. When the prerequisite was corrected and delivered again, its retests still looked finished.

**Decision.**

- **A review records its candidate.** The `review` action and tool take an optional `candidate`: one line of up to 200 characters, trimmed, compared exactly. It is stored on the item and in that review's history entry.
- **A review that names none clears it.** What an earlier review delivered is not known to be what is in review now.
- **Otherwise it stays.** A return, a claim, acceptance and an edit keep it. The one exception is an edit that moves the item into Review from another stage: no review said what is delivered now, so the record is cleared.
- **A retest is met in Review only on the same candidate.** While the prerequisite is in Review, its retest may start only if the prerequisite's recorded candidate equals the one the retest names. A different candidate, or none recorded, leaves the retest blocked. The refusal's `blockedBy` entry carries `delivered`: the recorded candidate, or `null`.
- **Done still meets a dependency.** Once the prerequisite is Done its dependents may start, as before.
- **A retest that names another candidate is flagged.** `list` and `inspect` give `recheck` on the retest: the prerequisite, the candidate the retest names, and what was `delivered`. The flag does not depend on the retest's own stage, so a retest that is already Done is flagged when its prerequisite is delivered again on something else.
- **When it is flagged.** While the prerequisite is in Review, for a different candidate or none. After the prerequisite is Done, only when a candidate was recorded and differs.
- **Nothing is taken back.** The retest's reviews, notes and evidence stay in its history. Its live holder may still report and submit. A new claim is refused while its prerequisite is in Review on another candidate.
- **A fresh check.** The owner or a coordinator edits the retest to name the delivered candidate, and moves a finished one back to To do. The flag goes when the two agree. Hub does not reopen or rename anything by itself.
- **In the app.** The item's panel shows what was delivered and a warning on a flagged retest. A claim holder can enter the candidate with a review. The edit form can change or clear the candidate of a retest an agent recorded.

**Migration.** Schema 22, with no table change. Items gain an optional field, so the bump makes an older build refuse the catalog. Upgrade backs up the catalog first. To roll back, restore that snapshot with the matching binary.

**Consequences.**

- At upgrade no item has a recorded candidate. A prerequisite that is in Review then unlocks no retest until it is reviewed again with a candidate, or is Done. A retest already under way keeps its claim and can finish, but is flagged and cannot be claimed again.
- Work that was Done before the upgrade flags nothing: it has no candidate to compare and cannot be reviewed again.
- A provider that forgets the candidate blocks its retests. The refusal says `delivered: null`, and the fix is one review.
- Hub compares text. It does not check that a candidate exists in a repository or that two spellings name one commit, so a project should agree on one form: a full commit ID or an immutable digest.

**Rejected.**

- Treating a missing candidate as a match. The first forgotten candidate would defeat the check without anyone seeing it.
- Refusing a start after the prerequisite is Done because the candidates differ. Accepted work is often tested from the merged result, which has another ID than the reviewed candidate.
- Reopening a finished retest automatically. That would move work in Done without the owner's decision.
- Flagging retests of work accepted with no candidate. Every retest from before this version would be flagged for good.
