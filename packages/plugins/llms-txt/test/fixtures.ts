/**
 * Shared test fixtures for @ever-zero/llms-txt.
 *
 * The careers-site `jobs`/`about` definition from the primary user story / §42, plus small
 * hand-rolled Standard-Schema validators so the tests carry NO validator vendor (a real site
 * authors these via Zod-via-Standard-Schema, Appendix L.3). All external/IO seams the plugin
 * reads through (`RepoContentSource`) are faked here in-test — no network, no fs, no real provider.
 */

import type { StandardSchemaV1 } from '@ever-zero/core';
import type {
  ContentSource,
  DataDefinition,
  RepoContent,
  SiteMeta,
} from '../src/types.js';
import type { RepoContentSource } from '../src/contribution.js';

/** A trivial Standard-Schema that accepts any non-empty string. */
export function stringSchema(): StandardSchemaV1<string, string> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value: unknown) =>
        typeof value === 'string' && value.length > 0
          ? { value }
          : { issues: [{ message: 'expected a non-empty string' }] },
    },
  };
}

/** A trivial Standard-Schema that accepts 'true' | 'false' and yields a boolean. */
export function booleanSchema(): StandardSchemaV1<string, boolean> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate: (value: unknown) =>
        value === 'true'
          ? { value: true }
          : value === 'false'
            ? { value: false }
            : { issues: [{ message: "expected 'true' or 'false'" }] },
    },
  };
}

/** The day-0 careers-site definition: a `jobs` collection + an `about` collection. */
export const careersDefinition: DataDefinition = (() => {
  const collections = [
    {
      name: 'jobs',
      fields: [
        { name: 'title', schema: stringSchema() },
        { name: 'team', schema: stringSchema(), filterable: true, description: 'owning team' },
        { name: 'remote', schema: booleanSchema(), filterable: true },
      ],
      guidance: 'Describe each open role plainly; never invent benefits or compensation.',
    },
    {
      name: 'about',
      fields: [{ name: 'body', schema: stringSchema() }],
    },
  ];
  return { collections, types: collections };
})();

/** A multi-word-name definition to exercise title-casing of synthesized entries. */
export const multiWordDefinition: DataDefinition = (() => {
  const collections = [
    { name: 'case-studies', fields: [{ name: 'title', schema: stringSchema() }] },
  ];
  return { collections, types: collections };
})();

export const exampleSite: SiteMeta = {
  title: 'Acme Robotics',
  description: 'open roles at Acme',
};

/**
 * A hand-authored repo view: an authored `jobs` collection landing fact (with description +
 * markdown body), a standalone `about` page, and two per-item job records — intentionally given
 * OUT-OF-ORDER `order` keys so the deterministic nav-order sort is actually exercised.
 */
export function authoredRepo(): RepoContent {
  const sources: ContentSource[] = [
    {
      title: 'About',
      route: '/about',
      description: 'what Acme does',
      kind: 'page',
      order: 1,
      markdown: 'Acme builds robots.',
    },
    {
      title: 'Jobs',
      route: '/jobs',
      description: 'open roles at Acme',
      kind: 'collection',
      collection: 'jobs',
      order: 0,
      markdown: 'Browse our open roles.',
    },
    {
      title: 'Frontend Engineer',
      route: '/jobs/frontend-engineer',
      kind: 'item',
      collection: 'jobs',
      order: 2,
      markdown: 'Build the human-facing site.',
    },
    {
      title: 'Robotics Engineer',
      route: '/jobs/robotics-engineer',
      kind: 'item',
      collection: 'jobs',
      order: 1,
      markdown: 'Design control systems.',
    },
  ];
  return { site: exampleSite, sources, dataSchema: careersDefinition };
}

/**
 * A fake `RepoContentSource` (the only external/IO seam the contribution reads through). It
 * records every load call so tests can assert the handler reads facts through the seam and
 * never touches the network or filesystem.
 */
export function fakeContentSource(repo: RepoContent): RepoContentSource & {
  loads: DataDefinition[];
} {
  const loads: DataDefinition[] = [];
  return {
    loads,
    load(def: DataDefinition): RepoContent {
      loads.push(def);
      return repo;
    },
  };
}
