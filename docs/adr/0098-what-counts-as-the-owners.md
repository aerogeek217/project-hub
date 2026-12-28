# 0098 · What counts as the owner's when it comes through the server

Accepted for B106 (PH-23), with S05, S06, S08 and S09. It replaces the seven rules on signatures that [ADR 0090](0090-sync-through-a-light-server.md) had, and says how each is met now. **Built:** what is signed and checked, on both sides, the rule that every agent on a computer goes by, the catalog that keeps it ([ADR 0099](0099-a-change-goes-to-the-server-first.md)), and the part of the app that sends, receives and shows it ([ADR 0100](0100-how-a-computer-keeps-up-with-the-server.md)). The server runs nowhere before B107, so no real signature has been made.

**Problem.** The server passes on what was written on the owner's computers and what agents in the cloud wrote. Only its word says which is which. One that was taken over could write that the owner handed out some work, and an agent on a computer would do it. So a computer has to find out by itself what the owner said, from bytes that it doesn't trust.

**Where this comes from.** ADR 0090 had seven rules for it, decided on 27 December 2026 before anything was built. An agent that hadn't built the first version checked it the same day, and found that the method holds but had thirteen gaps. Its 34 tests are in this repository, rewritten to the rules below (`tests/check-signatures-*.test.ts`). The table at the end says what became of each finding. Then another agent that hadn't built it attacked the corrected version and found twenty more ways in. The rules below are those after that.

## The decision

**1. A computer signs the finished change, on one chain.**

ADR 0090 had it sign the request, and the other computers were to run that again and compare. Now it runs the rules itself and signs what came out: "this computer wrote what lies between these two points of the project". A point is the number of the last entry with its hash, and the same for the messages. Each hash includes the one before it, so a point stands for everything up to there.

- So a signed change fits at one point, in one copy of the project, on one server. The server can't move it, leave out one before it, change a letter of it, or use it anywhere else. That takes the place of the numbers for each computer.
- A computer that runs an older or a newer Hub checks it just as well, because it doesn't have to come to the same result by running rules. The newest kind of entry in a change is signed with it. A computer that doesn't know that kind takes nothing and says that it needs the newer Hub.
- The server applies no rules to such a change. It checks who sends it, that it follows the last one, that each entry begins with the project's fields as the one before left them, that the entries are of a kind it knows, their size, and that none is later than its clock by more than five minutes. The rules ran on the computer, whose owner may do everything there anyway.
- When two write at once, one is accepted. The other hears that the project has moved on, takes in what is new, and runs its request again on top of that.
- When the answer was lost, the computer sends the same signed change again. The server knows it by its signature, and it counts once.

**2. "I wrote this" and "I have this" are two statements.**

- *I wrote this* is signed only for what the owner and the agents on that computer wrote.
- *I have this* is signed for a whole first copy. It says where the copy begins, and makes nobody the writer of anything.

A project that never synced has only the first kind, from its beginning, because it was all written on that computer. When a project goes back to the server later, the ranges that other computers signed go along unchanged, and so does which entries came from a key. Every computer keeps the signed ranges beside its history, so any of them can fill a new server, and what an agent in the cloud wrote never turns into the owner's on the way.

Each first copy has a random ID and a number one higher than the copy it replaces, and both are signed, with the address of the server. So a change that was signed for one copy fits no other. A range from an earlier copy keeps the ID and number it was signed for, and counts only as far as the new copy went when it was sent.

A first copy takes the place of one that is there only if the computer that sends it names that one and has seen all of it. If somebody wrote in between, it's refused. A computer takes a new copy only with a higher number than its own has, so nobody can show it an earlier one again.

**3. Whoever isn't trusted gets nothing in.**

A computer takes what the server gives as a whole or not at all (`packages/core/arriving.ts`). It takes an entry only if one of these holds:

- A computer that counts signed the range it's in. The range can begin before what is here ends, as after a backup that was made in the middle of it. The hash that was signed then fits what is here as well, or nothing is taken.
- It says which key wrote it, and it's something that a key can write (`packages/core/byKey.ts`). An agent there can't confirm for the owner, pass their review, take off their marks, change settings or fields of the project, change or accept a requirement, claim for somebody else, take or shorten a claim that somebody else has, change with a claim what the work is to deliver, or say where a folder is. A claim is over when its time is, by the clock of this computer, whatever the entry says. What ends a wait, such as a hold, leaves whoever waited as much time as any claim gets. And an entry does no more than its kind says: a comment changes nothing in the issue, something new has an ID that nobody had, and work is only done where the entry also says that the owner hasn't looked at it.

