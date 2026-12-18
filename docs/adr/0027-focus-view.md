# 0027 · Focus project view

Proposed for B24–B26, H17, H18 and H15. Builds on ADRs 0008 and 0026. Harness sessions follow ADR 0028.

Returning to a project currently means reading a dialog, then opening a dense board. With agents working in several projects, the owner needs to see at a glance what is planned, what is in work, who is working on it and what waits on them, and to add an item without leaving that view. Open a project as a page in the main area instead of a dialog. Its tabs are Focus, Plan, Board and Notes, and Focus is the default. Board and Notes are the existing Work and Knowledge views. Escape returns to the portfolio and restores focus to the project's row, which keeps the intent of H15.

Focus is a read projection of existing work. An area is a top-level epic. An item belongs to the area of its nearest epic ancestor. Items without one appear under Other. Each area tile shows counts by stage semantic: Done, In work (Doing or Review) and Planned (To do). It names one current item and who holds it, as a circle for a human and a square for an agent, from the worker and live lease. Ideas are To do items in the Later lane. Next up lists up to five To do items from the Now lane, then Next, ordered by priority, due date and creation. Amber marks only something waiting on a person, which before B27 means a Review item with a human reviewer. Text always accompanies color. Opening an area expands it in place and shrinks the other tiles to a strip. Plan shows the same areas against Ideas, Planned, In work and Done.

The add box uses the existing create command under the open area's epic, or no parent outside an area. Idea creates a To do item in the Later lane. Planned uses the Next lane. It checks the project revision like any other write, so a conflict keeps the text and reloads. Agent writes stay as ADR 0026 and H01 allow. Nothing in B24 or B25 adds a field, event or migration.

B26 adds what the projection cannot derive. Agents may create ideas through H01 scoped writes, but the owner must accept them before they count as planned. Record the creating actor and add accept and dismiss work actions. Dismiss keeps the item and its history while hiding it. Add an explicit Next up position so that dragging reorders without changing priority. These change the work event shape, so schema 15 takes a snapshot first. Restore the pre-upgrade snapshot with the matching binary to roll back. Changes after the snapshot stay in the retained profile.

Rejected alternatives were a fixed Idea stage, which would break stored stage definitions that must contain every built-in semantic, and a separate area table, which duplicates the epic hierarchy. If areas need to differ from epics later, revisit this decision.

Security impact is unchanged for B24 and B25. The renderer reads the existing projection and writes through existing validated commands. Titles render as inert text. Harness sessions in other tools follow ADR 0028.
