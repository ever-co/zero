/**
 * The typed READ-VIEW over the one data definition (FR-001, FR-013, NFR-006).
 */

import { describe, expect, it } from 'vitest';
import {
  hasCollection,
  getCollection,
  collectionNames,
  filterableFields,
  collectionRoute,
} from '../src/data-definition.js';
import { careersDefinition } from './fixtures.js';

describe('data-definition view', () => {
  it('hasCollection is the FR-013 reject-unknown predicate', () => {
    expect(hasCollection(careersDefinition, 'jobs')).toBe(true);
    expect(hasCollection(careersDefinition, 'unicorns')).toBe(false);
  });

  it('getCollection returns the collection or undefined', () => {
    expect(getCollection(careersDefinition, 'jobs')?.name).toBe('jobs');
    expect(getCollection(careersDefinition, 'nope')).toBeUndefined();
  });

  it('collectionNames returns declared names in declaration order', () => {
    expect(collectionNames(careersDefinition)).toEqual(['jobs', 'about']);
  });

  it('filterableFields returns only the fields flagged filterable', () => {
    const names = filterableFields(careersDefinition, 'jobs').map((f) => f.name);
    expect(names).toEqual(['team', 'remote']);
  });

  it('filterableFields returns [] for an unknown collection (never throws)', () => {
    expect(filterableFields(careersDefinition, 'unknown')).toEqual([]);
  });

  it('collectionRoute is the stable /<name> convention (Principle 11, NFR-006)', () => {
    expect(collectionRoute('jobs')).toBe('/jobs');
    expect(collectionRoute('case-studies')).toBe('/case-studies');
  });
});
