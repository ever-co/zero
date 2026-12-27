/**
 * ever-workspace registry validators — the rules the dashboard renders against (contracts/
 * workspace-registry.schema.ts).
 *
 * The ever-workspace repo is the ENTIRE store — no database (§67/§71.5). It is a REGISTRY, NOT A
 * VAULT (§45): it holds team settings + pointers to projects, never a project's content (FR-007).
 *
 * IMPLEMENTATION NOTE: the design's authoritative validators are Standard-Schema (Zod) shapes
 * (Appendix L.3). To keep this OPTIONAL plugin's dependency surface minimal and avoid coupling its
 * type-checking to a specific Zod major, the validators here are hand-rolled, dependency-free, and
 * return a `ParseResult<T>` mirroring the Standard-Schema success/issue split. They enforce the two
 * load-bearing invariants directly:
 *   - registry-not-vault: object schemas are STRICT — any unknown key (e.g. a `content` field) is
 *     an issue, so no project content can hide in a registry file.
 *   - secrets-never-in-YAML: a key that looks like a secret (token/secret/password/api*key) in
 *     ever.yml/team.yml/projects is rejected (Principle 9, NFR-005).
 *
 * TODO(M2): swap these for the shared Zod-via-Standard-Schema validators from
 * `docs/specs/019-ui-plugin/contracts/workspace-registry.schema.ts` once the framework pins a Zod major
 * and exposes the catalog; the `ParseResult` shape is the seam that keeps that swap local.
 */
import type {
  InferredSetup,
  Member,
  ProjectRegistryEntry,
  RepoPointer,
  Role,
  TeamConfig,
  WorkspaceConfig,
} from './model.js';

/** A single validation problem, with a dotted path to the offending value. */
export interface ParseIssue {
  readonly path: string;
  readonly message: string;
}

/** Standard-Schema-style result: either a typed value or a non-empty list of issues. */
export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: ParseIssue[] };

const ok = <T>(value: T): ParseResult<T> => ({ ok: true, value });
const fail = (issues: ParseIssue[]): ParseResult<never> => ({ ok: false, issues });

/** Keys that may never appear in a registry file — a secret must resolve by name, never inline. */
const SECRET_KEY_RE = /(token|secret|password|passwd|^api[-_ ]?key$|[-_]api[-_]?key$|credential)/i;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Reject any key on `obj` (at `path`) that is not in `allowed` — the `.strict()` rule. */
function unknownKeyIssues(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): ParseIssue[] {
  const issues: ParseIssue[] = [];
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      issues.push({
        path: path ? `${path}.${key}` : key,
        message: `unrecognized key "${key}" (registry files are strict — no project content or extra fields)`,
      });
    }
  }
  return issues;
}

/** Reject any secret-looking key anywhere in `obj` (recursively) — secrets-never-in-YAML. */
function secretKeyIssues(value: unknown, path: string): ParseIssue[] {
  const issues: ParseIssue[] = [];
  if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      const childPath = path ? `${path}.${key}` : key;
      if (SECRET_KEY_RE.test(key)) {
        issues.push({
          path: childPath,
          message: `secret-looking key "${key}" is not allowed in a workspace file — reference secrets by name via the auth/secrets provider`,
        });
      }
      issues.push(...secretKeyIssues(child, childPath));
    }
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => issues.push(...secretKeyIssues(item, `${path}[${i}]`)));
  }
  return issues;
}

/**
 * A field-extraction outcome: either a definite `value` (and no issues) or `value: undefined` with a
 * non-empty `issues` list. The discriminated `ok` flag lets callers narrow `value` to a definite
 * string WITHOUT a non-null assertion.
 */
type FieldResult<T> =
  | { readonly ok: true; readonly value: T; readonly issues: readonly [] }
  | { readonly ok: false; readonly value?: undefined; readonly issues: ParseIssue[] };

