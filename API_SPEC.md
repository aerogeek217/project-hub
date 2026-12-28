# Local API

What the window can ask of the desktop app, and the protocol that agents' clients use. The tools for agents, with every argument, field and refusal, are in [CLIENTS](CLIENTS.md). The exact shapes are the Zod definitions in packages/contracts. Who may do what is in [SECURITY](SECURITY.md).

The service, `node dist/service.cjs`, prints a snapshot (version 2) and exits, with a nonzero code on failure. It takes an optional trusted SQLite path, and uses memory without one. Opening a file may set it up or migrate it. It has no network listener. The app has one, on this computer only, that opens an issue from a link and can do nothing else ([SECURITY](SECURITY.md#links-from-a-chat)). A network API of any kind would need a new threat review.

## The window's bridge

Every call needs the exact bundled page and its main frame. An unknown field makes a request `invalid`. The browser demo keeps its data in the browser instead. No raw database error is returned. Take a reply that never came as uncertain, and send the same write again: it returns the recorded result.

**The catalog.** Agents with full access reach these through `desktop`, but for `list` and `access`.

| Call | Contract |
|---|---|
| `portfolio.list(had?)` | The snapshot: projects with their fields, id, revision, locations and history. With `had`, the revision a window has of each project by its ID, only those that changed come, each with only the entries after it, and `order` names all there are. A big catalog comes in several answers: `more` says to ask again. Rejects on an error. When something was saved, the app fires `portfolio:changed` on the page, which says nothing else |
| `portfolio.save(change, jpeg?)` | One change (see below). For new artwork give `fields.cover` as a lowercase SHA-256 and the JPEG as base64 beside it. Keep the digest to keep the artwork, or leave it out to remove it. `fields.key` sets the prefix of issue keys. Returns the project, or `conflict`, `invalid`, `storage` or `taken`, when another project has or had the prefix |
| `portfolio.cover(id, digest)` | The JPEG as base64 for the project's current digest, or null |
| `portfolio.checkLocations(projectId)` | The state of each linked path by location ID. Takes no path |
| `portfolio.manageLocation(action)` | projectId, expectedRevision and `attach` (`folder` or `git`), `relink` or `detach` (locationId). The app picks paths and asks. Returns the project or a reason, such as `cancelled` or `conflict` |
| `portfolio.destinations(input)` | Lists destinations, adds one with the native picker, edits its name and status IDs, removes one, dismisses a recovery notice, or moves one folder by projectId, expectedRevision, locationId and destination ID. Takes no path and no approval. Returns destinations with free bytes or null, or the moved project with `cleanupPending` |
| `portfolio.preferences(record?)` | Reads the definitions, or saves the complete record with the revision that was read. Refuses stale revisions, changes to the stage mappings of issues, unsafe removals, and a new name that Hub uses for something else (`newClash`). A retired status or priority needs an added entry with its ID, group, name and a live replacement (ADR 0018, 0078). `review` is the default level as `{ level }`, Checkpoints when left out |
| `portfolio.planning()`, `portfolio.plan(input)` | The planning journal, and one entry in it (see below) |
| `portfolio.work(input)` | One action on a project's work (see below) |
| `portfolio.shortcut(input)` | On Windows and macOS: lists, adds with the native picker, removes or opens one by its stored ID. Takes no path and no arguments |
| `portfolio.discover(command)` | See Discovery |
| `portfolio.access(input)` | A session or scoped grant, status, revoke (one or all), pause, `setup` for the app, one folder or one run (`reach`), and `workflow`, the owner's switches. A native prompt copies the secret, and pausing needs none. Returns grants, events, a counter of agents' changes, `saved`, which moves with every write to the catalog (B141), the client's path, `rules`, which moves with every entry about the owner's rules (B156), whether agents are paused and when they were last (ADR 0033), the runs and switches of ADR 0065, and as `crew` what agents said of themselves (B130) |
| `portfolio.backup()` | Writes a snapshot at a fixed location. Returns whether it worked. Restoring is only in the recovery CLI (README) |

**Only the window.** No agent can call these.

| Call | Contract |
|---|---|
| `portfolio.inbox(input)` | `list` gives the requests of agents that wait for a confirmation: id, agent, action, message, detail, project, created, expires. `approve` opens the native confirmation and returns `approved`, `cancelled` (it keeps waiting) or `gone`. `deny` takes a comment of up to 1,000 characters. They live in memory for up to ten minutes (ADR 0032) |
| `portfolio.harness(input)` | `status` gives sessions and where they come from. Of Agent Lookout: enabled, port, state (`off`, `starting`, `ok`, `absent`, `slow`, `oversized`, `invalid`), version, times, sources with what each can report, sessions and manual links. It also has `local` (this computer), `answering`, and `antigravity` with whether it is on, the file for its hooks and the lines to add (ADR 0073). `antigravity` (enabled) turns that on or off. `refresh`, `configure` (enabled, a port from 1024 to 65535) and `link` (sessionId with a project and item, or null). Hub never starts, stops or answers a session (ADR 0028) |
| `portfolio.docs(input)` | `list` indexes a project's linked folders and gives each location's state, what was left out, and documents by an ID that means nothing outside. An index younger than two minutes answers again, and `refresh` reads at most every five seconds. `read` gives up to 256 KiB, or `gone`, `too-large`, `unavailable` or `refused`. `search` takes 3 to 240 characters and gives up to eight hits from what was indexed this session and the open project. No request has a path (ADR 0044, B66) |
| `portfolio.projects(input)` | `folder` opens the system's window and gives the folder that was chosen: an ID, its path, its name, what Hub recognizes in it, and as `holders` the projects that have it, in Hub or else removed. `start` creates a project from that ID, with the change and the JPEG of a `save`, and links the folder in the same write. It takes no path. Returns the reply of `save`, the folder again when another project got it meanwhile, or a `problem`: `changed`, `missing`, `unsafe` and the like. `drop` forgets the folder of that ID, as `start` does once the project is made. `remove` and `putBack` take a projectId, and `putBack` gives the project and as `also` the titles of others that have its folder by now. `removed` lists what is out of Hub, and `uses` what those projects still use of the definitions, with the priorities of issues an agent still counts as working on (ADR 0072) |
| `portfolio.discuss(input)` | `read` gives all discussions of a project. `write` takes a command with an action: `start`, `reply`, `acknowledge`, `resolve`, `reopen`, `link`, `move`, or `followUp`, which creates one item. `start` with `item` puts it on that issue, and `move` puts it on another, or with `null` back among the topics of the project (ADR 0079). The `requestId` becomes the ID of what is written, and the author is always the owner. `seen` and `watch` write no entry. `seen` takes a revision, and with `entries` it is only about those messages and outcomes. Returns the discussions, or `invalid`, `conflict`, `changed`, `resolved`, `full` or `storage` (ADR 0052, 0059) |
| `portfolio.rules(input)` | The owner's rules and documents for agents (ADR 0080). `read` gives the state: `texts` with what each is about, its version and its text, `roles`, the document that is the message for a `coordinator`, a `worker` or a `checker`, the `suggestions` that wait, and `missing`, what was approved here and isn't there. `waits` marks what isn't approved on this computer. `version` gives an earlier one whole. `save` takes a requestId, `about` (`shared`, `project` or `document` with an ID), the whole text and the version that was `read`, and with it a suggestion it answers in `from`, an earlier version it goes back to in `again`, a `note` and a `role`. `shelve` archives or restores a document, `role` marks one or none, `answer` says yes or no to a suggestion, `undo` takes that back by the requestId of the `answer`, until the text has a newer version or an agent has acted on it (ADR 0082), and `use` approves what came with a restored backup: `seen` has the key and the digest of each text and mark that isn't approved, and null for each that is missing. It takes exactly what there is, or says `changed`. A text that began as a suggestion has `suggested`, and a suggestion has `only`, the one project its access is for. Returns the state with how many hidden characters were left out, or `invalid`, `changed`, `answered`, `unconfirmed` for a yes to a suggestion before `use`, or an `undo` that would restore a text not confirmed here, `limited` or `storage` |
| `portfolio.discussionsWaiting(sure?)` | What waits on the owner in the discussions of all projects, with the `item` it is on, if it is about one issue. A project that can't be read holds up none of the others: what was read of it last still stands. With the ID of a project in `sure`, which the window asks right before a write that finishes work, it fails when that one can't be read just now, and gives `{"unreadable":true}` when what is stored there makes no sense and never will. Records nothing |
| `portfolio.images(input)` | `read` takes a projectId, a request ID or the ID of a bug the owner reported, and the picture's number from 0. It returns bytes, type, size, digest, whether it changed since it was named, and `kept`: `no`, `yes`, `damaged` (keep it again) or `lost`. `keep` also takes a new UUID and the digest shown. Problems: `gone`, `refused`, `other-name`, `not-image`, `too-large` (over 4 MiB to keep), `unreadable`, `lost`, and for keep `changed`, `full` or `storage`. No reply has a path |
| … `report` | Saves the owner's bug with 1 to 4 pictures, PNG or JPEG of up to 4 MiB: a new UUID, which becomes its ID, projectId, title, description, and `first: true` to plan it on top of the backlog. Problems save nothing: `not-image` or `too-large` with `image`, its number, `refused`, `inside-project` or `unwritable`, `taken` (use a new ID), `late`, `repeated` or `storage`. A bug without pictures goes through `work` (ADR 0063) |
| `portfolio.pulls(input)` | `status` takes 1 to 50 item IDs and gives what was last read, sending nothing. `check` reads what is older than two minutes from GitHub, or all with `refresh`, if the owner allowed the project. `allow` and `link` ask in a native prompt, and `forget` ends the permission and deletes what was read. Replies have `access`, `repo`, the key's state, up to three rows, how many more, times, and the last problem: `offline`, `denied`, `limited`, `slow`, `unreadable`, `refused`, `blocked`, `reach`, `classic`, `locked` or `public`. No request has an address or a pull request, and only `link` has a repository (ADR 0044, B67) |
| `portfolio.commits(input)` | What Git has of finished work. Takes a projectId, and an `item` for one issue. Returns `rows`, for a project those with something missing and then those where Hub can't tell, for one issue always that one. Also how many issues were `looked` at of those `finished`, how many `more` were left out, `at`, when the folders were read, and the `remote` with when this computer last `heard` from it. `none` says that no Git folder is linked, `alone` that there is no remote on another computer, `near` that there is one in a folder here, and `why` that nothing could be read. It answers from what was read in the last 30 seconds, or longer ago if reading takes long, and `again` reads anew, at most every five. No request or reply has a path (ADR 0081, B164) |
| `portfolio.githubKeys(input)` | `list` gives the accounts with a key, its state and end, and whether this computer can seal one. `save` asks, then takes a fine-grained key from the clipboard and clears that. `remove` asks, and ends the permissions that used it. `stopped` says why nothing was done: `cancelled`, `nokey`, `older`, `unsealed` or `unsaved`. No request or reply has a key |
| `portfolio.publishing(input)` | Puts a project on the owner's website (ADR 0201). `status` says what is known without asking the site, `look` asks it and compares the files here. `saveKey` takes the key from the clipboard and `removeKey` deletes it, each after a native prompt. `choose` (`kind`: `folder` or `file`, and `name`, the first part of the address) opens the system's window, reads what was picked and asks. `publish` starts the upload, `stop` ends it, and `forget` drops the choice. Each gives the state: `secure`, `domain`, `place`, `online` (`at`, `by`, `shared`), `changed`, `sending` with `sent` and `total`, and `stopped` with why it went no further. `unsure` there means that the last step got no answer, so either version may be online. No reply has the key or a link |
| `portfolio.sync(input)` | How projects sync and what the owner decides about that (B106, ADR 0100, `packages/contracts/syncing.ts`). `status` reads. `offer` says what would go of a project and sends nothing. `start` with the computers that get a copy, `stop`, `takeBack`, `settle` for one that stopped, `allow` for all work from the cloud or one item as the owner saw it (`seen`), and `lists` each ask in a native prompt, and a no there is `ok`. `start` asks which version stays where the server has the project already. `bring` gets a project that only other computers have or that goes on by itself here, and asks before it replaces what was changed here. In `others`, each can say why it isn't here yet (`text`), and `askFirst` closes work from the cloud again. Each answer has the whole `status`: the projects with `state`, `cloudWork` and a `mark` that changes when a project has to be read anew, `others`, `differs` and `out`. When it didn't work, `ok` is false and `text` says why. Not a client method |
| `portfolio.links(input)` | `status` and `open` (`on`: true or false) give whether the owner wants links from a chat to open here, and `state`: `listening`, `off`, `taken` (another program has the port) or `elsewhere` (this copy of Hub never listens, and `open` is refused). When a link opens, the app fires `portfolio:link` on the page with the key as its detail |
| `portfolio.holding(what, close?)` | What the page would lose without its window: `saving` while an answer is on its way, `typed` while a message or a new project of an idea isn't saved, and `asks` while it asks the owner about that, which shows the window. The app holds a close for `saving`, and for `typed` when Hub ends with it. It then fires `portfolio:closing`, whose `detail` says whether Hub ends. The page saves what waits at once, and asks about what is typed. When the owner quits a second time while something is still being saved, it fires that once more, and the page takes it as their answer. After that, `close` is `true` when the window can go and `false` when Hub stays open |

**A save** replaces all fields. To edit, give the id, the current expectedRevision and a new requestId.

```json
{"version":2,"requestId":"e6b47934-001c-4aa7-a09b-92693bff006a","expectedRevision":0,"fields":{"title":"Radio"}}
```

A missing field becomes its default: Planned, Normal priority, no categories, tags, brief, next action or resume conditions, and a null revisitDate. A title has 1 to 160 characters. Dates are YYYY-MM-DD. Label lists take up to 32 different strings of 1 to 80 characters without commas. An ID that was used for something else is refused.

**The planning journal.** `plan` takes a requestId, the expected length of the journal and an action: `idea`, `turn`, `promote`, `move` (`ideaId`, `projectId`), `drop`, `back` or `publish`. It returns the entry, or `invalid`, `conflict` or `storage`. Each new entry says who wrote it as `by`, and that of a `move` which item it became as `into`. An idea that was promoted, moved or dropped is a `conflict`, and so is a project that isn't there. From an agent `promote`, `move`, `drop` and `back` are `forbidden` (ADR 0064).

## Work

`portfolio.work` takes a requestId, projectId, expectedRevision and one action. Where an answer of the owner takes several writes, the later ones have the requestId of the first as `part`, which an agent can't send. New IDs are the caller's. It returns the revised project or a refusal. "Owner" marks what an agent gets `forbidden` for.

| Action | What it takes |
|---|---|
| `create` | `fields`, optional `creator`, `cites` and `origin` (`report` or `idea`). `suggest: true` sends it to triage, and only then does an agent give `origin`. Without it, it's a report. Owner: `suggest: "park"` keeps an idea, `first: true` puts a bug on top of the backlog, `ownerCheck: true` marks it |
| `edit` | All `fields`. `resources` left out keeps the list |
| `accept`, `dismiss` | Take work into the plan, or drop it. The owner's also answer something in triage, where an agent's are `forbidden` |
| `triage` | `outcome`, with `into` for merge and `under` for accept. From an agent a `note`, and optional `doneBy` and `leave: true` (ADR 0063). Owner: with accept of an idea also `kind` (`Epic` or `Issue`), which then stands under `under` or under nothing, and `lane`. With any accept `priority` |
| `claim`, `progress`, `release`, `handoff` | As the tools in CLIENTS |
| `review` | A `note`, and optional `verify` fields, `concerns`, `candidate` and `release` |
| `return` | A `note`, with `request` when it answers a review, and then an optional `bug` (`id`, `title`, `note`) under the work |
| `close` | Optional `note` and `request`. The owner's pass of a Verify takes up to ten `followUps` and ten `closes`, the bugs it closes. An agent's can have `doneBy` |
| `ask` | An agent's. `kind: "decide"` with `decide` (question, why, options, recommend, fallback, or `plan`) and `blocks`, or `kind: "review"` with `for` |
| `answer` | `request` and `outcome`. The owner answers or dismisses a Decide, with `choice`, `note` and `decision` for the document it writes. For a plan, choice 1 is the no and needs the note. The owner or the named agent approves a Review |
| `retest`, `writes`, `hold`, `unhold`, `unreserve`, `comment`, `attach`, `document` | One item, or a document of the project |
| `assign` | `to`, `was`, `terms` and `note` (see CLIENTS, Work sessions and time) |
| `order`, `snooze`, `scope` | The order of the backlog, a revisit date, and whether work has to say what it writes |
| `groom` | A `note` and either `place` (`top`, before or after) or `change` (field, from, to), where the field can be the `reviewer`, an agent's name. Stored as `order` with a comment, or as `edit`. The owner sends it to undo a change (B115) |
| `cite` | `add` and `remove` links to requirements. An agent can only add |
| `propose` | An agent's: `fields`, `why` and `of` |
| `session` | Owner: `start` (`objectives`, `coordinator` or null, `timeZone`, `length` as `minutes` or `until`, and with an agent as coordinator `package`: a `level` and the IDs of its `items`), `pause`, `resume`, `extend` (`was` and the new `end`) or `finish`. The requestId becomes the session's ID (ADR 0051) |
| `undo` | Owner: takes back an answer whole. `event` is the revision of any entry of it. When an agent or the owner has acted on it since, it is `invalid` with who did what, and nothing changes. For an answer to a note the reply has `note`: `back` when its file is where it was, or `left` (ADR 0082) |
| `ownerCheck` | Owner: `on` or off |
| `level` | Owner: `level`, or null to follow the one above, for the project or the area in `capability`. For the project also `coordinator`: the one agent that closes what others finish, by name, or null for that of the other projects |
| `requirement` | Owner: writes one from `fields`, with `from` the note or entry it was made from, which that settles. With `id` it changes fields or the `state`, and `same` says that only the wording changed |
| `settle` | Owner: answers the `proposal` at a revision with `accept`, `drop`, or `keep` for a change. An accept gives in `read` the revision the owner read, and can have different `fields` |
| `verify` | Owner: reviews one to four whole requirements in one write, each with `id`, `wording` (the revision of its text), `met` and `unmet`, and up to ten `requests` it settles. Also `followUps`, `closes`, and on a failure `note`, the requests in `back` and a `bug`. A met one with open work refuses the write when none fails, and stays as it was when another does |

`images` and `keep` are refused here: only the bridge's `images` adds the owner's pictures and keeps one.

| Refusal | Meaning |
|---|---|
| `conflict`, `mismatch` | The project changed, or the value that was read did |
| `invalid`, `cycle` | The request can't be done |
| `blocked`, `held`, `reserved`, `unscoped` | A prerequisite, a hold, something else that writes the same, or no list of what it writes |
| `claimed`, `expired` | Someone else has the claim, or yours has ended |
| `started`, `open`, `over`, `sessionPaused` | Too late to change it, another session is open, or its time is over or paused |
| `forbidden` | Not the caller's to do, by the rules in SECURITY |
| `limited` | Too many requests, proposals, requirements, links, or reports of one agent |
| `busy` | Too many calls that can take minutes are open for this access |
| `storage` | Nobody knows whether it was saved, unless `why` says that it wasn't, as on a full disk |

`forbidden` and `limited` carry `why` in plain words, and the others where the reason alone doesn't say what to do. To an agent `claimed`, `expired`, `paused` and `unavailable` always have it as well, and `invalid` says which field is wrong and how (B161). The connector adds it itself when the app doesn't answer, and when an older app refuses what `list` takes now. It repeats nothing of what the agent sent but the names of fields, and those only if they read like names.

## The protocol for agents

- **An envelope** has schemaVersion 1, operation, requestId and payload, and optionally `session`. Both transports send the same. Unknown fields are rejected. The scope of a caller comes from its grant, never from the request, and so does the grant part of a claim. A `session` divides claims among the sessions of one grant and can't reach another's (ADR 0043).
- **A retry** with the same requestId, grant and input returns the first result, whatever expectedRevision or session it carries. For `desktop` the outer requestId only names the call, and each command has separate rules for that (ADR 0026).
- **MCP** is newline-delimited JSON-RPC with initialization, ping, tools/list and tools/call. Results are JSON text, with isError on a refusal. The schemas in tools/list have what is needed to call a tool right, and leave out patterns, limits that hardly anything reaches, the request ID that the client makes itself, and that unknown fields are refused (ADR 0083). All of it is checked anyway. Protocol errors are -32700, -32600, -32601, -32602 and -32002. An unknown method gets -32601 also before the handshake, and the connection stays open. Calls are answered one after the other. With `--answer-within <seconds>` a `desktop` call that can wait for the owner is answered with `waiting` by then, and the next has its turn. The same call sent again joins it, and `earlier` in the reply says that nothing was done anew. With four open the next is refused as `busy` (ADR 0073).
- **Limits.** The CLI takes lines of up to 2,097,152 characters. A request to the app has up to 2 Mi characters and a response 32 Mi. A connection that hasn't identified itself ends after five idle seconds. Clients wait up to 15 idle minutes, to leave time for native prompts.
- The CLI's exit codes are in CLIENTS.

## The server for synced projects

It runs nowhere yet (ADR 0094). Everything is JSON over HTTPS. Outside of MCP, every answer has `ok`, and a refusal has a `reason` and a sentence in `why`. The contracts are in packages/contracts: server.ts, sync.ts, desk.ts, computers.ts and keys.ts.

| Address | Who | What it does |
|---|---|---|
| `GET /health` | Anybody | Says that the server runs |
| `POST /mcp` | A key | One MCP message for an agent in the cloud, for every project of its key. No session with the server and no stream, so `GET` and `DELETE` get 405 and a notification 202 |
| `POST /v1/projects/<id>/calls` | A key | One call in the envelope above, with a session |
| `GET`, `POST /v1/computers`, `…/waiting`, `…/approve`, `…/remove` | A joined computer. Asking to join, the one that asks | Who has joined, asking to join, letting one in and removing one |
| `GET`, `POST /v1/keys`, `…/end` | A joined computer | The list of keys, taking in a new one by its hash, and revoking one |
| `GET /v1/projects` | A joined computer | The IDs of the projects that a key can be for |
| `POST /v1/news` | A joined computer | How far each project is, which one is only on one computer, a number each for the settings and for what the computers say of each other, the signature of those settings, whose rules the server has, and every key and agent. It says which agents are on it, and with a mark how far it is |
| `GET`, `PUT /v1/settings`, `PUT /v1/rules`, `GET`, `POST /v1/says` | A joined computer | The owner's lists and defaults with Pause all agents, the limits on returns and which computers get a copy of which project, each with the number of times it was changed, signed, at most 1 MB, with the digests of up to 2,000 before them in `passed` and one hash for the older ones in `since`. Their rules for agents, which only go up. What each computer says of the others, and the marks, all signed |
| `/v1/projects/<id>` with `newer`, `changes`, `copy`, `copied`, `moves`, `pictures` | A joined computer | How far the project is, what is new with the signed ranges, a finished and signed change, a first copy in parts and its end, who has the project to itself, and covers and pictures by their digest. A copy has an ID and a number, and one in place of another names that one in `instead`, says in `seen` and `seenSaid` how far it has it, and in `home` which computer had it to itself. That one stays until the new one is complete. A move `away` from a computer that joined again names the key from before in `was`. `DELETE` takes the project off the server, and `DELETE` with `copy` only a copy that isn't complete |

- **A key** is `Authorization: Bearer hub_…`. Without a good one the answer is 401, from an address it isn't for 403, for another project 404 and with too many calls 429 with `retry-after`. An agent reads why in the result of its tool call where its program shows no other refusal.
- **MCP** takes the revisions 2026-07-28, 2025-11-25, 2025-06-18 and 2025-03-26, with or without `initialize`. The newest needs its headers, and -32020 says that one differs from the message, -32022 that nobody speaks that revision here. Batches are refused.
- **A computer** signs each request (ADR 0095), and what it writes in a project as well (ADR 0098).

## Discovery

`portfolio.discover` takes one command. None has a source path, a remote URL or a credential, and polling keeps a review that is open. See ADR 0012, 0017, 0020, 0022 and 0023, and packages/contracts/discovery.ts.

| Commands | What they do |
|---|---|
| `scan`, `image`, `import`, `discard` | Scan opens the native picker. Image takes candidate and image IDs. Import takes a candidate ID, title, optional category and cover. Discard ends the review |
| `status`, `compare`, `sync`, `unlink`, `design` | For one project and revision: the local Git state, a comparison with GitHub (optionally with a token), a refresh of a public owner/name, removing the link, and a cover from a provider |
| `watch`, `watches`, `configureWatch`, `poll`, `watched`, `unwatch` | Saved roots: adding one asks, a poll gives only a summary, and `watched` opens a new review |
| `batch`, `group`, `arrange`, `boundary`, `resetBoundaries` | Import 1 to 500 different IDs with status, priority, categories and tags. Group asks a provider about up to 25. Arrange corrects up to 3,000 directories, and undo takes an empty list. The app works out again which can be imported, and takes only those |
| `ai`, `saveAI`, `storeKey`, `removeKey`, `testAI` | Settings, whether each provider has a key, whether it can be protected, and use in UTC. No reply has a key. The app checks the switch, feature, budget, provider and approval |
