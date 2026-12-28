import type { DiscussionsWaiting } from "../../packages/contracts/discussions";
import type { HarnessSession } from "../../packages/contracts/harness";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import { defaults } from "../../packages/contracts/preferences";
import { withLabels } from "../../packages/core/preferences";
import { AgentsPage } from "./AgentsPage";
import { AnswerBar } from "./AnswerBar";
import { Answers, useAnswers } from "./Answers";
import { type Becoming, BecomingOf, useBecoming } from "./Becoming";
import { useChatLinks } from "./ChatLinks";
import { type AgentView, agentViews, ClientAccess, useActivity } from "./ClientAccess";
import { CloudLine, SyncNote } from "./CloudWork";
import { DiscoveryView } from "./Discovery";
import { showWidths } from "./Divider";
import { docsBridge, searchDocs } from "./Docs";
import { checksFold, talkFold } from "./Fold";
import { Harness, useHarnessSource, useHoldsByProject } from "./Harness";
import { InboxPage } from "./InboxPage";
import { type IssueMoves, MovesOf, useIssueMoves } from "./IssueMoves";
import { IssuePanel, Main } from "./IssuePanel";
import { Issues } from "./Issues";
import { type IssuesView, issueViews } from "./IssuesHead";
import { useAskedOf, useDiscussionsWaiting, useInbox, useNowData, useOwnerRows } from "./inboxData";
import { useKeys } from "./KeyText";
import { useKeepUp } from "./keepUp";
import { useKeptIdeas } from "./keptIdeas";
import { LooseIdea } from "./LooseIdea";
import { MayBeOld } from "./MayBeOld";
import { Menu, type MenuNote } from "./Menu";
import { Messages } from "./Messages";
import { MoveDialog } from "./Moves";
import { NewComputers } from "./NewComputers";
import { PictureHost } from "./Pictures";
import { ProjectDetails, unfoldSessions } from "./ProjectDetails";
import { Projects, useProjectsPage } from "./Projects";
import { ProjectTop } from "./ProjectTop";
import { GitHubPlace, type OpenGitHub } from "./Pulls";
import { setPaused } from "./pause";
import { ReportDialog } from "./Report";
import { formPlace, useSendAny } from "./Requirements";
import { pageName, RulesPage, runningRow } from "./RulesPage";
import { hasRules, useRules } from "./rulesData";
import { Changes } from "./SessionBoard";
import { Config, Settings, settings } from "./Settings";
import {
  type Beside,
  type Crumb,
  Crumbs,
  epicPage,
  type MenuPage,
  onlyOn,
  type Page,
  Palette,
  type PaletteCommand,
  type ProjectView,
  projectOf,
  useNavigation,
} from "./Shell";
import { SureDialog } from "./SureDialog";
import { SyncLine } from "./SyncSwitch";
import { keepsSync } from "./syncing";
import { type IssueKind, LeftOutLine, TopBar } from "./TopBar";
import { useChoice } from "./useChoice";
import { useCrew } from "./useCrew";
import { useIssues } from "./useIssues";
import { useMoments, useNow } from "./useNow";
import { lineOf } from "./useSaving";
import { InCloud, useServer } from "./useServer";
import { useTopics } from "./useTopics";
import { Checked, Connected, InMessages, Leads } from "./Waiting";
import { Watch } from "./Watches";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./work.css";
import "./planning.css";
import "./import.css";
import "./focus.css";
import "./shell.css";
import "./frame.css";
import "./panel.css";
import "./picture.css";
import "./inbox.css";
import "./project.css";
import "./pictures.css";
import "./publishing.css";
import "./pulls.css";
import "./commits.css";
import "./docs.css";
import "./requirements.css";
import "./levels.css";
import "./release.css";
import "./report.css";
import "./inboxPage.css";
import "./sheet.css";
import "./answers.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { agentsByProject, agentsView, menuWords } from "../../packages/core/agentsPage";
import { freshest, type TalkAt } from "../../packages/core/answers";
import type { Becomes } from "../../packages/core/becomes";
import { rowOf } from "../../packages/core/checks";
import { chosenOnly, type LeftOut, leftOutWords, nothingMore } from "../../packages/core/choice";
import { whoHasIt } from "../../packages/core/coordinatorPage";
import { hasPage } from "../../packages/core/epicPage";
import { longest, PlanIds, putWords, sendPlan } from "../../packages/core/ideaPage";
import { askRow } from "../../packages/core/issuesBoard";
import { agentsWrote } from "../../packages/core/issueTalk";
import { knownKeys } from "../../packages/core/keyText";
import { namesOf } from "../../packages/core/names";
import { amount } from "../../packages/core/now";
import { ideaAt, nextIdea } from "../../packages/core/oldIdeas";
import type { IdeaCard } from "../../packages/core/picture";
import {
  answerFirst,
  backWords,
  leavesBehind,
  notBack,
  notRemoved,
  removedWords,
} from "../../packages/core/projectRemoval";
import {
  type ReportKind,
  type SavedReport,
  savedAs,
  savedFree,
  saveLabel,
  undoFree,
  undoReport,
} from "../../packages/core/report";
import { firstSaved, workflowRow } from "../../packages/core/savedWorkflows";
import { newsIn, type TalkAsk } from "../../packages/core/topics";
import type { There } from "../../packages/core/trail";
import { decides } from "../../packages/core/triage";
import { nameOf, triageId } from "../../packages/core/triagePage";
import { takeWork } from "../../packages/core/undoDesk";
import { workspace } from "../../packages/core/work";
import {
  askProjects,
  demo,
  differingProjects,
  load,
  loadPlanning,
  storePlan,
  unreadProjects,
  wholeProjects,
} from "./catalog";
import { Editor } from "./Editor";
import { EpicPage } from "./EpicPage";
import { type EpicsDesk, EpicsOf, useEpics } from "./Epics";
import { type PutBack, RemovedProjects, RemoveProject, useRemoved } from "./RemovedProjects";

