# 0097 · Work that is only for the owner's computer

Accepted for B191 (PH-123), with A05, S05 and W03. Builds on [ADR 0096](0096-keys-for-agents-in-the-cloud.md) and settles how the rule in [ADR 0090](0090-sync-through-a-light-server.md) works. No agent comes from the cloud before B106, so until then the mark changes nothing for anyone.

**Problem.** Some work needs what the cloud doesn't have, such as a Mac, a device or a folder. An agent in the cloud that is offered such an issue takes it, finds out halfway and lets go again, and meanwhile nobody else can have it. Only whoever plans the work knows which issues those are.

**Decision.**

- **An issue can have a mark, `computerOnly`.** An agent that came with a key isn't offered it and can't start on it by any tool: not by a claim, a note, a review, or an edit that puts it In progress. The answer says why. It can still read it and write about it.
- **The mark counts for everything under the issue, however deep,** also for another issue under it. Subtasks and agents' steps can't be taken out of it, so splitting an issue opens nothing. Only an issue or a subtask can have it. An epic can't, because its issues seldom all need the computer, and one mark on an epic would hide that the others don't. An idea that the owner makes an epic of loses it. An agent's step can't be given it, but a subtask that has it keeps it when it becomes one.
- **A coordinator sets it with `groom`, with a reason,** and the owner with a checkbox on the issue. A coordinator in the cloud may set it too, since it plans the same work and finds out the same things.
- **Nobody in the cloud takes it off,** nor moves an issue out from under a marked one unless it marks it in the same step, nor merges a marked report into an issue that isn't. Nor does it put marked work under a part that an agent in the cloud has, itself included, since that one may do what is under its part. Otherwise a mark would only be a request. On the computer a coordinator can, and the owner anywhere.
- **It isn't handed to an agent that is only known by a key,** neither by assigning nor by a handoff, and a coordinator in the cloud doesn't take it either. An agent marks an issue only once neither it nor open work under it is assigned to such an agent. Otherwise it would stay assigned to one that can't start. Where both a key and a computer have an agent of that name, it goes through.
- **Whoever has a part of it when the mark comes finishes that,** with the steps under that part. When its claim runs out first it can't claim it again, but it can still hand in what it did, as long as nobody else has begun.
- **Once it lets go of its part, or the part comes back from review or from Done, that is free.** Nobody is assigned to it any more, so agents on the computer find it. That goes for every way to let go: a release, a handoff to its own name, or an edit that puts it back to To do. An agent in the cloud couldn't go on with it, and otherwise it would wait for one that can't come. After a claim that ran out it stays assigned, since nobody wrote anything, but counts as free all the same.
- **An issue that somebody holds can't be marked,** as with every other change, but one above it can. Taking work out of an agent's hands is the owner's button, and not a side effect. A bug that a review finds in it goes to nobody, though, where it would otherwise go back to that agent.
- **Finished work is reviewed and closed from the cloud as before.** The mark says where the work is done. Whether a review needs the computer as well is for the coordinator to say, who can name a reviewer there.
- **No reply tells an agent in the cloud to go on with it,** also no refusal, and not once a wait is over. Its `feed` doesn't say either that such work can start now, unless it plans the work. An answer to its question about it still reaches its `queue`.
- **For agents on the computer nothing changes.** They see the mark in what they read, and no reply, order or right of theirs is another one because of it.
- **The checkbox shows only where it matters:** once this computer has joined a server, or where something has the mark already. Until then it would only raise the question what the cloud is.

**Turned down.**

- *A list of what each issue needs, such as "Mac" or "camera", matched with what each agent has.* Nobody asked for it, and every agent would have to describe its machine. The mark can become the first entry of such a list.
- *Guessing it from the files or the text.* A wrong guess hides work from agents that could do it, and nobody would notice.
- *Leaving it to the agent to let go again.* That is what happens today, and it costs a claim and an agent's time each round.

**Known limits.** On the computer a coordinator can put marked work under a part that an agent in the cloud has, and that one may then do it. What a review finds and files as an issue beside the marked one has no mark, since it can be about something else. Whoever plans it says. The owner's change isn't checked against who it is assigned to, so they can mark what an agent in the cloud has been given. It then can't start on it, and its `queue` leaves it out. Hub on a computer knows agents with a key by name only from B106 on, so until then only the server refuses to hand them such work. When a name is on a computer that hasn't been heard from, the server takes it for one in the cloud if a key has it.

**What B106 has to do.** Tell the server which agents are on computers, as ADR 0096 asks already, and tell computers the names that keys have, so that both refuse the same handing out.

**How it's tested.** Every way to begin or report work, by an agent with a key at each level, on the marked issue and on a step under it, against an agent on the computer that does the same. The same over the server with both storage parts. Setting, taking off and moving, by each kind of agent and the owner. The checkbox in the browser, also while an agent changes the issue at the same time. Work that is let go of, sent back, reopened or runs out, and who finds it then. Two agents that built none of it tried to break it, one after the other.

**Migration.** Schema 48, without a change of any table, so nothing is converted. A build with schema 47 would read the catalog, not know the mark, and offer the issue to the cloud. Only the number keeps it from opening the catalog. Hub makes a checked backup first, as before every change of the schema. Tools level 41. **Roll back** by restoring that backup with the older build, which loses what was written since.
