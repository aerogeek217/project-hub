# 0037 · Shared context folder

Accepted. B42 implements the folder; B43 the drop box. Covers H31, with C06, H26, S02 and S03.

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
- Hub checks every five seconds while a window is open and writes only when a project's revision, the local day, the folder or the opt-outs changed. Writes run one at a time. Each page goes to a `.<uuid>.tmp` file in its own folder and is renamed into place.
- A page is written only if it is missing or still matches the manifest's hash. A file Hub did not write, an edited page, or anything that is not a plain file is listed in Settings › Context folder under **Preserve user files**. Folders on the way are created only as plain folders, and an existing link stops the write of that page. A dropped page is deleted only while its hash still matches, and folders it leaves empty are removed; a `handoffs/` folder with notes stays.
- Catalog text is put on one line for lists and headings, control and direction characters are removed, and headings inside briefs are demoted so they stay in their section. Harness sessions are never passed to the page builder.
- Moving the folder starts a fresh manifest, and the old folder's files stay where they are. Turning the folder off stops writing and leaves the files.
