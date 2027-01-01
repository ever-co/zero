/** 058 FR-026. A planner receives approved labels only, never the materialized document. */
export interface PageLayoutRequest {
  readonly prompt: string;
  readonly schema: ReturnType<typeof pageLayoutSchema>;
}

/** The document host validates the complete decision, including per-section permissions. */
export type PageLayoutPlanner = (request: PageLayoutRequest, signal?: AbortSignal) => Promise<unknown>;

export function pageLayoutSchema(ids: readonly string[]) {
  return {
    type: "object" as const, additionalProperties: false, required: ["sections"],
    properties: {
      sections: {
        type: "array" as const, minItems: ids.length, maxItems: ids.length,
        items: {
          type: "object" as const, additionalProperties: false, required: ["id", "format"],
          properties: {
            id: { type: "string" as const, enum: [...ids] },
            format: { type: "string" as const, enum: ["paragraphs", "bullets", "steps"] },
          },
        },
      },
    },
  };
}
