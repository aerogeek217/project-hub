# 0066 · Five pages, one frame

Accepted for B125 to B136 (W21 to W24), with H23, H27, H33, H36, H40 and I01. Replaces the header and the first screen of ADR 0044 (B58) and all of ADR 0031 but the change to several projects. Amends ADR 0064 on what agents' ideas do.

**Problem.** The owner called the interface a hot mess: too much text on one screen, links that jump around the page, hard to navigate while keeping an overview, no way to filter what is shown, and too hard to find an issue. Every wish got a page or a section of its own, and each opened in place of the one before.

**What the owner decided on 23 December 2026,** from boards they could click through.

- Five pages: Inbox, Agents, Issues, Projects, Messages. Hub opens on the Inbox. Everything else folds into these five or moves out of sight. Nothing stored is deleted.
- A list stays beside what is open. After an answer the next one opens. What stops an agent comes first.
- One choice of projects, one or several, filters every page.
- Issues work as in Jira: a list with filters, a board, a backlog in order, and epics. Agents' own issues are hidden behind a switch.
- An idea is an issue that isn't planned. An agent's idea goes to a coordinator first, and only what the coordinator passes on reaches the owner.
- Each agent shows its model and who coordinates it.
- An issue named in a chat links to Hub. Desktop chat apps first.

**Decision.**

- **The frame came first, and pages moved into it one by one.** Each old page worked inside it until its replacement was there, and B136 took out what was left of them. There never was a switch between an old and a new interface: it would have meant two navigations and every browser test twice.
- **The owner tries each of the three parts before it is merged.** Hub is in daily use.
- **No schema change,** but for the one coordinator (ADR 0068), which takes schema 37 and which the build before refuses. The other parts leave out a new field that would need one, or keep it in the profile.
- **Navigation stays in memory.** There are no URL routes, so the desktop's navigation lock is unchanged.
- **The filter hides, and says so.** A page that leaves something out because of the choice of projects says how much. Only the owner changes the choice, in the bar or with a count on a project's card, and the page of a project is about that project whatever is chosen, which the bar then names in place of the choice. Nothing that needs the owner is ever left out without a word: every kind of need has a place in the Inbox, and the type check fails when one has none.
- **A requirement can be drawn as an epic,** and is grouped under its area. The requirement and its criteria stay records of their own (ADR 0044). It is never met because its issues are done.
- **Model and coordinator are for display.** The model is the agent's own word. Neither gives a right.
- **A coordinator may merge, park or drop an agent's idea** in Checkpoints and Delegated, with a reason, and the owner can put it back. In Hands-on it only advises. Accepting stays with the owner. Another session of the same name is another agent here, since the owner runs one app with many sessions. While nobody else is there, one quiet line counts the ideas that nobody has sorted.
- **A link from a chat goes through this computer's own web address,** `http://localhost:47800/PH-48`. The owner tried both ways on 23 December 2026: the Claude desktop app shows a link to another program's own address as plain text, and this one as a link. The browser opens it, Hub answers with one fixed page and comes to the front with the issue. It works only while Hub runs, and the owner can turn it off.
- **A link only opens.** It carries an item key and nothing else, and never answers, changes or starts anything. Hub answers only on this computer, says the same whether or not the key exists, and ignores requests that come from a web page. Hub still opens no address that an agent gave.

**Rejected.** An address of Hub's own, such as `projecthub://`, since the chat app doesn't show it as a link. A page on the web that leads there: it needs the internet and something to host. One backlog across projects: order is kept for each project, so with several chosen the backlog is grouped. A button that opens the address of a preview an agent built: it stays text to copy. A file does open since B140 (ADR 0069). A column for the goal of a project: the first line of the brief does it.

**Tests.** A browser test goes only when what it covers goes, and the pull request names what replaces it. None is skipped.

**Roll back** with the build before, and since schema 37 with the backup made before it as well (ADR 0068).
