# 0084 · Agents can search a project

Accepted for B162, with A04 and W12. Goes on from ADR 0083, which had left a search in plain words out.

**Problem.** An agent that wanted to know whether something was reported or decided before had to read the whole list, and then guess from the titles which issues to open. What was written on an issue it found only by opening each. So the same bug was filed twice, and settled questions were asked again.

**Decision, for what it finds.**

- **`search` takes a few words and gives back what has them,** in one project: issues, requirements, questions to the owner with what they decided, discussions, and what was written on an issue, which is notes, hand-ins, checks, answers and messages. Finished, merged and dropped work is there too.
- **One result for each thing, with one line.** Ten messages on an issue that all have the words are one issue. Its row has the key, the title, the kind, the stage, the date, and the line that says most, cut around the words, with the number or link that opens the whole text.
- **The best first:** a key that was typed, then all the words in the title, then all in one text, then all of them spread over its texts, then some. Among those with some, rare words count for more than common ones. Of two that are equal, the newer one.
- **Words count by how they begin,** in any case, with or without accents, in any language, and never as a pattern. Where a language has no spaces, any part counts. An English ending such as -s, -ed or -ing mostly doesn't matter, so "crashes" finds a crash. Small English words are left out unless there is nothing else.
- **Where nothing has all the words it shows what has some, and says so.** An agent describes a bug in its own words, so asking for all of them would often find nothing, and it would file the bug again.
- **A reply has 5,000 characters at most,** counted as they are sent. It gives `count` and `next`. What Hub adds to any reply, such as the owner's rules in the first of a session, comes on top.

**Decision, for who finds what.**

- **A search goes through what the same grant can read with the other tools, and nothing else.** packages/core/grantReads.ts says in one place what that is, and `inspect`, `requests`, `requirements` and `feed` ask it too. Discussions come from the one function that every other tool uses for them. A test compares both ways, for seven kinds of access: every text the other tools give is found, and none that they don't.
- **A grant that can only read finds titles, holds and discussions,** and hears that nothing else was looked at. It hears that every time, so it says nothing about a single text.
- **"Nothing found" has the same words whether something is hidden or not.**
- **Every reply with results says that people and agents wrote them.** Hidden and control characters are taken out, and every text is one line.

**No index.** Hub goes through the texts at each search. Measured with 2,000 issues, 50,000 entries, 300 discussions and 27 MB of text, from the store to the reply: 0.25 to 0.3 seconds, also right after a write, and half a second for the longest question there can be.

**What it costs to read.** The tool, its parameters and the sentences in the guide are 976 characters. The guide and the tools come to 53,536, under the 54,669 of ADR 0083.

**Not in it.** A title or description from before an edit, the project's own page, the owner's rules and what was suggested for them, ideas that belong to no project, pictures, and files in linked folders. `inspect` and `requirements` don't show the first either. The owner's notes are only in it for full access, which reads them with `project`.

**Rejected.** An index in memory: it would have to follow every write, every share and every move, and a mistake there would show somebody what isn't theirs. A quarter of a second doesn't ask for that. SQLite's own full-text index: a second place where all texts are stored, which can't tell who may read one. Meaning instead of words: it needs a model, and Hub works offline. All projects at once for full access: titles of one project would stand among those of another, and an agent files in one. The owner's own search in the same code: that one narrows a list while they type and matches any part of a word, and changing what they find is no part of this.

**Migration.** None. Tools level 33. A connector from before doesn't have the tool and works as it did. Roll back with the build before.
