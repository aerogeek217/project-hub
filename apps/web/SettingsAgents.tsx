import { type FormEvent, useContext, useState } from "react";
import type { AnsweringState } from "../../packages/contracts/approvals";
import {
  defaultHarnessPort,
  type HarnessSource,
  type HarnessState,
  harnessOn,
  type SessionApp,
} from "../../packages/contracts/harness";
import { copyText } from "./copy";
import { clock, Harness, lookoutSays, useSend } from "./Harness";
import { LinkSettings } from "./LinkSettings";
import { PerApp, Setting, Switch } from "./Setting";

/**
 * What the owner sets for agents, in Settings (PH-97): who has access, which sessions Hub shows
 * (ADR 0030), where permission requests are answered and links in a chat. Each counts at once.
 */
export function AgentSettings({
  access,
  links,
  open,
}: {
  /** How many agents have access, or undefined where Hub can't connect any. */
  access: number | undefined;
  /** Whether this Hub can open links from a chat. */
  links: boolean;
  open: (page: "access" | "sessions") => void;
}) {
  return (
    <div className="setting-list">
      {access !== undefined && (
        <>
          <Setting
            name="Access"
            says={
              access
                ? `${access} ${access === 1 ? "agent has" : "agents have"} access`
                : "No agent has access yet"
            }
          >
            <button type="button" className="soft" onClick={() => open("access")}>
              Manage access
            </button>
          </Setting>
          <Setting name="Sessions" says="What your agents are doing now">
            <button type="button" className="soft" onClick={() => open("sessions")}>
              View sessions
            </button>
          </Setting>
          <Sources />
        </>
      )}
      {links && <LinkSettings />}
    </div>
  );
}

/** What several apps can do, each with the apps that support it. The desktop says which those are. */
function Sources() {
  const { state, error } = useContext(Harness);
  if (!state)
    return <p role="status">{error ? "Hub can't read the sessions at the moment." : "Loading…"}</p>;
  return (
    <>
      <PerApp name="Show sessions from">
        {state.apps.map((app) => (
          <App
            key={app.id}
            app={app}
            source={state.sources.find((s) => s.local && s.id === app.id)}
          />
        ))}
        <Lookout state={state} />
      </PerApp>
      {state.answering && (
        <PerApp
          name="Answer permission requests in the Inbox"
          help={{
            label: "About permission requests",
            text: "What an agent asks you to allow also comes to your Inbox. While Hub is open, you can answer here or in the app, and the first answer counts. Before Hub allows a command, it shows you the command in a separate window. A request waits for nine minutes at most. Hub can only do this for the apps in this list.",
          }}
        >
          <Answering answering={state.answering} />
        </PerApp>
      )}
    </>
  );
}

/** An app whose sessions Hub reads from its files, or which tells Hub once the owner has set it up. */
function App({ app, source }: { app: SessionApp; source: HarnessSource | undefined }) {
  const { message, busy, send } = useSend();
  const [copied, setCopied] = useState("");
  // The steps are open for whoever has just turned it on.
  const [fresh, setFresh] = useState(false);
  const { id, name, on, about, folder, setup } = app;
  const off = setup ? "Needs a few lines in its settings." : folder && `Hub would read ${folder}.`;
  return (
    <Switch
      name={name}
      says={on ? source?.detail : off}
      help={{ label: `About sessions in ${name}`, text: about }}
      on={on}
      disabled={busy}
      set={(enabled) => {
        setCopied("");
        setFresh(enabled);
        void send(
          { type: "app", id, enabled },
          setup
            ? enabled
              ? `Now add the lines below to ${name}'s settings.`
              : `Hub has deleted what it knew about sessions in ${name}. It won't show new ones.`
            : enabled
              ? `Hub shows sessions from ${name} now.`
              : `Hub has stopped reading sessions from ${name}.`,
        );
      }}
    >
      <div className="setting-more">
        <p role="status">{copied || message}</p>
        {on && setup && (
          <>
            <details open={fresh}>
              <summary>Set up {name}</summary>
              <p>
                Do this once. Add these lines to <code>{setup.file}</code>, then restart {name}. If
                there is no such file, make one. If it has other hooks, keep them and add only the
                project-hub part. Hub never changes that file itself.
              </p>
              <figure className="commands" aria-label={`Lines for ${name}'s settings`}>
                <pre>{setup.lines}</pre>
              </figure>
              <button
                type="button"
                className="soft"
                onClick={() =>
                  setCopied(
                    copyText(setup.lines)
                      ? "The setup is copied. There's nothing secret in it."
                      : "Hub couldn't copy the setup. Select the lines and copy them yourself.",
                  )
                }
              >
                Copy setup
              </button>
              {setup.note && <p>{setup.note}</p>}
            </details>
            <details>
              <summary>Remove from {name}</summary>
              <p>Clear the checkbox above, and take the project-hub part out of that file again.</p>
            </details>
          </>
        )}
      </div>
    </Switch>
  );
}

