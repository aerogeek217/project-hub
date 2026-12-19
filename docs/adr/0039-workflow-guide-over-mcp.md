# 0039 · The workflow guide over MCP

Accepted. Implemented in B45. Covers H31 and H32, with A04 and H16. Amends ADR 0037, whose README.md was the only place the full agent workflow was written down.

ADR 0037 made the context folder's README.md the guide an agent is pointed at: how work is organized, how to start, the tools, the issue standard, what the owner sees and the rules. An agent connected through Hub's MCP or CLI client got only the issue standard, so it needed the folder too, although its tools already give it the folder's live content: `projects`, `project`, `list`, `inspect` and `queue` read what NOW.md and context.md summarize.

**One guide, two forms.** packages/core keeps the guide's shared sections once. The client sends the connected form as the MCP `instructions` when an agent connects, and `standard` returns the same text for MCP and CLI clients. The connected form starts from `queue` and the item lists and says the agent does not need the folder. The README keeps the same sections and adds what only the folder has: its files, reading NOW.md and the project pages, and handoff notes for agents without the client.

**Pick one.** Settings › Context folder and Agents › Access both say that connected agents need no folder, and that the folder is for agents that cannot connect or for reading projects outside Hub. An owner will generally use one or the other. Both can stay on together.

**Tradeoff.** The connect-time instructions grow from seven rules to a few kilobytes, which some hosts may shorten. `standard` still returns the whole guide, and the issue standard stays its own section, unchanged, in both forms and in a project's details. The guide gives no Next up order over MCP, because `list` does not carry it; it says Now before Next instead.

No catalog or settings change. Roll back by sending the issue standard alone again.
