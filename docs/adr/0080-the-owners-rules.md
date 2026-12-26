# 0080 · The owner's rules reach every agent

Accepted for B156 (PH-67), with P01 and A04. Extends ADR 0043 and 0065.

**Problem.** An owner had agreed with their agents how they work together, and how one checks what another did. That was written down in one project, so agents elsewhere never saw it. Hub's own guide says how to use Hub and not how to work for this owner. And Hub calls all text that it returns data, so an agent had no reason to follow any of it.

**What the owner decided on 24 December 2026.**

- The rules are kept in Hub, and in no repository of their own.
- A project or an issue can change what agents may do and what they must ask for. Only the owner makes it looser. What agents may never do can't be changed by a project or an issue.
- Everything about working with agents is on one page on Agents: the rules, the documents, "Running work with agents" and the saved workflows. The last two have no entry of their own in the menu.
- What the owner tells a coordinator, a worker and a checker comes from their documents. A separate checker looks at finished work first, and passes it on or sends it back. The coordinator then merges what passed, runs the checks and closes it.

**Decision.**

- **Three kinds of text.** Shared rules, for every project, and rules of one project have the same four parts: Never, Ask first, May do without asking, and Also. The shared ones have up to 1,800 characters together and a project's 900. Documents are longer, up to 50 of them with 30,000 characters each, and say in one line when to read them.
- **What counts.** A project's rules count over the shared ones, except over what is under Never. An issue can ask for more care. It allows more only when the owner said so, in an answer to `decide` or to the agent, because agents write in issues too. Rules open nothing that Hub refuses. Where a rule and Hub's guide disagree on how to work, the rule counts. How to use Hub is for the guide.
- **Only the owner writes them,** in Hub's window, over a channel of its own that no client method reaches. An agent suggests a text with `suggest`, and nothing changes before the owner's yes. A late yes changes only the parts the agent had changed.
- **Every version stays.** One table of its own (schema 40) takes entries and refuses to change or delete one. Going back to a version saves its text as a new one.
- **They come by themselves, three times over.** First as a program connects, before the guide. Then whole with the first reply of a session, since many programs cut the first text or don't show it, and with every `standard`, since several agents can work in one session. And again when they change. The shared rules and those of a project are spoken of each by itself, so that one that was taken back never sounds as if the other were gone too. The runner looks at an issue under the session of the agent that it starts. It marks its calls, and Hub gives it no rules and doesn't take them for the agent's. `rules` gives them at any time and opens a document. They stand at `rules` in a reply, and at `document` for one that was opened, and nowhere else.
- **Only what the owner approved on this computer is sent.** Hub keeps a digest of each text that counts in `rules-v1.json` in the profile, beside the database and not in it. Rules from a restored backup have none there, so agents get none of them. They are told that the owner has rules which aren't confirmed yet, and to ask before they change anything. That holds as well when older data takes the place of newer, for a document that was put away since, and for one that is missing. Where only the rules of one project wait, agents get the rest. No import brings rules.
- **One yes, for what it names.** The owner confirms once. The page lists every text that starts to count, each to open, with who wrote it last and from when, and what isn't there any more. **Use these rules** counts for that list and that wording, or for nothing. A yes to an agent's suggestion waits until then, because it would let text count that the owner hasn't seen.
- **One digest for each text.** The new one takes the old one's place before the text is saved. If Hub stops between the two, the owner confirms once more. The other way round, an old text could stay approved.
- **A document can be the message for a coordinator, a worker or a checker.** That mark is an entry of its own, with one document at most for each of the three. No agent can set or suggest it, or is told of it, and it is approved like a text. The message is the text of the document as it is now. Without one, while it is put away or until it is confirmed, it is Hub's own text. The owner copies it. Hub sends it to nobody, and the runner has instructions of its own, so nothing that somebody wrote gets into a command.
- **Saved workflows stay where they are,** in the journal of ideas, unchanged and with every version. The page shows them with who wrote each. They can get a new version, and can be the start of a document, which the owner then saves or not. There is no button for a new one any more: what is new is a document.

**Why a table of its own.** Workflows had versions already. But an agent with full access can publish one without the owner's yes, and it holds steps and no text with headings, lists and tables. Rules in the same place would have needed a second kind of right in it.

**How much of the first text is kept,** as looked up on 24 December 2026. Hub can't see what a program did with it, so the rules come first, the start fits in 4,000 characters with the longest rules there can be, and the first 512 make sense alone.

- Claude Code cuts it at 4,096 characters without a word, and versions before 2.1.296 at 2,048. It starts a server with the project's folder in `CLAUDE_PROJECT_DIR` ([documentation](https://code.claude.com/docs/en/mcp)).
- Codex asks to keep the first 512 characters self-contained, waits 10 seconds for a server to start, and names no variable for the project ([documentation](https://learn.chatgpt.com/docs/extend/mcp.md?surface=cli)).
- Antigravity may save the text to a file and show less of it at the start.

**What Hub can't make sure of.** That an agent keeps to a rule. Merging, deleting files and everything else outside Hub is up to the program and what the owner allows it there, and the page says so. A program that runs as the owner can change Hub's files, the database and the approvals together, as it can read its grants.

**Rejected.**

- *A file in each project,* such as `AGENTS.md`: Hub changes only its own files, and there would be a copy in every project.
- *The rules in the folder that Hub writes for agents:* any program can change that folder. Its README says where the rules are.
- *Rules in a project or among the workflows:* agents write there.
- *Only a pointer to the rules:* an agent that doesn't follow it works without them.
- *Turning saved workflows into documents:* agents may have written some, and nobody approved those as rules.
- *A question at every restore whether to take the rules:* the owner would say yes before reading them.
- *A yes for each text that came:* a restore can bring 50 of them, and the owner would press on. The names, dates and writers help them see what to open.

**Later.** Agents that work in the cloud will get the same documents, and nothing that comes from there is ever a rule on a computer ([ADR 0090](0090-sync-through-a-light-server.md)). Hub has to show what goes there before anything is sent (ADR 0064 says what leaves this computer).

**Migration.** Schema 40 adds one table and converts nothing. A snapshot is made first. A build from before refuses the newer data. **Roll back** by restoring the snapshot from before the upgrade with the build from then. The rules aren't in it, so export them first.
