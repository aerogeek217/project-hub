# 0069 · Hub opens a file an agent made for you to see

Accepted for B140, with W24. Changes what ADR 0066 rejected and the rule in SECURITY that no request text becomes a path.

**Problem.** An agent says where to get its work, often a page it built: "open /Users/…/mock.html". That was text with one Copy button. On 24 December 2026 the owner couldn't select a part of it, wanted only the path, and would have liked Hub to open the page.

**Decision.**

- **The text can be selected** like any other, and each file it names has **Copy path**.
- **Open** is there for web pages (`.html`, `.htm`), PDFs and pictures (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`), with the program the owner uses for those. **Show in folder** is there for every file and folder, and starts nothing.
- **The window never sends a path.** It says which request, and the how-manyth of its paths. Electron main reads the request in the catalog and finds the path with the same function the window used.
- **What counts is the file itself.** Links are followed first, and then it has to be an ordinary file whose own name ends in one of those kinds. A script or program is never opened, whatever the text calls it.
- **Only full paths of this computer.** A path in some folder of the agent's could mean another file here. A network path makes this computer sign in to another one, so Hub doesn't even look. Hub looks at nothing before the owner presses.
- **No question first.** The path stands beside the button. The page runs in the browser, where the agent could have opened it itself.
- **Agents can't press it.** It is no client method. Their instructions ask for the full path of a file.

**What stays.** A web address, also one of this computer, is text to copy: what answers there can change after the agent wrote it, and a click could act on a site the owner is signed in to.

**Rejected.** Opening any file: that would run what an agent made. Only files in linked folders: agents work in copies of a repository and in temporary folders. Showing the page inside Hub: it would need the renderer to run an agent's code.

**Roll back** with the build before. Nothing is stored.
