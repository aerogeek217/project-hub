import { BadgeCheck, Bot, DatabaseBackup, Globe, RefreshCw, Sparkles, Tags, X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Group,
  keys,
  type Preferences,
  preferences,
} from "../../packages/contracts/preferences";
import type { RemovedUses } from "../../packages/contracts/projects";
import type { ReviewSetting } from "../../packages/contracts/work";
import { saveDefault } from "../../packages/core/levelPage";
import { sameSetting } from "../../packages/core/levels";
import { newClash } from "../../packages/core/listNames";
import { stillUsed } from "../../packages/core/removedUses";
import { closedSaid } from "../../packages/core/syncing";
import { askProjects, demo, load, publishingReady, wholeProjects } from "./catalog";
import { LevelSettings, unsavedLevels } from "./Levels";
import { Providers } from "./Providers";
import { PublishingSettings } from "./Publishing";
import { ServerSettings } from "./ServerSettings";
import { Config, settings } from "./Settings";
import { AgentSettings } from "./SettingsAgents";
import { BackupSettings } from "./SettingsBackup";
import { ListSettings } from "./SettingsLists";
import { SureDialog } from "./SureDialog";
import { holdsUnsaved, showDialog } from "./showDialog";
import type { Server } from "./useServer";
import "./settings.css";

/** What removed projects still use, which only Hub knows (B145). An older desktop has none of it. */
async function removedUses(): Promise<RemovedUses[]> {
  const reply = wholeProjects()
    ? await askProjects({ type: "uses" }).catch(() => undefined)
    : undefined;
  return reply?.type === "uses" ? reply.projects : [];
}
/** Whether both hold the same definitions, whichever write they are from. */
const alike = (a: Preferences, b: Preferences) =>
  JSON.stringify({ ...a, revision: 1 }) === JSON.stringify({ ...b, revision: 1 });

const sections = {
  approvals: { name: "Approvals", icon: BadgeCheck },
  agents: { name: "Agents", icon: Bot },
  lists: { name: "Statuses and labels", icon: Tags },
  publishing: { name: "Publishing", icon: Globe },
  ai: { name: "AI providers", icon: Sparkles },
  sync: { name: "Sync", icon: RefreshCw },
  backup: { name: "Backup", icon: DatabaseBackup },
};
export type Section = keyof typeof sections;
const order = Object.keys(sections) as Section[];

/**
 * Settings, one section at a time beside a menu of all of them (PH-97). A section that was opened
 * stays as it is while another one shows, so nothing that was typed or chosen there is lost.
 * Approvals and the lists are saved together with the button. The others count at once, or have a
 * button of their own.
 */