function requireString(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  { minLength = 1 } = {},
): FieldResult<string> {
  const raw = obj[key];
  if (typeof raw !== 'string') {
    return { ok: false, issues: [{ path: `${path}.${key}`, message: `expected string` }] };
  }
  if (raw.length < minLength) {
    return {
      ok: false,
      issues: [{ path: `${path}.${key}`, message: `must be at least ${minLength} char(s)` }],
    };
  }
  return { ok: true, value: raw, issues: [] };
}

/**
 * Parse an OPTIONAL nested object of known string keys (e.g. `render`/`deploy`). Returns `undefined`
 * when the field is absent, the validated sub-object otherwise. Unknown keys are rejected (strict),
 * and any non-string value for a listed key is silently skipped (matching the prior per-field code).
 */
function parseOptionalStringObject<K extends string>(
  input: unknown,
  keys: readonly K[],
  path: string,
  issues: ParseIssue[],
): Partial<Record<K, string>> | undefined {
  if (input === undefined) return undefined;
  if (!isPlainObject(input)) {
    issues.push({ path, message: 'expected an object' });
    return undefined;
  }
  issues.push(...unknownKeyIssues(input, keys, path));
  const out: Partial<Record<K, string>> = {};
  for (const key of keys) {
    const v = input[key];
    if (typeof v === 'string') out[key] = v;
  }
  return out;
}

const ROLES: readonly Role[] = ['owner', 'admin', 'member', 'viewer'];

// --- RepoPointer -------------------------------------------------------------

export function parseRepoPointer(input: unknown, path = 'dataRepo'): ParseResult<RepoPointer> {
  if (!isPlainObject(input)) return fail([{ path, message: 'expected an object' }]);
  const issues: ParseIssue[] = unknownKeyIssues(input, ['host', 'owner', 'repo', 'ref'], path);

  const owner = requireString(input, 'owner', path);
  const repo = requireString(input, 'repo', path);
  issues.push(...owner.issues, ...repo.issues);

  const host = typeof input['host'] === 'string' && input['host'] ? input['host'] : 'github';
  if (input['ref'] !== undefined && typeof input['ref'] !== 'string') {
    issues.push({ path: `${path}.ref`, message: 'expected string' });
  }

  if (issues.length || !owner.ok || !repo.ok) return fail(issues);
  const pointer: RepoPointer = { host, owner: owner.value, repo: repo.value };
  if (typeof input['ref'] === 'string') pointer.ref = input['ref'];
  return ok(pointer);
}

// --- ever.yml (WorkspaceConfig) ---------------------------------------------

export function parseWorkspaceConfig(input: unknown): ParseResult<WorkspaceConfig> {
  if (!isPlainObject(input)) return fail([{ path: '', message: 'ever.yml must be a YAML mapping' }]);
  const issues: ParseIssue[] = [
    ...unknownKeyIssues(input, ['team', 'defaults'], ''),
    ...secretKeyIssues(input, ''),
  ];

  const team = requireString(input, 'team', 'ever.yml');
  issues.push(...team.issues);

  let defaults: WorkspaceConfig['defaults'];
  if (input['defaults'] !== undefined) {
    if (!isPlainObject(input['defaults'])) {
      issues.push({ path: 'ever.yml.defaults', message: 'expected an object' });
    } else {
      const d = input['defaults'];
      issues.push(...unknownKeyIssues(d, ['deployTarget', 'visibility', 'renderer'], 'ever.yml.defaults'));
      if (d['visibility'] !== undefined && d['visibility'] !== 'public' && d['visibility'] !== 'private') {
        issues.push({ path: 'ever.yml.defaults.visibility', message: 'expected "public" | "private"' });
      }
      defaults = {};
      if (typeof d['deployTarget'] === 'string') defaults.deployTarget = d['deployTarget'];
      if (d['visibility'] === 'public' || d['visibility'] === 'private') defaults.visibility = d['visibility'];
      if (typeof d['renderer'] === 'string') defaults.renderer = d['renderer'];
    }
  }

  if (issues.length || !team.ok) return fail(issues);
  const config: WorkspaceConfig = { team: team.value };
  if (defaults) config.defaults = defaults;
  return ok(config);
}

// --- team.yml (TeamConfig) ---------------------------------------------------

