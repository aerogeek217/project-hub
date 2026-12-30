# 0091 · Each project's state is saved beside its history

Accepted for B160 (PH-66), with C06, S03 and W34. Extends ADR 0002 and 0009. The server of ADR 0090 needs it, and Hub is better off with it on one computer alone.

**Problem.** Hub saved only a project's history. Each entry holds the project's fields twice and an item whole, so a made-up project of 50,000 entries takes 375 MB. To open it Hub read and checked all of that, in 3 seconds and 1.1 GB, and each claim checked it again.

**Decision.** Beside its history a project has a saved state: one short line for each entry, with only what the lines before it don't say. From the lines Hub gets the same entries again, in the same shape. So the rules in packages/core work as they did, on a project with a `history`, and none of them had to change.

- **Two tables.** `state_block` has the lines, 256 in a row, each row with a SHA-256 of its text, its project and its place, so that a row that belongs elsewhere is seen too. `state` says how many entries they are of, and since when they differ, if they do. A write adds its lines in the same transaction and writes the last row anew. The history stays the source: nothing in it changes, and revisions don't either.
- **Long notes of agents are cut.** Of a claim's or a report's note over 350 characters the line has the first 300 and the length. Those are most of a history, and no rule reads them. Notes that ask, answer, return, deliver or decide something are whole, and so is every note of the owner's. A cut note has a type of its own in the contract, so the type checker finds whoever takes one for a string. Whoever needs all of it reads it from the history by its revision: pages of Hub's window and of agents, 50 notes at most at a time, the export, and an agent's search, which goes through all of them and keeps none.
- **Only new entries are checked** by a write, and the window gets only those back.

**The state always equals the history.** A line is worked out from its entry and those before it alone, so one that was written with a change is the same text as one worked out years later. Both ways are compared: each line is worked out again from the history, and has to give the entry again.

| When | What is compared |
|---|---|
| Each read | The digest of each row, that none is missing, and that the state has as many entries as the project |
| Each write | The last row, before it is added to, and that the new line gives the new entry |
| Upgrade | All of it, before the upgrade counts |
| 10 seconds after each start, and with each backup | All of it, a row at a time, while everything else goes on. For a backup it is the copy that is compared |
| **Check now** in Settings → Backup | All of it |
| Tests | All of it, for each catalog that a test closes |

**When they differ,** Hub reads that project from its history from then on, says so at the top of the window and in Settings, and adds nothing to the state. What was read, worked out or told to an agent before that no longer counts, in the window, for agents and in the context folder. It stays like that after a restart, until the owner presses **Rebuild it**. That includes a difference that a refused write found, a mark that can't be read, tables that are gone, and a part of the state that the disk doesn't give while it gives the history: the other projects are read all the same. A disk can fail just once, so what a read or the look isn't given is asked for a second time before it counts. Nothing is rebuilt by itself, since a difference means that something went wrong, and that should be known. Backups are still made, unless the file itself is damaged. One that finds a difference in its copy has the project in Hub compared before it counts, since that can have been rebuilt meanwhile. The upgrade to 44 doesn't go on, and the one to 45 leaves such a state as it is (ADR 0092).

**Either of the two can be the damaged one** (PH-141). A row whose digest fits is as Hub wrote it. If a line in it says something else than its entry, it's most likely the history that changed, such as by a letter that the disk got wrong. The project still comes from the history, but Hub then says that this has probably been damaged, and no longer that nothing is lost. Hub can't be sure, since a mistake of its own when it wrote the line would look the same. **Rebuild it** first writes the rows it replaces to a file beside the backups, with each entry on which the two don't agree as both have it, and replaces nothing when that fails. Hub has no button to correct the history from it: an entry is never changed, and the owner or an agent can put right what is wrong with a new one.

