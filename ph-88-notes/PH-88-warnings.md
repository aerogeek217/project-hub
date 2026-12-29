# PH-88: every changed warning, confirmation and refusal

Branch dev/ph-88-human-texts, compared with 41e6e5eb. `…` stands for a name or a number.

## apps/desktop/housekeeping.ts

- **Old:** Let Hub use AI models that cost money?
  **New:** Let Hub use paid AI models?
- **Old:** Hub still asks you before each request…. It sends at most … a day, and stops when it estimates that they cost … US cents.
  **New:** You still confirm each request…. Hub sends at most … a day, and stops before their estimated cost goes over … US cents.
- **Old:** When you press “Suggest a title”, Hub sends what you typed there to the provider at once, with the title of the issue it's about. It sends nothing until you press it.
  **New:** When you press “Suggest a title”, Hub sends your text and the title of the issue it's about to the provider right away. Nothing is sent before that.
- **Old:** It may suggest ….
  **New:** Hub can suggest ….
- **Old:** what a project's details could say
  **New:** project details
- **Old:** Check these prices with each provider. They are in US dollars for a million tokens.
  **New:** Check these prices with each provider. They're in US dollars per million tokens.
- **Old:** The key still works until you delete it with the provider too.
  **New:** The key itself still works until you delete it with the provider.
- **Old:** Hub takes the key you copied, encrypts it for your user account on this computer and clears the clipboard. A key saved before is replaced. The clipboard's history or sync may keep a copy.
  **New:** Hub encrypts the key you copied for your user account on this computer and clears the clipboard. If you already saved one, this replaces it. Clipboard history or sync may still have a copy.
- **Old:** … Hub sends nothing about your projects and has nothing written. …
  **New:** … Hub sends nothing about your projects and doesn't run the model. …
- **Old:** It takes the key you copied and clears the clipboard.
  **New:** It uses the key you copied and clears the clipboard.
- **Old:** This is paid request … of … today, counted from midnight UTC. … may think and answer with up to … tokens, which costs up to … US dollars at the prices you entered. … may charge something else.
  **New:** This is paid request … of … today, counting from midnight UTC. … can use up to … tokens to think and answer, so this can cost up to … US dollars at the prices you entered. … may charge a different amount.
- **Old:** Hub takes the key you copied and clears the clipboard, whose history may keep a copy.
  **New:** Hub uses the key you copied and clears the clipboard, but clipboard history may still have a copy.

## apps/desktop/locations.ts

- **Old:** … Hub only remembers where it is. It copies nothing and changes nothing in it.
  **New:** … Linking doesn't copy or change anything in this folder.
- **Old:** This isn't the folder that was linked before. Only go on if you know it's the right one.
  **New:** This isn't the folder that was linked before. Only continue if you're sure it's the right one.
- **Old:** Linked until now … Linked from now on … … Your files stay where they are.
  **New:** Current folder … New folder … … Your files stay where they are.

## apps/web/AskFirst.tsx

- **Old:** Every agent in this project can read what you write here.
  **New:** Every agent in this project can read your question.

## apps/web/Epics.tsx

- **Old:** One more in it isn't planned yet, and stays as it is.
  **New:** One issue in this epic isn't planned yet, and will stay that way.
- **Old:** … more in it aren't planned yet, and stay as they are.
  **New:** … issues in this epic aren't planned yet, and will stay that way.
- **Old:** Leave the epic open, and forget what you chose?
  **New:** Leave the epic open and discard your choice?

## apps/web/Levels.tsx

- **Old:** You haven't saved what you chose. Save it, or press Cancel to leave things as they were.
  **New:** You have unsaved changes. Save them, or press Cancel to discard them.
- **Old:** isn't saved yet.
  **New:** aren't saved yet.

## apps/web/LooseIdea.tsx

- **Old:** can then read all of this, every message included.
  **New:** will be able to read all of this, including every message.
- **Old:** It can't be taken out again.
  **New:** You can't take it back out.

## apps/web/MayBeOld.tsx

- **Old:** Hub can't read your projects right now. What you see is from … and may be old.
  **New:** Hub can't read your projects right now. What you see is from … and may be out of date.
- **Old:** what you see of … may be old
  **New:** what you see for … may be out of date
- **Old:** folders stay linked as they are now. An older backup may still have the details.
  **New:** folders stay linked. An older backup may still have the details.