export function parseTeamConfig(input: unknown): ParseResult<TeamConfig> {
  if (!isPlainObject(input)) return fail([{ path: '', message: 'team.yml must be a YAML mapping' }]);
  const issues: ParseIssue[] = [
    ...unknownKeyIssues(input, ['members'], ''),
    ...secretKeyIssues(input, ''),
  ];

  const rawMembers = input['members'];
  if (!Array.isArray(rawMembers) || rawMembers.length < 1) {
    issues.push({ path: 'team.yml.members', message: 'expected a non-empty array of members' });
    return fail(issues);
  }

  const members: Member[] = [];
  rawMembers.forEach((raw, i) => {
    const p = `team.yml.members[${i}]`;
    if (!isPlainObject(raw)) {
      issues.push({ path: p, message: 'expected an object' });
      return;
    }
    issues.push(...unknownKeyIssues(raw, ['handle', 'role'], p));
    const handle = requireString(raw, 'handle', p);
    issues.push(...handle.issues);
    const role = raw['role'];
    const validRole = ROLES.includes(role as Role);
    if (!validRole) {
      issues.push({ path: `${p}.role`, message: `expected one of ${ROLES.join(' | ')}` });
    }
    if (handle.ok && validRole) {
      members.push({ handle: handle.value, role: role as Role });
    }
  });

  if (issues.length) return fail(issues);
  return ok({ members });
}

// --- projects/<name>.yml (ProjectRegistryEntry) ------------------------------

function parseInferredSetup(input: unknown, path: string): { value: InferredSetup; issues: ParseIssue[] } {
  if (input === undefined) return { value: {}, issues: [] };
  if (!isPlainObject(input)) return { value: {}, issues: [{ path, message: 'expected an object' }] };
  const issues = unknownKeyIssues(input, ['seededFrom', 'notes'], path);
  const value: InferredSetup = {};
  const seeded = input['seededFrom'];
  if (seeded !== undefined) {
    if (seeded === 'template' || seeded === 'prompt' || seeded === 'import') value.seededFrom = seeded;
    else issues.push({ path: `${path}.seededFrom`, message: 'expected "template" | "prompt" | "import"' });
  }
  if (input['notes'] !== undefined) {
    if (typeof input['notes'] === 'string') value.notes = input['notes'];
    else issues.push({ path: `${path}.notes`, message: 'expected string' });
  }
  return { value, issues };
}

export function parseProjectEntry(input: unknown): ParseResult<ProjectRegistryEntry> {
  if (!isPlainObject(input)) return fail([{ path: '', message: 'a project entry must be a YAML mapping' }]);
  const issues: ParseIssue[] = [
    // .strict() here is what enforces registry-not-vault: a stray `content` key is rejected.
    ...unknownKeyIssues(input, ['name', 'dataRepo', 'setup', 'render', 'deploy'], ''),
    ...secretKeyIssues(input, ''),
  ];

  const name = requireString(input, 'name', 'project');
  issues.push(...name.issues);

  let dataRepo: RepoPointer | undefined;
  const repoResult = parseRepoPointer(input['dataRepo'], 'project.dataRepo');
  if (repoResult.ok) dataRepo = repoResult.value;
  else issues.push(...repoResult.issues);

  const setup = parseInferredSetup(input['setup'], 'project.setup');
  issues.push(...setup.issues);

  const render = parseOptionalStringObject(input['render'], ['renderer'], 'project.render', issues);
  const deploy = parseDeployBlock(input['deploy'], 'project.deploy', issues);

  if (issues.length || !name.ok || !dataRepo) return fail(issues);
  const entry: ProjectRegistryEntry = { name: name.value, dataRepo, setup: setup.value };
  if (render) entry.render = render;
  if (deploy) entry.deploy = deploy;
  return ok(entry);
}

// --- deploy block: 052-domains ADDITIVE widening (FR-012, FR-021, NFR-004) ----

