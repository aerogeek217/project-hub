import type { Project } from "../contracts";
import type { Proposal, Team, TeamCommand } from "../contracts/team";
import { workCommand } from "../contracts/work";
import { Conflict } from "./index";
import { hash } from "./tools";
import { applyWork } from "./work";

export const scopes = {
  Planner: "Read goal and expected evidence, draft one issue",
  Reviewer: "Read the handed-off draft, check title and evidence",
};
// Pure adapters receive only their grant projection. Neither can access storage or create work.
function plan(goal: string, evidence: string): Proposal {
  return {
    title:
      goal
        .split(/[.!?]\s/)[0]
        ?.slice(0, 160)
        .trim() || goal.slice(0, 160),
    evidence,
  };
}
function review({ title, evidence }: Proposal) {
  if (title.length < 6 || !title.includes(" ")) return "Use a descriptive issue title";
  if (evidence.length < 12 || evidence.toLowerCase() === title.toLowerCase())
    return "Supply separate, specific evidence";
  if (
    !/\d|\b(test|report|photo|record|document|verify|check|compare|log|measure|confirm)\w*\b/i.test(
      evidence,
    )
  )
    return "Specify an observable check, record or measurement";
  return "";
}
export function availability(t: Team) {
  if (t.stage === "Revoked" || t.stage === "Published") return t.stage;
  if (t.grants.some((g) => g.revoked || Date.parse(g.expires) <= Date.now()))
    return "Grant expired";
  if (t.spent >= t.budget && t.stage !== "Reviewed") return "Budget exhausted";
  return t.stage;
}
export async function coordinate(
  teams: Team[],
  cmd: TeamCommand,
  project: Project,
  permit: (detail: string) => Promise<string>,
): Promise<Project | undefined> {
  const at = () => new Date().toISOString();
  if (cmd.type === "open") {
    const approval = await permit(
      `Grant two local agents access for 30 minutes. Maximum ${cmd.budget} agent actions.\nPlanner · ${scopes.Planner}\nReviewer · ${scopes.Reviewer}\nGoal · ${cmd.goal}\nEvidence · ${cmd.evidence}`,
    );
    const expires = new Date(Date.now() + 1800000).toISOString();
    const grant = (role: keyof typeof scopes) => ({
      id: crypto.randomUUID(),
      role,
      expires,
      revoked: false,
    });
    teams.push({
      id: crypto.randomUUID(),
      goal: cmd.goal,
      evidence: cmd.evidence,
      budget: cmd.budget,
      spent: 0,
      stage: "Assigned",
      grants: [grant("Planner"), grant("Reviewer")],
      audit: [
        {
          at: at(),
          actor: "Owner",
          authority: approval,
          spent: 0,
          message: "Approved scoped assignment",
        },
      ],
    });
    return;
  }
  const t = teams.find((team) => team.id === cmd.id);
  if (!t || t.stage === "Published" || t.stage === "Revoked") throw new Conflict();
  const log = (actor: "Owner" | keyof typeof scopes, authority: string, message: string) =>
    t.audit.push({ actor, authority, message, spent: t.spent, at: at() });
  if (cmd.type === "revoke") {
    const grant = t.grants.find((g) => g.role === cmd.role);
    if (!grant) throw new Conflict();
    grant.revoked = true;
    t.stage = "Revoked";
    log("Owner", grant.id, `Revoked ${cmd.role} · team stopped`);
    return;
  }
  const check = () => {
    if (availability(t) !== t.stage) throw new Conflict();
  };
  check();
  if (cmd.type === "delegate") {
    const grant = t.grants.find((g) => g.role === cmd.role);
    if (!grant || t.spent >= t.budget) throw new Conflict();
    if (cmd.role === "Planner") {
      if (t.stage !== "Assigned") throw new Conflict();
      t.proposal = plan(t.goal, t.evidence);
      t.stage = "Owner review";
      t.spent++;
      log(grant.role, grant.id, `Draft · ${JSON.stringify(t.proposal)}`);
    } else {
      if (t.stage !== "Handed off" || !t.proposal) throw new Conflict();
      const problem = review(t.proposal);
      const digest = await hash(t.proposal);
      check();
      t.spent++;
      t.stage = problem ? "Changes requested" : "Reviewed";
      t.reviewed = problem ? undefined : digest;
      log(grant.role, grant.id, problem || `Passed title and evidence checks · ${digest}`);
    }
    return;
  }
  if (!t.proposal || t.audit.length >= 62) throw new Conflict();
  if (cmd.type === "override") {
    if (t.spent >= t.budget) throw new Conflict();
    const approval = await permit(
      `Replace the proposal and require another review?\n${JSON.stringify(cmd.proposal)}`,
    );
    check();
    t.proposal = cmd.proposal;
    t.reviewed = undefined;
    t.stage = "Owner review";
    log("Owner", approval, `Replaced draft · ${JSON.stringify(cmd.proposal)}`);
    return;
  }
  if (cmd.type === "handoff") {
    if (t.stage !== "Owner review") throw new Conflict();
    const approval = await permit(
      `Share only this draft with the local reviewer?\n${JSON.stringify(t.proposal)}`,
    );
    check();
    t.stage = "Handed off";
    log("Owner", approval, "Approved reviewer handoff");
    return;
  }
  if (t.stage !== "Reviewed" || t.reviewed !== (await hash(t.proposal))) throw new Conflict();
  const approval = await permit(
    `Create one To do issue in this project?\n${JSON.stringify(t.proposal)}`,
  );
  check();
  const issue = crypto.randomUUID();
  const cmdWork = workCommand.parse({
    projectId: project.id,
    expectedRevision: project.revision,
    requestId: issue,
    action: {
      type: "create",
      fields: {
        kind: "Issue",
        title: t.proposal.title,
        description: `Expected evidence · ${t.proposal.evidence}\nLocal review · ${t.id}`,
      },
    },
  });
  const updated = applyWork(project, cmdWork, "desktop-owner", new Date());
  t.stage = "Published";
  t.issue = issue;
  log("Owner", approval, `Created issue ${issue}`);
  return updated;
}
