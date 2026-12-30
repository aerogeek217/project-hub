# 0082 · Undo after every decision

Accepted for B166, with W29, W26, W22 and W02. Extends ADR 0044, 0063 and 0076.

**Problem.** An approval had Undo for five seconds, a report had it for as long as the line in the bar stood there, and a proposed requirement, a note and most of what the owner pressed on an issue had none. The owner wants the same Undo after every decision, on every page, for as long as no agent has acted on it.

**What counts as acting on it** was settled with the owner. An agent did something that builds on the answer: it took or started the issue, wrote progress, sent a newer version or plan, wrote about it or about a step under it, closed a topic there, took up what the answer made or what only the answer let begin, took files the answer had freed, or changed or closed something the answer changed. Reading it doesn't count, and nor does anything else in the project. A later change by the owner to the same thing counts too, since taking back the older answer would lose the newer one.

**Decision.**

- **Taking back is an entry of its own.** `undo` names the answer and the entries it takes back. Nothing in the log is changed or deleted.
- **One function reads it.** `standing` in `packages/contracts/takenBack.ts` runs whenever a project is read or written. It moves what a taken-back entry wrote from `work` to `undone`. Everything that reads the log goes by `work`, so status, requests, levels, counts, the feed and the order of the backlog treat the answer as never given without knowing that there is an Undo. Only what tells somebody what happened looks at `undone`.
- **What the answer made is put away.** A follow-up, a bug, an issue from a note, a requirement: each keeps its number, and is marked as won't do or dropped in the same write. Nobody decided against it, so no list and no count has it as that, it builds on nothing, and its page says that it came from an answer that was taken back. That holds until somebody brings it back, and again when that is undone. A comment, a hold or a tick at "I check this myself" doesn't bring it back. The file of a note goes back to where it was, if the entry has the number and the time that Hub noted beside it. Otherwise it stays in `done`, and the bar says so, also when another note with the same name waits by then.
- **An answer is all that one press wrote.** Every entry of the owner has a `part`, the ID they share, also when the press takes several writes, as closing an epic does. It goes back whole or not at all. Older entries have none. There the ones with the same moment are one answer, so an older epic goes back only as far as one write went.
- **The log says whether it can still go back** (`endedBy` in `packages/core/undo.ts`). The window asks it to show Undo, and the store asks it again in the same transaction as the write. The store also looks at what agents wrote on the issue, which the window may not have read yet. So Undo is there after a restart and in another window, and no timer and no state of its own can be wrong.
- **When it can't go back any more, the line says who did what,** with a button for each thing that works at that moment: **Take the work back**, **Send back to fix…** and **Open the issue again**. An agent that was a moment faster leads to the same line.
- **The five seconds stay.** They hold back the write, so agents never see an answer that was only a slip. The button is the same one before and after.
- **An agent hears of it once,** when it could have read the answer. The next reply that session gets about the project has a sentence under `takenBack`, with what counts now: when the owner has answered again since, that is in it. A few calls that aren't about one project's work never have it, and CLIENTS.md names them. What Hub has replied to a session is what it has read, whatever revision its own write names. Of more than ten it hears the ten oldest and how many are left, and the next reply goes on. The same call sent again gets what it got the first time, and what was undone since waits for the next one. What the runner looks up under an agent's session isn't the agent's, so it brings no such sentence and uses none up. The feed has a row that says how it was right after the Undo, and never changes. For the first call after a start it goes by the undo instead: it tells of those of the last seven days that came after the access was given and that nobody with it was told of, or only another session while this one was here already. That shows when it had written in the project or been told of an Undo there before. What a remembered access was told is kept in the profile for those seven days. Told twice in a rare case is better than never.
- **What an agent had dealt with waits again** when it was over only by the answer. An acknowledgement from while that stood no longer counts, and the agent can give it again.
- **Only the owner's window can do it.** Agents have no command for it, and the store refuses the entry from any client.
- **An answer to a rule an agent suggested** has the same Undo in the bar. The rules have a journal of their own (ADR 0080), so it has its own `undo` there, and no version number is used twice. It ends when the text has a newer version or an agent has gone on from the new one. A text the owner saved in their own words has its earlier versions instead.
- **Allow and Deny for a waiting agent have no Undo,** since the agent gets the answer at once and Hub can't reach into it. The sentence above the buttons says so before one is pressed. A message is no decision and has none either.

**What is left as it was.** Moving a card, a new priority, another epic, on hold and who has an issue are changes and no answers. Their Undo in the bar writes the old value back, as before, and there is no line for them on the issue. Set in the issue panel they have none, since they are right there to set back. **Put back** is as it was too. It works for as long as an entry has nothing under it, also weeks later.

**How long the bar stays** (B215). It first stood there until the next decision. The owner found that in the way, and the line on the issue does the same for as long as it works, so the bar goes by itself after ten seconds. For a rule that an agent suggested, and for what is no answer, that ends the Undo. The rules have their versions, and the rest is set back where it was changed.

**Rejected.**

- *A second write that sets everything back* (a status, a plan, a check). A closed check would stay closed, and each kind of answer would need its own way back. That is how reports went back, and why nothing else did.
- *Deleting the entries.* An agent may have read them, and Activity would have a hole.
- *A flag on the taken-back entries in the database.* Entries are never changed there.
- *Holding every answer back for longer than five seconds.* Agents would wait for nothing.
- *Undo for some of what an answer did* when an agent has taken up the rest. The owner would have to know what is left of it.

**Limits.**

- Work that an agent did outside Hub because of an answer, such as a commit, isn't seen.
- Messages have a time and no place in the project's history, so one from the same moment as the answer counts as after it. When the computer's clock was set back in between, a later message can look like an earlier one, and Undo stays.
- The Markdown export has no answers that were taken back. The JSON export and a backup have them.
- An agent that read the answer and has started without telling Hub looks like one that only read it. It hears of the Undo with its next call.
- A reply that is lost on its way isn't made up for: only the same call, sent again before any other, has its sentences again, and a read asked anew is a new call.
- After a start, a session that had only read and was told of no Undo before misses those that another session of its access was told of first.
- What was typed comes back from the log after a restart or in another window: the words, the choice and what was marked as not met. A tick that a question needs no answer doesn't.
- When two windows give a new bug or an idea the same answer in the same moment, the bar of the second has no Undo and doesn't hear when the first takes it back. The line on the issue does.
- Confirming the rules that came with a backup (**Use these rules**) has no Undo.

**Migration.** Schema 42, with no table change, and nothing is converted. Undo works on older answers as far as the log tells what belongs together. A build from before doesn't know the entry and would go on with the answer, so the number keeps it out. A checked backup is made first. **Roll back** by restoring it with the build from then: what was written since is lost. Tools level 34. A connector from before gets the same sentences and passes them on.
