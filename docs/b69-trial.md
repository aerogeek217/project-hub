# B69 trial: Project Hub's own work in Hub

23 December 2026, 09:31 to 10:14. This is how the [plan](b69-plan-2026-12-23.md) went, on the owner's Mac, with Hub 0.19.0 and one agent session. The owner's words are quoted as they wrote them.

**In short:** Hub kept the record without a mistake, and refused nothing it should have taken. Finding what to answer, and understanding it, was the hard part for the owner. The owner said on 24 December that the finished fix is fine. They haven't decided whether daily work moves to Hub. Until they do, BACKLOG.md stays the record.

## The counts

| | Expected | Found |
|---|---|---|
| Requirements accepted | 14 | 14 |
| Issues added and accepted | 6 | 6 |
| Ideas added | 2 | 2, and both were accepted as planned work |
| Links made to open work | 29 | 29, and 7 more came with the new issues |
| Decision records under Docs | 65 | Not counted. No tool lists Docs, and the owner hasn't looked |

The plan's part 3 says "seven entries" in its heading, but lists eight.

## One piece of work from start to finish

PH-48 keeps the opening question the owner typed when they choose something in **Start from**. It was claimed at 09:54, the question went out at 09:55, and the owner answered at 09:59. The fix was committed at 10:03 (36ee3d6) and sent for their check at 10:13. It is in Review.

Tests on macOS at that commit: 390 of 390 browser tests and 86 of 86 agent tests passed. In the full unit run 2029 passed and 3 hit their 5-second limit on a busy Mac. Their files passed when rerun alone. Lint, types and build were clean.

A full run on Linux in the owner's cloud session, at the same commit and with nothing rerun, had no failures: 2119 unit and agent tests and 390 of 390 browser tests passed, and so did types, lint, build and the desktop smoke test. Windows was not tested.

## What the owner had to do

| What | How often | About how long |
|---|---|---|
| Before the trial: a backup, two failed tries to reconnect, a new session | 4 | Not measured |
| Accept requirements | 14 | 14 minutes with reading. The last 12 took 41 seconds |
| Accept new entries | 8 | 81 seconds |
| Answer a question | 1 | 5 minutes, most of it to find the question |
| Tick **I'll check this myself** | Asked 3 times | Never found |
| Check the finished fix | 1 | Said to be fine on 24 December, without going through the steps in Hub |

Twelve answers in 41 seconds suggest that they were clicked through and not weighed. Two of the 14 requirements were accepted with a line the agent had advised to change (PH-R13 line 3, PH-R14 line 2).

## What was confusing or missing for the owner

- **Needs you can't be filtered by project.** "the needs you list is very long, and PH is not at the top. can I filter?" It filters by kind only. Within a kind the oldest come first, so new ones are last, and each proposed requirement is a row of its own.
- **The texts were hard to read.** "the text is very clipped, hard for me to follow. when it references an md file, that should be a link that I can open in a panel to view." Hub shows a file name in a requirement or an entry as plain text.
- **Nothing said what there was to weigh.** "idealy it should also tell me the pros and cons if any (otherwise why am I reviewing)". A question has for and against with each choice. A proposed requirement has only one reason.
- **It isn't clear when everything is answered.** "I think I answered all of them, but that UI needs serious work (save that for later)".
- **What needs you is easy to miss on the project page.** "5 need me, but I don't see a row marked decide." It is one line of small links that run on, below the brighter **Start a work session**.
- **Now opens at the bottom.** "if I click now, it jumps to the bottom of the page." It returns on purpose to where the owner last left it, also when something waits at the top.
- **"I'll check this myself" can't be found.** "I literally couldn't find that option. The UI needs serious work, but we'll do that in a future session." It is far down in the panel of an item. Only the owner can set it, so the agent couldn't help.
- **Nothing says how to get new tools after an update.** A connected session keeps the old ones, and `/mcp` can't reconnect in the desktop app. A new session was the way out.

## What was slow or awkward for the agent

- Every proposal, entry and link is a call of its own. 14 proposals were 14 calls.
- A proposal that waits can't be reworded, so the clipped texts couldn't be put right in time.
- `list` is very long for 42 items, `standard` repeats most of what the connection says, and `schema` for one action returns all of them.
- `cite` is an action of `desktop`, not a tool, and takes full IDs and not keys. The plan doesn't say so.
- `requirements` doesn't show the ID from REQUIREMENTS.md, such as A04, which stands in the text.
- The full test run took about 9 minutes and got in the way of the owner's other sessions on an 8 GB Mac. The agent should have warned them first.

## What worked well

- Nothing was lost or refused over 64 changes in a row, the owner's and the agent's (revisions 140 to 204), and each count that could be taken matched.
- The question with three choices, each with for, against and effort, was answered as it stood and is kept as a decision.
- Hub noticed that two of the new issues looked alike, and asked instead of merging them.
- The before and after pictures and the steps to try it went to the owner in one call.

## What follows from it

- The owner wants development and browser testing in the cloud from now on. Hub runs on their Mac, so a session there still has to read and write it.
- The owner wants the UI worked on in a session of its own. The list above is where to start.
- Texts for the owner should be full sentences, say what speaks for and against, and say so when there is nothing to decide.
- An agent should look at the screen before it tells the owner where to click. Three of its directions were wrong or too hard to follow.
