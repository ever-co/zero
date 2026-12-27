/**
 * @ever-zero/plugin-self-building — derive the seed IA: the routes minimal seed data obviously implies.
 *
 * §14 genesis / FR-001: from a handful of content/ files + brand tokens + one or two intents,
 * derive the SMALL set of routes the data obviously implies — a directory index per declared
 * intent plus an entity page per content file — WITHOUT any human enumerating an app/ tree. The
 * output is DATA (a route manifest), never component code (Principle 1, NFR-001).
 *
 * Each derived route carries exactly {url, intent, groundingQuery, layout} and asserts NO facts:
 * the facts come from the grounding query at render time (Principle 5). The layout is a kit/island
 * REFERENCE (§9.2), not code.
 */

import type { LayoutRef, RouteManifestEntry, SeedData } from '../contracts.js';
import { normalizeIntent } from '../contracts.js';

/** Default kit for the genesis IA — the inert-HTML floor (`@ever-zero/kit-html`, §9.2). */
export const DEFAULT_KIT = 'html';
/** The island a directory-index layout references (a listing over a collection). */
export const DEFAULT_INDEX_ISLAND = 'directory-index';
/** The island an entity-page layout references (a detail view over one record). */
export const DEFAULT_ENTITY_ISLAND = 'entity-detail';

/**
 * Knobs for the deterministic genesis IA. All OPTIONAL with current-behavior defaults so existing
 * callers (and the pure `deriveSeedIA(seed)` signature) are unaffected; an override lets a host pick
 * a different kit or island vocabulary without forking the derivation (the model-assisted richer IA
 * is still the TODO(M1) seam below).
 */
export interface SeedIaOptions {
  /** The kit the derived layouts reference. Default {@link DEFAULT_KIT} (`html`). */
  kit?: string;
  /** The island a directory index references. Default {@link DEFAULT_INDEX_ISLAND}. */
  indexIsland?: string;
  /** The island an entity page references. Default {@link DEFAULT_ENTITY_ISLAND}. */
  entityIsland?: string;
}

/** A directory index layout: a listing island over a collection. */
function indexLayout(opts: Required<SeedIaOptions>): LayoutRef {
  return { kit: opts.kit, islands: [opts.indexIsland] };
}

/** An entity-page layout: a detail island over one record. */
function entityLayout(opts: Required<SeedIaOptions>): LayoutRef {
  return { kit: opts.kit, islands: [opts.entityIsland] };
}

