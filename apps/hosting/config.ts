import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/*
 * What is in wrangler.jsonc, and nothing else (B107). A field that isn't here is refused, so an
 * account, an address or a secret can't get into this public repository by way of the settings.
 */
const no = z.literal(false);
const stores = z.strictObject({ type: z.literal("durable-object"), storage: z.literal("sqlite") });
const settings = z.strictObject({
  name: z.literal("project-hub"),
  main: z.literal("./cloudflare.mjs"),
  no_bundle: z.literal(true),
  ...{ find_additional_modules: no, upload_source_maps: no, preview_urls: no },
  compatibility_date: z.iso.date(),
  compatibility_flags: z.tuple([z.literal("nodejs_compat")]),
  durable_objects: z.strictObject({
    bindings: z.strictObject({ name: z.string(), class_name: z.string() }).array(),
    code_update_strategy: z.strictObject({ mode: z.literal("immediate") }),
  }),
  exports: z.record(z.string(), stores),
  observability: z.strictObject({ enabled: no }),
  send_metrics: no,
  dependencies_instrumentation: z.strictObject({ enabled: no }),
});
export type Settings = z.infer<typeof settings>;
/** The settings of a file whose comments have lines of their own. */
export const settingsIn = (text: string): Settings =>
  settings.parse(JSON.parse(text.replace(/^\s*\/\/.*$/gm, "")));
export const settingsOf = (root: string): Settings =>
  settingsIn(readFileSync(join(root, "apps/hosting/wrangler.jsonc"), "utf8"));
