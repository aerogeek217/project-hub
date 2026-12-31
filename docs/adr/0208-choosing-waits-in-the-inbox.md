# ADR 0208: What an agent needs chosen waits in the Inbox

B236, PH-183. Changes when a folder or file window opens in [ADR 0032](0032-owner-inbox.md).

When an agent needed a folder that only the owner can choose, the system's window opened at once. On 30 December 2026 five chats asked for one, so five windows opened, most of them on top of each other. None said which project it was for, and the owner closed them all.

**Decision.** An agent's request for a folder or a program waits in the Inbox like its other requests, with the project's name where there is one. **Choose…** there opens the window, and the window's title names the agent and the project. This covers linking a folder or repository, changing a link, a scan, and a program for a shortcut. When the owner asks for something themselves, the window opens at once, as before.

- **One at a time.** Every window that the owner answers in goes through one queue in the main process: Hub's questions, and the system's windows for folders and files. The next one opens once the one before is closed.
- **Closing it decides nothing.** The request goes back to the Inbox, until the owner denies it or its ten minutes are over.
- **One round.** After the choice Hub shows the folder or program and asks once more, right away. It doesn't send that question through the Inbox again, because the owner is still there. Any later question for the same agent waits in the Inbox.
- **Nobody waits for it.** While an agent's scan or shortcut waits in the Inbox, the owner and other agents can go on scanning and using shortcuts.

The agent still sends no path here and learns none before the owner has chosen. If its access ends or the owner pauses agents, the request ends, and a choice made in a window that is still open isn't used.

**Considered.** *Only a name in the title.* Five windows would still open over whatever the owner is doing. *Sending the second question through the Inbox too.* It is safer by nothing, since the page can't answer it either way, and takes two more clicks.

**Tradeoff.** An agent waits longer for a folder, up to ten minutes, and then asks again. For its own project's Git repository it needs no window at all (ADR 0207).

**Going back.** The previous build opens the windows at once again. Nothing about this is stored, so there is no schema change.