/** Slugify a label/path into a stable, crawlable URL segment (Principle 11). */
export function slugify(raw: string): string {
  if (typeof raw !== 'string') return '';
  return normalizeIntent(raw)
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Strip a content path down to a stable entity slug (drops dir + extension). */
function contentSlug(contentPath: string): string {
  if (typeof contentPath !== 'string') return '';
  const base = contentPath.split(/[\\/]/).pop() ?? contentPath;
  const noExt = base.replace(/\.[^.]+$/, '');
  return slugify(noExt);
}

/**
 * Derive the seed IA route entries from seed data. Deterministic and pure: a directory index per
 * declared intent, plus an entity page per content file (parented under the first intent's index
 * so the IA is a connected graph, not orphans). Duplicate URLs are de-duplicated.
 *
 * This is the deterministic, creds-free FLOOR (the eager-on-bootstrap minimum, FR-018). The RICHER
 * model-assisted IA (faceted indexes, semantic grouping of content into multiple collections) is
 * realized as {@link deriveSeedIAWithModel} below — it slots a {@link SeedIaClassifier} in BEHIND this
 * function (returning the SAME `RouteManifestEntry[]` type) and falls back to exactly this floor when
 * no classifier is supplied or it proposes nothing.
 *
 * @param seed    the minimal seed data (content files, brand tokens, declared intents)
 * @param options optional kit/island overrides (defaults preserve current behavior)
 */
export function deriveSeedIA(seed: SeedData, options: SeedIaOptions = {}): RouteManifestEntry[] {
  const opts: Required<SeedIaOptions> = {
    kit: options.kit ?? DEFAULT_KIT,
    indexIsland: options.indexIsland ?? DEFAULT_INDEX_ISLAND,
    entityIsland: options.entityIsland ?? DEFAULT_ENTITY_ISLAND,
  };
  const entries: RouteManifestEntry[] = [];
  const seen = new Set<string>();

  const add = (entry: RouteManifestEntry): void => {
    if (seen.has(entry.url)) return;
    seen.add(entry.url);
    entries.push(entry);
  };

  // One directory index per declared intent (e.g. "a jobs directory" → /jobs).
  const intents = (seed.intents ?? []).length > 0 ? seed.intents : ['home'];
  for (const intent of intents) {
    const slug = slugify(intent) || 'home';
    const url = slug === 'home' ? '/' : `/${slug}`;
    add({
      url,
      intent,
      groundingQuery: intent,
      layout: indexLayout(opts),
      origin: 'genesis',
      status: 'active',
      indexing: 'index',
    });
  }

  // One entity page per content file, parented under the first intent's index.
  const parentSlug = slugify(intents[0] ?? 'home') || '';
  const parentPrefix = parentSlug && parentSlug !== 'home' ? `/${parentSlug}` : '';
  for (const contentPath of seed.content ?? []) {
    const slug = contentSlug(contentPath);
    if (!slug) continue;
    add({
      url: `${parentPrefix}/${slug}`,
      intent: `detail page for ${slug.replace(/-/g, ' ')}`,
      groundingQuery: slug.replace(/-/g, ' '),
      layout: entityLayout(opts),
      origin: 'genesis',
      status: 'active',
      indexing: 'index',
    });
  }

  return entries;
}

/* -------------------------------------------- M1: model-assisted faceted/semantic IA (realized) */

/**
 * One FACET of the seed IA — a semantic grouping the classifier discovered over the seed (e.g. for a
 * jobs directory: "remote", "engineering", "design"). Each facet becomes its OWN directory index under
 * the primary intent, and the content files it groups are parented under it. A facet asserts no facts:
 * its `label`/`groundingQuery` are shape (how the catalogue is organized), never a claim (FR-013).
 */
export interface SeedFacet {
  /** A human label for the facet (slugified into the index URL segment; Principle 11). */
  label: string;
  /**
   * The content slugs this facet groups (the {@link slugify}'d stems of the seed's content paths). A
   * content file MAY appear in more than one facet (faceted, not a strict tree) — the entity page is
   * still de-duplicated to ONE URL parented under its FIRST facet, while every facet index links it.
   */
  members: string[];
  /** Optional grounding query that backs the facet index (default: the facet label). Provenance only. */
  groundingQuery?: string;
}

/** The faceted grouping a {@link SeedIaClassifier} proposes over the seed (semantic IA, §14). */
export interface SeedFacetGrouping {
  /** The discovered facets (each becomes a directory index). Empty ⇒ fall back to the floor IA. */
  facets: SeedFacet[];
}

/**
 * The MODEL-ASSISTED IA seam (M1, realized): given the seed, propose a faceted/semantic grouping of the
 * content into multiple collections — the richer IA the deterministic floor cannot derive from filenames
 * alone. This package CONSUMES the classifier (CON-001); a deterministic fake satisfies it with no model
 * (creds-free), and {@link createOpenAIFacetClassifier} backs it with a real chat model when a key is
 * present. The output type is unchanged — {@link deriveSeedIAWithModel} turns a grouping into the SAME
 * `RouteManifestEntry[]` the floor emits.
 */
export interface SeedIaClassifier {
  /** Stable id for provenance. */
  readonly id: string;
  /** Propose a faceted grouping of the seed's content. MAY return no facets (⇒ floor fallback). */
  classify(seed: SeedData): Promise<SeedFacetGrouping>;
}

/** Map every content path to its entity slug (dropping un-sluggable paths), preserving order. */
function contentSlugs(seed: SeedData): string[] {
  const out: string[] = [];
  for (const p of seed.content ?? []) {
    const slug = contentSlug(p);
    if (slug) out.push(slug);
  }
  return out;
}

/**
 * Derive the RICHER, model-assisted seed IA (M1, realized): a directory index per declared intent (the
 * floor) PLUS a directory index per discovered FACET, with each content file parented under its first
 * facet and cross-linked from every facet that groups it. Falls back to exactly {@link deriveSeedIA}
 * (the deterministic floor) when no classifier is given, the classifier proposes no facets, or it
 * proposes facets that group none of the seed's actual content (so the model can only ENRICH the IA,
 * never strand it — FR-001/018).
 *
 * Like the floor, every derived entry carries exactly {url, intent, groundingQuery, layout} (+ origin/
 * status/indexing) and ASSERTS NO FACTS (Principle 5, NFR-001): faceting is SHAPE — how the catalogue is
 * organized — not truth. URLs are de-duplicated and slugified (stable + crawlable, Principle 11), and
 * the IA stays a connected graph (facets live under the primary intent's space; every entity page has a
 * parent). The classifier is async (it may call a model); the assembly is otherwise pure + deterministic
 * given the grouping (NFR-006).
 *
 * @param seed       the minimal seed data
 * @param classifier the faceting seam (a deterministic fake in tests; {@link createOpenAIFacetClassifier} live)
 * @param options    optional kit/island overrides (defaults preserve the floor's behavior)
 */
export async function deriveSeedIAWithModel(
  seed: SeedData,
  classifier?: SeedIaClassifier,
  options: SeedIaOptions = {},
): Promise<RouteManifestEntry[]> {
  const floor = deriveSeedIA(seed, options);
  if (!classifier) return floor;

  const opts: Required<SeedIaOptions> = {
    kit: options.kit ?? DEFAULT_KIT,
    indexIsland: options.indexIsland ?? DEFAULT_INDEX_ISLAND,
    entityIsland: options.entityIsland ?? DEFAULT_ENTITY_ISLAND,
  };

  let grouping: SeedFacetGrouping;
  try {
    grouping = await classifier.classify(seed);
  } catch {
    // A faceting failure must NEVER strand genesis — fall back to the deterministic floor (FR-018).
    return floor;
  }

  const knownSlugs = new Set(contentSlugs(seed));
  // Keep only facets that group at least one REAL content slug (the model can't invent members).
  const facets = (grouping.facets ?? [])
    .map((f) => ({
      label: f.label,
      groundingQuery: f.groundingQuery,
      members: [...new Set((f.members ?? []).map(slugify).filter((s) => knownSlugs.has(s)))],
    }))
    .filter((f) => slugify(f.label).length > 0 && f.members.length > 0);
  if (facets.length === 0) return floor; // nothing usable — the floor stands.

  const entries: RouteManifestEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: RouteManifestEntry): void => {
    if (seen.has(entry.url)) return;
    seen.add(entry.url);
    entries.push(entry);
  };

  // The primary intent's space anchors the faceted IA (a connected graph, never orphan facets).
  const intents = (seed.intents ?? []).length > 0 ? seed.intents : ['home'];
  const primarySlug = slugify(intents[0] ?? 'home') || 'home';
  const primaryPrefix = primarySlug && primarySlug !== 'home' ? `/${primarySlug}` : '';

  // 1) The floor's declared-intent indexes stay (the model ENRICHES, never replaces — additive).
  for (const intent of intents) {
    const slug = slugify(intent) || 'home';
    const url = slug === 'home' ? '/' : `/${slug}`;
    add({
      url,
      intent,
      groundingQuery: intent,
      layout: indexLayout(opts),
      origin: 'genesis',
      status: 'active',
      indexing: 'index',
    });
  }

  // 2) A directory index per discovered facet, under the primary intent's space.
  // 3) Each content file's entity page parented under its FIRST facet (de-duplicated to one URL).
  const placed = new Set<string>(); // entity slugs already given a canonical page
  for (const facet of facets) {
    const facetSlug = slugify(facet.label);
    const facetUrl = `${primaryPrefix}/${facetSlug}`;
    add({
      url: facetUrl,
      intent: `${facet.label} (${intents[0] ?? 'catalogue'})`,
      groundingQuery: facet.groundingQuery && facet.groundingQuery.length > 0 ? facet.groundingQuery : facet.label,
      layout: indexLayout(opts),
      origin: 'genesis',
      status: 'active',
      indexing: 'index',
    });
    for (const member of facet.members) {
      if (placed.has(member)) continue; // already has a canonical page under an earlier facet.
      placed.add(member);
      add({
        url: `${facetUrl}/${member}`,
        intent: `detail page for ${member.replace(/-/g, ' ')}`,
        groundingQuery: member.replace(/-/g, ' '),
        layout: entityLayout(opts),
        origin: 'genesis',
        status: 'active',
        indexing: 'index',
      });
    }
  }

  // 4) Any content the facets didn't group still gets a floor entity page (no stranded content).
  for (const slug of knownSlugs) {
    if (placed.has(slug)) continue;
    placed.add(slug);
    add({
      url: `${primaryPrefix}/${slug}`,
      intent: `detail page for ${slug.replace(/-/g, ' ')}`,
      groundingQuery: slug.replace(/-/g, ' '),
      layout: entityLayout(opts),
      origin: 'genesis',
      status: 'active',
      indexing: 'index',
    });
  }

  return entries;
}

