/**
 * A small default catalog so the kit registers a WORKING render engine out of the box.
 *
 * Feature 004-render-ir. This mirrors the doc's running careers-site example
 * (docs/specs/004-render-ir/contracts/catalog.schema.ts) — illustrative, but real and usable: a host
 * app normally supplies its own catalog via `defineCatalog`, and the kit's render engine binds to
 * whichever catalog the app passes. This default exists so `kitHtmlPlugin` has a non-empty engine
 * even before an app declares its kit.
 *
 * Zod is the default validator, exposed through Standard Schema — Zod schemas carry the
 * `~standard` property, so a `z.ZodType` is assignable to `StandardSchema` structurally.
 */

import { z } from "zod";
import type { StandardSchema } from "@ever-zero/core";
import { defineCatalog } from "./define-catalog.js";
import type { Catalog } from "./catalog.js";

/** Zod → StandardSchema bridge: a Zod schema already satisfies the `~standard` shape. */
function std(schema: z.ZodType): StandardSchema<unknown> {
  return schema as unknown as StandardSchema<unknown>;
}

/** The built-in careers catalog (illustrative running example, §43). */
export const defaultCatalog: Catalog = defineCatalog({
  id: "ever.kit.html.default",
  version: "1.0.0",
  components: {
    Hero: {
      name: "Hero",
      props: std(
        z.object({
          title: z.string(),
          subtitle: z.string().optional(),
        }),
      ),
    },
    JobsBoard: {
      name: "JobsBoard",
      interactive: true,
      props: std(
        z.object({
          heading: z.string(),
          filterable: z.boolean().default(false),
        }),
      ),
      slots: ["items"],
    },
    JobCard: {
      name: "JobCard",
      props: std(
        z.object({
          title: z.string(),
          location: z.string(),
          // Stable, crawlable URL (Constitution P11, NFR-004).
          href: z.string(),
        }),
      ),
    },
  },
  actions: {
    filterJobs: {
      name: "filterJobs",
      input: std(z.object({ query: z.string() })),
    },
  },
});