/** Catalog definitions, harness sessions, the owner's answers and the way to GitHub's settings. */
function Providers({
  prefs,
  harness,
  answers,
  becoming,
  epics,
  moves,
  github,
  coordinator,
  there,
  leads,
  waiting,
  cloud,
  children,
}: {
  prefs: ReturnType<typeof withLabels>;
  harness: ReturnType<typeof useHarnessSource>;
  answers: ReturnType<typeof useAnswers>;
  becoming: Becoming;
  epics: EpicsDesk;
  moves: IssueMoves;
  github: OpenGitHub;
  coordinator: boolean | undefined;
  there: There | undefined;
  leads: readonly string[] | undefined;
  waiting: DiscussionsWaiting;
  cloud: boolean;
  children: React.ReactNode;
}) {
  return (
    <Config.Provider value={prefs}>
      <Harness.Provider value={harness}>
        <Answers.Provider value={answers}>
          <GitHubPlace.Provider value={github}>
            <Checked.Provider value={coordinator}>
              <Connected.Provider value={there}>
                <Leads.Provider value={leads}>
                  <InMessages.Provider value={waiting}>
                    <PictureHost>
                      <BecomingOf value={becoming}>
                        <EpicsOf value={epics}>
                          <MovesOf value={moves}>
                            <InCloud.Provider value={cloud}>{children}</InCloud.Provider>
                          </MovesOf>
                        </EpicsOf>
                      </BecomingOf>
                    </PictureHost>
                  </InMessages.Provider>
                </Leads.Provider>
              </Connected.Provider>
            </Checked.Provider>
          </GitHubPlace.Provider>
        </Answers.Provider>
      </Harness.Provider>
    </Config.Provider>
  );
}

