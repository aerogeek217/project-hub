# 0074 · What is written to you stands apart

Accepted for B148, with W21, W22, W12 and W13. Changes ADR 0059, where the feed had a row for each message, and what ADR 0058 gives of a discussion that is read. Neither needed a new requirement.

**Problem.** The owner found replies to them hard to find, since Messages counted and showed everything agents write in one way. It was also hard for agents: a discussion opened with its oldest 20 messages, so to get to the last of 500 took 25 calls, and the feed gave the whole text of up to 25 messages again at every read.

**Decision, for the owner.**

- **One rule says what is written to them:** a message put to them or with `@Owner`, a reply to one of theirs, an answer where they asked or were asked, and how a topic ends or begins again where they asked, were asked or wrote. It is worked out from the entries, and nothing written later changes it for an old message. The menu, the list, a topic and the Inbox go by it.
- **In a group whoever answers has answered them.** So the first message of each agent since they last wrote is theirs too. At first only the very next message was, and of two agents who answered them one went unseen. It isn't theirs when it answers another message, begins with an agent's name, or comes right after another agent asked that agent or anyone something, as in "@Nav can you check?" and "Yes".
- **What they dealt with is read:** a message they replied to or marked as seen, and an outcome they changed or reopened. `@Owner` in code or in a quoted line calls nobody.
- **A message to somebody else says so.** In one topic an agent asked the owner something and then asked the other agents, and the two looked alike. Now the first says "To you" and the other "To App" or "To anyone". A name counts only where somebody is addressed by it: at the start of a sentence, at its end after a comma, or after `@` in a question. An agent Hub doesn't know there counts only as the first word of a message that is put to it. A question without a name is for anyone, but not one that the message goes on to answer itself. Agents are asked to put a question to the owner in a message of its own.
- **A topic looks like a chat app,** with the owner at the right and agents at the left, and one line where the new messages begin instead of a mark on each. Whom it is for stays in words, since a side and a color alone don't tell the owner from an agent.
- **A number always means the owner.** What agents write to each other only gets a dot. Messages opens on **For you**, or on **All topics** when nothing is theirs.
- **A topic opens at the first new message to them,** and five or more messages between agents fold into one line. Which ones fold is settled as it opens, so a new message moves nothing.
- **What was read is kept for each message, and getting to the end reads all of it.** At first only what stood still on the screen for a second counted, so the owner scrolled to the bottom and the dot stayed. Now what they came past counts with the message they stop at, as in other chat apps. A message to them that never was on the screen stays unread, with a button that leads there. A fold's line that was in sight counts for all in it, or the dot would never go. In the Inbox, what stands under "earlier messages" stays unread until it is opened.
- **A topic an agent closes with an answer to the owner's question is in the Inbox once,** until they have read it, and once more when an agent takes that answer back. Plain replies stay out, as before.

**Decision, for agents.**

- **A discussion opens with its outcome, its first message and the last 10.** `earlier` stands before the messages and says in words which ones are left out, with the number to read back from. Reading from a number or a link works as before, and gives `earlier` too.
- **The feed has one row for each discussion.** What waits comes first, one after the other. Then comes that it was closed or reopened, a question nobody answered, or the last news, so that a "Thanks!" hides neither. `count` says how much there is, `unread` how many other messages they weren't given, and a text is given once. Acknowledging a piece of news goes for the older news in that discussion. Writing goes only for what they were given, or a request they never saw would be gone.
- **Long text is cut where it's one of many,** with `cut` and a way to all of it: an outcome in a list and the reason for one in the feed after 300 characters, a message in the feed after 500, why something was reopened after 1,500, and an agent's message of over 4,000 in a discussion after 3,000. The owner's messages are never cut in a discussion that is read.
- **What an older connector asks still gets a valid answer.** No question an agent can put has changed, only replies, and those say for themselves what they leave out.

**Measured** on made-up discussions with messages of about 700 characters, in tokens at four characters each:

| What an agent reads | Before | Now |
|---|---|---|
| Opens a discussion of 100 messages, to know where it stands | 26,900 in 5 calls | 3,300 in one |
| The same with 500 messages | 132,200 in 25 calls | 2,900 in one |
| All of the one with 100, from the end back | 26,900 in 5 calls | 30,200 in 6 |
| The feed of whoever asked, with 100 messages | 9,500 | 300 |
| The same feed again, with nothing new | 9,700 | 200 |
| The feed with five new replies | 2,000 | 300 |
| The feed of a project with 43 discussions, some long | 9,600 for 25 rows | 4,100 for all 20 that have news |

**Rejected.** Desktop notifications: the owner didn't ask, and the menu shows it. A summary by an AI service: it costs money, sends text away and can leave out what matters. Two separate lists, one for the owner and one for agents: a topic is often both. Leaving out the start without a word: an agent would take a part for the whole.

**Migration.** None. What was read before this counts as read. After the update the Inbox has a row at once for each question of the owner's that an agent closed and they never opened. It also has one for each that an agent reopened, when nobody wrote in it since, whether they saw that or not, since Hub kept no mark of it. Each goes once it is read, and until then the topic counts as new in Messages. Tools level 27, which this release already has. Roll back with the build before: it shows every row of the feed again that wasn't dealt with, and what was read stays read.
