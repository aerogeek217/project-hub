# 0094 · How the light server keeps a project

Accepted for B102 (PH-19), with S05 and S09. Builds the first part of [ADR 0090](0090-sync-through-a-light-server.md), after [the trial of B101](../b101-trial-2026-12-26.md). **It is built and runs nowhere.** Computers join as [ADR 0095](0095-how-a-computer-joins.md) says (B103), and agents get keys as [ADR 0096](0096-keys-for-agents-in-the-cloud.md) says (B105). B107 puts it on a host.

**Problem.** The server has to decide about each change by Hub's rules, as the app does, on a host that gives it 128 MB of memory, counts each row it reads or writes, and may stop it at any moment. The trial showed that it's possible. It didn't have all the rules, and nothing said that both sides would go on deciding the same.

**Decision.**

- **One rule for a write, in one file.** What the catalog did around the rules, such as checking an undo and the owner's lists, moved to `packages/core/writes.ts`. The app and the server both call it, so neither can drift from the other. The app does the same as before.
- **`apps/server` has a file for each part.** `log.ts` keeps a history, `project.ts` one project, `talk.ts` its messages, `calls.ts` and `mcp.ts` what an agent calls, `access.ts` with `keys.ts` and `computers.ts` who may come in, `limits.ts` the limits, `days.ts` what keys used of a day, `meter.ts` what one call takes of a project, `weigh.ts` what it takes of the memory, `turns.ts` who waits for whom, and `serve.ts` the addresses. `cloudflare.ts` and `node.ts` are the two hosts, each with its storage part and its way in. The build refuses a host's module, or what only one host offers without a module, in any other file. That finds what somebody uses without thinking of the other host, not what somebody hides.
- **Two tables for each project.** `history` has every entry as the text it came with, 64 or fewer in a row, packed. `state` has the short lines of [ADR 0091](0091-saved-state-of-a-project.md), 256 or fewer in a row, with a hash. The rules go by the lines. When those aren't as written, they are made again from the history, and a line is never added to a row whose hash doesn't fit.
- **Messages are packed the same way.** `messages` has what was said and `readers` what each reader was given, follows and dealt with, up to 256 lines in a row, with a hash (`pack.ts`). They're read once, and are in memory after that. What a call does with readers is written in one row as it ends. Lines about sessions that were last given something 30 days ago are left out, once they're most of what is there.
- **A chain of hashes over the history.** Each entry's hash includes the one before. A computer and the server that have the same number and the same chain have the same history, so one short comparison is enough. Each part of a history is checked when it's given out or added to, and one that doesn't fit is never used. The rows beside it have a hash each as well: how far the project is, the owner's settings, its former short names and what became of each request. One that isn't as written, or is gone, is said, and nobody takes the project for an empty or an unfinished one.
- **Every entry stays in memory as a line, and only old notes stay on disk.** Of all but the newest 1,000 entries, the start of the note is read when a rule asks. New entries keep all of their note until there are 1,000 of them, and then their notes are cut in the same way, without reading anything. See the numbers below.
- **A change is one step of the storage:** the entries, the lines, the request it came with and the new number, or nothing of it. An undo that also has to end a wait is one step too. After a failure of the storage the project is read again before anything else, and the caller hears of a failure, not of a refusal.
- **A request counts once.** The same one sent again gets the answer of the first. The end of a first copy can be sent again too, also when somebody wrote since. When the host lets go of a project in the middle, the server itself asks once more, since the trial saw that only the answer was lost.
- **A first copy comes in parts,** in order, and can go on after a break. Each entry is checked as the app checks its own, and one that says where something is on a computer, or that has a field nobody knows, is refused by its number. Until the count and the chain fit, and each stored row is read once more, nobody can see the project. A part that can't be taken leaves what was there. The copy also names the short names the project had before, so old numbers of issues are still found.
- **A copy in place of another one comes beside it,** in tables of its own in the same storage, since a Durable Object can rename a table and can't hand it to another object. Everybody goes on with the one that is there. At the end the new tables take the place of the old ones in one step, if nobody wrote to the old one since the computer saw it. Each of the two can have as much as a first copy, and what comes isn't counted for the one that is there. So both together take up to 190 MB for as long as that goes on. In memory is only the one that was asked for last. One whose next part doesn't come for a day is dropped when the list is next compared with the projects. The number of a copy can be up to 10,000 higher than that of the one before, so that a computer can go on after the server was put back to an earlier state.
- **The older side says no** (open in ADR 0090). `packages/contracts/format.ts` has the number of the newest kind of entry, which is the catalog's format. A computer that is older than what a project holds can't read it, and one that is newer can't send, and each is told which side to update.
- **What is deleted is gone.** Tables that are dropped leave their text in the file. So a project that leaves the server, or a first copy that can't be finished, empties its whole storage. Of a copy beside a complete one only its tables go. Emptying it is `deleteAll` on Cloudflare, and on Node the file is deleted with the two that belong to it. Node also writes over whatever is deleted within a file. After that it goes from every key and then from the list of projects. If the server stops in between, that is finished when the computer asks once more, or when the list is next compared with the projects. That list keeps which copy of a project left, so another one that comes later is listed again, also when that failed the first time.
- **One server at a time.** Each keeps in memory what it read of a project. Cloudflare gives a project to one at a time by itself, and on Node the files are locked for the first one. A write that finds something newer than what it was decided on is never saved.
- **An agent's identity is its key and its session.** A write without a session is refused. What each level may do is in ADR 0096.
- **The limits of one call,** all in `limits.ts`: 256 kB for a call, 20,000 characters of it outside its texts, since thousands of empty objects take twenty times more of the memory than of the line, 4 MB packed and 12 MB unpacked for a part of a copy, 1 MB for an entry, 40 levels of nesting, which is far more than Hub sends and far less than the some 2,000 that Cloudflare can pass on, 2 million letters for a whole project in one answer, and 120 calls a minute for a key. Of one key 8 calls are under way at a time, and 32 of all together, at the way in and in front of each project. The others are told to wait before anything of theirs is read, and the rest of a call has 20 seconds to arrive. The size of an answer is measured on each entry as it would be sent, and stops there. A coordinator whose project is longer than that is told to ask for a part of it. Cloudflare passes on 32 MB, a letter can take two bytes, and the answer is in memory several times on its way.
- **Agents wait for each other, and the owner's computers don't wait for all of them.** A project does one thing at a time, and a search in a long one takes a second or more. So a key can search 10 times a minute in a project, and all keys together 20 times. Calls that agents send at once run one after another. After a search the next one waits 20 ms, in which a computer's request gets its turn. The owner then waits for the search that runs, which takes 1 to 1.5 s at 50,000 entries and up to 3 s in a project that is full, and not for those behind it. With eight searches at once on 50,000 entries that was 1.2 s in place of 9 to 10. One test measures this, in the local runtime. In a minute, searches with keys can still take 20 to 60 s of a long project's time, so an owner who sends something again and again waits for one each time.
- **A key pays for a call before it runs.** The price is in requests, rows read, rows written and bytes. A call that looks pays 2 requests, 80 rows read and 1 written. One that writes pays 3 requests and 16 written, and 20 kB. A call that needs more, such as the first one after the host let go of a long project, stops before its first write, says what it needs, and runs again once that is paid. One that asks several projects pays for all of them first, and `me` without fields asks only one. A key with several projects can name an item by its key alone. The server then asks the project that had that short name last, and only if that isn't it, the others in groups of eight, each paid for before it's asked. Such a call mostly costs 4 requests, however many projects the key has. Where a name was last is only a hint in memory, and only projects of that key are ever asked. One that can't be read is passed over. So neither calls side by side nor a call sent again get past a limit. What a call didn't use isn't given back. A write that was stored is never called refused: when the first try fails and the second can't be paid for, or the key has ended by then, the agent hears that nobody knows, and that it can send the same request again.
- **Keys get half of the day.** Cloudflare's free plan gives an account 100,000 requests, 5,000,000 rows read and 100,000 rows written a day. All keys together can use half of each, and one key a quarter of that half. So whatever the server does for keys leaves the other half for the owner's computers, and one key alone can't use up what the others have. Calls that it refuses are another matter, see Known limits. Computers have no limit and are never refused because of keys. A key's day is 6,250 looks or 781 writes. An agent that is over hears whether that's its share or that of all keys, and that it can go on after midnight UTC. What was used is one row in the store for access, because Cloudflare forgets what is only in memory after a few quiet seconds, and that row costs one written row for each count. A key that replaces another, or has the name of one, goes on with what that one used, and doesn't say that it was used itself. A stored day that is more than one day ahead comes from a clock that was wrong, and counts as over. The keys in force are read once each time the host starts the store, at two rows for each key, and stay in memory until one is made or ended. With 100 keys the first call after a quiet moment reads 200 rows more, and the others none.
- **A project has a cap for its storage and one for the memory,** and whichever is reached first counts:

  | | Storage | Memory, as estimated |
  |---|---|---|
  | A first copy | 80 MB | 80 MB |
  | Writes with keys | 85 MB | 84 MB |
  | Writes by the owner's computers | 110 MB | 92 MB |

  Cloudflare ends the program at 128 MB of memory without a word, and a project that needs more can't be read by anybody, the owner included. So in most projects the memory decides. The estimate adds up the lines, the messages, what each reader was given, 650 bytes for each issue on top of its lines, and each note as a whole, since a search holds them all at once. A second check of 27 December filled a project with 38,000 short issues, and the program ended at an estimated 92 MB, because nothing was counted for an issue by itself. Now 29,000 of them fit. One letter outside Latin-1, such as an arrow, makes a whole text take two bytes a letter, and that counts too. It's kept up to date with each write, so nobody has to read the project for it. For ordinary notes it's above what the program really holds, and for long messages up to 15% below. The room between the caps is there for that and for what a call throws away. A computer can add about 270 of the longest comments after keys have stopped, or some thousand ordinary ones.

  What the sessions of one key were given to read takes at most 1 MB of that, which is some 70 sessions with 50 messages each. Past it the oldest is forgotten, and a session that comes back after that hears of its messages once more. Otherwise a key that can only read could fill a project by reading with one new session after another.

  One key can add 20 MB of text a day, and all keys together 80. Whoever is over is told so before anything is written, and can still read. A write that counted before is still recognised when it's sent again. A copy that is too large is refused at the part that passes the cap, and what came before it is removed.
