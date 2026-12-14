import { type Manifest, manifest } from "../contracts/operations";

export async function hash(value: unknown) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
}
export function proposeTool(kind: "words" | "characters"): Manifest {
  const words = kind === "words";
  return manifest.parse({
    schemaVersion: 1,
    id: `local.${kind}`,
    version: "1.0.0",
    name: `Count ${kind}`,
    kind: "custom",
    license: "Local use",
    source: "Project Hub generator v1",
    capabilities: [`text.${kind}`],
    adapter: `builtin.${kind}`,
    dependencies: [{ id: "text-runtime", version: "1.0.0" }],
    permissions: ["read:selected-artifact"],
    input: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: { text: { type: "string" } },
    },
    output: {
      type: "object",
      additionalProperties: false,
      required: ["count"],
      properties: { count: { type: "integer", minimum: 0 } },
    },
    examples: [{ input: { text: "Project Hub" }, output: { count: words ? 2 : 11 } }],
    validation: ["schema", "reference"],
    limits: { network: false, seconds: 1, outputBytes: 256 },
  });
}
export const implementations = {
  "builtin.words": "Split text at whitespace runs, discard empty tokens and count the rest.",
  "builtin.spaces": "Split text at individual spaces and count all fields.",
  "builtin.characters": "Iterate Unicode code points and count each one.",
  "builtin.image-metadata": "Unavailable. Requires an installed image adapter.",
};
export function executable(spec: Manifest) {
  return hash([spec.adapter, "1.0.0", measure.toString(), executeTool.toString()]);
}
export function measure(spec: Manifest, text: string) {
  switch (spec.adapter) {
    case "builtin.words":
      return text.split(/\s+/u).filter(Boolean).length;
    case "builtin.spaces":
      return text.split(" ").length;
    case "builtin.characters":
      return Array.from(text).length;
    default:
      throw Error("Unsupported adapter");
  }
}
export function reference(spec: Manifest, text: string) {
  return spec.capabilities[0] === "text.words"
    ? (text.match(/\S+/gu)?.length ?? 0)
    : [...text].length;
}
function matches(schema: Manifest["input"], data: Record<string, unknown>) {
  return (
    Object.keys(data).length === schema.required.length &&
    schema.required.every((k) => {
      const v = data[k],
        field = schema.properties[k];
      return field?.type === "string"
        ? typeof v === "string"
        : field?.type === "integer" &&
            typeof v === "number" &&
            Number.isSafeInteger(v) &&
            v >= (field.minimum ?? Number.MIN_SAFE_INTEGER);
    })
  );
}
export function executeTool(spec: Manifest, text: string) {
  const count = measure(spec, text);
  if (
    !matches(spec.input, { text }) ||
    !matches(spec.output, { count }) ||
    JSON.stringify({ count }).length > spec.limits.outputBytes
  )
    throw Error("Schema or size");
  return count;
}
export async function verifyTool(input: Manifest) {
  const spec = manifest.parse(input);
  const issues: string[] = [];
  for (const d of spec.dependencies)
    if (d.id !== "text-runtime" || d.version !== "1.0.0")
      issues.push(`Missing ${d.id}@${d.version}`);
  if (spec.kind === "commercial" || spec.kind === "AI")
    issues.push("External installation or model grants unavailable");
  if (spec.capabilities[0] === "image.inspect" || spec.adapter === "builtin.image-metadata")
    issues.push("Image adapter unavailable");
  if (spec.validation.join(",") !== "schema,reference")
    issues.push("Require schema and reference validation");
  if (issues.length) return issues;
  try {
    for (const row of spec.examples) {
      const text = row.input.text;
      if (
        typeof text !== "string" ||
        !matches(spec.input, row.input) ||
        !matches(spec.output, row.output) ||
        executeTool(spec, text) !== row.output.count
      )
        throw Error();
    }
    // Independent known-answer corpus. No tools can access project data in this check.
    for (const [text, words, chars] of [
      ["", 0, 0],
      ["two  words", 2, 10],
      ["☀️\t🌱", 2, 4],
    ] as const) {
      if (executeTool(spec, text) !== (spec.capabilities[0] === "text.words" ? words : chars))
        throw Error();
    }
  } catch {
    issues.push("Example, schema or independent fixture failed");
  }
  return issues;
}
