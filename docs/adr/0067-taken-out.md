# 0067 · Tools & runs and named launches are gone

Accepted for B137, with C06, S02, S03 and A04. Replaces ADRs 0007, 0013, 0014 and 0015, which are in Git up to commit 3838f93.

**Problem.** The owner used neither. Tools & runs tried out small built-in text tools, ran them step by step, and had a scripted planner and reviewer draft an issue. Named launches checked that certain files were in a folder. Both took up space and text, and both gave agents a right that nobody needed.

**What the owner decided on 24 December 2026.** Remove both.

**Decision.**

- **What you've stored in them stays.** No row is deleted and the schema stays at 36, so the build before still opens the catalog and finds everything. Backup and restore copy it along.
- **An old launch is one plain line in a project's history.** The contract keeps only the fields that line needs and passes the rest through as it was. A history is read strictly, so without that a project with an old launch wouldn't open.
- **The export goes on holding the records of Tools & runs** as they are stored. Nothing else in Hub reads them, so their contract is gone.
- **The browser demo keeps what an older one stored** and never looks at it.
- **Agents lose `operate` and `launch`** in `desktop`, and get the answer any unknown method gets. That is tools level 25. Their other rights stay.
- **Shortcuts stay.** They open an application, with consent each time.
- **Requirements C05, T01, T02 and P02 to P04 are gone** with what met them, and so are the tool and pipeline designs.

**Rejected.** Deleting the stored records: it frees almost nothing and can't be undone. Hiding both behind a switch: the code, the text and the rights would stay.

**Roll back** with the build before.