- **Old:** Hub couldn't rebuild it, because the disk is full. Make some room, then try again.
  **New:** The rebuild failed because the disk is full. Free up some space, then try again.
- **Old:** Hub couldn't rebuild it, because part of its file on the disk is damaged. Your projects still work, but Hub can't make new backups. Hub's guide says what to do, under Catalog and recovery.
  **New:** The rebuild failed because part of Hub's data file is damaged. Your projects still work, but Hub can't make new backups. For help, see Catalog and recovery in Hub's guide.
- **Old:** Hub couldn't rebuild it. Try again, and restart Hub if that doesn't help.
  **New:** The rebuild failed. Try again, and restart Hub if that doesn't help.
- **Old:** Nothing is lost, because Hub reads the history until you rebuild the saved state.
  **New:** Nothing is lost. Hub uses the history until you rebuild the saved state.

## apps/web/Pictures.tsx

- **Old:** Hub's kept copy is damaged. Open it to see more.
  **New:** The copy you kept is missing or damaged. Open the picture for details.
- **Old:** You kept an earlier one, and Hub's copy of it is missing or damaged. This is another picture, so it can't mend that copy.
  **New:** You kept an earlier picture, but Hub's copy of it is missing or damaged. This is a different picture, so it can't repair that copy.
- **Old:** Hub's kept copy is missing or damaged, so backups fail. Keeping this again mends it.
  **New:** The copy you kept is missing or damaged, so backups fail. Keep this picture again to fix that.
- **Old:** Keep saves this one with the project and in every backup. It can't be removed later.
  **New:** Keep saves this picture with the project and in every backup. You can't remove it later.

## apps/web/Promotion.tsx

- **Old:** The project gets its own copy of these steps. Another template replaces them. Hub doesn't run any of it.
  **New:** The project gets its own copy of these steps, but Hub doesn't run them. Choosing another template replaces them.
- **Old:** You can change all of this in the project later. You can still read the conversation then, but not add to it.
  **New:** You can change all of this later in the project. You'll still be able to read the conversation, but not add to it.

## apps/web/PullSettings.tsx

- **Old:** This is off now, and what Hub read from GitHub is deleted.
  **New:** Pull requests are off, and Hub deleted what it read from GitHub.
- **Old:** The key is gone from Hub. Delete it on GitHub too, since it still works there.
  **New:** The key was removed from Hub, but it still works on GitHub. Delete it there too.
- **Old:** . It asks GitHub when you open a review or an issue, or press Refresh.
  **New:** . It gets them from GitHub when you open a review or an issue, or press Refresh.
- **Old:** The key is saved. One more step: let Hub show the pull requests.
  **New:** The key is saved. One last step: press Show pull requests.
- **Old:** Hub needs a key from GitHub that can only read. This is how to make one:
  **New:** Hub needs a read-only key from GitHub. Here's how to make one:

## apps/web/ReleaseNotes.tsx

- **Old:** Hub doesn't publish this or save it. Copy it before you close Hub.
  **New:** Hub doesn't publish or save this, so copy it before you close Hub.

## apps/web/RemovedProjects.tsx

- **Old:** It goes out of sight and nothing is erased. Your files stay where they are.
  **New:** This hides the project but doesn't delete anything. Your files stay where they are.
- **Old:** Hub keeps everything these projects had, and left their files alone. Restore one and it's here again as you left it. Agents need new access to it.
  **New:** Hub still has everything from these projects and hasn't touched their files. Restore one to get it back as you left it. Agents with access to that project only will need access again.

## apps/web/Report.tsx

- **Old:** Agents working on this project can open your pictures. They aren't in backups unless you keep them.
  **New:** Agents working on this project can open your pictures. Backups only include the ones you keep.

## apps/web/Requests.tsx

- **Old:** An agent reported a problem with this just now. Read that before you approve it.
  **New:** An agent just reported a problem with this. Read about it before you approve.

## apps/web/RuleEditor.tsx

- **Old:** Read it before you save it: agents are told to follow your documents.
  **New:** Read it before you save, because agents are told to follow your documents.
- **Old:** There's one hidden character in this text. It's left out when you save.
  **New:** This text has one hidden character. Hub will remove it when you save.
- **Old:** There are … hidden characters in this text. They're left out when you save.
  **New:** This text has … hidden characters. Hub will remove them when you save.

## apps/web/RuleOpen.tsx