export function SettingsDialog({
  projects,
  close,
  saved,
  first,
  server,
  access,
  open,
}: {
  projects: Project[];
  close: () => void;
  saved: (p: Preferences, projects: Project[]) => void;
  /** The section to begin with. */
  first: Section;
  server: Server;
  /** How many agents have access, or undefined where Hub can't connect any. */
  access: number | undefined;
  /** A page that takes the place of Settings (B58). */
  open: (page: "access" | "sessions") => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => showDialog(ref.current), []);
  const id = useId();
  const config = useContext(Config);
  // As they were when Settings opened, which the changes made here start from.
  const [original] = useState(config);
  const [p, set] = useState(original);
  // How much the owner checks by default (B63): what they chose from, and what they chose.
  const [had, setHad] = useState(original.review);
  const [chosen, setChosen] = useState<ReviewSetting>();
  const standard = had ?? { level: "checkpoints" as const };
  const unsaved = chosen !== undefined && !sameSetting(chosen, standard);
  /** Where the owner was going when something else here isn't saved, which Hub asks about first. */
  const [asks, ask] = useState<{ go: () => void }>();
  const listed = !alike(p, original);
  const menu = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const [section, show] = useState(first);
  const [seen, see] = useState<readonly Section[]>([first]);
  const [tab, choose] = useState<Group>(keys[0] ?? "statuses");
  const [message, say] = useState("");
  const [busy, wait] = useState(false);
  const [away, setAway] = useState<RemovedUses[]>([]);
  useEffect(() => void removedUses().then(setAway), []);
  const links = !demo && !!window.portfolio?.links;
  const there: Record<Section, boolean> = {
    approvals: true,
    agents: access !== undefined || links,
    lists: true,
    publishing: publishingReady(),
    ai: !demo,
    sync: !!server.state,
    backup: !demo,
  };
  function go(to: Section) {
    show(to);
    see((old) => (old.includes(to) ? old : [...old, to]));
    if (to !== section) say("");
  }
  /** The first section with something typed that isn't saved. */
  const typedIn = () =>
    order.find((one) =>
      holdsUnsaved(ref.current?.querySelector<HTMLElement>(`[data-section=${one}]`) ?? null),
    );
  /** The same, or the lists when something in them was changed. The choice in Approvals isn't in it. */
  const unsavedIn = () => (listed ? "lists" : typedIn());
  /** Goes elsewhere, but not past what the owner chose or typed and hasn't saved (B63, B168). */
  function leave(then: () => void) {
    if (busy) return;
    const at = unsavedIn();
    if (at) {
      // The question is about what they see behind it.
      go(at);
      return ask({ go: then });
    }
    if (!unsaved) return then();
    go("approvals");
    say(unsavedLevels);
    // What was pressed may be gone with the section it was in.
    menu.current?.querySelector<HTMLElement>("[data-to=approvals]")?.focus();
  }
  /** `sure`: what was typed in another section may go. */
  async function save(sure = false) {
    const typed = sure ? undefined : typedIn();
    if (typed === "lists")
      return say("You typed a new name but haven't added it yet. Press Add, or close the field.");
    if (typed) {
      go(typed);
      return ask({ go: () => void save(true) });
    }
    // As it was, or as another window has set the default since: nothing is left to save.
    if (!unsaved && p === original) return close();
    wait(true);
    say("");
    let sent: Preferences | undefined;
    try {
      if (unsaved && p === original) {
        const desk = { read: settings, write: settings };
        const done = await saveDefault(desk, had, chosen.level, chosen.coordinator ?? null);
        const { stored } = done;
        // What the page shows is what is stored, also when another window changed it.
        if (stored) saved(stored, await load().catch(() => projects));
        if (done.ok) return close();
        if (stored) setHad(stored.review);
        return say(done.text);
      }
      const taken = newClash(original, p);
      if (taken) return say(taken);
      sent = preferences.parse(unsaved ? { ...p, review: chosen } : p);
      const updated = await settings(sent);
      saved(updated, await load());
      close();
    } catch (error) {
      const now = await settings().catch(() => undefined);
      if (now && now.revision !== original.revision) {
        saved(now, await load().catch(() => projects));
        // They were saved, and only the answer was lost.
        if (sent && alike(now, sent)) return close();
        // Another window was first, so trying these again would only be refused again.
        return say(
          "Your settings were changed in another window, so the changes you made here weren't saved. Press Cancel, then open Settings again to see the current ones.",
        );
      }
      // A project they removed can be why, and no page shows them that one.
      const why = sent && stillUsed(original, sent, await removedUses());
      if (why) return say(`Your settings weren't saved. ${why}`);
      // A project that syncs has to have them first, and its server is out of reach, say (B106).
      const closed = closedSaid(error);
      if (closed)
        return say(
          `Your settings weren't saved, because they would also change a project that syncs. ${closed}`,
        );
      say(
        "Your settings weren't saved. Make sure every name is filled in and used only once. You also can't replace a priority while an agent is working on an issue that has it.",
      );
    } finally {
      wait(false);
    }
  }
  const shows: Record<Section, () => ReactNode> = {
    approvals: () => (
      <LevelSettings
        projects={projects}
        had={had}
        review={chosen ?? standard}
        choose={(next) => {
          setChosen(next);
          say("");
        }}
      />
    ),
    agents: () => (
      <AgentSettings access={access} links={links} open={(page) => leave(() => open(page))} />
    ),
    lists: () => <ListSettings {...{ original, p, set, projects, away, tab, choose, say }} />,
    publishing: () => <PublishingSettings />,
    ai: () => <Providers />,
    sync: () => <ServerSettings server={server} openAccess={() => leave(() => open("access"))} />,
    backup: () => <BackupSettings />,
  };
  const waiting: Partial<Record<Section, boolean>> = { approvals: unsaved, lists: listed };
  return (
    <dialog
      className="work studio settings"
      ref={ref}
      aria-label="Settings"
      onClose={(e) => e.target === e.currentTarget && close()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget || (!unsaved && !busy && !unsavedIn())) return;
        e.preventDefault();
        leave(close);
      }}
      onKeyDown={(e) => {
        // Before the browser hears it: pressed twice, it would close a dialog that asks to stay.
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || asks) return;
        if (!unsaved && !busy && !unsavedIn()) return;
        e.preventDefault();
        leave(close);
      }}
    >
      <div className="settings-side">
        <h2>Settings</h2>
        <nav ref={menu} aria-label="Sections of Settings">
          {order
            .filter((one) => there[one])
            .map((one) => {
              const { name, icon: Icon } = sections[one];
              return (
                <button
                  type="button"
                  key={one}
                  data-to={one}
                  aria-current={section === one ? "true" : undefined}
                  aria-label={waiting[one] ? `${name}, not saved` : undefined}
                  disabled={busy}
                  onClick={() => {
                    go(one);
                    // In a small window all of it scrolls, and the section is below the menu.
                    const all = ref.current;
                    if (all && getComputedStyle(all).display === "block")
                      requestAnimationFrame(() => pane.current?.scrollIntoView());
                  }}
                >
                  <Icon size={17} aria-hidden />
                  <b>{name}</b>
                  {waiting[one] && <i title="Not saved" />}
                </button>
              );
            })}
        </nav>
      </div>
      <div className="settings-pane" ref={pane}>
        <div className="settings-head">
          <h3 id={id}>{sections[section].name}</h3>
          <button
            type="button"
            className="soft"
            aria-label="Close settings"
            onClick={() => leave(close)}
          >
            <X size={18} />
          </button>
        </div>
        {/* Closed while a save is out: what is chosen or typed then would go with the dialog. */}
        {seen.map((one) => (
          <div
            key={one}
            className="settings-body"
            data-section={one}
            hidden={section !== one}
            inert={busy}
          >
            {shows[one]()}
          </div>
        ))}
        {(section === "approvals" || section === "lists") && (
          <footer>
            {message && <span role="alert">{message}</span>}
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button type="button" disabled={busy} className="primary" onClick={() => void save()}>
              Save settings
            </button>
          </footer>
        )}
      </div>
      {asks && (
        <SureDialog
          text="Discard unsaved changes?"
          yes="Discard changes"
          no="Keep editing"
          answer={(sure) => {
            ask(undefined);
            if (sure) asks.go();
          }}
        />
      )}
    </dialog>
  );
}
