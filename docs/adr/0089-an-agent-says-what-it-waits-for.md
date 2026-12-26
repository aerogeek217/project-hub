# 0089 · An agent says what it waits for

Accepted for B182 (PH-90, PH-79), with W31, W03, W09, W10 and W22. Extends ADR 0043 and 0055 for how long a claim lasts, and ADR 0087 for what wakes a coordinator.

**Problem.** An agent that can't wake itself released its work with the note "wake me when these test runs are done". The runs ended and nobody woke it. The coordinator had read the note, but nothing told it that the time had come, and in Hub the issue looked like any other in Doing. Another agent could go on by itself, and had to write to Hub every 30 minutes only to keep its work while a test ran.

**Decision.** An agent can say what its work waits for, in one field of the issue, `wait`. There are two cases.

- **It lets go of the work, and somebody has to wake an agent.** `release` takes `wait`: what for, who has to wake one, and in how many minutes to look at the latest, seven days at most. The issue stays in Doing and reads "Waiting for a wake-up", with who and since when.
  - **Who:** the agent it names, or the owner by the name `owner`. Without a name it is the coordinator the owner chose for that work, or else the owner. That is worked out at each read, so another coordinator takes it over by itself. While Hub hasn't heard from that agent lately, knows none of that name, or it can't change anything in the project, it is the owner's, and says why.
  - **It is over** when anybody who can write in the project says so with `endWait` and a short note, or the owner with **Mark as ready**. Then it reads "Ready to go on, nobody is working on it" and stands out until somebody claims it. That time has come to look is only a reason to look: Hub never says by itself that a wait is over.
  - **It is gone** once somebody claims the issue or it leaves Doing. A comment, a hold or a new assignee leaves it, since what it waits for hasn't changed. On hold it is nobody's turn, and Hub tells nobody to start an agent while the issue is blocked. What somebody says of one wait never ends the next one.
- **It keeps the work.** `progress` takes `wait`: what for, and for how many minutes, 240 at most. Until then the claim needs no renewal, nobody else can take the issue, and it isn't shown as stuck. The next word of that agent ends the wait, or starts another one of up to four hours. Without a word the issue is free once the time is over.
  - **What stops an agent counts at once.** A hold, a pause of the work session, the end of the time for the work, a pause of all agents and an access that ends each cut the wait down. The claim then lasts as long as any other, 30 minutes from the last word, and Hub writes that into the history. While such a reason lasts, an undo or a project that comes back into Hub doesn't bring a longer one back. An access that lasts an hour keeps the work no longer than that hour.

**Hub needs to know nothing about tests,** and wakes and starts nobody. The [waiting command](0087-an-agent-waits-for-news.md) ends for a coordinator that is named, whose time to look has come, or whose wait is over. For the owner it is in the Inbox. The runner doesn't stop a run as silent while it waits, and one that let go of its work to wait counts as finished and not as a failed try.

**Work that was put back without a word** no longer names whoever had it in the list, on the board and in its epic, as if they were at it. It says that nobody is working on it, as its page does. If the owner had given it to that agent, the name stays beside that sentence, since it is still that agent's to do, and it stays in the owner's Inbox until they give it to somebody again. A claim that only ran out keeps the name, since Hub can't tell whether that agent still works.

**Rejected.**

- **One more kind of request (ADR 0044).** It would have saved the feed row and the Inbox row. But a request is settled once and is gone, and this has to stay in view after its answer, until somebody goes on. The second case asks nobody at all. Requests also count toward the limits of questions, hold up Done, and stay open on a closed issue, and none of that fits here.
- **Two mechanisms,** a wait and a longer claim. Both say what the work waits for and end by the same events, and every page would have had to know both.
- **A clock time instead of minutes.** Agents get the zone wrong, and the owner's clock is what counts.
- **A claim of any length.** Then an agent that has died blocks its issue for a day.
- **Hub looks at the test run,** or wakes the agent itself. The owner decided against both.

**What it costs.** One field and one more kind of entry in the history. Agents read one more part in the guide, for which sentences said twice were taken out.

**Agents that don't know it** work as before. An older connector shows them the wait in every reply and can't start or end one. An older app refuses the fields as `invalid`.

**Migration.** Schema 43, after a checked backup. No table changes, and no entry is converted. The number is there so that an older build refuses a catalog whose entries it can't read. To go back, restore that backup with the build before. Tools level 38.
