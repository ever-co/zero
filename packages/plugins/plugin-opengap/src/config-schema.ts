/**
 * @ever-zero/plugin-opengap — VENDORED ever.yml `opengap:` block schema + a focused validator (045, FR-013, P9).
 *
 * VENDORED — `docs/specs/045-opengap-recognition/contracts/opengap-recognition.schema.json` is
 * AUTHORITATIVE. Source code never reaches into `docs/specs/`; the schema JSON is mirrored here as a
 * string constant so the validator is offline + dependency-free (the repo has no JSON-Schema engine
 * in-stack — validation is structural, mirroring `@ever-zero/core`'s `layoutSchema` approach).
 *
 * REALITY-CHECK NOTE (repo rule): tasks.md T019 names a non-existent `agent-yaml-support.schema.json`;
 * the ACTUAL vendored contract is `opengap-recognition.schema.json` (the ever.yml `opengap:` block),
 * so THIS is what we validate against. All keys optional; secrets referenced BY NAME only (P9).
 */

/** The vendored ever.yml `opengap:` block schema (byte-faithful to the authoritative spec copy). */
export const openGapConfigSchemaJson = `{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://zero.ever.co/schemas/045/opengap-recognition.schema.json",
  "title": "ever.yml opengap: block (OpenGap standard recognition)",
  "type": "object",
  "additionalProperties": true,
  "properties": { "opengap": { "$ref": "#/$defs/openGapPluginConfig" } },
  "$defs": {
    "openGapPluginConfig": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "runMode": { "type": "string", "enum": ["native", "materialize", "standard-cli"], "default": "native" },
        "compliance": { "$ref": "#/$defs/compliance" },
        "secrets": { "type": "object", "additionalProperties": { "type": "string", "minLength": 1 } }
      }
    },
    "compliance": {
      "type": "object",
      "additionalProperties": false,
      "properties": { "enforce": { "type": "string", "enum": ["strict", "advisory"], "default": "advisory" } }
    }
  }
}`;

/** The result of validating an ever.yml `opengap:` block. */
export interface ConfigValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

const RUN_MODES = new Set(["native", "materialize", "standard-cli"]);
const ENFORCE = new Set(["strict", "advisory"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate the ever.yml top-level object's `opengap:` block against the vendored schema, STRUCTURALLY:
 * `additionalProperties:false` (unknown keys rejected), the `runMode`/`enforce` enums, and
 * secrets-BY-NAME (non-empty string env-var names only — P9). The block is OPTIONAL: an empty top-level
 * object (or absent `opengap`) is valid. Offline + deterministic.
 */
export function validateOpenGapConfigBlock(value: unknown): ConfigValidationResult {
  const errors: string[] = [];
  if (!isObject(value)) {
    return { ok: false, errors: ["the ever.yml root must be an object"] };
  }
  const block = value.opengap;
  if (block === undefined) return { ok: true, errors: [] }; // opt-in: absent is valid

  if (!isObject(block)) {
    return { ok: false, errors: ["`opengap` must be an object"] };
  }

  for (const key of Object.keys(block)) {
    if (key !== "runMode" && key !== "compliance" && key !== "secrets") {
      errors.push(`unknown key in opengap block (additionalProperties:false): \`${key}\``);
    }
  }

  if (block.runMode !== undefined) {
    if (typeof block.runMode !== "string" || !RUN_MODES.has(block.runMode)) {
      errors.push(`invalid runMode: must be one of native|materialize|standard-cli`);
    }
  }

  if (block.compliance !== undefined) {
    if (!isObject(block.compliance)) {
      errors.push("`opengap.compliance` must be an object");
    } else {
      for (const key of Object.keys(block.compliance)) {
        if (key !== "enforce") {
          errors.push(`unknown key in opengap.compliance (additionalProperties:false): \`${key}\``);
        }
      }
      const enforce = block.compliance.enforce;
      if (enforce !== undefined && (typeof enforce !== "string" || !ENFORCE.has(enforce))) {
        errors.push("invalid compliance.enforce: must be strict|advisory");
      }
    }
  }

  if (block.secrets !== undefined) {
    if (!isObject(block.secrets)) {
      errors.push("`opengap.secrets` must be an object of NAME -> env-var-name");
    } else {
      for (const [name, ref] of Object.entries(block.secrets)) {
        // P9: secrets BY NAME only — each value is a non-empty env-var NAME string, never a value.
        if (typeof ref !== "string" || ref.length === 0) {
          errors.push(`secret \`${name}\` must reference a non-empty env-var NAME (P9)`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
