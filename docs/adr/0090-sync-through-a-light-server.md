# 0090 · Chosen projects sync through a light server

Accepted for B100 (PH-17), with S01, S04 to S09, A05, A06, W32 and W33. **Decided, and mostly not built:** the server itself is there ([ADR 0094](0094-the-light-server.md)), and so are joining ([ADR 0095](0095-how-a-computer-joins.md)) and keys ([ADR 0096](0096-keys-for-agents-in-the-cloud.md)). But it runs nowhere, and the app hides both. The rules are in [SECURITY](../../SECURITY.md#hosted-sync), and the reasons in more detail in [the plan](../b100-plan-2026-12-22.md).

**Problem.** An agent that runs in the cloud can't reach Hub, which takes connections only from programs on the same computer. Whoever has two computers has two Hubs that know nothing of each other. And a computer holds far more than Hub does, so whatever solves this may not open a way into one.

**What the owner decided.**

| When | Question | Answer |
|---|---|---|
| 22 December 2026 | Is there a separate local mode? | Only if that adds no complexity. So there is one app, and each project is synced or not |
| 22 December 2026 | Which projects go to the cloud? | Each one is optional, with a switch |
| 22 December 2026 | May an agent in the cloud coordinate? | Yes |
| 22 December 2026 | Can they work offline? | Yes, after a warning, or by moving the project to the computer. An agent can settle conflicts |
| 24 December 2026 | How much does the server do? | As little as agents in the cloud need while every computer is off |
| 24 December 2026 | Who has the last word on a synced project? | The server. Each computer keeps a full copy |
| 24 December 2026 | Which host? | Cloudflare's free plan, if B101 shows that it works there. Otherwise Render, their choice of 22 December |
| 26 December 2026 | Is Hub on a phone in the first version? | No, as the plan recommends. It comes later (B111) |
| 26 December 2026 | A ready-made sync tool, or a small server of our own? | Our own, after the comparison below |
| 26 December 2026 | Do the lists and defaults from Settings go to the server? | Yes, along with the projects that sync |
| 26 December 2026 | What happens to whole paths that agents type into `build` or `resources`? | Hub keeps them back, and says so where they'd show |
| 26 December 2026 | Does the ID of an agent's access go to the server? | No. A random UUID goes in its place, and only the computer that made it knows which access it stands for |
| 26 December 2026 | What if a synced project is removed from Hub? | Hub asks to move it to the computer first |
| 26 December 2026 | Where is the switch for sync? | At the top of the project's main page, beside the button for who approves finished work |
| 26 December 2026 | How does an agent's key get to where it's used? | For each app, Hub shows where the key goes, how to check that it works and how to replace it |
| 26 December 2026 | Can work be kept away from agents in the cloud? | Yes. It can be marked as only for the owner's computer, and the coordinator usually sets that mark |

**Decision.**

- **The app stays, and a small server joins it.** For each synced project, `apps/server` keeps the current state ready, applies Hub's rules to every change, and stores the history and passes it on. That is what an agent in the cloud needs to claim, hand in and check work while every computer is off. It never loads the whole text of a history.
- **The same rules run on both sides.** The server uses packages/core and packages/contracts, with a small storage part for its host. Two sets of rules would drift apart. For that, each project's current state has to be saved beside its history (B160).
- **The server has the last word on a synced project.** A change counts once the server has taken it. If a computer had the last word, work that was done in the cloud while it was off could be overturned when it came back.
- **A project that isn't synced never notices.** It works offline and without an account, as every project does today (S01).
- **Every connection starts at a computer or an agent.** The server can't ask a computer for anything. It sends history, and a computer checks that as it would check anything from a stranger. Folder locations and launches never leave, and since [ADR 0092](0092-what-belongs-to-the-computer.md) they aren't in a project's history.
- **Agents in the cloud get keys.** Each key is for chosen projects, has one of three levels and ends by a date. None carries the owner's rights. Agents on a computer go on using Hub there and need no key.
- **Every computer the owner chose has a full copy,** history included, and its ordinary backups hold it. So a lost server loses nothing that had reached a computer, and a new host gets everything from one of them.
- **Cloudflare first, and Render as the way back.** Cloudflare's free plan costs nothing, and there is no operating system to look after. Only the storage part and the entry point may use what one host offers, and the build checks that. So the same server can run on Render with Node's SQLite, for $7.25 a month in December 2026. If the way in for agents fails in B101, and not only Cloudflare, the work stops and the owner decides again.
- **Working offline comes last** (B110), since it is the hardest part. Until then a synced project can only be read while the computer is offline, and whoever wants to work on it there moves it to the computer first.

**Settled here, because the plan left it open.**

- **The rules for agents only go up.** ADR 0064 and 0080 say that they go to the server, since agents there need them. Nothing from the server is ever a rule on a computer. It is the one text that agents are told to follow, so a server that was taken over could otherwise steer every agent on every computer.
- **A discussion stays on the computer while it is shared with a project that isn't synced** (ADR 0060). It names that project and has its agents' words in it. Discussions don't count in a project's revision, so no number is missing without it.
- **Covers and pictures the owner kept go along.** A backup refuses a catalog that names a picture it doesn't have (ADR 0003), so a copy without them couldn't be backed up.
- **The server's clock counts** for claims and work sessions on a synced project. Two computers can disagree about the time.
- **Pause all agents reaches the cloud too.** The owner means all of them. When Hub can't reach the server, it says so.
- **The owner's lists and defaults go along** (B106). Statuses, stages and types have IDs that belong to one catalog (ADR 0018), and the default level with its coordinator and the limit on returns (ADR 0065) aren't in a project either. The server's rules need all of them. They go up with the first project that syncs. Only the owner changes them, on a computer, and no agent in the cloud can. When a second computer has others, Hub shows what differs and the owner chooses before anything changes.
- **Whole paths stay on the computer** (B106). `build` of a review often holds one, `candidate` of a review or a retest can, and an agent can give one in the `resources` of a claim. Hub leaves out what looks like a whole path when it sends one of these, and says so where it shows.
- **The ID of an agent's session goes along,** in each entry it wrote and in its claims. It opens nothing. Without it the server couldn't tell two sessions apart, or see that one with a key and an access is the same agent.
- **A UUID stands for an agent's access** (B106). A claim has the ID of the access, and so has what waits for an answer. It opens nothing, but the server doesn't need it. The computer makes a random UUID for each access and keeps which belongs to which.
- **A computer signs what is written on it, and the others check that** (B106). Only the server says who handed out a piece of work. One that was taken over could write that the owner did, and an agent on a computer would then do it. So each computer signs what the owner or an agent there writes, with the key it joined with (ADR 0095). What has no signature that fits counts as handed out from the cloud, whoever the server says it was, and no agent on a computer takes it until the owner allows that. The owner asked for this on 27 December 2026. It works like this:
  - *What is signed* is the request exactly as the computer sends it, with the project, who wrote it, the version it was written on, its number and the hash of the last entry that computer knew. The server keeps those bytes with the entry. Another computer checks the signature, applies the request to its copy of the project, and compares that with the entry the server sent. If they differ, it counts as from the cloud.
  - *Which writes:* everything that decides what an agent on a computer does. That is work that was handed out or taken back, the owner's messages and answers, a review that was passed, triage, requirements, rules, holds, Pause all agents and the review settings.
  - *The words of the work belong to it.* Whoever hands out work signs a hash of what an agent reads as its task: the title, the description, the work it is in, its steps and requirements, and the comments so far. When one of those is changed later without a signature, the work counts as from the cloud again.
  - *Numbers* go up by one for each project and each computer. A gap means that something is missing, and no agent there acts on that project until it has come. The end can't show a gap, so each computer also signs its last number and the time now and then, and Hub shows since when it has heard nothing from another one.
  - *A new computer* knows no numbers yet, and could be given an old state. So the one that lets it in signs the last number of each computer and the hash of each project's history. What a project had before it was synced has no signatures, so the computer that sends it the first time signs the hash of all of it.
  - *Removing a computer* names the last number of it that counts. Without that, whoever has its key could go on signing with an earlier date.
  - *Undo* names the hash of what it takes back, since the number of an entry is the server's word.
- **Whose signature counts isn't the server's word either** (B106). When one computer lets another in, it signs the other one's key, and it signs that a computer was removed. So each computer follows who let whom in, beginning with itself. How the new one gets to know the first, for example by the owner comparing that one's code as well, is for B106 to settle. What remains: a server can hold back or delay what was signed, and it can write anything in the name of an agent in the cloud.
- **A synced project moves to the computer before it's removed from Hub** (B106, ADR 0072), so that nothing stays on the server unnoticed.
- **Work can be only for the owner's computer** (B191, [ADR 0097](0097-work-only-for-the-owners-computer.md)). Some of it needs what the cloud doesn't have, such as a Mac, a device or a folder. Agents in the cloud aren't offered such work and can't claim it, and they're told why. Agents on a computer notice no difference. The coordinator usually sets the mark, and the owner can too.
- **What an agent in the cloud put in the backlog counts as handed out,** like what it assigned. Otherwise the runner (ADR 0065) would find it in `next`, and the owner's yes for that computer would mean little.
- **Offline, the owner can write on an issue, and answers wait.** The plan allows comments and holds back discussions. Since ADR 0079 the owner's comment is a message on the issue, so that is allowed, and topics in Messages wait. Answers to questions, checks and plans aren't in the plan's list. They wait, and so does moving work to Done, because Hub approves and closes nothing while it can't look for an open question (W26).
- **A computer's letter is never R,** since `PH-R1` is the key of a requirement.

**Turned down.**

- *A server that runs all of Hub,* as first planned on 22 December. It loads whole histories, for which Cloudflare's free plan doesn't have the memory, and it does more than agents need.
- *A way from the cloud into a computer.* It would only work while that computer is on, and it opens what has to stay closed.
- *A key that only the owner has, to lock what is synced.* Agents in the cloud have to read it.
- *A web page to sign in to.* It was the largest target in the first draft of the plan. Hub on a phone would need one, with a passkey, and that is why it waits.
- *Vercel and DigitalOcean App Platform,* since neither keeps a SQLite file. The plan compares the seven others.
- *A ready-made sync tool,* as their pages described them on 26 December 2026. Copying is the easy part here: a project's history only grows and every entry has a number, so a computer asks for what comes after the last one it has. The server takes one change at a time, so nothing has to be merged. What is hard stays ours with any tool: who may do what, keys, what stays on a computer, and working offline.
  - [Turso Sync](https://docs.turso.tech/sync) copies a SQLite database both ways, and the last to send wins. Two agents could then hold the same item.
  - [PowerSync](https://docs.powersync.com/architecture/client-architecture) needs a database such as Postgres beside it, and sends every change through a server that the app's maker writes. That server would be this one.
  - [Electric](https://electric.ax/docs/intro) needs Postgres and covers reading only.
  - [LiveStore](https://docs.livestore.dev/misc/state-of-the-project) is closest to this design. It is in beta, has desktop apps and shorter histories still ahead of it, and nothing read there says whether its server can apply an app's rules. Two of its ideas are taken over: only the server decides the order, and a computer has to catch up before it can send.
- *More than one owner,* joining two copies of a project that were never synced, notifications on a phone, paid AI from the server and a second server in reserve. None of these is needed for what the owner asked.

**What changes in earlier records once it is built.** ADR 0003 and 0032 hold as they are.

- **ADR 0009:** agents in the cloud reach the server over HTTPS. The way in for agents on a computer stays local, and no computer listens for others.
- **ADR 0029:** an item made offline has a temporary key, such as `PH-M1`, and gets its number when the server takes it. The temporary key stays an alias.
- **ADR 0033:** on a computer, `queue` leaves out work that was handed out from the cloud until the owner allows it.
- **ADR 0043:** in the cloud a claim has to name its session, and no session checks work that was done with the same key (built with B105).

**Left open,** for the row that needs each. [The trial of B101](../b101-trial-2026-12-26.md) says what it found out about the connector and Cloudflare. Both work, and a project of 50,000 entries fits.

- **Names on several computers** (B106). The owner chooses a coordinator by the name of its access (ADR 0068), and two computers can each have the same one. For keys that is settled in [ADR 0096](0096-keys-for-agents-in-the-cloud.md), and so are waiting for news and calls that were cut off.
- **Going back on Render** (B107). Going back to any of the last 30 days is Cloudflare's. If the host is Render, the server needs backups of another kind.

**Migration.** None: this record came with documents only, no schema change, and the tools for agents stay as they are. **Roll back** by reverting the commit.
