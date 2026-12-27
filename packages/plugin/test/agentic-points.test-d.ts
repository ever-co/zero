/**
 * Positive + negative TYPE fixtures for the agentic-primitive contribution points (027, FR-017).
 *
 * `SkillPoint` and `ToolPoint` are `ExtensionPoint<SkillContribution>` / `ExtensionPoint<ToolContribution>`
 * — CONTRIBUTIONS (many accumulate, all run), NOT providers (one wins). This file is a compile-time
 * contract checked by `tsc --noEmit -p tsconfig.test.json`, NOT executed by Vitest (it is a
 * `.test-d.ts`, excluded from the runner). Each `@ts-expect-error` MUST keep erroring — if a wrong
 * contribution ever became assignable to the wrong point, the negative would stop erroring and `tsc`
 * would fail the build, which is exactly the guard the spec wants (data-model "SkillPoint & ToolPoint",
 * §32, §48 Table 23).
 */

import {
  definePlugin,
  defineSkill,
  defineTool,
  stepCountIs,
  hasToolCall,
  isLoopFinished,
  definePlacementOptIn,
  definePlacementPolicy,
  PLACEMENT_FLOOR,
  SkillPoint,
  ToolPoint,
  ProtocolPoint,
  type SkillRef,
  type ToolDef,
  type SkillContribution,
  type ToolContribution,
  type AgenticGenOpts,
  type StandardSchema,
  type Registrar,
  type ExtensionPoint,
  type PlacementOptIn,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// POSITIVE: these MUST type-check.
// ---------------------------------------------------------------------------

declare const reg: Registrar;

// SkillPoint / ToolPoint are ExtensionPoints over their respective contribution types.
const _sp: ExtensionPoint<SkillContribution> = SkillPoint;
const _tp: ExtensionPoint<ToolContribution> = ToolPoint;
void _sp;
void _tp;

// A skill authored with defineSkill is a valid SkillRef and a valid SkillContribution.
const skill: SkillRef = defineSkill({
  id: 'query-postgres',
  manifest: { name: 'query-postgres', description: 'Query a Postgres database for grounded data.' },
  loadBody: async () => ({ instructions: '# Query Postgres\n…' }),
});
reg.get(SkillPoint).add({ skill });

// A tool authored with defineTool joins the tool point. The field is `inputSchema` (v5+).
declare const OrderQuery: StandardSchema<{ id: string }>;
const tool: ToolDef<{ id: string }, { total: number }> = defineTool({
  name: 'lookupOrder',
  source: 'plugin',
  inputSchema: OrderQuery,
  execute: async ({ id }) => ({ total: id.length }),
});
reg.get(ToolPoint).add({ tool });

// An execute-less tool is a valid stop-signal tool.
const stopTool: ToolDef = defineTool({
  name: 'finish',
  source: 'capability',
  inputSchema: OrderQuery as unknown as StandardSchema<unknown>,
});
void stopTool;

// A plugin contributes both skills and tools through register(reg) (the authoring path, §32).
void definePlugin({
  name: 'ever-plugin-agentic',
  register(r) {
    r.get(SkillPoint).add({ skill });
    r.get(ToolPoint).add({ tool });
  },
});

// The four-field GenOpts extension type-checks with all four fields, and with none (all optional).
const fullOpts: AgenticGenOpts = {
  skills: [skill],
  memory: {
    read: async () => null,
    write: async () => undefined,
    update: async () => undefined,
    delete: async () => undefined,
    list: async () => [],
  },
  tools: { lookupOrder: tool },
  stopWhen: stepCountIs(20),
};
void fullOpts;
const emptyOpts: AgenticGenOpts = {};
void emptyOpts;

// StopCondition builders all return a StopCondition.
void hasToolCall('lookupOrder');
void isLoopFinished();

// Placement opt-in / policy authoring type-checks (026).
const optIn: PlacementOptIn = definePlacementOptIn({
  placement: 'client',
  profile: 'strict',
  clientExecution: 'allow-worker-quickjs',
  allowedExecutionProfiles: ['standard', 'sandbox-worker'],
});
void optIn;
void definePlacementPolicy({
  clientExecution: 'deny',
  allowedExecutionProfiles: ['standard'],
  placementFloor: PLACEMENT_FLOOR,
});

// ---------------------------------------------------------------------------
// NEGATIVE: each of these MUST fail to type-check.
// ---------------------------------------------------------------------------

// Adding a ToolContribution to SkillPoint must fail — the accumulator is typed to SkillContribution.
// @ts-expect-error a { tool } is not a SkillContribution
reg.get(SkillPoint).add({ tool });

// Adding a SkillContribution to ToolPoint must fail — the accumulator is typed to ToolContribution.
// @ts-expect-error a { skill } is not a ToolContribution
reg.get(ToolPoint).add({ skill });

// A bare tool (not wrapped in { tool }) is not a ToolContribution.
// @ts-expect-error a ToolDef is not a ToolContribution (must be { tool })
reg.get(ToolPoint).add(tool);

// A skill with an unknown extra field is rejected (excess-property check at the literal).
// @ts-expect-error `nope` is not a field of SkillContribution
reg.get(SkillPoint).add({ skill, nope: true });

// A SkillContribution may not be added to an unrelated point (ProtocolContribution).
// @ts-expect-error { skill } is not a ProtocolContribution
reg.get(ProtocolPoint).add({ skill });

// `grounding` is NOT a field of the agentic GenOpts extension — grounding stays separate (FR-003).
// @ts-expect-error grounding is not folded into GenOpts
const badGrounding: AgenticGenOpts = { grounding: {} };
void badGrounding;

// A misspelled agentic field must fail (exactly the four fields, FR-016).
// @ts-expect-error `skill` (singular) is not a field of AgenticGenOpts
const badOpts: AgenticGenOpts = { skill: [skill] };
void badOpts;

// An iframe execution profile is not representable in a placement opt-in (no-iframe rule, FR-017).
// @ts-expect-error 'sandbox-iframe' is not an ExecutionProfileName
void definePlacementOptIn({ placement: 'client', allowedExecutionProfiles: ['sandbox-iframe'] });

// `clientExecution` only accepts the three §58 values; 'allow-anything' is not one.
// @ts-expect-error 'allow-anything' is not a ClientExecution
void definePlacementOptIn({ placement: 'client', clientExecution: 'allow-anything' });