- **Old:** What you tell … is Hub's default text until you restore it.
  **New:** Until you restore it, your message for … is Hub's default text.
- **Old:** Agents read this when they connect. Hub can't make them keep to it, for example when they merge or delete files.
  **New:** Agents read this when they connect. Hub can't make them follow it, for example when they merge or delete files.
- **Old:** Where the two disagree, this project's own count. Only what is under Never for every project always counts.
  **New:** Where they conflict, this project's rules override your shared ones, except those under Never, which always apply.

## apps/web/RuleSuggestion.tsx

- **Old:** There's one hidden character in this text. It's marked below, and it's left out of what is saved.
  **New:** This text has one hidden character, which is marked below and won't be saved.
- **Old:** There are … hidden characters in this text. They're marked below, and they're left out of what is saved.
  **New:** This text has … hidden characters, which are marked below and won't be saved.

## apps/web/RunningWork.tsx

- **Old:** or as soon as the computer wakes if it was asleep then. To stop it sooner, press Ctrl-C once. Either way it ends its sessions, and their issues are free again.
  **New:** or as soon as the computer wakes up if it was asleep at the time. To stop it sooner, press Ctrl-C once. Either way, it ends its sessions and other agents can take their issues.
- **Old:** is set in Claude Code and Codex. The runner refuses to start one with its permissions switched off. Allow only what the work needs, because an issue can hold text that someone else wrote.
  **New:** is set in Claude Code and Codex. The runner won't start an agent that skips permission checks. Allow only what the work needs, because an issue can contain text that someone else wrote.
- **Old:** The worker has the same name as another role. Give each a different one, or nobody can review the work.
  **New:** The worker has the same name as another role. Give each role its own name, or nobody can review the work.
- **Old:** Codex's documentation says that its sandbox can't commit in a folder like the runner's. Claude Code as the worker and Codex as the reviewer should work.
  **New:** According to its documentation, Codex can't commit from its sandbox in a folder like the runner's. Claude Code as the worker and Codex as the reviewer should work.
- **Old:** Nobody can answer a permission question in these sessions, so what isn't allowed is refused. For Claude Code this file allows Hub's tools, edits and commits. Add the commands that build and test your project, such as
  **New:** Nobody can answer permission prompts in these sessions, so anything you haven't allowed is refused. For Claude Code, this file allows Hub's tools, edits and commits. Add the commands that build and test your project, such as
- **Old:** Then start it. Leave that window open, because the time limit works only while the runner does. This one stops after 3 hours:
  **New:** Then start the runner. Keep the terminal window open, because the time limit only works while the runner is running. With this command, it runs for 3 hours:
- **Old:** For another time, replace
  **New:** For a different time limit, replace

## apps/web/Session.tsx

- **Old:** Nothing was changed, because the project keeps changing. Look at the session as it is now, then try again.
  **New:** Nothing was saved, because something else kept changing the project. Check the session and try again.
- **Old:** Hub can't save this text. It may have hidden characters that came along when you copied it. Type it yourself, then try again.
  **New:** Hub can't save this text. It may have picked up hidden characters when you copied it. Type it in yourself and try again.
- **Old:** Hub couldn't confirm that this was saved. Look at the session as it is now before you try again.
  **New:** Hub couldn't confirm that this was saved. Check the session before you try again.
- **Old:** Hub doesn't know whether finished work was merged, released or installed.
  **New:** Hub can't tell whether finished work was merged, released or installed.
- **Old:** . It may still be running.
  **New:** . The agent may still be running.
- **Old:** The version that was tested isn't the one that was finished
  **New:** The finished version isn't the one that was tested

## apps/web/SessionBoard.tsx

- **Old:** The session then ends … instead of …, which is … more. That leaves … instead of …. An issue with its own time limit keeps it.
  **New:** The session will end … instead of …, … later. That leaves … instead of …. Issues with their own time limit keep it.
- **Old:** . If you want to continue later, start a new one.
  **New:** . To continue later, start a new one.

## apps/web/Shortcuts.tsx

- **Old:** Add a program you trust, then open it from here. Hub asks you each time before it starts one.
  **New:** Add a program you trust, then open it from here. Hub will always ask before starting it.

## apps/web/StartSession.tsx

- **Old:** The session ends …, …. That's … from now. Pausing doesn't move the end.
  **New:** The session ends …, …, … from now. Pausing doesn't extend it.

