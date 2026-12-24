# 0072 · A project starts from a folder, and leaves Hub without a trace on the disk

Accepted for B145, with W27.

**Problem.** The owner could link a folder only after they had created a project, or go through the search for projects for a single one. And a project they were done with could only get another status: nothing took it out of Hub.

**Decision, a folder**

- **New project has "Start from a folder on this computer".** The folder comes from the system's own window. Hub reads it and one level below, by the rules of the search, fills in the title and a category it recognises, and leaves alone what the owner typed. Create project saves the project and its folder in one write, so neither is there without the other.
- **The page never has a path to send.** Main keeps what it read last, the page gives back its ID, and main checks the folder again just before it saves.
- **No second question.** Choosing the folder and Create project are both the owner's, and nothing else can ask: the calls have a channel of their own, `portfolio:projects`, that is no client method. The import of the search asks in a native window because agents can start that one.
- **A folder a project in Hub has** can't be used, and Hub says which one it is. One that lies in or around another project's folder can, as in the search.

**Decision, removing**

- **Removing hides and never erases.** Schema 38 has one table, `removed_project`, with the project's ID and when. No other row changes, and the history says nothing of it. Putting it back takes the row away.
- **The store leaves it out,** in every read and write, and not each page or tool. Only these read the tables in full: the export, the labels, the prefixes of keys, the question who has a folder, and the owner's list of removed projects.
- **For agents it isn't there.** They hear what they hear of a project that never was, and nothing tells them that one was removed. A grant for it alone ends, and doesn't come back with it.
- **What waits is settled.** What an agent had asked the owner to confirm there expires. An answer the owner gave in the five seconds before is saved first.
- **Putting back is on Projects,** under "…". A removed project's folder that turns up again, in New project or in the search, is a new project only once the owner says so, with Put back named first.

**Rejected.** Deleting for good: a slip would cost everything, and backups would still have it. A status "Removed": every page, tool and rule would have to know it, and each that forgets would show the project to agents. An entry in the project's history: it would be a change of the project, move its revision and come up in the feed. Refusing to remove while an agent works there: the owner decides, and the question says who it is.

**Migration.** Schema 38 adds the table and converts nothing. **Roll back** by restoring the snapshot from before the upgrade. A build from before can't open the catalog, since it would show removed projects to everyone again.
