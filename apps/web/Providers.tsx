import { useEffect, useState } from "react";
import type { AIState, Discovery, Provider } from "../../packages/contracts/discovery";
import { oldModel } from "../../packages/core/suggest";
import { aiIs } from "./askedAI";
import { discover } from "./catalog";

/** Millionths of a dollar as "0.00" or "0.0123": no more digits than it needs. */
const dollars = (micros: number) =>
  (micros / 1000000).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** A price as "0.10" or "0.125". */
const price = (dollars: number) =>
  dollars.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 3 });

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
      aiIs(result);
      mark(false);
      if (cmd.action !== "ai")
        say(
          cmd.action === "testAI"
            ? "Your key works, and the provider has this model. Hub didn't ask for a suggestion."
            : cmd.action === "removeKey"
              ? "The key is removed."
              : cmd.action === "storeKey"
                ? "The key is saved."
                : "The settings are saved.",
        );
    } else if (result.kind === "error") {
      say(
        result.reason === "cancelled"
          ? "Nothing was changed."
          : result.reason === "credential"
            ? "There's no key for this provider on the clipboard. Copy the key, then try again."
            : result.reason === "gone"
              ? "The provider no longer has this model, or your key can't use it. Enter another model and its prices, then save the settings."
              : result.reason === "provider"
                ? "The connection doesn't work. Check the model and your API key."
                : result.reason === "invalid"
                  ? "Check the model names, the prices and the limits."
                  : "That didn't work. Check your connection and that there's enough free disk space, then try again.",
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
    <fieldset
      className="workspace-body reading providers"
      disabled={busy}
      data-unsaved={dirty || undefined}
    >
      <p>
        An AI model can help you categorize projects, fill in their details, choose covers and find
        titles for issues. Hub shows you what it sends and asks first. Only for a title, pressing{" "}
        <b>Suggest a title</b> is enough. You don't need this for your agents.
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
              titles: data.has("titles"),
              details: data.has("details"),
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
          {(["enabled", "categories", "tags", "covers", "titles", "details"] as const).map((k) => (
            <label key={k} className="gate">
              <input name={k} type="checkbox" defaultChecked={s[k]} />
              {k === "enabled"
                ? "Use AI"
                : k === "categories"
                  ? "Suggest categories"
                  : k === "tags"
                    ? "Suggest tags"
                    : k === "covers"
                      ? "Suggest covers"
                      : k === "titles"
                        ? "Suggest titles for issues"
                        : "Suggest a project's details"}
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
            Daily request limit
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
            Daily budget (US cents)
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
          <b>Today, since midnight UTC</b>
          <p>
            {usage.count} {usage.count === 1 ? "request" : "requests"}, with {usage.input} input
            tokens and {usage.output} output tokens
          </p>
          <small>
            That's about {dollars(usage.micros)} US dollars
            {usage.unconfirmed > 0 &&
              `, with ${usage.unconfirmed} ${usage.unconfirmed === 1 ? "request" : "requests"} that Hub got no answer to`}
            .
          </small>
        </div>
        <small>
          Enter what the provider charges now, in US dollars for a million tokens. Hub only uses
          this to estimate the cost, so set a limit with the provider as well.
        </small>
        {(["OpenAI", "Claude"] as const).map((provider) => {
          const old = oldModel(provider, s[provider]);
          return (
            <article key={provider}>
              <div className="row">
                <b>{provider === "Claude" ? "Anthropic Claude" : "OpenAI"}</b>
                <small>{stored[provider] ? "Your key is saved" : "No key saved"}</small>
              </div>
              {old && (
                <div className="old-model">
                  <p>
                    {old.says} {old.now.model} costs {price(old.now.input)} US dollars for a million
                    input tokens and {price(old.now.output)} for a million output tokens.
                  </p>
                  <div className="actions">
                    <button
                      type="button"
                      disabled={dirty}
                      onClick={() =>
                        run({ action: "saveAI", settings: { ...s, [provider]: old.now } })
                      }
                    >
                      Use {old.now.model}
                    </button>
                  </div>
                </div>
              )}
              <div className="rates">
                <label>
                  Model
                  <input
                    name={provider}
                    maxLength={100}
                    required
                    defaultValue={s[provider].model}
                  />
                </label>
                {(["input", "output"] as const).map((k) => (
                  <label key={k}>
                    {k === "input" ? "Input token price" : "Output token price"}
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
                  {stored[provider] ? "Replace key" : "Paste key"}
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
          );
        })}
        <small>
          {secure
            ? "Copy a key before you press Paste key or Replace key, because Hub takes it from the clipboard. Hub keeps your keys encrypted for your user account."
            : "This computer can't keep a key safe, so Hub won't save one."}{" "}
          Without a saved key, you copy the key for each request, and Hub can't suggest titles. Turn
          off the clipboard's history and sync before you copy one. Testing the connection checks
          only the key and the model's name, and sends nothing about your projects.
        </small>
        <footer>
          <small role="status">
            {busy
              ? "Working…"
              : message || (dirty ? "Save your changes before you use the other buttons." : "")}
          </small>
          <button className="primary" type="submit">
            Save settings
          </button>
        </footer>
      </form>
    </fieldset>
  );
}
