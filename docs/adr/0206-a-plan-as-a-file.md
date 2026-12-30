# 0206 · A project's plan as a file

Accepted for B228 and PH-144. Keeps what ADR 0203 decided: Hub touches no folder of the owner's by itself.

**Problem.** Who stops using Hub for a project had no way to take its plan along. The only export was one of the whole catalog, on the command line, for a program to read.

**What the owner decided on 27 December 2026.** It happens when they ask for it, and Hub doesn't keep the file up to date.

**Decision.**

- **One text file in Markdown,** with the open issues in full, what came of the finished ones, the decisions, the requirements and the messages about the project. Pictures the owner kept and attached files go in a folder beside it.
- **The system's own window for saving is the yes.** It starts in the project's folder with a name that is unlikely to be taken, shows where the file goes, and asks before it replaces one. So Hub needs no question of its own, and the page can't name a place.
- **Hub shows the whole text first,** since it goes to a place where others may read it. When the project has a repository at GitHub, it says so.
- **Nothing beside the plan is replaced.** A file that is there with the same bytes stays, and otherwise the folder gets another name.
- **Every heading is Hub's.** Who said something is one, so an agent can't write an answer of the owner's into its own message. A title that somebody wrote comes after a word of Hub's, such as the issue's key, **Document:** or **Topic:**. Each document says who wrote it, also one that is a decision.
- **What is saved is what the owner read,** though an agent wrote something in the meantime.
- **What was written in Hub stays text.** Only bold, inline code, lists and paragraphs keep their form. A picture from an address, a link behind other words, HTML, tables, formulas and headings are escaped, because a page that shows Markdown would load or run what an agent put there.
- **Names of accesses, sessions, folders of the project and IDs aren't in it.** It says "the owner" or "an agent". A path or a name that somebody wrote in a text is still there, which is one more reason for the preview.

**What it costs.** Nobody reads a changed plan back into Hub. A text with a table loses its form.

**Security.** Hub writes again outside its own folders, once for each time the owner picks a place. No agent can ask for it, and none hears of it. **Going back:** an older build has no button for it, and the files stay.
