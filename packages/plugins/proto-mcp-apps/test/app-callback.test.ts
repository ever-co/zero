/**
 * app-callback.test.ts — app tools/call routes through Ever Zero's grounding stack (acceptance #10).
 * FR-008, FR-011, FR-014, quickstart §7.
 */
import { describe, expect, it } from 'vitest';
import {
  AppVisibilityError,
  EverApprovalRequiredError,
  createAppCallbackHandler,
} from '../src/bridge/app-callback.js';
import type { Visibility } from '../src/types.js';
import { makePolicyStub } from './fixtures/index.js';

describe('handleAppCall — grounded callbacks', () => {
  it('routes the call through Ever Zero policy.run — the same path a human/MCP request takes (FR-011)', async () => {
    const policy = makePolicyStub();
    const handle = createAppCallbackHandler(policy, {
      visibilityOf: () => ['model', 'app'] as Visibility,
    });
    await handle({ tool: 'update_profile', args: { name: 'x' }, hostApproved: true });
    expect(policy.calls).toHaveLength(1);
    expect(policy.calls[0]).toMatchObject({ tool: 'update_profile' });
  });

  it('hostApproved:true alone does NOT skip the grounding gate (host approval is additive, FR-014)', async () => {
    const policy = makePolicyStub();
    const handle = createAppCallbackHandler(policy, {
      visibilityOf: () => ['model', 'app'] as Visibility,
    });
    await handle({ tool: 'update_profile', args: {}, hostApproved: true });
    // The call still went through policy.run — approval did not bypass it.
    expect(policy.calls).toHaveLength(1);
  });

  it('rejects a call to a tool lacking "app" visibility at the boundary (edge case, FR-008)', async () => {
    const policy = makePolicyStub();
    const handle = createAppCallbackHandler(policy, {
      visibilityOf: () => ['model'] as Visibility, // not app-callable
    });
    await expect(
      handle({ tool: 'internal_reindex', args: {}, hostApproved: true }),
    ).rejects.toBeInstanceOf(AppVisibilityError);
    expect(policy.calls).toHaveLength(0); // never silently executed
  });

  // D8 / research Open Question 2 — resolved-by-default to `host+ever`: a MUTATING app call requires
  // Ever Zero's OWN confirmation (everApproved) in addition to host approval, BEFORE it routes (FR-024).
  describe('mutationApproval second gate (host+ever) — D8 default', () => {
    const appVis = () => ['model', 'app'] as Visibility;

    it('host+ever REJECTS a mutating call lacking Ever Zero confirmation, before policy.run (FR-024)', async () => {
      const policy = makePolicyStub();
      const handle = createAppCallbackHandler(policy, {
        visibilityOf: appVis,
        mutatesOf: () => true,
        mutationApproval: 'host+ever',
      });
      await expect(
        // host approved, but Ever Zero's own confirmation was NOT obtained → rejected at the boundary.
        handle({ tool: 'update_profile', args: {}, hostApproved: true }),
      ).rejects.toBeInstanceOf(EverApprovalRequiredError);
      expect(policy.calls).toHaveLength(0); // never routed — the grounding gate was not reached
    });

    it('host+ever ADMITS a mutating call once Ever Zero confirmation is present (still grounds)', async () => {
      const policy = makePolicyStub();
      const handle = createAppCallbackHandler(policy, {
        visibilityOf: appVis,
        mutatesOf: () => true,
        mutationApproval: 'host+ever',
      });
      await handle({ tool: 'update_profile', args: {}, hostApproved: true, everApproved: true });
      expect(policy.calls).toHaveLength(1); // admitted AND routed through grounding (policy.run)
    });

    it('the second gate is the DEFAULT (no explicit mutationApproval) — fail-safe (host+ever)', async () => {
      const policy = makePolicyStub();
      const handle = createAppCallbackHandler(policy, { visibilityOf: appVis, mutatesOf: () => true });
      await expect(
        handle({ tool: 'update_profile', args: {}, hostApproved: true }),
      ).rejects.toBeInstanceOf(EverApprovalRequiredError);
      expect(policy.calls).toHaveLength(0);
    });

    it('a READ (non-mutating) call is unaffected by host+ever — no Ever Zero confirmation required', async () => {
      const policy = makePolicyStub();
      const handle = createAppCallbackHandler(policy, {
        visibilityOf: appVis,
        mutatesOf: () => false,
        mutationApproval: 'host+ever',
      });
      await handle({ tool: 'list_jobs', args: {}, hostApproved: false });
      expect(policy.calls).toHaveLength(1); // a read routes straight through the grounding gate
    });

    it('host mode: host approval suffices for a mutation — no second Ever Zero gate, still grounds', async () => {
      const policy = makePolicyStub();
      const handle = createAppCallbackHandler(policy, {
        visibilityOf: appVis,
        mutatesOf: () => true,
        mutationApproval: 'host',
      });
      await handle({ tool: 'update_profile', args: {}, hostApproved: true });
      expect(policy.calls).toHaveLength(1); // admitted under `host`; policy.run still runs
    });

    it('everApproved is NEVER a bypass — a non-app-callable tool is still rejected at the boundary', async () => {
      const policy = makePolicyStub();
      const handle = createAppCallbackHandler(policy, {
        visibilityOf: () => ['model'] as Visibility, // not app-callable
        mutatesOf: () => true,
        mutationApproval: 'host+ever',
      });
      await expect(
        handle({ tool: 'internal_reindex', args: {}, hostApproved: true, everApproved: true }),
      ).rejects.toBeInstanceOf(AppVisibilityError);
      expect(policy.calls).toHaveLength(0);
    });
  });
});
