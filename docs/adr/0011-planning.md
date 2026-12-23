# 0011 · Independent planning history

Accepted for B09, I01, I02 and P01.

Ideas live outside the portfolio. The desktop owner records each initial message with a category and prompt snapshot, and each later message with its kind, optional citation and deterministic local follow-up. Reusing a template records its origin while allowing independent edits. Research requires a source. The original transcript freezes at promotion.

Use a single append-only journal. Each command supplies a UUID and expected journal length. Another writer advancing the journal requires reloading, even for unrelated ideas. An exact retry returns the original record. Hashing and building a proposal can run outside SQLite, so recheck the journal under BEGIN IMMEDIATE. Write every new project revision and the promotion record in one transaction. Unique idea and project links prevent a second promotion. The record retains the accepted proposal, ordered child IDs and workflow version. Cancellation only discards local fields.

Skills and workflows are immutable written instructions. The series ID is the first publication ID. Each revision has its own UUID, major semantic version and SHA-256 of normalized metadata, kind and content. Only the latest revision can be extended. Pin an exact skill publication for each optional reference. Gates and evidence describe manual work. Execution, provider calls and automatic approvals are outside this contract.

Schema 8 adds the planning journal after a migration snapshot. Retain the updated profile and restore the pre-upgrade snapshot with its matching binary to downgrade. Later changes stay in the retained profile.

**Status after B65.** ADR 0064 keeps this journal as it is and adds to it. An idea can also be put in a project that exists already, or be dropped and put back, and each new entry says who wrote it. Until step 2 of that decision the catalog refuses all three. Live already: only the owner makes a project of an idea, where an agent with full access could too.