/**
 * The accepted-key set for a project entry's `deploy` block. 052-domains widens the historical
 * `['target','domain']` allow-list WITH `'domains'` — ADDITIVE ONLY: the legacy single-string
 * `domain` stays valid and honored (improve-never-remove). The strict rule still rejects any OTHER
 * key (registry-not-vault — a stray `content` key is rejected).
 */
export const PROJECT_DEPLOY_KEYS = ['target', 'domain', 'domains'] as const;

/**
 * A registry-grade FQDN check for `deploy.domains` entries: lowercase, dotted, alphanumeric/hyphen
 * labels (punycode `xn--` form included). Dependency-free by design (the full normalizer lives in
 * @ever-zero/core `normalizeDomainName`; the registry only needs to REJECT a non-FQDN, not normalize —
 * validation is an issue, never a silent drop; 052 registry contract I2).
 */
const REGISTRY_FQDN_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * Parse the WIDENED `deploy` block: `target`/`domain` strings (unchanged) + the NEW
 * `domains?: string[]` of unique, normalized FQDNs (052 FR-008/FR-012). Unknown keys are rejected
 * (strict — registry-not-vault); a non-FQDN or duplicate entry is a validation ISSUE, never a
 * silent drop. Returns `undefined` when the field is absent.
 */
function parseDeployBlock(
  input: unknown,
  path: string,
  issues: ParseIssue[],
): ProjectRegistryEntry['deploy'] | undefined {
  if (input === undefined) return undefined;
  if (!isPlainObject(input)) {
    issues.push({ path, message: 'expected an object' });
    return undefined;
  }
  issues.push(...unknownKeyIssues(input, PROJECT_DEPLOY_KEYS, path));
  const out: NonNullable<ProjectRegistryEntry['deploy']> = {};
  if (typeof input['target'] === 'string') out.target = input['target'];
  if (typeof input['domain'] === 'string') out.domain = input['domain'];
  const rawDomains = input['domains'];
  if (rawDomains !== undefined) {
    if (!Array.isArray(rawDomains)) {
      issues.push({ path: `${path}.domains`, message: 'expected an array of domain names' });
    } else {
      const domains: string[] = [];
      const seen = new Set<string>();
      rawDomains.forEach((raw, i) => {
        const p = `${path}.domains[${i}]`;
        if (typeof raw !== 'string') {
          issues.push({ path: p, message: 'expected string' });
          return;
        }
        const name = raw.trim().toLowerCase();
        if (!REGISTRY_FQDN_RE.test(name)) {
          issues.push({ path: p, message: `"${raw}" is not a normalized FQDN` });
          return;
        }
        if (seen.has(name)) {
          issues.push({ path: p, message: `duplicate domain "${name}"` });
          return;
        }
        seen.add(name);
        domains.push(name);
      });
      out.domains = domains;
    }
  }
  return out;
}

/**
 * The BINDING legacy-union helper (052 FR-021, NORMATIVE — not a clarification): the de-duplicated
 * union of the legacy single `deploy.domain` and the new `deploy.domains` list is a project's
 * attached-domains set. A legacy-only `deploy.domain` entry is ALWAYS counted and never lost
 * (guards the read-merge drop-regression; platform 032's read-merge must likewise preserve it).
 * Names compare case-insensitively (lowercased); order = legacy first, then the list order.
 */
export function attachedDomainsOf(
  deploy: { domain?: string; domains?: readonly string[] } | undefined,
): ReadonlyArray<string> {
  if (!deploy) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string | undefined): void => {
    if (typeof raw !== 'string') return;
    const name = raw.trim().toLowerCase();
    if (name.length === 0 || seen.has(name)) return;
    seen.add(name);
    out.push(name);
  };
  push(deploy.domain); // the legacy value is always counted (FR-021, NFR-004)
  for (const name of deploy.domains ?? []) push(name);
  return out;
}

/** Throw a single readable error from a failed parse (used at call sites that want to fail fast). */
export function expectValid<T>(result: ParseResult<T>, what: string): T {
  if (result.ok) return result.value;
  const lines = result.issues.map((i) => `  • ${i.path || '<root>'}: ${i.message}`).join('\n');
  throw new Error(`Invalid ${what}:\n${lines}`);
}
