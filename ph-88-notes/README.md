# Notes for PH-88 (never merge this branch)

The work is on `dev/ph-88-human-texts`. These are the things that were outside Git when it moved from the Mac to the PC.

## Where it stands
- All of Hub's screens except Settings and sync are rewritten. The owner has seen the ten least certain sentences and is fine with all of them.
- At ce651ae2 the type check, the build and `biome check .` pass.
- Unit tests that quote changed text: 1,731 passed and 43 failed, all on outdated sentences in the tests. Those are corrected and not rerun.
- The browser tests that quote changed text haven't run at all.

## What is left
1. `pnpm exec vitest run <files in again-files.txt>`
2. `pnpm exec playwright test <files in browser-files.txt>` with port 3000 free. Copy `test-results/*.png` before the next run empties it: those are the "after" pictures.
3. For the "before" pictures, run the same specs at 41e6e5eb.
4. Hand in PH-88 with a few pictures and `PH-88-warnings.md`, which has every changed warning, old next to new. The coordinator joins the branch.

The owner said to leave out tests that aren't needed. The server, security, agent, storage and crash tests quote none of the changed text and were left out, so they're worth one run after joining.

## The scripts
- `wrong-words.py` lists sentences in the tests with words that Hub doesn't say next to each other.
- `fails.py` shows expected and received from a saved test log. `sub.py` replaces exact text in a test.
- All three have paths of the Mac at the top. Change those first.
