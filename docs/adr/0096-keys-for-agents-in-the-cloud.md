# 0096 · Keys for agents in the cloud

Accepted for B105 (PH-22), with A05, A06, S07, S08 and W03. Builds on [ADR 0094](0094-the-light-server.md) and [ADR 0095](0095-how-a-computer-joins.md), and settles what [ADR 0090](0090-sync-through-a-light-server.md) left open about names, waiting and calls that were cut off. **Hidden in the app until B106,** since no project can sync before that, and the server runs nowhere before B107.

**Problem.** An agent in the cloud has to find work, take it, report and hand it in while every computer is off, and another one has to coordinate. Neither may do what is the owner's, nor see a project it isn't for. The programs these agents run in can send a key and call tools by MCP, and nothing else can be asked of them. The owner has to be able to make such a key without knowing how it works, and to notice one they didn't make.

**Decision.**

*The key*

- **It is made on the owner's computer,** 256 random bits as `hub_…`, after a native prompt. Only its SHA-256 goes to the server, in a signed message. The window gets the key in one answer and shows it until the owner says they have it. No file, log or later answer has it.
- **An answer that got lost costs nothing.** The computer keeps the key in memory until it knows what became of it, and the same request again uses the same key.
- **Projects, a level and a last day** are chosen for each key. The last day is 90 days ahead unless the owner picks another, up to a year, and ends by the computer's clock. At most 100 keys are in use and 20 made within a day, so none can hide behind hundreds. The list has all in use and the 100 newest that are over.
- **Revoking counts at the next call,** and for one that is on its way. Whoever has a key could send all but the end of a call and hold that back for minutes, so the server looks at the key once more when the rest took longer than a second. Replacing ends one key and makes another with the same name in a single step, so there is no moment with both or with none.
- **No two agents share a name.** The server refuses a name that a key in use has, whatever its case, spacing or width, and Hub also refuses one that an access on this computer has, both ways. Names that are only in a project's history aren't refused, since a new key with an old name is held to more and not to less. Accesses on *other* computers aren't known here before B106.
- **Every joined computer shows a key it didn't make** beside every page until the owner says it was them, as it shows new computers. Also one that is over by then. One made here counts as known once the window has shown it, so a key that nobody saw comes up as new. A computer that was removed remembers what the owner knew, so what came while it was out is new when it joins again.
- **It can be limited to Claude's connectors.** Hub has one box for that, with the two address ranges Anthropic publishes for connectors. The server takes any ranges. No page says from which addresses a Claude Code session in the cloud calls, so Hub says to leave it off for every other app.

*The way in*

- **One address, `POST /mcp`,** with the key as `Authorization: Bearer`, for every project of the key. No session with the server, no stream and no sign-in page. It speaks the MCP revisions 2026-07-28, 2025-11-25, 2025-06-18 and 2025-03-26. A request from a web page is refused by its `Origin`.
- **With one project nothing has to be named.** With several, the call says `projectId`, or names an item by its key. `projects` lists them.
- **The rules run where the project is,** and the way in only checks the key and finds the project, since a host may give it a few milliseconds.

*What an agent there can do*

