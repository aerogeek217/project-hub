# 0027 · Epics, ideas from agents and the order of what is next

Accepted for B24, B25 and B26. Covers H15, H17 and H18. Builds on ADRs 0008 and 0026. The view of a project that these came with is gone. ADR 0044 made it one page in B58, and [ADR 0066](0066-five-pages.md) spread its parts over Issues, Projects and the Inbox. This is what still holds.

**Problem.** With agents at work in several projects, the owner needs to see what is planned, what is being worked on and what waits on them, and agents need a way to suggest work without planning it themselves.

**Decision**

- **An area is a top-level epic.** An item belongs to the area of its topmost epic, so epics inside epics stay in their area. Items without one stand under “No epic”. All of this is read from the work that is there, and nothing of it is stored.
- **What is next** is planned work in Now, then in Next, by priority, due date and creation. The owner can drag it into another order, which changes no priority. That is an event with the IDs in their order. The newest one wins, and what it doesn't name follows by the usual rule.
- **An agent's idea counts for nothing until it is accepted.** The history says who made it. Dismissing keeps the item and its history and hides it. Who answers it is in ADR 0063, and what an idea is in [ADR 0064](0064-one-kind-of-idea.md).

Accept, dismiss and the order changed the shape of history. Schema 16 takes a backup first and changes no table, and older builds refuse it. To roll back, restore that backup with the build before.

**Rejected.** A fixed stage for ideas, since stored stages have to hold every built-in meaning. A table of areas, which would repeat the epics.
