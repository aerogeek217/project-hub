# 0201 · Publish a project to your own website

Accepted for B201, PH-113 and H44, and for installers with B202 and PH-140. The website itself is another repository.

**Problem.** The owner wants to show a project to friends with one link. Each one needed files built, a tool on the command line, a key and settings at the host.

**What the owner decided on 26 December 2026.**

- Friends open a secret link. They don't sign in and type no PIN.
- Hub has a key that can only publish. It is made on the website's own admin page, once for each computer.
- A coordinator may publish too, but only where it may also approve all finished work. Where it approves only small things, only the owner does.
- Nothing has to be set up at the host for each project.

**Decision.**

- **One website holds all projects,** each at a name of its own, such as `radio.example.com`. It has three parts Hub knows of: the projects, `admin.` for the owner, and `publish.` for Hub. The key names its website, so Hub has no address built in, and the same build works for anyone who runs such a site.
- **The key can list projects and replace the files of one.** It can't make, read or stop a link, delete a project or reach anything else at the host. The website keeps only its fingerprint. Hub seals it as it does the GitHub keys (ADR 0044).
- **The owner picks once what is published:** a folder of finished pages, a folder of installers or one HTML file, in the system's own window, and a native prompt shows it with its address and what is there now. After that **Publish** asks nothing more. Hub builds nothing and runs no command.
- **Hub refuses what looks like a mistake:** source code (`package.json` or `node_modules` in the folder), private keys and password files, a folder that has neither an `index.html` nor only installers, links that lead elsewhere, more than 2,000 files, 200 MB in one file or 500 MB in all. Hidden files stay out.
- **An app that people install needs no page.** A folder with nothing but installers, at most 10, is a project too, and the website makes the page with the downloads. Both sides go by the same endings of names. Any other file in it stops Hub, which names it: app builders leave lists and folders beside their installers, and those shouldn't go online unseen. The prompt names the installers, and Hub remembers that it was these the owner picked: a folder of pages that has only an installer one day, or the other way around, has to be picked again. It is always a folder and never a single installer, so that a new version only has to be put there.
- **Files go in pieces of 1 MB, each under the fingerprint of its content.** The website works that out itself before it keeps a piece, and also the digest that says which files are online. A first version believed the sender, so a stolen key could change a page unseen. What the website has already isn't sent again. The new version shows only when all of it has arrived, so a broken upload changes nothing for friends. The link stays the same.
- **The last step can be asked again** and says the same, so a lost answer is asked for once more. It can't be stopped once it is sent. Without any answer Hub says that it doesn't know which version is online.
- **A new project is closed** until the owner makes a link on the admin page. Hub says whether a project has one, and gives the admin page's address to copy, never the link.
- **An agent may publish** while the owner has chosen it by name as the project's coordinator and it may approve all finished work there. All of the project is published, so an epic or an open work session that leaves some of it to the owner or another agent rules it out. That last part is how we read the owner's words, and they can change it. Hub asks again before every request, so an agent that loses the right can't finish. It can publish only what the owner picked. It asks with `publish` in `desktop`, at tools level 40.
- **What Hub remembers** is in two sealed files of the profile, because folders and keys belong to one computer. What the owner picked is sealed as well, or an agent that can write there could point Hub at another folder. The catalog, its schema and backups don't change.
- **The window about review levels asks one question,** "Who approves finished work?", with short answers in everyday words. A first version kept the long texts in tooltips, and the owner turned that down: too much text, and a title that says nothing. What was cut is in the guide.

**Rejected.** A key of the host in Hub: it could change the website itself and whatever else the owner has there, and each project would need settings. Links in Hub: the key could then open every project, and each computer would hold them. A public repository that publishes itself: friends only, the owner said. Building in Hub: it would run commands from a project's folder. Building the download page in Hub: every computer would then make its own, and the website has the look. Asking before each upload: the owner has said what goes where, and an agent that may close their work can already change what they see.

**What stays possible.** Whoever has the link can pass it on, until the owner stops it. A program that runs as the owner can use the sealed key to replace what is online, and Hub then says that other files are there. A coordinator can publish work that turns out wrong, and with installers friends run it on their own computers. Hub doesn't check an installer or its signature. Publishing the earlier files again puts it right, since the website keeps no history.

**Roll back** with the build before. A build without publishing ignores the two files. One with B201 alone can't read what was picked once a folder of installers is among it, so the owner picks again there for each project. What is online stays, and the key works until it is revoked on the admin page.
