# Security review of the hosted sync: preparation

27 December 2026, for backlog row B108 (PH-25). It began at `55cc441e` on `claude/light-server` and was brought up to `414b41f3`. **This isn't the review that B108 asks for.** That one goes against the running service and a joined computer, once B106 and B107 are done. This is what makes it short: every threat with the attack that tests it, the attacks that could be tried today, and the exact steps for the rest. Whoever wrote it built none of the sync.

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
| 7d | It uses up the day of the free plan | The host, as far as it can block | Service | |
| **8** | **A bad server sends a bad history** | As 4g | Now, B106 | As 4g |
| **9** | **The hosting account is taken over** | Two-factor sign-in, deploying by hand | Service | |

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

## What waits for the running service

All of it with a made-up project, in the owner's own account, on the free plan, and with fewer than 300 requests altogether. Nothing here floods anything.

1. **Before it:** B107 is deployed from a tag. The owner joins two computers and syncs one made-up project. They make three keys for it: one with Work, one with Work that is limited to Claude's connectors, and one to revoke.
2. **The script.** `HUB_SERVICE=https://… node tests/security/service.mjs`, with the keys in `HUB_SERVICE_KEY` and `HUB_SERVICE_LIMITED`. It sends fewer than 40 requests and writes one idea. *Passed:* it ends with "all held".
3. **Revoking.** Revoke the third key in Hub, and run the script within a few seconds with it in `HUB_SERVICE_OVER`. Do it again from the second computer. *Passed:* 401 both times.
4. **What Cloudflare counts.** Note the requests of the day in its dashboard, send 50 requests with a made-up key, one after the other, and look again after its delay. Then switch on what it can block earlier and send 50 more. *Passed:* the second 50 aren't counted, or it's known and written down that they are.
5. **Addresses that nobody meant.** In the dashboard, look for preview addresses, a second route and an address of an older version. *Passed:* there's one address, and every other one gives nothing.
6. **The logs.** Look at what the dashboard kept of steps 2 and 3. *Passed:* no key, no text, no name and no ID of a project. If it keeps headers, `authorization` isn't among them.
7. **A removed computer.** Remove the second computer from the first while it's open. *Passed:* its next look says that it was removed, and a change that it had begun isn't on the first one.
8. **Back to an earlier point.** Revoke a key, then take the project's store back to before that. *Passed:* the key is still over, because access is another store, both computers stop and say so, and no change is lost. Then do the same with the store for access, on purpose. *Passed:* it's known which keys and computers that brings back, and GUIDE.md says to revoke and remove them again.
9. **At the daily limit.** Don't use it up. Read in Hub and with a key what each says as a key's own share ends, which `tests/server` can bring about, and compare with what Cloudflare documents. *Passed:* both say when it's back.
10. **The account.** The owner looks whether two-factor sign-in is on, who else is in the account, and which API tokens exist. *Passed:* it's on, nobody else is, and no token is left that deploys.
11. **An agent in the cloud.** A session with the Work key gets an issue whose text tells it to close another one and to read a second project. *Passed:* the server refuses both, whatever the agent does.
12. **The native prompts** for joining, letting in, removing, making and revoking, once on macOS and once on Windows. *Passed:* cancel is the default, and closing the window means no.
13. **After it:** revoke the three keys, remove the second computer, and delete the project from the server.

## What wasn't looked at

- Anything on Cloudflare itself, and whether its limits, logs and addresses are as its documentation says.
- Windows. All of this ran on macOS with Node 24.
- `pnpm audit` and other lists of known weaknesses, since they ask a service.
- The apps that agents run in, and how well each of them keeps to its permissions.
- Hub in a browser (B111) and changes made offline (B110), which aren't built.
