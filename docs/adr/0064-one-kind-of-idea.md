# 0064 · One kind of idea

Accepted and built in B65. Builds on ADR 0011, 0027, 0044 and 0063. Relates to H38, H17, I01, I02 and P01. [ADR 0066](0066-five-pages.md) amends it: another agent sorts an agent's idea before the owner sees it. The rules as they hold are in [SECURITY](../../SECURITY.md), under Ideas.

**Problem.** Ideas lived in two places that knew nothing of each other. A **free idea** belongs to no project and is a conversation in the planning journal. An **idea in a project** is an item. A free idea had one way out, a new project, and could never be put away. In a project, the Later lane meant both "maybe one day" and "planned, but not now". And an agent with full access could make a project of an idea, with work in it that the history has as the owner's.

**Decision.** The owner was asked about the first three, and had nothing against them.

- **Both kinds stay where they are, and one list shows them together.** A free idea can be put in a project. That makes a parked idea there with the whole conversation, and closes the free one, which stays readable.
- **Hub sorts Later once, at the update.** What is plain there stays an idea and is parked. The rest counts as planned, and so does the Later lane from then on.
- **Only the owner decides what becomes of a free idea,** at every level. A new project is the largest case of an idea worth building, which is theirs in triage as well. Agents with full access can still add ideas and write in them. Such an idea doesn't wait in triage: it shows the agent's name in the list, and nothing comes of it without the owner.
- **An idea is dropped, never deleted,** since the journal only grows. A drop is one more entry, and so is putting it back.
- **The conversation goes along as comments, not as a discussion.** A comment holds 16,000 characters and takes any text the journal has. A discussion refuses some characters, so one old message could make the whole move fail.
- **The copy says who wrote what, because the history can't.** The owner makes the move, so its entries are theirs.
- **A long conversation becomes several comments.** No message is cut or split. The first one is the description, unless it doesn't fit with the quote marks. Then the description says so.
- **Hub's own question after each message, the category and the template stay in the original.** Everything that somebody wrote goes along.
- **The owner can make an idea of planned work nobody has started.** It is the way back for an idea that the sorting took for a plan. It was never a report, so it doesn't go to triage.
- **A plan for a part ends with the work it is in.** Once the owner has parked or put away the work above, a yes to that plan would start nothing.
- **What Hub sorted goes back to Later** when the owner accepts it, and anything else to Next, since nobody parked these. A lane the owner chose since then stands, and one that an agent chose doesn't.
- **An idea the owner had kept goes back to being that idea** when they take back what they made of it: an epic, an issue, a requirement, or something merged or dropped (B132). It gets its lane and its place back in one write, and never goes to triage, where an agent could decide on it. The same goes for an idea made of planned work, and Hub's own answer stands again where Hub had sorted it.
- **The sorting isn't news.** With fifty ideas every agent would get fifty lines about nothing. So the feed and the changes an agent reads leave them out, and a project nobody has touched for a month is still in Revisit.
- **The extras of free ideas stay:** kinds of message, comparison, opening questions, templates and the preview of a new project. I01 and I02 ask for them. Since B132 the ideas are below the epics on Issues and open in the issue panel. Saved workflows are on the page How agents work since B156 (ADR 0080).

**How Hub tells an idea from a plan**

- **It goes by what Hub knows as harmless,** and not by a list of signs of a plan. Anything else on an item, also a field that comes later, leaves it planned. A plan that is taken for an idea counts nowhere and nobody may work on it, which is worse than an idea that is taken for a plan.
- **It goes by everything that ever happened to an item.** Going by how it stands now would lose work the owner had put off, with a plan they had approved.
- **A comment or a priority makes an item planned,** alone as well. Either one means that somebody thought about it as work.
- **An area must be as bare as the idea in it,** but for its lane, and for its stage when only the owner set it. The window offers Idea and Planned for whatever they add to an area, also one that is under way, so its stage says nothing about a loose idea.

An item in Later is plain when all of this holds:

