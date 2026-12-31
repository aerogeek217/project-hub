# ADR 0205: Hub's own questions have Hub's own window

B225, PH-180. Accepted. The owner saw the list below on 2026-12-30 and kept all of it.

Before something that only the owner may allow, Hub asks outside its page, so that neither the page nor an agent can say yes. Until now that was the message window of Windows, which looks like another program.

**Decision.** The main process opens a small window of Hub's own for each of these questions. All of them stay outside the page. None is dropped, and what each says and guards is the same as before.

- It is a separate window with a session of its own, in memory. It has no preload and runs no script, not even Hub's. Its content policy and its session let it load nothing.
- Each button leads to an address under `answer.invalid`. The main process stops that and takes it as the answer. Any other address is no answer.
- Titles and commands are text in it, with their lines and spaces.
- Cancel comes first and has the focus. Escape, closing the window, a crash and closing Hub all say no.
- Hub's main window does nothing while the question is there. No channel opens, reads or answers one.
- Cancel always shows. The button that says yes comes after the last line, so in a text that doesn't fit it can't be seen or pressed until the owner has scrolled to the end. A long text gets a wider window, as high as the screen allows.
- For the first half second a yes doesn't count, so a click that was meant for the page isn't one.

**The list**

| Question | Why it stays outside the page |
|---|---|
| Give an agent access, for an hour, until Hub quits or for good | An agent could let in another one |
| Allow a command that a Claude Code session asks for | It runs on the computer |
| Allow a scan, a shortcut to a program, a paid request or a provider's key | It reads folders, starts programs or costs money |
| Link, move or open a folder, but for the Git repository an agent links for its own project (ADR 0207) | It changes or reads files outside Hub |
| Link a private repository, save or remove a GitHub key | It uses the owner's GitHub account |
| Choose what is published, save or remove its key | It puts files on the internet |
| Join or remove a computer, leave the server | It decides who reads the projects |
| Make, replace or revoke a key for the cloud, or change its projects | It lets in agents from outside |
| Start or stop syncing, take a project back, choose a version | It sends or replaces a whole project |

A note that only says something, such as about a move of a folder that didn't finish, uses the same window with **Close**. The windows for choosing a file or a folder stay those of Windows.

**Tradeoff.** The message window of Windows needed no code. This one is about 150 lines, and a fault in it could show a question wrongly. It can't answer one by itself: that takes a navigation to a button's address in a window without scripts.

**Rollback.** Put `dialog.showMessageBox` back in `askOwner`. No data depends on it.
