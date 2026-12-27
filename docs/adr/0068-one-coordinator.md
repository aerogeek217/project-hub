# 0068 · One agent finishes what the others did

Accepted for B138 (W25), with H36 and W03. Changed for B155 (PH-65): who looks first at Checkpoints, who names a reviewer, and what an agent's close needs there. And for B156 (PH-67): the coordinator waits for a separate checker. Builds on ADR 0043, 0044, 0051 and 0061. Amends ADR 0066: with schema 37 the build before no longer opens the catalog.

**Problem.** In Delegated any agent with full access can close what another did. The owner wanted one agent they trust to do that, for a project or for all of them. In their words: "if I want to do a specific package of work and walk away, I could do that without changing project settings." A reviewer named on an issue doesn't give them that, because it holds for one issue at a time.

At Checkpoints finished work first went to the owner even where they had chosen a coordinator. So small internal work filled their Inbox, and no agent could tell before it started who would check it.

**Decision.**

- **The owner chooses an agent by the name of its access,** under Who approves finished work, for all projects or for one. Where they chose one, only that agent or the owner finishes what others did. Others can still send it back. In Hands-on only the owner finishes work, so there is nobody to choose.
- **A work session can have work of its own:** one epic, or up to 20 issues, with a coordinator and a level. For that work the session wins while it is open, also while it is paused. Everywhere else the project stays as it is.
- **One function answers who may close and at what level** (`levelOf`, read by `agentMayClose`), and every way to Done goes through it. What a session changes depends on the clock, so everything that asks has to say what time it is.
- **The coordinator finishes nothing it did itself.** That goes by its name, in every session and under every access of that name. In Delegated it can say that a helper did it, and Hub takes its word and shows it.
- **When Hub hasn't heard from it for four hours,** what others finish is the owner's. It is counted and says why. The coordinator can go on once it is back. Hub remembers when it last heard from each remembered access, in the profile and not in the catalog, so a restart changes nothing about who is there (B89).
- **What waits for the owner when a session ends stays theirs** until they answer: what the coordinator did, what it left to them, work with a problem somebody reported, and what a silent coordinator never came for. They were told that these come to them, so nothing may leave their Inbox because a clock ran out. What an agent still had to check follows the project's settings again. Hub works that out from the history and stores nothing for it.
- **At Checkpoints the coordinator looks first too** (B155). It closes what is small and internal, and passes on the rest. The owner sees visible changes a little later, and relies on its judgement about what is small, since Hub can't tell. Hub still brings them work with a concern, what they marked, the last piece of a requirement and what the coordinator did itself. Where they chose nobody, the agent the work names looks first in the same way, or else the owner has it.
- **Where the owner chose a coordinator, an agent named as reviewer looks first and passes the work on.** It never closes it. Its yes goes to the coordinator at both levels, and to the owner while that one isn't there.
- **The coordinator waits for that one** (B156). The owner wants a separate checker to look before the coordinator merges and closes. Its row says to wait while Hub hears from the checker, and to go on once Hub hasn't for four hours. Hub doesn't refuse an earlier close, because the owner trusts the agent they chose.
- **Only the owner or a coordinator names a reviewer, never the agent that does the work** (B155). The coordinator is the one the owner chose, or where they chose none any agent with full access that doesn't do that work. Every way to set one asks the same function. An agent that names a reviewer and then takes up the work itself loses that name when it begins, since no rule on one write can see what comes later. An agent the owner named stays until they change it, or it takes itself off.
- **Checkpoints has the rules of Delegated on whose work it is** (B155). Everyone who sent the work, reported on it or handed it on in this round did it, a session is one agent under any access, and an agent's close needs a note. Before, only the last to work on it counted at Checkpoints, so an agent could build something, hand it on, have itself named and close it.
- **At Checkpoints a reported problem stays the owner's until they answer** (B155), also when the coordinator sent the work back and the next review doesn't mention it. In Delegated the coordinator checks what comes back, as before. The owner checks more at Checkpoints, and a worker that leaves its own problem out would otherwise get past them.
- **The replies say who will check the work and why, before it starts** (B155). They ask the function that a review goes by, so they say nothing else than what happens. Nothing is stored for it.
- **Finished work is always somebody's.** Hub works out who has what names an agent to check it, whether that was asked or the work was only moved to Review by hand: the coordinator, or where nobody was chosen the agent it names, else another that may finish it, and when nobody is there the owner, where it counts. An agent whose access has ended, or that Hub hasn't heard from for four hours, isn't there. It comes first again once it's back (B89). An epic with everything done that other work comes before is nobody's until that is done, since not even the owner can finish it.
- **Starting a session says what still comes to the owner,** and that finished work does too when Hub stops hearing from the coordinator. It names the issues they marked to check themselves, those that may be the last for a requirement, and an epic they check all of, which the session changes, and counts the checks that wait already. The usual choices are made. The length isn't (W15), and 2, 4 and 8 hours are one press away.
- **Once it has ended, one place says what the agent finished and what waits:** the last work session in the project's Details. A line above the Inbox leads there for a week, until the owner hides it or starts another.

**What stays as it was, and the owner should know.** A bug they filed by sending work back still closes when an agent says that it's fixed. While any part of a project is left to agents, Hub picks some of what agents close in it for the owner to look at, and in other projects none. The work of a session can't be changed while it runs: finish it and start again.

**Migration.** Schema 36 to 37. No table changes and nothing is converted. The number makes an older build refuse the catalog, which it couldn't read, instead of failing on it. Hub takes a backup first. Agents get tools level 26. B155 changes no schema and stores nothing new. It takes tools level 28, for the field in `groom` and the topic of `standard`. From the update on, finished work that waits for the owner at Checkpoints is in the `queue` of the coordinator they chose as well, which may close it if it's small. An older connector gets the same rules, and `whoChecks`, from the app.

**Roll back** with that backup and the build before it, which ignores `heard-v1.json` in the profile. What was written since is lost. To stop using it without going back, choose Any agent with full access in Settings and Same as my other projects in each project, and finish the open session.

**Rejected.**

- Taking the reviewer of an issue as the one who closes it where the owner chose a coordinator. It would be a second way to say who finishes work.
- Keeping who files or claims work from ever doing it once it has a reviewer. Agents file what they find and then do it, and that is fine as long as they don't choose who checks it.
- A field in `issue` and `claim` for the reviewer. Those who call them mostly do the work. A coordinator has `groom`.
- A right in the access itself. The owner chooses for each project, and changes it without giving out a new key.
- Storing whom a check waits for. It would be wrong as soon as the clock or a choice changes it.
- Changing the work of a session while it runs. What agents were told would no longer hold, and the end would mean something else for each issue.
- A length that is filled in, for the reason in ADR 0061.

**What can still go wrong** is in SECURITY, under What can still go wrong at any level. The most important: two agents that the owner gives the same name are one agent to Hub, and a program that runs as the same user can read the access of another and act in its name.