Everything else stops that project here, and Hub says what is wrong: it can't be read, the past was changed, the computer is unknown, it was removed, something is missing, or a newer Hub wrote it. Until the owner decides, nothing more is taken and the project can be read as it was. So 83 lines in `packages/core` that ask whether an entry is the owner's can go on doing that. The server asks the same of each entry before it writes it, so a mistake of its own is refused there and doesn't stop the project on every computer.

**4. What came with a key counts for less, and never for more.**

`packages/core/fromCloud.ts` is the one place that says whether work was handed out in the cloud. All tools for agents, the runner and the context folder ask it.

- *Only what an entry changed is its writer's.* An entry holds the whole item, so a note of the owner's on an issue says nothing about the words that are in it. Each field counts as from whoever changed it last. Only the owner makes words from the cloud their own that way. An agent here that edits them doesn't.
- *These are the words of a task:* the title, the description and all other fields that say what to do, what it waits for, its retests, requirements and attachments, its objective, what somebody said with a return, an answer or a handoff, and that it was moved. So are its resources, except those that an agent names for its own work. The same goes for the work above it, its steps and what it depends on. A field that is new in Hub counts as well until somebody decides otherwise.
- *These open nothing here:* a hold or a wait of somebody here that was ended in the cloud, a dependency that was finished there, a review that was passed there, and work that was put back to an earlier stage there, or that a key took up after it was delivered here. That goes for work that was merged into other work there too, and for a retest once a hold of the owner's was lifted there.
- *Messages follow the same rules as on the server.* A key settles nothing that was put to the owner, reopens nothing that they decided, and moves no topic to an issue after they did.
- *To begin something or report on it* isn't handing it out, as long as an agent there does that for itself. Whom it's assigned to counts, whatever name is given for who did that, since an agent here can have the same name. The first claim also starts the time that was given for the work, and changes nothing else about what it's to deliver. What was handed in there counts as from the cloud for whoever checks it, because checking means running it. So the queue of an agent here has nothing of it, a review and an answer included. Only what somebody has to decide in triage is there for a coordinator, who reads it and runs nothing.
- *An agent here that already has the work* finishes it when the words are changed in the cloud. It hears that they were changed and goes on reading the old ones. It can't claim that work again. A step that was added there to its work is new, and isn't part of what it has.
- *An agent here that doesn't hand out work* reads none of the cloud's words. Every text counts as one that Hub doesn't know as a name, an ID, a time or one of a few fixed values. So a field that is new in Hub is left out until somebody decides otherwise. It sees that something is there, with its number and its title, so that nobody makes it twice. A coordinator and the owner read everything.
- *A coordinator is told which words are from there.* Beside an item stand the names of the fields whose words somebody in the cloud wrote last, a hold, resources and what was handed in included. What was sent back, asked, answered, proposed, said in a topic or done there says so too.
- *The owner can open a project to work from the cloud,* or a single item with all that is in it, as it is now. A later change there closes that part again. So does another state that takes the place of the one they saw.
- *Undo* takes back only what came before it, and only the owner has it. Nothing with a key can undo.

**5. Whose signature counts is the owner's word, on each computer.**