## apps/web/TopicForms.tsx

- **Old:** Everyone in the topic is told. This doesn't approve anything or change any issue.
  **New:** Everyone in the topic will be told. Closing it doesn't approve anything or change any issue.
- **Old:** They can answer too. They don't see linked issues or anything else of this project.
  **New:** They can reply too, but they won't see linked issues or anything else in this project.

## apps/web/askedAI.ts

- **Old:** This request could go past your limit for today. You can raise it in Settings, under AI providers.
  **New:** This could take you past today's limit. You can raise the limit in Settings, under AI providers.
- **Old:** The answer from … was too long for one request and was cut off. Try again, or choose another model in Settings, under AI providers. You may still pay for this one.
  **New:** …'s answer was too long and got cut off. Try again, or choose another model in Settings, under AI providers. You may still be charged for this one.

## apps/web/discoveryWords.ts

- **Old:** This request could go past your limit for today. The next day starts at midnight UTC, or raise the limit in Settings under AI providers.
  **New:** This request could go over your limit for today. It resets at midnight UTC, or you can raise it in Settings under AI providers.
- **Old:** The answer was too long for one request and was cut off. Try again, or choose another model in Settings under AI providers. You may still pay for this one.
  **New:** The answer was too long for one request and was cut off. Try again, or choose another model in Settings under AI providers. You may still be charged for this one.

## apps/web/ideaTyping.ts

- **Old:** You haven't sent what you wrote about ….
  **New:** What you wrote about … hasn't been sent.
- **Old:** You changed what … would start with as ….
  **New:** The changes you made to turn … into … aren't saved.
- **Old:** … Hub keeps that only while it's open. … saved, with every message in ….
  **New:** … You'll lose that if you close Hub now. … saved, with all the messages already in ….

## apps/web/refusals.ts

- **Old:** Hub can't tell whether this was saved. Look at it before you try again.
  **New:** Hub can't tell whether this was saved. Check before you try again.

## packages/core/connect.ts

- **Old:** Add this to .codex/config.toml in the folder, and trust the folder in Codex. Keep that file out of Git, because its paths are this computer's.
  **New:** Add this to .codex/config.toml in the folder, and trust the folder in Codex. Keep that file out of Git, because its paths only work on this computer.

## packages/core/control.ts

- **Old:** Nothing was saved. This project wants to know first which files … changes. Edit … and fill in Affected files under More.
  **New:** Nothing was saved, because … doesn't say which files it will change. Edit … and fill in Affected files under More.
- **Old:** Nothing was saved, because … waits for your answer: …… Answer it, or take the issue off hold.
  **New:** Nothing was saved, because … is waiting for your answer: …… Answer it, or take the issue off hold.

## packages/core/githubKey.ts

- **Old:** Copy the address and open it in your browser. GitHub shows a form that is already filled in.
  **New:** Copy the address and open it in your browser. GitHub shows a form that's already filled in.
- **Old:** Check the permissions: pull requests, Actions and commit statuses, all set to read. Add nothing else.
  **New:** Check that pull requests, Actions and commit statuses are set to read, and don't add any other permissions.
- **Old:** A key can't cover a repository you were only invited to. It has to be yours, or belong to an organization you are in.
  **New:** A key doesn't work for a repository you were only invited to. The repository has to be yours or belong to an organization you're in.
- **Old:** The key ends after 90 days. Hub says so a week before, if GitHub gives it the date.
  **New:** The key expires after 90 days. Hub reminds you a week before, if GitHub gives it the date.
- **Old:** GitHub learns which pull requests and commits Hub asks about, your internet address, the time, and that the program is Project Hub.
  **New:** GitHub can see which pull requests and commits Hub asks for, your internet address, the time, and that the program is Project Hub.
- **Old:** This is asked once for this project and repository. Turning it off, unlinking the repository or linking another ends it and deletes what was read.
  **New:** You only have to allow this once for this project and repository. If you turn it off, unlink the repository or link another one, Hub stops and deletes what it read.
- **Old:** Hub asks GitHub for this repository once, with your saved key for …, and links it to …. Another repository linked to the project now is replaced, and Hub stops reading it.
  **New:** Hub asks GitHub for this repository once, with your saved key for …, and links it to …. If the project already has a linked repository, this one replaces it and Hub stops reading the old one.
