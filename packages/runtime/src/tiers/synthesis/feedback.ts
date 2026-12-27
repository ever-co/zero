/**
 * The exact error feedback fed back to the model on each heal retry (029, §9.3, FR-002/FR-014).
 *
 * The LOAD-BEARING input: a generic "it failed" is insufficient — the specificity (stage + message
 * + location + offending span, plus the failing policy-rule id for a validation failure) is what
 * makes the loop converge in N≈3 instead of blind resampling (Self-Debug / LLMloop).
 * This module normalizes each failing seam's diagnostic into a `CompileError` and decides whether
 * an error is rich enough to re-prompt.
 *
 * Grounding: §9.3 ("re-prompts with the EXACT compiler/validator error"), FR-002, FR-014.
 */

import type {
  CompileError,
  FailureStage,
  PolicyRejectReason,
  Position,
  SourceSpan,
} from './contracts.js';

/** Build a transpile-stage CompileError (message + location + span; no ruleId). */
export function transpileError(
  message: string,
  location?: Position,
  span?: SourceSpan,
  raw?: unknown,
): CompileError {
  return strip({ stage: 'transpile', message, location, span, raw });
}

/** Build a validate-stage CompileError — MUST carry a ruleId/rejectReason (FR-014). */
export function validateError(args: {
  message: string;
  ruleId?: string;
  rejectReason?: PolicyRejectReason;
  location?: Position;
  span?: SourceSpan;
  raw?: unknown;
}): CompileError {
  return strip({
    stage: 'validate',
    message: args.message,
    ruleId: args.ruleId,
    rejectReason: args.rejectReason,
    location: args.location,
    span: args.span,
    raw: args.raw,
  });
}

/** Build a sandbox-load-stage CompileError (message + location/span if available). */
export function sandboxLoadError(
  message: string,
  location?: Position,
  span?: SourceSpan,
  raw?: unknown,
): CompileError {
  return strip({ stage: 'sandbox-load', message, location, span, raw });
}

/**
 * Whether a CompileError is rich enough to re-prompt the model usefully. For `validate` a ruleId
 * (or rejectReason) is REQUIRED so the model targets the actual constraint (FR-014). For all stages
 * a specific message is required (FR-002).
 *
 * TODO(NEEDS-CLARIFICATION, 029 spec Clarification #3): the degenerate case — a CompileError with
 *   no location/span (e.g. an internal crash). Does it still re-prompt, or short-circuit to
 *   fallback? §9.3 assumes a usable diagnostic. Current default: re-prompt while a specific message
 *   exists; short-circuit only when the message is empty/generic. Routed to Governance.
 */
export function isRepromptable(error: CompileError): boolean {
  if (!isSpecific(error.message)) return false;
  if (error.stage === 'validate') {
    return Boolean(error.ruleId || error.rejectReason);
  }
  return true;
}

/** A coarse class for a CompileError — feeds HealEvent.errorClass for heal-rate analysis (FR-012). */
export function classify(error: CompileError): string {
  if (error.stage === 'validate') return `validate:${error.rejectReason ?? error.ruleId ?? 'unknown'}`;
  return `${error.stage}:${firstToken(error.message)}`;
}

/** Reject the obviously-generic failure strings — the loop must feed a specific error (FR-002). */
function isSpecific(message: string): boolean {
  const m = message.trim().toLowerCase();
  if (m.length === 0) return false;
  return m !== 'it failed' && m !== 'failed' && m !== 'error' && m !== 'unknown error';
}

function firstToken(message: string): string {
  return message.trim().split(/\s+/)[0]?.toLowerCase() ?? 'error';
}

/** Drop undefined optional fields so the error serializes cleanly (exactOptionalPropertyTypes). */
function strip(e: CompileError): CompileError {
  const out: CompileError = { stage: e.stage, message: e.message };
  if (e.location) out.location = e.location;
  if (e.span) out.span = e.span;
  if (e.ruleId) out.ruleId = e.ruleId;
  if (e.rejectReason) out.rejectReason = e.rejectReason;
  if (e.raw !== undefined) out.raw = e.raw;
  return out;
}