- *It begins with itself,* and with the computers whose code the owner typed on it. When one joins, the owner types the other's code on each of the two, since a question "is it the same?" is answered with yes too easily. Each of those says the same of others, signed. So a computer follows who let whom in, and a computer that only the server vouches for counts as none.
- *Each computer has one list* of what it says about the others. It's signed as a whole, has a number, and each new one takes the place of the last. So the server can't leave out a line, and no computer can fill the store: the server takes one list from each joined computer, with at most 1,000 lines.
- *To remove a computer* names, for each project, the last point up to which it counts, with the hash there. What it signed after that doesn't count, and nor does another past with the same numbers. Where the project isn't as far as that point yet, nothing of that computer counts. For a project that the computer in front of the owner doesn't have, the point is how far the server has it right after the removal. The server can't add to a past later that it named then. So Hub never asks for that point afterwards, when the removed computer could have written more. Where nobody named a project, as when it wasn't on the server then, a computer keeps what it has of it, and takes nothing more that the removed one signed. When it begins to sync again, the computer that begins names the point. It does the same for a computer that isn't on this server at all, as where the project was on another one before. That work was checked when it came. Whoever is on this server waits for the owner's code.
- *A removal names the last settings that count* as well, by their number and hash (7). What the removed computer signs after that counts for nobody, whichever other computer went by it before it had heard of the removal.
- *What it said goes with it.* Whom it had let in is out, unless another computer that counts says otherwise. Whom it had removed would count again, so that a stolen computer can't put out the others for good. So when the owner removes one, Hub lists both kinds and asks. The computer in front of the owner then says for itself who stays, and removes the rest itself.
- *Two that removed each other* are both out on a third one that hears of both, and so is anyone whom only one of them removed, since nobody can tell which of the two was stolen. That holds as well where one of them counted only because the other had let it in. A removal therefore says whether that computer counted until then, and one that only the server spoke of can put nobody out. What the owner says on the computer in front of them goes before that, so removing the right one there settles it.
- *A key that was removed* doesn't come back. A computer of the owner's joins again with a new one. It says of its old key up to where that one counts, but only once it has everything that the server got from it. An answer can have been lost, or its files put back from a backup, and then the server has more than this computer. Until then the old key counts here in full. The new key also takes over whom the owner removed or confirmed under the old one. Without the first, that computer would count again, and without the second, work of one that only this computer had confirmed would stop the projects of the others. It says so with the time of the old word, so whom only a stolen computer had let in is still asked about. What the owner had said of a computer keeps the time at which they said it, so that joining again never makes an old word the newest.
- *Work of a removed computer that the owner chose to keep.* Of two computers that removed the same one, the lower point counts, so a project can stop that has more of it. Once the owner says which version of the project they want, on any of their computers, that computer names the new point and signs when the owner decided it. That time is part of the signed text, so the server can't add it to a removal. The latest such decision goes before every lower point, and the projects that had stopped for that go on. Where the server was put back and has less of the removed computer's work than was named, the owner can take that version if all of that work in it is here as well, just as it was. Where the owner sends what is on one computer in place of what the server has, that computer signs this work itself.
- *The order in which the server gives the lists doesn't matter.* Each time a removal counts, who belongs is worked out anew from the start. Each computer begins with itself, so two can come to different results while they have removed each other, or while one hasn't heard yet of a removal.
- *What a computer already knew does matter.* Once one that counts there has removed another, it takes no newer list from that key. Otherwise somebody with a stolen computer could put the others in doubt weeks later. So a third computer that knew of one removal before the other one was said stays with it, and one that hears of both together counts neither.
- *What the owner decides here counts at once.* Hub reads its file again after each answer of the server, so a decision that was made while it waited stays. A computer that lost its own list, as after a backup, takes back the one on the server and puts what was said since on top. Of each other computer the newest word counts.
- *Only what is from a computer that counts here, or once did, is kept.* So nobody can fill the file with keys that they made up.

**6. Each computer says now and then how far it is.**

It signs a mark with the time, the point of each project, and the number and hash of its own list and of the settings it goes by. Another computer compares that with what the server gives it. So it notices when the server holds back a removal that another one has heard of, gives older settings, keeps the newest changes to itself, or shows two computers two different pasts.

- *A new computer* waits until the one that let it in has signed a mark after that. An older state can't have that in it. Only the first computer of all doesn't wait, and it has to know of no other one itself. How many the server says there are isn't enough.
- *When a list or the settings that a mark names aren't there,* Hub asks once more, since something can have been said between two questions. If they're still missing, nothing from the server counts until they come: projects can be read and not changed, no other one is taken in, and Hub names the computer that said it. The owner can make the same change on this computer, or go on with a project here alone, which asks the server for nothing. A computer sends its list before the mark that names it, so an honest server is never suspected for that. What a key from before said of the settings is left aside once the computer has a new one, since nobody can take it back. A project that stopped because the server gave it differently than another computer has it goes on only when that computer says it has the same, or doesn't count any more. That it says nothing isn't enough.
- *Hub shows since when it has heard nothing* of a computer that counts, once that is two days ago. It can't tell whether that one is off or the server is hiding something.

