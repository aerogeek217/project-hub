# 0031 · Several projects at once, and finding an issue

Accepted for B30, B32 and B33. Covers H23 to H25, C04, W05 and S01. The sidebar, the table, the status board and the saved views it came with are gone, and [ADR 0066](0066-five-pages.md) says what took their place. This is what still holds.

- **Projects, Issues and Agents are pages and no dialogs,** with a Back stack in memory. There are no URL routes, so the desktop's navigation lock is unchanged. A dialog holds the focus and closes on a click beside it for free. A page has to see to its focus itself, and Escape goes back.
- **The palette finds and does what buttons do.** Delete, move, launch and grant aren't in it.
- **Several projects can be changed together:** their status, priority, a category or a tag. Each is saved by itself with its own request ID, on its newest state. One whose status or priority somebody changed meanwhile is refused when that is what the owner sets (B141). The result counts what was saved and names each project that wasn't. A label is added or taken away and never replaces the others, and no folder move is offered.
- **Whether folders are there** is looked up only for the projects on screen, at most once a minute each. A check that failed never reads as a missing folder.
- **A key finds its issue however much of it is typed.** A whole key opens it, also under an earlier prefix. `AI-` lists the project's items, the newest first, `AI-9` lists AI-9 and AI-90 onward, and a number alone finds that item in every project. Titles are searched as well, open work before what is done. Up to 30 show.

The size of cards and the saved views of that time stay in the browser's storage. Nothing reads them any more, and nothing takes them away. Projects has to stay within the benchmark of ADR 0005. No change to the catalog. Roll back with the build before.
