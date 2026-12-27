/**
 * Contract sketch: a sample catalog (Zod via Standard Schema) + a sample plain-JSON IR plan
 * that validates against it. Feature 004-render-ir.
 *
 * Demonstrates the chain: defineCatalog -> catalog.prompt() guardrail -> JSON IR -> validate.
 * Zod is the default validator, kept swappable via Standard Schema (Appendix L.3 Table 36;
 * Constitution P3 "a Zod/Standard-Schema grammar"). The IR is plain JSON and framework-agnostic
 * (§58 "the IR is plain JSON — the same plan can be handed to any renderer"; FR-003, FR-007).
 *
 * AS SHIPPED (additive): this sketch imports `defineCatalog` from the sibling contract file; in the
 * real code `defineCatalog` is exported from `@ever-zero/kit-html` and a built-in copy of this exact
 * careers catalog ships as `defaultCatalog` (`src/catalog/default-catalog.ts`). The shipped
 * `defineCatalog` additionally REQUIRES each component/action key to equal its `name` and rejects
 * reserved keys (`__proto__`/`constructor`/`prototype`) — both already true of the catalog below, so
 * this sketch validates unchanged. `ComponentDef` also gained an optional `a11y` field (NFR-004).
 */

import { z } from 'zod';
import { defineCatalog } from './render-engine.contract';
import type { UIPlan } from './render-engine.contract';

/* --------------------------------------------------------------- sample catalog */
// A minimal careers-site kit (illustrative — the doc's running example is a careers site, §43).

export const careersCatalog = defineCatalog({
  id: 'ever.kit.careers',
  version: '1.0.0',
  components: {
    Hero: {
      name: 'Hero',
      props: z.object({
        title: z.string(),
        subtitle: z.string().optional(),
      }),
    },
    JobsBoard: {
      name: 'JobsBoard',
      interactive: true, // may carry an InteractivityMark (FR-011)
      props: z.object({
        heading: z.string(),
        filterable: z.boolean().default(false),
      }),
      slots: ['items'],
    },
    JobCard: {
      name: 'JobCard',
      props: z.object({
        title: z.string(),
        location: z.string(),
        href: z.string(), // stable, crawlable URL (Constitution P11, NFR-004)
      }),
    },
  },
  actions: {
    filterJobs: {
      name: 'filterJobs',
      input: z.object({ query: z.string() }),
    },
  },
});

/* --------------------------------------------------------------- guardrail */
// catalog.prompt() yields the generation guardrail that enumerates EXACTLY these components
// and their typed props, and nothing outside the catalog (FR-002, NFR-001).
export const guardrail = careersCatalog.prompt();

/* --------------------------------------------------------------- sample VALID IR plan */
// Plain JSON; the Agent emits this constrained to the catalog. Only JobsBoard is hydrated.
export const validPlan: UIPlan = {
  catalogId: 'ever.kit.careers',
  catalogVersion: '1.0.0',
  meta: { intent: 'careers.index', dataVersion: 'git:abc1234', seed: '0' },
  root: {
    component: 'Hero',
    props: { title: 'Join Acme', subtitle: 'We are hiring' },
    children: [
      {
        component: 'JobsBoard',
        props: { heading: 'Open roles', filterable: true },
        interactivity: [{ kind: 'event', action: 'filterJobs' }], // islands hydration (FR-011)
        children: [
          {
            component: 'JobCard',
            props: { title: 'Staff Engineer', location: 'Remote', href: '/jobs/staff-eng' },
            bindings: [{ prop: 'title', source: 'content/jobs/staff-eng.md#title' }], // grounded (P5)
          },
        ],
      },
    ],
  },
};

/* --------------------------------------------------------------- sample INVALID plan */
// References a component NOT in the catalog -> MUST be rejected at validation (FR-004, rule R1).
export const offCatalogPlan: UIPlan = {
  catalogId: 'ever.kit.careers',
  catalogVersion: '1.0.0',
  root: {
    component: 'CarouselOfDoom', // not in careersCatalog.components -> REJECT
    props: {},
  },
};

/* --------------------------------------------------------------- sample PARTIAL (streaming) plan */
// A half-arrived JobsBoard: known fields render; the node MUST NOT block siblings (FR-006, R4).
export const partialPlan: UIPlan = {
  catalogId: 'ever.kit.careers',
  catalogVersion: '1.0.0',
  root: {
    component: 'JobsBoard',
    props: { heading: 'Open roles' }, // `filterable` not yet arrived
    _partial: true,
  },
};