**7. The owner's lists, defaults and Pause all agents are one signed document.**

It has a number, and the hash of all before it is signed with it. The server keeps the digest of each earlier one, so a computer that was away for a while can check that the newest one was put on top of its own. It takes only a newer one that was, from a computer that counts, or the one that a removal names as the last of a removed computer. Where two were made at once, the server takes the first, and the other computer puts what the owner did there on top.

The server can have been put back, and then another computer can be the first to change something. Then there are two, and neither has the other in it. The first computer that sees both puts them together in one that says so, on top of the one on the server: every pause that isn't over counts, and for each project the limit and the list of copies that were changed more often. Each of these has a number that goes up by one with every change, also when a limit is taken out, so no clock is needed. Where both sides changed one as often, the stricter limit counts, and all copies of both lists. Projects go on meanwhile. Only the lists wait for the owner, on that computer and only where they differ, since nobody can tell which are the newer ones. Until they choose, those on the server count.

The server can also have one of a computer that doesn't count, as when a removed one changed something before anybody heard of its removal, or a server that was taken over goes on taking what it sends. Hub asks once more who counts, and then takes nothing of that document. It puts the one that counts on top of it, with what the owner changed here since, so the numbers go on and every other computer can follow. The new one names what it passed over, so nobody takes that for something the owner did. Where that was signed by a computer that doesn't know yet that this one counts, both would go on putting theirs on top. So this one waits until the other has confirmed it, and Hub says that the server doesn't have the owner's changes. A computer that was off does this only if no other one has newer settings than it has itself. Before a computer is removed, Hub takes what it had changed until then, since that was still the owner. Only a computer that never went by any document, on which the owner removed the one that has the last, can't tell what they were before. There the owner says which ones count.

**Each pause has an ID, and nobody compares clocks.** The owner can pause all agents on one computer and let them go on at another while neither has heard of the other. No clock can say which they did last. So the document has the pauses that are on and those that are over. Letting agents go on ends the pauses that this computer knew of. One that it didn't know of still counts, and one that is over doesn't come back with an older document. The owner may then have to let them go on once more, which is the smaller harm. The document keeps the latest 200 that are over.

**Pause all agents doesn't wait for a choice between lists.** It goes up at once, unless the document on the server doesn't fit together itself. As long as the server doesn't have the last word on the pause, on the lists or on the limits, Hub says so on every page. That goes as well for a server that says it took the document and then gives the one before.

The document can be 1 MB, which is enough for thousands of tags. If it's larger than that, Hub says that some have to go.

The server keeps the digests of the latest 2,000 and one hash for all before those, so nobody can fill that up. A computer that was away for more than 2,000 changes can't tell any more, so it puts the two together as above. A server that was taken back to an earlier state takes the newer document from any of the owner's computers, with all between, whichever of them signed it.

**The rules for agents aren't signed, because a computer never takes them from the server.** They go up, for the agents there. ADR 0090 listed them among what is signed, and also said that nothing from the server is ever a rule. Only the second holds.

## What became of the thirteen findings

| | Finding | Now |
|---|---|---|
| 1 | A copy from one computer made everything in it that computer's | Two statements, and the signed ranges go along (2) |
| 2 | Who counts depended on the order | Worked out anew at each removal (5) |
| 3 | It wasn't written down what counts as the owner's | One file says it, and what is outside isn't taken (3, 4) |
| 4 | A removal could be held back unnoticed | The marks have the number and hash of each list and of the settings. A new computer waits for a mark. The points of projects are in the marks and not in what lets a computer in, since they'd be old a minute later (6) |
| 5 | A removed computer could sign another past | The hash at that point is compared too (5) |
| 6 | A removed computer went on removing others | Nothing newer is heard from it, and what it said before goes with it (5) |
| 7 | One computer could fill the list for good | One list for each joined computer, in place of a limit for each line (5) |
| 8 | A change fitted another server | The address, the ID and the number of the copy are signed (1, 2) |
| 9 | Two computers could each sign settings 2 | The hash of the ones before is signed, older ones aren't taken, and two that came apart are put together (7) |
| 10 | A damaged project couldn't be replaced | A first copy can take the place of the one that is there, if the computer that sends it has seen all of that one (2). Hub does that only when the owner says so, with **Decide what to do…** |
| 11 | A key could write an entry that a computer can't read | A path that doesn't fit its field stays a placeholder, and the chain is made of the texts as they came, which the catalog keeps beside the history (ADR 0099) |
| 12 | A write whose answer was lost could count twice | The server knows it by its signature. The computer saves the signed change before it sends it, and sends exactly that one again (ADR 0099) |
| 13 | Nobody compared a change with Hub's rules | "Before" has to be the last "after", and the kind of entry is signed (1) |

