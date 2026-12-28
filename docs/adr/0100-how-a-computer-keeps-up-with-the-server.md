# 0100 · How a computer keeps up with the server

Accepted for B106 (PH-23), with S04 to S06 and S08. It says how Hub on a computer sends, receives, copies and moves projects that sync, and what the owner sees of it. [ADR 0098](0098-what-counts-as-the-owners.md) says whose word counts, and [ADR 0099](0099-a-change-goes-to-the-server-first.md) how a change is kept until the server has it. A computer joins a server in Settings, and before that no project can sync.

**Problem.** The network can stop at any moment, the server can say anything, and Hub can be closed in the middle of a step. In all of these a change of the owner's has to count exactly once, and nothing that the server made up may count at all.

## The decision

**1. The parts.** They are in `apps/desktop`, and none of them can be reached by an agent.

| File | What it does |
|---|---|
| calls.ts, server.ts | One signed request, its answer checked against the contracts, and a time limit. A server that can't be reached is told apart from one that may have got the request |
| syncing.ts | `through`, which every write in the app goes through, sending what waits, and taking in what is new |
| copying.ts | The first copy, a copy from the server, moving a project to a computer and back, and what the owner decides about one that stopped |
| trusting.ts | Whom this computer trusts, the marks, and the owner's lists on the server |
| sharing.ts | What goes up beside the projects: names of agents and the owner's rules |
| sync.ts | One look at the server after the other, and what follows from it |
| syncSwitch.ts | What the window shows of all this, and what the owner asks for there |

**2. Every write goes through one function.** The window, agents, folder moves, pictures, pull requests, notes from the context folder and waits that end all call `through`. Without a project that syncs it runs the write and does nothing else. What the caller may do is asked again inside it, because an agent can be paused or its access can end while its change waits for another one. When all agents are paused, or one's access ends, the waits in each project that syncs end by themselves, so one that can't be reached keeps no other from it. Hub tries that one again each minute.

**3. One change at a time in a project,** and at most one without an answer. Whoever comes next waits up to 40 seconds in all, however many are before them, and then hears that Hub is still waiting for the server. Many can write at once, and the one that has the turn often finds out what became of a change of somebody else. So each hears of their own change, by its signature, whoever sent it. *Saved* means that this very one is on the server, and *not saved* that it never will be. When nobody can say that yet, they hear just that. When there's no answer, or a second try is turned away and the first one may have got there, the same signed change is sent again by the next look, by the next write, or after a restart. Such a change holds up its own project alone: a look goes on with all others. It's given up only once it's clear that it can never count, since the server refused it or a picture in it for good, or another computer has the project to itself by now or sent it anew. A change for a server that this computer has left stays until the owner decides about that project. Whatever is sent again after that goes under the ID it had at first, so it's never there twice. That holds for a handoff note that the owner accepts once more, also after a restart, and for a bug with pictures. The pictures of such a bug stay on the disk until it's clear that it never counted.

**4. It asks, and nothing calls it.** A look asks once for the news of all projects: every 15 seconds while the owner is in Hub or an agent was heard from in the last five minutes, else every minute, and every 30 seconds while something is wrong. That includes a fault of Hub itself while it asks, which shows as one, since what others changed may be missing then. When the day of the server's free plan is used up, it waits for the next one. A write brings in what is new as well. The list of projects that comes with the news only says where to look. It can be older than what this computer did meanwhile, so before Hub stops a project because of it, or says that another computer has it, it asks the server for that project itself. The same goes for the marks of other computers, which can be about more than this look brought: Hub asks for what is missing, and only what the server then doesn't give is held back.

Whatever Hub waits for, a project can have changed by the time the answer is there. So after each wait it looks at the project once more, and what no longer fits is left alone or asked for again.

