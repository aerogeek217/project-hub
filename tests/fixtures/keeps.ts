import { createHash } from "node:crypto";
import type { Keeps } from "../../packages/core/outside";

/** What a test's computer puts in place of its paths and its accesses, the same each time. */
export const keepsHere = (folders: readonly string[] = []): Keeps => {
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  return {
    folders,
    alias: (access) =>
      digest(access).replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*/, "$1-$2-4$3-8$4-$5"),
    token: (text) => digest(text).slice(0, 16),
  };
};
