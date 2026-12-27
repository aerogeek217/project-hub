# 0092 · Folders and launches stay out of a project's history

Accepted for B104 (PH-21), with C02, S02, S03 and the part of S04 that needs no server. Extends ADR 0006 and 0091. The sync of ADR 0090 needs it. Nothing is sent today, and nothing here changes that.

**Problem.** When a folder was linked, moved or unlinked, the project's history got both places with their full paths, the numbers of the disk and the folder's ID. An old catalog also has what named launches left (ADR 0067): names, arguments and a working folder. A path often holds the owner's name, and none of it is of use on another computer. A history that had these in it couldn't be sent as it is, and without those entries the revisions of the two copies would no longer match.

**Decision.** The history keeps the entry, with its revision, time and author, and has only a marker in it: `"computer":"location"` or `"computer":"launch"`. What the marker stands for is in a table that belongs to the computer, `computer_entry`, with the project and the revision.

- **Written together, read together.** A write puts one row in each table in one transaction, and `persist` in packages/sqlite is the only place that takes an entry apart. Whoever reads a project from the catalog gets entries with `location` and `launch` as before. So folders, the Change history, moving a folder, an agent with full access and the export work as they did.
- **The saved state has the marker too** (ADR 0091). So it could be sent as it is stored.
- **One function says what may leave.** `wouldSend` in packages/sqlite/send.ts gives all that may be sent of a project, and what is sent is made by the same two functions there (ADR 0099). It compares the whole project first, and names the fields of an entry that go. A new field stays on the computer until somebody adds it there, and a project that doesn't fit its history isn't given at all. It gives nothing for a project that the owner took out of Hub.
- **A test searches what it gives** for each path, however its slashes are written, each telling part of it, the IDs of folders, disks and links, and every text of a launch. It does so on a new catalog, on one of each format from 40 to 44 and after a restore, and it first proves that the search finds all of it in the computer's table.

**When one is there without the other,** Hub has lost something that no rebuild brings back. A row that can't be read, that was changed or that stands with another entry counts as missing: each has a SHA-256 of the project, the revision, the kind and the text. So does one on a damaged page, and the whole table if it is gone. An entry that somebody else is writing just then doesn't. Only the projects that need those rows are concerned, and all others are read as ever. It is found where a saved state that differs is found: as the project is read, after each start, with each backup and on demand. From then on the project is read from its history, or from its saved state if that can't be read either, the entry shows without its details, and the window and Settings say that details about the folders of that project are missing. The folders linked now are in a table of their own and stay as they are. The project goes on getting lines in its saved state, and can be written to, since a write doesn't look at rows that are known to be damaged. Hub tries those again before each write. Each look at all projects, after a start or on demand, tries it again, and compares the lines all the same. When all the details are there, since the disk failed to give them only for a while, it counts as right, or as a project whose state can be rebuilt, and the window reads it again. **A backup reports it and isn't refused,** since a project that lost something needs its backups most. Only of a damaged file Hub makes none, as before. A restore brings it back as it was, and says it again.

**The upgrade is the one that writes stored entries anew.** After a checked backup, in one transaction, the marker takes the place of `location` or `launch` in the text of the entry. Every other entry keeps its bytes, and those keep everything else, their request and their order too. Unless there is one row and one marker for each entry that was moved, it stops, and the catalog is as it was. An entry that can't be read stays as it is, path and all, and the computer gets its details from the saved state. So does one with a location and a launch, which the contract allows and Hub never wrote. `wouldSend` gives nothing of a project with either. A catalog with an entry that isn't JSON can't be backed up, so it isn't upgraded either.

**What isn't covered.** A path can also be in what people and agents wrote, and Hub takes nothing out of that. Before the first sync it says in how many texts something looks like one (S04).

- **Free text:** notes, comments, descriptions, documents, requests and requirements.
- **`build` and `candidate` of a review, and `candidate` of a retest,** which say where to get what is to be tried and what exactly was tested. They are fields and no free text, and `build` often holds a whole path on this computer. Whole paths in them stay here: a sign goes in place of each, and this computer puts the path back when it reads the entry (packages/core/outside.ts, ADR 0090, B106).
- **What an agent says that it writes** (`resources` of a claim). Hub asks for paths from the repository on, but an agent can give a whole one, and Hub takes the slash at its start away. The same decision.
- **The names of picture files** that an agent gave, and the folder under `_hub`.
- **The title of a project,** which is the folder's name if the project began with one.
- **The ID of the access** that an agent came with, which a claim and what waits for an answer have. It is no path and opens nothing, but SECURITY says that access stays on the computer. A random UUID goes in its place, which only this computer can match (ADR 0090, B106).
- **Old backups and exports,** and pages of the database file that SQLite hasn't used again. They stay on this computer, and a sync reads entries and not the file.

**Rejected.**

- **Take the paths out as something is sent.** Then one forgotten place sends them, and the history on the server isn't the one on the computer.
- **Leave those entries out of what is sent.** Revisions are how agents and copies agree on what they have seen.
- **Refuse a backup in which something is missing.** The owner would have none just when they need one.
- **That digest in the history.** The marker would then be of something that can be guessed, such as a short path.

**What it costs.** One more small read for each project that is read. An upgrade of 50,000 entries, 500 of them with a folder, takes 8 seconds from 43 and 7 from 44, on a busy Linux machine. Opening, listing and claiming take as long as before.

**Migration.** Schema 45, after a checked backup. A catalog from before 44 gets its saved states from the histories as they are then. In one from 44 the lines lose the same parts, and are compared: a state that differed is still reported and isn't rebuilt. An older build refuses 45, since it would write folders into the history again. To go back, restore that backup with the build before.
