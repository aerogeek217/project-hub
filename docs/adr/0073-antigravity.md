# 0073 · Antigravity beside Claude Code and Codex

Accepted for B147, with W24, H19, H29, H32 and A04. It follows ADR 0035 for sessions and ADR 0038 for setups.

**Problem.** The owner also works in Google's Antigravity. Its agents can start MCP servers, but nothing in Hub said how to set that up, and a call that waits for the owner outlasts what Antigravity allows. Its sessions didn't show at all.

**Decision.**

- **Connecting works as for the others.** Set up offers Antigravity, for the whole app or for one folder. Hub shows the text for `mcp_config.json` and the owner pastes it. Hub never writes into Antigravity's files.
- **A call answers within 150 seconds,** because Antigravity gives up after 180. Only a call that can wait for the owner can last that long. It then gets `waiting` with what to do, and stays open in Hub.
- **The same call again starts nothing** while the first one is open, whether or not that has said `waiting`. Both get the same result, so the owner is asked once. A result that nobody was there to hear is kept for ten minutes and handed out once. The reply to the later call says that it's the result of the request made at that time, and that nothing was done anew. After that the same call is a new request. It counts as the same for the same conversation and input, whatever its outer requestId.
- **Calls go to Hub one after the other.** A review that takes long isn't overtaken by the release sent after it. `waiting` counts as an answer, so the next call then has its turn. Only a ping, a list of the tools and a repeated call don't wait for one. For the other programs, whose setup names no limit, the client reads the next line only after its answer, as it always did.
- **Requests that wait leave room for others.** Hub takes 16 connections from one access. One client leaves four requests open and refuses the next as `busy`, with the reason in words. Hub itself refuses one that can take minutes while 12 calls of the same access are open, whatever program sent them. So reads and work on issues always get through.
- **The conversation is the session.** Antigravity names its first conversation with each call. The client takes that for Hub's session, so a session on Agents and the agent that wrote in Hub are one row. A session is never matched by a name that Hub made up for it, after its folder or its program. That now holds for every program.
- **The client answers what it doesn't know with an error** and goes on, also before the start of the protocol.
- **Sessions come from Antigravity's hooks,** which are documented: `SessionStart`, `PreInvocation` and `Stop`. The owner ticks a box and pastes the lines into `hooks.json`. Each hook runs `hook.cjs antigravity <folder>`, which writes one small file. At the start and before a call of the model everything in the answer is optional, so it is `{}`. At a stop Google requires a `decision`, and any but `continue` lets the agent stop, so it is `{"decision":"stop"}`. No hook on a tool, so Hub can't hold up, allow or refuse one.
- **A session works from a call of the model until it stops.** With `fullyIdle` false, the stop only ends the turn, and what runs in the background goes on. So the session still counts as working, and so it does when a helper calls the model after the stop. No hook says when a command in the background ends, so when the session doesn't take that up, it shows as working with how long it has been quiet, for an hour at most. A start alone is no work, and what was before it no longer counts. So a session that is opened again shows as idle until it does something.
- **Little is kept, and not for long:** the conversation's ID, the folder, the model and times, in at most 200 files for a day. Never a prompt, a tool's arguments, an error or where the transcript is.
- **Turning it off is enough.** The hook writes only while Hub's folder for it exists, which Hub removes with the tick. Lines left in `hooks.json` then do nothing. Links to its sessions that the owner made go too, because each holds a conversation's ID.
- **Hub says what it can't see:** a session's title, and when it waits for the owner. The name is the folder's. After an hour without a sign Hub says that it doesn't know, since nothing tells it that Antigravity was closed.
- **The page is called Agent sessions,** and the notice about `~/.claude` and `~/.codex` stays as it was, because what it allows didn't change.

**Rejected.** Writing the entries for the owner, with a preview and a backup: ADR 0038 and H32 say that Hub changes no file of another app, and one exception would need the owner's decision for all three. Reading Antigravity's own folder or database: undocumented, and it holds the conversations. A hook on tools to see when a session waits: Hub would stand in the way of every tool, and a hook that asks can't tell what the owner did. A link to a conversation: none is documented. `timeoutSeconds` in the setup in place of 150 seconds: an older version may not know it. Letting later calls go ahead of a long one: writes change places, and one agent can use up every connection of its access.

**What was tried.** Hub was built against Google's documentation of 24 December 2026, with a made-up client and made-up hooks on Linux. Since then the owner has used it with an installed Antigravity, and its sessions show in Hub. That still leaves open:

- that its app, its editor and `agy` all read these two files, and take their paths on Windows from `%USERPROFILE%`, which the documentation doesn't say,
- that the hook's command runs in `cmd.exe` on Windows, where only its text was checked,
- which entry counts when a folder and the whole computer both have one named project-hub,
- whether conversations share one server. If they do, one that waits for the owner holds up the others for up to 150 seconds,
- whether `SessionStart` comes again when a conversation is resumed. The documentation only has it for a new one.

**Migration.** None. The catalog and the tools stay as they are, at schema 37 and tools level 27. Roll back with the build before, and take the project-hub parts out of the two files. What is left in the profile, `antigravity-v1.json` and the folder `antigravity`, is read by nothing.
