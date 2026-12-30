# 0084 · Agents can search a project

Accepted for B162, with A04 and W12. Goes on from ADR 0083, which had left a search in plain words out.

**Problem.** An agent that wanted to know whether something was reported or decided before had to read the whole list, and then guess from the titles which issues to open. What was written on an issue it found only by opening each. So the same bug was filed twice, and settled questions were asked again.

**Decision, for what it finds.**

- **`search` takes a few words and gives back what has them,** in one project: issues, requirements, questions to the owner with what they decided, discussions, and what was written on an issue, which is notes, hand-ins, checks, answers and messages. Finished, merged and dropped work is there too.
- **One result for each thing, with one line.** Ten messages on an issue that all have the words are one issue. Its row has the key, the title, the kind, the stage, the date, and the line that says most, cut around the words, with the number or link that opens the whole text.
- **The best first, by one score.** What was called by its key comes before all else. Otherwise each word counts by how rare it is in this project and by where it stands, whole in the title, half in one text near the others and a quarter anywhere else, and somewhat less where something only begins like it or is another form of it. Of two that are equal, the newer one.
- **Words count by how they begin,** in any case, with or without accents, and never as a pattern. Where writing has no spaces, any part counts. The common English endings don't matter, so "saving" finds "save" and "copies" a copy. Small English words are left out unless there is nothing else. Keys, versions and words such as sign-in count with any dash or none, and parts of a name in code where nothing else has the word.
- **Where nothing has all the words it shows what has some, and says so.** An agent describes a bug in its own words, so asking for all of them would often find nothing, and it would file the bug again.
- **A reply has 5,000 characters at most,** counted as they are sent. It gives `count` and `next`, and the project's `revision`, so that an agent can file right after it. What Hub adds to any reply, such as the owner's rules in the first of a session, comes on top.

**Decision, for who finds what.**

- **A search goes through what the same grant can read with the other tools, and nothing else.** packages/core/grantReads.ts says in one place what that is, and `inspect`, `requests`, `requirements` and `feed` ask it too. Discussions come from the one function that every other tool uses for them. A test compares both ways, for seven kinds of access: every text the other tools give is found, and none that they don't.
- **What the owner took back is left out** (ADR 0082): the answer, its note, and what it had made, such as a bug, until somebody brings that back. A search goes by the log as it stands after the Undo, and keeps no text from one search to the next. What others wrote about such a thing in a discussion is still found.
- **A grant that can only read finds titles, holds and discussions,** and hears that nothing else was looked at. It hears that every time, so it says nothing about a single text. It gets a date for discussions alone, since no other tool tells it when the rest was written, and the date of a requirement moves with a statement that it can't read.
- **"Nothing found" has the same words whether something is hidden or not.**
- **Every reply with results says that people and agents wrote them.** Hidden and control characters are taken out, and every text is one line.

**No index.** Hub goes through the texts at each search. Measured with 2,000 issues, 50,000 entries, 300 discussions and 27 MB of text, from the store to the reply, in processor time: a quarter to half a second for a few words in any script, also the first time and right after a write, and 0.6 seconds for 16 words that are everywhere. Hub's window waits that long. A made-up log in which every other sign is one of those that were typed takes half a second, since no text is gone through for a sign that it doesn't have.

**What keeps it short.** Agents are answered in the process that has Hub's window, which waits meanwhile. So a search takes 16 words at most, and one session may ask 30 times a minute, all on one grant 60 times. What a character is compared as is worked out once for each that there is, and not for every text, which had taken seconds in Cyrillic. Where the words stand in a text is gone through once, and not each place against every other.

**What it costs to read.** The tool, its parameters and the sentences in the guide are 1,056 characters. The guide and the tools come to 53,872, under the 54,669 of ADR 0083.

**What it doesn't look through,** though some access can read it elsewhere: a title or description from before an edit, the project's own page, what a work session was for, the files an issue has claimed, commits and their IDs, who did or wrote something, files and pictures that are attached or in linked folders, ideas that belong to no project, and the owner's rules with what was suggested for them. The owner's notes are only in it for full access, which reads them with `project`.

**Where it finds nothing though it is there.** English words that change more than their ending, such as lost for lose. Arabic and Hebrew words with an article or another small word joined to them, and the later parts of compound words in Korean and German. A large number with and without its commas. For those `says` tells the agent to try other words, or only the start of one.

**Rejected.** Steps instead of a score, all words in the title before all in one text and so on: one word that wasn't on the right issue sent it from the first place to the 300th, behind long logs that had all of them. An index or the compared texts in memory: it would have to follow every write, every share and every move, and a mistake there would show somebody what isn't theirs. Half a second doesn't ask for that. SQLite's own full-text index: a second place where all texts are stored, which can't tell who may read one. Meaning instead of words: it needs a model, and Hub works offline. All projects at once for full access: titles of one project would stand among those of another, and an agent files in one.

**The owner's search** (B230, PH-107) uses the same code for what is written, below the names, titles and commands that it finds as before. It looks through several projects at once, leaves out what was turned down, and has the small steps of agents only while those show. It runs beside Hub's window in steps of a few milliseconds and stops when the owner types on. What was read of a project stays in memory for a minute after the last search, for that project's revision alone. The window asks over `portfolio:find`, which no agent has.

**Migration.** None. Tools level 33. A connector from before doesn't have the tool and works as it did. Roll back with the build before.
