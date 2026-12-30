# 0041 · Agent attribution in history and compact desktop replies

Accepted. Implemented in B47. Covers C03, A04 and H16, with ADRs 0027, 0032 and 0038.

An agent working through Hub reported two problems.

- **History said "Owner".** Every history entry recorded the owner as its actor, including entries made by agents through `issue`, `claim`, `progress`, `review` and the full-access `desktop` methods. Only the items an agent created named it, as their creator. Reading history, the owner could not tell their own edits from an agent's.
- **Replies repeated the project.** A full-access `desktop` call to `work` or `save` returned the whole project, with every history entry and note. After a few writes, each reply cost the agent more context than its work did, so the agent moved to the CLI client.

**Decision.**

- History entries gain `actor: "Agent"` and an `agent` name.
  - The name comes from the grant or session, so it is the name the owner approved, not one the agent chooses per call.
  - Entries from the scoped tools, and from the `desktop` methods `work` and `save`, name the agent.
  - The owner's own edits, accepted handoff notes and migrations keep `Owner` or `Migration`.
  - The contract requires a name exactly when the actor is `Agent`, and rejects control and format characters in it.
  - The app shows such entries as "Claude (agent)" in project history, documents and the inspector.
- A `desktop` reply that carries a project now carries only its ID, title, key and revision. A `work` reply also carries the item it touched: its ID, key, title, stage and lane. `project` still reads the whole project when an agent needs it, for example to keep every field when it saves.

**Schema 17.** No tables change, as with schema 16: the bump makes older binaries refuse history they cannot read. Upgrade backs up schemas 1–16 first. To downgrade, restore that snapshot with the matching binary.

**Tradeoff.** The other full-access `desktop` writes still record `Owner`: `plan`, `preferences`, `manageLocation`, `discover` and `destinations`. Most of them wait for the owner's confirmation in the Inbox, and the owner's decision is what the entry records. A folder or repository that an agent links without asking names the agent (ADR 0207). Their activity still shows the agent in Agents › Live activity. Entries written before schema 17 keep `Owner`. An agent that relied on the full project in a write reply must call `project` instead.

Roll back by restoring the pre-upgrade snapshot. Reverting the reply change alone needs no data change.