/** What else finds a view of Issues. */
const alsoCalled = {
  picture: "big picture ideas roadmap goals plan now next later",
  board: "status to do doing review done",
  backlog: "up next order priority",
};
function App() {
  const [projects, setProjects] = useState<Project[]>();
  /** The catalog as this window last saw it, there at once for an answer being sent (B60). */
  const latest = useRef<Project[]>([]);
  useLayoutEffect(() => {
    latest.current = projects ?? [];
  }, [projects]);
  /**
   * Show what a read of the catalog gave, except where this window has a newer
   * copy. Every page hands its projects over here or to `put`: a read or a reply
   * that comes late must not bring back what the owner has answered since (B60).
   */
  const adopt = useCallback((read: Project[]) => {
    latest.current = freshest(read, latest.current);
    setProjects((old) => freshest(read, old));
  }, []);
  /** The same for projects a write left. */
  const put = useCallback((...saved: Project[]) => {
    const byId = new Map(saved.map((p) => [p.id, p]));
    const rows = (had: Project[]) =>
      freshest(
        had.map((p) => byId.get(p.id) ?? p),
        had,
      );
    latest.current = rows(latest.current);
    setProjects((old) => old && rows(old));
  }, []);
  const [config, setConfig] = useState(defaults);
  const prefs = useMemo(() => withLabels(config, projects ?? []), [config, projects]);
  const nav = useNavigation();
  const { page } = nav;
  // Each opening is a fresh palette, so a late close event from the last one cannot close it.
  const [palette, setPalette] = useState(0);
  const openings = useRef(0);
  const showPalette = useCallback(
    (open: boolean) => setPalette((current) => (open ? current || ++openings.current : 0)),
    [],
  );
  // Open, and perhaps with a section to begin with.
  const [preferences, showSettings] = useState<boolean | "sync">(false);
  const server = useServer();
  const [entries, setEntries] = useState<PlanningEntry[]>();
  /** Shows what a read or a write of the journal gave, and never one that is older (B65). */
  const showEntries = useCallback(
    (read: PlanningEntry[]) => setEntries((had) => longest(read, had)),
    [],
  );
  /** The window with workflows, and the one to open first. */
  const [discovering, showDiscovery] = useState<boolean | string>(false);
  /** The projects the owner took out of Hub, and whether their list is open (B145). */
  const removed = useRemoved(projects);
  const [removing, showRemoved] = useState(false);
  const { choice, choose, only, without, showAll } = useChoice(projects);
  /** The project whose page is open, or whose Details led here, whatever is chosen (B134). */
  const about = projects?.find((p) => p.id === projectOf(page));
  const alone = useMemo(() => about && new Set([about.id]), [about?.id]);
  /** The projects a page shows, and from one that is about a single project the way to them all. */
  const shows = alone ?? choice;
  const showEvery = () => {
    showAll();
    if (about) nav.replace({ kind: page.kind } as Page);
  };
  const [suggestMove, suggest] = useState<Project>();
  const [editing, setEditing] = useState<false | "new" | "current">(false);
  /** The form for a bug or an idea, and the project it is for (B64). */
  const [reporting, report] = useState<{ project?: string | undefined; kind: ReportKind }>();
  /** What the owner wants to make before they have said in which project. */
  const [asking, ask] = useState<"bug" | "task">();
  const sendsFor = useSendAny(projects ?? [], put);
  /**
   * Show agent work, one switch for the whole app (B59): off at every launch,
   * kept while the app is open, and passed to every page that lists work.
   */
  const [agentWork, showAgentWork] = useState(false);
  /** Create project… from an unlinked harness session: its name, then a manual link. */
  const [fromSession, setFromSession] = useState<HarnessSession>();
  const activity = useActivity();
  const rules = useRules(activity.state.rules);
  const harness = useHarnessSource(projects);
  const inbox = useInbox();
  const ownerRows = useOwnerRows(projects);
  /** One clock for the menu and the pages, so their counts agree. */
  const tick = useNow();
  useMoments(projects, tick);
  const bridge = !demo && !!window.portfolio?.access;
  const settingsButton = useRef<HTMLButtonElement>(null);
  const current =
    page.kind === "project" ? projects?.find((item) => item.id === page.id) : undefined;
  const changes = activity.state.changes;
  const keep = useKeepUp(
    async (heard) => {
      const before = new Set(latest.current.map((p) => p.id));
      const [rows, records, stored] = await Promise.all([load(heard), loadPlanning(), settings()]);
      return () => {
        // One the owner made while this was read is none that is gone.
        const made = latest.current.filter(
          (p) => !before.has(p.id) && !rows.some((row) => row.id === p.id),
        );
        setConfig((had) => (JSON.stringify(had) === JSON.stringify(stored) ? had : stored));
        adopt([...rows, ...made]);
        showEntries(records);
      };
    },
    { ...activity, saved: activity.state.saved ?? changes },
    unreadProjects,
    differingProjects,
  );
  const input = useRef<HTMLInputElement>(null);
  // The ranking the backlog uses, from the order of the priorities in Settings.
  const rank = useMemo(() => {
    const order = prefs.priorities.map((r) => r.id);
    return (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  }, [prefs.priorities]);
  const holds = useHoldsByProject(harness);
  // What needs the owner and who does what, once for the menu and the pages.
  const ideasKept = useKeptIdeas(entries);
  const [discussions, askAgain] = useDiscussionsWaiting(projects, activity.state);
  const nowData = useNowData({
    projects,
    inbox,
    owner: ownerRows,
    now: tick,
    harness,
    holds,
    discussions,
    standard: prefs.review,
    coordinator: activity.coordinator,
    there: activity.there,
    entries,
    kept: ideasKept.kept,
    rules: rules.state,
  });
  const crew = useCrew(projects, activity.state, inbox.pending, tick);
  const everyone = useMemo(
    () => agentsView(crew, nowData.sessions ?? [], new Set()).all,
    [crew, nowData.sessions],
  );
  const agentsAt = useMemo(() => agentsByProject(everyone), [everyone]);
  const topics = useTopics(projects, discussions, activity, page.kind === "messages");
  useAskedOf(topics.rows, askAgain);
  const issuesOf = useIssues();
  const issues = issuesOf(about?.id);
  const cards = useProjectsPage();
  // What the pages of an agent show of the chosen projects, and what that leaves out.
  const chosen = useMemo(
    () => (projects ?? []).filter((p) => !choice.size || choice.has(p.id)),
    [projects, choice],
  );
  const seen = chosenOnly(
    harness.state?.sessions ?? [],
    choice,
    (s) => harness.links.get(s.id)?.projectId,
  );
  /** The Details of a project, or a page that belongs to them (B134). */
  const openDetails = useCallback(
    (p: Project, view?: ProjectView) => nav.go({ kind: "project", id: p.id, view }),
    [nav.go],
  );
  /** An issue opens in the panel, beside whatever page is open (B127), and an epic as a page (B152). */
  const openItem = useCallback(
    (p: Project, item: string, work?: Beside["work"]) => {
      const now = latest.current.find(({ id }) => id === p.id) ?? p;
      if (hasPage(workspace(now).items.get(item))) nav.go(epicPage(p.id, item, nav.page));
      else nav.show({ project: p.id, item, ...(work ? { work } : {}) });
    },
    [nav.go],
  );
  /** A topic in Messages, whatever is chosen there, at one message of it when that is named. */
  function openInMessages(id: string, message?: string) {
    nav.go({ kind: "messages", id, ...(message ? { message } : {}) });
  }
  /** What is written on an issue: in its panel, or on the page of an epic (B150). */
  function openTalk(p: Project, on: string, talk: TalkAt) {
    const now = latest.current.find(({ id }) => id === p.id) ?? p;
    if (!hasPage(workspace(now).items.get(on))) return nav.show({ project: p.id, item: on, talk });
    const { page } = nav;
    if (page.kind === "epic" && page.id === on) nav.replace({ ...page, talk, again: Date.now() });
    else nav.go(epicPage(p.id, on, page, talk));
  }
  /** A topic where it is: on its issue, or in Messages. */
  function openTopic(_project: string, id: string, message?: string) {
    const { on, project } = topics.rows.find((row) => row.id === id) ?? {};
    if (!on || !project) return openInMessages(id, message);
    openTalk(project, on.spot.item.id, { topic: id, ...(message ? { message } : {}) });
  }
  const keysOf = useKeys(projects, openItem);
  // The palette opens a doc or a note on the project's Docs page, as one Back step (B66).
  const openDoc = useCallback(
    (p: Project, doc: string) => nav.go({ kind: "project", id: p.id, view: "docs", doc }),
    [nav.go],
  );
  const openNote = useCallback(
    (p: Project, note: string) => nav.go({ kind: "project", id: p.id, view: "docs", note }),
    [nav.go],
  );
  // A requirement opens in the Details of its project (B62), or its form does.
  const openRequirement = useCallback(
    (p: Project, requirement: string, write?: { change?: true }) =>
      nav.go({ kind: "project", id: p.id, requirement, ...(write ? { write } : {}) }),
    [nav.go],
  );
  // What a check's pull requests still need is set up in the project's Details (B67).
  const openGitHub = useCallback<OpenGitHub>(
    (id, github) => nav.go({ kind: "project", id, github }),
    [nav.go],
  );
  const openMenu = (to: MenuPage) => nav.open(to);
  /** What is set up for agents: a page with the way back to where it was opened. */
  const openAgentView = (view: AgentView) => nav.go({ kind: "agents", view });
  /** The owner's rules for agents (B156), with one of them open. */
  const openRules = (id?: string) => nav.go({ kind: "agents", view: "rules", id });
  /** An idea that belongs to no project, in the panel as an issue (B132). */
  const openIdea = (idea: string, work?: Beside["work"]) =>
    nav.show({ project: "", idea, ...(work ? { work } : {}) });
  /** Goes through these ideas, one after the other, each at "Work on this?" (B153). */
  function lookAt([first, ...rest]: readonly IdeaCard[]) {
    if (!first) return;
    const work = { rest: rest.map(ideaAt) };
    if (first.project) openItem(first.project, first.of, work);
    else openIdea(first.of, work);
  }
  /** The page of a project: its epics, or the list of its open issues (B134). */
  const openIssues = ({ id }: Pick<Project, "id">, view: IssuesView, counted = false) => {
    const own = issuesOf(id);
    own.lead(view, counted ? id : undefined);
    nav.go({ kind: "issues", of: id }, null, undefined, own.back);
  };
  const openProject = (p: Pick<Project, "id">) => openIssues(p, "picture");
  /** The epics that one is among, as the owner left them. */
  const openEpics = (of: string | undefined) => {
    issuesOf(of).show("picture");
    const before = nav.previous();
    if (before?.kind === "issues" && before.of === of) nav.back();
    else if (of) nav.go({ kind: "issues", of });
    else nav.open("issues");
  };
  /** What a card counts, with its project chosen alone. Back brings back what was there before. */
  const openCount = (p: Project, to: "inbox" | "agents" | "issues") => {
    const chosenBefore = only(p.id);
    const every = issuesOf();
    if (to === "issues") every.lead("list", p.id);
    nav.go({ kind: to }, null, undefined, () => {
      chosenBefore();
      if (to === "issues") every.back();
    });
  };
  /** The Inbox on one row, whatever kind it is and whatever is chosen. */
  const openInbox = (id: string) => {
    if (page.kind === "inbox") nav.replace({ kind: "inbox", id, again: Date.now() });
    else nav.go({ kind: "inbox", id });
  };
  const openRequest = (p: Project, request: string) => openInbox(rowOf(p, request));
  /**
   * The check, the question or the plan it waits with: in the Inbox, or in its panel if it isn't
   * there. A question in the messages is on the issue, with the box to answer it (B150).
   */
  function openAsk(p: Project, id: string, talk?: TalkAsk) {
    if (talk) return openTalk(p, talk.item, { topic: talk.topic, reply: true });
    const item = workspace(p).items.get(id);
    const row = item && askRow(p, item);
    const need = nowData.needs.find((one) => one.projectId === p.id && one.itemId === id);
    if (row) return openInbox(row);
    if (need) return openInbox(need.id);
    // The top of an issue says what it waits for. An epic has that in a part of its page (B181).
    const fold = item?.heldFor ? talkFold : hasPage(item) ? checksFold : undefined;
    nav.show({ project: p.id, item: id, fold });
  }
  /** The project an idea became, which this window doesn't have yet. */
  async function openMade(id: string) {
    const rows = await load();
    const p = rows.find((item) => item.id === id);
    if (!p) throw Error();
    adopt(rows);
    cards.made(p, choice);
    openProject(p);
  }
  // The owner's answers, with five seconds to undo each, on every page (B60).
  const answers = useAnswers({
    names: () => namesOf(prefs),
    project: (id) => latest.current.find((p) => p.id === id),
    reload: async () => adopt(await load()),
    saved: put,
    open: (projectId, target) => {
      if ("idea" in target) return openIdea(target.idea);
      const p = latest.current.find((item) => item.id === projectId);
      if (!p) return;
      if ("doc" in target) openNote(p, target.doc);
      else if ("item" in target) {
        // The bar also names a form whose save failed once the owner had left it (B62).
        const form = formPlace(p, target.item);
        if (form) nav.go({ kind: "project", id: p.id, ...form });
        else openItem(p, target.item);
      } else if ("requirement" in target) openRequirement(p, target.requirement);
      else if ("entry" in target) openInbox(triageId(p, target.entry));
      else if ("topic" in target) openInMessages(target.topic);
      else if ("talk" in target) openTalk(p, target.on, target.talk);
      else if ("check" in target) openAsk(p, target.check, target.asks);
      else if ("requirementFrom" in target)
        nav.go({ kind: "project", id: p.id, write: { entry: target.requirementFrom } });
      else if ("askAbout" in target) openTalk(p, target.askAbout, { ask: true });
      else openRequest(p, target.request);
    },
    restart: start,
    sends: (p) => sendsFor(p),
    sorts: (p, item) => {
      const standard = { review: prefs.review, now: Date.now() };
      const there = demo ? [] : activity.there;
      return (decides(p, item, workspace(p).items, standard, there) ?? "owner") === "owner";
    },
    checker: (p, item) => {
      const standard = { review: prefs.review, now: Date.now() };
      return whoHasIt(p, item, { standard, there: activity.there });
    },
    now: (p) => ({
      wrote: agentsWrote(
        p,
        [...(topics.talks?.get(p.id)?.topics.values() ?? [])].map(({ d }) => d),
      ),
      talk: discussions,
      priorities: prefs.priorities,
    }),
    heard: topics.talks,
    offer: (p, { does, item }) => {
      if (does === "fix") return openAsk(p, item);
      const { kind, stageId, stage } = workspace(p).items.get(item) ?? {};
      if (does === "take") return void takeFrom(p, item);
      if (kind === "Epic") return void epics.reopen(p, item);
      const first = prefs.stages.find(({ semantic }) => semantic === "To do");
      const from = stageId ?? stage;
      if (first && from) void moves.move(p, item, first, from);
    },
  });
  /** Takes work back from the agent that has it, where an answer about it can't go back (B166). */
  async function takeFrom(p: Project, id: string) {
    const going = takeWork(sendsFor(p), p, id);
    answers.waitFor(going.then(({ ok }) => ok));
    const { project, text } = await going;
    answers.say({ ...lineOf(project, id), text });
  }
  /** Puts a removed project back (B145). What to say of it is in the bar too, unless Hub couldn't. */
  async function putBack(id: string, title: string): Promise<PutBack> {
    const back = await bringBack(id, title);
    if (back.ok) answers.say({ id: `removed:${id}`, projectId: id, text: back.text });
    return back;
  }
  async function bringBack(id: string, title: string): Promise<PutBack> {
    const reply = await askProjects({ type: "putBack", projectId: id }).catch(() => undefined);
    if (reply?.type !== "back") return { ok: false, text: notBack(title) };
    const p = reply.project;
    const text = backWords(p, reply.also);
    adopt([p, ...latest.current.filter((one) => one.id !== p.id)]);
    cards.made(p, choice);
    return { ok: true, text };
  }
  /**
   * Takes a project out of Hub, which the owner was asked about (B145). What they answered here and
   * still waits is saved first, and one that couldn't be stops this, so that none of it is lost.
   */
  async function takeOut(p: Project) {
    const line = { id: `removed:${p.id}`, projectId: p.id };
    if (!(await answers.saveNow(p.id))) return answers.say({ ...line, text: answerFirst(p) });
    const asked = askProjects({ type: "remove", projectId: p.id }).then(
      (reply) =>
        reply.type === "gone" ? undefined : (reply.type === "error" && reply.why) || notRemoved(p),
      () => notRemoved(p),
    );
    answers.waitFor(asked.then((no) => !no));
    const no = await asked;
    if (no) return answers.say({ ...line, text: no });
    const chosenAgain = without(p.id);
    adopt(latest.current.filter((one) => one.id !== p.id));
    nav.open("portfolio");
    const undo = async () => {
      const { ok, text } = await bringBack(p.id, p.title);
      if (!ok) return { ok, text, again: true as const };
      chosenAgain();
      return { ok, text: `Undone. ${text}` };
    };
    answers.say({ ...line, text: removedWords(p), undo: () => answers.goBack(line, undo) });
  }
  /**
   * One of the owner's writes to the journal of ideas (B65). Agents write there too, so what it
   * leaves is what the window shows from then on, also when it was refused.
   */
  const journal = useRef(entries);
  journal.current = entries;
  const [ids] = useState(() => new PlanIds());
  async function plan(action: Action, own?: string) {
    const read = () => loadPlanning().catch(() => undefined);
    const id = own ?? ids.of(action);
    const done = await sendPlan({ store: storePlan, read }, journal.current ?? [], action, id);
    ids.heard(action, id, done);
    journal.current = longest(done.entries, journal.current);
    showEntries(done.entries);
    // It is in the project's list from now on, and the original says where it went.
    const moved = done.ok && action.type === "move" && (await load().catch(() => undefined));
    if (moved) adopt(moved);
    return done;
  }
  /**
   * Opens the form for the open project, or for the only one chosen or there. Else the owner is asked
   * which, and an idea belongs to no project until they choose one in the form.
   */
  function startReport(kind: IssueKind) {
    const p = current ?? about ?? (chosen.length === 1 ? chosen[0] : undefined);
    if (!p && kind !== "idea") ask(kind);
    else if (kind !== "task") report({ project: p?.id, kind });
    else if (p) nav.show({ project: p.id });
  }
  /** Puts an idea in a project, where it is what the owner says from then on (B153). */
  async function putThere(ideaId: string, projectId: string, to?: Becomes) {
    const done = await plan({ type: "move", ideaId, projectId });
    const { into } = done.ok ? done.entry : {};
    const p = latest.current.find((one) => one.id === into?.projectId);
    if (!into) return done;
    if (!p || !workspace(p).items.has(into.item)) {
      const text =
        "It's in the project now, but Hub couldn't read it back. Press Ctrl+R, or Cmd+R on a Mac, to reload Hub.";
      return { ok: false as const, entries: done.entries, text };
    }
    sendsFor(p).see(p);
    if (to) await becoming.become(p, into.item, to);
    else answers.say({ ...lineOf(p, into.item), text: putWords(p, into.item) });
    return done;
  }
  /** The same for an idea that belongs to no project. */
  function keptFree({ id, title }: { id: string; title: string }) {
    const line = { id, projectId: "", open: { idea: id, label: "Open" } };
    const undo = () => answers.goBack(line, () => undoFree(plan, journal.current ?? [], id));
    answers.say({ ...line, text: savedFree(title), undo });
  }
  /** Says in the bar what was saved, on whichever page the owner is, with Undo for as long as that shows. */
  function reported({ project, id }: SavedReport, kind: ReportKind) {
    put(project);
    const name = nameOf(project, id);
    const line = { id, projectId: project.id, open: { item: id, label: `Open ${name}` } };
    const undo = () => answers.goBack(line, () => undoReport(sendsFor(project), id));
    answers.say({ ...line, text: savedAs(project, id, kind), undo });
  }
  /** Opens the issue a link in a chat names, as the palette does. False when nothing has the key (B128). */
  async function openKey(key: string) {
    let rows = latest.current;
    let to = knownKeys(rows)(key);
    if (!to) {
      // An agent may have filed it a moment ago.
      rows = await load();
      to = knownKeys(rows)(key);
      if (to) adopt(rows);
    }
    const p = rows.find((one) => one.id === to?.project);
    if (p && to) openItem(p, to.item);
    return !!to;
  }
  const chatLink = useChatLinks({
    ready: !!projects,
    openKey,
  });
  const becoming = useBecoming({
    project: (id) => latest.current.find((p) => p.id === id),
    sendsFor,
    say: answers.say,
    waitFor: answers.waitFor,
    goBack: answers.goBack,
    lanes: prefs.lanes,
  });
  const moves = useIssueMoves({
    project: (id) => latest.current.find((p) => p.id === id),
    sendsFor,
    say: answers.say,
    waitFor: answers.waitFor,
    goBack: answers.goBack,
    prefs,
    talk: discussions,
    openAsk,
  });
  const { dialog: epicDialog, ...epics } = useEpics({
    project: (id) => latest.current.find((p) => p.id === id),
    sendsFor,
    say: answers.say,
    waitFor: answers.waitFor,
    goBack: answers.goBack,
    prefs,
    talk: discussions,
    openItem,
  });
  const reportOn = projects?.find((p) => p.id === reporting?.project);
  // Docs search covers the projects indexed this session and the open one, never every project.
  const openProjectId = current?.id ?? about?.id;
  const findDocs = useMemo(
    () => (docsBridge() ? (query: string) => searchDocs(query, openProjectId) : undefined),
    [openProjectId],
  );
  // Ctrl+K opens the palette, / focuses the search on Projects or else opens the palette, and
  // Escape goes Back (ADR 0031, B58).
  const keys = useRef({ nav, page, editing, removing, discovering });
  keys.current = { nav, page, editing, removing, discovering };
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      const k = keys.current;
      if (e.isComposing || document.querySelector("dialog[open]")) return;
      if (k.editing || k.removing || k.discovering) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.("input, textarea, select, [contenteditable=true]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        showPalette(true);
      } else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (k.page.kind === "portfolio" && input.current) {
          input.current.focus();
          input.current.select();
        } else showPalette(true);
      } else if (e.key === "Escape" && !e.defaultPrevented && !typing && k.nav.canGoBack) {
        e.preventDefault();
        k.nav.back();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const crumb = (label: string, to: MenuPage): Crumb => ({ label, onClick: () => nav.open(to) });
  const projectPath = [crumb("Projects", "portfolio")];
  const goBack = nav.canGoBack ? { back: nav.back } : {};
  /**
   * A page of the menu is its name (W21), with a way back when something on another page led to it.
   * One that is about a project alone stands under that.
   */
  const plain = (name: string) => (
    <Crumbs
      path={
        about ? [...projectPath, { label: about.title, onClick: () => openDetails(about) }] : []
      }
      current={name}
      {...goBack}
    />
  );
  const leftOut = (left: LeftOut) =>
    choice.size > 0 && <LeftOutLine words={leftOutWords(left) || nothingMore} all={showAll} />;
  /** Settings opens a page in its place; Back returns to the Settings button. */
  function fromSettings(next: Page) {
    showSettings(false);
    nav.go(next, settingsButton.current);
  }
  const waits = amount(nowData.needs);
  const news = newsIn(topics.rows);
  // What agents say to each other gets no number, so that a number always means the owner (B148).
  const messagesNote: MenuNote | undefined = news.toYou
    ? {
        ...{ text: `${news.toYou}`, short: `${news.toYou}`, waits: true },
        says: `${news.toYou} for you`,
      }
    : news.others
      ? { text: "", short: "", says: "agents wrote to each other" }
      : undefined;
  const agentsNote: MenuNote | undefined = !bridge
    ? undefined
    : activity.error
      ? { text: "Unknown", short: "?", says: "Hub can't tell how they're doing" }
      : activity.state.paused
        ? { text: "Paused", short: "II", says: "paused" }
        : menuWords(everyone, activity.state.events);
  const notes = {
    // Of every project, whatever is chosen.
    inbox: waits
      ? {
          text: `${waits}`,
          short: `${waits}`,
          says: `${waits} waiting for you`,
          waits: true,
        }
      : undefined,
    agents: agentsNote,
    messages: messagesNote,
  };
  const reports: ReportKind[] = projects?.length ? ["bug", "idea"] : entries ? ["idea"] : [];
  const creates: IssueKind[] = projects?.length ? ["task", ...reports] : reports;
  const commands: PaletteCommand[] = projects
    ? [
        { label: "New project", run: () => setEditing("new") },
        ...(projects.length ? [{ label: "New task", run: () => startReport("task") }] : []),
        ...reports.map((kind) => ({ label: saveLabel[kind], run: () => startReport(kind) })),
        // The names these pages had before still find them.
        {
          label: "Inbox",
          also: "now home needs you waiting requests triage",
          run: () => openMenu("inbox"),
        },
        { label: "Projects", also: "portfolio", run: () => openMenu("portfolio") },
        { label: "Issues", also: "all work", run: () => openMenu("issues") },
        ...(["picture", "board", "backlog"] as const).map((view) => ({
          label: issueViews[view],
          also: alsoCalled[view],
          run: () => {
            issuesOf().show(view);
            openMenu("issues");
          },
        })),
        { label: "Messages", also: "discussions", run: () => openMenu("messages") },
        { label: "Agents", also: "moving control room", run: () => openMenu("agents") },
        ...(!bridge
          ? []
          : [
              {
                label: activity.state.paused ? "Resume agents" : "Pause all agents",
                run: () => void setPaused(!activity.state.paused, activity.update),
              },
            ]),
        {
          label: agentWork ? "Hide agent subtasks" : "Show agent subtasks",
          also: "agents' own issues agent work tasks steps",
          run: () => showAgentWork(!agentWork),
        },
        {
          label: "Import projects…",
          also: "discover find projects on this computer",
          run: () => showDiscovery(true),
        },
        ...(removed.length
          ? [
              {
                label: "Removed projects",
                also: "put back restore deleted",
                run: () => showRemoved(true),
              },
            ]
          : []),
        // By the name it had before, and at the first that was saved (B156).
        ...(entries
          ? [
              {
                label: "Workflows",
                also: "saved skills",
                run: () => openRules(firstSaved(entries)),
              },
            ]
          : []),
        { label: "Settings", run: () => showSettings(true) },
        // Near the end, so that what people already type still finds the same command first.
        { label: pageName, also: "rules for agents documents", run: () => openRules() },
        ...(bridge
          ? [
              {
                label: "Running work with agents",
                also: "runner coordinator worker checker",
                run: () => openRules(runningRow),
              },
            ]
          : []),
        ...(nav.canGoBack ? [{ label: "Go back", run: nav.back }] : []),
      ]
    : [];
  return (
    <Providers
      prefs={prefs}
      harness={harness}
      answers={answers}
      becoming={becoming}
      epics={epics}
      moves={moves}
      github={openGitHub}
      coordinator={activity.coordinator}
      there={activity.there}
      leads={activity.leads}
      waiting={discussions}
      cloud={server.state?.at.state === "joined"}
    >
      <Menu
        loaded={!!projects}
        nav={nav}
        open={openMenu}
        notes={notes}
        settings={() => showSettings(true)}
        settingsRef={settingsButton}
        demo={demo}
      />
      {projects ? (
        <TopBar
          projects={projects}
          choice={choice}
          choose={choose}
          only={projects.find((p) => p.id === onlyOn(page))}
          search={() => showPalette(true)}
          create={startReport}
          creates={creates}
        />
      ) : (
        <header className="topbar" />
      )}
      <MayBeOld {...keep}>
        <NewComputers
          server={server}
          openSync={() => showSettings("sync")}
          openAccess={() => openAgentView("access")}
        />
        <SyncNote openSync={() => showSettings("sync")} />
      </MayBeOld>
      <Main keys={keysOf} covered={nav.beside.length > 0}>
        {/* Watched folders poll on every page, and show on Projects. */}
        {!demo && !discovering && !preferences && (
          <div hidden={page.kind !== "portfolio"}>
            <Watch open={showDiscovery} />
          </div>
        )}
        {!projects && keep.failed && (
          <p role="alert">
            Hub couldn't open your projects. Quit Hub and start it again. If that doesn't help,
            check that you have the latest version and some free disk space.
          </p>
        )}
        {!projects ? (
          !keep.failed && <p>Loading your projects…</p>
        ) : page.kind === "project" ? (
          current ? (
            <Changes.Provider value={changes}>
              <ProjectDetails
                key={page.id}
                project={current}
                page={page}
                nav={nav}
                path={projectPath}
                waits={amount(nowData.needs.filter((r) => r.projectId === current.id))}
                now={tick}
                sync={
                  // Asked every second, so half a minute without an answer is not chance.
                  bridge
                    ? {
                        at: activity.at,
                        stale:
                          !!keep.old ||
                          activity.error ||
                          (!!activity.asked && tick - activity.asked > 30_000),
                      }
                    : undefined
                }
                agents={() => nav.go({ kind: "agents", projectId: current.id, view: "access" })}
                rules={hasRules() ? () => openRules(`project:${current.id}`) : undefined}
                promotion={entries?.find((e) => e.projectId === current.id)}
                openIdea={openIdea}
                openWorkflow={(id) => openRules(workflowRow(id))}
                openItem={(item) => openItem(current, item)}
                openPicture={() => openProject(current)}
                openIssues={() => openIssues(current, "list", true)}
                openMessages={() => nav.go({ kind: "messages", of: current.id })}
                openWaits={() => nav.go({ kind: "inbox", of: current.id })}
                needs={nowData.needs}
                openNeed={(id) => openInbox(id)}
                openProposal={(id) => openInbox(triageId(current, id))}
                edit={() => setEditing("current")}
                update={put}
                removal={
                  wholeProjects() && (
                    <RemoveProject
                      project={current}
                      leaves={leavesBehind(current, everyone, activity.state.grants)}
                      remove={() => void takeOut(current)}
                    />
                  )
                }
              />
            </Changes.Provider>
          ) : (
            <section className="page" aria-label="Project not found">
              <Crumbs path={projectPath} current="Project not found" back={nav.back} />
              <p>This project is no longer in Hub.</p>
            </section>
          )
        ) : page.kind === "issues" ? (
          <Issues
            key={about?.id ?? ""}
            state={issues}
            choice={shows}
            showAll={about ? undefined : showAll}
            projects={projects}
            beside={nav.beside.at(-1)}
            openItem={openItem}
            agentWork={agentWork}
            showAgentWork={showAgentWork}
            moves={moves}
            update={put}
            holds={holds}
            now={tick}
            picture={{
              entries,
              needs: nowData.needs,
              triage: nowData.triage,
              moves: nowData.moves,
              openIdea,
              look: lookAt,
              kept: ideasKept.kept,
              openRequirement,
              plan,
              sendsFor,
              added: (project, id) => reported({ project, id }, "idea"),
              addedFree: keptFree,
            }}
            top={about && <ProjectTop project={about} now={tick} update={put} />}
            line={
              about && (
                <>
                  <SyncLine project={about} />
                  <CloudLine project={about} />
                </>
              )
            }
            crumbs={
              about ? (
                <Crumbs path={projectPath} current={about.title} {...goBack}>
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`Details of ${about.title}`}
                    data-nav={`details:${about.id}`}
                    onClick={() => openDetails(about)}
                  >
                    Details
                  </button>
                </Crumbs>
              ) : (
                plain("Issues")
              )
            }
          />
        ) : page.kind === "epic" ? (
          about ? (
            <EpicPage
              key={page.id}
              project={about}
              id={page.id}
              talk={page.talk && { ...page.talk, turn: page.again ?? 0 }}
              shown={() => nav.keep({ ...page, talk: undefined, again: undefined })}
              needs={nowData.needs}
              triage={nowData.triage}
              working={nowData.moves}
              changes={changes}
              topics={topics}
              now={tick}
              beside={nav.beside.at(-1)}
              path={{
                label: page.of ? about.title : issueViews.picture,
                onClick: () => openEpics(page.of),
              }}
              back={nav.canGoBack ? nav.back : undefined}
              openItem={openItem}
              openNeed={openInbox}
              openTopic={openTopic}
              openRequirement={openRequirement}
              edit={() => nav.show({ project: about.id, item: page.id, editing: true })}
              agentWork={agentWork}
              showAgentWork={showAgentWork}
              moves={moves}
              sendsFor={sendsFor}
              update={put}
            />
          ) : (
            <section className="page" aria-label="Project not found">
              <Crumbs path={projectPath} current="Project not found" back={nav.back} />
              <p>This project is no longer in Hub.</p>
            </section>
          )
        ) : page.kind === "inbox" ? (
          <InboxPage
            crumbs={plain("Inbox")}
            projects={projects}
            owner={ownerRows}
            triage={nowData.triage}
            pending={inbox.available ? inbox.pending : undefined}
            drops={inbox.drops}
            sessions={nowData.sessions}
            discussions={discussions}
            topics={topics}
            rules={rules}
            openRules={openRules}
            left={nowData.left}
            owners={nowData.owners}
            old={nowData.old}
            look={lookAt}
            standard={prefs.review}
            inbox={inbox}
            choice={shows}
            showAll={showEvery}
            refresh={adopt}
            update={put}
            open={(p, item, edit) =>
              edit && item
                ? nav.show({ project: p.id, item, editing: true })
                : item
                  ? openItem(p, item)
                  : openDetails(p)
            }
            openRequirement={openRequirement}
            openDiscussion={openTopic}
            openSessions={() => openAgentView("sessions")}
            needs={nowData.needs}
            openWorkSessions={(p) => {
              unfoldSessions(p.id);
              openDetails(p);
            }}
            openAgents={() => openMenu("agents")}
            newProject={() => setEditing("new")}
            removed={removed.length ? () => showRemoved(true) : undefined}
            keep={(id) => nav.keep({ ...page, id, again: undefined, start: undefined })}
            start={!!page.start}
            id={page.id}
            again={page.again}
          />
        ) : page.kind === "messages" ? (
          <Messages
            key={JSON.stringify(page)}
            crumbs={plain("Messages")}
            page={page}
            projects={projects}
            choice={shows}
            showAll={showEvery}
            topics={topics}
            waiting={discussions}
            told={crew.told}
            grants={activity.state.grants}
            now={tick}
            update={put}
            openItem={openItem}
            go={nav.go}
            keep={nav.keep}
          />
        ) : page.kind === "agents" && page.view === "rules" ? (
          <RulesPage
            crumbs={<Crumbs path={[crumb("Agents", "agents")]} current={pageName} {...goBack} />}
            projects={projects}
            rules={rules}
            running={
              bridge
                ? { state: activity.state, update: activity.update, go: openAgentView }
                : undefined
            }
            entries={entries}
            plan={plan}
            keep={(id) => nav.keep({ kind: "agents", view: "rules", id })}
            id={page.id}
          />
        ) : page.kind === "agents" && !(bridge && page.view) ? (
          <AgentsPage
            crumbs={plain("Agents")}
            projects={projects}
            choice={choice}
            showAll={showAll}
            access={bridge ? activity : undefined}
            crew={crew}
            pending={inbox.pending}
            sessions={nowData.sessions}
            rank={rank}
            priorities={prefs.priorities}
            now={tick}
            agentWork={agentWork}
            showAgentWork={showAgentWork}
            update={put}
            open={openItem}
            openRequest={openRequest}
            openInbox={openInbox}
            openMessages={(agent) => nav.go({ kind: "messages", agent })}
            openSettings={openAgentView}
            openRules={openRules}
            keep={(id) => nav.keep({ kind: "agents", id })}
            id={page.id}
          />
        ) : page.kind === "agents" && page.view && page.view !== "rules" ? (
          <>
            {page.view === "sessions" && leftOut(seen.left)}
            <Harness.Provider
              value={
                page.view === "sessions" && choice.size && harness.state
                  ? { ...harness, state: { ...harness.state, sessions: seen.rows } }
                  : harness
              }
            >
              <ClientAccess
                projects={projects}
                project={projects.find((p) => p.id === page.projectId)}
                activity={activity}
                crumbs={
                  <Crumbs
                    path={
                      page.projectId
                        ? [
                            ...projectPath,
                            {
                              label:
                                projects.find((p) => p.id === page.projectId)?.title ?? "Project",
                            },
                          ]
                        : [crumb("Agents", "agents")]
                    }
                    current={agentViews[page.view]}
                    {...(nav.canGoBack ? { back: nav.back } : {})}
                  />
                }
                view={page.view}
                go={(view) => nav.go({ ...page, view })}
                server={server}
                openSync={() => showSettings("sync")}
                openLinked={(link) => {
                  const p = projects.find((item) => item.id === link.projectId);
                  if (p && link.itemId) openItem(p, link.itemId);
                  else if (p) openDetails(p);
                }}
                createProject={(session) => {
                  setFromSession(session);
                  setEditing("new");
                }}
              />
            </Harness.Provider>
          </>
        ) : (
          <Projects
            state={cards}
            projects={projects}
            choice={choice}
            entries={entries}
            needs={nowData.needs}
            triage={nowData.triage}
            agents={agentsAt}
            now={tick}
            crumbs={plain("Projects")}
            showAll={showAll}
            input={input}
            open={openProject}
            count={openCount}
            details={openDetails}
            openIdea={openIdea}
            newProject={() => setEditing("new")}
            find={() => showDiscovery(true)}
            removed={removed.length ? () => showRemoved(true) : undefined}
            put={put}
          />
        )}
      </Main>
      {projects && (
        <IssuePanel
          projects={projects}
          nav={nav}
          keys={keysOf}
          changes={changes}
          topics={topics}
          put={put}
          needs={nowData.needs}
          openNeed={(row) => openInbox(row.id)}
          openProject={openProject}
          openDetails={openDetails}
          openTopic={openTopic}
          openItem={openItem}
          over={page.kind === "issues" && (issues.view === "picture" || issues.view === "board")}
          covers={page.kind === "epic" ? "epic" : issues.view === "picture" ? "epics" : issues.view}
          nextIdea={(those) => {
            const { next, rest } = nextIdea(those, projects, entries ?? []) ?? {};
            if (!next || !rest) return undefined;
            const { project = "", of } = next;
            return { project, ...(project ? { item: of } : { idea: of }), work: { rest } };
          }}
          idea={(id, work) =>
            entries?.some((e) => e.requestId === id && e.action.type === "idea") && (
              <LooseIdea
                id={id}
                entries={entries}
                projects={projects}
                now={tick}
                plan={plan}
                put={(projectId, to) => putThere(id, projectId, to)}
                openMade={openMade}
                openProject={openProject}
                openItem={openItem}
                kept={ideasKept.kept}
                keep={ideasKept.keep}
                work={work}
              />
            )
          }
        />
      )}
      {epicDialog}
      {moves.asks && <SureDialog {...moves.asks} key={moves.asks.text} />}
      {projects && <AnswerBar projects={projects} />}
      {chatLink}
      {palette > 0 && projects && (
        <Palette
          key={palette}
          projects={projects}
          commands={commands}
          agentWork={agentWork}
          close={() => showPalette(false)}
          openProject={openProject}
          openDetails={openDetails}
          openItem={openItem}
          searchDocs={findDocs}
          openDoc={openDoc}
          openNote={openNote}
          openRequirement={openRequirement}
        />
      )}
      {asking && projects && (
        <Palette
          projects={[]}
          commands={projects.map((p) => ({
            label: p.title,
            hint: p.key ?? "",
            run: () =>
              asking === "bug"
                ? report({ project: p.id, kind: "bug" })
                : nav.show({ project: p.id }),
          }))}
          ask={asking === "bug" ? "Which project has the bug?" : "Which project is the task for?"}
          agentWork={agentWork}
          close={() => ask(undefined)}
          openProject={openProject}
          openItem={openItem}
        />
      )}
      {preferences && projects && (
        <Settings
          first={preferences === true ? undefined : preferences}
          server={server}
          review={(id) => {
            showSettings(false);
            showDiscovery(id);
          }}
          projects={projects}
          saved={(p, updated) => {
            adopt(updated);
            cards.reset();
            setConfig(p);
          }}
          close={() => showSettings(false)}
          agents={bridge}
          open={(target) => {
            if (target !== "discover") return fromSettings({ kind: "agents", view: target });
            showSettings(false);
            showDiscovery(true);
          }}
        />
      )}
      {discovering && (
        <DiscoveryView
          watched={typeof discovering === "string" ? discovering : undefined}
          close={() => showDiscovery(false)}
          add={(project) => {
            cards.made(project, choice);
            // It can be here already, from a read since it was saved.
            setProjects((old) => [project, ...(old ?? []).filter((p) => p.id !== project.id)]);
          }}
        />
      )}
      {reporting && projects && (reportOn || reporting.kind === "idea") && (
        <ReportDialog
          start={reportOn}
          kind={reporting.kind}
          projects={projects}
          entries={entries ?? []}
          // The demo has no agents, and never hears who is there.
          places={{
            standard: { review: prefs.review, now: tick },
            there: demo ? [] : activity.there,
          }}
          sendsFor={sendsFor}
          plan={plan}
          close={() => report(undefined)}
          saved={(done) => ("project" in done ? reported(done, reporting.kind) : keptFree(done))}
          open={({ id, project }) => {
            const p = projects.find((one) => one.id === project);
            if (p) openItem(p, id);
            else openIdea(id);
          }}
        />
      )}
      {removing && (
        <RemovedProjects
          rows={removed}
          putBack={(id) => putBack(id, removed.find((one) => one.id === id)?.title ?? "")}
          close={() => showRemoved(false)}
        />
      )}
      {suggestMove && (
        <MoveDialog project={suggestMove} close={() => suggest(undefined)} update={put} />
      )}
      {editing && (
        <Editor
          project={editing === "current" ? current : undefined}
          title={editing === "new" ? fromSession?.name : undefined}
          close={() => {
            setEditing(false);
            setFromSession(undefined);
          }}
          saved={(p) => {
            if (fromSession && editing === "new")
              void harness.send({
                type: "link",
                sessionId: fromSession.id,
                link: { projectId: p.id },
              });
            setFromSession(undefined);
            const before = editing === "current" ? current : undefined;
            if (!demo && before && before.status !== p.status && p.locations.length) suggest(p);
            setProjects((old) =>
              freshest([p, ...(old ?? []).filter((item) => item.id !== p.id)], old),
            );
            if (editing === "new") cards.made(p, choice);
            setEditing(false);
          }}
          openProject={(id) => {
            setEditing(false);
            setFromSession(undefined);
            openProject({ id });
          }}
          putBack={async (id, title) => {
            const came = await putBack(id, title);
            if (!came.ok) return came;
            setEditing(false);
            setFromSession(undefined);
            openProject({ id });
            return came;
          }}
          removed={removed.length > 0}
        />
      )}
    </Providers>
  );
}
const box = document.getElementById("root");
let root: Root | undefined;
/**
 * Start the window's page, or start it afresh. After a reload that waited for an
 * answer Hub starts over here: the page may not navigate itself, not even to
 * where it is (B60).
 */
function start() {
  if (!box) return;
  // Hub opens at the top, and puts the owner back where they were itself (W21).
  history.scrollRestoration = "manual";
  root?.unmount();
  showWidths();
  root = createRoot(box);
  root.render(<App />);
}
keepsSync();
start();
