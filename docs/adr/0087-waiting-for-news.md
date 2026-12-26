# 0087 · An agent can wait for news

Accepted for B180 (PH-85) and B188 (PH-101), with A04. Goes on from ADR 0053, 0056, 0058 and 0059, which had left out waking an agent.

**Problem.** Hub wakes nobody. A chat that has finished its turn hears nothing of what is written for it afterwards. So a coordinator looked every half hour on a timer. That used its plan also when nothing had happened, and finished work waited for up to half an hour.

**Decision.** Hub's client has a command, `wait`. An agent starts it in the background and ends its turn. The command asks Hub every 20 seconds and ends once something is new for that agent. An app such as Claude Code wakes its session when a background command ends. So the agent's own app wakes it, and Hub still starts nothing and sends nothing into a chat. Waiting costs no tokens.

- **It asks again and again, and holds nothing open.** So a restart of Hub, a pause and a computer that slept need nothing of their own: the next question comes 20 seconds later. In a project with 6,100 entries a look costs Hub about 2 milliseconds while nothing is written there, and up to 31 after a write.
- **News is what the agent would find in `queue`, `feed` and `discussions`,** by the same rules, since the same functions say it. The agent chooses among seven kinds: work to check, work sent back or given to it, reports to sort, the owner's answers, messages, what happens to the work it coordinates, and the progress notes there. The last two only come when it asks for them.
- **It compares.** What waits for the agent now is held against what waited at the place it has read to, which the history still gives. So it also hears of what comes to it with no entry about the work: the owner chose it as the coordinator or changed the level, for one project or for all, or another checker has been silent for hours.
- **Time counts as well,** for whoever waits for `work`: work that stopped (B163), can be started now, has a late report or runs out of time. An agent that no longer looks on a timer would hear of these from nobody.
- **It begins where the agent has read to:** a place in the history, one in the discussions, and when it looked. What came since then ends the wait at once. It prints them when it ends, so nothing is lost between two waits. Without them it first tells what waits now.
- **Or at this moment** (B188). A coordinator that starts anew knows no place, and in a busy project some 250 things wait. `--after now` tells only what comes from then on, and what waits stays in `queue` and `feed`. The moment is the one in which the command started, not Hub's first answer, so nothing is lost while Hub is closed. Hub turns the moment into the places there, since it has the times. It looks back from the newest entry to the first that is older, so that costs little in a long history. An entry with a time that hasn't come was written while the clock was ahead, and counts as older. If the clock was set back after the start, nobody can tell what is new, and the agent gets what waits. Whoever would rather read in Hub starts the command first and looks then, or something could come in between.
- **After the first news it collects for a minute,** and the same thing by the same agent on the same work is one line with a count.
- **What the agent wrote itself is never news.** Here that goes by the session, and another session of the same name is somebody else. What was sent back, or answered, is for the session that had the work or asked. Once Hub no longer hears from that one, it is for any other of its name, since nobody else would be told. In the feed and the queue it goes on going by name.
- **One line says what, which work and who.** No title of any work and no text of others is in it, since it goes into a chat without the agent having asked for that text. It says that it is information and no instruction.
- **Reading this way marks nothing.** Nothing counts as given to the agent or dealt with, so it finds all of it when it looks.
- **An agent that waits counts as there,** for what waits for a coordinator (ADR 0063), because news does reach it. The command ends by itself when the shell that started it, or the program above that, is gone. It ends after four hours, or after the time the agent sets, up to a day.
- **In a pause nothing is news.** The agent couldn't act on it, and hears of all of it afterwards.

**The access.** The command uses the one that the agent has. Its command line names the file, never the secret, and refuses a word it doesn't know without repeating it. Hub answers nothing that the same access can't read with its tools. An access that only reads is refused, as by `feed`.

**It is no tool.** An MCP host waits for a tool's answer and gives up after minutes, and the agent's turn would go on for as long. So the command isn't in the list of tools, and `standard` with `topic: "waiting"` gives it ready to use, for whoever asks. Hub doesn't show these questions in the list of what agents asked for, where each one that waits would fill three rows a minute.

**Memory.** It runs for hours, several at a time. So `client.cjs` loads only what was asked for, the connector or one command, and this one uses no library. One takes 16 MB of its own in Hub's runtime on a Mac, and would take 26 with the connector's.

**What was looked at instead,** in December 2026:

- **Claude Code's channels** can put a message into a running session. They are a research preview, a server of one's own needs a flag that is called dangerous, and the documentation doesn't name the desktop app.
- **Messages between Claude sessions** do wake one that is idle, but only a Claude session is documented as the sender.
- **`codex queue`** can wake a Codex chat from outside, but Hub would have to start a program that uses the owner's plan. The owner decided on 25 December 2026 that Hub doesn't wake Codex chats itself, so it still starts nothing (ADR 0065). A coordinator can run that command itself. A success from it doesn't prove that the chat woke.
- **Antigravity** documents no way in from outside that fits. Its agents may be told when a command they started ends, which would make this one work there too. That isn't documented and wasn't tried.

**Rejected.** Hub keeping the question open until there is news: it would hold one of the 16 connections of an access for each one that waits, and need care for a restart, a pause and sleep. A timer in the agent: that is what this replaces. Printing the texts: planted text would reach a chat that asked for none.

**What can still go wrong.** The app decides whether the end of a command wakes the chat. Claude Code can stop background commands of an idle session when the computer runs out of memory. The command then ends without a word. A message put to a name wakes every session of that name that waits for messages. What was left out with `--for` isn't told later, but for messages. The level for all projects is in no history, so Hub remembers its last changes only while it runs: one from before a restart wakes nobody. Half an hour in which nobody works counts from when Hub is open and the computer awake. So after a restart or a sleep, work that had stopped is told once more, also with `--after now`, unless the agent acknowledged it. Hub can't tell whether anyone heard of it before, and once too often is better than never. And for an access that isn't remembered the command can't tell one that has ended from a Hub that is closed, so it waits until its time is over.

**Migration.** None. Tools level 37, and 39 for a wait from this moment on. A Hub from before refuses the question, and the command says so and ends. Roll back with the build before.
