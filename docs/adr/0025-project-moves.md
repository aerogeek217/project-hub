# 0025 · Confirm each project folder move

Withdrawn on 27 December 2026 (B204, [ADR 0203](0203-hub-leaves-folders-alone.md)). Hub no longer moves folders.

B21 · H14, C02, S03. Extend ADR 0006 with a separate physical move. A status mapping offers a destination after an editor save. It grants no authority. Multiple locations may serve the same status and manual moves can choose any configured disk. One confirmation limits the effect to one linked folder. Keep device paths out of portable preferences and the agent interfaces.

The desktop journals both paths before writing. Same-volume rename is followed by a catalog transaction. Attempt reversal on transaction failure only when the moved folder still matches and the original path is unused. Across volumes, create the destination exclusively, verify the copy, commit the existing link ID, then delete only unchanged originals. Prefer retained duplicates to guessing after a crash. Never replay a pending deletion. Show interrupted paths at recovery and require manual reconciliation.

The filesystem and SQLite cannot commit atomically. Restrict this feature to trusted, inactive local trees. Folder moves preserve ordinary file content, with no guarantee for filesystem-specific metadata. A downgrade to 0.17.2 uses the same catalog but ignores the new profile files. Resolve any notice first. Downgrade does not reverse transfers.
