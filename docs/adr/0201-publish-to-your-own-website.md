# 0201 · Publish a project to your own website

Accepted for B201, PH-113 and H44. The website itself is another repository.

**Problem.** The owner wants to show a project to friends with one link. Each one needed files built, a tool on the command line, a key and settings at the host.

**What the owner decided on 26 December 2026.**

- Friends open a secret link. They don't sign in and type no PIN.
- Hub has a key that can only publish. It is made on the website's own admin page, once for each computer.
- A coordinator may publish too, but only where it may also approve finished work.
- Nothing has to be set up at the host for each project.

**Decision.**

- **One website holds all projects,** each at a name of its own, such as `radio.example.com`. It has three parts Hub knows of: the projects, `admin.` for the owner, and `publish.` for Hub. The key names its website, so Hub has no address built in, and the same build works for anybody who runs such a site.
- **The key can list projects and replace the files of one.** It can't make, read or stop a link, delete a project or reach anything else at the host. The website keeps only its fingerprint. Hub seals it as it does the GitHub keys (ADR 0044).
- **The owner picks once what is published:** a folder of finished pages or one HTML file, in the system's own window, and a native prompt shows it with its address and what is there now. After that **Publish** asks nothing more. Hub builds nothing and runs no command.
- **Hub refuses what looks like a mistake:** source code (`package.json` or `node_modules` in the folder), no `index.html`, links that lead elsewhere, more than 2,000 files, 200 MB in one file or 500 MB in all. Hidden files stay out.
- **Files go in pieces of 1 MB, each with its fingerprint.** What the website has already isn't sent again. The new version shows only when all of it has arrived, so a broken upload changes nothing for friends. The link stays the same.
- **A new project is closed** until the owner makes a link on the admin page. Hub says whether a project has one, and gives the admin page's address to copy, never the link.
- **An agent may publish** when the owner chose it by name as the project's coordinator and the project isn't Hands-on. The project as a whole decides, since all of it is published: a setting of an epic or a work session doesn't count. It can publish only what the owner picked. It asks with `publish` in `desktop`, at tools level 39.
- **What Hub remembers** is in two files of the profile, because folders and keys belong to one computer. The catalog, its schema and backups don't change.
- **The window about review levels asks one question,** "Who approves finished work?", with short answers in everyday words. A first version kept the long texts in tooltips, and the owner turned that down: too much text, and a title that says nothing. What was cut is in the guide.

**Rejected.** A key of the host in Hub: it could change the website itself and whatever else the owner has there, and each project would need settings. Links in Hub: the key could then open every project, and each computer would hold them. A public repository that publishes itself: friends only, the owner said. Building in Hub: it would run commands from a project's folder. Asking before each upload: the owner has said what goes where, and an agent that may close their work can already change what they see.

**What stays possible.** Whoever has the link can pass it on, until the owner stops it. A program that runs as the owner can use the sealed key to replace what is online. A coordinator can publish work that turns out wrong. Publishing the earlier files again puts it right, since the website keeps no history.

**Roll back** with the build before. It ignores the two files. What is online stays, and the key works until it is revoked on the admin page.
