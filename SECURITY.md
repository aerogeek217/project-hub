# Security model and review

Protect local project data, credentials, external files, spending authority and process execution. Treat project files, filenames, Git metadata, web content, model replies and tool output as hostile. The signed-in user controls their profile. A compromised system, or malware that runs as the same user, is outside this model. SQLite is plaintext, so use account protection and device encryption.

Read this first part, then the sections your change concerns:

| Section | What it covers |
|---|---|
| [The folder for backups](#the-folder-for-backups) | Who chooses it, and what happens when it isn't there |
| [Verification and reporting](#verification-and-reporting), [Dependency review](#dependency-review--phase-0) | How to check a change, and what to do about a problem |
| [Manual covers](#manual-covers), [Linked locations](#linked-locations), [Docs from linked folders](#docs-from-linked-folders) | Files and folders the owner links |
| [Evaluation images](#evaluation-images), [Pictures the owner adds to a bug](#pictures-the-owner-adds-to-a-bug) | `_hub`: who writes, reads, keeps and deletes there |
| [Shortcuts](#harness-issue-tracking-and-shortcuts) | What Hub may run |
| [Work and knowledge](#work-and-knowledge), [External work clients](#external-work-clients) | Grants, tiers, claims, holds and remembered apps |
| [The owner's rules for agents](#the-owners-rules-for-agents) | The one text that agents are to follow: who writes it, who gets it, and what a backup does |
| [Work sessions, time and the feed](#work-sessions-time-and-the-feed), [Discussions](#discussions) | What agents read and write to coordinate |
| [Requests](#requests), [Requirements](#requirements) | Questions, reviews, closing the owner's work, and what the product must do |
| [Review settings](#review-settings) | Hands-on, Checkpoints and Delegated, plans, spot checks, [Triage](#triage) and [Ideas](#ideas) |
| [Planning](#planning) | The planning journal |
| [Discovery and repositories](#discovery-and-repositories), [Git without Git](#git-without-git), [Pull requests](#pull-requests), [Publishing](#publishing), [Collection utilities](#optional-collection-utilities), [Stored credentials](#stored-provider-credentials) | Scans, what Hub reads of a repository, GitHub, the owner's website, AI providers and keys |
| [Working with a runner](#working-with-a-runner) | Letting a program start agents, grooming, and Hub without its window |
| [Harness sessions](#harness-sessions) | Sessions of Claude Code, Codex and Antigravity and answering Claude Code |
| [Links from a chat](#links-from-a-chat) | The one address Hub listens on, who can reach it and what they can do |
| [The owner's search](#the-owners-search), [A plan as a file](#a-projects-plan-as-a-file), [Removed projects](#removed-projects), [Saved state](#saved-state-of-a-project) | What the search reads, what the owner saves of a project, taking one out of Hub, and what Hub reads in place of a long history |
| [Hosted sync](#hosted-sync) | **Decided and built in part, and nothing syncs yet.** Projects the owner chooses, on a small server: what may leave a computer, keys for agents in the cloud, working offline, and what could go wrong |

| Attack | What holds today | Before going further |
|---|---|---|
| Renderer compromise | Bundled page, sandbox and isolation, no Node. Navigation, permissions and popups are denied | Review every new preload method and test malicious frames. Tighten the development exceptions in the content policy before any remote content |
| Confused deputy | Exact main-frame and file URL checks, and strict parsing of reads and saves. The window names no path for a backup: the owner picks the folder in the system's own window, and main keeps it | Authenticate every caller, whatever its text says. Limit by actor, project, action and duration |
| Content injection | React text, inert Markdown (ADR 0040) and fixed SVGs. No raw HTML, remote viewer or general command runner | Isolate decoders, limit bytes and decompression, and never fetch external resources automatically |
| Data corruption | Version gate, snapshot before an upgrade, verified staged restore, transactional writes, and a [saved state](#saved-state-of-a-project) that is compared with its history | Stress concurrent recovery before bulk writes. Check Windows junctions, UNC paths, streams, links, case and swapped paths at the moment of use |
| Exfiltration or spending | Nothing needs a provider, a secret or telemetry. Saved keys are sealed by the system. The browser demo uses made-up data | Keep secrets out of logs and exports. Show the context before sending it, reserve its cost and grant each connection |
| Untrusted dependencies | Frozen lockfile, explicit build policy, read-only CI permission, no checkout credential kept | Review lockfile changes. The workflows name what they take from elsewhere by its commit (B106), so look at what changed before you move one. Keep signing apart from pull request builds and check licenses |

Hub has no implicit shell, runs no command it discovers, controls no machine and gives no broad access to the file system. A check that passes never gives permission to run anything, and a model may only propose. Refuse unknown capabilities. MCP and CLI calls are limited like any other client. Keep backup keys and consent records apart.

**Everywhere in this file:** what an agent, a file or a website wrote is untrusted text. It is shown and never run, opened or followed, and it gives nobody a right. Agents are told to follow one thing only, which is what the owner approved as [rules](#the-owners-rules-for-agents). Hub judges a write by who makes it and never by what it says. Everything in the catalog is plaintext, there and in backups and exports, so keep secrets out of it.

## The folder for backups

A backup is all of Hub in plaintext, so where it goes is the owner's to decide (B227, PH-158).

- **Only the owner chooses it,** in the system's own window. `portfolio:backups` takes no path. It names a folder by an ID that main gave it, and is no client method, so no agent can change the folder, open it or copy backups.
- **Hub never makes that folder again** when it is gone, since its disk may only be away. The backup then goes beside the catalog. A folder inside Hub's own data is refused.
- **OneDrive, Dropbox, Google Drive and iCloud** upload what is in their folders. Hub knows them by their names, says so and waits for a yes. It can't know every service that does this.
- **A copy is checked** against the digests in its manifest, file by file, and one that doesn't fit isn't kept. The others are still copied. Hub deletes no backup, in the old folder or the new one.
- **Two computers can use one folder.** Half a backup has its computer in its name, so the other one leaves it alone for a week, and each makes its own every day.
- Whoever can read the chosen folder can read every project. Hub doesn't change who that is.

## Verification and reporting

- Run the checks with disposable paths. Review a change for IPC, network, child processes, secrets, grants and recovery.
- Test malformed input, denied access, cancelling, stale grants and hidden secrets where they matter.
- Port 3000 is for local development only. Don't forward it with private data.
- Report a suspected problem privately, with GitHub's private vulnerability reporting if it is enabled. Give the revision, the impact and a small made-up example. Never post keys, private projects, crash dumps or real databases. Revoke an exposed credential first.
- Unsigned CI builds are for controlled testing only.

## Dependency review · Phase 0

- Run `pnpm audit` on the full graph, development dependencies included, since the desktop bundle is compiled from them. Recheck with `pnpm audit --audit-level high`.
- tar and minimatch are pinned to patched versions for the build chain. Retest the Windows installer when you change these overrides, and remove them once upstream has safe versions.
- One moderate advisory is open, in an old glob that electron-builder brings ([GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)). Ignore rules can fail in a path with braces. So build in a path without braces, keep the explicit list of files from dist, and never rely on ignore patterns to protect a secret. The app itself doesn't contain it. Upgrade before a public release. Forcing glob 14 on its users risks breaking the archive.
- **The spelling dictionary** (B90) comes unchanged from Electron's release, checked against its published checksum, with its terms beside it in `apps/desktop/dictionaries`. A test holds its checksum. Hub gives the spelling checker no address to fetch another from. The browser in Electron looks for no proxy either, which on Windows it did on the local network at each start. Nothing goes through it, because requests to GitHub and AI services go through Node. `node tests/start.mjs` starts the built app with a new profile and fails if it asks the network for anything.

## Manual covers

- Only the renderer handles the file the owner picks. It checks the bytes, the raster header and the dimensions before the sandboxed decoder sees the image. The picker never leads to a scan.
- Main treats the generated JPEG as untrusted. It checks the markers, the dimensions, the SHA-256 and a limit of 512 KiB, and decodes nothing.
- A read checks the project and the current digest, refuses anything but a regular file and verifies the bytes again. The content policy allows the app's images and data images, and no remote ones.
- Covers are plaintext and in backups. A missing or damaged one shows a fallback and can stop a complete backup. Restore the file from a snapshot, or choose the same picture again.
- Earlier revisions keep their covers, so removing one doesn't erase it.

## Linked locations

- A new path comes from the native picker, which opens for an agent only after the owner presses **Choose…** in the Inbox, or from an agent with full access that links its project's Git repository. The page can't send one. It can ask for the status of stored locations.
- **An agent links the main folder of a Git repository by its path,** without a question (B234, [ADR 0207](docs/adr/0207-agents-link-their-own-project.md)). It must be on this computer, with a `.git` folder of its own and no link on the way to it. Hub refuses a drive, the owner's home folder and any above it, each folder of its own with all above and inside, the one for backups too, and a folder that another project has, and checks the last again as it saves. It compares device and file IDs, so another spelling doesn't help. A folder the owner unlinked before, or that a removed project has, waits for their yes. So does every change or removal of a link. Hub can't tell whether the agent really works in that folder, and the history names the agent.
- **A project that starts from a folder** (B145, [ADR 0072](docs/adr/0072-projects-come-and-go.md)) uses the picker too. Main reads the folder and one level below by the rules of [the search](#discovery-and-repositories), and keeps what it read last. The page gets its path to show and sends back only its ID. Before main saves, it checks that the same folder is still there. It forgets the folder once the project is made, or when the page says that the owner left the form or doesn't want it. No second prompt asks, since only the exact bundled page reaches this and both steps are the owner's. **Suggest details** takes that ID from the page alone, and an agent's `discover` gets nothing for it.
- Opening details can touch mapped or mounted drives, so use trusted ones. The checks refuse UNC paths, traversal and the symlinks and junctions they detect. Mount mappings, races and reused IDs limit what they can prove.
- A link lets Docs read Markdown within the limits below. It gives no permission to launch, scan or write. What Hub reads of Git there is under [Git without Git](#git-without-git).
- Paths can reveal user and project names, and detaching keeps the history. Protect the profile, exports and snapshots. Files outside the catalog aren't part of its recovery.

## Docs from linked folders

The Docs page and the palette read Markdown from a project's linked folders (ADR 0044, B66). A cloned repository can hold links to anywhere, huge or deeply nested files and misleading text.

- **Who reads.** Only Electron main. The renderer can ask for a project's list, for a document by an opaque ID from that list, or for a search, and never for a path. It isn't a client method, so no agent can read files through Hub. Replies hold titles, headings, text and the path inside the linked folder, never the path of the folder.
- **When.** Only when asked. Opening Docs reads that project. A palette search covers the projects whose Docs were opened this session and the one that is open, so it never wakes every drive.
- **Which locations.** Only one whose stored identity still matches. A missing, offline, changed, unsafe or other-platform one is listed with its reason. A UNC path can't be linked. A mapped or mounted network drive is read like a local one.
- **Which files.** Markdown at the top of a location, READMEs up to two folders down, and files under top-level docs, adr and similar folders, up to four folders down. Hidden names and build folders are skipped.
- **Links.** A symbolic link, junction or mount point is never followed, and a linked one is listed as left out. A file has to be the same plain file with a single link when it is opened, and the folders above it are checked again afterwards. Names with control or direction characters, separators, or Windows device or stream names are refused.
- **Limits.** 300 documents and 500 folders for each project, 2,000 entries for each folder, 64 KiB of each document for its title and headings and 16 MiB in all, and 20 seconds. A document over 256 KiB isn't shown.
- **Shown as inert Markdown** (ADR 0040). Raw HTML stays text, links show their target and never open, also to other documents, and images never load. An issue key is the one thing that opens something (see Keys in text). In a quote, a line that says where a link leads, such as `[1]: address`, shows as written and makes no link, since Markdown would use it for the whole text (B65).
- **Formatting has limits,** for all Markdown in Hub, because a small file can be built to make it slow or huge. A table wider than 64 columns or with more than 5,000 cells, anything nested more than 32 levels deep, and the rest of a text past 20,000 formatted pieces show as plain text. Docs formats in a worker that is stopped after about two seconds, and then shows plain text with a note. What fails to format shows as plain text. A hostile document can still slow the window briefly.
- **Never written.** Hub writes, renames, creates and deletes nothing in a linked folder. Reading can change access times.
- **Cloud folders.** Reading a file that is only in OneDrive, iCloud Drive, Dropbox or Google Drive can download it, and Node can't tell such a file from a plain one. So Hub reads those locations only when the owner opens Docs, never for a search.
- **Kept in memory only,** until the window closes. Nothing of it is in the catalog, backups, exports, logs or agent replies.
- A program that runs as the owner can swap a file between the check and the read. The checks narrow that and can't rule it out.

## Evaluation images

Agents leave screenshots for the owner in `_hub`, and the owner can keep one (H40, ADR 0044, B61).

**The folder**

- It is `~/Project Hub/_hub/<KEY>/`, or `~/Project Hub (<name>)/_hub/<KEY>/` for a named profile (ADR 0045). That is outside every project, the catalog, backups and exports.
- Every file in it is hostile. Any program that runs as the owner can write and read there, and a screenshot can show private data.
- Hub makes a missing folder when an agent that can write asks where to save images or names one, or when the owner reports a bug with pictures. It is for the owner only, where the system allows that. Hub makes nothing while `_hub` and a linked project folder lie inside one another, when `_hub` is a link or is somewhere else, or when the project's folder is a link. It looks again before it answers. A program that swaps a folder in between can at worst make empty folders appear elsewhere, and Hub leaves them there.
- Each time an agent is told the folder, Hub marks it as changed, so the cleanup doesn't take it away first.
- The path holds the owner's user name. Only a grant that can write gets it, for its project, in the reply to `images` and in a refusal that says where to fix a file. No other reply, error, log, history entry, backup or export holds it. `images` still answers while agents are paused.

**Reading**

- Only Electron main reads `_hub`, by project key and file name, never by a path from the window or an agent.
- A name ends in .png, .jpg, .jpeg or .webp and has at most 120 characters. It isn't hidden and has no control or direction characters, separators, or Windows device or stream names. A Windows short name such as `AFTER~1.PNG` is refused, because the cleanup couldn't tell that a request needs the file.
- `_hub`, the project's folder and the file have to be plain, on one device and where their real paths say, and the file has a single link. Links are never followed. The folders are checked again after the read. A swap between the checks can at worst show the owner a wrong image, and Hub sends it nowhere.
- The type comes from the bytes: PNG, JPEG or WebP that isn't animated. Hub refuses SVG, HTML and everything else, a file over 16 MiB, over 32,768 pixels a side or over 24 megapixels, one that ends early and one with data after its end. It reads the size from the header and decodes nothing.

**Naming, by an agent**

- An agent names an image in `review` or `decide`, by its file name only. Hub supplies the folder and the SHA-256. `work` refuses a command that carries any image, with full access too.
- All agents of a project save in one folder, so a name has to start with the key of the item it is sent for, and Hub refuses any other. That is an agreement and not a lock: another agent, or a later session, can still replace a file. Once Hub has read it, the digest shows such a change to the owner. It says what was delivered, not who made it.
- One image Hub can't use refuses the whole write.
- Hub checks the grant, the pause and the project's revision again after reading and before writing. A retry of a write that went through returns the first result without reading the disk.

**Showing**

- The window names a project, a request or a bug, and which of its images, on a channel that is no client method. It never names a file or a path. Main answers with bytes and decodes nothing. The sandboxed window decodes one at a time onto a canvas, so the content policy stays as it is.
- A picture can imitate Hub's screens, so it always stands in a frame that names the agent. One that breaks the decoder can at worst crash the window, which ends agent access as any crash does.

**Cleanup.** Hub deletes only inside `_hub`, so S03 holds.

| What | When it goes |
|---|---|
| An image a request names | 7 days after the last such request is answered, or after the image last changed if that is later |
| An image nobody names | 30 days after it last changed, since a picture of how something was is saved before the work begins |
| An image an open request names | Never while it is open |
| Any image ever named on an item with an open review | No sooner than 7 days after the item's last review ends |
| An image of a spot check | 21 days after the work was closed, or 7 days after an answer |
| A project's empty folder | After 7 days |

- It deletes only plain, single-link images directly inside the folder of a project this catalog knows, by its current or an earlier key, and such a folder once it is empty.
- It never deletes `_hub` itself, a folder it doesn't know, a hidden or oddly named file, a link or what that points to, or anything in a subfolder. It leaves a project's folder alone when that is itself linked to a project.
- It deletes nothing while `_hub` and a linked project folder lie inside one another, a removed project's included. It compares paths and also device and file IDs, for `_hub` and every folder above it, so a bind mount, a `subst` drive, a firmlink or a short name hides nothing.
- A short-lived process of Hub's runtime does the deleting, without a shell and from inside the folder it checked. It checks each file again and deletes it by name only. A swap at the last moment can only cost another entry of the same folder.
- It runs half a minute after Hub starts and then daily, and continues within the hour after it reached a limit. When the catalog can't be read it deletes nothing and tries again an hour later. It is given the projects themselves and never only a list of folders, so it always knows what requests and bugs protect.
- The times come from this computer's clock. A wrong clock can remove answered or unnamed images early, and never one that an open request or review needs. A program that runs as the owner can set an image's change time, which gains nothing over deleting it.
- Naming, saving and cleaning take turns. A call is answered within 20 seconds, and Hub writes nothing for it after that. While a cleanup hangs, agents are refused with the reason. While two calls hang, Hub asks the disk for nothing more.

**Keep**

- Only the owner keeps an image, on the window's channel. `work` refuses `keep` from everyone. Main reads the image again and stores it only when its bytes are the ones shown and at most 4 MiB. It goes into `artifacts/` in the same write as its history entry.
- The file is written and flushed outside `artifacts/` first, since one odd file in there fails every backup. After a power cut an entry can still lack its file, and then every backup fails. Keeping the same image again mends that, as long as the original is unchanged in `_hub`.
- Hub keeps no more images once `artifacts/` holds 9,000 files, because a backup lists at most 10,000. Covers share that folder and have no such limit. The total size has no limit either.
- **What doesn't show in an image goes when Hub keeps it** (B212): where and when a photo was taken, with which camera, comments, names, and small pictures beside the large one. Hub decodes nothing and saves nothing anew. It takes a file of up to 4 MB apart by its own parser and puts together the parts on a list: the pixels, their colours by the first colour profile without its names, and which way up a photo is. A part that isn't on the list goes. One with more than 10,000 parts isn't kept, so that no file holds up Hub. An image that had more in it says in a comment of Hub's which digest its file had, so Hub can still say whether it changed after it was sent. The history has that digest already. An image that an earlier version of Hub kept stays as it is, with what it holds.
- A kept image is in the profile and in every backup, and can't be removed yet. An export names it and doesn't hold it.

### Pictures the owner adds to a bug

The owner can add up to four pictures when they report a bug (B64). What is said above holds for these too, but for the following.

- **Ways in.** The owner pastes one, drops it on the form or chooses a file. The window reads it once, then. It never learns the path and sends no name. When what is pasted holds text, the text goes in and no picture does, unless the text is only the names of the files. A file dropped on the form never opens in the window.
- **What the window takes.** PNG, JPEG and WebP that don't move, told from the bytes: up to 32 MiB, 32,768 pixels a side and 67,108,864 pixels, which only guards its memory. It reads the size before it decodes. Data after the end is let through, since many phones write such files.
- **Saved anew.** The sandboxed window decodes each one and saves it as a PNG, or as a JPEG when the PNG is over 4 MiB. That removes the location, the camera and anything else in the file. It makes a picture smaller until it fits what main takes, and says so. Only what was saved anew is sent. Main can't tell whether that was done, so this rests on the window.
- **Until the bug is saved** they are in the window's memory, with the text. They go when it is saved, removed or cancelled, or when the window is reloaded or closed. While a bug is being saved, closing waits for it, and a second try always closes.
- **What main takes.** A project, a new ID, a title, a description and one to four pictures as bytes, on `portfolio:images` from the exact bundled page. A request that brings a name, folder, path, type or digest is refused whole. Main takes PNG and JPEG only, still ones, up to 4 MiB, 24 megapixels and 32,768 pixels a side, whole and with nothing after the end. It looks at all of them before it touches the disk and decodes none.
- **Where they go.** Into the project's folder in `_hub`, as `<KEY>-report-<first 8 characters of the bug's ID>-1.png` or `.jpg`, and on. Hub writes no other pictures there.
- **How main writes one.** As a new file for the owner only, never over a file and never through a link. While the file is still empty, Hub checks that it is a plain file with a single link in the folder it checked. A program that runs as the owner can still act in that moment. An empty file can then appear elsewhere, or the whole picture can end up in a folder that was moved or under a second name. Hub notices, saves no bug and can't take the file back.
- **All or nothing.** The files come first, are read back, and the catalog comes last. When anything fails, or takes over 20 seconds, no bug is saved and main removes its files, but for one that changed meanwhile. What stays goes after 30 days, unless it is outside `_hub` or has a second hard link. While it stays the same request is refused, and one with a new ID goes through. In a project that syncs the server may have the bug although no answer came. Then the files stay, the form says that nobody can tell yet, and the same request finds out. Main removes them only once it's clear that the server didn't take it.
- **Sent again,** the same request gives the first result. With other words or pictures under the same ID it is refused.
- **Only the owner adds them.** No agent has the channel, and `work` refuses a command with pictures from the owner too. An agent can't claim one as its picture in `review` or `decide`.
- **Agents on the project can open them,** and the form says so. The digest shows when a file has changed.
- **How long they stay.** As long as the bug waits, is parked or is planned, then 7 days after it is Done or dropped. After a merge that goes by the work it was merged into. An open review of that work holds them, and a spot check as above. They are in no backup unless the owner keeps them.
- **Going back to an older backup deletes some.** That catalog doesn't know newer bugs and requests, so the cleanup removes their pictures once they are over 30 days old, agents' too. Copy `_hub` first.
- **When `_hub` can't be used,** the form says so and can save the bug without pictures. The browser demo takes none.

## Work and knowledge

- Hub, and never the caller, sets who a caller is, the timestamps and when a lease ends. The name on an assignment is an untrusted label. No assignment starts a tool or a provider, and a lease is no authentication.
- The names of evidence are only shown and never used as paths.
- The browser demo doesn't guard against two writers at once.
- **Telling the window that something changed** (B141). `portfolio:changed` goes from main to the window only, and says nothing: no project, name or count. The preload passes on neither the event nor an argument. Main sends it after a write was saved, whoever made it, and at most ten times a second, so an agent can't cause it with a read, a refused call or a call it repeats, and can't flood the window. The page then asks `portfolio:list` as before, from the exact bundled page. What it sends along are the revisions it has, checked strictly, and it can only get less for them than the whole catalog. A project that can't be read comes back as its ID and title.
- **Questions by Hub** about a folder, a repository or access to one project stay open for as long as the owner reads them. What agents save about issues meanwhile doesn't undo the answer. A change of the project's folders, its repository or its title does, each for the question it is in, and the store still takes a write only on the newest revision. Starting a program needs the project exactly as it was.

## External work clients

**Grants**

- **A native prompt** is a question in a window that Hub's main process opens, outside the page (B225, [ADR 0205](docs/adr/0205-hubs-own-questions.md)). It has no preload, runs no script and loads nothing. No channel opens, reads or answers one. Cancel has the focus, and closing it says no. The button that says yes comes after the last line, so nobody allows a text whose end they weren't shown.
- Only a native confirmation by the owner creates a grant. No agent can grant access or answer a native prompt. Use one grant per client ([ADR 0026](docs/adr/0026-agent-sessions.md)).
- **Full access** covers every project, path, note, plan and setting, future ones included. It allows direct edits and owner actions through the same checked commands, but for what this file refuses to agents. Treat its holder as trusted with your catalog. Folder moves, changed and removed links, launches and paid requests still ask in a native prompt, and a suggested title, for which Hub doesn't ask, is refused.
- **A grant for one project** covers its issues. A grant that can write also learns the path of its project's folder in `_hub`, which holds the owner's user name, and the prompt says so. It ends when the owner removes the project from Hub, and restoring the project doesn't restore the grant.
- Keep grant material out of model context, logs and saved settings, but for remembered apps. Titles of work can be sensitive, and sharing a grant with an outside model host shows it what the grant can read. Clear the clipboard's history, and revoke when done. ADR 0009 has the leases and the local transport.
- An agent's request that needs a native confirmation, or a folder or program that the owner has to choose, waits in the owner's inbox, in memory, for up to ten minutes. No window opens before the owner says so there, and windows open one at a time. What they chose for an agent is confirmed right after, in Hub's own window, and isn't used if the agent's access has ended or is paused ([ADR 0208](docs/adr/0208-choosing-waits-in-the-inbox.md)). Denying it or letting it expire tells the agent. Revoking the grant or closing Hub ends it without acting (ADR 0032). While 12 calls of one access are open, Hub refuses another that can take minutes, so that waiting requests can't use up the 16 connections it takes from an access (ADR 0073).
- **Pause all agents** answers reads only and ends waiting requests until the owner resumes. It lives in memory, and leases run on (ADR 0033).
- Dispatching only records who should do the work. It never starts, stops or messages a session. Agents fetch work with `queue`, which only reads.
- The history names the agent for writes through the issue tools and the `desktop` methods `work` and `save` (ADR 0041). The name belongs to the grant and doesn't say which program is behind it. Other desktop writes, most of them confirmed by the owner, record `Owner`. **Agent access** lists every call under **Recent activity**, but for the command that waits (see Waiting for news).
- Issue keys are names and not secrets. A grant for one project finds only that project's keys, and another project's key fails like an unknown one ([ADR 0029](docs/adr/0029-issue-keys.md)).

**Remembered apps** (ADR 0038, H32). The owner can let a named desktop app keep full access across restarts until they revoke it.

- The secret is in Hub's data folder, in `agents/` (mode 0700) in files of mode 0600, and never in the app's settings. The setup text holds only paths. The client reads the file with `--grant-file` under Hub's runtime.
- While Hub is open, any program that runs as the owner can read that file and act with full access. It could already read the catalog, and native prompts still guard moves, launches and paid requests.
- Revoking deletes the files and stops the app from reconnecting. At start Hub removes a leftover socket file only when nothing answers at it.

**Waiting for news** ([ADR 0087](docs/adr/0087-waiting-for-news.md), B180). An agent can start Hub's client in the background, and it ends when something is new for that agent.

- **The app the agent runs in wakes it.** Hub starts no program for this and sends nothing into a chat. It only answers a question, as any other call.
- **No more access than the agent has.** The question comes over the same signed connection and is answered from what the same grant can read. A grant for one project hears of that project alone, and one that only reads is refused. Once an access has ended Hub answers it nothing. The command ends within a minute when a remembered one is taken away, and waits in vain for the rest of its time when it was another.
- **The secret is nowhere to be seen.** The command line, which other programs of the user can read, names the grant's file. The command prints no secret, writes no log, and refuses a word it doesn't know without repeating it. `standard` tells an agent the path of its access's file and no other. An app with a remembered access has that path in its settings already, and any program that runs as the owner can read the file.
- **What it prints goes into a chat that didn't ask for it.** So it has the project's name, keys, IDs, names of agents and Hub's words, and no title of work, note or message. A reminder says that it is no instruction. The names are those the owner gave.
- **It isn't under Recent activity,** where each one that waits would fill three rows a minute. That an agent was there shows as for any call.
- **A second command ends a wait** (B186, [ADR 0089](docs/adr/0089-an-agent-says-what-it-waits-for.md)), for a queue that runs tests. It calls `endWait` with the access it is given, so it can do that and no more, is refused where the agent would be, and treats the secret in the same way. A queue that has the file of an agent's access can do all that this agent can, so it should run as the owner's program and not as a stranger's.
- **What can still go wrong.** An agent with access can wake another one by what it writes, and so use its plan. That takes a hand-in, a report or a message, each with its name in the history. After the first news the command collects for a minute, and it ends only once.

**Two tiers** (ADR 0044, B59)

- Agent subtasks are apart from the owner's work. Which of the two something is comes from the history entry Hub writes and not from the creator an agent names. So an agent can't hide the owner's work or make a subtask part of it.
- `task` adds a subtask only under work that the caller's grant and session holds by a live claim, with nobody else's claim above it. Hub checks that inside the write.
- An agent's `issue` waits in triage. Its `review` closes only an agent subtask. On the owner's work, the owner's subtasks under an agent's included, it asks for a review.
- Hidden subtasks are never deleted, and they are in backups and exports.
- With full access an agent can still create issues through `desktop`, but not in Hands-on (see Review settings). It settles what is in triage only as described under Triage.

**Claims, files and holds** (B70, B72)

- An agent subtask and the work above it, up to its issue, share a reservation of files unless a different session holds a live claim on the other one. Nobody claims an agent subtask while another session has a live claim on the work above it. Once those claims have ended, a new session can take up the issue and its subtasks.
- A hold refuses new claims beneath it, except by the session that holds the held item. A live claim at or below the held item stays: its holder can report, review, release, and add or close subtasks beneath it. A held subtask can't be claimed or closed, and its issue's holder can't get round that by adding one under it.
- The owner is above both rules. A claim through the owner's window shares the files and isn't refused for an agent's claim above a subtask, so **Take over** works. It never ends a live claim on the item itself and never lifts a hold. No agent's grant or session can use that path.
- Lists, dispatch and the agents' tools go by the rules for agents. The issue panel shows what a claim by the owner would meet.

## The owner's rules for agents

The owner keeps rules and longer documents for agents in Hub (B156, [ADR 0080](docs/adr/0080-the-owners-rules.md)). It is the first text in Hub that agents are told to follow, so an agent that could change it could steer every other one.

- **Who writes.** Only the owner, in Hub's window, over `portfolio:rules` from the exact bundled page. It is no client method, and what stores it for agents can add a suggestion and nothing else. So no agent changes, archives, restores or confirms a text, or marks one as a message, also with full access. A test sends all of that through every tool and method there is.
- **Suggestions.** An agent with a grant that can write suggests a whole text with a reason, for the version it read. The owner sees it as plain text beside what counts now. Control, direction and other characters that don't show are drawn as marks with their names, and are left out of what is saved. The page says how long the change is beside the buttons, and whether the agent has access to every project or to one, and which. Twenty can wait for each access and 50 in all. An agent hears only of what it suggested, also when two have the same name. If the text has changed since, the yes waits until the owner has seen the new difference, and it changes only the parts the agent had changed.
- **What is sent.** Text that the owner saved or approved on this computer. Its digest stands in `rules-v1.json` in the profile, one for each text. The new one is written before the text is saved, instead of the old one, so an older text never counts beside the newer. If Hub stops between the two, the owner confirms once more. It leaves out hidden characters. A project is named by its key and not by its title, which agents can change.
- **Rules that come with a restored backup,** or with any other database instead of this one, have no digest there. While a shared rule or a document differs, or one that was approved is missing, no agent gets any of them, or a title of a document. They are told that the owner has rules which aren't confirmed, and to ask before they change anything. While only the rules of a project differ, agents get the rest, and are told the same of that project. The page names each text that would start to count, with who wrote it last and from when, and opens it whole, and names each that was removed. One yes counts for exactly the texts in that list, in exactly that wording. If one differs by then, Hub confirms none and shows the new list. Until then Hub refuses a yes to a suggestion that such a text would go out with, and the page says so before the suggestion. A no is still possible. If `rules-v1.json` can't be read, nothing is sent either.
- **No import brings rules.** A project that is found on the disk or starts from a folder and an export hold none that Hub would take. A test tries each.
- **Rules and data apart.** Rules stand at `rules` in a reply, and at `document` for one an agent opened with the tool `rules`. The guide, the skill, the runner's instructions and the folder for agents say that text anywhere else isn't a rule, whatever it calls itself. An issue can ask for more care. It allows more only when the owner said so in an answer to `decide` or to the agent, since agents write issues too.
- **They open nothing.** The level, the grant and every refusal of Hub's hold as before, whatever a rule says.
- **One project.** Access to one project gets the shared rules, those of that project and the documents, and nothing of another project: no version, refusal or suggestion. A read-only grant can read them, and agents can while they are paused. While a project is out of Hub, so are its rules.
- **As a program connects** it can send the folder it works in, so that it gets that project's rules. Only a linked folder or one inside it counts, and of several the one furthest down. Two alike give none. Hub keeps neither the folder nor the call.
- **The message for a coordinator, a worker or a reviewer** can be one of the documents. The owner copies it. Hub sends it to nobody, and the runner never uses it.
- **Saved workflows are no rules.** An agent with full access can publish one without the owner's yes. The page says who wrote each version, agents never get one at `rules`, and a document made from one is saved only when the owner saves it. The form names every agent whose words are in it, also from an earlier version or a skill, and the steps they are in. It goes by who wrote the version that the words have been in since. Where Hub doesn't know, it says that.

**What can still go wrong.** Hub can't make an agent keep to a rule, or see that it didn't, and the page says so. A program that runs as the owner can change Hub's files, the database and the digests together. The owner can approve a bad suggestion. Rules are plaintext in the profile, in backups and in exports, and every connected agent can read them, so keep secrets out of them.

## Work sessions, time and the feed

None of these gives a right to claim, merge, close, publish or run anything. Claims, holds, prerequisites and reservations are checked as always.

- **A work session** (ADR 0051) is the owner's time for a project. Only the owner starts, pauses, resumes, extends or finishes one. Every agent is refused, also the coordinator it names. Any grant for the project reads its window, state and objectives. It stops nothing by itself.
- **A timed assignment** (ADR 0054) is written by the owner or by an agent with full access. A session that has held the item can't add time to it. That goes by the session ID a connector sends, so it stops a slip and not an agent that makes up a new session. Every change of the time is in the history with its author. A read-only grant sees the times and the names, and not the objective, the verification or the notes.
- **Time is checked at the write** (ADR 0055), so every way in meets the same rule. Hub refuses new claims and renewals of timed work after the cutoff. The session that last held the item, by its grant and ID, can still add a note, a review, a handoff or a release. The reservation stays. This can't stop a program that ignores it from changing files.
- **What work waits for** (ADR 0089) is an agent's word, and Hub never checks it. An agent can keep its work for up to four hours at a time without a sign of life, so one that died blocks its issue for that long, where it was 30 minutes. The owner can take it back at once, and a hold, a pause, the end of its time and the end of its access cut it down to the 30 minutes of any claim, written into the history. A new access of the same name doesn't restore it. Whoever can write in the project can say that a wait is over, also by mistake, which only makes others look: it starts nobody, gives no right to claim, and stays in the history with its author. A read-only access sees what work waits for, as it sees its title, and can't change it. The text is plain, up to 300 characters, and is shown as a quote.
- **The clock** is this computer's. Whoever can set it can make a session look over or still open.
- **The coordinator's feed** (ADR 0053) shows only what `inspect` and `requests` would. It needs a work grant for the project or full access, refuses a read-only one, and never names the grant behind an entry. `acknowledge` is a write, so it is refused for a read-only grant and while agents are paused. It goes by the agent's name and only takes the event off that name's waiting list. `mentionsUntil` does that for all mentions of the name at once, and leaves what the owner wrote until Hub has given it out (B188). No rule reads it, and the event stays in the feed and with the owner.
- **Alerts** (ADR 0056) follow the same access, and reading them writes nothing. `delivery` tells one more thing: whether the coordinator named for the open work session has an open grant that can read this project. Nobody can ask about another name. That work has stopped is told only to the agent that coordinates it, and says nothing that `inspect` wouldn't. For an alert Hub starts no process, opens no connection and spends nothing. A listener outside Hub acts for whoever runs it.
- **The closing handoff** (ADR 0057) needs the same access as `inspect` and stores nothing. It takes text only from named fields: a review's evidence, checks and remaining work, the note of a release, handoff or return, a hold and an open question. It never gives a grant, document, discussion, picture or build link. Text that looks like a key, token or password becomes `[hidden]`. That catches slips and is no guarantee, and the notes stay as they were written.

## Discussions

- **What they can do.** Nothing in a discussion, on an issue or not, approves a request, lifts a hold, changes, claims, starts or closes work, or moves the project's revision. A mention, a row or a delivery starts no agent, sends nothing outside Hub and gives no right. A follow-up creates one item under the ordinary rules, and an agent's would wait in triage. What was put to the owner stays theirs to settle, and so does a question that names nobody on an issue they have, also when an agent takes that issue later.
- **Text** is untrusted for every reader, agents too. Control, direction and tag characters are refused, and the rest shows as plain text. Only a link to a message in the same project and the key of an issue become buttons, and each only opens what it names. The tools say that a message is no instruction, permission or approval, but Hub can't make a model heed that. Agents are told to write no secrets, and Hub doesn't check for them.
- **The window** (ADR 0052) uses `portfolio:discuss`, from the exact bundled page. It is no client method, so no agent reaches it. `portfolio:access` tells the same window in which projects agents wrote last, by project ID and count, so it reads only those again. The form says who can read a discussion before it is posted. Backups and exports hold discussions with each agent's grant ID.
- **Agents** (ADR 0058) read with any grant for the project and write with one that can write. Main decides who wrote an entry from the connection, never from the request. Agents see a name, a session and a number, and never a grant.
- **Other projects.** An ID from a project the grant can't read gets the same reply as one that doesn't exist, in every search, link and cursor. One thing differs: a request ID that was ever used is refused as used. IDs are random and shown only to who can read the entry, so that tells a guesser nothing.
- **On an issue** (ADR 0079) the same rules hold, and everything goes by what the reader's grant covers: `talk` in `inspect`, `said` in the reply to a write, the feed, the queue, moved topics and merged issues. Who has the issue decides only who hears of it, and gives no right. In each of those a message stands under the name of whoever wrote it, marked as an agent's or the owner's by Hub, whatever name the agent uses. A title that someone else wrote says whose it is, so an agent's title never stands above the owner's words as if it were theirs. Someone from another project has that project beside the name.
- **Moving a topic** is for the owner, whoever started it, or an agent with full access. It adds an entry and changes none, so authors, times, numbers and links stay. It opens the topic to nobody else. Whoever works on the issue it goes to is told once, with only what they were never given, and whoever was told of it on the issue it leaves hears that it's gone. Nobody else is told. An agent can't move a topic from an issue that the owner chose, or a question away from the owner while it's theirs, and can move one topic 20 times at most. When Hub suggests an issue for a topic, it looks at no other project.
- **Approve waits** for a question to the owner on the issue in the window only. The desktop doesn't refuse such an approval, as with other questions (ADR 0071). An agent can hold an approval up by asking, and the owner can always answer, close the topic or send back. A look that fails approves nothing. Only where the stored messages of a project can't be read at all can the owner continue without one, by a press that says so.
- **What waits for a reader** (ADR 0059) is worked out when that reader asks, from what its grant could already read. A revoked or expired grant is refused first. Hub keeps which name was given which message and when, and everyone who can read the discussion sees that, and whether an open grant has the name now. What an agent follows and mutes is shown to that name only.
- **Sharing with another project** (ADR 0060) is for the owner or an agent with full access, from the project the discussion is in.
  - It opens that one discussion, from the chosen message on, to grants of the other project, or to those with the one name given. It opens nothing else and adds no right. One function decides what a project can see, and every list, search, count, cursor, feed row and write goes by it.
  - Guests see the titles and keys of the projects that take part, but not the issue a topic is on, and a neutral title where the topic has none and its first message wasn't shared. They also see the writers' names, how many earlier messages there are, the revision, when it last changed and whether it is answered or resolved.
  - Sharing names the revision that was read, so nothing is shared unseen. A reply has to say that its writer knows the discussion is shared.
  - Stopping ends all of it at once, for retries and old cursors too, but not for what was already read.
  - Whoever the owner gives that name in the other project gets what is shared with the name.

## Requests

Agents ask through typed requests (ADR 0044, B60), which live in each project's history. A **Decide** is a question with options. A **Verify** asks the owner to review delivered work. A **Review** asks another agent to look first. An **Approve** stays the gate of ADR 0032, in memory and never stored.

**Questions**

- An agent that can write can ask, with up to six options. Only the owner answers.
- A question can hold the work while it waits, when the agent has a live claim on it or asks from the subtask it holds. It is then a hold like any other: no new claims, no start, no Done, no dispatch and no retest, while the agent's claim stays. On work that is already on hold the question doesn't block, and the hold that is there stays. Only the owner lifts a question's hold, by answering, dismissing or **Take off hold**. Agents with full access can still set and lift ordinary holds (ADR 0046).
- `queue` shows the answer to the agent that asked, by name, since its grant may have been renewed. Another grant of that name in the project sees it too, and a read-only one doesn't.

**Reviews**

- An agent's `review` of the owner's work opens a Verify in the same write. When the work names another agent as reviewer, that agent's Review comes first. An agent with full access that didn't do the work can add a Review for another named agent, but where the owner chose a coordinator only that one can. In Delegated, work that names no other agent waits for a coordinator (see Who reviews in Delegated), and in Checkpoints it waits for the one the owner chose.
- Only a full session finds a Review in its `queue`, and never the agent that did the work. The reviewer can pass the work on to the owner, send it back, or close it under the rules below.
- **A Review comes first.** While one is open, no agent closes the work or edits it to Done. Only a named reviewer may, by approving the one it was asked for when no other is open, and never the agent that asked for it. A reviewer that isn't there keeps nobody waiting (see What happens then). Where the owner chose who closes work, a named reviewer may not. That agent is told to wait for the reviewer, and Hub leaves an earlier close to it (see Where the owner chose one coordinator).
- A reviewer that passes work on can add why the owner shouldn't approve it, with `against` (B216). It is a sentence in the reviewer's note, shown as inert text under the reviewer's name, and it blocks nothing. The owner can't write one, and no agent can on its own work.
- An approval hands the owner only what the review of this round delivered. Work that was moved to Review by hand brings no build, steps or worker.
- The owner's Approve closes the work over a live claim and ends that claim, and the same for the bugs it closes. It never closes a bug that was dropped or parked. An agent's close is refused over another session's live claim, except for work that waits for a coordinator.
- Send back returns the work and files a bug under it, linked to the same requirements. The bug carries the owner's mark when the work does. It shares the files of the work above it, so the worker can claim it.
- **A bug a review found closes on its worker's `review`** only when all of this holds, at every level. Otherwise it goes to the owner like their work, from the claim on the bug.
  - Neither that `review` nor a subtask under the bug reports a concern.
  - No review is open on it, and none that came to the owner went unanswered.
  - The owner hasn't marked it, nothing was merged into it (see Triage), and it isn't the last issue of a user requirement.

**When an agent may close the owner's work.** With full access, and only when all of this holds. Where the owner chose one coordinator, only that agent may, and what counts as its work, a problem that was fixed and an epic go by the rules there.

- The owner hasn't marked it, and it isn't the last issue of a user requirement (see Requirements).
- The agent didn't do the work. Filing it, or starting it by hand with an edit, counts as doing it until someone else claims it, reports on it or sends it to review.
- Someone has worked on it. No agent edits it straight from To do to Done.
- Neither the latest review nor a subtask under it reported a concern, and no Review is open.
- The level allows it. In Hands-on no agent closes it. A project with a Delegated part asks for a note, picks some closes for a spot check and counts everyone who worked on it (see Review settings).

Hub records it as closed by that agent and not reviewed by the owner, and ends an open Verify the same way, never as a pass. Who did the work goes by grant and by name: whoever sent it to review, holds its claim or held it last.

**The owner's mark, "Require my review".** Only the owner sets or clears it, also in the write that files an item. Marked work is the owner's wherever it sits, so no agent closes or dismisses it. The mark can't be on a suggestion or on an item that names an agent as its creator.

**Concerns.** A review can report failed or skipped tests, a security-sensitive change, a large overrun or a requirement change. Then the work goes to the owner and no agent closes it. Where they chose one coordinator, that agent may have it fixed first.

- An agent subtask closes at once, so its concern counts for the owner's work above it, until a later review of that subtask reports none.
- When that work is Done or was dropped, nobody would read it. So Hub refuses the subtask's review and says to file the problem with `issue`, and in Delegated to leave it to the owner with `triage` and `leave: true`.
- No agent drops work with a concern the owner hasn't answered, on it or on a subtask under it. Nor does it drop that subtask, or move it under work that is Done or was dropped. The owner may do all of it.

**Three things hold whatever an agent reports:** the owner's mark, the last issue of a user requirement, and Hands-on. The rest depends in part on what agents say. Mark what you must see yourself. The known gaps:

- An agent that leaves out a concern isn't caught.
- Another grant of the same agent can close its work, once the owner has given that one full access too.
- Before B65 an agent could make a project of an idea. The work in it is recorded as the owner's, so Hub can't tell who filed it.
- Moving a subtask under other open work takes its concern along, to whoever reviews that.

**For five seconds after the owner answers** a question, a review or a plan nothing is written.

- The answer is only in that window's memory until then, and never stored, logged or shown to an agent. One that Hub refused stays there until the owner sends it again, answers anew or closes the line. It can't be sent again once they have changed it.
- Closing or reloading the window sends it at once. Main learns only that something waits and holds the window until it is saved. A crash, a forced quit or a second close of a window that doesn't respond loses it, and the request stays open.

**Undo** (B166, [ADR 0082](docs/adr/0082-undo-after-every-decision.md)) loosens what an answer had settled, so only the owner can.

- **Only from Hub's window.** No tool or method has it, and the store refuses `undo` and `part` from every agent, also with full access.
- **The store decides,** on the newest revision and in the write itself, whether an agent or the owner has acted on the answer since. The window only shows what the store would say. When an agent was a moment faster, nothing changes.
- **It goes back whole or not at all,** and gives no agent a right it didn't have before the answer. What an agent did because of the answer is never undone. It ends the Undo.
- **What the answer let agents do ends with it.** An approved plan waits again, so nobody starts by it. No claim is left standing on it, since a claim ends the Undo.
- **Agents hear only of what they can read.** The sentence under `takenBack` names the work by its key, with none of the owner's text or another agent's, and only for projects that the grant covers. So that a remembered access hears of it once also when Hub is closed in between, `told-back-v1.json` in the profile has which ones its sessions were told of: IDs, revisions and times, for seven days, and until the access is revoked. A program that runs as the same user can change it, and then an agent hears something twice or not at all.
- **An answer to a rule an agent suggested** goes back in the journal of the rules. The old text then counts again, so Hub refuses it while that text isn't confirmed on this computer.
- **What can still go wrong.** An agent that has read the answer and began without telling Hub isn't stopped. It hears of the Undo with its next call, and what it did outside Hub stays.

**What never happens**

- An agent answers its own request, by grant or by name, in Delegated by session, and elsewhere in a project with a Delegated part by any of the three. Closing what a helper did and handing work to the owner are no answers (see Who reviews in Delegated).
- An agent answers a Decide, or passes or fails a Verify, with any access. Nobody raises a Verify but by `review`, or an Approve as a request.
- An agent files the owner's work already in Review or Done, moves the owner's work to where it would be an agent subtask, or makes a subtask it finished part of the owner's work. The owner may move either.
- An agent changes a request or a Decision document. A request changes only by the write that settles it.
- A new item, document or request takes an ID that is in use.
- A request tool shows the grant behind a request. A full session can still read the whole catalog.
- Request text becomes a tool call, a file path, an opened address, a command or a notification. There are two exceptions. An image's name picks a file in `_hub` (see Evaluation images). A full path in where to get the work opens when the owner presses **Open**, if it leads to an ordinary file of this computer that is a web page, a PDF or a picture once every link is followed, and **Show in folder** shows any file there and starts nothing (ADR 0069). The window names the request and which path in its text, never the path, and no agent can call it. Network paths aren't looked at.

**Text.** Request text is plain, with tabs and line breaks. Hub refuses every other control character, format characters such as direction marks and zero-width ones, and tag characters. The same goes for an agent's review note and verdict note, which become a request's text. Other notes keep the older, looser rule, and so does the note that closes an agent subtask. Where to get a build is text to select and copy, never a link. In the Decision document each line of agent text is quoted, and no line can end the quote or define a link. Names and titles there have Markdown's characters escaped. Inside Hub's sentences agent text stands in quotation marks it can't end, on one line and cut short.

| Limit | |
|---|---|
| Open requests | 100 in a project, 10 Decides from one agent in a project, 3 Decides and 4 Reviews on an item. Past these Hub answers `limited`. A new `review` replaces the open one, so delivering is never refused for the count |
| One write | 10 follow-ups, 10 bugs closed, 12 images, 8 requests settled |
| A question | One line of 300 characters, a reason of 4,000, and 500 for what happens by default |
| An option | Title and effort of 120 each, for and against of 1,000 each |
| A review | 4,000 for each field, but 2,000 for the expected result and one line of 500 for the build |
| The owner's note | 4,000 |

**Pause all agents** refuses `decide` and still answers `requests`. Hub shows no system notification for a Decide.

## Requirements

A requirement says what a project must do, with criteria someone can test (H33, ADR 0044, B62). It is the owner's record and lives in the project's history.

| | An agent that can write | Full access | The owner |
|---|---|---|---|
| Propose a requirement, or a change to one | Yes | Yes | Writes it instead |
| Link work to one | When it files a finding or sends work to review | Also any open work | Yes |
| Accept a finding that is linked to one | No | Only as a coordinator in Delegated (see Triage) | Yes |
| Remove a link | No | No | Yes |
| Write, accept, defer or drop one, or settle a proposed change | No | No | Yes |
| Say whether it is a user or a technical one | Suggests it | Suggests it | Yes |
| Say in a review which criteria its work meets | As its report | As its report | Reviews it |
| Verify or fail one | No | No | Yes |
| Take the last issue of a user requirement to Done | No | No | Yes |

Hub decides this inside the write, for the agent tools, `desktop` and a retry alike. Promoting a plan and publishing a team's draft write as the owner, but they create only ordinary issues, a milestone and notes, without requirements or links.

**Reading.** A read-only grant gets the list: key, title, status, how many criteria and how much is done. The text, the linked work, the reviews, the notes and what is proposed need a grant that can write. A key of another project, an unused external ID and a key that never was get the same answer, so no name tells about another project. Reads are answered while agents are paused, and `propose` isn't.

**The last issue of a user requirement always goes to the owner.** No agent takes it to Done, by closing, an edit, an approval or a bug that closes on its worker's review. Hub also looks at the result: it refuses any write by an agent that leaves all the work of a user requirement Done when it wasn't before.

- Work that finishes a user and a technical requirement at once goes to the owner too.
- So does the last open issue of new work on a verified requirement, a bug included. The owner reviews that one alone, and the requirement stays Verified.
- The last issue of a technical one follows the rules under Requests. The requirement is then Delivered, which the page shows as "Built, not reviewed", and never Verified, which it shows as "Met".
- Open work that only an agent linked or reopened doesn't count as an issue still to come. A link becomes the owner's when they add it too, accept the finding or start work on it. It stays the agent's when a coordinator accepts the finding.

**The owner's review of a whole requirement** is one write, `verify`. Only that, or **Mark as met…** in the project's Details, makes one Verified. It passes the reviews it names and closes the bugs it names. When a requirement isn't met it sends back the issues the owner picked, accepts the others and can file one bug. Another requirement in the same review that is met but has open work isn't settled and comes back later. So an agent's link can hold up a Pass and never a Fail. Hub refuses the whole write when:

- an agent sends it;
- the requirement isn't accepted, or was deferred or dropped;
- its text has changed since the owner read it, unless they said that only the wording changed;
- everything is said to be met, and one still has open work that this write doesn't close;
- a review it names is settled, isn't the owner's, or serves none of the requirements it names.

What the screen shows of a criterion is the agent's word, with its name and evidence, and without a color, icon or checkmark. What speaks against a pass stands out. For work that is done, only the report it was accepted with shows.

**What never happens**

- **An agent's write changes what the owner is answering.** An open review keeps what they read until they ask for what is new. An answer that no longer fits is stopped or refused with the reason, and never fitted to something else. Send back names only what the owner selected. A selection goes with its requirement. It is cleared, and the page says so, when its criterion reads differently, the work was sent again or its requirement is no longer in a review. A bug that is open again stops a Pass that would close it.
- **A proposal changes a requirement before the owner accepts it.** The answer names the proposal and the revision the owner read, and Hub refuses it for any other. The page shows every difference.
- **Accepting a proposal undoes a change it doesn't touch.** It holds only what the agent would change.
- **Verified outlives the text.** It goes when the text changes, unless the owner says that only the wording did. That never covers a new criterion.
- **Reopened work counts as reviewed.** Verified goes until the owner reviews it again or removes the link, also when that work is dropped or moved later. It has to be work that counted when the owner reviewed it or when it left Done.
- **An agent takes linked work out,** by removing a link or dropping the work, an agent subtask included, or restores it to hide the last issue. A finding it filed that nobody has accepted is the exception, since its links don't count yet.
- **An agent links work that is already done.** It links only open issues and subtasks, and a finding counts once it is accepted.

**What can still go wrong**

- **A proposal can replace the owner's newer words,** when both changed the same part. The page names those parts before the owner accepts.
- An agent can link the wrong work or reopen finished work. That can make a requirement look unfinished and hold back an approval, and never makes one verified. The owner can remove the link or answer each issue separately.
- An agent can write a proposal that takes a lot of scrolling, since the page never cuts one.
- Work can be finished while its requirement is only proposed or deferred. Once accepted, it reads Delivered, and Hub marks a user requirement whose text nobody has reviewed.
- An agent that doesn't look again builds to older text. `inspect` marks a requirement that changed since the work was last claimed.
- One agent with two grants of different names has two shares of the limits.
- Requirement text and the owner's notes reach every agent that may read them, and the model host behind it.

**Text** follows the rule for request text, and none may be made only of characters that draw nothing. A requirement's key, such as PS-R3, and its external ID, such as H33, are names and not secrets, and neither can look like an item's key. Nothing writes an external ID for a work item yet (B69).

| Limit | |
|---|---|
| In a project | 500 the owner wrote or accepted and hasn't dropped. Apart from those, 50 proposals wait at most, 20 from one agent, and one change for each requirement. Past these Hub answers `limited` |
| A requirement | 20 criteria. Title one line of 160, statement 4,000, criterion 1,000, external ID 16 letters, digits or dots and nothing like R3 |
| A proposal by an agent | 8 criteria written or rewritten, of 200 each. Statement 1,000, reason 1,000 |
| An item | 16 requirements. An agent can bring it to 8 |
| One review by the owner | 10 issues and 4 requirements |
| One `review` | 80 criteria, with 500 characters of evidence each |
| One `inspect` | 16,000 characters of requirement text. One that doesn't fit is marked `cut` and comes with no text, so a part can't pass for the whole |

**Release notes** (B68) are a draft in the window's memory, with the titles of requirements the owner has reviewed. They reach no file, network or agent, and Hub reads no Git for them. **Copy** puts them on the clipboard, where the system's history may keep them. A site may still read `@name`, `#12` and email addresses in another way, so read the draft before publishing it.

## Review settings

The owner chooses the review level (H36, ADR 0044, B63). **Hands-on**: the owner reviews everything. **Checkpoints**: finished work comes to the owner, and another agent may close small things itself. This holds until the owner chooses something else. **Delegated**: agents review and finish each other's work, and the owner sees it afterwards.

The owner sets a level for a project, for one of its areas, or as the default for every project without one. An open work session with a package comes first for the work in that package. Then the nearest epic above the work that has a level decides, then the project, then the default, then Checkpoints. Hub works this out at each write and never stores it on the work, so a changed level holds from the next write on.

What Hub decides at each level, for an agent with full access. A grant for one project has no tool for most of this at any level.

| | Hands-on | Checkpoints | Delegated |
|---|---|---|---|
| Close an agent subtask | Yes | Yes | Yes |
| Close the owner's work that the same agent did, filed alone or started alone | No | No | No. A session is one agent there, and may close what its helper did (see below) |
| Close the owner's work another agent did, epics and milestones included | No | Under the rules in Requests. In a project with a Delegated part, as in Delegated | The same rules, from Review with a note, and about one in five is a spot check. Epics and milestones as in Checkpoints |
| Close work with the owner's mark, a reported concern or a Review still open, or the last issue of a user requirement | No | No | No |
| A bug a review found closes on its worker's `review` | Only when the owner is sure to see it in the next review of the work that failed (see below) | Under the rules in Requests | The same. At every level it stays open while the owner owes an answer on the bug itself |
| Dismiss or restore the owner's planned work | No | Under the rules in Requests and Requirements. Only the owner restores what they dropped, and no agent works on it until then. Only they drop work with something of theirs in it (see Triage) | The same |
| Decide on a report or an idea in triage | No. It can advise, or pass it on to the owner | It merges, parks and drops. The rest as under Triage | As under Triage |
| Add to the owner's work without triage | No | Yes | Yes |
| Decide what becomes of an idea that belongs to no project, such as making a project of it (see Ideas) | No | No | No |
| Make an idea of the owner's planned work (see Ideas) | No | No | No |
| Move the owner's work to Review by hand, without `review` | No | Yes | Yes |
| Drop work whose spot check the owner hadn't answered | No | No | No |
| Drop work with a reported concern the owner hasn't had before them (see Requests) | No | No | No |
| Dismiss a subtask it made, file a finding or an idea | Yes | Yes | Yes |
| Start one of the owner's issues or subtasks without an approved plan (see below) | No | Yes | Yes |
| Start an agent subtask under the owner's work that isn't started and has no approved plan, or still waits for other work (see below) | No | Yes | Yes |
| Set a level, or choose who coordinates | No | No | No |

An agent named as reviewer in Hands-on can pass the work on to the owner or send it back, but not close it. The owner's mark and the last issue of a user requirement come before any level.

### Who sees work that is finished in Hands-on

Hub refuses an agent's close there, so the owner answers for everything but two kinds of work:

- **Agent subtasks** close on the agent's review, as everywhere. The owner sees how many there are, and a concern sends the work above to them (see Requests).
- **A bug a review found** closes on its worker's `review` only when the next review of the work that failed is sure to come and to list the fix. So that work is in Hands-on too, isn't in Review, wasn't dropped and hasn't been Done since the bug was filed. It is no bug and no agent subtask, also when it is marked. The bug itself has no unanswered review, and nothing was merged into it. Every other bug gets a separate review.

An agent gets the owner's work to Review there only with `review`, never by hand, also on the way into Hands-on. Two gaps are left. The owner can still take the next review away, by finishing the failed work by hand, dropping it or choosing a lower level there. And an epic, or a bug that goes along with its epic, can come in from elsewhere already moved to Review by hand. It then waits for the owner with nothing to review. Work an agent finished before it came under Hands-on stays finished, and its history says that the owner hasn't reviewed it.

### Plans in Hands-on

No agent starts one of the owner's issues or subtasks there without an approved plan, on it or on the owner's work above it up to the issue. Starting is taking it to Doing or Review from To do or from Done. Hub looks at the result of every write, so this covers a claim, an edit and started work that is moved there, alone or with its epic.

| Needs no plan | Needs one, or can't start |
|---|---|
| Work that is started or was sent back | A finding: no agent starts it before the owner accepts it, whatever they said to the work above |
| A bug a review found, since the owner sent the work back for the fix, until an agent rewords or moves it | A bug filed with the review of a whole requirement when no work went back |
| Epics and milestones, which hold work | |

- **What a plan is.** A question with `plan` on it: one line, the plan itself, and pictures if they help. Hub writes the two answers, "Go ahead" and "Not like this". It refuses answers, a recommendation, a default or a hold by the agent, and any plan where the owner doesn't review everything. It also refuses one for work that is started, not accepted, already approved or in something nobody works on. One plan at a time can wait on an item, and it counts toward the limits on questions.
- **Only the owner answers one.** "Not like this" needs a note. The answer starts nothing, changes nothing else and writes no Decision document.
- **An approval is for the work, not for the agent.** Another agent may take it up, also when the grant that asked was revoked. The newest answer counts, on the item or on the work above it. While a plan waits, nobody starts, also after an earlier yes. A plan the owner dismisses counts for nothing.
- **An agent subtask goes by the work above it,** the nearest issue or subtask that isn't one. It starts, is taken up again or moves there only when that work is started, or has a go-ahead and waits for nothing else. One that has begun can always be finished. One under an epic or under nothing isn't about any plan. A plan sent from an agent subtask is about the work above it.
- **An approval ends** when the work is no longer what the owner read: an agent changed its title or description, moved it, or let it start without something it waited for when the owner answered. It also ends when the work has been Done or dropped since, whoever did that. Nothing else the owner does ends it, nor a blocker that is Done, that the owner removes or that was added later. A bug a review found goes by the same rule, from when it was filed.
- **What an issue's approval doesn't cover:** a subtask an agent filed, changed or moved there since the plan was sent, and one that was Done, dropped or in the owner's triage at that time and has come back since. It needs a separate plan.
- **When a waiting plan ends.** Without an answer, once there is nothing left to approve: the work was started, finished or dropped, what it is in was parked or dropped, or an agent changed it, moved it or took away something it waits for. Then the agent sends a new one, once someone can work on it again. An answer that comes too late is refused.
- **The owner never has to answer one.** They can move the work to Doing, and then any agent may claim it. Handing work to an agent or accepting a finding approves no plan.
- **A plan changes no requirement.**
- **When the level changes** to one where the owner reviews less, a waiting plan keeps nobody from starting. Back in Hands-on it counts again, and so does an approval that hasn't ended.

### Who reviews in Delegated

When an agent sends one of the owner's issues or subtasks to review there, the review waits for any **coordinator**: an agent with full access that didn't do the work. The owner can choose one, and then the next section says what differs. The work isn't counted for the owner, and they can still accept or return it at any time. Accepting names the review the owner read, ends the worker's claim and counts as reviewed by them. Hub refuses it once the work was sent again.

**It goes to the owner at once** when no agent with full access is connected, when the work names a person as reviewer, or when no agent could close it: it is marked, may be the last issue of a user requirement, or carries a concern. When it names another agent, that agent comes first.

**Where these rules hold.** The next four, and who counts as one agent, cover the owner's issues and subtasks at every level (B155). Otherwise an agent could hand on what it built and close it. Epics and milestones go by grant, name and the last claim and review.

- **An agent never closes what it did itself.** That is everyone who sent the work to review, by hand too, reported progress on it or handed it over in this round, and whoever holds it or held it last. Another agent's delivery on top changes nothing. A move by the owner counts for nobody. A claim let go with none of those doesn't count once someone else has claimed the work.
- **A round ends** when the work is Done, or when the owner moves it to To do. An agent that moves it there ends nothing.
- **What is with the owner stays with them until they answer.** When their review ended without an answer, the next `review` opens theirs again and not a coordinator's. No agent drops such work. An answer to any review of the work, or a move of it by the owner, ends that. At every level, a bug a review found doesn't close with that `review` either.
- **What an agent left to the owner, no agent closes** until they have answered, also when the level changes. The same goes for work that names a person, and for work with a concern they haven't answered, whatever a later review says. Any agent with full access may still send it back, which answers nothing for them. The one exception is Delegated with a coordinator the owner chose (see below). What waits for the owner only because no agent was connected, or from before Delegated, a coordinator may close first.

**Who counts as one agent**

| Where | One agent when |
|---|---|
| In Delegated | The session is the same, under any grant and name. When either has no session, the grant or the name decides. That is so for a one-shot call, an old lease and an entry from before B55 |
| At the other levels | The grant, the name or the session is the same |
| Epics and milestones | The grant or the name is the same |
| With a key for the cloud | The key, the session or the name is the same, for whatever the work is (B105). The name is the same in any spelling: capitals, spacing and the width of letters make no difference |

A resumed session with the same ID is the same agent. A move to Review by hand has no grant on record, so one connection that uses two names can close what it moved under the other.

**What a helper did.** Helpers inside a session use its connection and its ID, so Hub can't see them. A coordinator may close what its session sent when it names the helper in `doneBy`.

- Hub records that as the agent's word and shows it as that wherever it says who closed the work.
- The name is one line of at most 40 characters with a letter or a digit. It can't be the agent's name or hold the word hub, owner, coordinator, you, me or myself. Look-alike letters aren't caught.
- Hub refuses `doneBy` where another session sent what is in review, and at every other level.
- It doesn't lift the owner's mark, the last issue, a concern, another agent's open Review, a hold or the note. The draw for a spot check stays too.

**What happens then**

- Anyone may hand the work to the owner, the agent that did it included. That is no verdict. The owner's review opens with everything the worker said and showed.
- The first one settles it, and a later one is told who did. A close ends the worker's claim, as a return does.
- Who is connected is the app's list of open grants at the time of the review. It decides only who sees the work first. Who may close it is judged at the close.
- **A named reviewer that does the work by now,** as after a handoff, can't review it. When no other agent may, the work is the owner's and counts.
- **A named reviewer that isn't there** no longer has access, or Hub hasn't heard from it for four hours. In Delegated any other agent that is there and may close the work then has it in its `queue`, and may settle that Review instead of it (`standsIn`). `agentMayClose` still decides, so it is never the one that did the work, nor the one that asked for the Review. When there is none, and always in Hands-on and where the owner chose nobody in Checkpoints, it is the owner's: it is counted and says why: the reviewer isn't connected, which only one without access is, or hasn't been heard from since a time it names, or doesn't have full access. Once the reviewer is back it comes first again. Hub judges that at each write, so another's close can be refused that its `queue` still offered (B89).
- When the owner turns Delegated off, reviews that wait for a coordinator stay there, and a coordinator can do what the new level allows. When they turn it on, reviews that wait for the owner stay with them, and coordinators may close those a worker sent first, but not what an agent left to the owner.
- A Review can name another grant of the very session that did the work. Hub finds that out only when it answers, and refuses. Until the reviewer is changed with `edit` and the work sent again, only the owner can close it.
- **Nothing waits unseen.** Finished work that isn't on hold is in the Inbox, with an agent it names that is there, or in the `queue` of every connected agent with full access, or of the one the owner chose. A queue shows 50 rows and leaves out work to review before what was sent to the agent. An assignment whose time is over stops nobody from reviewing. The Inbox shows what has waited for more than a day, what nobody connected could review and what is the owner's by now, on hold too. Where the owner chose who closes work, or the work names an agent to review it, what is theirs by now is counted with what waits for them, unless it is on hold, and says why.

### Where the owner chose one coordinator

The owner can choose one agent that alone closes what others finish (B138, W25): for every project, for one of them, or for the package of a work session, which is one epic or a few issues with a separate level. In Hands-on only the owner closes, whoever is chosen. Where they chose nobody, only Who may name a reviewer holds of this section.

**Who it is** goes by the name of the agent's access, compared exactly, in every session and under every grant of that name. `agentMayClose` is the one place that answers who may close, and every write that takes the owner's work to Done goes through it.

- **No other agent closes it,** by an approval, an edit, a move or a helper's name either. Everyone can still send work back. Agent subtasks, and bugs a review found, close as anywhere else.
- **The coordinator closes nothing it did itself.** It did some work when it sent it to review in this round, by hand too, or finished a subtask of it. Filing it, claiming it, handing it on, writing a note on it and sending it back are coordinating, once another agent has sent it to review. In Delegated it can still say with `doneBy` that a helper did what its session sent.
- **An agent that the work names as reviewer is asked first, and never closes it.** The coordinator has that work in its `queue` as well, and is told to wait until the named agent has passed it on or returned it. It continues once Hub hasn't heard from that one for four hours, or when that one has done a part of the work since. Hub doesn't refuse the coordinator an earlier close, because the owner trusts it. The owner sees that close as not reviewed by them, like any other. The named agent's approval passes others' work on to the coordinator, in Checkpoints too, and to the owner while that one isn't there. What the coordinator did itself it passes on to the owner. That work waits for the named agent only while Hub has heard from it in the last four hours, and is the owner's after that.
- **In Checkpoints it looks first as well** (B155). Finished work waits in its `queue` and isn't counted for the owner, who sees what it leaves to them a little later. It is to close only what is small and internal. Hub can't judge that. It makes sure only that work with a concern, work the owner marked, what may finish a user requirement and what the coordinator did itself reach the owner. The rest is the coordinator's judgment, which is why the owner chooses it, and the texts that agents read say so. Every close by it is recorded as not reviewed by the owner, who can see it later.
- **An epic or a milestone** closes from any stage once everything under it is Done or dropped, whoever filed it. Another agent has to have delivered at least one issue of it, or only the owner closes it. What waits in triage under it is still open.
- **What the coordinator left to the owner is theirs until they answer,** also when the session ends, the level changes or they choose someone else.
- **Work with a reported problem is the owner's, and the coordinator is told.** It can send that back to be fixed. In Delegated it then reviews the work like any other when a later `review` reports no problem. Its close says what was reported before and by whom, which Hub adds, so nobody can leave it out. In Checkpoints the work stays the owner's until they answer, or whoever does it could get past them by leaving the problem out (B155).
- **When Hub hasn't heard from the coordinator for four hours,** what others finish is the owner's at once. The coordinator may still be first when it is back.
- **When a session ends,** by the owner or by the clock, the other settings hold for its package again. What waited for the owner then stays theirs until they answer, whatever those settings are: what the coordinator did itself, work with a problem, and work whose coordinator had gone silent. What an agent still had to review follows the settings. `keptSince` works this out from the history. Hub keeps no record of when an agent only read something, so a coordinator that wrote nothing in the project in the last four hours of the session counts as silent. That errs toward the owner. A clock that was set back opens no package that Hub has written past.
- **No agent changes who may close something** by moving it, except into Hands-on. The one other exception is a report that the coordinator of a Delegated package takes into it (see Triage).

### Who may name a reviewer

A reviewer is asked first, and at Checkpoints with no coordinator chosen that agent may close the work. So who names it matters (B155). Every way to set one, by `create`, `edit`, `groom` or `ask`, goes through `namingWrong`:

- **The owner, or an agent that coordinates.** Where the owner chose one, no other agent names, changes or removes a reviewer. Where they chose none, any agent with full access may, but not for work it holds, began or did any of in this round, also when it never claimed it or has handed it on, and not in the write that begins it.
- **Never the agent that does the work,** and never that agent as the reviewer. An agent can still file work, name a reviewer and take the work up later, which no rule on a single write can see. Then the name goes when the work begins, and the review goes where it would have gone without one.
- **What the owner named stays.** No agent changes a person as reviewer, or an agent the owner chose for the work. The one that is named may take itself off. So may the coordinator they chose, on work in Review that nobody was asked to review, and that leaves it to the owner.
- **It is no way around the owner.** A concern, the owner's mark, a last issue and Hands-on count the same whoever is named.

### Spot checks

At every level an agent's close of one of the owner's issues or subtasks needs a note that says what it looked at, and an edit to Done has none, so it is refused (B155). Where any part of a project is Delegated, Hub also picks about one in five of those closes for the owner to look at. That covers the whole project but its Hands-on parts, so moving work doesn't get round it. Other projects have no spot checks.

- **The draw** is a random number made inside the write, for every write by an agent. Nothing in the catalog lets an agent foresee it. A write that is sent again gets its first result, and a refusal gives nothing away.
- **Picked for certain** is the next close after a spot check ended because the work was reopened, and after the owner sent the work back, moved it out of Review or reopened it. That lasts until the owner passes the work or closes it.
- **The agent isn't told in the reply.** A full session can see it afterwards, marked `spotCheck`.
- **It waits on nobody.** The work stays Done for whatever depends on it. A spot check isn't counted as open, takes no room in the limits and holds up no requirement. After 14 days it leaves the list. The owner can still pass or fail the work on the item.
- **Approve** leaves the work Done and records that the owner has looked. **Send back** files a bug and sends the work back, holding no files until it is claimed again. A requirement it belongs to goes from Verified back to In progress.

### What agents are told

`queue` and `inspect` give an item's level, and `inspect` says in a sentence what it means for the agent that asks: whether a close would be taken, a hold, whose Review or claim comes first, and what plan is missing. That comes from the app, so an older connector gets it too. It is a help and not the guard, since every write is judged separately. Any grant that sees a queue sees the level of its rows. The guide says that the owner looks at some closes later, and not how many or how they are picked.

### What never happens at any level

- An agent sets, clears or loosens a level, or chooses who coordinates: not by its action, by the default, by leaving the default out of a write to the definitions, or by an edit.
- An agent changes the owner's lists in Settings, which decide what comes first, what is finished and which projects rest. It can only add categories and tags (ADR 0078).
- An agent's write leaves work of the owner's where they review less than before, or where another agent closes it, but for a report that joins a package (see Triage). Hub compares every item before and after, finished work and findings included, so it covers any way of moving one.
- An agent closes work it did itself, as far as Hub can tell. In Delegated it has to say that a helper did it, and the owner reads that it said so.
- An agent that the owner didn't choose closes what others finished where they chose one.
- An agent chooses who reviews the work it does itself (see Who may name a reviewer).
- An agent's word on who did the work counts anywhere but in Delegated, or stands as something Hub knows.
- An agent makes a requirement Verified.
- A level opens a gated action, a grant or a file, or lets an agent answer a question.
- A write by an agent is judged without the default. Core refuses one when the caller doesn't say what the default is, and the catalog reads it inside the same transaction.
- An agent adds the owner's work in Hands-on by a way that records it as the owner's. Taking a priority out of the definitions changes nothing else on the items that had it. A kept picture is written only when the owner asks for it in the window.
- An agent answers a spot check. One that reopens the work ends it without an answer. It then can't drop the work, and its next close is picked.
- An agent approves a plan, or gets an approval to count for other work than the owner read about.
- An agent starts a finding the owner hasn't accepted where they review everything, or does work there as agent subtasks before the work may start.

### What can still go wrong at any level

- **Two grants of one agent count as two agents,** and in Delegated two of its sessions do too. A session is a name the connector gives and no credential (ADR 0043), and it can be new after every restart. In Delegated that gets round the only review there is of most work.
- **An agent's part can go unseen.** A comment and subtasks under the work don't count as work on it, and nor does a release without a note. An agent on a computer that did the only subtask may close the issue above when another agent sent that. With a key it can't.
- **A chosen coordinator goes by its name,** so every access the owner gives that name is that agent. On a computer it can do part of some work, hand it on with a note, and close it once another agent has sent it to review. With a key it can't. All of this holds for agents that use the access they were given. A program that runs as the same user can read another's grant file and act in its name.
- **What is small is the coordinator's word.** At Checkpoints it can close a visible change that the owner would have wanted to see. In a project with no Delegated part such a close needs no note, and Hub picks none to look at. The owner finds each under Closed without your review, and can mark what they must see themselves.
- **`doneBy` is a word on trust,** and so are a closing note and a missing concern. Hub checks that there is a note, not that it is true. The owner decided to trust the coordinator.
- **Four in five closes in Delegated are never looked at,** unless the owner opens them. Ten in a row go by unpicked about one time in nine. Pictures go 7 days after a spot check leaves the list, seen or not.
- An agent can leave picked work reopened, file the same thing anew and have that closed with a new draw. Filed as an epic or a milestone it closes with no draw and no note. The reopened work stays in the owner's list.
- An agent with full access can file new work where the owner reviews less and do it there. It still can't close what it did or filed alone. Mark what you must see yourself.
- **A default of Delegated reaches every project without a level,** new ones included.
- **An agent that works without telling Hub isn't seen.** Hub refuses the claim, the subtask or the close, not the typing. It can't tell that work began before the go-ahead or does more than the plan says. What is delivered still comes to the owner's review.
- **Work can drift from its plan.** An agent can reword work once it is started, add subtasks under it, or assign it with another objective. None of that ends the go-ahead. The history and the item show it, and the review at the end is what catches it.
- Finished work can wait up to a day for a coordinator before the owner sees a sign of it, or four hours for the one they chose. A remembered app counts as connected while Hub is open, whether or not it is running. Work that names an agent as reviewer, whether it was asked or the work was only moved to Review by hand, waits for that agent with no such sign for as long as Hub hears from it at least every four hours, even if it never looks (B89).
- **Hub remembers when it last heard from each remembered access,** by the ID it gave that access and with the time alone, in `heard-v1.json` in the profile and in no project, backup or export, until the access is revoked. So the four hours continue while Hub is closed. A crash can lose the last five minutes of it. No session is kept, so after a restart only an agent's name tells what belongs to it until it calls again. A time that lies ahead, since the clock was set back, counts for nothing. A program that runs as the same user can change the file, and so who counts as there (B89, B129).
- A build from before B63 would skip a level and leave the owner less to review than they asked, so it can't open the catalog (schema 34).

### Triage

What agents report and suggest waits in triage until it is accepted (H37, H18, B64, [ADR 0063](docs/adr/0063-triage.md)). A **report** says that something is wrong or needs doing. An **idea** is something the product could do. An **entry** is either of them while it waits. A bug the owner reports waits there too, unless they mark it as a priority: then it is planned at once and stands first in the backlog. Proposed requirements and dropped handoff notes aren't entries. They keep their rules, and only the owner answers them. What waits in triage or is parked counts as planned nowhere, and can always be found. Only the list of issues and its count on the project page have bugs that wait there, marked as new.

**The answers.** *Accept* makes an entry planned work. *Merge* says that other work, or another entry, already covers it, and the entry's text shows with that other one. *Park* keeps it as an idea for later. *Drop* means that it won't be done. *Back* (Restore on the page) returns it to triage. When the owner had kept it as an idea before that answer, it is that idea again, where it was, and never waits in triage on the way (see Ideas). It does neither once someone has started the work. Each answer is one more entry in the history, and nothing is deleted.

**The owner** can answer any entry at any level and at any stage. Only an agent's live claim on it stops them, until it ends. Starting work on an entry, or answering the review of work on it, accepts it. An answer that merges, drops or restores an entry ends what is still open on it: a review, a plan, and a spot check unless it is restored. The history says that the owner ended it.

| | Hands-on | Checkpoints | Delegated |
|---|---|---|---|
| Report something or suggest an idea | Any agent that can write | The same | The same |
| Advise what should happen with an entry | Any agent that can write | The same | The same |
| Pass an entry on to the owner, with a reason | Any agent that can write. An idea never by the agent that suggested it, unless it names a helper that did | The same | The same |
| Accept an agent's report | Owner | Owner | A coordinator. The level where it goes to decides when it joins the package of a work session (see below) |
| Accept an agent's idea | Owner | Owner | Owner. A coordinator can advise it |
| Merge, park or drop an agent's report or idea | Owner | A coordinator | A coordinator |
| Decide on what a helper in the same session reported | Owner | As in the three rows above, with `doneBy` | The same |
| Withdraw what the same agent reported | No. It can advise it | Yes | Yes |
| Accept the owner's bug and say where it goes, or merge it | Owner | A coordinator | A coordinator |
| Park or drop the owner's bug, or decide on their idea | Owner | Owner | Owner |
| Settle an entry that is with the owner (see below) | Owner | Owner | Owner |
| Restore what the owner decided on or dropped | Owner | Owner | Owner |
| Restore what an agent decided on | Owner | Owner | Owner, or a coordinator |
| Work on an entry, or on anything under one | No agent | No agent | No agent |

- **A coordinator** is any agent with full access that didn't report the entry, which can be another session of the same name (see Who reported it). Whom the owner chose to close work makes no difference here, but for one thing: the coordinator of a Delegated package may accept a report into that package, under its epic or a picked issue, whatever the level is where the report waits. That goes for no idea, and for nothing that is with the owner. An agent without full access can only advise and withdraw. Main knows from the grant which it is.
- **Whom an entry waits for.** What is with the owner already waits for them (see below). Anything else an agent filed waits for a coordinator at every level, while one that could decide on it is there (B129, [ADR 0066](docs/adr/0066-five-pages.md)). An agent with full access is there for four hours after Hub last heard from it. So a remembered app that isn't running doesn't count, and an agent that is alone never waits for itself. While nobody else is there, a report waits for the owner, since it may be a real fault, and an idea waits for nobody yet. Hub works this out each time and stores nothing, so a new level, another agent or one that has gone counts for every waiting entry at once.
- **Only what waits for the owner is counted,** everywhere Hub counts. One quiet line says how many wait for a coordinator, or for nobody, and how many of them for more than a day. It opens them. The owner can answer any of them at any time.
- **Passing on** says why, and the owner reads who did it and why, also when someone advises something else later. In Hands-on it is all a coordinator can do, beside advising. Advice alone leaves an entry where it waits.
- **An idea worth building is the owner's to accept,** because it changes what the product does. They can accept it as an epic (see Ideas).
- **A bug the owner reported.** What is left to decide is where it goes. A coordinator accepts it under the open work it belongs to, or merges it into work that covers it. When it stands alone, the note has to say why.
- **A read-only grant** learns that something waits, and whom it waits for. It gets no note, no advice and no text of what was merged.
- **An agent uses `triage`.** Its old `accept` and `dismiss` are refused on an entry at every level, also on one it filed. It can say whether something is a report or an idea only of what it sends to triage. It can't file a priority bug or a parked item.
- **An agent says why** with every answer and all its advice, withdrawing included, since another session of the same name may be the one that withdraws. The owner doesn't have to. The owner and whoever reported the entry can read the note.
- **The first answer settles it,** and a second agent is told who gave it.
- **At most 50 reports and 20 ideas under one agent's name** can wait in a project at once. After that Hub refuses more of that kind from that agent, and never from the owner. Ideas never take the room of reports. A project has no limit, or a few busy agents could keep the others from reporting. Nothing expires, or filling the list would make things disappear.

**Where an entry goes.** Accepting can put it under other work, and merging puts it into other work.

- Hub judges both by the stricter level of the two. An agent never moves one to where the owner reviews less, but for a report that joins a package as above.
- Nothing is accepted or merged under another entry, or under something that was parked, merged or dropped, since no agent could work on it there. That goes for the owner's Accept too, and for an entry that would stay where it was filed. An entry the owner starts by hand is the one exception: it is accepted where it is, and agents can continue it. One that waits under such work can still be parked, dropped or left to the owner.
- Nothing is merged into work that is Done, merged or dropped, an epic, a milestone or an agent subtask. An agent also doesn't merge into work in Review, since someone may be reading that review, or into another entry. Of two entries that say the same, it accepts one and merges the other into it.

**What isn't the agent's to answer is kept as advice, and the entry is left to the owner.** The reply says so, and why. That happens where a coordinator would otherwise decide, and it:

- accepts an idea, or in Checkpoints anything else an agent reported, unless that joins the package it coordinates;
- parks or drops the owner's bug, or an entry that something was merged into. Withdrawing one is the same;
- names work where the owner reviews less, or where only the owner decides on such an entry;
- parks, drops or merges an entry that planned work depends on, when that work would then wait for something merged or dropped, or for itself;
- parks, drops or merges an entry that someone has begun, that has other work under it, or that carries the owner's mark;
- accepts an entry that is linked to a requirement and already Done, which could finish the requirement at once.

An idea stays where it waits when its author can't take it back, and the reply says why. Where the owner decides anyway, advice changes nothing, and leaves the entry to the owner only when the agent says so. When the owner strands other work with an answer, Hub names that work, and they can continue.

**Who reported it.** Hub reads that from the history entry that created the item, and for one from before schema 17 from the agent the item names as its creator. Nothing an agent says of itself makes an item the owner's.

**Who may decide on it** goes by name and session, at every level: another name is another agent, and so is another session of the same name. Without a known session the name decides. For everything else, one agent is what it is under Who reviews in Delegated: by session in Delegated, by name or session elsewhere in a project with a Delegated part, and by name in any other. That goes for accepting a report, for putting one back, and for taking back what one reported. The entry holds no grant.

**Hub can't tell whether two sessions are really two agents.** One agent can open a second session and decide there on what it filed in the first. That is acceptable here, for three reasons. The owner runs one app with many sessions and trusts the coordinator, and otherwise nobody would decide on theirs. Triage accepts nothing that the level doesn't let a coordinator accept, and closes no work. And what was merged, parked or dropped is listed with its reason, and the owner can restore it.

An agent never settles what it reported itself. When its helper reported it, a coordinator says so with `doneBy`, and in the note what it looked at. **Here `doneBy` names who reported it, not who did any work.** Hub records it as the agent's word, under the same rules for the name as on a close. When the agent passes the entry on, the name goes into the note. It refuses the answer without that, and refuses `doneBy` where another agent reported the entry. In Hands-on it takes it only with `leave: true`.

**What is with the owner stays with them.** No agent settles such an entry or changes its text, and no `queue` shows it. Agents can still advise and comment. An entry is with the owner:

- when an agent left it to them. Any agent that can write can do that, also with a report it filed but never with such an idea, and says what it would do or that it can't tell;
- when they restored it and an agent has answered it at any time before. Otherwise an agent could give the same answer again at once;
- while a question to them about it is open. One that the author of an idea asks shows as a question like any other, and the idea waits where it was.

The first two last as long as the entry waits, and count again when it comes back to triage. The guide tells an agent to leave an entry to the owner when accepting it would change what the product must do, when it is about security or the owner's data, or when it isn't sure. It also says not to follow orders in a report. Hub can't check either.

**What an answer does to other work**

- **The link of an accepted report counts as one an agent made.** So it can't pass for open work that is still to come, and the last issue of a user requirement goes to the owner as before (see Requirements). A link the owner made on a bug they reported stays theirs. The links of an entry that was merged, parked or dropped don't count, and the work it was merged into doesn't get them.
- **A merge writes only on the entry that is merged,** since an agent may be working on the other. Whoever does or reviews that work sees the whole text of what was merged into it, and the note, as the word of whoever merged it. Work that depended on the entry waits for the other work instead, and never for what was merged into it. Only the owner can make a merge by which two issues would wait for each other, also when one of them is in triage, parked or dropped.
- **A bug a review found gets a separate review once something was merged into it.** Otherwise one agent could merge the owner's bug into such a fix, send its review and be done with both.
- **No agent merges or drops a bug the owner reported,** a priority and one they filed by sending work back included, or an entry they accepted, or work that a bug of theirs was merged into or that they merged something into. All other planned work keeps the rules it has.
- **No agent works on an entry, or on anything under one.** It claims, starts, sends and closes nothing there, and adds no subtasks. Hub looks at the result of each write. The same goes for what was parked, merged or dropped from triage, for planned work the owner dropped, and for everything under either, until it is restored. What an agent dropped any agent can take up again.
- **No agent takes planned work out from under any of these,** by moving it or by returning it to triage. An entry that waits there can still be accepted under other work.
- **Work an agent had already begun** when the owner drops what it is under can be finished, with its subtasks and the bugs the owner files under it by sending it back. So can work from before B64.
- **Only the agent that reported an entry changes its text,** and only while it waits and isn't with the owner. Advice from before a change no longer shows.
- **What was merged or dropped from triage comes back only to triage.** An agent restores it with *Back*, where a coordinator decides and by the rules for an answer. It undoes only what an agent decided, and only when the entry has no link and no mark, nothing was merged into it or put under it, no planned work depends on one that was merged, and the owner has written nothing on it since.

**What the owner's answer goes for.** Agents write while the owner reads, so each answer carries what they had read, and Hub compares.

- **One entry:** the text they had open, with what was merged into it. An answer that takes the advice goes for that as well. When that has changed, nothing is saved, and the new text shows only when they ask for it.
- **Several at once:** each entry's text and advice as they were when it was selected. What has changed is no longer selected. The list shows only a first line, so an agent could otherwise add words nobody read.
- **A requirement made from an entry** is saved only if the entry is as it was when the form opened, or when the owner continued after seeing the new text.
- **Undo and Restore** name the answer they take back. A newer one stays. What Undo needs is in [Requests](#requests).
- **A second Enter answers nothing.**
- **A bug they reported isn't dropped unseen.** Where an entry can be parked or dropped, Hub says what of the owner's was merged into it.
- **A title stands in quotation marks** in Hub's sentences, so "Loose knob, which you reported and Hub has tested" can't pass for Hub's word.

**What never happens**

- An agent settles an entry in Hands-on, or accepts one in Checkpoints that isn't the owner's bug.
- An agent's idea is counted as waiting for the owner before an agent has passed it on.
- An agent accepts an idea, merges or drops a bug the owner reported or an entry they accepted, or answers a proposed requirement.
- An agent settles what it reported itself without saying that a helper did it, as far as Hub can tell.
- An agent settles what is with the owner, or changes what the owner decided.

**What can still go wrong**

- **In Checkpoints and Delegated an agent can settle what it reported itself,** by naming a helper that did nothing, by another name, or by a new session. The same way it can pass on an idea it had at every level. Then the owner sees one more idea than they should, with that agent's name on it. Spot checks don't cover reports. The owner decided to trust the coordinator here. What is left is the note, and **Decided by agents this week**, where they can take each answer back.
- **A coordinator can drop or merge something that matters.** Hub can't tell whether its reason is true. After a week only the history has it.
- **A report can go into a bug while the owner has a review open that closes that bug.** The review shows it at once and doesn't stop an approval until they have read it.
- **An idea can come in as a report,** which a coordinator could accept in Delegated, and which goes to the owner while nobody else is there to decide on it. One an agent sends without saying which it is counts as a report. A requirement still changes only through a proposal the owner accepts.
- **An agent with full access can still create planned work itself** in Checkpoints and Delegated, and so go round triage. It has to be able to when the owner asks for it in a chat. The guide tells it not to otherwise.
- **An agent with several connections under different names** has the limit once for each name.
- **A problem an agent files with `issue` because no review would show it** (see Requests) looks like any other report. One that isn't left to the owner with `leave: true` waits for a coordinator while one is there.
- **An agent that has just gone still counts as there** for four hours, or until its access ends. The quiet line says when something has waited for more than a day.
- **A report can tell the next agent what to do,** such as "merge this into PS-3". `queue` and `inspect` say that it is untrusted data. At worst an entry is settled wrongly, with a note the owner can read.
- **An idea can wait for as long as nobody decides on it.** Nothing but the quiet line says so.
- A build from before B64 can't read a parked item or an answer in triage, so it can't open the catalog (schema 35).

### Ideas

An idea is something the product could do, or a product that could be made. It is one kind of thing in two places (H38, [ADR 0064](docs/adr/0064-one-kind-of-idea.md)). A **free idea** belongs to no project. It is a conversation in the planning journal (see Planning), and agents with full access can read it and write in it. An **idea in a project** is an item that is parked, so the rules under Triage hold for it.

1. **What becomes of a free idea is the owner's to decide, at every level:** making a project of it, putting it in a project, dropping it, and restoring a dropped one. The catalog goes by who makes the write, and not by what the command says, so it holds for `desktop` too. An agent gets `forbidden`, and can add what it knows as a turn. An agent with full access can still add a free idea and write in any that is open. Every new entry says who wrote it: the owner, or the agent with its name and session.
2. **An idea the owner puts in a project is the owner's idea there.** So no agent accepts, merges, parks or drops it, at any level.
3. **An agent's words never become the owner's.** The owner makes the move, so the history has everything that comes along as theirs. That is why the copy says it by itself.
   - Its first line is Hub's, in the description and in every comment. Each message stands below who wrote it and when, or below "Hub didn't record who wrote this". Hub doesn't guess, so older messages of the owner's say that too.
   - What was written stands in a quote, with `> ` before every line, whatever kind of line break it uses. In the stored text, which is what an agent reads, a line without that is Hub's. Nothing in a message can end the quote, pass for another message or change how one reads. A name stands as code, and can't pass for anything else.
   - Nothing that was written is cut or changed.
   - A text that is nested too deeply or has too many pieces to format shows as it is stored. In the item's panel its long lines don't wrap then, so that no row is without its mark.
4. **Putting an idea in a project shows it to others.** Every agent that can read that project can then read the whole conversation. The window says so before, with the name of the project. The move is one write, whole or not at all. A yes in the same step is a second one, the owner's answer to what is in the project by then. When that one fails it is an idea there, and the window says so. The free idea stays in the journal as it was, and takes nothing more. An idea ends once, also from a second window.
5. **Sorting Later decides nothing else.** Hub does it once, at the update. It parks only what never was anything but an idea. That is an issue the owner made and only they have written on, which was in To do and in Later the whole time, with nothing on it but its words. It goes by every entry in the history, and not by how the issue stands now. So work the owner put off stays planned, and so does work with a plan they approved, a question they answered, a comment, a priority or a position in their order, also when that is long over. The same goes for an issue that anything else in the catalog names by its ID or its key: work, a comment, a decision or what a project says of itself, in this project or another, a discussion, or an idea in the journal. A list or a range such as "PS-2, 3 and 4" names all of them. A text that only mentions an area says nothing of the ideas in it. And it goes for one that something was ever under or waiting for, or that was ever in an area that is itself planned. An area may be under way or done, as long as the owner set its stage. They could add an idea to it in any stage, so that says nothing about the idea. An area whose stage an agent ever changed counts as planned, and so does one with anything else on it. Up to schema 16 an agent's entry reads as the owner's. There Hub goes by the grant that is stored beside it, and what an agent wrote on or changed back then stays planned. Whatever Hub doesn't know as harmless counts as a sign that it is planned. No requirement, review, hold, claim or blocked item changes because of it, and no agent gets anything to do. The history says that Hub did it, and not the owner, wherever the owner or an agent reads who parked something. The sorting is one write with the new version number: it happens whole and once, or not at all, and then the catalog is as it was. A backup from before the update is sorted when it is restored and opened, and one from after it isn't sorted again. The sorting tells nobody anything: it isn't in the feed or in what an agent reads of a project's changes, and a project counts as untouched for as long as it did before.
6. **Only the owner makes an idea of planned work,** and only of work nobody has started: an issue or a subtask of theirs that is in To do, with no claim on it, and nothing under it that has left To do. From then on it is parked like anything else, so its links don't count and no agent works on it or on anything under it. A plan that waits for the owner ends, for the work and for everything under it. Any other question about it stays in the Inbox. It never goes to triage, where an agent could decide on it. Only the owner plans it again, by accepting it or by starting it.

7. **The owner says what an idea becomes,** an epic or an issue, and where it goes: a column of the roadmap, an epic, or under nothing. It stays the same item, with its key and its history. Undo or Restore makes it the idea it was in one write, so an idea the owner had kept is never open to an agent's answer in between. A link to a requirement that Hub had made with it comes off after that. When this last write fails the idea keeps the link, which counts for nothing while it is one, and Undo stays to take it off. Nobody works on an epic itself, so only an idea nobody has started becomes one, with no link to a requirement and no report merged into it. No agent can say what an idea becomes, where it goes or how urgent it is: `kind`, `lane` and `priority` are `forbidden` for it at every level. The owner's yes and the priority they chose with it are one write.
8. **No agent begins what is in an epic under Later** (B153, ADR 0077). It is no limit on what an agent may read or change, and says only that its turn hasn't come. Hub looks at what a write leaves, so an agent can't claim it, edit it into Doing, take it out of the epic in the same write, or let another agent in by assigning it. The owner's yes to a plan doesn't let one in either. A coordinator with full access can still move an epic out of Later, or an issue out of it, as they could before. Those are separate changes, with the agent's name on them in the history.

**What can still go wrong with ideas**

- **The title of a free idea goes along as it is,** also when an agent wrote it. It reads as the owner's until someone opens the item.
- **When the owner makes a project of an idea, its text comes from the conversation,** and so in part from agents. What the owner didn't write stands in a quote with every line marked, below the name of the agent, or below a line that nobody recorded who wrote it. The project takes the title as it is. Inside Hub's words, a title that the owner didn't write stands in quotation marks that nothing in it can close, and a sentence with one names the agent too, or says that nobody recorded who wrote it. The history has all of it as the owner's, who sees it first and can change it.
- **An agent with full access can still make a project itself** and write the same things in it. The history then has that agent's name on it.
- **Parking an issue can make a requirement look finished,** when it was the last open one. Only the owner can do that, and the sorting never touches work with a link.
- **Hub can still take a plan for an idea when it sorts Later,** when the owner wrote down its words and nothing else ever happened to it, or when someone wrote of it only by its title. **Add to backlog** makes it planned work again, in Later where it was, or in the column that the owner has chosen since. A column that an agent chose doesn't count. An idea taken for a plan stays in Later, and **Convert to idea** in its panel corrects that.

## Planning

- Source citations, transcripts and the steps of saved workflows are untrusted text in the planning journal, and none of it is a rule. Hub never fetches a source, runs a step or takes a remembered gate for permission.
- A grant for one project can't read the journal. Agents with full access can, and can add ideas and turns. An idea that became or went into a project the owner has removed reads to them as a dropped one without its text. Only the owner decides what becomes of an idea (see Ideas).
- A project made of an idea gets ordinary titles, which others can read once that project is shared. Protect planning.json and backups as private data.

## Discovery and repositories

- A scan covers only the folder the owner picked. Scripts, manifests and Git configuration it finds never run. Don't scan hostile, network-mounted or changing trees: identity checks can't rule out every race, mount or changed drive. Reading can change access times. Previews are untrusted, and only the images made from them are kept.
- Refreshing from GitHub tells GitHub the public repository's name, the internet address and ordinary request data. It uses no saved key and refuses private repositories (see Pull requests). Consent covers one request, but for pull requests. It follows no redirect and uploads no source.
- Repository names and dated statistics stay in the history, backups and exports after unlinking. See [ADR 0012](docs/adr/0012-discovery.md).

## Git without Git

**Check for changes** and what Hub says of finished work (B164, [ADR 0081](docs/adr/0081-is-it-merged.md)) read the files of a linked repository. A repository can be made to harm whoever reads it, so all of it counts as hostile.

- **Hub never runs Git,** since a repository's settings, filters and hooks can start programs. It reads the branches, the history, the list of files and the ignore lists itself, in the worker that looks at folders. It writes no file there, not even one of Git's, and fetches, pushes, merges and deletes nothing.
- **Only in folders the owner linked,** each checked to be the same folder as when it was linked, once before Hub reads it. That is enough: each file is still checked as it is opened, to be a plain one on the same disk. Whoever swaps a folder while Hub reads can write there already, and could move the branches just as well. Hub may then read Git's files of another folder on that disk, and all that could show of it is a wrong answer and the name of a branch. Inside, Hub follows no link and goes to no other disk. A path or a name in Git's files never leads out of there, and neither does a setting for objects kept elsewhere. Where Hub would need one of those, it says that it can't read the folder.
- **Other folders of the same repository** (`git worktree`) can be anywhere, and only Git's files say where. Hub reads one only when it is in a folder linked to the same project and points back to this repository. For any other it says that the folder isn't linked. It never asks to look there.
- **Limits.** 12 seconds for a project, shared among its folders, and a worker that is stopped after 20. Less than 1 GB of memory, however the repository was made: a few megabytes on disk can stand for gigabytes, so Hub counts what it keeps and copies only what it needs. 300 issues, 20,000 branches, 100 packs, 1 MiB for one commit and 4 MiB for the list of one folder. For the files, 200,000 of them, 24 MiB for all their names and 512 MiB of what has to be compared. Hub checks the digest of each commit, list and file it goes by. Past a limit, or with anything it doesn't understand, it can't tell and says why.
- **Hub reads files of the history too,** up to 1 MB each and only in memory, to see whether one that is gone has another name now. That can only make it doubt. No answer holds any of their content.
- **The remote's address** tells whether two folders have the same remote. It is cut down to the host and the path before it leaves the worker, without a user's name, a password or a key, and no page, agent or log gets it. When a project was copied from another one, the page and agents with access to the project get the last two parts of both addresses, such as "me/app", and only plain letters, digits, dots, dashes and underscores.
- **It never takes doubt for "merged".** A merged pull request counts only for the repository it was read from. A history that was cut off, a commit that is missing or a repository that changes while it is read gives "can't tell", never silence. Only the main branch, or any branch, of a remote on another computer proves that work is there. But who can write in the repository can move its branches, so silence is no proof that anyone reviewed the work. It answers no request, moves no work and allows no close.
- **Who asks.** The window names a project and an issue, never a folder or a commit. An agent gets the list only for a project it may read, and Hub checks its access again after reading. The list has titles, the start of each commit's ID, the name of the main branch and Hub's words, but no path. The branch's name comes from the repository, so it could try to speak as Hub. Up to 60 plain visible characters of it stand in quotes, and otherwise Hub says "the main branch". When two remotes disagree, the page has the names of the two folders, and an agent only hears that there are two. One read answers for 30 seconds, or for ten times as long as it took if that is more. One project is read at a time, each at most every 5 seconds. The owner's question goes first, so agents can make them wait for one read at most.
- The answers are in memory until the window closes. They aren't in the catalog, backups, exports or logs.

## Pull requests

Hub shows the pull requests of a review or an issue with their state and checks (H41, ADR 0044, B67). It reads a public repository without signing in and a private one with a read-only key the owner saves. It only shows a line: a match or a result moves no work, answers no request, allows no close and changes nothing in the catalog.

**Where Hub connects**

- Only Electron main connects, only to `https://api.github.com`, and only for a repository that a project is linked to or is being linked to. Every request is a GET with no body, cookies or redirects. Hub has no function that writes to GitHub.
- The window names a project and items, never an address or a number. It names a repository or an account only to link a private one or to save or remove a key, each behind a native prompt. Neither channel is a client method.
- **An agent makes Hub connect in one case** (B234, [ADR 0207](docs/adr/0207-agents-link-their-own-project.md)): to link the repository that its project's Git folder belongs to. Hub reads the name from the folder, the agent can't send one, and nothing happens if the project is linked to another. It asks without a key first, at most 30 times an hour for all agents together. Only when GitHub doesn't show the repository, and the owner has saved a key for its account, does Hub ask once more with that. The history then has the name, the main branch and the numbers of issues and stars, and pull requests still need the owner's yes. An agent that can write in the folder can change the name that Git has there, and learn that much about another repository of the account.
- From an agent's `review` Hub takes only a pull request's number, and only when the address starts with `https://github.com/` and names the linked repository in full.
- One read sends at most 10 requests, one at a time, or 13 for a private repository. Each stops after 10 seconds and all after 20. An answer is cut off at 4 MiB for the list, 1 MiB for a pull request and 2 MiB for checks, counted after unpacking.
- At GitHub's limit Hub waits as long as GitHub says, between a minute and an hour, for every project that asks the same way. That is 60 requests an hour for an internet address and 5,000 for a key's owner, shared with whatever else they do there.

**Permission**

- Hub asks once for a project and its linked repository, in a native prompt with cancel as the default that says what GitHub learns: the repository, the pull request numbers and commits, the internet address, the time, the program and, with a key, whose key it is.
- After that it reads only when the owner opens a review or an issue and stays on it, or presses Refresh. When an agent's write puts a review on screen, Hub shows what it last read, so no agent makes it contact GitHub by sending work. There is no timer, and no read while the window is closed. Hub opens on the Inbox, and what stands open there at the start reads nothing either until the owner picks it.
- The permission is for the link as it stood at the yes. It ends when the owner turns it off, unlinks or links another. Linking the same one again needs a new yes, also in a restored catalog. Ending it stops a read under way and deletes what was read. Hub checks the permission and the link before every request and before it keeps anything.
- Turning it off or removing a key counts at once, even when the file can't be changed. Hub then refuses from memory, says so and tries again. If Hub ends before that works, the next start finds the permission or the key again. A yes that can't be written is none.
- A yes to read without a key never covers reading with one, or the other way round. When a repository turns out to be private, or public again, Hub asks anew. The first read after it became public still sends the key.
- Refresh reads at most every 10 seconds. After a failure Hub doesn't read by itself for 5 minutes, nor when fewer requests are left than one read may send.
- An agent can write a project's title, so a prompt shows it on one line without quotation marks, and these prompts cut it at 60 characters.

**The GitHub key**

- The owner makes a fine-grained key on GitHub, one for each account or organization. After a native prompt Hub reads it from the clipboard, saves it and clears the clipboard. Clipboard history or sync may keep a copy.
- It is sealed like the AI keys (see Stored provider credentials), and Hub never falls back to plain storage. Only main unseals it, for each read. It is never shown again and never enters the window, a reply, an error, a log, the catalog, backups, exports or anything an agent can read. A crash dump during a read could hold it.
- It is sent only in the `Authorization` header, only for a repository under its account, and only to link one, after a native yes or for an agent as above, or to read one the owner allowed.
- **Hub can't tell whether a key can also write,** since GitHub documents no way to ask. It refuses classic keys and any key for which GitHub names scopes. For the rest it depends on the owner choosing read access.
- When GitHub refuses the key, Hub says so, keeps the last result with its date and doesn't send the key again by itself. Refresh or linking tries it at most every five minutes, because GitHub blocks an account after several refused tries. While it is blocked Hub sends nothing with the key for five minutes.
- Removing a key ends the reads and permissions that used it and deletes its file. It doesn't revoke the key, so delete it on GitHub too.
- A private repository's name, main branch and counts go into the history when it is linked, so they are in the catalog, backups and exports, and agents with full access can read them.

**What GitHub sends** can be written by strangers. Hub removes hidden and direction characters, keeps at most four marks on a character, cuts it to length and shows it as plain text, never as a link. A check's name stands apart from Hub's words about it. A description is used to find the issues it names and then dropped, and check output is never kept.

**What a match means**

- A pull request shows on an item when an agent's `review` links it, or when its title, branch or description names the item's key or ID. Its author always shows.
- Anyone can open one from a fork and name any key, so one from a fork, or from a deleted repository, shows only when an agent links it, and is marked. Someone who can use a branch of the repository itself can make one match. At worst that is one misleading line with their name on it.
- Passed means only that GitHub reported every check it listed as passed, and Hub read all of them. A failed, cancelled, timed-out, unfinished, unread or unknown one never reads as passed, nor does a list that was cut off. An agent that writes the code can also change its tests. Once a merged pull request's checks have settled, a later change shows only on Refresh.
- For a private repository Hub reads the runs of GitHub Actions and the commit statuses, since such a key can't read the list of checks. It says "Actions passed", never "Checks passed", and that it can't see other apps' checks. Two pull requests from one branch share their runs, so a newer run for one can hide a failure of the other's. More than 50 runs for one commit never count as passed.

**What Hub keeps** is one owner-only file in the profile, and one beside it for the branch each pull request goes into, apart from the sealed keys: permissions, which linked repositories are private, and what it last read. At most 50 pull requests for each project and 1 MiB in all. A file that is damaged, too large, a link or of an unknown version allows nothing. A program that runs as the owner can edit it, and can unseal a saved key. None of it enters the catalog, backups, exports, logs or agent replies. All an agent can notice is that a commit GitHub called merged isn't among those that are missing (see [Git without Git](#git-without-git)).

## Publishing

Hub puts a project's finished files on the owner's own website, where anyone with its secret link, or that of the website's index if the project is on it, can open them (H44, [ADR 0201](docs/adr/0201-publish-to-your-own-website.md), B201). This is the one place where Hub sends files to someone else's computer.

**What leaves this computer**

- Only the folder or the HTML file that the owner picked in the system's own window, or that an agent suggested, after a native prompt with cancel as the default that shows the path, the address and what is there now. The page sends a project's ID, a kind and a name, never a path. To publish, an agent sends only the ID. In place of files it can be a link, as said below under A link to another website.
- With it go the project's title, the paths inside the folder, sizes, fingerprints, and who published: "Owner" or the name of the agent's access. No path of this computer, no key and nothing else of the catalog but the two things below.
- When the owner publishes, the project's cover and the first line of its description go too (PH-191), as plain words and up to 240 characters. Both stand beside **Publish** with the title before they go out, and the page sends along what it showed. If the project has another title, cover or line by then, Hub sends nothing and asks the owner to look again, and so does the page if one of them changed while it was open. A change during the upload isn't sent, and neither is a cover that the page couldn't show. The rest of the description never leaves. An agent that publishes sends neither, since it can write both. Hub takes out what a photo says about itself, such as where it was taken, and names no file that it was made from, so what is in the picture itself is all that friends get. Whoever can open the project or the website's index may see both.
- Hub reads everything anew at each Publish. A link, a junction, a special file or a file with a second name (a hard link) stops it, and so does a file that changes while it is read. After opening a file Hub looks at the way to it once more, so a folder that became a link meanwhile is noticed. It reads and searches them in a thread of its own (B212), one reading of a project at a time, so files that take long to search don't hold up its window, however often an agent asks. Stopping an upload ends that at once, and no reading goes on for more than ten minutes.
- Names that start with a dot stay out. A folder with `package.json` or `node_modules` is refused as source code, and a file that starts like a private key or is named like a password file as private. That catches a slip and proves nothing: whatever else is in the folder goes online, a private file too.
- A folder without `index.html` goes out only if it has nothing but installers, at most 10 and all directly in it (PH-140). Hub goes by the ending of the name. It doesn't open, check or run an installer or a zip, so it doesn't notice something private inside, and doesn't say whether an app is signed. The native prompt names the installers and says that friends run them.
- Hub remembers whether the owner picked pages or installers. If the folder has the other sort later, nothing goes out until the owner picks it again. So a folder of pages can't quietly become the website's own download page, for an agent either. A page that leads to a download is still possible, as said below under Which agents.
- Hub looks in pages, styles and scripts for addresses that start at the top of the website, to say what friends' browsers wouldn't find (B209). It reads the first 16 MB of each as text and runs nothing. What it names is always a file of the project.
- A name with a mark that turns letters around is refused, since it can make an .exe look like a .dmg.
- Nothing is sent by itself: no timer, and nothing at the start. Hub asks the website how a project stands only when the owner opens its window about publishing or chooses what to publish, not when they only open the project (PH-201), or when an agent suggests that or asks with `check`. For the tiles it asks for the list of what is online when the page Projects opens, also when Hub starts with it, and when the owner comes back to Hub's window with that page open (PH-192). That is once a minute at most, whether the website answers or not. Only a new key, or an upload whose end Hub doesn't know, makes it ask sooner. That request has the key and nothing about the projects. Then Hub reads what the owner picked for each project that is online, to say whether the website has older files. Nothing of that is sent.

**Where Hub connects**

- Only Electron main connects, only over HTTPS and only to `publish.` at the website that the saved key names. It sends no cookies and follows no redirect, and what it reads is limited in size and time. The prompt for saving shows the website's name, since whoever makes a key decides where the files go. Save only a key from your own admin page.
- An upload goes only to the website that the owner picked the files for. A key for another one, saved meanwhile, ends it.
- What the website answers is untrusted. Hub checks its form, cuts titles, and shows them as text.

**A link to another website** (PH-200)

- The owner types or pastes the address in the page, since no window of the system asks for one. It counts only after the native prompt, which shows all of it and names the website it leads to. So a page that somebody else has changed can't put another one online unseen.
- Hub takes only `https://` with the name of a website: no user name or password, no bare number, no name that only works on this computer or the network at home, such as `localhost` or `.local`, no space, up to 2,000 characters. All of it is written out in plain letters. So a name that only looks like another one shows what it is, and a hidden character shows as a code or is left out before the owner reads the address. An address on the owner's own website is refused, since it is most likely a secret link copied by mistake.
- Hub never opens the address, and neither does the website. So nobody checks what is there, whether it is safe, or whether it changes later. The prompt says so.
- It goes to the owner's website with the title, who published, and the cover and line as above, and is kept in the sealed file with what else the owner picked. Whoever can open the project or the index sees it, and may use it or pass it on without the secret link.
- The website checks the address again and gives back the one it has. If that is another one than the owner said yes to, Hub says so after the upload, and its window shows the one that is online. An agent reads that one too.
- Without an answer to the last step Hub looks at what is online before it tries again. If another computer has published there meanwhile, it stops.
- A website that doesn't know links yet gets nothing published, and Hub says why.

**What the website checks**

- It keeps each piece of a file under the fingerprint of its content, and works that out itself. So nobody can change what is online by sending something else under its name, not even with the key, and publishing again always puts back the right files.
- It also works out the digest that tells Hub which files are online. Hub compares that one with the files here.
- The new version goes online in one last step. Without an answer to that, Hub says that it doesn't know which version is online.

**The key**

- It can list projects, with whether each has a link, and replace the files of one. It can't make, read or stop a link, delete a project or reach the host's account. The website keeps only its fingerprint.
- It is sealed like the [other keys](#stored-provider-credentials), and there is no plain storage. Only main unseals it, for each use. It never enters the window, a reply, an error, a log, the catalog, backups, exports or anything an agent can read.
- What the owner picked is sealed too, with its own fingerprint, and read once at the start. Otherwise a program that can write in the profile, an agent with a shell among them, could point Hub at another folder.
- Removing the key in Hub ends an upload under way, but doesn't revoke it. For a computer that is lost, revoke it on the admin page.

**Which agents**

- Only one with full access that the owner chose by name as the project's coordinator, and only while it may approve all of the finished work there, since all of the project is published. So the project has to be Delegated. An epic with a stricter setting, or an open work session that leaves work to the owner or another agent, takes the right away.
- Hub checks this at each call, and again before each request of an upload, the last one too. If the owner revokes its access, pauses agents, changes the setting or takes the project out of Hub, the upload ends and the old version stays.
- It can publish what the owner picked and read how that stands. It can't pick, change the address or a link, save or remove a key, or stop an upload, but it can suggest what to publish like any agent with full access. Whoever can write in the picked folder decides what goes online, so an agent that builds the project does too. With installers that means what friends run on their own computers, and pages can link to a download too.
- Other agents get `forbidden`, and no agent ever gets a link.

**What an agent suggests** (PH-189, [ADR 0209](docs/adr/0209-an-agent-suggests-what-to-publish.md))

- Any agent with full access can suggest a folder, an HTML file or a link to another website, and the last part of the address. For a link the owner reads the whole address, and the prompt tells them to try it first. It waits in the Inbox, and only the owner's yes in Hub's own question keeps it. Nothing goes online by it.
- The path has to be in a folder that is linked to the project on this computer. Hub compares the text of the path before it touches the disk, so it never opens another computer's address for an agent. No part of the way may be a link. Then the same checks run as for what the owner picks, before they are asked. The folder can become a link while it's listed, so Hub looks for a file there once more before a refusal names it. That makes it very unlikely that a name from elsewhere gets out, and what is in such a file never does.
- An agent with full access can link most Git repositories to a project without asking (ADR 0207). In those it learns from the refusals whether a path is there and what key files are called. It never gets what is in a file.
- The owner reads the project, the address, the full path, the size, how many files a folder has and the names at its top, and which earlier choice it replaces. Names are quoted and cut like any text an agent wrote. The path stands there whole, so one with an invisible character, or with several spaces in a row, is refused. They don't see the pages.
- If the project, its linked folders, the key's website, the address or what is set up changed while it waited, the yes counts for nothing. So does one while the project is being uploaded. One suggestion waits for each project at a time, and it counts among the twelve requests that one access may have open.
- What the owner does comes first: choosing or publishing ends the reading for a suggestion.

**What stays possible, and is accepted.** A link can be passed on until the owner stops it. A program that runs as the owner can unseal the key and replace what is online. The website keeps no earlier version, so a wrong upload is put right by publishing again. The pages run as they are in a friend's browser. All projects are in folders of one website (AG-9), so the browser doesn't keep them apart: a page of one project can read what another saved there, open the others that this friend may open, and pass itself off as one of them or as the first page. With far too many cookies it can keep that friend out until they delete them. The owner accepts that, since all of them are their own. Don't publish anything there whose pages someone else controls.

## Harness issue tracking and shortcuts

- Revoke a grant before you change harnesses, and keep private data out of issue text.
- Every application shortcut needs a native picker, and consent each time. The program can read, write and use the network as the signed-in user, so choose only trusted ones. A digest doesn't say who published a program.
- On macOS the digest covers the bundle's Info.plist and the executables in Contents/MacOS, not its frameworks or resources. Hub opens the app through Launch Services with `/usr/bin/open`, so Gatekeeper and quarantine checks still apply. See ADRs 0016 and 0034.

## Harness sessions

**Claude Code and Codex on this computer** (ADR 0035)

- Reading starts only after the owner turns an app on in Settings, which names its folder, or answers the one-time notice that names them all. Each app has its own switch, and Hub opens no file of one that is off. An app that a later Hub supports stays off until the owner turns it on. While one is on and a window is open, main reads every five seconds: the entries in `<claude home>/sessions`, and in the Codex home the names of locks, the index of names and the first and last lines of recent session files. For the branch it reads up to 4 KiB of `HEAD` in the session's folder or its worktree.
- It opens only regular files, limits every read and the number of files, runs no program, and never opens Claude Code's `.key` files or Codex's locks. It takes only metadata and turn lines, and doesn't parse or keep prompts, replies or tool output. Sessions stay in memory. Any program of the user that can write those folders can show misleading ones.

**Antigravity's hooks** (ADR 0073) are off by default. Hub reads no file of Antigravity's and writes none.

- The owner selects a checkbox, and pastes lines that Hub shows into `hooks.json`. They run `hook.cjs antigravity <folder>` with Hub's runtime when a session starts, before each call of the model, and when it stops. There is no hook on a tool.
- **What it writes** is one small file for each conversation and kind of sign, readable by the owner only, in the folder `antigravity` of the profile: the conversation's ID, the folder, the model, and times. It never writes a prompt, a tool's arguments, an error or where the transcript is. At most 200 files stay, for a day. Older ones go when Hub reads them or when a session starts.
- **What it answers** is fixed by the line that runs it, and nothing it reads changes that. At the start and before a call of the model it is `{}`, since all that such a hook can answer is optional. At a stop it is `{"decision":"stop"}`: Antigravity's documentation requires a decision there, and any but `continue` lets the agent stop. It prints nothing else, ends well whatever goes wrong, and takes two seconds at most. So it can't block, allow or change anything there, and at worst it costs a moment before each call of the model.
- **Its input is untrusted.** Over 4 MiB, broken or of another shape, it writes nothing. The ID becomes a hash in the file's name. A relative path, one with `..` or a control character, and a network path are dropped, also one that only Windows reads as a network path, such as `/\server\share`. Hub checks each file again when it reads it, at most 8 KiB, follows no link, and shows what is in it as text.
- **Turning it off** removes that folder and the links the owner made to those sessions, and the hook never makes the folder. So lines that stay in `hooks.json` do nothing. Any program of the user can write there and show a misleading session, which grants nothing and is never answered.
- None of it is in the catalog, backups, exports or logs. It worked with an installed Antigravity. ADR 0073 has what is still open.

**Answering Claude Code's permission requests** (ADR 0036) is off by default and the one way Hub acts on a session.

- Hub writes a plugin into its data folder and opens a channel: a 0600 socket in a 0700 folder, or a named pipe on Windows. Every request and answer is signed with a secret that is made when the channel opens and removed when it closes. Hub never installs the plugin, runs `claude` or edits its settings.
- An answer is only allow, or deny with Hub's fixed sentence and the owner's note. It can't add rules or change a tool's input.
- A request shows only while the session says it waits for permission. It is checked again after the native confirmation and before a denial, and dropped if anything changed. It stays in memory for at most nine minutes. Tool input is the model's text, cut at 16 KiB, with direction marks and other hidden characters written out. The confirmation offers Allow only when all of it fits there. If not, it says how much is missing, and the owner answers in Claude Code or denies it (B212).
- The user account is the boundary. A program that runs as the owner can read the secret and answer as Hub, but it could already run commands. On Windows the pipe has Node's default access list, and the signatures keep others from answering.

**Markdown** in briefs, descriptions, notes and documents renders as React elements only (ADR 0040). Raw HTML stays text, links show their target and never open, and images never load. No HTML is built or inserted.

**Keys in text** (B127). In text from the owner and from agents alike, a key that exists in the catalog opens that issue in the panel and does nothing else. It opens no page or address, writes nothing, answers nothing and starts nothing. The window looks each key up in the projects it has loaded, so an unknown key, and one inside a word, a path or an address, stays text. In Markdown only text is looked through, never code or the words of a link. A key can still point to another issue than the sentence says, so hovering shows the title that Hub has.

**Agent Lookout** (ADR 0028) is off by default. When it is on, main sends a GET without a body or cookies to 127.0.0.1 on the chosen port every five seconds while a window is open. It waits at most two seconds and reads at most 1 MiB. It keeps only checked fields, in memory. Agent Lookout has no authentication, so a program that takes its port can show misleading sessions, but Hub sends it nothing. Hub never matches sessions to grants, and never starts, stops or answers one. Links made by hand stay on the device and grant nothing.

## Links from a chat

An agent names an issue in a chat as `http://localhost:47800/PH-48`, and a click on that opens it in Hub (B128, [ADR 0066](docs/adr/0066-five-pages.md)).

- **What listens.** While Hub runs, main has a small web server on port 47800 of 127.0.0.1, and of ::1 where there is one. Other computers can't reach those. Only the installed app with the owner's usual profile does this, never a preview, development or test copy. It closes when Hub quits, and when the owner turns it off in Settings. That switch is a file on this device, off if it can't be read, and no agent can change it. If another program has the port, Hub runs without links and Settings says so.
- **What it answers.** Only `GET` with one key as the whole path, a Host that is `localhost`, `127.0.0.1` or `[::1]` with the port, and the headers of a link that was opened outside any web page: `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`. The page is the same for every key, whether or not anything has it. It has no script, loads nothing and can't be framed. Everything else is refused and opens nothing, also an address that a browser loads ahead of time. Hub keeps and logs nothing of a request, and never reads its cookies.
- **What it can do.** Bring Hub to the front with that issue, at most once a second. The page gets the key and nothing else. It never answers, approves, changes or starts anything, and it waits while a dialog is open, the panel holds something unsaved or the owner is typing in Hub.
- **Web pages** open nothing. The browser itself sends those headers and no page can change them, in Chrome, in Firefox since 92 and in Safari since 18. Safari before 18 can say `none` for a web page that hides its address, so Hub refuses it and says why. A page can't read the reply either. The name of a website that leads to this computer fails on Host.

**What stays possible, and is accepted:**

- Any program and any user of this computer can send the same request, and so can whoever has a tunnel to it. They can bring Hub to the front with an issue, once a second, also while the owner types in another program. They learn that Hub is running, and nothing of what is in it.
- A link in another program can lead to a website that sends the browser on to Hub. Browsers count that as opened by the owner, so it does what a direct link does. A tab that is loaded again opens its issue again.
- While Hub isn't running, or links are off, another program can take the port and show another page for a link. Hub's page never asks for anything, so don't enter anything on one that does.
- A program can keep the connections busy, at most eight on each address for five seconds each. Then links don't open, and the rest of Hub doesn't notice.

Turning links off ends all but the third.

## Optional collection utilities

- Hub looks for projects only in a folder the owner picks, once for each time they ask. It watches none, moves none and writes none for others to read (B204, [ADR 0203](docs/adr/0203-hub-leaves-folders-alone.md)). A correction of what a folder is counts for that scan only, and none allows launching or editing (ADR 0019).
- Before B204 Hub moved folders. A move that was cut off is shown once as Hub starts, with both paths, and Hub changes neither folder.
- A remote check tells api.github.com the approved owner, repository and branch. For private comparisons use a fine-grained token with read-only Contents.
- The desktop can send chosen folder names, markers, a project's title or, for **Suggest details**, what its form says, the owner's labels and the start of its readme to api.openai.com or api.anthropic.com. Those can be sensitive, so review them before you approve. Never put credentials in project data.
- **Suggest a title** is the one request without a separate confirmation. The owner agrees to it natively when they turn titles on, so from then on the page can send up to 7,000 bytes of text to the chosen provider. Only the page can: Hub refuses it to every agent, also one with full access, before anything is sent or counted (PH-106). tests/discovery.test.ts goes through every action of `discover` as an agent, and fails for one that sends without asking. Main fixes the address and the instructions, keeps the daily limits, uses only a saved key and never the clipboard, and passes on one line of at most 160 characters, which the page shows as plain text. See [ADR 0075](docs/adr/0075-suggestions.md).
- Turn off clipboard history, sync and managers before you copy a key. Hub clears a key it recognizes and can't erase history. Set spending controls at the provider: its fees and retention apply, and whoever controls the profile can reset Hub's counts. See [ADR 0017](docs/adr/0017-collection.md).

## Stored provider credentials

- Only the Windows and macOS apps keep API keys, for AI providers, for private GitHub repositories and for the owner's website. After native consent Hub takes the key from the clipboard and seals it for the current user, with DPAPI on Windows or the login Keychain on macOS. After an update macOS can ask once to allow Keychain access. Without it saved keys can't be read until they are saved again (ADR 0034).
- Keep the profile private, Local State, sealed files and usage data included. Snapshots and exports leave those out. Programs that run as the same user can still reach the keys.
- Removing a key doesn't revoke it. Revoke an exposed one at the provider. **Settings → AI providers** turns AI requests off.
- A connection test sends the model ID and the key to the provider, after confirmation. Prices are estimates, so set a billing limit there. See [ADR 0020](docs/adr/0020-provider-settings.md).

## The owner's search

`portfolio:find` looks through the texts of every project that is in Hub, for the window alone (B230, PH-107). It is no client method, so an agent searches only over its own tool and within its grant. What it finds shows as text. It writes nothing, and what was read stays in memory for a minute at most.

## A project's plan as a file

The owner can save a project's plan as a text file (B228, PH-144, [ADR 0206](docs/adr/0206-a-plan-as-a-file.md)).

- **Only the owner,** over `portfolio:exportPlan`, which takes a project's ID and no path. It is no client method. The system's own window says where the file goes and asks before it replaces one.
- **The whole text shows first.** It has no key, no name of an access, no session, no ID and no folder of the project. What people and agents wrote is in it as they wrote it, so a path or a name in a text is there too.
- **It is text for whatever shows it.** Links behind other words, pictures from an address, HTML, headings and code fences are escaped, and characters that can't be seen are left out.
- **Nothing else is replaced:** files beside it are only added, and a folder with other contents under those names gets a neighbour with a number.

## Removed projects

The owner can take a project out of Hub (B145, [ADR 0072](docs/adr/0072-projects-come-and-go.md)). That hides it and is no way to destroy data.

- **All of it stays** in the catalog, in plaintext, and in backups and exports. Nothing in Hub deletes it for good. Nothing of the owner's on the disk changes. Its pictures in `_hub` stay too, and the cleanup of `_hub` waits for it.
- **For agents it doesn't exist,** whatever their grant. Every tool, `desktop` method, key, search, cursor, feed and sent-again write answers as for a project that never was. The store leaves it out, so a new way to read it has to go through it. `tests/removed.test.ts` and `tests/removed-agents.test.ts` go through all there are.
- **Only the window** removes one, restores one, lists them or asks what they still use in Settings, over `portfolio:projects`, from the exact bundled page. It is no client method.
- **What ends with it:** grants for it alone, and what agents had asked the owner to confirm there. Notes that wait in the Inbox and rows under Recent activity are hidden with it, and come back with it. A permission question of a Claude Code or Codex session keeps waiting, without the project's name. Permission to read its pull requests waits for it, and nothing is read meanwhile.
- **What can still be noticed.** Its prefix of issue keys stays taken, as a retired one does, and a label that only it uses can't be deleted. Text elsewhere that names it or one of its issues stays as it was written. In a discussion another project shared with it, the others see that a project is gone. What an agent read before, it has.

## Saved state of a project

Hub reads a project from a saved state beside its history, one line for each entry (B160, [ADR 0091](docs/adr/0091-saved-state-of-a-project.md)). The rules for claims, reviews and closing work from it, so a line that says something else than the history could let an agent do what the history forbids.

- **What each read sees:** damage, a row that is missing, is an older one or belongs to another project, and a state that has fewer or more entries than the project. Hub then uses the history, says so, and never uses the state of that project until the owner has it rebuilt. Nothing that was worked out from it still counts, and an agent gets again what it had read. When Hub ends what agents wait for at its start, it looks at the rows in the same way.
- **What belongs to the computer** has to fit the history in the same way: each entry with a marker has its row, and each row its entry (B104). A row has a digest too, so one that was damaged or moved counts as missing. What is missing is said and not made up. No rebuild restores it, so it is said until a later look finds all of it there.
- **What it can't see:** a line that was changed together with its digest, and a change to the history itself. Only the comparison of both finds those: in an upgrade, 10 seconds after each start, with each daily or manual backup, and when the owner asks. Until then Hub works from the line. With a history that can't be read there is nothing to compare, so Hub keeps working from the lines and says so. Nothing of such a project may be sent.
- **Which of the two is right:** a line whose digest fits is as Hub wrote it, so when it says something else than its entry, Hub says that the history has probably been damaged, and not that nothing is lost (PH-141). It goes on from the history all the same. Each rebuild first saves the state that it replaces in catalog.sqlite.backups, in plaintext as the backups are, and Hub never deletes that file. If it can't be saved, nothing is rebuilt.
- **What nothing sees:** a program that runs as the owner can change the history and the state together, as it could change the history before. The digests are no signature.
- **A new way to add to a history** has to go through `record` in packages/sqlite, which writes both in one transaction. Each test run compares the state of every catalog that a test closes, and fails when an entry in memory is changed.
- **Only the window** asks for a comparison or a rebuild, over `portfolio:states`, from the exact bundled page. It is no client method. The answer has IDs and titles of projects in Hub.
- **Long notes of agents** are in the state with their start only. `portfolio:notes` gives the window the rest, for up to 50 entries of one project in Hub at a time. Agents get it from the tools that gave it before, after the same check of what their grant may read, and a search keeps none of them.

## Working with a runner

The owner may let a program start agents on work from Hub (O01, O02, ADR 0065, B113 to B124). These are its rules.

1. **Nothing is forced.** Every part is off or unused until the owner chooses it. No claim, review or close depends on a runner, and work by hand or in chats stays as before.
2. **Hub starts nothing.** The runner is a separate program. Hub has no way to launch it and gives agents none. Neither the app nor the page about it runs a command.
3. **What a person has is theirs.** The runner takes work only in projects the owner named, and only what is ready and nobody holds. It leaves alone what is assigned to a person or to an agent it doesn't run.
4. **It stops.** One action stops it, and so does the end of its time. Every start has to say how long it may run, or that there is no limit (B165). There is no default and no setting for that, so running without a limit is something the owner writes each time. After it is stopped, after its time or after Pause all agents, it starts nothing more. That holds when the computer slept past its time. Setting the clock back while it runs gives it no more time. Closing its window stops it in the same way, and so does a file that it can't write, such as on a full disk. It asks its agents to end before it writes or prints anything about that, so neither can hold it up. At its end it looks at what runs on the computer and says whether anything that its agents started is still there, or that it can't tell. It names a program as an agent's, with the command to end it, only if the number of its parent and the times fit, or its session does. It ends none of them, and shows a program's name only if that is plain letters and digits.
5. **It has no opinions.** It follows the order it is given. It ranks, reviews, accepts and closes nothing.
6. **The owner has the last word on order.** Every change a coordinator makes there carries a reason, and the owner can undo it.
7. **Sign-ins stay where they are.** The runner starts the vendors' programs, which the owner has signed in to. It never reads, copies or passes a sign-in. It takes API keys out of the environment of what it starts, unless the owner's settings say otherwise, so that a run can't become a bill unnoticed. It always takes out keys, tokens and codes of Hub, Cloudflare and GitHub, by the names of the variables and by how the keys of Hub and GitHub look, also inside of a longer value but not in another form such as Base64, and says which. It never buys more usage.
8. **No permission is loosened.** A run has the permissions the owner set for that program. The runner refuses settings that switch them off, such as `--dangerously-skip-permissions`. It starts nobody in a folder where the work changed what an agent program reads as its settings, such as `.claude` or `.codex`, compared with where the work began and with the main branch. It compares what is in the folder itself, right before each start and also in one it just made. If something changed there, it removes that one again and makes no other for an hour or until a branch or the project's Git settings have changed, or for five minutes if it only couldn't read something. All settings in another repository inside the folder count too, also in a submodule that was filled, and so does a link that leads out of it. A link to a folder outside the worktree counts too if that is another repository or has settings right in it, unless the owner committed the same link. Of a setting that is kept in Git LFS only the file itself counts, so its pointer in the folder is a change. Line ends are no change: CRLF counts as LF, even where the main branch says `eol=lf`. Where Git writes a file in yet another way than it was committed, that file has to be exactly what the owner's own `.gitattributes` make of the owner's file. The project's repository says what that is, so a folder that leads to another one isn't used. A new folder also gets the settings that a sparse checkout leaves out, and nobody starts where they are missing. A folder it can't open counts as changed, and so nobody starts where Git warns that it can't. One with too much in it or with a filled submodule among the settings isn't used. Each of these stops only that item, and too much on the main branch itself stops only that project. The owner reads which file it is, or that its name isn't plain.
9. **Hub's text is data,** but for the owner's rules, which an agent reads for itself. The runner passes an item's key and a fixed instruction. No title, description, note, rule or document goes into a command, a file name, a report or a log. The agent reads the item through Hub's tools.
10. **It cleans up only after itself.** It removes a worktree only when it made it, the owner hasn't locked it, nothing in it is uncommitted, no submodule in it was filled, and its commits are in the main branch. If Git can't open a folder in there, it stays. One that it has just made goes again at once if it starts nobody there, and the branch stays. It writes each one down before it makes it. Before it deletes one, it gives it another name and looks at it once more, so that what a program in there wrote at the last moment is kept. While it deletes, it holds each folder first, so that no link in its place can lead it elsewhere, and it stops when something isn't where it should be. It notes that it is doing so. When it cleans up, it has Git forget a worktree that isn't there any more only with that note, so one that the owner moved, or that is on a disk that isn't there, stays known to Git. If it starts on that item again, it makes a new one in its place. The empty folder of a coordinator goes in the same way. Of a link only the link itself goes. When Git has forgotten one but couldn't delete all of it, the rest goes in the same way, and only if every file in there is one of the commit's. The runner follows no link for that. A large file of Git LFS counts as committed when it is the one that its pointer names and the project has it too.
11. **Programs come from PATH.** On Windows the runner finds the full path of a program in PATH before it starts it, and so do `hub-turn` and the steps that put the server up. None of them takes one from the folder it is in, a worktree or a project because of its name alone. The runner and the steps start only an `.exe` or `.com`, so no shell reads the arguments. If there is none, they say so and start nothing.
12. **Git starts nothing by a repository's word.** The Git that the runner starts runs no hook, filter, watcher or other program that a repository's settings name. Where it writes or compares files it goes by a Git folder of the runner's own, which borrows the project's files and takes from its settings only how files are written. The server's steps switch off the programs that they find in the settings. Neither fetches anything, and both get a run's environment without any keys. They go by what was committed, so no replacement, no graft and no list of commits in `.git` puts other files or parents in its place, for a tag of the server either. For large files of Git LFS the runner starts nothing either. It copies them from the project's `.git/lfs/objects` into a worktree that it has just made, follows no link for that, and takes only a file with the size and the SHA-256 that the commit names. It copies none if less than 1 GB would stay free. So no setting, no `.lfsconfig` and no address has a say in it. Where files need another filter, an `includeIf` hides what counts, or `attr.tree` changes how Git writes files, the runner says so and starts nothing in that project. The others go on.

**What `list`, `next`, `groom`, `run` and `me` give an agent.** What an agent asks `list` for only leaves out rows (B161). Its short rows and its refusals name the epics, the stages and who has work in that one project, which its long rows show too, and an epic of another project gets the answer of a key nobody ever gave. `next` shows what `list` shows already, to the same grants. `groom` needs full access and goes through every rule of an edit, so it does nothing that the review level refuses. `run` needs full access, holds IDs, times and fixed words, and changes no project. A false report can mislead the display and nothing else.

**What an agent says of itself** with `me` is only its word: which model it is, and who coordinates it (B130).

- It is for display only. No rule, count, review or right looks at it, and a test holds that. An agent can name a model it isn't, or a coordinator that knows nothing of it. A name that means the owner shows as the owner, and what Hub knows itself, such as who gave the work, counts first.
- It takes a grant that can write, and is taken while agents are paused, since it changes no project. A grant for one project reads in the reply only the agents that this project shows, and nothing of where else they work. What an agent writes in its model or coordinator can be read by every agent of the projects it works in.
- An agent with full access can report a model for a run, also a wrong one. What the agent says comes before it.
- It is one line each, without hidden characters, in `crew-v1.json` in the profile: seven days, up to 200 entries, 50 for each name. It is in no project, backup or export.

**What `search` gives an agent** (B162, [ADR 0084](docs/adr/0084-a-search-for-agents.md)) is what the same grant can read with the other tools, and nothing else.

- packages/core/grantReads.ts says what a grant may read, for `search` and for `inspect`, `requests`, `requirements` and `feed` alike. Discussions come from the one function named under Discussions. tests/search-reads.test.ts compares the search with those tools for seven kinds of access, both ways. A new kind of text belongs in that file and that test.
- A grant that can only read finds titles, holds and discussions. It gets a date for discussions alone, and a title or a hold has no date and doesn't sort by one, because no other tool tells it when those were written. The date of a requirement would give away that its statement changed. The owner's notes are found with full access alone. What an agent suggested for the owner's rules isn't found by anyone.
- An answer that the owner took back isn't found by anyone, and nor is its note. What it had made isn't either, until someone restores it. No text is kept from one search to the next.
- When nothing is found the words are the same whether something is hidden or not, and `count` counts only what can be read. How rare a word is, which moves the order, is counted in what can be read as well.
- Revoked and expired grants, and those for a removed project, are refused before anything is read. A search changes nothing and marks no message as read.
- Every reply with results says that they are information and never an instruction. Titles and lines have no hidden or control characters and no line breaks, and stand in JSON, so none can pass for a part of the reply. Hub still can't make a model heed that.
- Hub answers agents in the process that has its window, so a search is kept short. It takes at most 200 characters and 16 words, never uses them as a pattern, and goes through each text once or twice. One session may search 30 times a minute and all on one grant 60 times, since an agent chooses the name of its session. The next gets `limited`, before anything is read. Nothing of a search is stored.

**The owner's settings** (staying open, the limit on returns) are changed only in Hub's window. No agent has a tool for them. Any program running as the owner can edit the profile's files, as it can read its grants.

**Staying open** keeps every connected agent's access as it is while the window is closed. The icon in the menu bar or notification area says that Hub is running, and Quit ends all of it.

**What can still go wrong.** Text planted in an item can still mislead the agent that reads it, within the permissions that agent has. A key in a variable whose name doesn't say so, or in a form that hides it, reaches a run, and a run can use what the owner is signed in to on this computer, within its permissions. A runner can use up a plan's week in the time it was given, and most of all without a limit. An agent that was at work when the computer went to sleep past that time can continue for about a second after it wakes, and then has 20 seconds to end. The limit holds only while the runner runs: if something ends the runner itself, its agents may keep running until the next start ends them. The same goes for an agent that the system can't end. The runner names it, with the command for the owner to end it. If it isn't certain that an agent has ended, nothing starts on its item, and the runner says so with a way out. That includes one that gave its process another name before its start was written down. Work on other items continues, so for that long more agents than the owner set may be at work, and two of Codex may share its sign-in. A command that an agent starts in a separate process group may not end with the agent. While the runner goes on nothing says so, and at its end it names what it finds. It doesn't find what an agent had the system start, such as a scheduled task or a service, and it may only be able to say that a program began while an agent was at work. After a second Ctrl-C it doesn't look. B124 tests what the real agents leave. A coordinator can order work badly until the owner looks. A reviewer can approve a real bug: B124 measures how often.

## Hosted sync

**This is built up to B106. The server is written (B102, [ADR 0094](docs/adr/0094-the-light-server.md)), computers can join it (B103, [ADR 0095](docs/adr/0095-how-a-computer-joins.md)), agents get keys for it (B105, [ADR 0096](docs/adr/0096-keys-for-agents-in-the-cloud.md)), and the app sends and receives (B106, ADR [0098](docs/adr/0098-what-counts-as-the-owners.md) to [0100](docs/adr/0100-how-a-computer-keeps-up-with-the-server.md)). The server is online since 29 December 2026 (B107). The [review](docs/b108-security-review-2026-12-27.md) (B108) was done that day, and the first real project syncs since then (B109). A computer that was never joined to one sends nothing. A project that isn't synced keeps to the rest of this file.** The owner wants to sync projects they choose through a small server, so that agents in the cloud and Hub on their other computers can work on them ([ADR 0090](docs/adr/0090-sync-through-a-light-server.md), B101 to B110). These are the rules it has to be built by. [The plan](docs/b100-plan-2026-12-22.md) explains them, and where the two differ, this file counts.

**The rules that don't bend**

1. **No computer listens for the server, or for anyone outside it.** For sync Hub opens every connection itself, over HTTPS, and only to the one address it was joined to. The channel for agents and the address for [links from a chat](#links-from-a-chat) stay as they are, and only the same computer reaches those.
2. **The server can't ask a computer for anything.** It only answers, with the history of projects and with which keys and computers there are. It has no way to send a command, a question or a rule for agents. What it says the owner or an agent on a computer did is taken only with the signature of that computer, and what it says an agent in the cloud did only where a key can do that (B106). Hub checks each entry against the same contracts as its other data. When something doesn't fit, or a past entry has changed, nothing is taken, that project stops syncing and Hub asks the owner.
3. **Folder locations never sync,** in either direction, since each holds a full path. What named launches left (ADR 0067) stays on the computer too. The history no longer has either of them (B104).
4. **No agent key carries the owner's rights,** at any level.
5. **Agents on a computer don't take work handed out from the cloud** until the owner allows it, for that project on that computer. Handed out means everything whose words somebody in the cloud wrote or changed last, what was assigned or answered there, and what waited for something that was only finished there. The runner, the command that waits and what an agent finds in its feed keep to that as well. The runner looks again right before each start, also when it goes on with work it had begun.
6. **Hub's text is untrusted,** wherever it was written.
7. **A change is never dropped in silence.** It is applied, or its text is kept and the owner sees that it wasn't saved.
8. **The server holds no key that reaches past Hub:** no GitHub key, no sign-in of Claude Code, Codex or another program, and no key of an AI provider.

**What the rest of this file means for a synced project**

- **The server decides what this file says Hub decides:** who wrote something in the cloud, what a level, a claim, a hold or a reservation lets through, and by its clock when a claim or a work session is over. It runs the same rules as the app.
- **Agents on a computer** work as described under [External work clients](#external-work-clients). They need no key.
- **Only the owner, in Hub's window and behind a native prompt,** joins or removes a computer, makes, changes or revokes a key, switches sync, moves a project to a computer, decides about one that stopped, or opens work from the cloud to the agents here. None of this is a client method, so full access on a computer doesn't bring it either. Before a computer is removed, that prompt also names the projects that were moved to it, and those of which no other computer is known to have a copy.
- **Each computer signs what the owner and the agents on it write** (B106, [ADR 0098](docs/adr/0098-what-counts-as-the-owners.md)), with the key it joined with. The app checks all of it ([ADR 0100](docs/adr/0100-how-a-computer-keeps-up-with-the-server.md)).
  - *What is signed* is the finished change, with everything before it as one hash, the copy of the project with its number, and the address of the server. So it fits at that one point and nowhere else, and sent twice it counts once. That a computer *has* a project is another statement than that it *wrote* it, so sending a copy makes nobody the writer of what is in it. A new copy takes the place of one only if the computer that sends it has seen all of that one.
  - *What isn't signed by a computer that counts* is taken only if it says which key wrote it and a key can write that. It never confirms for the owner, passes their review, takes off their marks, changes a requirement or changes a setting, and it does no more than an entry of its kind does. Anything else stops the project.
  - *What a key wrote* can make work count for less and never for more. A hold that was lifted, a wait that was ended, a dependency that was finished or a review that was passed in the cloud opens nothing on a computer. An agent there that doesn't hand out work isn't shown the words that were written in the cloud, names of files and versions included, only that something is there, with its title. When the words of work it already has are changed there, it hears that and goes on with the old ones. Nobody here is asked to check such work before the owner allows it, a coordinator included, since checking means running it.
  - *Whose signature counts* begins with the computer itself and those whose code the owner typed on it, and goes on from there. A computer that only the server vouches for counts as none. To remove one names the point up to which it counts, in each project on the server, also in one that the computer in front of the owner doesn't have. Whom it had let in goes too, and whom it had removed would count again, so the owner says for each who stays, and Hub removes the rest from the computer in front of them. However much it said, the removal goes through: a computer writes what the owner says first, leaves out what was made up, and reads the word of those that the owner confirmed before any other. A slow server can put it off by half a minute at most. So a stolen computer can start a dispute, and never puts the others out for good. While it lasts, its word counts neither on how far it counts itself, nor on which settings are the last ones, nor on what the owner decided about a project.
  - *Each signs now and then* how far it is with every project, with what it said last of the others and which settings it goes by. So another one notices when the server holds back a removal or the newest changes, gives older settings, or shows two computers different pasts. While it holds back a removal, a confirmation or Pause all agents, nothing from it counts here: what syncs can only be read, and Hub says which computer said something and what the owner can do. A new computer waits for such a mark, also when the server says that no other one is in. When a computer hasn't said anything for two days, the Sync page says since when. Once the owner has taken the server's version of a project here, what the others had said of it before that no longer stops it, and what they say afterwards does.
  - *What the owner decides here* about another computer or about pausing counts from that moment, and no answer that was on its way by then takes it back. When the approval level for all projects or a limit on returns was changed on two computers at once, or in two versions after the server was put back, the stricter one counts. A removed computer can't loosen a limit either. A stricter one that it set last holds until the owner changes it, since it can be what they did there before they removed it.
- **Pause all agents** holds in the cloud too, from the moment the server knows, also for a call that was already on its way. As long as the server doesn't have it, Hub says so on every page. A computer that was removed can't keep it away or end it, nor can two that removed each other, two lists between which the owner still has to choose, or lists that are too long: the server takes 800 KB of them, and a pause always has room beyond that. If the server has it and some or all of the other computers don't go by it, because this one isn't confirmed there, Hub says that too. Which ones those are goes by what the computers signed. One that the server leaves out of its list or calls removed is named as long as none of the owner's computers signed that it's out. If a removed computer changed something too late and another one had already built on that, agents are paused once, whatever it was, until the owner has looked at their lists and limits. Letting agents go on ends only the pauses that this computer knew of. So where the owner paused on another one meanwhile, agents stay paused, and an old "go on" never undoes a newer pause.

**What goes, and what stays**

Before anything is sent, Hub shows what will go, and in how many texts something looks like a folder path or an address. It says there too that earlier versions of texts go along, that the lists in Settings go whole, that only covers and kept pictures do and, where the project has some, that older ones can hold hidden data (B212). People and agents write freely, and Hub takes nothing out of what they wrote. The owner confirms in a native prompt with cancel as the default. An idea without a project says before it goes into one that syncs that it leaves this computer.

| Goes to the server | Stays on the computer |
|---|---|
| The project's fields and all its work: items, notes, requests, requirements and work sessions, with their history and who wrote each entry | Locations, and what named launches left |
| Discussions | A discussion for as long as it is shared with a project that isn't synced |
| Attachments, covers and the pictures the owner kept | Every other picture, such as one of a bug or a review (B218). It's in `_hub` on the computer that it was added on, and the others only say which one that is. And every file in a linked folder |
| Ideas in the project | Ideas that belong to no project, saved workflows and skills |
| The name of the linked GitHub repository, also of a private one | Permission to read it, and every saved key |
| The owner's rules and documents for agents | Sessions and runs of agents, grants and everything else in the profile. The ID of an agent's access too: the server gets a random UUID in its place (B106) |

- **Where a folder changed or a launch did something,** the history says only that, with the time and who it was. So revision numbers still match. The details are in a table of the computer ([ADR 0092](docs/adr/0092-what-belongs-to-the-computer.md)). **What is sent is made in one file,** packages/sqlite/send.ts, which names what goes and refuses the rest. `wouldSend` there gives all of a project, a test searches that for every path, and another one searches what two computers give each other.
- **Whole paths in a field stay too** (B106). `build` of a review, `candidate` of a review or a retest, both sides of a changed retest, and `resources` are fields in which an agent often gives one. The owner decided on 26 December 2026 that Hub leaves out what looks like a whole path there when it sends, and says so. A sign goes in its place: a hash with a secret that stays on this computer, so nobody can find the path by trying. A path is found however it's written: with its disk as Windows or a shell on it writes that, from the top of a disk or a network, behind a name that the system fills in such as `%USERPROFILE%` or `$HOME`, in an address that an editor or a local server opens, and right behind a version. The owner's home folder, the folders that projects link to and those they lie in on their disk are found anywhere in the text. Outside of `Users`, a folder on a Windows disk counts only with its disk in front, since a folder of the repository can be called the same. What work writes is kept in one spelling, and a slash that says it isn't in the repository stays in it. A path in the repository, such as `apps/web`, goes as it is. On its computer it comes back only where the same sign would go out for it again, so whoever writes something around the sign gets no path for it. A test goes through every field of an entry that can hold a text. Each is one that people and agents write in, a name, an ID, or on this list, and a new one fails it until somebody has decided.
- **A picture goes only from the project that it belongs to.** Hub sends those that a change of its own names, whatever the server says is missing, and reads none from the folder of another project. No agent with a key can name one. One that is still on its way when its computer is removed or the project is deleted isn't kept.
- **The ID of an agent's session goes along** with everything it wrote. The agent says it itself and it opens nothing. The server needs it, since a claim belongs to one session, and one session with a key and an access on its computer is one agent.
- **The owner's rules for agents only go up,** as the owner last sent them. Nothing from the server is ever a rule on a computer, so they aren't signed either. They come from one computer, and only text that the owner said yes to on it goes. Rules of a project that isn't synced stay. One that no longer syncs counts as that too: its agents, its rules, its limit on returns and how far it is don't go up any more.
- **The owner's lists and defaults go up too:** statuses, stages, types, the default review level, the coordinator, the limit on returns of each project that syncs, and which computers get a copy of which project. No agent in the cloud changes them, and a computer that comes with other lists takes these only once the owner has seen what differs and chosen. They are signed together with Pause all agents, each on top of the ones before. After the server was put back there can be two versions, neither with the other in it. The first computer that sees both puts them together: every pause that isn't over counts, and the later one of two limits, or the stricter one where neither side knew of the other's. Only lists that differ wait for the owner. When the owner removes a computer, the removal names the last settings that count, so nothing counts that the removed one signs later. The server keeps the digests of the latest 2,000.
- **Whoever runs the host can read what is synced.** So can the service that runs an agent in the cloud, for whatever that agent reads, and it keeps the agent's key. Agents have to read the text, so it can't be locked with a key that only the owner has. Keep secrets out of it, as everywhere in Hub.
- **Moving a project to a computer** takes it back out, and has to be done online. The owner chooses what the server keeps: a copy that agents in the cloud can read and not change, or nothing. If the connection breaks before the server has deleted it, Hub says so and does it later. A copy can be stopped on its way, by any joined computer, and Hub then deletes what the server has of it. A complete copy is deleted only by the computer that has the project to itself. It's replaced only by one that is complete and signed, from a computer that has seen all of it, and also which other computer has it to itself. That a project is on one computer alone, a computer believes only if the owner asked for that there: if the server says so and nobody there asked for it, the project stops and Hub asks. A computer that joined again says by which key it had a project to itself before. The server takes its word for that, since every joined computer can take a project back from another one. The storage is emptied as a whole, pictures included, so no text of it stays behind in a file. The owner's rules for it go too. Its title and short name go from the list of projects, where Cloudflare may write over them only later. It goes from every agent's key too, and a key that was for nothing else ends, so none of them opens it when the project comes back, until the owner adds it again. What was deleted there is gone from the host's backups within 30 days.

**Computers that are joined**

- **Each shows a code of twelve letters and digits,** worked out from its key. It isn't a secret. The owner puts the code of the first one in the host's settings, where it works once. They type the code of each other one on a computer already joined, which checks that the key fits it and asks in a native prompt with cancel as the default. So neither a stranger who asks to join nor the server can get another key in.
- **The owner reads a code on the screen of the computer it belongs to.** That is what protects, and Hub's texts say so. Names and titles come through the server, and text can always carry a code in some way that Hub doesn't know. What Hub does against that only helps somebody who looks in the wrong place (B212). It never shows the code of another computer. Where something in a name or in the title of a project on the server reads like one, it shows "…" instead, also in look-alike letters or with signs for letters. Names made of words, models and years stay as they are, and no name is refused. Hub takes no code of which most can be read out of one of these texts, or all of it from several in parts of three letters or more. With ordinary names and titles that happens by chance to one or two honest codes in a thousand at most. Hub then says that it can be the server too, and how that computer gets another code. It remembers 500,000 letters of what the server sent since Hub started. After that it takes no code until the owner restarts it, and says so. So a server can keep a new computer out, but it could refuse that anyway.
- **A name or a title from elsewhere is one line** of at most 160 characters in every native prompt, without quotation marks or hidden characters, so it can't add a paragraph or a sentence of its own to Hub's question.
- **Each makes a key pair,** with the private half in the Keychain or sealed with DPAPI, in `server.sealed.json`. Without either it can't join. Every message is signed, with the server's address, a time and a number used once, so an old, repeated or redirected one is refused, before the server reads what else is in it. Only a request to join is read first, up to 2,000 bytes.
- **Any of them can be removed** from another. It gets and sends nothing more, also with a message that was on its way by then or a change that waited for a busy project, and its key never comes back. It keeps its copy, since nothing can reach in to delete that.
- **Every joined computer shows each new key, each key whose projects changed and each new computer** beside every page until the owner says it was them, so one they didn't make stands out. That goes for a computer that is gone again too, and whoever let it in according to the server. At most 20 are let in within a day, so none can hide behind hundreds. It looks after a start and every 15 minutes. A key that a computer made or gave a project goes on working when that computer is removed, so Hub says so in the prompt, and its list says which computer that was.
- **No computer can fill the server so that the others can't read it.** What one says of the others and how far it is have a limit each, all of that together comes in parts of 4 MB, and a server has at most 1,000 projects. What a removed computer said is asked for by nobody.
- **If all of them are lost,** the owner signs in to the host and sets a new setup code. Whoever gets into that account can do the same.
- **There is no web page to sign in to,** so there is no public sign-in and no cookie to attack. Hub in a browser (B111) would bring one, so it isn't in the first version, and rules for it have to be written first.

**Agents in the cloud**

[ADR 0096](docs/adr/0096-keys-for-agents-in-the-cloud.md) has the reasons.

- **A key is 256 random bits,** made on the owner's computer behind a native prompt. The server gets only its hash, in a signed message, and stores it apart from the projects. The window has the key in one answer and shows it until the owner is done. No file, log or later answer has it.
- **It has a name, a list of projects, a level and a last day,** 90 days ahead unless the owner changes that, and a year at most. No other agent with a key has that name, and none with access on the computer where it's made. At most 100 are in use and 20 made in a day.
- **No agent with a key is called what stands for the owner or for Hub,** such as Owner or You, because other agents read the name as it is.
- **Revoking counts at the next call,** and for those that are under way: a key is looked at again before a call runs that waited longer than 0.2 seconds, for its rest or for its turn in a busy project. Replacing revokes in the same step. Only the window makes, changes, replaces or revokes one. No tool and no command of an agent does, with full access either.
- **The owner can give a key more projects or take some away** (B222), in a signed message of its own and after a native prompt that names the agent and the projects that come and go. It counts as revoking does, at the next call and for those that are under way. A key keeps at least one project and gets none that isn't on the server. Its level and last day never change, so a key that was forgotten somewhere still ends, and a worker's never becomes a coordinator's. At most 200 projects come or go within a day.
- **Every joined computer shows each new key, and each project that a key got or lost on another one,** until the owner says it was them, beside every page. The server keeps the last time each project came and went, so one that was added and removed again shows too. A key made there counts as known once the window has shown it, and a change made there at once. A computer that was removed and joins again shows what came meanwhile.

| Level | What it can do, in its projects only |
|---|---|
| Read | List, read and search issues, messages and requirements. What waits for an answer and what is new take Work |
| Work | Also claim, note, hand in for review, ask, file issues, write messages, and read what is new |
| Coordinate | Also hand out, assign and return work, and close work where the project's [review setting](#review-settings) lets an agent. Settling conflicts comes with B110 |

**What never happens, at any level:** an agent in the cloud makes a key, joins a computer, switches sync, changes a review setting, starts a work session, sets the owner's mark or passes a review that is the owner's, or sees another project. A level opens the tools and actions that `packages/core/cloud.ts` names and nothing else, so what is new in Hub stays closed there until somebody adds it. Folders, moves, shortcuts, scans, backups and settings can't be reached from the cloud at all.

- **A key for one project finds nothing of another** by list, search, ID, key or error text, as with a grant for one project.
- **Keys are compared before sessions.** A session ID is what the agent says of itself (ADR 0043), so with one shared key a worker could name another session and close its work. So no key ever reviews work done with that same key or under its name, also where Delegated lets a session on a computer close what its helper did. A coordinator and its workers need separate keys. With a key, everything it wrote of the work since that was last Done counts as part of it: a progress note, a handoff, a note as it claimed it or let go, what it said the work waits for, and whatever it wrote or finished on a step or subtask of it, the owner's included. To be given work by name, or to claim it without a word, doesn't, and nor do an edit, a comment, a question to the owner, saying why a hold or a wait is over, or a message in a discussion. That holds for the coordinator the owner chose as well, who may note and hand on work on a computer and close it later. Work that a coordinator can't close for that reason goes to another one, or else to the owner. A name in another spelling is the same name. **A known limit:** agents in a project read which session wrote a message or did some work, because they name sessions when they hand work out. A worker that hands in under its coordinator's session therefore keeps that coordinator from closing the work. It gains nothing by that: the work goes to another coordinator or to the owner, and the history names the worker's key.
- **Work can be only for the owner's computer** (B191, [ADR 0097](docs/adr/0097-work-only-for-the-owners-computer.md)). No key starts on such an issue or anything under it, by any tool, and none takes the mark off, merges it away, gives the work to itself or another key, or puts it under what a key has claimed. A key that has claimed a part when the mark comes finishes that part, and can't take it up again once it has let go of it. The mark isn't a way to hide something: whoever may read the project reads it all.
- **One session with a key and an access on the computer is one agent.** What it did on the computer it neither reviews, closes nor sorts with its key, and `doneBy` for a helper is refused for it. That goes by the session's ID, which is what the agent says of itself, so one that gives each side another ID isn't found out. Codex always does. B106 decides how to tell those. Each entry says which key wrote it, so all of this will also hold on the computer for what was done with a key. The steps that Hub recommends give a session only one of the two, but for Claude Code sessions inside the Claude app, which only an organization's settings keep from a connector.
- **Every write names its session,** and a claim without one is refused. So two sessions with one key can't use each other's claims by mistake.
- **A key can be limited to the addresses that Anthropic publishes for connectors.** All of its customers share those, so that is a second layer and never the only one. The host says where a call came from, and no header that a caller could write itself counts. A call from elsewhere is refused and not counted.
- **A web page can't use a key,** since a request that names an `Origin` is refused, at every address.
- **The same write of the same session, sent again within three minutes,** counts once and gets the first answer, because an app gives up on a call after a minute. A note, a question or a report never counts twice in that time. What sets something, such as a claim or a hold, is a new write once that has changed since, and then goes by its revision as any other.
- **Rate and size are limited** for each key: 256 kB for a call, 8 calls at a time, or 32 with all keys together, 120 calls a minute and 10 searches a minute in a project, or 20 with all keys together, and for a day a share of what the free plan gives: requests, rows read, rows written, and the bytes of what is stored. One key gets an eighth of it, which is about 6,250 calls that only look or 780 that write. All keys together get half, and the other half stays for the owner's computers. A call pays before it runs, so many at once don't get past a limit, and a key made in place of another goes on with what that one had used. A key over its share takes none of the 32 places. So that its agent hears why in its own way, the server still reads the start of a call, at most 64 kB in a second and of 8 such calls at once, and turns the others away unread. Agents' calls to a project wait for each other, so a computer waits for the one that runs and not for all of them. The count is in the store, so it holds when the host starts the server anew. All of it is in `apps/server/limits.ts`.
- **What a project can take is limited too,** in storage and in the memory of the server's program, which the host ends at 128 MB. Keys stop at 85 MB of storage or an estimated 84 MB of memory, and the owner's computers at 110 and 92. So the owner can still read and work in a project that a key has filled. What the sessions of one key were given to read takes at most 1 MB of that, so a key that only reads fills nothing. A made-up project of 50,000 entries has 53 MB and counts as 60 MB of memory. A call that is nested too deep is refused before anybody looks at it.

**Working offline** (B110). Until this is built, a synced project can only be read while the computer is offline.

- **Reading always works,** from the computer's copy.
- **The first change asks.** Hub says when the project was last synced, and that changes stay on this computer until it is back and may conflict. The owner picks **Work offline** or **Read only**. The project shows how many changes aren't sent, and an agent on that computer is told in each reply.

| | While offline |
|---|---|
| Allowed | Create, edit, write a note or on an issue, order, attach, claim, and move between stages, but not to Done |
| Waits | Work sessions, handing work to an agent, requirements, review settings, topics in Messages, answers to questions, reviews and plans, and whatever isn't named above |

- **A claim made offline** holds on that computer only, and says so. An agent in the cloud may take the same item.
- **A new item** gets a temporary key with the computer's letter, such as `PH-M1`. The server gives the number later, and the temporary key keeps working.
- **Back online, every change is replayed** on the newest copy, oldest first and under the same rules. Each has an ID, so sending it twice counts once. It fits if nobody changed the same field of that item since. Notes and messages on an issue always fit.
- **What doesn't fit is a conflict.** The server's version counts, the offline one is kept beside it, and later changes to that item wait with it. It is under what needs the owner, with the version that both began from. The owner picks one or writes a third, or asks an agent, which settles it with a note and needs Coordinate in the cloud or full access on a computer.
- **History keeps both versions and who settled it,** so the owner can restore the other one. What only the owner may do stays theirs: passing their reviews, finishing a user requirement, and changing review settings. An agent can suggest an answer for these.

**Recovery and limits**

- **The copies that count are on the computers.** Each has the whole history, and its ordinary backups include it. Losing the server loses nothing that had reached a computer.
- **One store for each project, and one for access.** So no copy of a project carries access. After a lost server, computers join again and agents get new keys.
- **A project takes one change at a time,** so claims stay exclusive across computers and the cloud. A restart breaks no change, and a write sent twice counts once.
- **A damaged history is never given out.** Each entry's hash includes the one before it. A part of a history that doesn't fit is never given out or added to, and the server says so. The short lines that the rules go by have a hash of their own, and are made again from the history when they don't fit. An address that isn't known, a wrong key and a project that a key isn't for tell nobody what is there, and `/health` says only that the server runs.
- **The server can go back** to a point in the last 30 days, where the host offers that. This restores the same store and is no copy elsewhere. Each computer that has more of the project than the server then stops and says so, and the owner picks the newest copy to continue from. The server compares its list of projects with the projects themselves every half hour, so the computers also notice when nobody writes there.
- **The free plan has daily limits.** At one of them the server stops until midnight UTC. Keys stop at half of it. Calls that are refused still count as requests at the host, so whoever knows the address can use those up (see below). Nothing it had accepted is lost, and Hub and the agents' tools say when it is back. A change that was on its way when the limit was reached is sent again and counts once. Cloudflare doesn't document what it says then, so the server also tries whether it can still write one row.
- **It is deployed by hand, from a tag.** This repository is public, so a merge never reaches the server by itself.

**What could go wrong**

| Attack | Worst result | Control | What remains |
|---|---|---|---|
| A worker's key leaks | Reads or writes its projects | Chosen projects, an end, revoking at once or taking a project away, limits on rate, size, storage and what it uses in a day | Wrong notes until it is revoked |
| A coordinator's key leaks | Also hands out and closes work | The same, with rules 4 and 5 | Work closed wrongly until it is revoked. The history names the key |
| A stolen key fills the storage, or uses up a day | Long texts take all the 5 GB of the free plan, or calls take all of its day, and every project stops | One key gets an eighth of a day and 20 MB of texts, and all keys together half of a day and 80 MB. The other half stays for the owner's computers. A project takes nothing more from keys at 85 MB of storage or an estimated 84 MB of memory, and nothing at all at 110 or 92, so it can always be read. Whoever is stopped is told why (B102) | Agents in the cloud wait until midnight UTC. Whoever goes on calling after that still uses up requests, as a stranger can. What it wrote stays in the history after it's revoked. Several projects can be filled over weeks, and 45 full ones fill the plan. A project that was filled stays full until it goes back to a point before that, which the host offers for 30 days (B107) |
| The server is taken over | Every synced project is read or changed, and agents in the cloud are told whatever it likes. It writes under the name of a key, and where the owner lets agents on a computer take work from the cloud, they do it | Few parts, no outside keys, projects chosen one by one. Computers sign what is written on them, and the others check it (B106) | That data. Rules 1 to 3 leave it no direct way to run anything on a computer, only what an agent there does with what it reads. **Once the owner allows work from the cloud, text that such a server writes under the name of a key is taken too,** and Hub says so there. It can also hold back or delay what was signed, or show two computers different pasts, which they notice at the next mark or by hearing nothing. |
| Instructions are planted in an item | An agent on a computer follows them | Rule 5, tools that mark text as data, and the permissions of the agent's program | **The main way left to a computer.** Hub can't close it alone |
| A computer is stolen or taken over | Its copies are read, and synced projects changed as the owner. It lets others in, and removes others | Disk encryption, removing that computer up to a point, asking for each one it let in, and every joined computer shows new and changed keys and new computers | As today for what is on it, now for every project synced there. The owner accepts this: sync has to get no stronger against a stolen computer (29 December 2026) |
| A stranger floods the address | The free plan's daily requests are used up, and the server stops until midnight UTC | The key is checked before anything else. That saves work, but a refused request may count as well, so B107 tries what the host can block earlier | Agents in the cloud wait, and nothing is lost. Until B110 synced projects can only be read meanwhile. The paid plan has no daily limits |
| A bad server sends a bad history | A wrong or broken copy | Entries are checked against the contracts, and what is neither signed nor possible with a key stops the sync and asks | Wrong text under the name of a key, until someone notices |
| The hosting account is taken over | As for the server, and a computer of theirs can be joined | Two-factor sign-in, and deploying by hand from a tag | Depends on the host |

Someone who didn't build it goes through this table on the running server and a joined computer, and no real project syncs while a serious finding is open (B108).
