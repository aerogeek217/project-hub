# Project Hub

A local-first Windows and macOS workspace for projects spread across folders, drives and Git repositories. Find a project by its cover, see where you left off and pick up the next issue.

[Windows and macOS test builds](https://github.com/aerogeek217/project-hub/releases) · [User and developer guide](GUIDE.md) · [Agent setup](CLIENTS.md) · [Roadmap](ROADMAP.md)

![The Inbox: everything that waits for you in a list, and beside it a question from an agent with its options and the answer](docs/screenshots/inbox.png)

## Bring in an existing collection

1. Open **Settings → Import projects…** and choose a trusted folder. Hub recognizes Git repositories, software, CAD, electronics, photos and README files.
2. Right-click a folder to correct detection. Choose **Each folder in it is a project** to do that for a whole collection at once. Exclude folders, make an exception or undo a correction in the same tree.
3. Select projects or whole folders to import. **Show already imported** reveals projects you imported before. Apply status, priority, categories and tags. **Review import** shows only selected projects, even if search hides them.
4. Use **Settings → Watched folders** to manage multiple local roots, scan intervals and exclusions. You decide what gets added.

Import never moves your files. Each project can link to multiple folders. If a drive goes missing, the project stays in the catalog and you can relink it later.

<details>
<summary>See the folder tree and import review</summary>

![Correcting the Desk Lamp project and its nested folders in the import tree](docs/screenshots/import-actions.png)

![Reviewing the details of two projects in the Completed folder](docs/screenshots/discovery.png)

</details>

## Move a project between disks

In the desktop app, open **Settings → Project locations** to name locations and choose the statuses that suggest them. For example, choose Active for two working drives and Completed for an archive. A status change offers a move you can decline. For manual balancing, choose **Move** under the project's **Folders and repositories**, compare free space and review both paths. Each folder move requires separate confirmation.

<details>
<summary>See project locations and a manual move</summary>

![Two working drives and an archive with status suggestions](docs/screenshots/places.png)

![Choosing a different drive for a linked project folder](docs/screenshots/move.png)

These examples use a simulated desktop connection. Read the [move and recovery guide](GUIDE.md#move-a-project-folder) before transferring files.

</details>

## Keep work connected to the project

Open **Settings** to customize project and issue statuses, priorities, categories, tags, issue types and roadmap columns. Replace starter statuses and priorities, choose which statuses count as completed and rank priorities with the arrow buttons. **Issues** brings work from every project together: the epics each is heading for, a list, a board and a backlog. You choose the projects at the top of the window, and filter by type, status, assignee and words.

![The epics of four projects in Now, Next, Later and Done, with ideas in front, with how far each is and what waits for you](docs/screenshots/issues.png)

Hub opens on the **Inbox**, which lists what needs you across projects and opens each beside the list. **Agents** shows what each one is doing, who is stuck and what comes next. **Projects** has a card for each one, with what it is heading for, how far that is and what waits for you there. Its **Details** has the summary, the requirements, the folders and the documents, and there you can edit the project. **Back** or Escape returns to where you were.

![The Details of a project: what it is for, its status, and its requirements with how far each one is](docs/screenshots/project.png)

Agents bring you two kinds of request. A **question** has options, the one the agent suggests and what happens if you don't answer. A **review** says what changed, how to test it and what you should see. Approve it, or send it back and Hub files a bug for it. You can undo either until an agent has acted on it. Mark an issue **Require my review** and no agent can close it.

Choose the **review level** for all projects, one project or one of its epics. In **Hands-on** agents send you a plan before they start, and you review everything. **Checkpoints** is what you get if you change nothing: finished work comes to you, or first to the coordinator you chose. In **Delegated** a coordinating agent reviews what the others finish, and Hub picks some of it for you to look at. See [the review level](GUIDE.md#review-level).

What agents report waits under **New bugs and ideas**, and nobody works on it before it's planned. A coordinating agent decides on it first and says why, so an idea reaches you only when one passes it on. Hands-on leaves every answer to you. In Checkpoints it drops what isn't needed, and in Delegated it also decides what gets done, except for ideas. In both it adds a bug you report to the work it belongs to.

Write down what a project must do as **requirements**, each with how you can tell it's met, and link the work to them. The project's Details then show how far each one has come. When all the work for one is ready, you review it once, as a whole. Agents can suggest requirements, but nothing counts until you accept it, and only you can say that one is met. See [how requirements work](GUIDE.md#requirements). **Release notes**, in the project's Details, drafts a list of what you've reviewed since a day you choose.

A review can show **pictures** of before and after, side by side, and the **pull request** it belongs to with whether its tests passed. Hub reads GitHub only after you allow it for a project, and never writes there.

![A review in the Inbox with pictures before and after, and what to try](docs/screenshots/check.png)

Track issues, dependencies, and who works on and reviews each one. Keep decisions alongside the work, and set a reminder date for a project that rests.

![The board with the ideas and issues of four projects, in To do, In progress, Review and Done](docs/screenshots/work.png)

*All pictures show made-up projects in the browser demo. The provider settings and the pictures with several agents use a simulated desktop connection.*

## Work with the tools you use

- **Coding agents** can use [CLI or MCP](CLIENTS.md). Open **Settings → Agent access** to add one with permanent full access, full access until you quit Hub, or access to one project for an hour. See its recent activity and revoke the access at any time. Folder moves, launches and paid requests still require your approval.
- **Your rules for agents.** Write once [how agents work with you](GUIDE.md#how-agents-work): what they may do, what they ask first and what they never do. Every agent you connect gets that, in every project. Only you can change it, and agents can suggest a change.
- **Agents one after another.** [Running work with agents](GUIDE.md#running-work-with-agents) says how a coordinator keeps your list in order, how a separate reviewer looks at finished work first, and how an optional runner takes the next issue. It's all off until you choose it.
- **Git** shows the configured remote and local changes. Compare the tracked branch with GitHub on demand, including private repositories with an optional read-only token.
- **Shortcuts** open an application you choose, a program on Windows or an app on macOS, optionally with one linked folder. Every launch requires confirmation.
- **Optional AI** can suggest titles for issues, a project's details and categories, group related projects with tags or design a cover pattern using OpenAI or Claude. It is off at first, and each paid request requires approval, except that pressing **Suggest a title** is enough. See [data shared and API key handling](GUIDE.md#optional-ai-for-housekeeping).

<details>
<summary>See provider permissions and daily limits</summary>

![Provider settings with separate permissions, usage and key management](docs/screenshots/providers.png)

</details>

![Agents: three that are stuck and three at work, with what comes next and what was finished today](docs/screenshots/agents.png)

## Try it on Windows or macOS

Download the latest build from [Releases](https://github.com/aerogeek217/project-hub/releases) and [verify the checksum](GUIDE.md#desktop-builds-and-releases). On Windows, run **Project-Hub-Setup-<version>.exe**, or for a setup-free start extract all of **Project-Hub-<version>-win-x64-no-setup.zip** into a new local folder and open **Project Hub.exe**; it uses the same Windows profile and catalog, so close other copies first. On a Mac, open the DMG for your chip (arm64 for Apple silicon, x64 for Intel) and drag Project Hub to Applications; macOS 13 or later is required. Builds are not signed for distribution or notarized and are intended for testing. [How to open them](GUIDE.md#desktop-builds-and-releases).

The desktop app stores the catalog in local SQLite. No account or paid API key is required. [Back up the catalog](GUIDE.md#catalog-and-recovery) and keep separate backups of your project files.

## Run the browser demo

Use Git, Node.js 24 LTS and pnpm 11.25.0 from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://127.0.0.1:3000). The React demo uses sample folders and browser storage. Stop the dev server before running `pnpm check` for TypeScript, Vitest, the Electron build and Playwright.

[Environment setup](GUIDE.md#setup) · [Architecture](ARCHITECTURE.md) · [Security](SECURITY.md) · [Backlog](BACKLOG.md) · [Contributing](AGENTS.md)