- **Old:** Its name, main branch and numbers of stars and open issues are kept in the project's history, so they are also in backups, exports and what agents with full access can read.
  **New:** The project's history keeps its name, main branch and number of stars and open issues. That means they're also in backups and exports, and agents with full access can read them.
- **Old:** Hub reads pull requests and their checks from your private repositories under … with it, and sends it only to GitHub.
  **New:** Hub uses the key to read pull requests and their checks from your private repositories under …, and sends it only to GitHub.
- **Old:** Hub takes the key you copied, locks it away for your user account on this computer and then clears the clipboard. It never shows it again. Clipboard history or sync may still keep a copy.
  **New:** Hub encrypts the key you copied for your user account on this computer, then clears the clipboard. You won't be able to see the key in Hub again. Clipboard history or sync may still have a copy.
- **Old:** Hub can't tell whether a key can also change things on GitHub, so save only one that is set to read.
  **New:** Hub can't tell whether a key can also change things on GitHub, so only save one that's set to read.
- **Old:** Nothing is sent now. A key saved for this account before is replaced.
  **New:** Nothing is sent now. If you already saved a key for this account, this one replaces it.
- **Old:** The key still works until you delete it on GitHub too.
  **New:** The key itself still works until you delete it on GitHub.
- **Old:** Your GitHub key for … ends …. …
  **New:** Your GitHub key for … expires …. …
- **Old:** Your GitHub key for … has ended. …
  **New:** Your GitHub key for … has expired. …
- **Old:** GitHub refused your key for …. It may have ended or been deleted. …
  **New:** GitHub refused your key for …. It may have expired or been deleted. …
- **Old:** Hub no longer uses the key you removed. It couldn't delete its file yet, and keeps trying. If Hub closes before that works, the key is back next time. Remove it again then.
  **New:** Hub no longer uses the key you removed, but it hasn't been able to delete the key's file yet. It will keep trying. If Hub closes before that works, the key will be back next time, so remove it again then.
- **Old:** The project or its key changed meanwhile. Try again.
  **New:** The project or its key has changed. Try again.
- **Old:** There is no GitHub key on the clipboard. Copy the key and try again.
  **New:** There's no GitHub key on the clipboard. Copy the key and try again.
- **Old:** The key you copied is of an older kind that can change things on GitHub, so Hub didn't take it. It is still on the clipboard. Make a new one.
  **New:** The key you copied is an older type that can change things on GitHub, so Hub didn't save it. It's still on the clipboard. Make a new one.
- **Old:** This computer can't lock a key away safely, so Hub won't save one.
  **New:** This computer can't store a key securely, so Hub won't save one.
- **Old:** Hub couldn't save the key, which is still on the clipboard. Try again.
  **New:** Hub couldn't save the key. It's still on the clipboard, so try again.
- **Old:** GitHub didn't find this repository with your key. Check the name first. Then check on GitHub that the key covers it, that it can read pull requests, Actions and commit statuses, and that it has been approved.
  **New:** GitHub didn't find this repository with your key. Check the name first. Then make sure on GitHub that the key covers this repository, can read pull requests, Actions and commit statuses, and has been approved.

## packages/core/ideaPage.ts

- **Old:** Nothing was saved. Something is missing or too long. Research needs to say where it's from.
  **New:** Nothing was saved, because something is missing or too long. Research needs a source.

## packages/core/issuesBoard.ts

- **Old:** You reviewed … with this done, …
  **New:** You reviewed … after this was done, …
- **Old:** …. If you move …, nobody hears when that's over. Move … anyway?
  **New:** …. If you move …, nobody will be told when that's over. Move … anyway?

## packages/core/planPage.ts

- **Old:** You review less here now, so an agent may start without your answer.
  **New:** You no longer have to approve plans here, so an agent may start without your answer.
- **Old:** You review less here now, so an agent may start all the same.
  **New:** You no longer have to approve plans here, so an agent may start anyway.

## packages/core/planning.ts

- **Old:** In the project all of this is recorded as yours, so read it first.
  **New:** The project will show all of this as yours, so read it first.

## packages/core/projectFolder.ts

- **Old:** You removed … from Hub, and it has this folder. This adds a new project. …
  **New:** You removed … from Hub, but it's still linked to this folder. This adds a new project. …

## packages/core/projectRemoval.ts

- **Old:** … … working on …, and can no longer tell Hub about that.
  **New:** … … working on …, and won't be able to report back to Hub.
