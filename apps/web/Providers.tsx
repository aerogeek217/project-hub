import { useEffect, useState } from "react";
import type { AIState, Discovery, Provider } from "../../packages/contracts/discovery";
import { discover } from "./catalog";

export function Providers() {
  const [state, set] = useState<AIState>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const [dirty, mark] = useState(false);
  async function run(cmd: Discovery) {
    wait(true);
    say("");
    const result = await discover(cmd);
    if (result.kind === "ai") {
      set(result);
      mark(false);
      if (cmd.action !== "ai")
        say(
          cmd.action === "testAI"
            ? "Model connection verified."
            : cmd.action === "removeKey"
              ? "Key removed."
              : cmd.action === "storeKey"
                ? "Key saved for this user account."
                : "Provider settings saved.",
        );
    } else if (result.kind === "error") {
      say(
        result.reason === "cancelled"
          ? "Cancelled."
          : result.reason === "credential"
            ? "Check the provider and key format. Copy a matching API key and retry."
            : result.reason === "provider"
              ? "Connection failed. Check the saved model and API key."
              : result.reason === "invalid"
                ? "Check model IDs, prices and limits."
                : "Settings or connection unavailable. Check storage and network access.",
      );
    }
    wait(false);
  }
  useEffect(() => {
    void run({ action: "ai" });
  }, []);
  if (!state) return <p role="status">{message || "Loading…"}</p>;
  const { settings: s, usage, stored, secure } = state;
  return (
    <fieldset className="workspace-body reading providers" disabled={busy}>
      <h3>AI providers</h3>
      <p>
        Optional housekeeping only. Every generation requires confirmation. Local classification
        works offline.
      </p>
      <form
        key={JSON.stringify(s)}
        onChange={() => mark(true)}
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          function rates(provider: Provider) {
            return {
              model: String(data.get(provider)),
              input: Number(data.get(`${provider}In`)),
              output: Number(data.get(`${provider}Out`)),
            };
          }
          void run({
            action: "saveAI",
            settings: {
              enabled: data.has("enabled"),
              categories: data.has("categories"),
              tags: data.has("tags"),
              covers: data.has("covers"),
              preferred: data.get("preferred") === "Claude" ? "Claude" : "OpenAI",
              attempts: Number(data.get("attempts")),
              dailyCents: Number(data.get("cents")),
              OpenAI: rates("OpenAI"),
              Claude: rates("Claude"),
            },
          });
        }}
      >
        <div className="actions">
          {(["enabled", "categories", "tags", "covers"] as const).map((k) => (
            <label key={k} className="gate">
              <input name={k} type="checkbox" defaultChecked={s[k]} />
              {k === "enabled"
                ? "Enable AI"
                : k === "categories"
                  ? "Category suggestions"
                  : k === "tags"
                    ? "Organization tags"
                    : "Cover previews"}
            </label>
          ))}
        </div>
        <div className="rates">
          <label>
            Default provider
            <select name="preferred" defaultValue={s.preferred}>
              <option>OpenAI</option>
              <option value="Claude">Anthropic Claude</option>
            </select>
          </label>
          <label>
            Daily attempts
            <input
              name="attempts"
              type="number"
              min={0}
              max={100}
              required
              defaultValue={s.attempts}
            />
          </label>
          <label>
            Daily limit (US cents)
            <input
              name="cents"
              type="number"
              min={0}
              max={100000}
              required
              defaultValue={s.dailyCents}
            />
          </label>
        </div>
        <div className="reply">
          <b>Today · UTC</b>
          <p>
            {usage.count} attempts · {usage.input} input and {usage.output} output tokens
          </p>
          <small>
            Estimated USD {(usage.micros / 1000000).toFixed(6)} including {usage.unconfirmed}{" "}
            unconfirmed requests.
          </small>
        </div>
        <small>
          Enter current USD prices per million tokens. These are editable estimates. Set a billing
          limit with the provider as well.
        </small>
        {(["OpenAI", "Claude"] as const).map((provider) => (
          <article key={provider}>
            <div className="row">
              <b>{provider === "Claude" ? "Anthropic Claude" : "OpenAI"}</b>
              <small>{stored[provider] ? "Key saved" : "No saved key"}</small>
            </div>
            <div className="rates">
              <label>
                Model ID
                <input name={provider} maxLength={100} required defaultValue={s[provider].model} />
              </label>
              {(["input", "output"] as const).map((k) => (
                <label key={k}>
                  {k === "input" ? "Input price" : "Output price"}
                  <input
                    type="number"
                    min={0.001}
                    max={10000}
                    step="any"
                    required
                    name={provider + (k === "input" ? "In" : "Out")}
                    defaultValue={s[provider][k]}
                  />
                </label>
              ))}
            </div>
            <div className="actions">
              <button
                type="button"
                disabled={!secure || dirty}
                onClick={() => run({ action: "storeKey", provider })}
              >
                {stored[provider] ? "Replace" : "Save"} key from clipboard
              </button>
              {stored[provider] && (
                <button
                  type="button"
                  disabled={dirty}
                  onClick={() => run({ action: "removeKey", provider })}
                >
                  Remove key
                </button>
              )}
              <button
                type="button"
                disabled={dirty || !s.enabled}
                onClick={() => run({ action: "testAI", provider })}
              >
                Test connection
              </button>
            </div>
          </article>
        ))}
        <small>
          {secure
            ? "Keys are encrypted for this user account."
            : "Secure storage unavailable. Only one-time clipboard use is supported."}{" "}
          Without a saved key, copy a key for each request. Turn off clipboard history and sync
          before copying. Tests check model access without sending project data.
        </small>
        <footer>
          <small role="status">
            {busy ? "Working…" : message || (dirty ? "Save changes before managing keys." : "")}
          </small>
          <button className="primary" type="submit">
            Save provider settings
          </button>
        </footer>
      </form>
    </fieldset>
  );
}
