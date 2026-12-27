/**
 * Standard-Schema validation seam (FR-012, §73.2).
 *
 * The kernel validates plugin options against the vendor-neutral Standard Schema
 * interface — any compliant validator works. We use a tiny in-test fake schema
 * (sync + async) rather than pulling in Zod, to test the kernel's own surface.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  validateOptions,
  isStandardSchema,
  loadConfigSchema,
  jsonSchemaToStandard,
  type StandardSchemaV1,
} from '../src/index.js';

/** Run a (possibly async) Standard Schema validation and normalize the result. */
async function runValidate<S extends StandardSchemaV1>(
  schema: S,
  input: unknown,
): Promise<StandardSchemaV1.Result<unknown>> {
  let r = schema['~standard'].validate(input);
  if (r instanceof Promise) r = await r;
  return r;
}

/** A minimal Standard Schema that accepts a string and rejects anything else. */
function stringSchema(opts: { async?: boolean } = {}): StandardSchemaV1<unknown, string> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value) {
        const result =
          typeof value === 'string'
            ? { value }
            : { issues: [{ message: 'expected string', path: ['root'] }] };
        return opts.async ? Promise.resolve(result) : result;
      },
    },
  };
}

describe('validateOptions (FR-012)', () => {
  it('returns ok:true with the parsed value on a valid input', async () => {
    const result = await validateOptions(stringSchema(), 'hello');
    expect(result).toEqual({ ok: true, value: 'hello' });
  });

  it('returns ok:false with mapped issues on an invalid input', async () => {
    const result = await validateOptions(stringSchema(), 123);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues[0].message).toBe('expected string');
      expect(result.issues[0].path).toEqual(['root']);
    }
  });

  it('awaits an async validator', async () => {
    const ok = await validateOptions(stringSchema({ async: true }), 'world');
    expect(ok).toEqual({ ok: true, value: 'world' });
    const bad = await validateOptions(stringSchema({ async: true }), null);
    expect(bad.ok).toBe(false);
  });
});

describe('isStandardSchema', () => {
  it('recognizes a conforming schema and rejects non-schemas', () => {
    expect(isStandardSchema(stringSchema())).toBe(true);
    expect(isStandardSchema({})).toBe(false);
    expect(isStandardSchema(null)).toBe(false);
    expect(isStandardSchema({ '~standard': {} })).toBe(false);
  });
});

describe('jsonSchemaToStandard (built-in JSON-Schema adapter, creds-free)', () => {
  it('returns a conforming Standard Schema for a JSON object schema', () => {
    const schema = jsonSchemaToStandard({ type: 'object' });
    expect(schema).toBeDefined();
    expect(isStandardSchema(schema)).toBe(true);
  });

  it('returns undefined when the parsed value is not a JSON object', () => {
    expect(jsonSchemaToStandard(42)).toBeUndefined();
    expect(jsonSchemaToStandard(null)).toBeUndefined();
    expect(jsonSchemaToStandard(['a'])).toBeUndefined();
  });

  it('validates type + required + nested properties and reports issue paths', async () => {
    const schema = jsonSchemaToStandard({
      type: 'object',
      required: ['name', 'port'],
      properties: {
        name: { type: 'string', minLength: 1 },
        port: { type: 'integer', minimum: 1, maximum: 65535 },
        nested: { type: 'object', properties: { flag: { type: 'boolean' } } },
      },
    })!;

    const ok = await runValidate(schema, { name: 'svc', port: 8080, nested: { flag: true } });
    expect(ok.issues).toBeUndefined();
    expect(ok.value).toEqual({ name: 'svc', port: 8080, nested: { flag: true } });

    const missing = await runValidate(schema, { name: 'svc' });
    expect(missing.issues?.map((i) => i.path)).toContainEqual(['port']);

    const wrongType = await runValidate(schema, { name: 5, port: 8080 });
    expect(wrongType.issues?.some((i) => Array.isArray(i.path) && i.path[0] === 'name')).toBe(true);

    const outOfRange = await runValidate(schema, { name: 'svc', port: 70000 });
    expect(outOfRange.issues?.some((i) => Array.isArray(i.path) && i.path[0] === 'port')).toBe(true);

    const nestedBad = await runValidate(schema, { name: 'svc', port: 1, nested: { flag: 'no' } });
    expect(nestedBad.issues?.map((i) => i.path)).toContainEqual(['nested', 'flag']);
  });

  it('enforces enum / const and validates array items', async () => {
    const schema = jsonSchemaToStandard({
      type: 'object',
      properties: {
        level: { enum: ['low', 'high'] },
        version: { const: 1 },
        tags: { type: 'array', items: { type: 'string' } },
      },
    })!;

    const ok = await runValidate(schema, { level: 'high', version: 1, tags: ['a', 'b'] });
    expect(ok.issues).toBeUndefined();

    const badEnum = await runValidate(schema, { level: 'mid' });
    expect(badEnum.issues?.some((i) => i.path?.[0] === 'level')).toBe(true);

    const badItem = await runValidate(schema, { tags: ['a', 2] });
    expect(badItem.issues?.map((i) => i.path)).toContainEqual(['tags', 1]);
  });

  it('validateOptions consumes the adapted schema end-to-end', async () => {
    const schema = jsonSchemaToStandard({ type: 'object', required: ['id'] })!;
    const ok = await validateOptions(schema, { id: 'x' });
    expect(ok.ok).toBe(true);
    const bad = await validateOptions(schema, {});
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.issues[0].path).toEqual(['id']);
  });
});