**5. What stops a project, and what the owner can do.** What is wrong with it is said, it can be read as it was, and nothing goes or comes. There are four ways on: look once more, take what the server has after a backup, go on with it on this computer alone, or send what is here in place of what the server has. The last two take the word of the owner. What the server has is taken as a whole: if any of it can't be, the project stays stopped with everything that is here. What the other computers had said of it by then is part of what the owner decided about, so it stops the project no more. If one of them still has more after that, it says so again. What is sent in place of the server's version comes beside it, and that one goes on until all of the new one is there. If the computer that sends is lost halfway, or the owner stops it, the others notice nothing. If somebody writes to the old one meanwhile, the new one doesn't count, and the owner decides once more, on what is there then. A project that stopped because a computer wasn't known goes on by itself once the owner has confirmed that computer. The same goes for one that got an issue prefix on another computer that a different project has here. Hub names that project and says where to change its prefix, and all others go on meanwhile. A prefix in use goes before one that a project only had earlier, so a change on either side is enough. And one that is on its way to the server for a project isn't free for any other. A server that leaves out an entry, or gives one that doesn't fit, stops the project too, since a list with a gap looks like a complete one.

**6. What was said of trust is in `server.trust.json`** in the profile: the lists that count, how far the others were at their last marks, and which settings this computer goes by. It has no secret. It belongs to one server and one key, so it begins anew when this computer joins again. If it is lost, this computer trusts nobody but itself until the owner enters a code.

**7. What the owner's computers share.** The lists and defaults, Pause all agents, the limit on returns of each project that syncs, and which computers get a copy of which project. A change counts here at once and goes up with the next look. When two computers changed the lists before either heard of the other, Hub compares both with the version that they had last. What only one of them changed counts, such as a new name, a color, the order, a default or a row that went. Where both changed the very same thing, the one that hears of it last counts. Of two approval levels the stricter one counts. A row that somebody still uses stays or comes back. After a backup was put back, the lists in it are older, so those that this computer went by last are taken first. A second computer that has other lists when it comes takes none of them until the owner has chosen. A limit on a project that doesn't sync, or no longer does, isn't sent, since its ID alone would say that it's there.

**8. The rules for agents come from one computer.** That is the first one that sent some, for as long as it counts and is in. Another one takes over once it's gone. Only text that the owner said yes to on that computer goes, and rules of projects that don't sync now stay. The owner's rules can differ from one computer to the next, and two that send theirs in turn would change the rules in the cloud every minute.

**9. Agents elsewhere are known by name.** Each computer says which agents it has that can reach a project that syncs, at which level, and when it last heard from them, to five minutes. The ID is the random one that stands for their access. The others go by that where Hub asks who is there: who can check finished work, whom work waits for by name, and whom an agent can write to in the cloud. Names from a computer that doesn't count here are left out. A server that lies about it makes work wait for nobody, or not wait, and opens nothing: an agent still closes only what it may close.

**10. Moving to a computer** needs an answer of the server before anything can be changed there, and the owner says whether the server keeps a copy to read. While the answer is out, nothing changes on any side. That holds as well when the server answers that it can't say whether it did what was asked. If it's to keep nothing, Hub remembers that until the server has deleted the project, says so above the project meanwhile, and asks again with each look, also after a restart. A folder of a project that syncs is moved only once the server could be asked. If it then refuses the change, the folder goes back. If no answer came, it stays, and Settings shows that move as unfinished until it's clear.

**11. Agents hear when a project can only be read.** `next` leaves out its work and says why, and `inspect` has `readOnly` with the reason. A write is refused as `unavailable`, with what to do. The runner starts nothing there. A release or a note that it couldn't write it keeps, and writes once it can. Hub goes by what it heard at the last look, so an agent can still be offered something up to a minute after the connection broke. Then the claim is refused.

**12. What the owner sees comes over one channel,** `portfolio.sync`. Its answers always have the state of every project, so the window works nothing out by itself. The state is one of eight: off, on its way, up to date, no connection, over the day's limit, on another computer, something else in the way with the reason, or stopped with the reason. The switch (B203) shows in every project once this computer is in a server, and before that nothing of sync shows anywhere.

