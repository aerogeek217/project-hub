# 0204 · One page for Settings

Accepted for B205 and PH-97. Changes where the settings of ADR 0073 (Antigravity) and B128 (links in a chat) are, and nothing about what they do.

**Problem.** Settings was a list of 17 buttons that had grown with each feature. It scrolled, four entries led to other pages and closed Settings, and going to another entry dropped a name that was typed. The seven lists of statuses and labels took more than a third of it, though they rarely change. What belongs to agents was spread over four entries.

**What the owner chose on 27 December 2026.** Of the layouts drawn for PH-97, the one with a menu on the left and one section beside it.

**Decision.**

- **Seven sections, all in sight.** Approvals and Agents come first, since they change most. The menu doesn't scroll at 1,280 by 720 pixels, also with text at 150%.
- **One section shows, and every one that was opened stays as it was.** Changing sections can't lose anything, so it never asks. Closing does, at the section it's about.
- **Two ways to save, as before.** Approvals and the lists change the catalog's definitions together, so they share **Save settings**. A switch or a key belongs to this computer and counts at once. Saving at once everywhere was left out: a removed status needs its replacement first, and that is one change with the rest.
- **What is set and what is looked at are apart.** The switches for sessions are in Settings. What each program reports, the other computers and the linked sessions are on **Agent sessions**, folded away.
- **What an app can do is a setting, and the app is a row in it.** The owner wants Hub to depend on no one agent app. So the settings are **Show sessions from** and **Answer permission requests in the Inbox**, and the desktop sends the apps that can do each, with their names, folders and setup. A new one is added there, and the window stays as it is. Only what an app really needs, such as a plugin or lines for its settings, stands under its own row. Claude Code and Codex had one switch together and now have one each.
- **Pages stay pages.** **Agent access** and **Agent sessions** are for work and not for setting something once, so Settings leads there with a button.
- **Import projects** isn't a setting. It's under **…** on Projects and in the search.

**What it costs.** Names from before, such as **Settings, then Session sources**, are gone, and an older skill file may still say them. The guide and the skill have the new ones.

**Security.** Nothing Hub may read, take or answer has grown. Reading one app without the other is possible now, Hub opens no file of an app that is off, and one that is supported later stays off until the owner turns it on. The first notice and the confirmations stay. **Going back:** an older build shows its own page again. `harness-local-v1.json` has a list of apps once only some are on. An older build takes that for no answer, reads nothing and asks again.
