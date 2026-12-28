# 0203 · Hub leaves folders alone

Accepted for B204 and PH-145. Withdraws ADR 0025 (moving folders), ADR 0037 (the context folder) and what ADR 0012 and 0019 say about watched folders.

**Problem.** Settings had three sections the owner never used: places to move projects to, folders that Hub scans by itself, and a folder of pages for agents that can't connect. Each had its own rules, files and risks, and each made Settings longer. Every agent the owner uses connects through Hub's tools, which give more than the pages did.

**What the owner decided on 27 December 2026.** All three go.

**Decision.**

- **Hub moves no folder.** The owner moves it with the Finder or Explorer and chooses **Change link**. That was already the way out for whatever Hub refused to move.
- **Hub scans when asked.** **Import projects** and a new project from a folder look through the folder the owner picks, once. A correction counts for that scan, so nothing about folders is remembered.
- **Agents hand in through the tools.** A note as a file in a folder never said who wrote it, and nobody else could tell.
- **Pictures stay.** `_hub`, where agents save pictures, is a folder of its own and doesn't change.
- **A move that was cut off is still told,** once, with both paths, since half a copy is easy to miss.

**What stays behind.** The pages and notes in the old context folder, and the files in the profile that DATA_MODEL lists. Hub reads and deletes none of them. The catalog doesn't change: what came from a note or a move is an ordinary entry in the history. Undo of a note's issue works, and leaves the note's file where it is.

**What it costs.** An agent that can't use Hub's tools can no longer read where a project stands. PH-144 covers a plan the owner exports into a project by hand. Links with names from before, such as **Settings, then Watched folders**, lead nowhere.

**Security.** Hub loses its only way to move or delete the owner's own files, a reader of files that anybody could leave, and a copy of the catalog in plain text outside the profile. **Going back:** an older build finds its settings as they were.