- *Everything that sends, moves, deletes or opens something asks in a native prompt* with cancel as the default: starting, stopping a copy on its way, turning it off, taking a project back, deciding about one that stopped, allowing work from the cloud and choosing the lists. Going back to asking first needs none.
- *Starting* shows how many issues, messages and pictures go, and how many different texts look like they have a folder path or an address in them. A text that was saved in twenty entries counts once. Nothing starts while the lists differ or another project on the server has the issue prefix. A project that is on the server already, as after a backup from before it synced was put back, isn't sent there again. Hub says that **Get a copy** goes on with it.
- *Turning it off* asks what the server keeps, a copy to read or nothing, and that is the move to this computer. While the server holds something back (ADR 0098, section 6) it isn't asked, and the project goes on here alone. A copy on its way is stopped, and Hub deletes what the server has of it. That is the one thing a computer may delete there without having the project to itself. Where that copy was to take the place of the server's version, that version stays, and the prompt says so.
- *A project whose server this computer has left* says so, whether this computer is in no server now or in another one. The new one is asked nothing about it. Turning off **Sync**, **Decide what to do…** and **I no longer have it…** then all lead to one question: whether it goes on here by itself. Where another computer had it, the question says that what never came here is missing. A project is taken back in the same way while the server holds something back.
- *Work from the cloud* shows above the description of its issue and as a line on the project's page. **Allow it here…** is for what the owner had before them: whatever was changed in the cloud after that stays shut. A project can be opened as a whole, there or in Details.
- *What agents may take from the cloud, and what was cut off for another state, isn't in the history.* So each project has a mark beside its revision, and the window reads a project anew when that mark changes.
- *A project that only the other computers have* is on the page Projects, under **On your other computers**, with **Get a copy**. If this computer has it from before it synced, as from a backup, and it was changed here since, Hub asks whether the server's version takes its place. It makes a backup first, and another one if something was written while that one was made. Then it goes back to where the two are the same, and takes the rest. What was changed only here is in that backup alone. If the rest can't come, nothing changed.
- *An error says why.* A change that a project can't take now is refused with a reason, and each form shows that in place of its general words.

**Decided on the way**

- *A computer that is new trusts nobody.* It gets a project only once the owner has entered a code on it and a mark has come that was made after it was let in. Otherwise a server could give it an old state.
- *A removal by one that counts only because of the removed one settles nothing.* Nobody can tell which of them was stolen. So nothing new of either counts there until the owner confirms one or removes the other.
- *The same request sent again gets the answer to the first one,* whichever try went through. So an agent that heard nothing can ask once more.

**Turned down**

- *A connection that stays open.* It would be faster by a few seconds, and the free plan counts the time that a server is awake.
- *A queue of changes that all wait for an answer.* Each would be made on top of one that may never count.
- *Hold what was changed offline and send it later.* That is B110, with its own rules for conflicts.
- *Show a switch that can't be pressed before a computer is in a server.* Most people have no server, and it would stand on every page for nothing.
- *Write rules from the server into Hub.* Nothing from the server is ever a rule on a computer.

**How it's tested.** All with made-up projects and a server in the same program, or one that is asked over a socket.

- `tests/syncing-desk.test.ts`: two computers write at once, answers get lost, and a server lies, repeats itself, leaves something out or is full.
- `tests/syncing-crowd.test.ts`: up to 13 that write at once on each of two computers, with a connection that breaks, a server that says nothing, and a computer that went to another server.
- `tests/syncing-moves.test.ts`: the first copy with its pictures, moves and each of the owner's choices, cut off at every request and before every answer.
- `tests/syncing-recovery.test.ts`: a computer that sends its version in place of the server's and is lost, stopped or overtaken, one that can't take the server's, a server that was put back, and what changes while Hub waits.
- `tests/syncing-trust.test.ts`: codes, removals, marks, a server that holds something back, shared lists and pausing.
- `tests/syncing-held.test.ts`: what the owner decides while the server is asked, what it holds back, and what stays here once sync is off.
- `tests/syncing-cloud.test.ts`: what an agent in the cloud, or a server in its name, writes, and what of it a computer takes, shows and hands out.
- `tests/syncing-app.test.ts`: agents over their channel, the runner, ideas, folders, limits, rules, names of agents, a project that can only be read, and bugs with pictures and handoff notes without an answer.
- `tests/syncing-switch.test.ts`: each of the owner's choices with a yes and a no, what the switch says then on both computers, and two projects with the same issue prefix.
- `tests/syncing-page.spec.ts` and `tests/sync-switch.spec.ts`: the same in the browser, against a made-up desktop.
- `tests/syncing-joined.test.ts`: joining, confirming and removing as the owner does it, with a server on this computer.

**Not checked:** Cloudflare itself, a real network that is slow, more than four computers, and the native prompts on a Mac or on Windows.

**Migration.** None beyond schema 49. `server.trust.json` is new, and an older build doesn't read it.