- **Old:** … … access to this project alone, and that ends.
  **New:** … … access to this project only, and that access ends.
- **Old:** You will no longer see its issues, requirements and messages, and neither will agents. …
  **New:** You and your agents will no longer see its issues, requirements and messages. …
- **Old:** Nothing is erased. You can restore it any time: open Projects, press the three dots and choose Removed projects.
  **New:** Nothing is deleted, and you can restore the project at any time: open Projects, press the three dots and choose Removed projects.
- **Old:** … is still in Hub, because an answer you gave there isn't saved. See to that first, then remove it again.
  **New:** … wasn't removed, because one of your answers there couldn't be saved. Take care of that first, then try again.

## packages/core/publishing.ts

- **Old:** With it Hub can put projects on … and see which ones are there. It can't open or change your links.
  **New:** The key lets Hub put projects on … and see which ones are there. It can't open or change your links.
- **Old:** Hub takes the key you copied, locks it away for your user account on this computer and then clears the clipboard. Clipboard history or sync may still keep a copy.
  **New:** Hub encrypts the key you copied for your user account on this computer, then clears the clipboard. Clipboard history or sync may still have a copy.
- **Old:** When you open Publishing in a project, Hub asks … how that project stands. A key saved before is replaced.
  **New:** When you open Publishing in a project, Hub asks … for that project's status. If you already saved a key, this one replaces it.
- **Old:** Hub deletes the key and can't publish from this computer any more. What is online stays online.
  **New:** Hub deletes the key and can no longer publish from this computer. Anything that's online stays online.
- **Old:** From now on Publish puts … there. Hidden files stay out. Nothing is uploaded yet.
  **New:** From now on, Publish uploads … to that address, except hidden files. Nothing is uploaded yet.
- **Old:** Your friends run these on their own computers, and Hub doesn't check them. Now in the folder: ….
  **New:** Your friends run these on their own computers, and Hub doesn't check them. The folder has these now: ….
- **Old:** … is at that address now, since …. The first time you publish, this replaces it. …
  **New:** … has been at that address since …, and it's replaced the first time you publish. …
- **Old:** Nobody can open it until you make a link for it on the site's admin page.
  **New:** Nobody can open it until you create a link for it on the site's admin page.
- **Old:** What is at … stays there until you remove it on the admin page.
  **New:** The version at … stays online until you remove it on the admin page.
- **Old:** If you let one agent approve all finished work in this project, it may publish this too.
  **New:** If you let one agent approve all finished work in this project, that agent can publish this too.
- **Old:** There is no publishing key on the clipboard. Copy it on the admin page and try again.
  **New:** There's no publishing key on the clipboard. Copy one from the admin page and try again.
- **Old:** This computer can't lock a key away safely, so Hub won't save one.
  **New:** Hub can't store a key securely on this computer, so it won't save one.
- **Old:** The key is saved, but Hub couldn't clear the clipboard. Copy something else, so the key isn't left there.
  **New:** The key is saved, but Hub couldn't clear the clipboard. Copy something else so the key doesn't stay on it.
- **Old:** The site doesn't take this key any more. Make a new one on the admin page.
  **New:** Your website no longer accepts this key. Make a new one on the admin page.
- **Old:** Hub can't reach the site. Check your connection and try again.
  **New:** Hub can't reach your website. Check your connection and try again.
- **Old:** The site couldn't do that. Try again in a few minutes.
  **New:** Something went wrong on your website. Try again in a few minutes.
- **Old:** Your website doesn't take these files. It may need an update first.
  **New:** Your website didn't accept these files. It may need an update first.
- **Old:** Something else was published there meanwhile. Look at it, then try again.
  **New:** Something else was published there in the meantime. Take a look at it, then try again.
- **Old:** Use small letters, numbers and single hyphens, such as my-boat. A few names, such as admin, are taken.
  **New:** Use lowercase letters, numbers and single hyphens, such as my-boat. A few names, such as admin, are reserved.
- **Old:** Another project in Hub has this address. Choose another one.
  **New:** Another project in Hub already uses this address. Choose a different one.
- **Old:** What you chose isn't there any more. Build the project again, or choose another place.
  **New:** The file or folder you chose is gone. Build the project again, or choose another one.
