import type { Report } from "../../packages/core/agentsPage";

/** A report as Agents has it: what Hub says, and in quotation marks what somebody wrote. */
export const asRead = ({ says, quote }: Pick<Report, "says" | "quote">) =>
  [says, quote && `“${quote}”`].filter(Boolean).join(": ");
