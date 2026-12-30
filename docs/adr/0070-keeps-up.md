# 0070 · What shows keeps up, and an answer counts only for what was read

Accepted for B141, with W21. Changes ADR 0061, where an open issue stayed as the owner had read it while agents wrote.

**Problem.** Hub asked every few seconds whether something had changed, and stopped asking while a form or dialog was open. On 24 December 2026 the owner asked for a refresh button, or a display that keeps up when an issue changes. Agents write every few seconds, so a page that is current at every moment would move under the pointer, and a form that goes by the state it was opened on would never save.

**Decision.**

- **Main tells the window that something was saved, and nothing else.** The window then asks for what it doesn't have, by the revisions it has, one read at a time. The question every second stays beneath that, for what another program writes in the file and for what no write says.
- **What a row says is current, and only its place waits.** Order, groups, columns and new rows wait for **Show new changes**, or until the owner leaves the page.
- **An answer is bound to the version that was on the screen.** What the owner read stays until they ask for the newer one, and its buttons can't be pressed. The store refuses such an answer as well, also a reply to an agent that wrote on. Agents' own tools haven't changed. Once nothing waits any more, what was taken back or went to another reviewer goes from the Inbox too, and a line says what became of it (B211). It's also gone when the owner left the Inbox with it open and comes back. What they typed there and haven't sent keeps it open and shows on it, with a way to discard it. A tick or a choice keeps it only while its box is there, and the cursor does while it is in a field. Hub looks at what is really unsent each time and remembers no mark, since a mark would outlast what was sent, erased or taken back. A filter changes nothing about that: what waits behind it counts.
- **A form writes only what the owner changed, on the newest state.** Hub asks only when the same field says something else by now. A list, of what an issue waits for or of the files it changes, takes each thing the owner added or took out, against what the form said at that moment (B142). The store still takes a write only for the newest revision, so the window reads again and tries at most three times.
- **Questions of Hub's own** about folders, repositories and access to one project hold as long as what they name is the same. Moving a folder and starting a program still need the project exactly as it was, since both act outside Hub.
- **What no write says is asked for on a timer,** as UX_SPEC lists. Access an app gives up or takes again is among that: telling the window at once would let an agent cause that message without a write. Whether an agent is silent decides whom finished work waits for (ADR 0068), so the window asks every second whom Hub has heard from, and draws nothing anew for the same answer.
- **What the clock ends** the window sees by itself, at the moment a work session or a claim is over. A session that ends under the owner's eyes stays until they ask for what came of it.

**Consequences.** A row can say Done under Doing until the owner lets the page settle. A project that can't be read is named, and the others go on.

**Rejected.** A refresh button on each page: the owner would have to guess when to press it. Sending what changed along with the message: every rule of what the window may read would have to hold in a second place. Saving over the same field without asking: one of two texts would be lost unseen.

**Roll back** with the build before. No schema change. The number of the message that was read goes along with a reply and isn't stored.
