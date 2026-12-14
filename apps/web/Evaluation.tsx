import type { Operations } from "../../packages/contracts/operations";
import type { Send } from "./Operations";
export function Evaluation({ data, send }: { data: Operations; send: Send }) {
  const pairs = data.tools
    .filter((t) => t.stage === "Active")
    .flatMap((base) =>
      data.tools
        .filter(
          (t) =>
            t !== base &&
            t.spec.id === base.spec.id &&
            t.spec.capabilities[0] === base.spec.capabilities[0],
        )
        .map((candidate) => ({ base, candidate })),
    );
  return (
    <>
      <h3>Compare versions</h3>
      <p>
        Replay six pinned Unicode and whitespace cases five times in isolation. A quality loss, cost
        increase or p95 above both 10 ms and five times baseline blocks activation.
      </p>
      {pairs.length === 0 && (
        <p>
          Activate a baseline, then register another version with the same tool ID and capability.
          Candidates can remain in quarantine.
        </p>
      )}
      <div className="actions">
        {pairs.map(({ base, candidate }) => (
          <button
            key={base.digest + candidate.digest}
            type="button"
            onClick={() =>
              send({ type: "evaluate", baseline: base.digest, candidate: candidate.digest })
            }
          >
            {base.spec.id} · Compare {base.spec.version} with {candidate.spec.version}
          </button>
        ))}
      </div>
      {data.evaluations
        .slice()
        .reverse()
        .map((e) => (
          <article key={e.at}>
            <b>{e.regression ? "Regression detected" : "No regression detected"}</b>
            {[e.before, e.after].map((s) => {
              const t = data.tools.find((t) => t.digest === s.digest);
              return (
                <div key={s.digest}>
                  <p>
                    {t?.spec.id} · {t?.spec.version} · {s.correct}/{s.total} correct · median{" "}
                    {s.median} µs · p95 {s.p95} µs · {s.cents}¢
                  </p>
                  {s.failures.length > 0 && <pre>Failed cases · {JSON.stringify(s.failures)}</pre>}
                </div>
              );
            })}
            <small>
              {new Date(e.at).toLocaleString()} · Fixture SHA-256 · {e.fixture}
            </small>
          </article>
        ))}
    </>
  );
}