/** Another program that Hub can read sessions from (ADR 0028). */
function Lookout({ state }: { state: HarnessState }) {
  const { message, busy, send } = useSend();
  const [port, setPort] = useState(String(state.port ?? defaultHarnessPort));
  const number = Number(port);
  const good = Number.isInteger(number) && number >= 1024 && number <= 65535;
  function save(e: FormEvent) {
    e.preventDefault();
    if (good && !busy)
      void send({ type: "configure", enabled: state.enabled, port: number }, "The port is saved.");
  }
  return (
    <Switch
      name="Agent Lookout"
      says={
        !state.enabled ? (
          "Another program, also for other computers."
        ) : state.state === "ok" ? (
          `Agent Lookout${state.version ? ` ${state.version}` : ""} answers on port ${state.port}. Hub last read from it at ${clock(state.checkedAt ?? Date.now())}.`
        ) : (
          <span className={`harness-state ${state.state}`}>
            {lookoutSays[state.state](state.port)}
          </span>
        )
      }
      help={{
        label: "About Agent Lookout",
        text: "Agent Lookout is another program. It can tell Hub about sessions in other programs and on other computers. It also reads what other programs write into its folder, so other agents can show up too. Hub saves nothing it reads from it.",
      }}
      on={state.enabled}
      disabled={busy}
      set={(enabled) =>
        void send(
          { type: "configure", enabled, port: state.port },
          enabled ? "Hub reads from Agent Lookout now." : "Hub has stopped reading from it.",
        )
      }
    >
      <div className="setting-more">
        <p role="status">{message}</p>
        {state.enabled && (
          <>
            {!good && (
              <p className="harness-state invalid">A port is a number from 1024 to 65535.</p>
            )}
            <form
              className="setting-form"
              data-unsaved={number === state.port ? undefined : ""}
              onSubmit={save}
            >
              <label>
                Port
                <input
                  inputMode="numeric"
                  value={port}
                  aria-invalid={!good}
                  onChange={(e) => setPort(e.target.value.trim())}
                />
              </label>
              <button
                type="submit"
                className="soft"
                disabled={busy || !good || number === state.port}
              >
                Save port
              </button>
              <button
                type="button"
                className="soft"
                disabled={busy || !harnessOn(state)}
                onClick={() => void send({ type: "refresh" }, "This is up to date.")}
              >
                Refresh
              </button>
            </form>
          </>
        )}
      </div>
    </Switch>
  );
}

/**
 * An app's permission requests (ADR 0036). Hub shows the commands for its plugin to copy, and never
 * runs them.
 */
function Answering({ answering }: { answering: AnsweringState }) {
  const { message, busy, send } = useSend();
  const [fresh, setFresh] = useState(false);
  const { app, enabled: on, problem } = answering;
  return (
    <Switch
      name={app}
      says={on ? undefined : "Needs Hub's plugin."}
      on={on}
      disabled={busy}
      set={(enabled) => {
        setFresh(enabled);
        void send(
          { type: "answering", enabled },
          enabled
            ? `Permission requests from ${app} now come to your Inbox.`
            : `They no longer come to your Inbox. ${app} asks you as usual.`,
        );
      }}
    >
      <div className="setting-more">
        <p role="status">{message}</p>
        {problem && <p className="harness-state invalid">{problem}</p>}
        {on && (
          <>
            <details open={fresh}>
              <summary>Install the plugin</summary>
              <p>
                Do this once. Copy these commands and run them in a terminal, since Hub never does
                that for you.
              </p>
              <figure className="commands" aria-label="Commands that install the plugin">
                <pre>{answering.install.join("\n")}</pre>
              </figure>
            </details>
            <details>
              <summary>Remove the plugin</summary>
              <figure className="commands" aria-label="Commands that remove the plugin">
                <pre>{answering.uninstall.join("\n")}</pre>
              </figure>
            </details>
          </>
        )}
      </div>
    </Switch>
  );
}
