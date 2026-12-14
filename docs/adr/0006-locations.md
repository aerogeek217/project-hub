# 0006 · External locations

Accepted for B05 and C02.

Projects may span several drives. Keep ordered folder and Git references in a single table with stable IDs so a move preserves history. Store absolute paths and decimal device and file identifiers from bigint filesystem metadata. Compare the drive root device first, then the final directory identity. Windows path comparisons also ignore case for duplicate prevention. Recompute availability on demand so a disconnected drive never blocks opening the catalog.

The desktop checks each component and the expected Git metadata. Recognize ordinary working trees by a .git directory containing HEAD, objects and refs. Following a gitdir file could leave the selected directory. Bare repositories and remote URLs have no supported working tree. No command or configuration is needed.

A missing root, absent folder and changed directory need different recovery choices. Never guess a replacement. Show both paths and flag a different identity, default to cancellation and check again after confirmation. Reject stale revisions. Device and file IDs may be unstable or reused, so even a match cannot authorize later execution. Future launch actions require independent checks and grants.

Upgrade to schema 4 after snapshotting. To downgrade, retain the current profile and recover the pre-upgrade snapshot with the matching binary. Changes after that snapshot remain only in the newer profile.