- **Old:** This folder has no index.html, and no installer such as .dmg or .exe directly in it. Choose the folder with the finished pages or the installers.
  **New:** There's no index.html or installer, such as a .dmg or .exe, directly in this folder. Choose the one with the finished pages or the installers.
- **Old:** A folder of installers can have … of them. Take the old ones out.
  **New:** You can publish up to … installers at a time. Take the old ones out of the folder.
- **Old:** There are other files beside the installers. Put the installers in a folder of their own.
  **New:** There are other files in the folder with the installers. Put the installers in a separate folder.
- **Old:** This folder has installers now and had pages when it was chosen, or the other way around. Choose it again if that's right.
  **New:** This folder used to have pages and now has installers, or the other way around. If that's right, choose it again.
- **Old:** Hub can't publish this one. Its name has a sign that isn't allowed, maybe a hidden one, or it leads somewhere else.
  **New:** Hub can't publish this. Its name has a character that isn't allowed, possibly an invisible one, or it's a link to somewhere else.
- **Old:** This looks like a key or a password, so Hub doesn't publish it. Take it out first.
  **New:** This looks like a key or a password, so Hub won't publish it. Take it out first.
- **Old:** There are more than … files in it, so this may be the wrong folder.
  **New:** This folder has more than … files in it, so it may be the wrong one.
- **Old:** That is too large. A file can have …, and a project ….
  **New:** That's too large. A file can be up to …, and a project up to ….
- **Old:** There is nothing in it.
  **New:** There's nothing to publish in this folder.
- **Old:** The files changed while Hub was reading them. Try again when they are finished.
  **New:** The files changed while Hub was reading them. Try again once they've stopped changing.
- **Old:** Hub is publishing something else. Try again when that is done.
  **New:** Hub is still publishing something else. Try again when that's done.
- **Old:** The upload was stopped. What was online is still there.
  **New:** The upload was stopped. What was online before is still online.
- **Old:** Your website didn't answer at the last step, so the new version may be online already. Publish again to be sure.
  **New:** Your website didn't respond at the last step, so the new version may already be online. Publish again to make sure.
- **Old:** This project isn't in Hub any more.
  **New:** This project is no longer in Hub.
- **Old:** Anyone with its link can open it.
  **New:** Anyone with the link can open it.

## packages/core/pulls.ts

- **Old:** GitHub refused your key. It may have ended or been deleted.
  **New:** GitHub refused your key. It may have expired or been deleted.
- **Old:** Your key can't read all of this repository. Check that it covers the repository, that it can read pull requests, Actions and commit statuses, and that it has been approved.
  **New:** Your key can't read all of this repository. Make sure that it covers the repository, can read pull requests, Actions and commit statuses, and has been approved.
- **Old:** This key is of an older kind that can change things on GitHub. Make a new one.
  **New:** This key is an older type that can change things on GitHub. Make a new one.
- **Old:** It's off now. Hub couldn't delete what it read yet, and keeps trying. If Hub closes before that works, turn it off again next time.
  **New:** Pull requests are off, but Hub hasn't been able to delete what it read yet. It will keep trying. If Hub closes before that works, turn them off again next time.

## packages/core/releaseNotes.ts

- **Old:** Your text may still have ….
  **New:** Your text may still mention ….

## packages/core/removedUses.ts

- **Old:** An agent was working on an issue with the priority … when you removed …. Hub waits up to half an hour for that agent, so replace the priority after that.
  **New:** An agent was working on an issue with the priority … when you removed …. Hub gives that agent up to half an hour, so wait until then to replace the priority.

## packages/core/report.ts

- **Old:** The category … isn't kept.
  **New:** The category … won't be kept.
- **Old:** This is what you had here before. Cancel clears it.
  **New:** This is your earlier draft. Cancel clears it.
- **Old:** This is what you had before, for …. Cancel clears it.
  **New:** This is your earlier draft, for …. Cancel clears it.
- **Old:** no project yet
  **New:** an idea without a project
- **Old:** Hub saved this before…. What you changed since isn't in it. If you press … now, that adds a second one.
  **New:** This was already saved…, without your latest changes. If you press … now, you'll add a second one.

## packages/core/requirementPage.ts

- **Old:** … …, which you removed here, … in … now. … removed in this form, so saving removes … there too.
  **New:** … …, which you removed here, … now in …. … removed in this form, so saving will remove … there too.

## packages/core/rulesPage.ts

