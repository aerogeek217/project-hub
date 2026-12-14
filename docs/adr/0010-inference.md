# 0010 · Offline drafting and budget controls

Accepted for B08 and A01–A03.

Use per-task model selection, an injected adapter and a shared pure context planner. The free template and simulated Anthropic adapter are deterministic. Neither reads an API key. No network or fallback to a paid provider exists. The approved context is the first 500 characters of each selected field or current knowledge body plus its revision citation. Nothing is selected initially. Paths, attachments, arbitrary history, client credentials and document titles are outside the provider input. Keep draft responses in memory and write only after the owner selects Save.

Estimate tokens from serialized excerpt length divided by four, rounded up. The simulation reserves one cent per hundred estimated input tokens rounded up plus four cents for output. It bills one cent per two hundred estimated output tokens rounded up in addition to the input estimate. Unknown models fail closed. These figures are test values.

The owner combines the daily cap test and reservation in one SQLite write. Budget includes outstanding maximums and settled actuals for that UTC day. Reconcile once, including known partial usage on interruption. Charge the maximum when usage is unknown, invalid or interrupted by process exit. Only desktop startup with the single-instance lock recovers outstanding holds. Keep the ledger through backups. Project exports omit accounting. A restored older snapshot can rewind simulated usage, so this is unsuitable for live billing.

Schema 7 adds the ledger. To downgrade retain the updated profile and use a pre-migration snapshot with its matching binary. Later changes remain in the retained profile.

Before adding live calls, require a separate owner egress review, credential storage using Windows Credential Manager or user-bound DPAPI outside the catalog, secret redaction, verified provider pricing, cancellation and durable reconciliation independent of profile restore. No key entry UI until then.
