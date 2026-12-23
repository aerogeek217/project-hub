# 0064 · One kind of idea

Accepted for B65. Built, with its steps in [the plan](../b65-plan-2026-12-22.md). Builds on ADR 0011, 0027, 0044 and 0063. Relates to H38, H17, I01, I02 and P01.

**Problem.** Ideas live in two places that know nothing of each other. A **free idea** belongs to no project and is a conversation in the planning journal. An **idea in a project** is an item. A free idea has one way out, which is a new project. When it belongs in a project that exists already, somebody has to type it again, and one that comes to nothing can't be put away. In a project, the Later lane means both "maybe one day" and "planned, but not now", so Hub counts plans as ideas. And an agent with full access could make a project of an idea, with work in it that the history has as the owner's.

**Decision.** The owner was asked about the first three, and had nothing against them.

- **Both kinds stay where they are, and one list shows them together.** A free idea can be put in a project. That makes a parked idea there with the whole conversation, and closes the free one, which stays readable.
- **Hub sorts Later once, at the update.** What is plain there stays an idea and is parked. The rest counts as planned from then on, as the Later lane does from then on.
- **Only the owner decides what becomes of a free idea,** at every level. An idea worth building is theirs in triage as well (ADR 0063), and a new project is the largest case of that. Agents with full access can still add ideas and write in them.
- **An idea is dropped, never deleted.** The journal only grows, so a drop is one more entry, and so is putting it back.
- **An idea ends once.** Made into a project or put in one, it takes no more entries. A dropped one takes none either until it is put back.
- **The conversation goes along as comments, not as a discussion.** A comment holds 16,000 characters and takes any text the journal has. A discussion refuses some characters, so one old message could make the whole move fail.
- **The copy says who wrote what, because the history can't.** The owner makes the move, so its entries are theirs. Each description and comment starts with a line of Hub's own, and what was written stands in quotes below who wrote it. SECURITY, under Ideas, has the rule.
- **A long conversation becomes several comments.** No message is ever cut or split. The first one is the description, unless it has so many short lines that it doesn't fit with the quote marks. Then the description says so, and the message is in the first comment.
- **Not everything goes along.** Hub's own question after each message, the category and the template stay in the original. Everything that somebody wrote goes along, with the opening question.
- **The owner can make an idea of planned work nobody has started.** It is the way back for an idea that the sorting took for a plan, and it uses the park of ADR 0063. It isn't a report, so it never goes to triage: the owner accepts it again.
- **What is plain is worked out by what Hub knows as harmless,** and not by a list of signs of a plan. Anything else on an item, also a field that comes later, leaves it planned. A plan that is taken for an idea counts nowhere and nobody may work on it, which is worse than an idea that is taken for a plan.
- **It goes by everything that ever happened to an item,** and not by how it stands now. At first it looked at the item as it is, so work the owner had put off from Now became an idea, and a plan they had approved was lost with it. A hold that was lifted, a date that was cleared or a question that was answered says that somebody once meant to do it. That is over, but it doesn't make the work an idea.
- **A comment or a priority makes an item planned,** alone as well. A new item has no priority, so somebody chose it. Either one means that somebody thought about it as work.
- **An area must be as bare as the idea in it.** An epic with a date, a requirement or a comment is a plan, and so is what is in it. An area can be in any lane and hold other work, and an agent may have made it, since none of that says anything about the idea.
- **The stage of an area doesn't count when the owner set it.** At first an area had to be in To do, like the idea. But the window offers Idea and Planned for whatever the owner adds to an area, also one that is under way or done, so its stage says nothing about a loose idea in it. An agent that changed the stage took up the area as a whole, and that still counts. So do a claim, a check and a review on the area, which are more than a stage.
- **A plan for a part ends with the work it is in.** Once the owner has parked or put away the work above, a yes to that plan would start nothing. The part gets an entry of its own that ends the plan, ahead of the entry of the write, because everything that waits on a part goes by its own entries. Other questions stay, since an answer to them is still worth something.
- **What Hub sorted goes back to Later.** Anything else that is accepted goes to Next. But nobody parked these, so **Accept** only takes back what Hub did. A lane the owner chose since then stands, and one that an agent chose doesn't.
- **An idea made of planned work goes back to being that idea** when the owner dropped it and puts it back. It never goes to triage, and Hub's own answer stands again where Hub had sorted it.
- **The sorting isn't news.** It writes an entry for each idea, and with fifty of them every agent would get fifty lines about nothing. So the feed and the changes an agent reads leave them out. Nor do they count as something that happened: a project nobody has touched for a month is still in Revisit after the update. The history on the project page has them all, as Hub's.