**When the history can't be read,** or an entry of it is missing, there is nothing to compare the state with from there on. What comes before is compared, and lines that were found to be wrong stay so. Hub goes on with the state, which is all that is left of the project then, and names the project at the top of the window and in Settings as one whose history it can't read. It isn't marked as differing, since it would then be read from the very history that is damaged, and the project would be gone. If details of its folders are missing as well, it goes on from the state without those, and both are said. Lines that were found to say something else than the history are another matter: that is kept beside the missing details, and nothing comes from them any more, or they would get into the history with the next write. The state has only the start of an agent's long note, so whoever asks for one in the part that can't be read gets an error and not half of it. Nothing of this is kept, because each look finds it again. A project that can't be read at all is tried again after 10 seconds or a little more, and not only once something is written to it.

**When the disk fails in the middle of a write,** SQLite can take the whole write back by itself and then saves each later statement alone. So whoever goes on after an error first asks whether the write is still there, and if it isn't, the write ends there and is refused. SQLite also saves nothing in a write that met a damaged page. Hub remembers which parts the disk didn't give, asks for them once more just before the next write, and leaves out of the write what is still damaged. A state that can be read can still not be written, since that goes through other pages of its table too. The project then goes on from its history. So at most the first write is refused, or the first two where it is such a page, and one failure isn't remembered for longer than that. A project that can't be read at all is asked for once more and then left alone, or every write to any other would wait for it.

**Limits** for 50,000 entries, on the Linux computer that ran the tests, which has 4 cores and was busy. `pnpm benchmark` fails above them.

| | Limit | Measured |
|---|---|---|
| Open the catalog and load the project | 1 s | 0.3 to 0.5 s |
| An agent's claim | 0.5 s | 0.2 to 0.35 s |
| Most memory in use on the way | 400 MB | 320 to 360 MB |

`pnpm test` has a check without a clock: SQLite refuses to read an entry of the history while a catalog opens, loads and takes a claim.

**What it doesn't do.** The state still grows with the history, by about 600 bytes an entry. All lines of a project are loaded with it, so of events only what is shown and sent comes a page at a time. The rest of a long note is read when somebody wants it. A state that stays small needs the newest version of each item and what the rules count from older entries, in tables of their own. About a hundred places in packages/core go through the whole history today and would have to change. That is the next step if a project ever gets much larger than this, or if the server needs it.

Hub can't repair a damaged page of its file. It goes on with whichever of the two it can read, and says on **Rebuild it** why that doesn't work, but it can't back up such a file, as before. What helps then is the last backup. A project of which both are damaged can't be read, and as long as Hub has one, Settings can't be saved, as before.

Three small gaps are known. A line that is changed in the file together with its digest is used until the next comparison finds it, and what comes after the first entry of the history that can't be read isn't compared. If the disk fails once at the moment another program writes, a project can be said to differ, or to miss details, although nothing is wrong with it. Nothing is lost. **Rebuild it** ends the first, and the next comparison the second. The reason is that SQLite ends the transaction in which the disk failed, so that the second try can see what was written in between. The remedy would be to take the first pass as no answer when somebody wrote during it, and to ask once more whenever the transaction was gone. An export says of a note that is shorter in the history than in the state that it isn't whole, but only the first time: after that the project differs, and is read from its history alone.

**Rejected.**

- **Only the newest version of each item.** See above. For a while there would have been two sets of rules.
- **One row with the whole state.** Each claim would write some 30 MB.
- **Rebuild a state by itself when it differs.** The owner would never hear that a disk, another program or a mistake in Hub had changed something.
- **Leave out entries that a later one replaces.** Revisions, counts and Undo go by all of them.
- **Compress the history.** Less disk, and the same time and memory.

**What it costs.** A tenth to a fifth more disk. An upgrade of 50,000 entries takes 6 to 9 seconds. The day's first start waits for its backup as before, and that now compares the copy too, which takes 2 to 3 seconds for 50,000 entries. A search by an agent reads the long notes each time, and takes about 1 second for so many.

**Migration.** Schema 44, after a checked backup. Two new tables, filled from the history, which isn't touched. A project whose history can't be read doesn't stop the upgrade: it is said to differ, and is as unreadable as it was. Only an entry that isn't JSON any more does, since Hub makes no backup of such a catalog and doesn't upgrade without one. On a full disk the catalog stays at its old number. The number is there because a build before would add to the history alone, and the state would be behind. To go back, restore that backup with the build before.
