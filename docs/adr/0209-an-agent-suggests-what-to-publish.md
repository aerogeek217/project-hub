# ADR 0209: An agent suggests what to publish

B238, PH-189. The owner asked for it on 31 December 2026. Changes who names the folder and the address in [ADR 0201](0201-publish-to-your-own-website.md).

Before a project could be published for the first time, the owner had to find the folder with the finished pages and think of an address. Usually an agent had just built those pages and knew both.

**Decision.** An agent with full access can suggest a folder, an HTML file or, since B242, a link to a download on another website, and the address. The suggestion waits in the Inbox like its other requests (ADR 0032), with the project, the address, the full path, what is in the folder and what is online there now. **Allow…** opens Hub's own question with the same text. A yes sets it up exactly as if the owner had picked it, and nothing goes online. After that the owner presses **Publish**, or a coordinator that may publish does.

- **Only from the project's own folders.** A link belongs to no folder, so there the owner reads the whole address and is told to try it first. The path has to be in a folder that is linked to the project on this computer, and no part of it may be a link. Hub looks at that before it touches the disk. So an agent can't use Hub to look into other folders, or have Windows sign in at another computer. It can link most Git repositories itself (ADR 0207), so those count as folders it may know about.
- **All checks come first.** What Hub wouldn't publish anyway, such as source code or a key, is refused with the reason, and the owner isn't asked.
- **The yes is for what the owner read.** If the project, its folders, the website, the address or what is set up changed while the suggestion waited, nothing comes of it. The question names the earlier choice that it replaces. A path that the owner couldn't read for certain is refused, such as one with an invisible character. Another folder or address needs another yes. The same one again asks nobody.
- **One at a time for each project.** A second suggestion is refused while the first waits, and so is one while the project is being uploaded. When the owner chooses or publishes, that ends the reading for a suggestion.

**Who may.** Any agent with full access, also one that may not publish. It decides nothing, and the owner sees its name.

**Considered.**

- *The yes also publishes.* One click less, but the owner may want to look at the pages first, and putting something online should be a step of its own.
- *Any folder.* The owner would see the path, but Hub would read the folder before that, and say what is wrong with it.
- *Keeping a suggestion until it's answered.* It would have to be stored, and by then the files may be gone. It waits ten minutes, like every request, and the agent can send it again.

**Tradeoff.** The owner sees names from the folder and not the pages. Whoever can write in the folder can change what is in it later, as with one the owner picked themselves. Each suggestion that passes the checks asks the owner's website once which projects it has.

**Going back.** The build before refuses a suggestion as `invalid`. What was set up through one stays, since it is kept like any other. There is no schema change.