- it is an issue the owner made, and every entry in its history is theirs;
- in every one of those it was an issue in To do and in Later, with no parent or directly under an epic;
- those entries only made it or changed it. So nobody ever commented on it, claimed it, asked or answered something about it, put it on hold, added a file or decided on it in triage, and it isn't a bug the owner reported;
- nothing was ever on it but a title, a description, a kind of the owner's own, and who made it. So no priority, no stage of the owner's own such as "Ready", no milestone, date, person, prerequisite, reserved file, hold, assignment, link to a requirement or owner's mark;
- it never was in the order the owner gave to what comes next;
- nothing ever was under it, waited for it, retested it or was merged into it;
- nothing else in the project's history names it, such as the check that asked for it, an agent's assignment that has it as what comes next, or a requirement made from it. No discussion does either, also not one of another project;
- no text names it by its ID or its key, also not by a key it had before. That goes for every text in this project and in others, in discussions, in the journal and in what a run of a workflow has, and for each number in a list or a range such as "PS-2, 3 and 4". Only its own words may;
- each epic it was ever in is still there and always was an epic. What this list says of the issue holds for that epic too, and for the ones above it: no comment, claim, check or review, nothing on it but its words, and nothing that waited for it. It also never had a review setting, or a requirement of its own, not even a proposed one. A text that only names the epic doesn't count: agents mention areas all the time, and nearly every idea would stay planned. Its lane doesn't matter, nor does its stage as long as no agent ever changed that, and an agent may have made it.

**What is stored.** Schema 36, with no new table or column. The number changes because an older build can't read such a journal, and because Later is sorted once.

| Where | What |
|---|---|
| An action in the journal | `move` with the idea and the project, `drop` and `back` with the idea |
| Any new entry in the journal | `by`: the owner, or an agent with its name and session. An older entry has none |
| The entry of a `move` | `into`: the project and the item the idea became. It isn't `projectId`, since that names the project a promotion made, and is unique |
| The column `promotedIdea` | The idea, for a `move` as for a promotion. It is unique, so the database itself refuses to end an idea twice |
| The history of a project | For each plain item in Later, an ordinary `triage` entry with the outcome `park`, by `Migration`, which is what the history calls Hub |

**Limits**

- When nothing but its words was ever written, the sorting is still a guess. **Accept** and **Make it an idea** put it right.
- Up to schema 16 an agent's entry has the owner as its author. The command stored beside it starts with the grant it came with, so Hub goes by that. It keeps an area planned for any change an agent made to it back then, and not only for its stage.
- A text that names an entry by its title only, or as "PS 2", isn't noticed.
- With two computers there are two lists of free ideas, since the journal belongs to no project and doesn't leave the computer.
- An agent with full access can still make a project of its own and write an idea's text in it. The history has its name on it.

**Migration.** Hub backs up the catalog first. Then, in one transaction with the new number, it parks what is plain in Later, in every project. If any of it fails, nothing has changed. What stays in Later isn't written to, and the journal isn't touched. To roll back, restore that backup with the older build. What was written since is lost. An older build refuses an updated catalog and leaves it as it is.

**For the hosted Hub (B100 to B112),** which [ADR 0090](0090-sync-through-a-light-server.md) decides:

- Free ideas, skills and workflows stay on their computer, since no sync switch covers them. The owner's rules and documents for agents (B156, ADR 0080) belong to no project either, and will be the one exception, because cloud agents need them too. Hub has to show what goes along before anything is sent. The server's journal stays empty, and cloud agents have no way to it (B102, B105, B106). The test that nothing private leaves should search for the text of a free idea.
- Ideas in a project go along with it. The line under the project's name in "Work on this?" says that before an idea is put in one that syncs (B106).
- Putting an idea in a synced project while offline is an ordinary create with comments. The journal names the item's ID and not its key, so a temporary key does no harm (B110).

**Turned down**

- Everything becomes an item. Free ideas would need a made-up project, kept out of every list, count, key, review setting, grant and sync switch.
- A new record for all ideas. It would undo the parked state that ADR 0063 just added.
- Everything in Later becomes an idea. A requirement with one piece done and the other in Later would then look finished.
- The owner goes through a list at the update. The numbers would mean nothing until they had done that for every project.
- Asking the level whether an agent may make a project of an idea. It let an agent start work as the owner everywhere but in Hands-on.
- Moving the old conversations by themselves. Hub can't know which project one belongs to.
- Making a new project of an idea in a project, or taking one out of its project. Nobody asked for it, and the owner can add a free idea with the same text.
- Putting work back in triage once the owner has parked it from the plan. In Delegated an agent could then decide on it.
- Finding free ideas by search, and making requirements while a project is made of an idea. A note already has "Make a requirement from this note".
