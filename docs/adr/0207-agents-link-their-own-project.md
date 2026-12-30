# ADR 0207: Agents link their own project's folder and repository

B234, PH-186. Accepted by the owner on 2026-12-30.

An agent could add a project to Hub, but not say where it is. For the folder Hub opened a window in which the owner had to find it, and for GitHub it asked them again. So most projects that agents added had neither, or a plain folder where a Git repository was meant.

**Decision.** An agent with full access links both without asking:

- **The folder,** by the path of the main folder of a Git repository on this computer.
- **The repository on GitHub,** which Hub reads from that folder. The agent can't name one. A private one needs a key that the owner saved for its account.

It only adds. Changing or removing a link still waits for the owner, and so does what they unlinked before, or what belongs to a project they removed from Hub. A plain folder that is a repository becomes one in place, with the same ID, for the owner too.

**What it can't link by itself:** a folder without Git, a whole drive, the owner's home folder or one above it, a folder of Hub's own or one that holds or lies in one, and a folder that another project has. Hub compares the folders themselves and not how their paths are written. Each refusal says why and what to do instead.

**Who said so.** The history names the agent, as for its other writes (ADR 0041). A link the owner chose in a window is still theirs, also when an agent asked for it.

**What stays closed.** Agents in the cloud and those with access to one project can't do this. No path leaves the computer. Pull requests show only after the owner allows them for the project, once. Without a key, agents can have GitHub asked 30 times an hour in all, so that they don't use up the 60 it answers from one internet address.

**Considered.**

- *A name for the repository from the agent.* It could then have the owner's key read any repository of theirs. The folder ties it to the project.
- *Only folders that the agent works in.* Hub can't check where an agent works, since every program tells it differently and a program can say anything.
- *Any folder.* One without Git has nothing that shows it is a project. It could be the owner's documents.

**Tradeoff.** An agent that can write in the folder can change which repository Git names there, and so choose what gets linked. With a saved key it learns that a repository of that account exists, with its main branch and its numbers of issues and stars. The owner sees the link and the agent's name in the history, and their yes to pull requests names the repository.

**Going back.** An older build reads these links and entries as they are. There is no schema change.
