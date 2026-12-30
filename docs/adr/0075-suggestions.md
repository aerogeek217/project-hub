# 0075 · Suggested titles and project details

Accepted for B146, with H05 and H10. Extends ADR 0020.

**Problem.** The first line of a bug or an idea becomes its title, and so does the first line of what went wrong when work goes back. People start with "It still does it", and the list fills with titles that say nothing. The owner asked for a title made from what they wrote, and for help with a project's details, whose drafting was only simulated (ADR 0085).

**Decision.**

- **A button, Suggest a title,** where the owner writes a bug or an idea, and beside the title of the bug when they send work back. It is only there with titles turned on and a key saved, since a button that can't work is one more thing to read.
- **One approval for all titles.** The native confirmation of ADR 0020 shows everything before each request. For a title that is a dialog about words the owner typed a second ago, so they agree once, when they turn titles on, and the dialog says what the button sends. The line beside the button names who gets the text.
- **Main keeps the rest of ADR 0020:** the address, the instructions, the limit on requests and spending, and the reservation before anything is sent. It uses only a saved key, so the clipboard is never read without a confirmation. If the preferred provider has no key, the other one is asked.
- **It sends** what the owner typed, cut at 7,000 bytes, and the title of the issue or the requirement it is about.
- **A title is theirs to change.** It fills a field, with Undo. It never replaces what they typed while they waited. In the form for a new issue all of their text then goes into the description, so nothing they wrote is lost.
- **Suggest details,** in the form of a new or existing project, asks what the project is for, what comes next, and which categories and tags fit. It has its own switch and keeps the confirmation of ADR 0020 before each request, because it sends the start of the project's readme, which the owner may not have in mind.
- **It sends** the title, what the form says so far, the names of the owner's categories and tags, and up to 6,000 bytes from a readme right in the linked folder, or in the one chosen for a new project, all cut to 4,096 bytes. The readme is read as a document is, without following links, and what looks like a password or a key is hidden first.
- **Details stand beside the form.** Each goes into its field with a press and comes back out with Undo, and labels join those that are there. Nothing is saved before the form is.
- **The answer is untrusted.** Main takes plain text of a limited length, a title on one line, and labels of at most 40 characters without a comma, and refuses an answer that has the key in it.

**Rejected.** Filling the fields at once: it would write over what the owner typed. Sending more files of the project: that is more than anyone reads in a confirmation. Suggesting while the owner types: it would cost money and send text nobody asked to send. A title for what agents write: they have a model already, and the guide tells them how to title. So the once for all approval covers the owner's own button, and an agent that sends the same request is refused, not asked about (PH-106).

**Migration.** The settings file gets `titles` and `details`, which are off when they aren't there. No schema change. Roll back with the build before, after removing both from housekeeping.json, since older builds refuse a setting they don't know.
