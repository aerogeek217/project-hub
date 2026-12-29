# 0047 · An item reserves what it writes from start to Done

Accepted. Implemented in B72. Covers W03, with drill finding 6 and the resource part of B54. Agreed with the coordinator of a real project in [the coordination drill](../coordination-drill.md) on 21 December 2026.

**Problem.** A claim protects one item. Two items that write the same file can both be claimed, and nothing says so. A lease also ends long before the work is merged: after `review` and `release`, or once 30 minutes pass without a renewal, the item looks free while its change sits unmerged on a branch. In that project the coordinator kept one writer per shared file by hand, and checked overlapping scopes by reading descriptions.

**Decision.**

- **An item says what it writes.** `resources` is a list of up to 32 entries, each a path or a name such as `branch:codex/coordination`. An empty list means read-only work. No list means the scope is unknown. Agents set it with `issue`, or with `claim`, which replaces the list. The owner sets it under **Writes** in the edit form.
- **Hub compares text and never reads the disk.** An entry is one line of 1–200 characters with no control characters. Hub stores it with one separator between segments and drops empty and `.` segments. A slash in front goes too, since agents write one for the top of the repository. It stays where the path begins on a disk, on a network or in a folder that a system has at its top, so that Hub knows later that it's one of this computer (B212). Two entries are compared without it. It refuses `*`, `?` and a `..` segment, because it cannot compare a pattern: name the directory. Two entries overlap when one's segments are the start of the other's, compared whole and without regard to case or Unicode form. So a directory overlaps everything under it, `src/core` does not overlap `src/corelib`, and a name overlaps only itself. A project with several worktrees writes paths relative to the repository.
- **The reservation follows the stage.** An item holds its resources while it is in Doing or Review. That covers the lease, review, release, rework and a lapsed lease. It ends when the item is Done, when it is moved back to To do, or when `unreserve` releases it by hand.
- **Every start is checked in the same write.** A `claim`, an edit that takes an item out of To do, and a change to the resources of work under way are refused as `reserved` when another item holds an overlapping resource. The refusal names that item, its stage and worker, the reserved resource, and yours when it is spelled differently. The check runs on the project state inside the revision-checked write, so of two writers racing for one file exactly one succeeds.
- **A lapsed holder still holds.** Its work may be unmerged. The owner or a full-access coordinator reconciles it, then marks it Done, moves it back to To do, or sends `unreserve` through the `work` method. `unreserve` keeps the stage and records who released and why. The next claim of that item takes the reservation again and is checked like any other.
- **A project can require a scope.** A `scope` work event with `required: true` turns the rule on, and the newest one wins. Then a claim or start of an item with no list is refused as `unscoped`, and work under way cannot clear its list. An empty list satisfies the rule.
- **An edit keeps the list unless it names it.** An edit replaces every other field. A client built before B72 does not send `resources`, and replacing the list with nothing would release a reservation without anyone meaning to. Leaving the field out keeps the list. `null` clears it to unknown.
- **Reads show it.** `list` and `inspect` give `resources` when declared, `reserved: true` on an item that holds them now, and `reservedBy` on an open item that another item's reservation overlaps. `list` gives `scopeRequired: true` when the rule is on. The inspector shows **Writes**, **Reserved by** and **Release reservation**. An item with `reservedBy` is not offered for dispatch.

**Migration.** Schema 20, with no table change, as with schemas 16 to 19. Upgrade backs up the schema 19 catalog first. To roll back, restore that snapshot with the matching binary. No history is rewritten. Items from before declare nothing and hold nothing. Work already in Doing or Review holds its resources from the write that declares them, and that write is checked.

**Consequences.**

- A reservation outlasts the lease on purpose. Review can take days, and for all that time no other item can start on the same files. Splitting work by file, or naming a read-only retest with an empty list, keeps agents moving.
- The requirement said a reservation starts at the first claim. As built it follows the stage, so work the owner starts by hand and work in flight at the upgrade are covered as well, and no flag has to be set on old items.
- Moving an item back to To do releases its reservation. That is an explicit write by the owner or a full-access agent. The scoped agent tools cannot do it.
- A reservation is a record, not a lock. It cannot stop a process from writing a file.
- Only the first eight overlaps are listed in a reply.

**Rejected.**

- Reading the repository to resolve paths, links or ignore rules. Hub would need the right worktree for each item, and a wrong guess is worse than a text comparison everyone can predict.
- Patterns such as `src/**/*.ts`. Two patterns cannot be compared without the file list.
- Ending the reservation with the lease. That is the gap this closes.
- A reservation flag set at the first claim. Work started by hand, and work already under way at the upgrade, would hold nothing.
- Typed entries for paths, branches and worktrees. One comparison rule serves all three, and a prefix such as `branch:` keeps names apart from paths.