// The module-export fixtures below are dynamic-`import()`ed by `loadConfigSchema`.
// Under Vitest with coverage, those imports run through Vite, whose `server.fs.allow`
// is scoped to the project root — a file under the OS temp dir (os.tmpdir()) is
// OUTSIDE that allowlist and fails to load ("Failed to load url … Does the file
// exist?"). So the fixture dir MUST live inside the package (a tmp subdir of this
// test file's directory), which is within fs.allow. (The JSON fixtures use readFile,
// not import(), so they'd work either way; keeping them together keeps the test simple.)
const FIXTURE_BASE = dirname(fileURLToPath(import.meta.url));

describe('loadConfigSchema (real on-disk loader, creds-free)', () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(FIXTURE_BASE, 'tmp-schema-'));

    // A JSON Schema file.
    await writeFile(
      join(dir, 'ever.schema.json'),
      JSON.stringify({ type: 'object', required: ['token'], properties: { token: { type: 'string' } } }),
      'utf8',
    );

    // A malformed JSON Schema file (must throw, not silently disable validation).
    await writeFile(join(dir, 'broken.schema.json'), '{ not json', 'utf8');

    // A non-object JSON Schema (yields no usable schema → undefined).
    await writeFile(join(dir, 'scalar.schema.json'), '42', 'utf8');

    // A schema MODULE exporting a Standard-Schema object as `default`. A Zod
    // schema IS a StandardSchemaV1; here we use a hand-built equivalent so the
    // test needs no vendor dependency, exercising the exact same load path.
    await writeFile(
      join(dir, 'schema.mjs'),
      [
        'export default {',
        "  '~standard': {",
        '    version: 1,',
        "    vendor: 'test-module',",
        '    validate(value) {',
        "      return typeof value === 'string'",
        '        ? { value }',
        "        : { issues: [{ message: 'expected string', path: ['root'] }] };",
        '    },',
        '  },',
        '};',
      ].join('\n'),
      'utf8',
    );

    // A module exporting the schema under a named `schema` export instead.
    await writeFile(
      join(dir, 'named.mjs'),
      [
        'export const schema = {',
        "  '~standard': { version: 1, vendor: 'named', validate: (value) => ({ value }) },",
        '};',
      ].join('\n'),
      'utf8',
    );

    // A module that exports nothing schema-like (→ undefined, not a throw).
    await writeFile(join(dir, 'empty.mjs'), 'export const unrelated = 1;\n', 'utf8');
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('loads a JSON Schema file into a working Standard Schema', async () => {
    const schema = await loadConfigSchema('ever.schema.json', { baseDir: dir });
    expect(schema).toBeDefined();
    expect(isStandardSchema(schema)).toBe(true);
    const ok = await validateOptions(schema!, { token: 'abc' });
    expect(ok.ok).toBe(true);
    const bad = await validateOptions(schema!, {});
    expect(bad.ok).toBe(false);
  });

  it('resolves an absolute schema path without a baseDir', async () => {
    const schema = await loadConfigSchema(join(dir, 'ever.schema.json'));
    expect(isStandardSchema(schema)).toBe(true);
  });

  it('loads a module whose default export is a Standard Schema (the Zod loader path)', async () => {
    const schema = await loadConfigSchema('schema.mjs', { baseDir: dir });
    expect(isStandardSchema(schema)).toBe(true);
    const ok = await validateOptions(schema!, 'hello');
    expect(ok.ok).toBe(true);
    const bad = await validateOptions(schema!, 123);
    expect(bad.ok).toBe(false);
  });

  it('loads a module whose schema is a named export', async () => {
    const schema = await loadConfigSchema('named.mjs', { baseDir: dir });
    expect(isStandardSchema(schema)).toBe(true);
  });

  it('returns undefined when a module exposes no Standard Schema', async () => {
    await expect(loadConfigSchema('empty.mjs', { baseDir: dir })).resolves.toBeUndefined();
  });

  it('returns undefined for a JSON Schema file that is not an object schema', async () => {
    await expect(loadConfigSchema('scalar.schema.json', { baseDir: dir })).resolves.toBeUndefined();
  });

  it('throws on a malformed JSON Schema file (fails loudly, not silently)', async () => {
    await expect(loadConfigSchema('broken.schema.json', { baseDir: dir })).rejects.toThrow(
      /Malformed JSON Schema/,
    );
  });

  it('throws when the schema file does not exist', async () => {
    await expect(loadConfigSchema('missing.schema.json', { baseDir: dir })).rejects.toThrow();
  });
});
