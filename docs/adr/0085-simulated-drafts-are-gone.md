# 0085 · The simulated drafts are gone

Accepted for B170, with A01 to A04. Replaces ADR 0010, which is in Git up to commit ef79dcd.

**Problem.** "Draft what it's for or what's next" in a project's Details was a trial from before Hub could reach an AI service. It put the owner's own notes together again, or let a simulated model do that, with made-up prices and a made-up daily limit. **Suggest details** does this with a real one now (ADR 0075), so two places seemed to offer the same help, and one of them only pretended.

**What the owner decided on 25 December 2026.** Remove it.

**Decision.**

- **The drafts go with everything behind them:** the simulated model, the template, the made-up money and the package that held them.
- **What it stored stays.** The table `inference_usage` has only days, tasks and made-up cents. No row is deleted, and it goes along in backups. Older schema steps still create it, and the check of a catalog still looks for it, so this needs no new schema.
- **What the owner used of a draft** is an ordinary change of the project and stays in its history.
- **Agents lose `draft` and `usage`** in `desktop`, and get the answer any unknown method gets. That is tools level 35. Their other rights stay.
- **A01 to A03 now say what the real AI help keeps to:** ADR 0020 for keys, prices and limits, and ADR 0075 for suggestions.

**Rejected.** Keeping the template, which works offline: it only repeated the project's own text. Dropping the table: it frees nothing, and the build before couldn't open the catalog any more.

**Roll back** with the build before.