- **Several projects can be in one program,** since a host does that, and they share its memory. Together they stay under 92 MB. The one that nobody asked for the longest is let go first, and is read again when somebody asks. `forgetProject` in `packages/core/tiers.ts` lets go of what the rules keep for it by its ID. The app never calls that.

**What it takes.** A made-up project of 50,000 entries, 258 MB as text, in Cloudflare's local runtime on Linux with a memory limit of 128 MB:

| | |
|---|---|
| Memory that can't be cleaned up, with the project in use | 41 MB, estimated as 60 |
| Storage | 53 MB |
| First copy | about 10 s in 25 parts |
| First answer after the server let go of it | about 0.5 s |
| `claim`, `progress` | 0.1 to 0.2 s |
| `search` | 1.1 to 1.5 s |

And of the day, as that program counts it, with 400 messages in the project. A row in an index counts too:

| | Requests | Rows read | Rows written | Paid (requests, read, written) |
|---|---|---|---|---|
| First `queue` after a quiet moment, which hands over messages | 6 | 251 | 4 | 6, 662, 9 |
| First `list` after a quiet moment | 4 | 233 | 2 | 4, 377, 2 |
| `list`, `next` | 2 | 12 | 1 | 2, 85, 1 |
| `me` with a model | 4 | 17 | 3 | 4, 168, 8 |
| `feed` with news | 4 | 24 | 3 | 4, 168, 8 |
| `claim` | 3 | 31 | 7 | 3, 88, 16 |
| `progress` | 3 | 30 | 7 | 3, 88, 16 |
| `search` | 4 | 806 | 2 | 4, 937, 2 |
| First copy, by a computer | 79 | 2,015 | 1,090 | nothing |

