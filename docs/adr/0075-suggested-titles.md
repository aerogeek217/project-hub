# 0075 · Suggested titles

Accepted for B146, with H05 and H10. Extends ADR 0020.

**Problem.** The first line of a bug or an idea becomes its title, and so does the first line of what went wrong when work goes back. People start with "It still does it", and the list fills with titles that say nothing. The owner asked for a title made from what they wrote.

**Decision.**

- **A button, Suggest a title,** where the owner writes a bug or an idea, and beside the title of the bug when they send work back. It is only there with titles turned on and a key saved, since a button that can't work is one more thing to read.
- **One approval for all titles.** The native confirmation of ADR 0020 shows everything before each request. For a title that is a dialog about words the owner typed a second ago, so they agree once, when they turn titles on, and the dialog says what the button sends. The line beside the button names who gets the text.
- **Main keeps the rest of ADR 0020:** the address, the instructions, the limit on requests and spending, and the reservation before anything is sent. It uses only a saved key, so the clipboard is never read without a confirmation. If the preferred provider has no key, the other one is asked.
- **It sends** what the owner typed, cut at 7,000 bytes, and the title of the issue or the requirement it is about.
- **The suggestion is theirs to change.** It fills a field, with Undo. It never replaces what they typed while they waited. In the form for a new issue all of their text then goes into the description, so nothing they wrote is lost.
- **The answer is untrusted.** Main takes one line of at most 160 visible characters, and refuses one that has the key in it.

**Rejected.** Suggesting while the owner types: it would cost money and send text nobody asked to send. A title for what agents write: they have a model already, and the guide tells them how to title.

**Migration.** The settings file gets `titles`, which is off when it isn't there. No schema change. Roll back with the build before, after removing `titles` from housekeeping.json, since older builds refuse a setting they don't know.
