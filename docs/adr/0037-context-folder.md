# 0037 · Shared context folder

Withdrawn on 27 December 2026 (B204, [ADR 0203](0203-hub-leaves-folders-alone.md)). Hub no longer writes or reads this folder.

Accepted and implemented. B42 implements the folder; B43 the drop box. ADR 0039 sends the same workflow guide to connected agents, which then need no folder. Covers H31, with C06, H26, S02 and S03.

The owner moves between many projects while agents keep working in them. Hub knows where each project stands, but that knowledge lives in its window and catalog. Agents without Hub's client cannot read it, and the owner cannot glance at it from an editor or a phone. A folder of plain Markdown that Hub keeps current gives people and agents one place to read, and a drop box gives agents one place to hand work back. The catalog stays the only record.

**Turned on, the folder looks like this:**

```
<folder>/
  README.md                 what the folder is, for people and agents
  NOW.md                    across projects: in work, who holds what, what waits on the owner, due revisits
  projects/<KEY>/context.md brief, next action, decisions, open items by stage, holders, recent handoffs
  projects/<KEY>/handoffs/  where agents leave notes
```

**Hub writes; agents read.** Hub regenerates its files from the catalog a few seconds after a change and at startup, writing each to a temporary file and renaming it into place. Each starts with a line saying Hub generated it and that edits are overwritten. Hub keeps a manifest of what it wrote and the hash of each file. It replaces only files whose hash still matches. A file someone edited is left alone and reported in Settings, under "Preserve user files". When a project is removed or opted out, Hub deletes only its own unchanged files. Hub never reads its generated files back. Harness sessions stay out of these files, because ADR 0028 keeps them in memory only; NOW.md shows Hub's own claims and holders instead.

**Agents hand back through the drop box.** An agent writes a Markdown file of at most 64 KiB into a project's `handoffs/`, naming the item key in the file name or first line. While Hub is open it lists these folders every 30 seconds. Each new note becomes a pending handoff in Inbox › Handoffs, labelled as dropped in the folder with an unverified author. Accept records it on the item or project through the existing work commands, Dismiss discards it. Either way Hub moves the file to `handoffs/done/`. A note is untrusted text: rendered inert, never run, never followed as a link, and only an accepted note appears in context.md. Agents with Hub's client keep using the client, with its grants and revision checks, and the README says so.

**Off by default.** Turning it on asks for a location, defaulting to a `Project Hub` folder in the home folder, and warns when the location is inside iCloud Drive, OneDrive, Dropbox or Google Drive, because the files are plain text. Each project can be left out. The folder is not a backup and Hub never restores from it.

**Rejected.** Making the folder the source of truth, with Hub reading edited Markdown back, would need conflict merging between the catalog and free text. Letting agents edit context.md directly would let one agent's text steer every later agent without the owner seeing it. Writing a context file into each project's own repository would change user files in many places and mix Hub's notes into commits.

No catalog migration; settings are device-local. Roll back by turning the folder off, which stops writing and leaves the files in place for the owner to delete.

## Implementation notes (B42)

- `packages/core/context.ts` builds the pages, `packages/platform/contextFolder.ts` writes them, and `apps/desktop/context.ts` decides when, with settings in `context-v1.json` and the manifest in `context-manifest-v1.json`, both in Hub's data folder. A project's folder is its key, or `project-<first 8 ID characters>` without one.
- Hub checks every five seconds while a window is open and writes only when a project's revision, the lists in Settings, the local day, the folder or the opt-outs changed. Writes run one at a time. Each page goes to a `.<uuid>.tmp` file in its own folder and is renamed into place.
- A page is written only if it is missing or still matches the manifest's hash. A file Hub did not write, an edited page, or anything that is not a plain file is listed in Settings › Context folder under **Preserve user files**. Folders on the way are created only as plain folders, and an existing link stops the write of that page. A dropped page is deleted only while its hash still matches, and folders it leaves empty are removed; a `handoffs/` folder with notes stays.
- Catalog text is put on one line for lists and headings, control and direction characters are removed, and headings inside briefs are demoted so they stay in their section. Harness sessions are never passed to the page builder.
- Moving the folder starts a fresh manifest, and the old folder's files stay where they are. Turning the folder off stops writing and leaves the files.

## Implementation notes (B43)

- `packages/platform/contextFolder.ts` reads one handoffs folder: names must end in `.md`, `.markdown` or `.txt`, may not start with a dot, and may not hold separators, control or format characters, which include direction overrides. Hidden files are ignored; other refused names, links, folders and files over 64 KiB are listed in Settings under **Notes Hub would not take**. A file is opened without following links and checked again after opening. At most 50 entries are read from a folder per pass.
- `apps/desktop/context.ts` lists the folders of included projects 30 seconds apart while a window is open, and after any change in Settings. Notes are held in memory with an ID from the project, name, inode, size and modification time, so an edited note comes back as a new one. Nothing about a note is written to the catalog until the owner accepts it.
- `packages/core/context.ts` matches the project's own key prefixes only, in the file name first and then the first line, so a note cannot point at another project's item. Accept records a comment on that item, or a new To do issue named `Handoff: <first line>` when no item is named. Both start with a fixed label naming the file and saying the author is unverified, and both go through the work commands as the desktop owner, with a revision check.
- Before recording, Hub checks the file is still the one the owner read; a changed or missing file reports that the note is gone. A refused record leaves the note waiting. After either button the file moves into `handoffs/done/`, under a new name with part of the note ID when one of the same name is there; Hub never overwrites in `done/`.
- `README.md` is the guide an agent is pointed at: what the files are, how items, keys, lanes and stages work, how to start, the client tools with the issue standard Hub gives its clients, how to write a handoff note, what the owner sees and the folder rules. An agent without the client is asked to suggest it to its user once, as Hub's MCP server set up from **Agents → Client setup**, and never to ask for the token in conversation. Each `context.md` adds the project's **Next up**, the first of the backlog in its order, and a short section naming its key prefix and handoff folder. A project that agents leave alone says so there, and lists only what the owner gave an agent by name (ADR 0078). A change to the priorities or the statuses rewrites the pages.
- The inbox shows a note's text in a `<pre>` block and never renders it as Markdown or follows its links. An accepted note reaches `context.md` only through what it recorded: a new issue appears among the open items, and a comment stays in the item's history.
