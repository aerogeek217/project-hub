import type { Project } from "../../packages/contracts";
import {
  type PictureResult,
  pictureRequest,
  type ReportProblem,
} from "../../packages/contracts/pictures";
import type { WorkInput } from "../../packages/contracts/work";
import { imageHeader } from "../../packages/core/evaluation";
import { reportLimits, reportPictures } from "../../packages/core/images";
import { bugAction, type ReportRequest } from "../../packages/core/report";
import { workspace } from "../../packages/core/work";
import { TriageDesk } from "./triage-desk";

/**
 * The same desk where the owner reports a bug with pictures (B64). It answers by the rules
 * Electron main has for that, and writes no file.
 */
export class FormDesk extends TriageDesk {
  /** Every bug that came with pictures, refused ones included. */
  readonly reports: ReportRequest[] = [];
  /** What the next ones hear in place of an answer of its own. One whose answer is "lost" was saved. */
  readonly replies: (ReportProblem | "no answer" | "lost")[] = [];
  /** Holds the answer to the next ones, which are saved all the same. */
  slowPictures?: Promise<void>;
  private readonly saved = new Map<string, { said: string; project: Project }>();

  /** What the window's picture channel answers. */
  withPictures(input: unknown): PictureResult {
    const request = pictureRequest.parse(input) as ReportRequest;
    this.reports.push(request);
    const reply = this.replies.shift();
    if (reply === "no answer") throw Error("Nothing answers");
    if (reply && reply !== "lost") return { type: "report", problem: reply };
    const result = this.answerTo(request);
    if (reply === "lost") throw Error("The answer is lost");
    return result;
  }
  private answerTo(request: ReportRequest): PictureResult {
    const { id, projectId, pictures } = request;
    const said = JSON.stringify({
      ...request,
      pictures: pictures.map((bytes) => Buffer.from(bytes).toString("base64")),
    });
    const before = this.saved.get(id);
    if (before)
      return before.said === said
        ? { type: "report", project: before.project }
        : { type: "report", problem: "repeated" };
    const desk = projectId === this.other.p.id ? this.other : this;
    if (workspace(desk.p).items.has(id)) return { type: "report", problem: "repeated" };
    const images = [];
    for (const [image, bytes] of pictures.entries()) {
      const header = imageHeader(bytes, reportLimits);
      if ("problem" in header) return { type: "report", problem: header.problem, image };
      if (header.type === "webp") return { type: "report", problem: "not-image", image };
      images.push({ type: header.type, digest: `${image + 1}`.padStart(64, "0") });
    }
    const action = { ...bugAction(request), images: reportPictures(desk.p, id, images) };
    desk.act(action as WorkInput, 1, undefined, id);
    this.saved.set(id, { said, project: desk.p });
    return { type: "report", project: desk.p };
  }
}