Of the smaller ones: the least of each number counts when two removed the same computer and both name the project, until the owner decides about that project (5). *Vouched* is gone. Whom a removed computer had let in stays only when the owner says so for each.

## What remains

- **Whoever has a computer of the owner's can write anything there as the owner.** The server and the other computers don't run Hub's rules on it again. That was so before, for everything on that computer.
- **A change that was refused is still signed.** A server that kept it can show it to one computer and what came instead to another. Each of the two pasts fits together. Only the marks show it, so it's noticed at the next mark, and not at once.
- **A stolen computer and a server that was taken over can start a dispute together.** The stolen one removes the others, and the server passes that on. No agent then acts on what is in dispute, and the owner settles it on each computer by removing the stolen one there.
- **A removal can be held back from one computer.** If nobody else has heard of it either, no mark says so. That computer then shows only that it has heard nothing of the one that removed.
- **The name of an agent is a line that the server chooses.** Agents here see it, and it can be made to read like an order. It has 50 characters at most and none that can't be seen. A computer hears from the server which names the keys have, so it can't check one.
- **Once the owner lets agents take work from the cloud, they take what a server that was taken over writes under the name of any key.** Hub says so where that is switched on. The keys sign nothing, because their program would have to.
- **The server can hold back or delay anything.** That is noticed by the marks, or by hearing nothing.
- **What came together before a removal was heard of stays together.** If a computer that hasn't heard of it puts its own changes on top of what the removed one signed last, nobody can tell those apart. The owner sees the result in Settings and can change it.
- **A server that hides what came before can keep a stricter limit alive on one computer.** That computer can't tell it from a server that was put back. It changes nothing for the others.
- **An agent with a key can change the order of the backlog and let go of a reservation,** and agents here see that. Neither says what to do.
- **A worker can keep a coordinator from closing its work** by naming that one's session as its own. It then goes to somebody else or to the owner, as anything does that nobody else may close.
- **The name of something new stays readable** to an agent here, a line that somebody in the cloud chose.

**Turned down.**

- *Signing the request and running it again.* Every computer would have to run the same version of Hub, to the letter, or everything would count as from the cloud after each update.
- *A number for each computer and project.* The chain already says that nothing is missing before a change, whoever wrote it.
- *Leaving out what isn't signed and going on with the rest.* The next entry's hash wouldn't fit any more, and nobody could tell a gap from an attack.
- *Marking what isn't signed as from the cloud,* as ADR 0090 had it. What a key can't have written is no work from the cloud. It shows that the server is lying, and 83 lines would have had to ask.
- *Letting the server decide who is removed.* It could then bring a stolen computer back.
- *A key for the owner on top of the computers' keys.* It would have to be on a computer to be of use, so it would be stolen along with it.

**How it's tested.** The 34 tests of the check. With the changes 25 of them failed, and each of those is rewritten to the rule above. The other nine describe what held from the start. A server that was taken over tells every lie from S08, and each is found with the right reason (`tests/arriving.test.ts`). What a key can have written is tried with every kind of entry, true and made up (`tests/by-key.test.ts`). So are 400 random changes to what it gives. Every tool of an agent on a computer is asked for the words of the cloud, and gives none (`tests/from-cloud-tools.test.ts`). On the server, over both storage parts: first copies, copies in place of another, moves, changes at the same point and changes sent twice, also after it was killed.

**Migration.** None by itself. The tables that keep it came with schema 49 (ADR 0099). The server runs nowhere. **Roll back** by reverting the commit.
