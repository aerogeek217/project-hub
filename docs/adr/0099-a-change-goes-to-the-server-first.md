# 0099 · A change goes to the server first

Accepted for B106 (PH-23), with S04 and S05. It says how a computer writes to a project that syncs, and what it keeps for that. [ADR 0098](0098-what-counts-as-the-owners.md) says what is signed and what is taken. This is the catalog's part (schema 49). [ADR 0100](0100-how-a-computer-keeps-up-with-the-server.md) says how the app sends and receives.

**Problem.** The server has the last word on the order of changes, so a change can't count on a computer before the server has it. But a write in Hub is a function that reads the catalog, applies the rules and saves, all in one transaction. There are more than fifty kinds, and many change more than one table. None of them can wait for the network in the middle, and writing each a second time for projects that sync would be two sets of rules.

## The decision

**1. A write is tried, taken back, and written once the server has it.**

`attempt` runs the same function as always inside one transaction (`packages/sqlite/transaction.ts`). If nothing in it changed a project that syncs, that is saved and nothing is different from before. Otherwise all of it is taken back, and what the function wrote becomes a *draft*: the new entries and messages, and everything else it changed in the same write, as SQLite's own list of changes.

- The computer converts the draft to what may leave it, signs it, and keeps it in `sync_pending` **before** it sends it. So no crash can lose it or send it as a second change.
- *The server has it:* `settle` writes it, in one transaction with everything that was written along with it, and with the ID of the request that asked for it. It's the same to the last row as in a project that doesn't sync, and a test compares the two for each kind of write.
- *The project went on in the meantime:* the draft is dropped, the news is taken in, and the same function runs again on top of that. Only whoever made the change does that, once they know that it was dropped, so none is made twice. Whoever had heard that nobody can say yet isn't waiting any more, and could have sent it again by then. So Hub doesn't make that one again by itself. It keeps what was written in it, in `sync_unsaved`, and the owner sees on every page that something wasn't saved, and at the top of that project what it was, with its text to copy. It goes once the owner removes it, or once the same change is saved after all: with the same request, with the same content, or since it did get there. The window gets the latest 50 and shows three of a project at a time. Where the server was never heard from again before another computer took the project, Hub says that it *may* not have been saved.
- *No answer came:* the change stays, and exactly that one is sent again. Until there is an answer nothing else can be written to the project, and the same request sent again is told to wait.

A function can change several projects, as when the owner replaces a status. Then the change of the first one goes alone, and the function runs again for the rest. What isn't about a project, such as the lists themselves, is saved with the last one.

**2. What was sent is kept as it was sent.**

A signature is over the exact text. This computer reads its own paths and the IDs of its accesses as they are, and what it sent has something else there. So `synced_text` has each text that went or came, packed, beside the history, and `synced_range` has who signed which part of it. Both stay when the project is on this computer alone again, because what others wrote is still theirs. In a made-up project with 5,000 entries that takes about a fifth of the room of its history.

`sync_alias` has the random UUID for each access. `sync_path` has the path for each sign that stands for one, and the sign is a hash with a secret of this catalog, so nobody can find out a path by trying. A backup from before a project first synced has neither. When the owner then gets a copy of that project, and it's the same as here apart from these, Hub takes them from there once the copy was checked.

**3. A message and a topic count within their project.**

Hub gives each a random ID, and one ID stood for one message in the whole catalog. What comes from a server can have any ID, also one that another project has. So the key of `discussion` is now the project and the ID, and so is every question that Hub asks by an ID. A project that syncs can't change what is read or answered in another one. The IDs of *requests* still stand for one write in the whole catalog (`history.requestId`, `acknowledgement`, `alert_acknowledgement`), since they only ever come from this computer: what arrives has none, and who has dealt with what doesn't sync.

**4. A project has a mode.** `on`, `first` (the first copy is on its way), `here` (this computer has it alone), `away` (another one does) and `stopped` (something doesn't fit). In the last two nothing can be written, whoever asks.

**5. The owner's lists are taken over as a whole, and nothing in use loses its name.** The lists of another computer decide on names, order and what took the place of what (`joinLists`). A type or a status that only this computer has stays if something here needs it, with a number after its name where that is taken. A project that was on another computer while the owner replaced a status gets the new one once it's back, and so do the projects here when the lists were changed elsewhere (`refits`). Each of them is a change of its own, so one that the server doesn't take keeps no other from it, and no news from coming. An issue that somebody works on is left for the next time.

**What it costs.** With 5,000 entries a write to a project that syncs took 22 ms in place of 9, without the network, on a computer that was busy with other tests. A project that doesn't sync pays for one question, whether any does.

**Found on the way.** An entry that changes a project's fields can leave out its issue prefix, which then stays as it was. The next entry begins with it, so the two didn't fit together, and another computer would have stopped the project. An entry now always says it.

**Turned down.**

- *Write here at once and put it right if the server says no.* Then two agents can both have been told that an issue is theirs.
- *Send the request and let the server work it out.* It would need every rule of Hub in the same version, and the owner's computers would have to believe what it made of it (ADR 0098).
- *A list of changes for each kind of write, written by hand.* Each new kind could forget something.
- *Change every reader to the converted texts.* The owner's agents need the paths on this computer.

**How it's tested.** `tests/syncing-store.test.ts`: each kind of write against the same one in a project that doesn't sync, table by table. A stop at each step, and in the middle of writing at each table. Two computers that take turns, with a search of all that goes for the home folder, its user, the accesses and the secret. The same IDs in two projects. Each table has a primary key, since SQLite's list of changes silently leaves out one without. `tests/syncing-upgrade.test.ts`: catalogs of schema 40, 42, 47 and 48 with topics of two projects keep every row, and go back to their backup.

**Migration.** Schema 49 adds nine tables, all empty, and builds `discussion` and `discussion_receipt` anew with the same rows and another key. A checked backup comes first. Nothing syncs until the owner says so. An older build refuses the catalog, because it would write to a project that syncs without the server. **To go back,** restore the backup from before.
