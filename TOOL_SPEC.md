# Tool registry proposal

Target C05, T01–T02 and P02. C05 implements only the fixed file check described below. T01–T02 support the closed local profile in [ADR 0013](docs/adr/0013-operations.md). The example below may be quarantined. External execution remains a proposal. A tool is an executable capability. A skill is reviewed guidance with declared inputs, expected evidence and permitted tool references. Neither confers authority.

## Illustrative registry record

```json
{
  "schemaVersion": 1,
  "id": "example.inspect-image",
  "version": "1.0.0",
  "name": "Read image dimensions",
  "kind": "open-source",
  "license": "MIT",
  "source": "fixture",
  "capabilities": ["image.inspect"],
  "adapter": "builtin.image-metadata",
  "dependencies": [{"id":"image-decoder","version":"1.0.0"}],
  "permissions": ["read:selected-artifact"],
  "input": {"type":"object","required":["image"],"properties":{"image":{"type":"string"}},"additionalProperties":false},
  "output": {"type":"object","required":["width"],"properties":{"width":{"type":"integer","minimum":1}},"additionalProperties":false},
  "examples":[{"input":{"image":"fixture-square"},"output":{"width":32}}],
  "validation":["schema","fixture-square-width"],
  "limits":{"seconds":5,"outputBytes":4096,"network":false}
}
```

Validate JSON Schema 2020-12 locally with no remote references. Reject unknown major versions, duplicate IDs at an existing version, missing dependencies and unsupported permissions. Kinds include commercial, open-source, AI and custom. Compute an immutable content digest at registration. Record publisher, origin, platform, install evidence, license restrictions and executable digest separately. Commercial tools require a user-provided installation. AI tools use the same budget and context controls as inference.

## Lifecycle

1. Discover metadata into quarantine. Never evaluate embedded commands. Compare against known capabilities and deterministic alternatives before requesting inference.
2. For gaps, propose an implementation with tests and constraints. Review source, provenance and dependencies separately. Validate in an isolated fixture before activation. A version change requires revalidation.
3. Resolve an allowlisted adapter and validated inputs. Show tool identity, resolved absolute executable, arguments, working directory, readable and writable paths, network destinations, cost and duration. Reject machinery control and unenforceable grants.
4. Bind a single-use expiring approval to actor, project, version, digest, normalized inputs and effects. Recheck identity and permissions immediately before starting. Cancel or deny leaves no process.
5. Use an argument vector without a shell, minimal environment, restricted workspace, bounded logs, timeout and child-tree termination. Treat output as untrusted even on success. Verify output schema and independent criteria before making artifacts available. Record attempts and redacted diagnostics.

Named project launches use a separate schemaVersion 1 manifest with a launches array of unique name, adapter ID, argv array and relative working directory. Resolve under an approved root, reject absolute paths and escapes, show local versus manifest origins, and block name conflicts until resolved. Local definitions follow identical execution policy. Never persist trust in the repository.

## Implemented C05 adapter

See README for a complete version 1 example. The only adapter is builtin.check-files with 1–12 file names in argv. Use 1–32 definitions per manifest. cwd accepts a single dot or slash-separated relative segments. File names and segments use ASCII letters, digits, dots, underscores, hyphens and internal spaces. Reject unknown fields, device names, traversal, absolute paths, duplicate names and unknown versions. Import is atomic. A new import cannot replace an active name. Remove the prior definition explicitly. See ADR 0007 for execution limits.