/** The OpenAI chat endpoint the live facet classifier POSTs to (over `fetch`, no SDK — CON-001). */
export const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
/** A small, cheap chat model that returns JSON reliably (shared default with the eval judge). */
export const DEFAULT_FACET_MODEL = 'gpt-4o-mini';

/** Options for the OpenAI-backed facet classifier ({@link createOpenAIFacetClassifier}). */
export interface OpenAIFacetClassifierOptions {
  /** The API key. Default `process.env.OPENAI_API_KEY`. REQUIRED at call time (throws if absent). */
  apiKey?: string;
  /** The chat model. Default {@link DEFAULT_FACET_MODEL}. */
  model?: string;
  /** The endpoint. Default {@link OPENAI_CHAT_URL}. */
  endpoint?: string;
  /** Injected `fetch` (default global `fetch`) — lets a test stub the transport with no network. */
  fetchImpl?: typeof fetch;
}

/** Pull the first JSON object out of a model reply (tolerates code fences / surrounding prose). */
function parseJsonObject(text: string): Record<string, unknown> {
  const fenced = text.replace(/```json\s*|```/g, '');
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`seed-ia facet classifier: no JSON object in reply: ${text.slice(0, 120)}`);
  }
  return JSON.parse(fenced.slice(start, end + 1)) as Record<string, unknown>;
}

