import { type ReactNode, useContext } from "react";
import { display } from "../../packages/contracts/preferences";
import type { EpicRow } from "../../packages/core/epicPage";
import { goneWords, type IssueRow, placeName, whoWords } from "../../packages/core/issuesPage";
import type { NeedKind } from "../../packages/core/now";
import { goWords } from "./Asks";
import { Note, type Opens, PickIssue } from "./IssueList";
import { IssueSign } from "./IssueSign";
import { Named } from "./Said";
import { Config } from "./Settings";

/** The one way to where the owner answers what waits for them (B152). It never answers anything itself. */
export const WaitsButton = ({
  kind,
  open,
  of,
}: {
  kind: NeedKind;
  open: () => void;
  /** What it is about, for who can't see the row. */
  of: string;
}) => (
  <button
    type="button"
    className="soft epic-go"
    data-nav={`waits:${of}`}
    aria-label={`${goWords[kind] ?? "Open"}: ${of}`}
    onClick={open}
  >
    {goWords[kind] ?? "Open"}
  </button>
);

/** Who has an issue, with the name in its own direction. */
const Who = ({ row }: { row: IssueRow }) => {
  const words = whoWords(row.who);
  return (
    <span className="epic-who" data-none={!row.who || undefined} title={words}>
      <Named text={words} name={row.who?.name} />
    </span>
  );
};

/** One issue on the page of its epic: what it is, how it stands, and what the owner does with it. */
export function EpicLine({
  row,
  waits,
  ...opens
}: {
  row: EpicRow;
  /** What waits for the owner in it, and the way there. */
  waits?: { kind: NeedKind; open: () => void };
} & Opens) {
  const { stages, lanes, priorities } = useContext(Config);
  const { key, item, steps } = row;
  const says = row.gone ? goneWords : (row.moved ?? row.says);
  const status: ReactNode =
    waits && !row.moved ? (
      <WaitsButton {...waits} of={`${key} ${item.title}`} />
    ) : (
      <span>{row.gone ? "" : placeName(row, { stages, lanes })}</span>
    );
  return (
    <>
      <li
        data-row={row.id}
        data-keeps
        data-current={opens.isOpen(row) || undefined}
        data-part={row.part}
      >
        <span className="key">{key}</span>
        <div className="epic-title">
          <span className="epic-name">
            <PickIssue row={row} {...opens} />
            {row.sign !== "task" && <IssueSign row={row} />}
          </span>
          {says && <Note text={says} />}
        </div>
        <span className="epic-status">{status}</span>
        <span className="epic-priority" data-top={row.priority === priorities[0]?.id || undefined}>
          {!row.unplanned && display(priorities, row.priority)}
        </span>
        <Who row={row} />
      </li>
      {steps.map((step) => (
        <li key={step.id} className="epic-step" data-row={step.id} data-keeps>
          <span className="key">{step.key}</span>
          <div className="epic-title">
            <span className="epic-name">
              <PickIssue row={step} {...opens} />
            </span>
          </div>
          <span className="epic-status">{placeName(step, { stages, lanes })}</span>
          <span className="epic-priority" />
          <Who row={step} />
        </li>
      ))}
    </>
  );
}
