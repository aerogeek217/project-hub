# 0094 · How the light server keeps a project

Accepted for B102 (PH-19), with S05 and S09. Builds the first part of [ADR 0090](0090-sync-through-a-light-server.md), after [the trial of B101](../b101-trial-2026-12-26.md). **It is built and runs nowhere.** No computer and no agent can come in yet: computers join with B103, keys are made with B105, and B107 puts it on a host.

**Problem.** The server has to decide about each change by Hub's rules, as the app does, on a host that gives it 128 MB of memory, counts each row it reads or writes, and may stop it at any moment. The trial showed that it's possible. It didn't have all the rules, and nothing said that both sides would go on deciding the same.

**Decision.**

- **One rule for a write, in one file.** What the catalog did around the rules, such as checking an undo and the owner's lists, moved to `packages/core/writes.ts`. The app and the server both call it, so neither can drift from the other. The app does the same as before.
- **`apps/server` has a file for each part.** `log.ts` keeps a history, `project.ts` one project, `access.ts` the keys and computers, `limits.ts` the limits and `serve.ts` the addresses. `cloudflare.ts` and `node.ts` are the two hosts, each with its storage part and its way in. The build refuses a host's module, or what only one host offers without a module, in any other file. That finds what somebody uses without thinking of the other host, not what somebody hides.
- **Two tables for each project.** `history` has every entry as the text it came with, 64 or fewer in a row, packed. `state` has the short lines of [ADR 0091](0091-saved-state-of-a-project.md), 256 or fewer in a row, with a hash. The rules go by the lines. When those aren't as written, they are made again from the history, and a line is never added to a row whose hash doesn't fit.
- **A chain of hashes over the history.** Each entry's hash includes the one before. A computer and the server that have the same number and the same chain have the same history, so one short comparison is enough. Each part of a history is checked when it's given out or added to, and one that doesn't fit is never used. The rows beside it have a hash each as well: how far the project is, the owner's settings, its former short names and what became of each request. One that isn't as written, or is gone, is said, and nobody takes the project for an empty or an unfinished one.
- **Every entry stays in memory as a line, and only old notes stay on disk.** Of all but the newest 1,000 entries, the start of the note is read when a rule asks. See the numbers below.
- **A change is one step of the storage:** the entries, the lines, the request it came with and the new number, or nothing of it. An undo that also has to end a wait is one step too. After a failure of the storage the project is read again before anything else, and the caller hears of a failure, not of a refusal.
- **A request counts once.** The same one sent again gets the answer of the first. The end of a first copy can be sent again too, also when somebody wrote since. When the host lets go of a project in the middle, the server itself asks once more, since the trial saw that only the answer was lost.
- **A first copy comes in parts,** in order, and can go on after a break. Each entry is checked as the app checks its own, and one that says where something is on a computer, or that has a field nobody knows, is refused by its number. Until the count and the chain fit, and each stored row is read once more, nobody can see the project. A part that can't be taken leaves what was there. The copy also names the short names the project had before, so old numbers of issues are still found.
- **The older side says no** (open in ADR 0090). `packages/contracts/format.ts` has the number of the newest kind of entry, which is the catalog's format. A computer that is older than what a project holds can't read it, and one that is newer can't send, and each is told which side to update.
- **One server at a time.** Each keeps in memory what it read of a project. Cloudflare gives a project to one at a time by itself, and on Node the files are locked for the first one. A write that finds something newer than what it was decided on is never saved.
- **An agent's identity is its key and its session.** A write without a session is refused. No level gives full access, so nothing that needs it can be done from the cloud before B105 says how.
- **The limits,** all in `limits.ts`: 256 kB for a call, 4 MB packed and 12 MB unpacked for a part of a copy, 1 MB for an entry, 40 levels of nesting, which is far more than Hub sends and far less than the some 2,000 that Cloudflare can pass on, and 120 calls a minute and 20,000 a day for a key. Each call is counted in the store, because Cloudflare forgets what is only in memory after a few quiet seconds. That costs one written row for each call.

**What it takes.** A made-up project of 50,000 entries, 258 MB as text, in Cloudflare's local runtime on Linux with a memory limit of 128 MB:

| | |
|---|---|
| Memory that can't be cleaned up, with the project in use | 42 MB |
| First copy | about 10 s in 25 parts |
| First answer after the server let go of it | about 0.5 s |
| `claim`, `progress` | 0.1 to 0.2 s |
| `search` | 1.3 s |

**How we know that both sides decide the same.**

- Every test whose files lead to the catalog runs a second time with each project read from the server's store, once with each storage part: 158 files, a few of which never open a project. A new test joins by itself. The few about what only a computer's catalog has are left out by name, in `vitest.config.ts`. In this run a write is still decided on the catalog's project, and what it gives is stored on the server and read from there for everything after.
- Random work of the owner and two agents is done once on a computer and once on the server, with repeated requests and the server starting anew in between. Both have the same history after every step, to the letter. This is where the server itself decides about each write.
- The storage part for Cloudflare is tested over a stand-in that has the limits of the real one.
- One test runs the whole server in Cloudflare's own local runtime, `workerd`, kills it in the middle of a copy and of an agent's work, and goes on. It needs no account and reaches nothing outside. Cloudflare itself was never asked.

**Turned down.**

- *Leaving old reports out of the list,* as the trial did and B102 planned. It would save another 10 MB of 42. In return, every rule that counts entries or looks one up by its position has to know that some are missing. That is 39 places today, and the trial's first version was wrong in 740 of 800 cases. If a project ever needs it, it can still be done, since the store is the same.
- *A search index in SQLite.* The search reads the lines and the notes as on a computer, and 1.3 s at 50,000 entries is fine for how rarely it's asked.
- *Running on `packages/sqlite` at a host with a disk,* as ADR 0090 had it. Its tables hold what belongs to one computer. With the server's own tables, both hosts store the same and one can take over from the other.
- *Types and deployment tools from Cloudflare's packages.* The few types used are written down in `workers.d.ts`. `workerd` is the only package that came with this, for the test above. It's a tool for development, the app never contains it, and pnpm isn't allowed to run its install script.

**Left for later rows.** Computers that join and sign what they send (B103). Until then what a computer sends is read before anybody asks who it is, which harms nobody as long as none can join. With B103 the signature comes first. Messages, what an agent has dealt with, coordinators and full use of levels (B105). News for computers, covers and pictures, and the app's side of all this (B106). Putting it on a host, counting its use and saying when the day's limit is reached (B107).

**Migration.** None in the app: no schema change, and the tools for agents stay as they are. Nothing in the app calls the server. **Roll back** by reverting the commit.
