# 0086 · Shorter replies, and nothing twice

Accepted for B171 (PH-81), with A04 and A02. Goes on from ADR 0083, which made shorter what agents read before they start.

**Problem.** Hub's replies were more than a quarter of what the main sessions in a busy project read, and `inspect` and `project` most of that. More than half of an `inspect` was its last four notes, up to 1,500 characters each, and a quarter the description. The same session had read about a quarter of it before. Yet the one note that somebody needs whole, why their work was sent back, was cut too, and no longer there after four more notes.

**Decision, for what an agent knows.**

- **`since` in `inspect`** is the revision of the agent's last look at that item. The parts that can be long are then left out if they are the same, and `leftOut` names them: the description, requirements, requests, tasks, messages, advice, what was merged in, pictures and older notes. Of a list only the new and changed rows come, or all of it once a row is gone, since nothing else would say so. That goes for requests too, beyond the latest ten that a whole reply has. Who pages back to older notes gets them all. What is in neither isn't there any more, so nobody has to guess.
- **What decides what an agent may do is always there:** the stage, the level and its words, the plan, triage, the claim, holds and other obstacles, the reason of a return, open bugs. It is short, and to be wrong about it costs more than to read it again.
- **Hub compares the item as it was with the item as it is,** by the same code. The history has all it takes, so nothing new is stored. What the owner took back in between counts as changed, and once that is a note, the notes come again. So does what has the project's key in it once that is another.
- **The messages on an item are compared with those Hub last gave the session,** and not by their time, since a clock can be set. What it couldn't read then, it hasn't given. For the same reason the last messages there are the last that Hub stored.
- **`since` never hides what an agent hasn't read.** A revision comes with every reply, and an agent can pass one from another call. So Hub remembers at which revision it last gave a session the item, and goes by the earlier of the two. It remembers that in memory only, for the last 2,000 items it gave: after a start of Hub, for another session, or in a restored catalog, the reply is whole.
- **Without `since` an agent gets everything,** as it needs once its session was summarized.

**Decision, for notes.**

- **Only the newest note of an item is long,** up to 1,500 characters as before. The others in `inspect`, and all in `project`, are cut to 200. One of up to 250 stays whole, since reading the rest would cost more than it saves. A cut one says so and how long it is, and one more call with its `revision` reads it whole.
- **`project` takes a `revision` for that,** since a note on a requirement, a document or a work session belongs to no item. A connector that can't pass it gets those as long as before.
- **The reason of a return is whole and stays** until the work is handed in again: as `returned` until somebody claims or moves it, and then as `toCorrect`. `returned` keeps its meaning for whoever looks for work to take up.

**Measured,** in characters, on made-up issues whose notes and descriptions have the length and the share they have in real use:

| What an agent reads | Before | Now |
|---|---|---|
| 12 issues, each for the first time | 70,796 | 56,804 |
| 6 of them again, after more work there | 31,390 | 15,081 |
| What changed in the project, 4 times | 91,515 | 44,898 |
| All of these | 193,701 | 116,783 |
| All of these, without ever passing `since` | 193,701 | 124,500 |
| One issue again when nothing has changed, on average | 6,089 | 1,141 |

`project` without `since` is still long, 468,410 characters for 24 issues where it was 537,294, since each change there has the whole item as it was. The guide and the descriptions send agents to `since`.

How much it saves depends on what is read. A first look alone is 20 percent shorter. With notes about half as long, all of these together are 21 percent shorter, and with one whole `project` added about 20.

**Limits.** Helpers that share the session of their main agent count as one reader. If one of them passes a revision that it got elsewhere, Hub may leave out what only another one read. That is why the descriptions ask for the revision of one's own last look. When messages came between two looks at the same revision, they come again until the project changes, which costs a little and hides nothing. A reason is gone from `toCorrect` once the work was handed in, also if the worker takes it back before anybody looks.

**Rejected.** To leave things out unasked for a session that has read them: Hub can't know when a session was summarized. To send a fingerprint of each part: more for agents to keep, and they make mistakes with it. To let `since` count as given: one revision from `list`, and an answer of the owner is never seen. To leave the reason of a return out as well once it was read: whoever corrects the work would have to ask for it.

**Migration.** None. Tools level 36. Older connectors get the shorter notes and all fields, and can't pass `since`. The runner reads nothing that was shortened. Roll back with the build before.
