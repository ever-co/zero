/** 063 FR-023–025. Reviewed extensions contribute local tools to the host catalog. */
import { createHash } from "node:crypto";
import type { CatalogEntry, NativeComposition, TurnContext } from "./composition.js";
import { selectionPrefix } from "./selection.js";

export interface ToolMountId {
  readonly name: string;
  readonly extension: string;
  readonly revision: string;
}

export interface MountedToolContext extends ToolMountId {
  readonly statePrefix: string;
  readonly signal: AbortSignal;
}

type Actor = Pick<TurnContext, "scope" | "sessionId" | "turnId" | "signal">;

export interface ToolMount extends ToolMountId {
  /** Check live membership for this instance. This never grants a tool call. */
  enabled(caller: Actor, id: ToolMountId): boolean | Promise<boolean>;
  load(instance: MountedToolContext):
    readonly Omit<CatalogEntry, "namespace">[] | Promise<readonly Omit<CatalogEntry, "namespace">[]>;
}

function fail(): never { throw new Error("Tool extension unavailable"); }
function segment(s: string) { return typeof s === "string" && /^[a-z][a-z0-9_-]{0,30}$/.test(s); }

function identity({ name, extension, revision }: ToolMountId) {
  if (!segment(name) || !segment(extension) || typeof revision !== "string" ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(revision)) fail();
  return Object.freeze({ name, extension, revision });
}

export function toolMountPrefix(caller: Pick<Actor, "scope" | "sessionId">, id: ToolMountId) {
  const { name, extension, revision } = identity(id);
  const encoded = JSON.stringify([selectionPrefix(caller), extension, name, revision]);
  return "extension:v1:" + createHash("sha256").update(encoded).digest("hex") + ":";
}

function actor(ctx: TurnContext): Actor {
  const { scope: { application, tenant, principal }, sessionId, turnId, signal } = ctx;
  return Object.freeze({ scope: Object.freeze({ application, tenant, principal }), sessionId, turnId, signal });
}

/** All entries still go through the application's normal search, validation and grant checks. */
export function mountToolExtensions(base: NativeComposition, mounts: readonly ToolMount[]): NativeComposition {
  if (!Array.isArray(mounts) || mounts.length > 32) fail();
  const registry = new Map<string, {
    id: ToolMountId;
    active: (caller: Actor) => Promise<boolean>;
    load: ToolMount["load"];
  }>();
  for (const mount of mounts) {
    const id = identity(mount);
    if (registry.has(id.name) || typeof mount.enabled !== "function" || typeof mount.load !== "function") fail();
    const enabled = mount.enabled.bind(mount);
    registry.set(id.name, {
      id, load: mount.load.bind(mount),
      async active(caller) {
        caller.signal.throwIfAborted();
        const allowed = await enabled(caller, id);
        caller.signal.throwIfAborted();
        return allowed === true;
      },
    });
  }
  return {
    ...(base.maxSteps !== undefined && { maxSteps: base.maxSteps }),
    ...(base.maxOperations !== undefined && { maxOperations: base.maxOperations }),
    ...(base.observe && { observe: base.observe.bind(base) }),
    ...(base.planStep && { planStep: base.planStep.bind(base) }),
    async select(ctx) {
      const caller = actor(ctx);
      try {
        const selected = await base.select(ctx);
        const catalog = Array.from(selected.catalog ?? []);
        if (catalog.length > 128 || catalog.some(entry => registry.has(entry.namespace))) fail();
        for (const [namespace, { id, load, active }] of registry) {
          if (!await active(caller)) continue;
          const statePrefix = toolMountPrefix(caller, id);
          const entries = await load(Object.freeze({ ...id, statePrefix, signal: caller.signal }));
          if (!await active(caller)) continue;
          if (!Array.isArray(entries) || entries.length + catalog.length > 128) fail();
          const seen = new Set<string>();
          for (const { tool, usage } of entries) {
            const local = { ...tool };
            if (!segment(local.name) || seen.has(local.name) || typeof local.execute !== "function") fail();
            seen.add(local.name);
            const execute = local.execute.bind(local);
            catalog.push({ namespace, usage, tool: { ...local, async execute(value) {
              caller.signal.throwIfAborted();
              const result = await execute(value);
              if (!await active(caller)) fail();
              return result;
            } } });
          }
        }
        caller.signal.throwIfAborted();
        return { ...selected, catalog };
      } catch { return fail(); }
    },
    async authorize(ctx, grant) {
      const mount = registry.get(grant.name.split(".")[0]!);
      if (!mount) return base.authorize(ctx, grant);
      const caller = actor(ctx);
      return await mount.active(caller) && await base.authorize(ctx, grant) === true && await mount.active(caller);
    },
  };
}