A project of 6,000 entries takes the same, except for the first answer and the search. `tests/server/measured.test.ts` has upper limits for all of this but the copy, and fails when a call takes more than it paid.

At the caps, in the same program, with both projects in it (`tests/server/full.test.ts`):

| | Storage | Estimated | Memory held |
|---|---|---|---|
| 66,000 entries on 3,600 issues and some long messages, where keys stop | 74 MB | 84 MB | 50 MB |
| The same, where the owner's computers stop | 79 MB | 92 MB | 65 MB |
| 29,000 entries, each an issue of its own, and some long messages, where keys stop | 57 MB | 84 MB | 68 MB |
| The same, where the owner's computers stop | 61 MB | 92 MB | 83 MB |
| 1,000 entries and some 4,800 messages of 8,000 letters with an arrow, where keys stop | 85 MB | 84 MB | 98 MB |
| The same, where the owner's computers stop | 89 MB | 92 MB | 99 MB |

At each of these every tool that reads still answers, also four searches at once and also after a new start, and the owner can still read. The project with 66,000 entries takes the longest: 0.5 s for a list after a new start, and 1.6 s for a search. The last of four searches at once has its answer after 7 s.

**How we know that both sides decide the same.**

- Every test whose files lead to the catalog runs a second time with each project read from the server's store, once with each storage part: 158 files, a few of which never open a project. A new test joins by itself. The few about what only a computer's catalog has are left out by name, in `vitest.config.ts`. In this run a write is still decided on the catalog's project, and what it gives is stored on the server and read from there for everything after.
- Random work of the owner and two agents is done once on a computer and once on the server, with repeated requests and the server starting anew in between. Both have the same history after every step, to the letter. This is where the server itself decides about each write.
- The storage part for Cloudflare is tested over a stand-in that has the limits of the real one. It and the part for Node count rows by the plan that SQLite makes for a statement (`counter.ts`), and a test compares that with `workerd`: for each tool they count as much or more. Every call of an agent in these tests has to pay for what it takes. Another test asks SQLite about every statement that ran, and none looks through a table that grows with the project.
- One test runs the whole server in Cloudflare's own local runtime, `workerd`, kills it in the middle of a copy and of an agent's work, and goes on. It needs no account and reaches nothing outside. Cloudflare itself was never asked.