**What is stored.** Schema 36, with no new table or column. The number changes because an older build can't read such a journal, and because Later is sorted once.

| Where | What |
|---|---|
| An action in the journal | `move` with the idea and the project, `drop` and `back` with the idea |
| Any new entry in the journal | `by`: the owner, or an agent with its name and session. An older entry has none |
| The entry of a `move` | `into`: the project and the item the idea became. It isn't `projectId`, since that names the project a promotion made, and is unique |
| The column `promotedIdea` | The idea, for a `move` as for a promotion. It is unique, so the database itself refuses to end an idea twice in one of these ways |
| The history of a project | For each plain item in Later, an ordinary `triage` entry with the outcome `park`, by `Migration`, which is what the history calls Hub |

**What is plain in Later,** all of it:

- an issue the owner made, and every entry in its history is theirs;
- in every one of those it was an issue in To do and in Later, with no parent or directly under an epic;
- those entries only made it or changed it. So nobody ever commented on it, claimed it, asked or answered something about it, put it on hold, added a file or decided on it in triage, and it isn't a bug the owner reported;
- nothing was ever on it but a title, a description, a kind of the owner's own, and who made it. So no priority, no stage of the owner's own such as "Ready", no milestone, date, person, prerequisite, reserved file, hold, assignment, link to a requirement or owner's mark;
- it never was in the order the owner gave to what comes next;
- nothing ever was under it, waited for it, retested it or was merged into it;
- nothing else in the project's history names it, such as the check that asked for it, an agent's assignment that has it as what comes next, or a requirement made from it. No discussion does either, also not one of another project;
- no text names it by its ID or its key, also not by a key it had before. That goes for every text in this project and in others, in discussions, in the journal and in what a run of a workflow has. Only its own words may;
- each epic it was ever in is still there and always was an epic. The same holds for that epic as for the issue: nothing but its words was ever on it, and nothing waited for it. Only its lane and its stage don't matter, the owner's own stages included, as long as no agent ever changed the stage. It also never had a review setting, or a requirement of its own or one that was proposed for it. That goes for the epics above it too.

**Limits.**

- History can't tell an idea in Later from a plan when nothing but its words was ever written, so the sorting is still a guess. **Accept** makes planned work of what was taken for an idea, in Later as it was. For what was taken for a plan, the item's panel has **Make it an idea**.
- Up to schema 16 an agent's entry has the owner as its author. The command stored beside it starts with the grant it came with, so Hub goes by that. It keeps an area planned for any change an agent made to it back then, and not only for its stage.
- A text that names an entry by its title only, or inside a range such as "PS-2 to PS-6", isn't noticed.
- The window shows a text as it is stored when it can't format it. In the item's panel a long line doesn't wrap then, since its later rows would have no quote mark.
- With two computers there are two lists of free ideas, since the journal belongs to no project and doesn't leave the computer.
- An agent with full access can still make a project of its own and write an idea's text in it. The history has its name on it.

**Migration.** Schema 36. Hub backs up the catalog first, as for every schema. Then, in one transaction with the new number, it parks what is plain in Later, in every project. If any of it fails, nothing has changed, and the older build opens the catalog as before. Nothing else is converted: what stays in Later isn't written to and counts as planned, and the journal isn't touched. To roll back, restore that backup with the older build. What was written since is lost. An older build refuses an updated catalog and leaves it as it is.

**Rejected.**

- Everything becomes an item. Free ideas would need a made-up project, kept out of every list, count, key, review setting, grant and sync switch.
- A new record for all ideas. It would undo the parked state that ADR 0063 just added.
- Everything in Later becomes an idea. A requirement with one piece done and the other in Later would then look finished.
- The owner goes through a list at the update. The numbers would mean nothing until they had done that for every project.
- Asking the level whether an agent may make a project of an idea. That was the rule before. It let an agent start work as the owner everywhere but in Hands-on.
- Moving the old conversations by themselves. Hub can't know which project one belongs to.
- Making a new project of an idea in a project, or taking one out of its project. Nobody asked for it, and the owner can add a free idea with the same text.
- Putting work back in triage once the owner has parked it from the plan. It was never a report, or it had its answer long ago, and in Delegated an agent could then decide on it.
