# 0062 · A work session after a crash, a sleep or a restore

Accepted for B87 (PH-6). Tests kill Hub and its agents in the middle of their writes, on a clock the test sets. One rule changed. Builds on ADR 0043, 0047, 0049, 0051 and 0053 to 0057. Relates to W03, W16 and A04.

**Problem.** Every part of a work session was built to be worked out from history and the clock, so that a restart changes nothing. That had been tested part by part and inside one process. Nothing had killed Hub while it was writing, or an agent before it read the reply, and a person who leaves work running for a night depends on it.

**How it is tested.** tests/recovery.test.ts starts three kinds of process: a small Hub with the real catalog, grants and channel but no window (tests/fixtures/recoveryHub.ts), the real connector for each agent session, and the test as the owner. All of them are killed with SIGKILL. All data is made up, in temporary folders. Time comes from a file, so a sleep is a jump of the clock and twelve hours take seconds.

**What was seen.**

| What happens | What is there afterwards |
|---|---|
| Hub dies ahead of, inside or just after a write (assign, claim, progress, review) | The write is there whole or not at all. The same request sent again is stored once, and its reply is the same each time |
| An agent dies before it reads the reply | The same session sends the request again and goes on. There is one entry |
| It comes back as another session | It has no claim. It waits until the old claim runs out, then takes the work over in the time that is left |
| A worker wakes up after somebody else took its work | Each of its writes is refused as `claimed`, and nothing is stored |
| The computer sleeps through the deadline, with Hub open or closed | The session is over. No claim, resume, pause or extension is accepted. The last holder can still hand in its work, which is marked late |
| A backup taken in a pause is restored | The session is paused, with the same deadline. After the deadline it is over |
| Work in review was released before the crash | It still holds the files it wrote |
| Work comes back from review as another candidate | It has a new check. The old check can't be passed, and a retest that names the old candidate is `blocked` |
| A report does not come | The feed, the session's panel and the closing handoff all name it, with the time it was due |

**Decision.**

- **A claim that is sent again gives its first reply only while it is the caller's.** ADR 0043 lets any session of a grant repeat a request, because the request ID names one change. For most writes the first reply is true for ever. For a claim it means "go on and edit", and that stops being true when the claim runs out, ends or belongs to another session. Such a request is now refused as `claimed` or `expired`, with the reason in words. Nothing is written either way.
- **Times in a repeated reply are as they are now.** `claimedUntil` is the caller's own: `null` when the claim ran out, ended or is another session's. The assignment and a closed time gate are today's too. Only what was written is told as it was then.
- **Every way to claim follows the same rule,** the `claim` tool and an agent's `work` request with full access.
- **Nothing resumes by itself.** Hub starts no agent, renews no claim and moves no deadline when it comes back. The owner's panel shows what stopped, and each agent takes up its own work.

**Limits, before work is left alone for long.**

- Hub has to stay open. Closing its window quits it, and Hub does not keep the computer awake.
- Hub can't see, stop or start an agent's program. An agent that loses the connection has to stop at the cutoff it last read.
- A worker that is silent for 30 minutes loses its claim. The files it wrote stay reserved, and only the owner, or an agent with full access, gives them free.
- A program without a session ID of its own is somebody else after a restart, and waits up to 30 minutes for its own claim.
- A backup holds what was there when it was taken. Whatever came later is lost, a claim's start included, so work claimed after the backup gets its whole time again, up to the end of the session.
- The tests kill processes. They don't cut the power, fill the disk or put a real computer to sleep, and they have run on macOS only.

So a night of work is reasonable when every item in it may stop halfway and wait until morning. It is not a way to be sure that something is finished by then.

**Migration.** None. Tools level 18, because a reply changed. To roll back, run the earlier build on the same catalog. To roll back the work sessions as a whole, restore the backup that Hub took before it first opened the catalog with schema 26, with the build that matches it: every session, assignment and discussion since is lost with it.

**Rejected.**

- Refusing every repeat from another session. A review whose reply was lost would look as if it had failed, and be done again.
- Renewing claims while Hub was closed. A worker that is gone would keep its work from everybody else.
- Moving the deadline by the time that Hub or the computer was off. The owner chose an end. They can extend it, and see the effect first (ADR 0061).
