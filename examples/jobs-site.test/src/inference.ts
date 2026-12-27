/**
 * The §13.1 folder-role inference policy — the ONE net-new, load-bearing behavior this example pins
 * (FR-007, FR-008, CON-002). This is what makes "PDFs in → jobs site out" true at the inference
 * layer, not only behind an explicit marker.
 *
 * §13.1 (verbatim): "front-matter .md → a routed collection, prose/PDFs → a rag corpus by default,
 * OR a routed collection if an item schema is present or inferable (e.g. a folder of job PDFs becomes
 * a routed jobs/ collection via schema-first extraction, §24.3)." And: "Markers override inference."
 *
 * The inference ENGINE proper is owned by the data-repo/convention layer; this file implements the
 * policy SURFACE the example specifies and exercises. Implements contracts/inference-rule.ts.
 */

import type {
  FolderContents,
  FolderMarker,
  FolderRole,
  FolderRoleInference,
  InferencePolicy,
} from "./contracts.js";

/**
 * The "inferable" floor: how uniform the documents must be (every doc is the same kind of record)
 * before a documents folder routes to a collection rather than a RAG corpus.
 *
 * GOVERNANCE-decided (spec 033 Clarifications #1): the floor is CONSERVATIVE — a documents folder
 * flips to a routed collection only when its schema-uniformity is at least ~0.8 (>= 0.8 schema
 * uniformity); anything below stays a RAG corpus (the §13.1 default). Conservative on purpose: a
 * false "collection" is costlier (it asserts a record schema that is not really there) than a false
 * "rag" (which simply indexes the prose). Markers still override (§13.1). The strict comparison is
 * `uniformity >= INFERABLE_FLOOR` (see {@link jobsInferencePolicy.infer}).
 */
export const INFERABLE_FLOOR = 0.8;

/** The route a jobs collection mounts at — the recorded/overridable detail route (§13.1 `route:`). */
const DEFAULT_JOBS_ROUTE = "/jobs/:id";
/** The recorded item-schema marker path (the YAML mirror of the JSON Schema contract). */
const DEFAULT_ITEM_SCHEMA = "./job.schema.yaml";

/**
 * Estimate how confidently the documents share a uniform item schema. A real engine would sample the
 * documents and score field overlap against a candidate schema; here we use a transparent heuristic
 * over the document kinds so the decision is explainable and the §13.1 flip is exercised:
 *  - a caller-supplied `schemaUniformity` signal, when present, is used verbatim (clamped to [0,1])
 *  - any front-matter Markdown present → the schema is explicit in the front-matter → ~1.0
 *  - a homogeneous folder of PDFs/prose → likely one record type → high (0.9)
 *  - a folder mixing PDFs with unrelated `other` docs → likely a RAG corpus → low
 */
function estimateSchemaInferability(contents: FolderContents): number {
  // A measured uniformity (from the inference engine or a test) drives the flip directly.
  if (contents.schemaUniformity !== undefined) {
    return Math.min(1, Math.max(0, contents.schemaUniformity));
  }
  const kinds = contents.kinds;
  if (kinds.length === 0) return 0;
  if (kinds.includes("markdown-frontmatter")) return 1;

  const docKinds = kinds.filter((k) => k === "pdf" || k === "prose");
  const offTarget = kinds.filter((k) => k === "other").length;
  if (docKinds.length === 0) return 0; // no documents to infer a record schema from
  // Uniform documents → inferable; the more "other" noise, the lower the score.
  const uniform = docKinds.length / (docKinds.length + offTarget);
  return Math.round(uniform * 0.9 * 100) / 100;
}

/** Build the OVERRIDABLE marker the engine writes back so inference is never a hidden decision. */
function recordMarker(role: FolderRole, hasSchema: boolean): FolderMarker {
  if (role !== "collection") return { use: role };
  return {
    use: "collection",
    route: DEFAULT_JOBS_ROUTE,
    itemSchema: hasSchema ? DEFAULT_ITEM_SCHEMA : DEFAULT_ITEM_SCHEMA,
  };
}

/**
 * The inference policy (the rule this feature pins).
 *
 *  - front-matter Markdown present                       → 'collection' (zero-config)             §13.1
 *  - documents (pdf/prose) AND (marker.itemSchema present
 *      OR schemaInferability >= inferableFloor)          → 'collection' (schema-first extraction) §24.3
 *  - documents (pdf/prose) otherwise                     → 'rag'  (a RAG corpus, the default)      §13.1
 *  - images only                                         → 'assets'
 *
 * A marker (FolderMarker.use) ALWAYS overrides the inferred role (§13.1).
 */
export const jobsInferencePolicy: InferencePolicy = {
  inferableFloor: INFERABLE_FLOOR,

  infer(contents: FolderContents): FolderRoleInference {
    const marker = contents.marker;

    // 1) An explicit marker ALWAYS overrides inference (§13.1 "Markers override inference").
    if (marker?.use) {
      const role = marker.use;
      return {
        folder: contents.folder,
        role,
        source: "marker",
        ...(role === "collection"
          ? {
              itemSchema: marker.itemSchema ?? DEFAULT_ITEM_SCHEMA,
              route: marker.route ?? DEFAULT_JOBS_ROUTE,
            }
          : {}),
        recordedMarker: {
          use: role,
          ...(marker.route ? { route: marker.route } : {}),
          ...(marker.itemSchema ? { itemSchema: marker.itemSchema } : {}),
          ...(marker.describe ? { describe: marker.describe } : {}),
        },
      };
    }

    const kinds = contents.kinds;
    const hasMarkdown = kinds.includes("markdown-frontmatter");
    const hasDocuments = kinds.some((k) => k === "pdf" || k === "prose");
    const onlyImages =
      kinds.length > 0 && kinds.every((k) => k === "image");

    // 2) Front-matter Markdown → a routed collection, zero-config (§13.1).
    if (hasMarkdown) {
      return {
        folder: contents.folder,
        role: "collection",
        source: "inferred",
        itemSchema: DEFAULT_ITEM_SCHEMA,
        route: DEFAULT_JOBS_ROUTE,
        schemaInferability: 1,
        recordedMarker: recordMarker("collection", true),
      };
    }

    // 3) The §13.1 FLIP: documents with a present-or-inferable item schema → a routed collection
    //    (NOT a RAG corpus) via schema-first extraction (§24.3). This is the load-bearing rule.
    if (hasDocuments) {
      const inferability = estimateSchemaInferability(contents);
      const schemaPresent = Boolean(marker?.itemSchema);
      const inferable = inferability >= this.inferableFloor;
      if (schemaPresent || inferable) {
        return {
          folder: contents.folder,
          role: "collection",
          source: "inferred",
          itemSchema: marker?.itemSchema ?? DEFAULT_ITEM_SCHEMA,
          route: marker?.route ?? DEFAULT_JOBS_ROUTE,
          schemaInferability: inferability,
          recordedMarker: recordMarker("collection", schemaPresent),
        };
      }
      // Otherwise the §13.1 DEFAULT: a RAG corpus.
      return {
        folder: contents.folder,
        role: "rag",
        source: "inferred",
        schemaInferability: inferability,
        recordedMarker: recordMarker("rag", false),
      };
    }

    // 4) Images-only → assets; everything else → ignore.
    const role: FolderRole = onlyImages ? "assets" : "ignore";
    return {
      folder: contents.folder,
      role,
      source: "inferred",
      recordedMarker: recordMarker(role, false),
    };
  },
};
