import type { Project } from "../../packages/contracts";
import { Approval } from "./Approval";
import { PublishTop } from "./Publishing";
import { SyncSwitch } from "./SyncSwitch";
import "./projectTop.css";

/** What the owner sets for a whole project and how they publish it, beside its name on each of its pages (B203). */
export function ProjectTop({
  project,
  now,
  update,
}: {
  project: Project;
  now: number;
  update: (p: Project) => void;
}) {
  return (
    <div className="project-top">
      <Approval {...{ project, now, update }} />
      <SyncSwitch project={project} />
      <PublishTop key={project.id} project={project} />
    </div>
  );
}