/**
 * Build a REAL {@link SeedIaClassifier} backed by an OpenAI chat model over `fetch` (no SDK — CON-001).
 * It asks the model to group the seed's content slugs into a small set of semantic FACETS for the
 * declared intent, then returns a {@link SeedFacetGrouping}. Robust to model noise: members the model
 * invents are dropped by {@link deriveSeedIAWithModel} (only real content slugs survive), and any
 * malformed reply degrades to NO facets (⇒ the deterministic floor stands). Throws only if no key is
 * resolvable at call time (the live test gates on `hasCred`, so this never fires in a creds-free run).
 */
export function createOpenAIFacetClassifier(
  options: OpenAIFacetClassifierOptions = {},
): SeedIaClassifier {
  const model = options.model ?? DEFAULT_FACET_MODEL;
  const endpoint = options.endpoint ?? OPENAI_CHAT_URL;
  const doFetch = options.fetchImpl ?? fetch;

  function resolveKey(): string {
    const k = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!k) throw new Error('createOpenAIFacetClassifier: no OPENAI_API_KEY available');
    return k;
  }

  return {
    id: `openai-facets:${model}`,
    async classify(seed: SeedData): Promise<SeedFacetGrouping> {
      const slugs = contentSlugs(seed);
      if (slugs.length === 0) return { facets: [] };
      const system =
        'You organize a small website catalogue into SEMANTIC FACETS (groupings) for navigation. ' +
        'Given the declared INTENT and a list of content SLUGS, propose 2-5 facets that group the ' +
        'slugs by meaning (e.g. by role, location, category). Use ONLY the provided slugs as members; ' +
        'a slug may appear in more than one facet. Reply with ONLY a JSON object: ' +
        '{"facets":[{"label":"...","members":["slug",...]}]}.';
      const user =
        `INTENT: ${(seed.intents ?? []).join(', ') || 'a catalogue'}\n` +
        `SLUGS:\n${slugs.map((s) => `- ${s}`).join('\n')}`;
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resolveKey()}` },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`seed-ia facet classifier ${res.status}: ${text.slice(0, 200)}`);
      }
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      if (typeof content !== 'string') return { facets: [] };
      const obj = parseJsonObject(content);
      const rawFacets = Array.isArray(obj.facets) ? obj.facets : [];
      const facets: SeedFacet[] = rawFacets
        .map((f) => {
          const rec = (f ?? {}) as Record<string, unknown>;
          const label = typeof rec.label === 'string' ? rec.label : '';
          const members = Array.isArray(rec.members)
            ? rec.members.filter((m): m is string => typeof m === 'string')
            : [];
          return { label, members };
        })
        .filter((f) => f.label.length > 0 && f.members.length > 0);
      return { facets };
    },
  };
}