- **A level opens a list of tools and no more,** in `packages/core/cloud.ts`. What is new in Hub stays closed in the cloud until somebody adds it there. Read finds and reads. Work also claims, reports, hands in, asks, files and talks. Coordinate also has `desktop` with the method `work`, for 26 named actions, and `groom`, `project` and `schema`.
- **Coordinate counts as full access for the rules, and gets less.** The rules already know what an agent with full access may do with work, and what stays the owner's. The list takes away what such an agent on a computer does to the project itself.
- **One key is one agent, and so is one name.** What was done with a key, or under its name, is never reviewed or closed by it, in no session, and `doneBy` for a helper is refused. That goes for an epic as for an issue, for all it noted since the work was last Done, and for a step it finished or reported on. A name is the same in any spelling, by the rule that keeps two agents from having one. For agents on a computer it stays the exact name: random tests showed that the looser rule let one take back what another with a similar name had set. A session ID used with two keys makes those two one agent as well. So a coordinator and its workers need separate keys.
- **Messages, what an agent has dealt with and what it said of itself** are in the project's store on the server, by the same rules as on a computer.
- **The same write again counts once.** An app gives up on a call after a minute, and the agent then sends it with another request ID. The same write of the same session within three minutes gets the first answer and a word that it does, also when several were cut off at once. An ID that was answered that way is good for nothing else for a day. What only adds something, such as a note, a question, a report, a step or a message, always counts once, whatever happened in between, since nobody says the same twice in three minutes. What sets something, such as a claim, a hold, a return or the order, runs again as soon as that has changed since, whoever changed it: returned, handed in again, returned once more. Then the revision it comes with decides, as for any other write. A note changes nothing about an issue, but it can end what the issue waits for. What does no harm a second time, such as following a topic, is simply done again.
- **Nothing wakes an agent there.** A call never waits. The guide says to look with `queue`, and what to do when one can't come back.
- **The guide begins with what is different in the cloud,** and leaves out what isn't there: pictures, the command that waits, links. It is made from the guide for a computer, and a changed text stops the build of it rather than leaving something false.
- **The owner's rules aren't on the server yet** (B106). `rules` says so, and what to ask the owner about meanwhile.

*In Hub*

- **Keys are beside the access of agents on this computer,** on the Agents page under Agent access, as the owner decided on 24 December that everything about working with agents is in one place. Settings has a link.
- **For each app, Hub shows where the key goes, how to check that it works and how to replace it,** as the owner decided on 26 December: a connector on claude.ai, a Claude Code environment in the cloud, Claude Code on another computer, Codex, Antigravity, and any other. The text to copy has the key only right after it was made, and only where the app keeps it in a file of its own.

**Turned down.**

- *Signing in with OAuth.* It needs a page to sign in to, which ADR 0090 turned down. claude.ai takes a key in a header.
- *An address for each project.* A connector would be needed for each, and an agent that coordinates two would have every tool twice.
- *Making the key on the server.* It would be in an answer that passes the host.
- *Holding a call open until there is news.* It would keep the project in memory, which costs on Cloudflare, and a program gives up after a minute.
- *Letting a coordinator check its helpers' work,* as Delegated allows on a computer (ADR 0065). Hub there started both sessions and knows them apart. Here a session is what the agent says of itself.

**Known limits.** A claim stays when its key is replaced, so the new key can take that work once the claim has run out, at the latest after four hours, or when the owner takes the work back. Hub's question before replacing says so. Letters of another alphabet that look the same make another name. Whoever has a key can take part under its name until it is revoked, and `last used` is to within a minute. The steps for each app come from its documentation in December 2026 and weren't tried in the apps, except that a connector and a Claude Code session in the cloud were tried with the service of B101. Codex in the cloud doesn't say how it takes such a server, so Hub shows Codex on a computer.

**What B106 has to do.** Send a project's messages with its first copy, and pass on to computers what is said in the cloud. Tell the server the names of agents on computers and who is there. Send the owner's rules and Pause all agents.

**How it's tested.** The rules on both storage parts, each level against each tool and each action that isn't for it, one by one. Random work of the owner and two agents, messages included, done once on a computer and once on the server: the same history, the same answers and the same record of who was given what after every step. The app's code against the server's over HTTP. An agent that built none of it tried to break it, and found what this record says about calls held back, writes cut off side by side, epics, steps, spelling and what counts as new. Each of those has a test, and taking the protection out makes it fail. The two official MCP clients, of the revisions 2026-07-28 and 2025-11-25, by hand. Cloudflare's own local runtime. The screens in the browser against a made-up desktop.

**Migration.** No schema change in the app, and the tools for agents on a computer stay as they are. `server.sealed.json` has three more lists, and a file without them is read as before. The server makes its new tables by itself. **Roll back** by reverting the commit. The build of B103 can't read a file with the new lists and takes it for none, so a computer joins again. That build was never released.