- **Old:** … What it suggests would count in every project.
  **New:** … This suggestion would apply to every project.
- **Old:** … since, so it stays as it is. You can go back to an earlier version of it under How agents work.
  **New:** … since then, so nothing was undone. You can restore an earlier version under How agents work.
- **Old:** This has changed in the meantime, so nothing is saved yet. Read what it says now.
  **New:** This has changed since you opened it, so nothing is saved yet. Read the latest version first.
- **Old:** Agents can have 50 documents at most. Archive one first, and then try again.
  **New:** You can have up to 50 documents for agents. Archive one, then try again.
- **Old:** This is too long or something is missing, so Hub can't save it as it is.
  **New:** Hub can't save this, because it's too long or something is missing.
- **Old:** A restored backup has other messages for a coordinator, a worker or a reviewer than you had chosen on this computer. Until you've confirmed them, you get Hub's default text there.
  **New:** A backup was restored, and some of your messages for agents aren't the ones you'd chosen on this computer. Until you confirm them, you'll get Hub's default text instead.
- **Old:** agents get none of your rules, and they ask before every change
  **New:** agents get none of your rules and are told to ask before every change
- **Old:** agents don't get …, and they ask before every change there
  **New:** agents don't get … and are told to ask before every change there
- **Old:** …, probably because a backup was restored. Until you've confirmed what's here, ….
  **New:** …, probably because a backup was restored. Until you confirm this, ….
- **Old:** What's in Hub now isn't what you last approved on this computer
  **New:** Some rules or documents in Hub aren't the ones you last approved on this computer
- **Old:** Your yes means that you know. Agents then go by what's here.
  **New:** If you continue, agents get only what's still in Hub.
- **Old:** Open … and read … first. Your yes counts for …, word for word as … now….
  **New:** Open … and read … first. You're confirming …, word for word as … now….
- **Old:** Agents get none of your rules until you've confirmed what is here since a backup was restored.
  **New:** A backup was restored, so agents get none of your rules until you confirm them.
- **Old:** Some of your rules aren't confirmed yet since a backup was restored. A yes here would count for them too, so confirm those first.
  **New:** You haven't confirmed all of your rules since a backup was restored. A yes here would confirm those too, so go through them first.

## packages/core/sessionBoard.ts

- **Old:** … is still working on this, but the time for it ended …
  **New:** … is still working on this, but the time for it ran out …

## packages/core/sessionStart.ts

- **Old:** You approve everything in … now. Until this session ends, … …, and agents start without asking you.
  **New:** You currently approve everything in …. Until this session ends, … …, and agents start without asking you.

## packages/core/settle.ts

- **Old:** Hub can't read the messages of …, so it can't tell whether someone asked you something about … first.
  **New:** Hub can't read the messages in …, so there may be a question about … that you haven't seen.
- **Old:** Hub couldn't check whether an agent asked you something about …, so nothing… was changed.
  **New:** Hub couldn't check whether an agent has a question about …, so nothing… was changed.
- **Old:** … asked you something about …, so nothing was changed. Answer that first.
  **New:** … has a question for you about …, so nothing was changed. Answer it first.

## packages/core/triagePage.ts

- **Old:** Once … is planned, it and … block each other.
  **New:** Once … is planned, it and … will block each other.
- **Old:** … was for …, and … isn't linked to ….
  **New:** … was linked to …, but … isn't linked to ….

## packages/core/workSession.ts

- **Old:** That change doesn't fit this work session as it is now. The end also has to be later than now, and at most seven days away.
  **New:** This work session can't be changed like that right now. Its end also has to be in the future, at most seven days away.
- **Old:** This project has a work session already. Finish it before you start another one.
  **New:** This project already has a work session. Finish it before you start another one.
- **Old:** The end of this session has changed since you read it. Look at the new time before you extend it.
  **New:** This session's end time has changed since you looked. Check the new time before you extend it.

## Three more, put together from several pieces

- **Old:** This window hasn't heard from Hub since …, so what you see may be old. The time left is right.
  **New:** This window hasn't been updated since …, so it may be out of date. The time left is still correct.
- **Old:** Agents that work in … can then read all of this, every message included. … It can't be taken out again.
  **New:** Agents working in … will be able to read all of this, including every message. … You can't take it back out.
- **Old:** … is out of Hub. Its files are still there.
  **New:** You removed … from Hub. Its files weren't touched.