**Turned down.**

- *Keeping old messages on disk,* as old notes are. The rules look at every message to say who waits for whom, so nearly each call would read all of them again. A lower cap was simpler.
- *A search that reads the notes in parts.* It would hold less at once, but it's a change to the rules that the app shares, and the app has no need of it.
- *Leaving old reports out of the list,* as the trial did and B102 planned. It would save another 10 MB of 42. In return, every rule that counts entries or looks one up by its position has to know that some are missing. That is 39 places today, and the trial's first version was wrong in 740 of 800 cases. If a project ever needs it, it can still be done, since the store is the same.
- *A search index in SQLite.* The search reads the lines and the notes as on a computer, and 1.5 s at 50,000 entries is fine for how rarely it's asked.
- *Only an index on the messages,* in place of packing them. The rules ask for everything a reader was given, so the first answer after a quiet moment would still read a row for each message ever handed over, and each message handed over would write three rows.
- *Giving back what a call didn't use.* A write pays for 16 rows and takes about 7, so a key gets about half of the writes that its share would allow. Giving the rest back is another written row for each call, and a call that is cut off would never do it.
- *A row for the count of each key.* A call would read and write one row more, or the sum for all keys would be a scan.
- *Running on `packages/sqlite` at a host with a disk,* as ADR 0090 had it. Its tables hold what belongs to one computer. With the server's own tables, both hosts store the same and one can take over from the other.
- *Types and deployment tools from Cloudflare's packages.* The few types used are written down in `workers.d.ts`. `workerd` is the only package that came with this, for the test above. It's a tool for development, the app never contains it, and pnpm isn't allowed to run its install script.

**What B106 added here.** The way for computers is another one since then: they send finished changes that they signed, and ask what is new for all projects at once ([ADR 0098](0098-what-counts-as-the-owners.md)). Covers and pictures have a store of their own for each project.

- *The list of projects is compared with the projects every half hour,* 50 at a time, as a computer asks for news. The list and each project are in stores of their own, so one can be put back to an earlier point, or an answer between them can get lost. What a project says of itself counts. With ten projects that is some 480 requests a day of the 100,000.
- *At the host's limit everybody hears when it goes on* (`spent.ts`). Cloudflare doesn't document what it says then. So the server goes by words that would fit, and otherwise tries to write one small row and to read one. When only writing fails, twice, the day is used up. A disk that is full and a host that does neither are no such day. Nobody knows then whether a change was written, so a computer keeps it and sends it again, and an agent is told to do the same with the same request ID.

**Left for later rows.** The app's side of all this (B106). Putting it on a host, and showing the owner in Hub how much of the day is used (B107).

**Known limits.** A call that is refused is still a request at Cloudflare. Whoever knows the address, with a key or without one, can use up the 100,000 requests of a day, and the server can't prevent that from the inside. Computers then get no answer until midnight UTC, and nothing is lost. How long calls run isn't counted. 25,000 calls of a second each would be a quarter of the plan's day. How long a computer's request waits behind searches on Cloudflare itself is measured in B107. The number of projects has no limit, and 45 full ones fill the plan's 5 GB. 100,000 entries don't fit in one project. Repairing damaged lines isn't paid for by the key whose call finds them.

**Migration.** None in the app: no schema change, and the tools for agents stay as they are. A project that an earlier server kept gets its estimate when it's next read. Nothing in the app calls the server. A server from before the limits packs its messages and takes over its count of calls by itself, once. **Roll back** by reverting the commit. A server that has run with the packed messages needs a new first copy after that, because the older one looks for them in other tables.
