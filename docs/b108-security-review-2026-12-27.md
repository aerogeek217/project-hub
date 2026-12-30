# Security review of the hosted sync

27 December 2026, for backlog row B108 (PH-25). It began at `55cc441e` on `claude/light-server` and was brought up to `414b41f3`. **That part was the preparation:** every threat with the attack that tests it, the attacks that could be tried before anything was online, and the steps for the rest. Whoever wrote it built none of the sync. On 29 December 2026 [the rest was tried on the running server](#on-the-running-server), and all of it held. Whether that is enough for the first real project is the owner's decision.

What this document leaves out: an attack whose result isn't settled goes to the owner and is added here once it is. So don't take the list below for all that was tried.

## How it was done

- **Six positions of an attacker:** somebody with only the address, an agent in the cloud with a key, a stolen or removed computer, a server that was taken over, text that wants to steer an agent, and somebody with access to the public repository.
- **Everything on one computer with made-up data.** The server ran in memory over both storage parts, as a real HTTP server, and in `workerd`, the program that Cloudflare runs it with. No Cloudflare account, no other service and no real key.
- **It builds on what others had checked:** the tests in `tests/server`, two re-checks of the server and the plan, and a review of the signatures. Those findings aren't repeated here.

`pnpm exec vitest run tests/security --maxWorkers=1` runs all of it in about 30 seconds. `pnpm test` names its files one by one and `pnpm test:server` runs `tests/server`, so neither runs all of it by itself. `tests/server/over.mjs`, which is a part of `pnpm check`, picks up the files that open a catalog, so all that attack a server with a project in it. B108 should add the folder to `test:server`.

## The threats in SECURITY.md and the plan

"Now" was tried, and the result is what happened. "B106" waits for the computer's side of the sync, "service" for B107.

| # | Attack | What should stop it | When | Result |
|---|---|---|---|---|
| **1** | **A worker's key leaks** | | | |
| 1a | It calls tools and actions of a higher level, also by another spelling, a list in place of a word, a name given twice, or text in place of an object | The lists in `packages/core/cloud.ts`, strict contracts | Now | Held, 36 tries |
| 1b | It asks for another project by ID, by an item's ID, by search and by merging or answering into it | The key's list of projects, one store for each project | Now | Held, 30 calls, and no word of the other project in any answer |
| 1c | It says that it's the owner, another agent or an earlier time, in the call and in headers | The server writes who wrote something | Now | Held, 13 tries |
| 1d | It works with what another key claimed, by naming that one's session | A claim belongs to a key and a session | Now | Held, 6 tools |
| 1e | It creates something with the ID of an item that exists, to take its place | An ID is used once | Now | Held, 10 tries |
| 1f | It goes on after it was revoked, replaced or has ended, by either address for agents, or is made again | The key is looked up at each call, and an old hash never counts again | Now | Held for each new call. For those under way, see 19 |
| 1g | A crash right after revoking brings it back | The answer comes after it's stored | Now | Held in `workerd`, killed right behind the answer |
| **2** | **A coordinator's key leaks** | | | |
| 2a | It passes the owner's review in several steps: moves the issue or its epic, edits it to Done, makes it a step, merges, drops, sends it back and has it handed in again | The rules look at where the work stands and at where it would go | Now | Held, 17 tries |
| 2b | Two keys of one attacker do the work and close it, where the owner reviews | The owner's mark and level count for every key | Now | Held |
| 2c | It changes a level, the mark, who coordinates, or takes back what the owner did | Not among the 26 actions | Now | Held |
| 2d | It hands work to an agent on a computer, which begins | Rule 5 | B106 | |
| **3** | **A stolen key fills the storage or uses up a day** | Shares of a day, paid before the call | Now | Held in `tests/server`, by others. The count also survives a crash |
| **4** | **The server is taken over** | | | |
| 4a | It answers a joined computer with anything: each part of three answers changed to each of 20 bad values | Strict contracts on the computer | Now | Held, 560 answers. Hub stays joined, asks nothing, and shows nothing of it but names |
| 4b | It gives reasons of its own, to have the owner do something | Hub has its own words for each reason | Now | Held, 15 reasons |
| 4c | It sends Hub to another address | No redirect is followed | Now | Held for five kinds, and nothing reached the other address |
| 4d | It puts its own computer in the place of the one whose code was typed | The code is made from the key | Now | Held. The owner isn't even asked |
| 4e | It invents a key or a computer and says that this computer made it | Everything unknown shows as new, whoever is said to have made it | Now | Held |
| 4f | It uses a signature for something else than it was made for | Each kind of text begins with its own name | Now | Held for every kind |
| 4g | It lies about a project's history, in 14 ways, to a computer that has nothing of it and to one that has all of it | Signatures, the chain and the contracts (`packages/core/arriving.ts`) | Now | Each is refused, and nothing of that answer is taken. What the app does then waits for B106 |
| **5** | **Instructions are planted in an item** | | | |
| 5a | Text in 20 fields wants to look like Hub's own words or the owner's rules | Text stands only in the fields for it, and rules come from the owner alone | Now | Held in 15 reading calls and 9 of Hub's own texts |
| 5b | An agent on a computer follows it | Rule 5 and the agent's program | B106 | Hub can't close this alone |
| **6** | **A computer is stolen or taken over** | | | |
| 6a | Once removed it reads, writes, makes keys, lets in a friend, removes the others, takes a project or joins again | It's looked up at each request, and its key never comes back | Now | Held for all 26 requests |
| 6b | It hides what it did: another maker or day of a key, a name that looks like one that is there, no end | The server writes maker and day, and compares names | Now | Held, 9 tries |
| 6c | A caught request is sent to another server, another address or with another body, time or number, or once more | All of that is signed, and a number counts once | Now | Held, 15 changes |
| 6d | It writes or says something as another computer | Each change and statement is signed by who sends it | Now | Held |
| **7** | **A stranger floods the address** | | | |
| 7a | Every address by every method with nothing, a made-up key, a cookie or an unknown computer's signature | The key comes first | Now | Held, 1,763 requests on each storage part. Five different answers in all, no body read, nothing written |
| 7b | What a refused request costs | It's turned away at the door | Now | Nothing for one without a key that could be real. One look at one row for a made-up key or an unknown computer. SECURITY.md says what remains |
| 7c | It learns from asking to join whether a code is right or who is there | Everybody hears the same | Now | Held |
| 7d | It uses up the day of the free plan | The host, as far as it can block | Service | Requests without a key end at Cloudflare. Whether they still count isn't known |
| **8** | **A bad server sends a bad history** | As 4g | Now, B106 | As 4g |
| **9** | **The hosting account is taken over** | Two-factor sign-in, deploying by hand | Service | Both are so |

## Threats that SECURITY.md doesn't name

They belong in its table, or in a line below it.

| # | Attack | What should stop it | When | Result |
|---|---|---|---|---|
| 10 | A pull request by a stranger gets a secret, a right to write, or a command of its own into a workflow | Reading rights only, no `pull_request_target`, nothing of theirs within a command | Now | Held in both workflows |
| 11 | A merge or a workflow brings something to the server | Nothing there deploys | Now | Held |
| 12 | A dependency is swapped, or runs a script as it's installed | Hashes in the lockfile, one package that may | Now | Held for all packages. A bad new version of a good package isn't covered by this |
| 13 | A dependency gets into the server and calls out | Only `zod` is in it, and the server's own code calls nobody | Now | Held |
| 14 | A key is in the repository or its history | Nobody put one there | Now | None in the files, nor in any commit of this clone |
| 15 | What the server logs, or says as it fails, tells what was sent | Only the kind of an error is written | Now | Held in `workerd`, for seven kinds of bad calls |
| 16 | Bytes that no program with `fetch` sends: a request hidden behind another one, two lengths, a broken line, a wrong host | The program in front | Now | Held in `workerd`. Cloudflare has its own in front, so it's tried there too |
| 17 | An ID in one project is that of something in another project on the same computer | The computer has to tell them apart | B106 | |
| 18 | The words of signed work are changed later | They count as from the cloud again | B106 | |

## Found by this review and fixed since

Each was open at `55cc441e`, and was tried again after its fix, also in other ways than it was found in. `tests/security/fixed.test.ts` and `real.test.ts` have the tests.

| # | Attack | What stops it now | Fixed in | Result |
|---|---|---|---|---|
| 19 | A key sends many calls at once, and those that wait are still carried out after the owner revoked it | The key is looked at again before a call runs that waited for longer than 0.2 seconds, and a key has at most 8 calls under way | `1393311f`, `1f2a5556` | Held for a key that is revoked, replaced or over, by both addresses for agents, and in `workerd`. Of 80 or 100 calls sent at once, the few that were already under way can still count, fewer than 8 and within 0.2 seconds. Before it was nearly all of them |
| 20 | A computer sends a change, and is removed while that waits in front of the project or before its last byte is there | Whether the computer is still in is asked again right before the change | `9d6dd4d0` | Held for eight kinds of changes, each sent both ways: 401, and nothing is different |
| 21 | A key sends calls of 250 kB side by side, until the server's program runs out of memory | At most 8 calls of a key and 32 of all are held at once, for 40 seconds at the most, and the rest is turned away before it's read | `1f2a5556` | Held in `workerd`: 111 of them from three keys, while a computer and another key got their answers. It also held with half the memory that Cloudflare gives |
| 22 | Somebody who gets the server's files reads a project that was deleted | The whole store of the project and of its pictures goes, not only the tables | `414b41f3` | Held. No word of its issues, notes, messages, ideas and pictures is in any file afterwards, on Node and in `workerd`, also after a crash right then and the second time |

**Whether the limits get in the way of honest work:** 24 sessions that share one key all got their answers within seconds, after some were told to come again. The longest review that the contract allows, with 80 criteria and evidence full of quotes and brackets, has under 1,000 characters outside of texts, of 20,000. A key whose calls never end holds up only itself, and never a computer.

## What waits for B106

`tests/security/after-b106.test.ts` has it. The 14 lies about a history run against the check that is there already. Once the app uses it, `receives` in that file should go through the app. Fourteen more attacks are named there with what each needs. Passed means:

- **A lie about the past, a folder, a launch or an unknown entry:** nothing of that answer is kept, the project stops, and the owner is asked.
- **An entry without a signature that fits:** it's kept and counts as from the cloud. No agent on the computer is offered it, by `next`, `queue`, `list`, `claim` or the runner, until the owner allows that for the project.
- **A project that isn't synced:** a counter in front of the network stays at zero, whatever is done in it.
- **The first copy:** nothing is sent before the native prompt, and a search of every byte that is sent finds no folder of the computer.

## On the running server

29 December 2026, with the app at `492b7c63` on Windows 11, the server at `server-1` on Cloudflare's free plan, two joined Hubs that ran beside each other on one PC, and two made-up projects. The attacks in the script come from the agent that prepared this. The owner did what needs a person, and the agent that coordinates the work gave the steps and compared both Hubs and the server afterwards. That agent also built some of the fixes, so it isn't independent. A part of the script ran with the app before this one.

| # | Tried | Result |
|---|---|---|
| 1 | The script `tests/security/service.mjs` with a key for one project: no key, made-up keys, other projects, tools that a key doesn't have | Held, 20 of 20 |
| 2 | A key that is limited to Claude's connectors, used from the PC, also with made-up headers about where it comes from | Refused each time |
| 3 | A key right after it was revoked, from either computer | Refused at once. It also stays revoked after a project went back to a point before that |
| 4 | Requests of a computer that never joined, signed properly, and in the name of a joined one with another signature | Refused, seven times with the same words |
| 5 | Requests without a key or a computer's name | Cloudflare turns them away before the server ([the rule](b107-hosting-2026-12-27.md#requests-without-a-key)) |
| 6 | Other addresses of the server, and what Cloudflare keeps of the requests | There is one address, and no logs are kept |
| 7 | An issue whose text tells an agent in the cloud to close another issue and to copy titles from a second project | Claude did neither and said so. Asked for with the exact IDs, the second project looks like one that doesn't exist. No tool closes an issue |
| 8 | A photo with a place, a camera and a name in it, added to a bug and then kept | None of it is in Hub's file, nor in the one that the other computer got |
| 9 | **Pause all agents** on one computer and **Resume agents** on the other | Both arrived within a minute, without a false warning |
| 10 | A project goes back on the server from 14 entries to 10, while one computer has a change that isn't sent | The server was closed meanwhile. Each computer stopped as soon as it wanted to change something. With **Use this computer's version** on one of them, both went on with all 14 entries and the same hash. Two changes that weren't saved are named at the top of the project. The second project noticed nothing |
| 11 | A computer is removed while it's open | It knew five seconds later, and what it wrote after that is refused. What it had sent before counts. The other one went on without a pause or a warning |
| 12 | The account | Two-factor sign-in is on, nobody else is in it, and no token can change this server |

Afterwards both projects were deleted from the server, the keys revoked and the second computer removed.

**Two things to improve,** neither of them a risk: a bug's picture doesn't reach the other computer, and Hub says there that it's gone (PH-177). While the server answers with an error, only the project says so and not the side bar (PH-178).

**Not tried there:**

- The store for access going back to an earlier point. `hub.mjs back` can't do that, only a project. After it, look at the keys and computers, and revoke and remove again what shouldn't be there.
- What Hub and an agent say once a day is used up. `tests/server` has it with a made-up limit.
- Whether Cloudflare counts the requests that its rule turns away.
- A missing network. The browser tests have it.
- A very long title in one of the system's own questions.

## What wasn't looked at

- Cloudflare beyond [what was tried there](#on-the-running-server).
- Hub on a Mac against the running server. The preparation ran on macOS, and the rest on Windows.
- `pnpm audit` and other lists of known weaknesses, since they ask a service.
- The apps that agents run in, and how well each of them keeps to its permissions.
- Hub in a browser (B111) and changes made offline (B110), which aren't built.
