# 0079 · Talk about an issue is on the issue

Accepted for B150, with W28, W12, W13, W21, W22 and W26. Changes ADR 0052 and 0059 for what is written on an issue.

**Problem.** The owner asked why talk about one issue stands among the topics of a whole project. A topic could be linked to an issue, but somebody had to remember that, and the issue only showed its title with a way out to Messages. A comment on an issue reached nobody. An agent at work heard of a message only if it read the feed.

**Decision, for the owner.**

- **Each question or remark on an issue is a small topic of its own,** with its replies, like comments in a document. One long conversation for each issue would need a state for every message, and an answer would end other people's questions too.
- **It needs only the issue and the words.** Its first line is its title. A question ends with one reply that is marked as the answer, and nobody has to close it. Whoever isn't helped asks again.
- **Messages keeps the topics about a project.** What is new for the owner on an issue is in For you as well until they have read it, with the number of the issue. What waits for them is in the Inbox, and counted only there. A search looks everywhere.
- **It stands apart from Activity.** One timeline with a filter would put questions between claims and progress. A question with choices stands with the messages too, read from its own record.
- **Approve waits for a question to the owner on the issue,** as it does for one with choices (ADR 0071).
- **The owner's box says who will see it.** That is whoever has the issue. Asking first about an idea goes to the agent that had it, on the idea.

**Decision, for agents.**

- **A question that names nobody is for whoever has the issue:** who works on it, or else who it's assigned to, or else anyone. That is worked out as it's read (`packages/core/issueTalk.ts`), so it follows a handover and a merge, and no address can be out of date.
- **Who hears.** Whoever is named, is replied to or started the topic. A remark is news for whoever has the issue, if it was written since they took it. Everybody who once wrote on an issue would hear too much.
- **They hear as they work.** The replies to `claim`, `progress` and `review` have up to three such messages under `said`, each once, since an agent may never read the feed. The first claim also gives earlier remarks. Old connectors get this too.
- **Little at a time.** `inspect` gives the five oldest open questions and the last three messages, cut at 300 characters. The feed has three rows for each issue and counts the rest.
- **A choice for the owner stays with `decide`,** so there's one way to ask for it. Starting a decision on an issue is refused in words that say so.
- **Hub says where a topic belongs** when it names only one issue, with the call that moves it. It refuses nothing, since a program can't tell for sure what a text is about.

**When the issue changes.**

| What happens | What becomes of its questions |
|---|---|
| It's closed | They stay open, for whoever did the work. An agent that closes it is told of them |
| It's merged | They show on the issue it went into, for whoever has that |
| Nobody will do it | They are over. One to the owner is over only if the owner dropped the issue |
| It's an agent's own step | They are on the owner's issue above it, as a question with choices is |
| The topic is shared | It stays on its issue at home. The other project sees no issue, and can link one of its own |

**Moving a topic** is one more entry, `move`, with the issue or none. IDs, numbers, authors, times and links stay, and nobody is told. The owner, whoever started the topic and an agent with full access can do it, so a coordinator can put old topics where they belong, and each can be moved back. An old topic that asked for a decision can be moved too, since it's there already. In the app Hub suggests an issue only when the topic names or links just one.

**A project that a topic is shared with** may have been given only what came after some message. The first line of the first message would then be the title, so it reads "Shared with your project" there.

**Measured** on made-up issues, in tokens at four characters each:

| What an agent reads | Most it adds |
|---|---|
| `talk` in `inspect` | 1,090 |
| `said` in the reply to a write | 901 |
| `talk` of an issue with 500 messages in 50 topics | 726 |
| The feed of whoever has that issue, and once more with nothing new | 919, 888 |

**Rejected.** Moving old topics by itself: Hub would guess, and the owner would look for them. Marks for open questions on the board: the Inbox has what waits for the owner. Refusing a topic of the project that names one issue: it may be about more. Following an issue, and moving several topics at once, can come later if somebody needs it.

**Migration.** Schema 41, with no table change, and nothing is converted. Topics stay where they are until somebody moves them. A build from before can't read a move, so the number keeps it out. A checked backup is made first. **Roll back** by restoring it with the build from then: what was written since is lost. Tools level 29. Agents have to be started again before they can write on an issue, and until then they get what is written there and can answer it.
